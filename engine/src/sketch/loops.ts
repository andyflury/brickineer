// Where the links of a closed loop lie: a chain round two gears, and a tread round sprockets, wheels and pulleys. Their connections are found like any other.
import { getPart, loadCatalog, usable } from "../catalog/load.ts";
import type { CatalogConnector, CatalogPart } from "../catalog/types.ts";
import { clearLdu, roundOf, slackRange } from "../checks/treads.ts";
import { connectorOf } from "../dsl/model.ts";
import { worldPoint } from "../dsl/placement.ts";
import type { Placement } from "../dsl/placement.ts";
import { LINE_TOLERANCE, worldConnector } from "../dsl/seat.ts";
import type { Vec2 } from "../geometry/holes.ts";
import { barsAlong, closedBy, wayRound, wrap } from "../geometry/track.ts";
import type { Round, Way } from "../geometry/track.ts";
import { kit } from "../kit.ts";
import { across, addVec, cross, dot, frameOf, length, mulMat, mulVec, rotationAbout, scaleVec, subVec, transpose, unit } from "../math.ts";
import type { Mat3, Vec3 } from "../math.ts";
import { coreOf } from "./orient.ts";
import { inStuds, Refusal, show, studs, toStuds, unitLdu } from "./units.ts";
import type { Point } from "./units.ts";

const RUN_FIT = 0.05; // LDU a straight run may differ from a whole number of pitches
const HULL_FIT = 0.01; // LDU a seat may stand outside the line of a straight run
const SEAT_FIT = 0.5; // LDU from a bar to the notch it seats in
const ON = 1e-3; // LDU from the circle of a sprocket's notches within which a bar lies on it
const TURNED = 0.01; // degrees below which a sprocket stands as it is
const ROUNDING = 1e-6; // radians a notch may stand past the end of an arc and still lie on it

// How far the bars of two links that hang together stand apart, LDU.
export const pitchOf = (link: string): number => getPart(link).tread!.pitchLdu;

export interface Gear extends Placement {
  part: CatalogPart;
}

const isNotch = (c: CatalogConnector): boolean => c.type === "notch";
const seatsOf = (g: Gear): Vec3[] => g.part.connectors.filter(isNotch).map((c) => worldPoint(g, c.mid));

interface Seat {
  base: Vec3;
  axis: Vec3;
  ref: Vec3;
}

// The placement that puts a seat of a part on a seat given in world coordinates, turned by `angle` degrees about its axis. Both frames are rebuilt orthonormal from the seats, so error does not add up from link to link.
function seatPlacement(own: Seat, goal: Seat, angle: number): Placement {
  const frame = mulMat(rotationAbout(unit(goal.axis), angle), frameOf(goal.axis, goal.ref));
  const rotation = mulMat(frame, transpose(frameOf(own.axis, own.ref)));
  return { rotation, position: subVec(goal.base, mulVec(rotation, own.base)) };
}

// A link with its connector `own` seated on a connector of a placed part, turned by `angle` degrees about that connector.
const seated = (link: CatalogPart, own: string, target: Gear, on: string, angle: number): Gear =>
  ({ part: link, ...seatPlacement(connectorOf(link, own), worldConnector(target, connectorOf(target.part, on)), angle) });

// The shortest pair of seats, one on each gear, whose line has every seat of both gears on its inner side; `side` points outwards.
function bridge(sa: Vec3[], sb: Vec3[], axis: Vec3, side: Vec3): [Vec3, Vec3] {
  let best: [Vec3, Vec3] | null = null;
  for (const p of sa) for (const q of sb) {
    const normal = unit(cross(subVec(q, p), axis));
    const out = dot(normal, side) < 0 ? scaleVec(normal, -1) : normal;
    if (!sa.concat(sb).every((s) => dot(subVec(s, p), out) <= HULL_FIT)) continue;
    if (!best || length(subVec(q, p)) < length(subVec(best[1], best[0]))) best = [p, q];
  }
  if (!best) throw new Refusal("its gears leave no straight run between them", "Move the gears apart.");
  return best;
}

// The seats of a gear from `from` to `to`, turning right-handed about `axis`.
function arc(seats: Vec3[], centre: Vec3, axis: Vec3, from: Vec3, to: Vec3): Vec3[] {
  const e1 = unit(across(subVec(seats[0], centre), axis));
  const e2 = cross(axis, e1);
  const angle = (p: Vec3): number => {
    const v = subVec(p, centre);
    return (Math.atan2(dot(v, e2), dot(v, e1)) + 2 * Math.PI) % (2 * Math.PI);
  };
  const ring = [...seats].sort((x, y) => angle(x) - angle(y));
  const round = [...ring.slice(ring.indexOf(from)), ...ring.slice(0, ring.indexOf(from))];
  return round.slice(0, round.indexOf(to) + 1);
}

