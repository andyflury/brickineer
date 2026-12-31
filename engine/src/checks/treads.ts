// Tread loops, derived from the connections: links joined bar to clip, the sprockets whose notches hold their bars, and the wheels inside. Also what a tread goes round, how far from it the bars run, and how much longer than their way its links may be: one answer for the check and for the call that lays a tread.
import type { CatalogConnector, CatalogPart, Tread } from "../catalog/types.ts";
import type { Connection } from "../dsl/model.ts";
import { worldPoint } from "../dsl/placement.ts";
import type { Placement } from "../dsl/placement.ts";
import { AXIS_DEGREES, LINE_TOLERANCE, worldConnector } from "../dsl/seat.ts";
import type { Vec2 } from "../geometry/holes.ts";
import { insideBy } from "../geometry/polygon.ts";
import { wayRound } from "../geometry/track.ts";
import type { Round } from "../geometry/track.ts";
import { kit } from "../kit.ts";
import { knownIfAny } from "../knowledge/load.ts";
import { addVec, frameOf, length, mulMat, mulVec, rotationAbout, scaleVec, subVec, transpose } from "../math.ts";
import type { Mat3, Vec3 } from "../math.ts";
import { coreOf } from "../sketch/orient.ts";
import { inStuds, studs, unitLdu } from "../sketch/units.ts";
import { collide } from "./collision.ts";
import { worldBox } from "./overlap.ts";
import type { Finding, PartRef } from "./report.ts";
import { nameOf, refOf } from "./view.ts";
import type { ModelView, PartView } from "./view.ts";

const RADIUS_STEP = 0.1; // LDU to which a wheel's distance from the bars is found
const DRAWN = 0.05; // studs by which the slack of a set file may be off, as its links are placed by hand
export const clearLdu = (): number => unitLdu() / 2; // LDU between a wheel and the bars round it from which on it carries nothing: the step of the grid

interface LoopWheel {
  part: PartView;
  round: Round; // in the plane of the loop, LDU
}

export interface TreadLoop {
  kind: Tread["kind"];
  links: PartView[]; // of a closed loop in order round it
  sprockets: PartView[]; // those with a bar in a notch
  closed: boolean;
  seats: Map<string, number>; // bars seated per sprocket
}

const hasType = (view: ModelView, c: Connection, type: CatalogConnector["type"]): boolean => [c.a, c.b].some((e) => view.connector(e)?.type === type);

export function treadLoops(view: ModelView): TreadLoop[] {
  const links = view.parts.filter((p) => p.catalog.tread);
  const neighbours = new Map<string, Set<string>>(links.map((p) => [p.id, new Set()]));
  const seated = new Map<string, Map<string, number>>(links.map((p) => [p.id, new Map()]));
  for (const c of view.mated()) {
    const [pa, pb] = [view.part(c.a.part), view.part(c.b.part)];
    if (pa.catalog.tread && pb.catalog.tread && hasType(view, c, "clip")) {
      neighbours.get(pa.id)!.add(pb.id);
      neighbours.get(pb.id)!.add(pa.id);
    } else if (hasType(view, c, "notch")) {
      const [link, sprocket] = pa.catalog.tread ? [pa, pb] : [pb, pa];
      const seats = seated.get(link.id);
      if (seats) seats.set(sprocket.id, (seats.get(sprocket.id) ?? 0) + 1);
    }
  }
  const seen = new Set<string>();
  const loops: TreadLoop[] = [];
  for (const start of links) {
    if (seen.has(start.id)) continue;
    const members: PartView[] = [];
    const stack = [start.id];
    seen.add(start.id);
    while (stack.length > 0) {
      const id = stack.pop()!;
      members.push(view.part(id));
      for (const n of neighbours.get(id)!) if (!seen.has(n)) {
        seen.add(n);
        stack.push(n);
      }
    }
    if (members.length === 1 && seated.get(start.id)!.size === 0) continue; // a spare one, a part like any other
    const seats = new Map<string, number>();
    for (const l of members) for (const [s, n] of seated.get(l.id)!) seats.set(s, (seats.get(s) ?? 0) + n);
    const closed = members.length > 2 && members.every((l) => neighbours.get(l.id)!.size === 2);
    loops.push({ kind: members[0].catalog.tread!.kind, links: members, sprockets: [...seats.keys()].map((s) => view.part(s)), closed, seats });
  }
  return loops;
}

