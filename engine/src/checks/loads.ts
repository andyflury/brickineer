// The load of every motor: what the parts of its train take when what it turns is held fast, against what they bear.
import { stallMost, sureText } from "../catalog/limits.ts";
import type { LoadLimit } from "../catalog/limits.ts";
import { getPart, loadCatalog } from "../catalog/load.ts";
import { neighbours, reached } from "../graph.ts";
import { kit } from "../kit.ts";
import { inWords, knownIfAny } from "../knowledge/load.ts";
import type { Known } from "../knowledge/load.ts";
import type { Network } from "./mechanism/network.ts";
import { onSpindle } from "./mechanism/solver.ts";
import type { Analysis } from "./mechanism/solver.ts";
import { isBare, mayIdle, turningLinks } from "./mechanism/sweep.ts";
import type { Shaft, Train } from "./motion.ts";
import type { Finding } from "./report.ts";
import type { Skid } from "./vehicle.ts";
import { nameOf } from "./view.ts";
import type { ModelView } from "./view.ts";

// What a part of a train takes.
interface Taken {
  part: string;
  motors: string[]; // that turn it
  ncm: number; // the sum over these motors of the highest stall torque, or the catalog's while nobody has measured that, times its pull on the part, in whole N·cm
  slips: string[]; // the slip gears, and the parts bent between others, that spare it: while they slip, no motor or only motors that stay under its limit push on it
}

interface Limited extends Taken {
  limit: LoadLimit;
}

// The part of a motor's train that comes nearest its measured limit, or goes furthest beyond; one over its limit that no slip gear spares comes before all others.
export interface Load extends Limited {
  driver: string; // the motor
  unmeasured: Taken | null; // the part whose limit nobody measured that takes the most, one that no slip gear spares before one that is spared
}

const share = ({ ncm, limit }: Limited): number => ncm / limit.ncm!;
const isSpared = ({ slips }: Taken): boolean => slips.length > 0;
export const exposed = (x: Limited): boolean => !isSpared(x) && share(x) >= 1;
const worstFirst = (a: Limited, b: Limited): number => Number(exposed(b)) - Number(exposed(a)) || share(b) - share(a);

export const shaftWith = (t: Train, id: string): Shaft | undefined => t.shafts.find((s) => s.parts.includes(id));

// The most the motor of a train puts on its output, N·cm, or what the catalog says it surely gives while nobody has measured that.
export function stallOf(view: ModelView, { driver }: Train): number {
  const motor = getPart(view.part(driver).part);
  return stallMost(motor) ?? motor.motor!.stallTorqueNcm;
}

const byMotor = (t: Train): boolean => !t.hand && t.push === undefined;

// The trains whose motors push together with that of `t`, itself among them: those whose own shaft it turns. On two sides of a differential motors do not, as there each only holds against the other.
export const together = (t: Train, trains: Train[]): Train[] => trains.filter((o) => byMotor(o) && !o.locked && o.shafts.slice(0, 1).some((own) => shaftWith(t, own.parts[0])));

// The bodies that a body turns or is turned by, through these couplings and its shaft.
export const besideOf = (analysis: Analysis, couplings = analysis.net.couplings): ((body: number) => number[]) =>
  neighbours(turningLinks({ ...analysis, net: { ...analysis.net, couplings } }).map(({ a, b }) => [a, b]));

// The sprockets of each tread; those of a chain are none.
const treadSprockets = ({ loops }: Network): Set<string>[] => loops.filter((l) => l.kind === "tread").map((l) => new Set(l.sprockets.map((p) => p.id)));

// The shafts of a train that its driver reaches through a tread alone. A track held fast keeps the drive from them.
export function behindTreads({ shafts }: Train, analysis: Analysis): Set<Shaft> {
  const { net, mech } = analysis;
  const treads = treadSprockets(net);
  if (treads.length === 0) return new Set();
  const without = net.couplings.filter(({ shafts }) => shafts.length < 2 || !treads.some((on) => shafts.every((id) => on.has(id))));
  const bodiesOf = (s: Shaft): number[] => s.parts.map((id) => mech.bodyOf(id));
  const turned = new Set(shafts.flatMap(bodiesOf));
  const [all, direct] = [net.couplings, without].map((couplings) => new Set(reached(shafts.slice(0, 1).flatMap(bodiesOf), besideOf(analysis, couplings), (b) => turned.has(b))));
  return new Set(shafts.filter((s) => bodiesOf(s).some((b) => all.has(b)) && !bodiesOf(s).some((b) => direct.has(b))));
}