// Whole pitches along each of the two straight runs of the chain. A refusal gives the length of both.
function pitches(...runs: [there: [Vec3, Vec3], back: [Vec3, Vec3]]): number[] {
  const pitch = pitchOf(kit().chain.link);
  const long = runs.map(([a, b]) => length(subVec(b, a)) / pitch);
  const whole = long.map((n) => Math.max(1, Math.round(n)));
  if (long.some((n, i) => Math.abs(n - whole[i]) * pitch > RUN_FIT)) {
    const each = pitch / unitLdu();
    throw new Refusal(`the straight runs of the chain are ${long.map((n) => n.toFixed(3)).join(" and ")} links long, not both a whole number`, `Move a gear until both are whole, the nearest being ${whole.join(" and ")} links of ${each} studs, or turn a gear by a tooth. Between equal gears the distance is a multiple of ${each}.`);
  }
  return whole;
}

// The gears of the catalog that take a chain.
const taking = (): string[] => [...loadCatalog().values()].filter((p) => p.gear && usable(p) && p.connectors.some(isNotch)).map((p) => p.id);

// The links of a closed chain round gears `a` and `b`, turning right-handed about a's notch axis, the first one on a. The gears are parallel with their notches in one plane, and both straight runs are whole numbers of pitches. `links` is the count expected.
export function chainLinks(a: Gear, b: Gear, links?: number): Placement[] {
  const { chain } = kit();
  const [na, nb] = [a, b].map((g) => g.part.connectors.find(isNotch));
  if (!na || !nb) throw new Refusal(`${(na ? b : a).part.id} has no notches for a chain`, `Use gears that take a chain: ${taking().join(", ") || "the catalog has none"}.`);
  const [sa, sb] = [seatsOf(a), seatsOf(b)];
  const axis = unit(mulVec(a.rotation, na.axis));
  if (Math.abs(dot(unit(mulVec(b.rotation, nb.axis)), axis)) < 0.999) throw new Refusal("its gears are not parallel", "Give both gears the same axis.");
  const apart = dot(subVec(sb[0], sa[0]), axis);
  if (Math.abs(apart) > 0.01) throw new Refusal(`its gears lie ${(Math.abs(apart) / unitLdu()).toFixed(3)} studs apart along their axis`, "Put both gears in one plane.");
  const between = across(subVec(b.position, a.position), axis);
  if (length(between) < 1) throw new Refusal("its gears stand on one axis", "Give the gears two axles side by side.");
  const side = cross(axis, unit(between));
  const [startA, endB] = bridge(sa, sb, axis, side);
  const [endA, startB] = bridge(sa, sb, axis, scaleVec(side, -1));
  const arcA = arc(sa, a.position, axis, startA, endA);
  const arcB = arc(sb, b.position, axis, startB, endB);
  const [runAB, runBA] = pitches([endA, startB], [endB, startA]);
  const run = (p: Vec3, q: Vec3, n: number): Vec3[] => Array.from({ length: n - 1 }, (_, k) => addVec(p, scaleVec(subVec(q, p), (k + 1) / n)));
  const bars = [...arcA, ...run(endA, startB, runAB), ...arcB, ...run(endB, startA, runBA)];
  if (links !== undefined && links !== bars.length) throw new Refusal(`its gears give a loop of ${bars.length} links, not ${links}`, "Leave links out, or move a gear.");

  const link = getPart(chain.link);
  const { onGear, onLink, clips: ends } = chain.ends;
  // The next link on a connector of the last part, turned so that its own clips lie towards the bar after it.
  const aimed = (own: string, target: Gear, on: string, next: Vec3): Gear => {
    const goal = connectorOf(target.part, on);
    const [centre, along] = [worldPoint(target, goal.mid), unit(mulVec(target.rotation, goal.axis))];
    const straight = seated(link, own, target, on, 0);
    const clips = scaleVec(addVec(worldPoint(straight, connectorOf(link, ends[0]).mid), worldPoint(straight, connectorOf(link, ends[1]).mid)), 0.5);
    const [from, to] = [across(subVec(clips, centre), along), across(subVec(next, centre), along)];
    return seated(link, own, target, on, (Math.atan2(dot(cross(from, to), along), dot(from, to)) * 180) / Math.PI);
  };
  // Two halves, each started on a notch of one gear.
  const second = arcA.length + runAB - 1;
  const out: Gear[] = [];
  bars.forEach((bar, i) => {
    const next = bars[(i + 1) % bars.length];
    if (i !== 0 && i !== second) out.push(aimed(onLink, out[i - 1], ends[1], next));
    else {
      const gear = i === 0 ? a : b;
      out.push(aimed(onGear, gear, gear.part.connectors.find((c) => isNotch(c) && length(subVec(worldPoint(gear, c.mid), bar)) < SEAT_FIT)!.name, next));
    }
  });
  return out.map(({ rotation, position }) => ({ rotation, position }));
}