interface Plane {
  frame: Mat3; // its y along the bars
  middle: number; // of the links on y
  bars: Vec2[]; // x and z of each, in the order of the links
}

// A placement as a frame sees it.
const seenIn = (frame: Mat3, { rotation, position }: Placement): Placement => ({ rotation: mulMat(transpose(frame), rotation), position: mulVec(transpose(frame), position) });

// The plane a tread runs in.
function planeOf(links: PartView[]): Plane {
  const [{ catalog }] = links;
  const bar = worldConnector(links[0], catalog.connectors.find((c) => c.type === "bar")!);
  const frame = frameOf(bar.axis, bar.ref);
  const bars = links.map((l) => worldPoint(seenIn(frame, l), middleOf(catalog, "bar")));
  return { frame, middle: bars[0][1], bars: bars.map(([x, , z]): Vec2 => [x, z]) };
}

// The parts a closed tread can go round that turn about a line along its bars, stand inside it and reach into the width of its links. A gear is one only where it holds a bar, and a sprocket that holds none only in the plane of the bars' middles.
function wheelsIn(view: ModelView, links: PartView[], seats: Map<string, number>): LoopWheel[] {
  const { frame, middle, bars } = planeOf(links);
  const [{ catalog: link }] = links;
  const width = worldBox(link, seenIn(frame, links[0]));
  return view.parts.flatMap((part) => {
    const core = part.catalog.tread || (part.catalog.gear && !seats.has(part.id)) ? null : coreOf(part.catalog);
    if (!core) return [];
    const own = seenIn(frame, part);
    const [x, y, z] = worldPoint(own, core.mid);
    if (Math.abs(mulVec(own.rotation, core.axis)[1]) < PARALLEL || insideBy([x, z], bars) <= 0) return [];
    const size = roundOf(part.catalog, link, y - middle);
    if (!size || (size.teeth > 0 && !seats.has(part.id) && Math.abs(y - middle) > LINE_TOLERANCE)) return [];
    const { min, max } = worldBox(part.catalog, own);
    return min[1] < width.max[1] && max[1] > width.min[1] ? [{ part, round: { at: [x, z], ...size } }] : [];
  });
}

// What a closed tread runs round: `wheels`, the sprockets and wheels inside it, those that reach no link among them, and `slack`, the studs its links are together longer than the way round them. No wheels for an open loop and a chain, and a null slack without wheels and where no fact names the link.
export function trackOf(view: ModelView, { kind, links, closed, seats }: TreadLoop): { wheels: LoopWheel[]; slack: number | null } {
  const [{ catalog }] = links;
  const { pitchLdu } = catalog.tread!;
  const wheels = closed && kind === "tread" ? wheelsIn(view, links, seats) : [];
  return { wheels, slack: wheels.length > 0 && slackRange(catalog) ? ((links.length - wayRound(wheels.map((w) => w.round), pitchLdu).pitches) * pitchLdu) / unitLdu() : null };
}

// What a designer does about a loop that does not run on what it stands round, and about a wheel with notches that holds too few of its bars.
const FIXES = {
  tread: { lay: "Lay the track round its wheels where they stand with `tread`, the further ones in `round`.", seat: "Lay the track round it where it stands with `tread`, and turn it with its shaft by its entry of the `turns` that `tread` returns." },
  chain: { lay: "Lay the chain round its two gears where they stand with `chain`.", seat: "Give it to `chain` as one of the two gears the chain runs round." },
};