// The shafts of a train that only turn along: a clutch gear with nothing but the gear that turns it, what leads to nothing but such gears, and what a tread alone turns, such as its idler; none that carries, moves or winds something itself or leads to one behind the tread that does. `next`: besideOf the bodies.
export function idleIn(train: Train, analysis: Analysis, next: (b: number) => number[]): Set<Shaft> {
  const { shafts, moves } = train;
  const { net, mech } = analysis;
  const bodies = new Map(shafts.map((s) => [s, new Set(s.parts.map((id) => mech.bodyOf(id)))]));
  const beside = new Map(shafts.map((s) => {
    const around = new Set([...bodies.get(s)!].flatMap(next));
    return [s, shafts.filter((o) => o !== s && [...bodies.get(o)!].some((b) => around.has(b)))];
  }));
  const turned = new Set([...bodies.values()].flatMap((own) => [...own]));
  const others = new Set(moves.map((id) => mech.bodyOf(id)).filter((b) => !turned.has(b)));
  const ties = [...mech.live.map(({ a, b }) => [a, b]), ...net.couplings.map((c) => c.parts.map((p) => mech.bodyOf(p)))];
  const behind = behindTreads(train, analysis);
  const treads = treadSprockets(net);
  // A sprocket bears its track, but not one that the track turns.
  const bears = (s: Shaft): boolean => !s.parts.every((id) => (treads.some((on) => on.has(id)) ? behind.has(s) : isBare(net.view.part(id))))
    || net.view.strands.some(({ start }) => start !== null && s.parts.includes(start.part))
    || ties.some((on) => on.some((b) => bodies.get(s)!.has(b)) && on.some((b) => others.has(b)));
  const isFree = (s: Shaft): boolean => beside.get(s)!.length < 2 && s.parts.every((id) => mayIdle(net.view.part(id))) && !bears(s);
  const isLed = (s: Shaft): boolean => behind.has(s) && !reached([s], (x) => beside.get(x)!, (x) => behind.has(x)).some(bears);
  const idle = new Set(shafts.filter((s) => isFree(s) || isLed(s)));
  for (let before = 0; before < idle.size;) {
    before = idle.size;
    for (const s of shafts) {
      const on = beside.get(s)!.filter((o) => !idle.has(o)).length;
      if (on < beside.get(s)!.length && on <= (s === shafts[0] ? 0 : 1) && !bears(s)) idle.add(s);
    }
  }
  return idle;
}

// What a motor puts on each part of its train, N·cm per N·cm at the motor, without friction; nothing on one that only turns along. It is the reduction to its shaft, and behind either side of a differential whose case it turns half of what turns the case, whatever the speeds of the two. Sides that are geared to each other keep the reduction, as one held fast may take all of it.
export function pullOn(train: Train, analysis: Analysis): Map<string, number> {
  const { net: { view }, mech } = analysis;
  const next = besideOf(analysis);
  const idle = idleIn(train, analysis, next);
  const shafts = train.shafts.filter((s) => !idle.has(s));
  const ratios = new Map(shafts.flatMap((s) => s.parts.map((id) => [mech.bodyOf(id), Math.abs(s.ratio)] as const)));
  const pull = new Map(ratios);
  for (const p of view.parts.filter((x) => x.catalog.differential)) {
    const body = mech.bodyOf(p.id);
    const turned = ratios.get(body);
    if (turned === undefined) continue;
    const planets = mech.live.filter((x) => (x.a === body || x.b === body) && onSpindle(view, x.joint)).map((x) => (x.a === body ? x.b : x.a));
    const outside = (b: number): boolean => ratios.has(b) && b !== body && !planets.includes(b);
    const sides = [...new Set(planets.flatMap(next))].filter(outside).map((side) => ({ side, behind: reached([side], next, outside) }));
    const bySide = sides.some(({ behind }) => behind.includes(mech.bodyOf(train.shafts[0].parts[0])));
    const tied = sides.some(({ side, behind }) => sides.some((s) => s.side !== side && behind.includes(s.side)));
    if (bySide || tied) continue;
    for (const { side, behind } of sides) for (const b of behind) pull.set(b, (pull.get(b)! * turned) / (2 * ratios.get(side)!));
  }
  return new Map(shafts.flatMap((s) => s.parts.map((id) => [id, pull.get(mech.bodyOf(id))!] as const)));
}