// A number to so many parts of one, never -0.
const rounded = (v: number, parts: number): number => Math.round(v * parts) / parts || 0;

// What a part is refused with that a tread does not go round, `beside` LDU from the middle of its links.
export const notRound = ({ id, name }: CatalogPart, beside = 0): Refusal =>
  new Refusal(`a tread does not go round ${id} (${name})${beside > LINE_TOLERANCE ? ` ${inStuds(beside)} beside its middle` : ""}`, `Give a sprocket with notches ${pitchOf(kit().track.link) / unitLdu()} studs apart, a wheel or a pulley.`);

const bearing = ([x, y]: Vec2): number => Math.atan2(y, x);
// How far a direction stands from the nearest notch of a sprocket that has one at `notch`, radians.
const offNotch = ({ teeth }: Round, notch: number, at: number): number => wrap(at - notch + Math.PI / teeth, (2 * Math.PI) / teeth) - Math.PI / teeth;
// The directions of the bars that lie on a sprocket.
const barsOn = ({ at, radius }: Round, bars: Vec2[]): number[] =>
  bars.map(([x, y]): Vec2 => [x - at[0], y - at[1]]).filter((d) => Math.abs(Math.hypot(...d) - radius) < ON).map(bearing);

interface Lap {
  way: Way;
  bars: Vec2[];
  slack: number; // LDU its links are longer than the way
  closes: boolean;
  idle: number; // the first sprocket that holds fewer than two bars, or not each one that lies on it; -1 for none
}

// The loop of the fewest links that are not too short for a way round wheels, the first one a sprocket with a notch at `notch`. Its first bar lies in the last notch before the way leaves that sprocket.
function loopRound(wheels: Round[], notch: number, [least, most]: [number, number]): Lap {
  const pitch = pitchOf(kit().track.link);
  const way = wayRound(wheels, pitch);
  const count = Math.ceil(way.pitches + (least * unitLdu()) / pitch);
  const slack = (count - way.pitches) * pitch;
  const arc = way.arcs.find((a) => a.wheel === 0);
  if (!arc) return { way, bars: [], slack, closes: true, idle: 0 };
  const past = wrap(arc.to - notch + ROUNDING, (2 * Math.PI) / wheels[0].teeth) - ROUNDING; // from the last notch to the arc's end
  const { bars, give } = barsAlong(way, pitch, arc.start + (arc.to - arc.from - past) * wheels[0].radius, count);
  const idle = wheels.findIndex((w) => {
    const on = w.teeth > 0 ? barsOn(w, bars) : null;
    return on !== null && (on.length < 2 || on.some((b) => Math.abs(offNotch(w, on[0], b)) * w.radius > LINE_TOLERANCE));
  });
  return { way, bars, slack, closes: slack <= most * unitLdu() && Math.abs(give) <= LINE_TOLERANCE, idle };
}