// A closed tread with too few or too many links for the way round its wheels.
function lengthFindings(links: PartView[], { wheels, slack }: ReturnType<typeof trackOf>, parts: PartRef[]): Finding[] {
  if (slack === null) return [];
  const [low, high] = slackRange(links[0].catalog)!;
  if (slack >= low && slack <= high) return [];
  const [code, severity, is] = slack < low
    ? ["tread-short", "error", `${inStuds(-slack * unitLdu())} shorter than the way round its wheels`] as const
    : ["tread-slack", "warning", `${inStuds(slack * unitLdu())} longer than the way round its wheels, more than the ${studs(high * unitLdu())} it may be`] as const;
  return [{ severity, code, message: `tread of ${links.length} link(s) from ${links[0].id} is ${is}`, parts: [...wheels.map(({ part }) => refOf(part)), ...parts], fix: FIXES.tread.lay }];
}

// A loop must close on itself and run on sprockets that each hold at least two bars. A closed tread must be as long as the way round its wheels, and each of these reach its links.
export function treadFindings(view: ModelView): Finding[] {
  const findings: Finding[] = [];
  for (const loop of treadLoops(view)) {
    const track = trackOf(view, loop);
    const { wheels } = track;
    const fixes = FIXES[loop.kind];
    const parts = loop.links.slice(0, 5).map(refOf);
    if (!loop.closed) findings.push({ severity: "error", code: "tread-open", message: `tread of ${loop.links.length} link(s) from ${loop.links[0].id} is not a closed loop`, parts, fix: fixes.lay });
    const sprockets = new Set([...loop.sprockets, ...wheels.filter((w) => w.round.teeth > 0).map((w) => w.part)]);
    if (sprockets.size === 0) findings.push({ severity: "error", code: "tread-unseated", message: `tread of ${loop.links.length} link(s) from ${loop.links[0].id} sits on no sprocket`, parts, fix: fixes.lay });
    for (const s of sprockets) {
      const n = loop.seats.get(s.id) ?? 0;
      if (n < 2) findings.push({ severity: "error", code: "tread-unseated", message: `sprocket ${nameOf(s)} holds ${n || "no"} bar of the tread`, parts: [refOf(s)], fix: fixes.seat });
    }
    findings.push(...lengthFindings(loop.links, track, parts));
    for (const { part, round } of wheels.filter((w) => w.round.teeth === 0)) {
      const gap = insideBy(round.at, planeOf(loop.links).bars) - round.radius;
      if (gap >= clearLdu()) findings.push({ severity: "warning", code: "tread-clear", message: `wheel ${nameOf(part)} stands ${inStuds(gap)} clear of the links of its tread`, parts: [refOf(part)], fix: `Move it ${inStuds(gap)} towards the links, or leave it if it is no road wheel: it carries nothing, and a spring presses it there.` });
    }
  }
  return findings;
}

const PARALLEL = Math.cos((AXIS_DEGREES * Math.PI) / 180);

// The teeth of a sprocket whose notches stand one pitch apart; 0 for any other part.
function teethAt(part: CatalogPart, pitch: number): number {
  const [first, ...others] = part.connectors.filter((c) => c.type === "notch");
  if (others.length < 2) return 0;
  return Math.abs(Math.min(...others.map((c) => length(subVec(c.mid, first.mid)))) - pitch) <= LINE_TOLERANCE ? others.length + 1 : 0;
}

// The middle of a link's connectors of one type.
const middleOf = (link: CatalogPart, type: "bar" | "clip"): Vec3 => {
  const mids = link.connectors.filter((c) => c.type === type).map((c) => c.mid);
  return scaleVec(mids.reduce(addVec), 1 / mids.length);
};

// A link with its bar at one point and its clips towards the next, its inner side towards `inwards`.
function linkAlong(link: CatalogPart, bar: Vec3, next: Vec3, inwards: Vec3): Placement {
  const own = middleOf(link, "bar");
  const rotation = mulMat(frameOf(subVec(next, bar), inwards), transpose(frameOf(subVec(middleOf(link, "clip"), own), [0, 1, 0])));
  return { rotation, position: subVec(bar, mulVec(rotation, own)) };
}