// What the motors of these trains together put on a part they turn, each by its pulls; null for a part of a kind nobody measured and one that only turns along.
function takenBy(view: ModelView, trains: { train: Train; pull: Map<string, number> }[], id: string): Limited | null {
  const { record, part } = view.part(id);
  const limit = kit().parts.limit(getPart(part)); // of the whole part: a body does not say what joint it belongs to
  if (!limit) return null;
  const pushes = trains.flatMap(({ train, pull }) => {
    const by = pull.get(id);
    return by === undefined ? [] : [{ motor: train.driver, ncm: stallOf(view, train) * by, slips: shaftWith(train, id)!.slips }];
  });
  if (pushes.length === 0) return null;
  const sum = (of: typeof pushes): number => Math.round(of.reduce((n, p) => n + p.ncm, 0));
  const bare = sum(pushes.filter((p) => p.slips.length === 0));
  const spared = limit.ncm === null ? bare === 0 : bare < limit.ncm;
  return { part: record, motors: pushes.map((p) => p.motor), ncm: sum(pushes), slips: spared ? [...new Set(pushes.flatMap((p) => p.slips))] : [], limit };
}

// One load for each motor that is not locked and puts a load on a part with a measured limit, the worst first. `among`: the parts that are looked at.
export function loadsOf(view: ModelView, trains: Train[], analysis: Analysis, among: (load: Limited) => boolean = () => true): Load[] {
  const running = trains.filter((t) => byMotor(t) && !t.locked);
  const pulls = new Map(running.map((t) => [t, pullOn(t, analysis)]));
  return running.flatMap((t): Load[] => {
    const pushing = together(t, running).map((train) => ({ train, pull: pulls.get(train)! }));
    const taken = t.shafts.flatMap((s) => s.parts.flatMap((id) => takenBy(view, pushing, id) ?? []));
    const [worst] = taken.filter((x) => x.limit.ncm !== null && among(x)).sort(worstFirst);
    if (!worst) return [];
    const [unknown] = taken.filter((x) => x.limit.ncm === null).sort((a, b) => Number(isSpared(a)) - Number(isSpared(b)) || b.ncm - a.ncm);
    return [{ driver: t.driver, ...worst, unmeasured: unknown ? { part: unknown.part, motors: unknown.motors, ncm: unknown.ncm, slips: unknown.slips } : null }];
  }).sort(worstFirst);
}

// How a line names what skids: the tyres of wheels, or a track.
const TYRES = { skid: "the tyres skid", under: "the driven wheels", near: "the wheels", blocked: "both driven wheels", smaller: "wheels" };
const TRACK: typeof TYRES = { skid: "the track slips", under: "the track", near: "the sprockets", blocked: "the track", smaller: "sprockets" };
const wordsOf = ({ link }: Skid): typeof TYRES => (link === null ? TYRES : TRACK);

// The way out for a vehicle: the strongest weaker motor that stays under the limit, where one motor alone turns the part. `skidding`: N·cm on it while `skid` lasts.
function vehicleFix(view: ModelView, { motors, ncm, limit }: Load, skid: Skid, skidding: number): string {
  const { near, blocked, smaller } = wordsOf(skid);
  const own = motors.length === 1 ? stallMost(getPart(view.part(motors[0]).part)) : null;
  const measured = [...loadCatalog().values()].flatMap((p) => (p.motor ? [{ id: p.id, stall: stallMost(p) }] : [])).filter((m): m is { id: string; stall: number } => m.stall !== null);
  const [weaker] = own === null ? [] : measured.map((m) => ({ ...m, ncm: Math.round((ncm * m.stall) / own) }))
    .filter((m) => m.stall < own && m.ncm < limit.ncm!).sort((a, b) => b.stall - a.stall);
  const less = weaker ? `Take motor ${weaker.id} instead, which puts ${weaker.ncm} N·cm there` : `Reduce nearer to ${near}`;
  return `${less}, or never block ${blocked}${skidding >= limit.ncm! ? `, and build a lighter body or take smaller ${smaller}` : ""}.`;
}

// What the load of a vehicle rests on: the published stall torque of each motor, as they are named, the grip and the weight.
function assumedText(view: ModelView, motors: string[], skid: Skid): string {
  const { wheel, link, grip, tested, grams } = skid;
  const stalls = motors.flatMap((id) => stallMost(getPart(view.part(id).part)) ?? []);
  const holds = link === null ? view.part(wheel).part : `tread ${link}`;
  return [
    ...(stalls.length > 0 ? [`stall torque ${stalls.join(" and ")} N·cm, the higher published`] : []),
    `grip ${grip}${tested ? ` of ${holds}` : `, the highest measured, as ${holds} is untested`}`, `all ${Math.round(grams)} g on ${wordsOf(skid).under}`,
  ].join("; ");
}