// The links of a closed tread round a rear sprocket, a front one and any further wheels, each as `on` puts it, turning about `axis`. The first bar lies in the last notch of the rear sprocket before the tread leaves it towards the front one on the side of `axis` x (front - rear), and the next ones follow that way. A loop that cannot close, seat and clear its wheels is refused whole.
// `slack`: studs the links are together longer than the way round the wheels. `turns`: degrees about `axis` by which each sprocket has to be turned to hold its bars, 0 for a wheel without notches. `inFrame`: a point as the author of the tread writes it.
export function treadLinks(wheels: Gear[], axis: Vec3, inFrame: (p: Vec3) => Point = toStuds): { links: Placement[]; slack: number; turns: number[] } {
  const { track } = kit();
  const link = getPart(track.link);
  const pitch = pitchOf(track.link);
  const range = slackRange(link)!;
  const z = unit(axis);
  const middles = wheels.map((g) => {
    const core = coreOf(g.part);
    if (!core) throw notRound(g.part);
    return worldPoint(g, core.mid);
  });
  const [rear, front] = middles;
  const beside = middles.map((m) => dot(subVec(m, rear), z));
  const sizes = wheels.map(({ part }, i) => {
    const size = roundOf(part, link, beside[i]);
    if (!size) throw notRound(part, Math.abs(beside[i]));
    return size;
  });
  const named = (i: number): string => `${sizes[i].teeth > 0 ? "sprocket" : "wheel"} ${wheels[i].part.id} at ${show(inFrame(middles[i]))}`;
  if (sizes[0].teeth === 0 || sizes[1].teeth === 0) throw new Refusal(`${named(sizes[0].teeth === 0 ? 0 : 1)} has no notches for its bars`, "Give the rear and the front one as sprockets, and any other wheel in `round`.");
  const aside = sizes.findIndex(({ teeth }, i) => teeth > 0 && Math.abs(beside[i]) > LINE_TOLERANCE);
  if (aside >= 0) throw new Refusal(`${named(aside)} stands ${inStuds(Math.abs(beside[aside]))} beside the rear one along their axis`, "Give the axis the sprockets turn about, and put them all in one plane square to it.");
  const between = across(subVec(front, rear), z);
  if (length(between) < 1) throw new Refusal("its two sprockets stand at one place", "Give each a place of its own.");

  // The plane the bars run in, seen so that they run round counter-clockwise: the front sprocket to the right, the first run below.
  const x = unit(between);
  const y = cross(z, x);
  const flat = (v: Vec3): Vec2 => [dot(v, x), 0 - dot(v, y)];
  const rounds = sizes.map((size, i): Round => ({ at: flat(subVec(middles[i], rear)), ...size }));
  const notches = wheels.map((g, i) => (sizes[i].teeth > 0 ? bearing(flat(mulVec(g.rotation, g.part.connectors.find(isNotch)!.ref))) : 0)); // the direction of one of each sprocket
  const { way, bars, slack, closes, idle } = loopRound(rounds, notches[0], range);
  const missed = way.inside.findIndex((v) => v >= clearLdu());
  if (missed >= 0) throw new Refusal(`${named(missed)} stands ${inStuds(way.inside[missed])} inside the tread and carries nothing`, `Move it ${studs(way.inside[missed])} outwards${missed > 1 ? ", or leave it out of `round`" : ""}.`);
  if (!closes) {
    const fewer = Math.floor(way.pitches);
    // The front sprocket's places on its line from the rear one at which so many links close without slack.
    const places = [fewer, fewer + 1].flatMap((count) => {
      const moved = closedBy(rounds, 0, 1, pitch, count);
      const loop = moved && loopRound(moved, notches[0], range);
      return loop?.closes && loop.idle < 0 && loop.way.inside.every((v) => v < clearLdu()) ? [show(inFrame(addVec(rear, scaleVec(x, moved![1].at[0]))))] : [];
    });
    throw new Refusal(`its ${fewer + 1} links are ${inStuds((fewer + 1 - way.pitches) * pitch)} longer than the way round its wheels, and ${fewer} are ${studs((way.pitches - fewer) * pitch)} too short`,
      places.length > 0 ? `Set the front sprocket at ${places.join(" or ")}.` : "Move the front sprocket, or a wheel of `round`.");
  }
  if (idle >= 0) throw new Refusal(`${named(idle)} would hold fewer than two bars of the tread, or not every one that lies on it`, "Move the wheels beside it so that the tread bends further round it, on one side only.");

  // The first link sits in the rear sprocket's notch, each next one on the clips of the one before, moved on by what the loop gives there and turned by the bend at its bar.
  const runs = bars.map((p, i): Vec2 => [0, 1].map((k) => bars[(i + 1) % bars.length][k] - p[k]) as Vec2);
  const bend = (a: Vec2, b: Vec2): number => rounded((Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]) * 180) / Math.PI, 1e9);
  const upright: Mat3 = [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]];
  const sprocket = wheels[0].part;
  const notch = sprocket.connectors.filter(isNotch).reduce((a, b) => (b.ref[1] > a.ref[1] ? b : a));
  const spin = bend([notch.ref[0], 0 - notch.ref[1]], bars[0]);
  const seat: Gear = { part: sprocket, rotation: spin === 0 ? upright : mulMat(rotationAbout(z, 0 - spin), upright), position: rear };
  const links = [seated(link, track.ends.bar, seat, notch.name, 0 - bend([0 - bars[0][1], bars[0][0]], runs[0]))];
  for (const [i, run] of runs.slice(0, -1).entries()) {
    const next = seated(link, track.ends.bar, links[i], track.ends.clip, 90 - bend(run, runs[i + 1]));
    const far = Math.hypot(...run);
    const give = rounded(far - pitch, 1e6);
    links.push(give === 0 ? next : { ...next, position: addVec(next.position, scaleVec(addVec(scaleVec(x, run[0]), scaleVec(y, 0 - run[1])), give / far)) });
  }
  const turns = rounds.map((w, i) => {
    const turn = w.teeth > 0 ? rounded((offNotch(w, notches[i], barsOn(w, bars)[0]) * -180) / Math.PI, 1e6) : 0;
    return Math.abs(turn) < TURNED ? 0 : turn;
  });
  return { links: links.map(({ rotation, position }) => ({ rotation, position })), slack: rounded(slack / unitLdu(), 1e6), turns };
}