// How near to a wheel's axle the bars may run for the collision check to find every link clear of it, `off` beside the links: along a straight run at six places of a link, and round the wheel with each bar as near, at four of its turns. Null for a wheel that no link reaches.
function clearOf(wheel: CatalogPart, link: CatalogPart, off: number): number | null {
  const pitch = link.tread!.pitchLdu;
  const { axis, mid } = coreOf(wheel)!;
  const along = mulMat(frameOf([0, 0, 1], [1, 0, 0]), transpose(frameOf(axis, Math.abs(axis[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0])));
  const clear = (bars: Vec3[], inwards: (bar: Vec3) => Vec3, turn: number): boolean => {
    const rotation = mulMat(rotationAbout([0, 0, 1], turn), along);
    const at: Placement = { rotation, position: subVec([0, 0, off], mulVec(rotation, mid)) };
    return bars.slice(1).every((next, k) => !collide({ catalog: wheel }, at, { catalog: link }, linkAlong(link, bars[k], next, inwards(bars[k])), () => true));
  };
  const straight = (d: number, from: number): boolean => clear([-2, -1, 0, 1, 2, 3].map((n): Vec3 => [from + n * pitch, d, 0]), () => [0, -1, 0], 0);
  const round = (d: number): boolean => {
    const step = 2 * Math.asin(pitch / 2 / d);
    const bars = [-2, -1, 0, 1, 2].map((n): Vec3 => [d * Math.sin((n + 0.5) * step), d * Math.cos((n + 0.5) * step), 0]);
    return [0, 15, 30, 45].every((turn) => clear(bars, (bar) => scaleVec(bar, -1), turn));
  };
  const nearest = pitch / 2 + LINE_TOLERANCE; // round a wheel, where two bars stand across from each other
  if (round(nearest)) return null;
  const least = (ok: (d: number) => boolean): number => {
    let [low, high] = [0, 2 * pitch];
    while (!ok(high)) [low, high] = [high, 2 * high];
    while (high - low > RADIUS_STEP) {
      const middle = (low + high) / 2;
      if (ok(middle)) high = middle;
      else low = middle;
    }
    return high;
  };
  return Math.max(least((d) => d > nearest && round(d)), ...[0, 1, 2, 3, 4, 5].map((k) => least((d) => straight(d, (k * pitch) / 6))));
}

const cleared = new WeakMap<CatalogPart, Map<string, number | null>>();

// How far from a wheel's axle the bars of a tread run, in LDU, and the wheel's teeth: a sprocket by its notches, a wheel or a pulley where the collision check finds it clear, whichever way round it stands. `off`: LDU of its middle from the middle of the links, along the axle. Null for a part that a tread does not go round, or that stands beside it.
export function roundOf(wheel: CatalogPart, link: CatalogPart, off: number): { radius: number; teeth: number } | null {
  const pitch = link.tread!.pitchLdu;
  const teeth = teethAt(wheel, pitch);
  if (teeth > 0) return { radius: pitch / (2 * Math.sin(Math.PI / teeth)), teeth };
  const { wheel: rolls, pulley } = kit().parts.is(wheel);
  if (!(rolls || pulley) || !coreOf(wheel)) return null;
  const beside = Math.round(Math.abs(off));
  const key = `${link.id} ${beside}`;
  const kept = cleared.get(wheel) ?? new Map<string, number | null>();
  cleared.set(wheel, kept);
  if (!kept.has(key)) {
    const ways = (beside === 0 ? [0] : [beside, -beside]).flatMap((z) => clearOf(wheel, link, z) ?? []);
    kept.set(key, ways.length > 0 ? Math.max(...ways) + LINE_TOLERANCE : null);
  }
  const radius = kept.get(key)!;
  return radius === null ? null : { radius, teeth: 0 };
}

// How much longer than the way round its wheels the links of a tread are together, studs; null where no fact names the link.
export function slackRange(link: CatalogPart): [low: number, high: number] | null {
  const slack = knownIfAny(`tread-${link.id}-slack`);
  return slack && [slack.low - DRAWN, slack.high + DRAWN];
}