// What is known of the torque at which a slip gear slips, after the gear's name.
export const slipWords = (known: Known | null): string => (known ? `which slips at ${inWords(known, "en")}` : "whose torque is not measured");

// A result, or a warning where the part lies between the motor and a wheel or track the model stands on and can pass its limit with no slip gear that spares it. `skid`: of the wheels or the track it leads to.
export function loadFinding(view: ModelView, load: Load, skid: Skid | null = null): Finding {
  const { driver, part, motors, ncm, limit, slips, unmeasured } = load;
  const names = (ids: string[]): string => ids.map((id) => nameOf(view.part(id))).join(" and ");
  const slipper = (id: string): string => (view.byId.has(id) ? nameOf(view.part(id)) : `the ${id}`); // a gear, or a part bent between others
  const slip = (own: string[]): string => `unless ${own.map(slipper).join(" and ")} ${own.length > 1 ? "slip" : "slips"}`;
  // The torques at which what spares the part slips: once for all when none is measured, else one by one.
  const torques = slips.map((id) => ({ id, known: knownIfAny(`clutch-${view.numberOf(id)}-slip-torque`) }));
  const slipping = torques.length > 1 && torques.some((t) => t.known) ? torques.map((t) => `${slipper(t.id)} ${slipWords(t.known)}`).join(" and ") : slipWords(torques[0]?.known ?? null);
  const sumOf = (of: string[]): string => (of.length > 1 ? `, the sum of what ${names(of)} put on it` : "");
  const does = view.part(driver).function;
  const unsure = motors.map((id) => ({ id, catalog: getPart(view.part(id).part) })).filter((m) => stallMost(m.catalog) === null); // a part may take more from these
  const over = ncm >= limit.ncm!;
  const upTo = unsure.length === 0 ? "up to " : "";
  const sum = sumOf(motors);
  const vehicle = exposed(load) ? skid : null;
  const skidding = vehicle && Math.round(ncm * vehicle.share);
  const slides = vehicle === null ? "" : vehicle.share < 1 ? `, ${skidding} while ${wordsOf(vehicle).skid}` : `, and ${motors.length > 1 ? "the motors stall" : "the motor stalls"} before ${wordsOf(vehicle).skid}`;
  const takes = unsure.length === 0 && !over
    ? `takes at most ${ncm} N·cm${sum && `${sum},`} of the ${limit.ncm} at which ${limit.gives}`
    : `takes ${upTo}${ncm} N·cm without friction${sum}${slides}${unsure.map((m) => `, as ${names([m.id])} ${sureText(m.catalog.motor!.stallTorqueNcm)}`).join("")}; ${limit.gives} from about ${limit.ncm}${slips.length > 0 ? `, ${slip(slips)} first, ${slipping}` : ""}`;
  const unknown = unmeasured ? `; ${names([unmeasured.part])} takes ${upTo}${unmeasured.ncm}${sumOf(unmeasured.motors)}${unmeasured.slips.length > 0 ? ` ${slip(unmeasured.slips)}` : ""}, and what it stands is ${kit().parts.limit(getPart(view.part(unmeasured.part).part))!.gives.replace("; ", ": ")}` : "";
  const fixOver = `Let nobody hold it while the motor runs, ${slips.length > 0 ? "or reduce nearer to the load" : `reduce nearer to the load, or set a slip gear ${kit().parts.slipGear} ahead of that shaft`}.`;
  const message = `if what ${names([driver])}${does === undefined ? "" : ` "${does}"`} turns is held fast, ${names([part])} ${takes}${unknown}`;
  const parts = [...new Set([driver, part, ...slips, ...(unmeasured ? [unmeasured.part, ...unmeasured.slips] : [])])].map((id) => ({ id, part: view.numberOf(id) }));
  if (vehicle) return { severity: "warning", code: "drive-load", message: `${message}. Assumed: ${assumedText(view, motors, vehicle)}.`, parts, fix: vehicleFix(view, load, vehicle, skidding!) };
  return {
    severity: "info", code: "shaft-load", message, parts,
    fix: over ? fixOver : unsure.length === 0 && !unmeasured ? "No measured limit is reached." : "Let nobody hold it while the motor runs: nobody has measured whether it bears that.",
  };
}
