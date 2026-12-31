// How a view moves: the reading its mechanism is solved in, what each motor, hand and spring moves, and every pose of its travel, with what ends it and what meets on the way.
import { CELL, voxelsOf } from "../../catalog/voxels.ts";
import type { BendLimit } from "../../catalog/types.ts";
import { worldPoint } from "../../dsl/placement.ts";
import type { Placement } from "../../dsl/placement.ts";
import { lineMeasure, LINE_TOLERANCE, worldConnector } from "../../dsl/seat.ts";
import { neighbours, reached } from "../../graph.ts";
import { kit } from "../../kit.ts";
import { addVec, cross, dot, LDU_MM, length, movePoint, mulMat, mulVec, scaleVec, sineAxis, STILL, subVec, transpose, unit } from "../../math.ts";
import type { Mat3, RigidMove, Vec3 } from "../../math.ts";
import { collide } from "../collision.ts";
import { gramsOf, heaviest } from "../mass.ts";
import type { Shaft, Stepped, Train } from "../motion.ts";
import { worldBox } from "../overlap.ts";
import type { Box } from "../overlap.ts";
import { trackOf } from "../treads.ts";
import { nameOf, sameLine } from "../view.ts";
import type { ModelView, PartView } from "../view.ts";
import { tiedBy } from "./kind.ts";
import type { Coupling, Ends, ToothRing } from "./kind.ts";
import { connectorLine, LOOSE, networkOf, SCALE, slides, turnsOnLine } from "./network.ts";
import type { MechanismJoint } from "./network.ts";
import { analyse, CLOSES, driveOf, follow, furtherOn, jointSpeed, lockedCouplings, onSpindle } from "./solver.ts";
import type { Analysis, Component, Drive, Mechanism, Movement, Solved, State, Velocity } from "./solver.ts";
import { pairKey, zonesOf } from "./zones.ts";

const SAMPLES_PER_TURN = 73; // positions in a turn of a body; no divisor of 360, so that shafts and holes on one lattice do not line up at every one
const STROKE_SAMPLES = 36; // positions in the range of a joint
const SAMPLES = 239; // positions one way, at most; a prime, so that no gear ratio brings a faster shaft back to the same few angles
const FINER = 4; // times as many where a relation by place asks for finer steps
const SPARED = 199; // positions of a range, or of a full turn, above which large bodies turn further between two
const PUSH_STEP = 5; // LDU between two positions of a driver that slides
const LOOP_TURN = 10; // degrees and
const LOOP_SHIFT = 8; // LDU a joint of a loop moves between two solved poses, but
const LOOP_LEAST = 0.05; // of the driver's coordinate, 0.14 degrees, lies between them at least, as near its dead point a loop moves ever faster
const END_HALVINGS = 12; // of the last position, down to the end of a way
const TOUCH_HALVINGS = 5; // down to where two parts first meet
const REFINED = 8; // pairs of a run whose first touch is looked for
const SLIGHT = 12; // LDU^3 up to which teeth whose ring cuts in less only brush a part without teeth, and nothing meets in a drawing that is off
const STOP_PLAY = 5; // degrees or LDU of the driver between a stop other than a track and what stands beside it
export const STANDS = 1e-6; // turns per turn of the driver below which a body stands still
const ROOM = 0.5; // LDU by which a loop may miss before it binds
const NEARER = 1; // LDU^2, by which one way on from a dead point has to lead nearer to the first build than the other
const DRAWN_OUT = 0.05; // LDU by which a joint may be drawn out before the drawing is off there: a lock or a bind is read again with room for it, and a SLIGHT overlap on the way of what moves through it does not count
const HARDLY = 1; // degrees or LDU: a driver that meets an end within it both ways cannot move
const IN_A_RANGE = 1e-3; // LDU or degrees by which a joint may pass its range
const RETURNED = 0.01; // share of its range within which a joint is back where it began
const WHOLE = 1e-3; // turns by which a hinge may miss a whole number of them
const RESTS = 1e-3; // degrees from one pose to the next up to which a shaft that is taken along by whole teeth stands still
const NEARLY = 0.03; // teeth by which a swing may fall short of a whole number of them, as it is followed in poses
const FASTER = 8; // times as many poses, at most, in a round of the slowest shaft of a drive where others turn faster
const BACK_ON = 0.5; // LDU within which a part is back where it stood on what it runs out of
const MOVES = 1e-4; // LDU or degrees of a joint per unit of the driver, above which it moves
const TELLS = 0.01; // the same for a joint that tells how far a servo has turned
export const SERVO_PLAY = 5; // degrees a pose may take a servo past its travel
const ALIKE = 1; // degrees within which two arcs are as long
const EVEN = 1e-3; // share by which a speed may differ from pose to pose and count as the same
const EITHER_WAY = 4; // of a coordinate, 11 degrees, that a loop's fastest body turns from one of these poses to the next
const SPINS_BACK = 1e-3; // turns per turn of the driver above which a thread is turned
const LOOSE_PAIRS = 3; // pairs of bodies that move in both of two movements when these share a loop
const SHARE = 0.02; // of the fastest pair's movement, above which a pair takes part in one
export const MOVED = 0.5; // LDU a part comes from its place and
export const MOVED_TURN = 0.3; // degrees its body turns, from either of which on a driver moves it; the solver lets it creep by less
const USUAL = 0.9; // of the positions of a run, at which a joint turns no faster than it usually does
const NEXT_TO_NOTHING = 1e-3; // of the fastest joint of the same loops
const TINY = 1e-9;

const DEGREES = 180 / Math.PI;
const PAST = " from just past its dead centre";

// Whether what slips are gears, which turn on their shafts, or some of it a part bent between others, which a finding names.
export const areClutches = (view: ModelView, slips: string[]): boolean => slips.every((id) => view.byId.has(id));
export const driverText = (view: ModelView, { by, id, joint }: Pick<Driver, "by" | "id" | "joint">): string => `${{ motor: "motor", hand: "the hand on", spring: "shock absorber", push: `the ${joint.pushed?.by}` }[by]} ${nameOf(view.part(id))}`;
// A motor, and what moves by itself, goes on where a hand feels an end and stops.
export const isPowered = ({ by }: Pick<Driver, "by">): boolean => by === "motor" || by === "push";

// A part that is no load: one with teeth of which no kind says that it is one, an axle, a pin, also one that ends in a stud or a ball, or a bush.
export const isBare = (p: PartView): boolean =>
  (p.catalog.gear !== undefined && !kit().motion.some((k) => k.loads?.(p))) || p.catalog.connectors.every((c) => c.type === "stud" || c.type === "towball" || kit().shafts.plain.includes(c.type)) || kit().parts.is(p.catalog).sleeve;

// A part that only joins axles end to end.
export const isAxleConnector = ({ catalog }: PartView): boolean => {
  const [line, ...others] = catalog.connectors.map((c) => ({ point: c.mid, axis: c.axis }));
  return kit().parts.is(catalog).joiner && others.every((l) => sameLine(line, l, LINE_TOLERANCE));
};

export const moved = (p: Placement, m: RigidMove): Placement => ({ rotation: mulMat(m.rotation, p.rotation), position: movePoint(m, p.position) });

const within = (a: RigidMove, b: RigidMove, turn: number, shift: number): boolean => a.rotation.every((v, i) => Math.abs(v - b.rotation[i]) < turn) && a.shift.every((v, i) => Math.abs(v - b.shift[i]) < shift);
const sameMove = (a: RigidMove, b: RigidMove): boolean => within(a, b, 1e-6, 1e-3);
// Whether a body stands where it stood, but for what a solver leaves open.
export const samePlace = (a: RigidMove, b: RigidMove): boolean => within(a, b, 1e-4, 0.02);

// Whether the body of these parts has moved from one place to another. Two rotations an angle apart differ by 2 sqrt(2) sin(angle / 2) over their nine numbers.
const hasMoved = (from: RigidMove, to: RigidMove, parts: PartView[]): boolean =>
  Math.hypot(...from.rotation.map((v, i) => v - to.rotation[i])) >= 2 * Math.SQRT2 * Math.sin(MOVED_TURN / 2 / DEGREES) || parts.some(({ position }) => length(subVec(movePoint(to, position), movePoint(from, position))) >= MOVED);

// How a body has moved as another sees it.
export function against(base: RigidMove, m: RigidMove): RigidMove {
  const back = transpose(base.rotation);
  return { rotation: mulMat(back, m.rotation), shift: mulVec(back, subVec(m.shift, base.shift)) };
}

// How far a rotation turns about an axis, degrees, -180 to 180.
const turnAbout = (r: Mat3, axis: Vec3): number => Math.atan2(dot(sineAxis(r), axis), (r[0] + r[4] + r[8] - 1) / 2) * DEGREES;

export interface End {
  kind: "range" | "out" | "bend" | "binds" | "stop" | "table" | "held" | "unswept"; // held: by a coupling that holds one way
  text: string;
  parts: string[]; // whose range or bend limit it is, that run out of each other or that bind
  met: { a: PartView; b: PartView; at: Vec3; clutches: string[] } | null; // at a stop, with the slip clutches, or the parts bent between others, that slip there
}

// Where two parts meet: by the volume they share, or by how deep the teeth of a gear reach into a part without teeth.
export interface Contact {
  at: Vec3;
  volume: number | null; // LDU^3
  teeth: { gear: PartView; depth: number } | null; // LDU
}

export interface Hit {
  a: PartView;
  b: PartView;
  contact: Contact;
  at: number; // of the driver
  state: State; // that the contact was read in, at that position or the next one looked at
  fall: { part: PartView; by: Coupling } | null; // the one of the two that something presses on, where it comes to rest on the other as it falls back behind what pushes it, and what that is
}

// Two parts that overlap on the way by less than SLIGHT, and the joint drawn out for which that does not count.
export interface PassedOver {
  a: PartView;
  b: PartView;
  volume: number; // LDU^3, the most
  out: DrawnOut;
}

// A driver followed from one pose to its ends.
export interface Run {
  from: string; // the pose it starts from in words, empty for the built one
  start: number; // of the driver there, where that is a pose of a run before it
  at: number[]; // degrees or LDU of the driver from that pose, rising
  states: State[]; // at each of these positions
  ends: [End | null, End | null]; // what stopped it each way; null: it came all the way round
  steps: Stepped[]; // the shafts it takes along by whole teeth
  hits: Hit[]; // each pair once in all runs of the driver, and once in a run that comes to rest on each other
  passed: PassedOver[]; // each pair once
  pairs: number; // tested
  miss: number; // LDU, the worst closure of a loop
}

// Whether a run came all the way round, the one way or, where nothing holds it back, either way.
export const comesRound = ({ ends }: Pick<Run, "ends">): boolean => ends.some((e) => e === null) && ends.every((e) => e === null || e.kind === "held");

// Couplings that nothing lets move, of one set of bodies that turn each other.
export interface Lock {
  couplings: Coupling[];
  drivers: string[]; // of the same set, which cannot turn them
}

// Why a driver does not move its load.
export type Fault =
  | { kind: "locked"; set: boolean } // set: a lock of the reading names it
  | { kind: "stands" } // it meets an end at once both ways
  | { kind: "loose"; movement: Movement; part: PartView; hinge: PartView }; // it can make this movement instead, in which the part swings about the hinge

export interface Driver {
  id: string; // the motor, the part a hand turns or pushes, the shock absorber, or the part whose halves move by themselves
  by: Drive["by"];
  joint: MechanismJoint;
  drive: Drive | null; // null: its joint's two bodies are one
  unit: "degrees" | "LDU";
  fault: Fault | null;
  backwards: Coupling[]; // the threads it would have to turn from the side they are not turned from
}

export interface DriverMotion extends Driver {
  turned: number; // degrees a servo stands from the middle of its travel, which servoStands finds; 0 for any other driver
  runs: Run[]; // from the built pose, then from either end of the travel of each spring it shares loops with; none where it is locked or loose
  train: Train | null; // null for a spring
}

// A view read once, before anything is swept.
interface Reading {
  analysis: Analysis;
  slides: boolean; // axles slide in round holes when pushed
  locks: Lock[];
  drivers: Driver[];
}

// The joint drawn furthest out, and by how much.
export interface DrawnOut {
  a: PartView;
  b: PartView;
  by: number; // LDU
}

export interface Motion {
  analysis: Analysis;
  locks: Lock[];
  drivers: DriverMotion[];
  drawnOff: DrawnOut | null; // the reading with room for this joint stands
}

// The heaviest of the bodies that joints lead to from one.
function heaviestFrom(mech: Mechanism, body: number): number {
  const root = mech.rootOf(body);
  return mech.ids.flatMap((_, b) => (mech.rootOf(b) === root ? [{ b, grams: gramsOf(mech.partsOf(b)) }] : [])).reduce((x, y) => (y.grams > x.grams ? y : x)).b;
}

const bodyPair = (a: number, b: number): string => pairKey(String(a), String(b));

// The bodies on either side of a driver: the one it turns and the one it stands on. A joint that moves by itself may swing between the two it moves, so what it does is seen from the heaviest.
export function sidesOf(mech: Mechanism, { id, by, joint }: Pick<Driver, "id" | "by" | "joint">): { rotor: number; stator: number } {
  const [a, b] = [mech.bodyOf(joint.a), mech.bodyOf(joint.b)];
  if (by === "push") {
    const stator = heaviestFrom(mech, a);
    return { rotor: b === stator ? a : b, stator };
  }
  return by === "hand" && mech.bodyOf(id) === a ? { rotor: a, stator: b } : { rotor: b, stator: a };
}

interface Link {
  a: number; // bodies
  b: number;
}

// A joint whose two bodies are one shaft: an axle in the hole of a shaft joint, or two that a slide with detents joins.
const oneShaft = (j: MechanismJoint): boolean => j.type === "prismatic" && (j.hold === "fit" || j.detent);

// The toothed rings of the parts of a view.
export const ringsIn = (view: ModelView): ToothRing[] => view.parts.flatMap((p) => kit().motion.flatMap((k) => k.rings?.(p) ?? []));

// The bodies that couplings turn by each other; none by one that holds one way, behind which no shaft has a ratio.
const coupledLinks = (mech: Mechanism, couplings: Coupling[]): Link[] => couplings.filter((c) => c.shafts.length > 1 && !c.oneWay).map(({ shafts: [a, b] }) => ({ a: mech.bodyOf(a), b: mech.bodyOf(b) }));

// The bodies that turn each other: by couplings, as one shaft, across a shaft joint, and on the spindle of a differential.
export function turningLinks({ net, mech }: Analysis): Link[] {
  return [
    ...coupledLinks(mech, net.couplings),
    ...mech.live.filter(({ joint: j }) => j.type === "universal" || j.type === "cv" || oneShaft(j) || onSpindle(net.view, j)).map(({ a, b }) => ({ a, b })),
  ].filter(({ a, b }) => a !== b);
}

// Turns per turn of the driver, of one body against another.
export const turnsOf = (v: Velocity[], body: number, base: number): number => length(subVec(v[body].w, v[base].w)) * SCALE;

// Whether one body moves against another at these speeds.
export function goesAgainst(mech: Mechanism, v: Velocity[], body: number, base: number): boolean {
  const { position } = mech.partsOf(body)[0];
  return turnsOf(v, body, base) > STANDS || length(subVec(v[body].v(position), v[base].v(position))) > MOVES;
}

// How everything moves with a driver at the pose of its rates and at one to either side, where it gets there.
function eitherWay(an: Analysis, drive: Drive): { s: State; v: Velocity[] }[] {
  const { mech, levels } = an;
  const { at, rate, stages, coord, way, stiff } = drive;
  const v = mech.velocity(at, rate);
  const barred = stages.at(-1)!.loops.filter((j) => !mech.isPlain(j)).flatMap((j) => [j, ...mech.joinedBy(j)]).map((j) => turnsOf(v, mech.bodyOf(j.a), mech.bodyOf(j.b)));
  const by = EITHER_WAY / Math.min(1, Math.max(SHARE, ...barred));
  const beside = [by, -by].map((x) => follow(an, drive, at, x)).filter((x) => x.miss <= ROOM).map(({ state }) => state);
  return [{ s: at, v }, ...beside.map((s) => ({ s, v: mech.velocity(s, mech.rates(s, stages[0], coord, stiff, levels, way).rate.map((r) => r * way)) }))];
}

const isEven = (speed: number, others: number[]): boolean => others.every((x) => Math.abs(x - speed) <= EVEN * Math.abs(speed));

// The shafts that a loop of bars turns and that a coupling ties to another, each linked to the body of the loop that the driver turns through `links`; none that only rides on that body. even: in one ratio with it, as coupling rods do.
function throughBars(an: Analysis, driver: Driver, links: Link[]): { link: Link; even: boolean }[] {
  const { mech } = an;
  const loops = driver.drive!.stages.at(-1)!.loops.filter((j) => !mech.isPlain(j));
  if (loops.length === 0) return [];
  const own = turnedBy(an, driver, links);
  const { stator } = sidesOf(mech, driver);
  const poses = eitherWay(an, driver.drive!);
  return loops.flatMap((loop) => {
    const on = [...new Set([loop, ...mech.joinedBy(loop)].flatMap((j) => [mech.bodyOf(j.a), mech.bodyOf(j.b)]))];
    const from = on.find((b) => own.has(b));
    if (from === undefined) return [];
    return on.filter((b) => !own.has(b) && b !== stator && links.some((l) => l.a === b || l.b === b)).flatMap((b) => {
      const [speed, ...others] = poses.map(({ v }) => turnsOf(v, b, stator));
      const rides = poses.every(({ s, v }) => {
        const p = movePoint(s.moves[b], mech.partsOf(b)[0].position);
        return length(subVec(v[b].v(p), v[from].v(p))) <= MOVES;
      });
      return Math.max(speed, ...others) > STANDS && !rides ? [{ link: { a: from, b }, even: isEven(speed, others) }] : [];
    });
  });
}

// The shafts that a driver may take along past a coupling that holds one way and turns by no other link.
const takenAlong = ({ mech }: Analysis, { drive }: Driver, own: ReadonlySet<number>): { part: string; body: number; tooth: number }[] => {
  const all = drive!.stages.at(-1)!.couplings.flatMap(({ oneWay, tooth, parts }) => (oneWay && tooth !== undefined ? [{ part: parts.at(-1)!, body: mech.bodyOf(parts.at(-1)!), tooth }] : []));
  return all.filter((x, i) => !own.has(x.body) && all.findIndex((o) => o.body === x.body) === i);
};

// The bodies a driver turns through these links, its own first. The way ends at a body that stands still.
function turnedBy(an: Analysis, driver: Driver, links: Link[]): Set<number> {
  const { rotor, stator } = sidesOf(an.mech, driver);
  const v = an.mech.velocity(driver.drive!.at, driver.drive!.rate);
  const out = new Set([rotor]);
  for (const body of out) for (const { a, b } of links) {
    const next = a === body ? b : b === body ? a : null;
    if (next === null || out.has(next) || next === stator || turnsOf(v, next, stator) <= STANDS) continue;
    out.add(next);
  }
  return out;
}

// The locked couplings by the set of bodies that turn each other, with the bodies of the set. A set does not reach through what a driver stands on.
function locksOf(an: Analysis, links: Link[], stators: Set<number>): { lock: Lock; bodies: Set<number> }[] {
  const { mech } = an;
  const dead = lockedCouplings(an);
  if (dead.length === 0) return [];
  const set = mech.ids.map((_, b) => b);
  for (const { a, b } of links) if (!stators.has(a) && !stators.has(b) && set[a] !== set[b]) {
    const [keep, drop] = [set[a], set[b]];
    set.forEach((s, i) => { if (s === drop) set[i] = keep; });
  }
  const setOf = (c: Coupling): number => {
    const own = c.shafts.map((p) => mech.bodyOf(p));
    return set[own.find((b) => !stators.has(b)) ?? own[0]];
  };
  return [...Map.groupBy(dead, setOf)].map(([own, couplings]) => ({
    lock: { couplings, drivers: [] },
    bodies: new Set(mech.ids.flatMap((_, b) => (set[b] === own ? [b] : []))),
  }));
}

const without = (part: Component, c: Coupling): Component => ({ ...part, couplings: part.couplings.filter((x) => x !== c) });

// The threads a driver would have to turn from the side they are not turned from: those it turns that stand still once their own coupling is taken away.
function turnedBackwards({ mech, levels }: Analysis, { stages, coord, way, stiff, rate, at }: Drive): Coupling[] {
  const spin = (r: Float64Array, c: Coupling): number => {
    const { turned, against: base } = c.thread!;
    const own = mech.bodyOf(turned);
    return turnsOf(mech.velocity(at, r), own, base === null ? (mech.tree[own]?.parent ?? own) : mech.bodyOf(base));
  };
  return stages[0].couplings.filter((c) => c.thread !== null && spin(rate, c) > SPINS_BACK && spin(mech.rates(at, without(stages[0], c), coord, stiff, levels, way).rate, c) <= SPINS_BACK);
}

// Two parts that mesh with one clutch gear move alike through its ring of teeth, also while its hub stands. What the two slip counts at the teeth of the first, in LDU like that of any coupling, and the steps are as fine as the finer of the two asks.
function throughTeeth(view: ModelView, clutch: string, a: Coupling, b: Coupling): Coupling {
  const { line, centre } = ringsIn(view).find((r) => r.part.id === clutch)!;
  const terms: Coupling["terms"] = (move) => {
    const [axis, middle] = [mulVec(move(clutch).rotation, line.axis), movePoint(move(clutch), centre)];
    const [first, second] = [a, b].map((c) => c.terms(move));
    const [byFirst, bySecond] = [first, second].map((own) => own.filter((x) => x.part === clutch).reduce((sum, x) => sum + dot(x.force, cross(axis, subVec(x.at, middle))) + dot(x.moment, axis), 0)); // LDU per radian of the ring
    const share = -byFirst / bySecond;
    return [...first, ...second.map((x) => ({ ...x, force: scaleVec(x.force, share), moment: scaleVec(x.moment, share) }))];
  };
  const parts = [...a.parts, ...b.parts].filter((p) => p !== clutch);
  const finer = [a, b].flatMap((c) => c.finer ?? []);
  return { ...a, parts, shafts: parts, terms, slips: [...a.slips, ...b.slips].filter((p) => p !== clutch), finer: finer.length > 0 ? Math.min(...finer) : null };
}

// What ties a component while these slip clutches slip, one taken after the other: two that mesh are both in one coupling.
function slipping(view: ModelView, part: Component, clutches: string[]): Component {
  const couplings = clutches.reduce((all, clutch) => {
    const [first, ...more] = all.filter((c) => c.slips.includes(clutch));
    return [...all.filter((c) => !c.slips.includes(clutch)), ...more.map((c) => throughTeeth(view, clutch, first, c))];
  }, part.couplings);
  return { ...part, couplings };
}

// The slip clutches that slip where two bodies that a drive moves against each other are stopped: the one alone that lets them stand still and most else go on, or all where it takes several; none where they would not stand still. Read a step on from the pose of its rates, which may be a dead centre.
function clutchesOf(an: Analysis, driver: Driver): (a: number, b: number) => string[] {
  const { net: { view }, mech, levels } = an;
  const drive = driver.drive!;
  const full = drive.stages.at(-1)!;
  const clutches = [...new Set(full.couplings.flatMap((c) => c.slips))];
  if (clutches.length === 0) return () => [];
  const { state } = follow(an, drive, drive.at, 1);
  const { stator } = sidesOf(mech, driver);
  const speed = (v: Velocity[], a: number, b: number): number => {
    const p = movePoint(state.moves[a], mech.partsOf(a)[0].position);
    return Math.max(turnsOf(v, a, b), length(subVec(v[a].v(p), v[b].v(p))));
  };
  const read = (own: string[]): { own: string[]; v: Velocity[]; going: number } => {
    const v = mech.velocity(state, mech.rates(state, slipping(view, full, own), drive.coord, drive.stiff, levels, drive.way).rate);
    return { own, v, going: mech.ids.filter((_, b) => speed(v, b, stator) > MOVES).length };
  };
  const all = read([]);
  const ways = [...clutches.map((c) => read([c])).sort((x, y) => y.going - x.going), ...(clutches.length > 1 ? [read(clutches)] : [])];
  return (a, b) => ways.find(({ v }) => speed(v, a, b) <= SHARE * speed(all.v, a, b))?.own ?? [];
}

// Whether a part may turn free on its shaft, so that its turn alone tells nothing of a load.
export const mayIdle = (part: PartView): boolean => kit().motion.some((k) => k.idles?.(part));

interface Relative {
  joint: MechanismJoint;
  by: number[]; // LDU per unit: the turn and the shift of one body against the other
}

const size = (v: number[]): number => Math.hypot(...v);
const fastest = (m: Map<string, Relative>): number => Math.max(...[...m.values()].map((x) => size(x.by)));

// How the two bodies of every joint move against each other, by pair of bodies.
function relatives({ mech }: Analysis, at: State, motion: Float64Array): Map<string, Relative> {
  const v = mech.velocity(at, motion);
  return new Map(mech.live.map(({ joint, a, b }) => {
    const p = movePoint(at.moves[a], joint.point);
    return [bodyPair(a, b), { joint, by: [...scaleVec(subVec(v[a].w, v[b].w), SCALE), ...subVec(v[a].v(p), v[b].v(p))] }];
  }));
}

// The pairs of bodies that move against each other in both of two movements, whatever share of the second is added to the first; the fewest. One that may turn free on its shaft is no such pair.
function inBoth(an: Analysis, at: State, first: Float64Array | undefined, second: Float64Array | undefined): number {
  if (!first || !second) return 0;
  const [own, other] = [first, second].map((m) => relatives(an, at, m));
  const idles = ({ joint: { a, b } }: Relative): boolean => [a, b].some((p) => mayIdle(an.net.view.part(p)));
  const pairs = [...other].filter(([, x]) => size(x.by) > SHARE * fastest(other) && !idles(x)).map(([key, x]) => ({ of: own.get(key)!.by, on: x.by }));
  const shares = [0, ...pairs.map(({ of, on }) => of.reduce((s, q, i) => s + q * on[i], 0) / size(on) ** 2)];
  return Math.min(...shares.map((share) => pairs.filter(({ of, on }) => size(of.map((q, i) => q - share * on[i])) > SHARE * fastest(own)).length));
}

// The larger part that nothing holds and that a driver can move instead of its load, with the hinge it swings about: the two movements share a loop. Counted as drawn and further on, because bars that turn alike for a moment hide a pair.
function looseShare(an: Analysis): (driver: Driver) => Extract<Fault, { kind: "loose" }> | null {
  const { net, mech, movements } = an;
  const free = movements.filter((m) => m.held === "free" && m.bodies.some((b) => !mech.partsOf(b).every(isBare)));
  if (free.length === 0) return () => null;
  const far = furtherOn(an);
  return (driver) => {
    const { coord, joint: own } = driver.drive!;
    const drive = movements.find((m) => m.coord === coord)?.motion;
    const tied = mech.partOf([coord]).coords;
    const movement = free.find((m) => m.coord !== coord && tied.includes(m.coord)
      && Math.max(inBoth(an, an.at, drive, m.motion), inBoth(an, far.at, far.motions.get(coord), far.motions.get(m.coord))) >= LOOSE_PAIRS);
    if (!movement) return null;
    const home = sidesOf(mech, driver).stator;
    const all = relatives(an, an.at, movement.motion);
    const hinges = [...all.values()].filter((x) => size(x.by) > SHARE * fastest(all) && x.joint !== own).map((x) => x.joint);
    const at = (j: MechanismJoint): number[] => [mech.bodyOf(j.a), mech.bodyOf(j.b)];
    const joint = hinges.find((j) => at(j).includes(home)) ?? hinges[0];
    const body = at(joint).includes(home) ? home : at(joint)[0];
    const [near, across] = (at(joint)[0] === body ? [joint.a, joint.b] : [joint.b, joint.a]).map((p) => net.view.part(p));
    // The pin between the two travels with one of them.
    if (!isBare(near)) return { kind: "loose", movement, part: near, hinge: across };
    const holds = net.view.mated().flatMap((c) => (c.a.part === near.id ? [c.b.part] : c.b.part === near.id ? [c.a.part] : [])).map((p) => net.view.part(p));
    return { kind: "loose", movement, part: holds.find((p) => mech.bodyOf(p.id) === body && !isBare(p)) ?? near, hinge: near };
  };
}

// A motor that nothing holds: with the last shafts of its train held fast where they bear, it still turns, because a free movement carries its housing against what they bear in. Friction pins, axles in round holes and other motors hold. A motor that bears a last shaft itself is held, and so is one whose own shaft carries something smaller than its housing.
function unheld(an: Analysis, links: Link[]): (driver: Driver) => Extract<Fault, { kind: "loose" }> | null {
  const { net: { view }, mech, at } = an;
  const free = an.movements.filter((m) => m.held === "free");
  const partsOn = (b: number): number => mech.partsOf(b).length;
  const next = neighbours(links.map((l) => [l.a, l.b]));
  return (driver) => {
    if (driver.by !== "motor" || free.length === 0) return null;
    const { coord, way, stiff, stages } = driver.drive!;
    const { rotor, stator } = sidesOf(mech, driver);
    const own = turnedBy(an, driver, links);
    const last = [...own.keys()].filter((b) => new Set(next(b).filter((x) => own.has(x))).size <= (b === rotor ? 0 : 1));
    const bearings = mech.live.filter((x) => x.joint !== driver.joint && turnsOnLine(x.joint)).flatMap(({ joint, a, b }) => [[a, b], [b, a]].flatMap(([shaft, on]) => (last.includes(shaft) && !own.has(on) ? [{ joint, on }] : [])));
    if (bearings.some(({ on }) => on === stator || (last[0] === rotor && partsOn(on) <= partsOn(stator)))) return null;
    const holds = (c: number): boolean => {
      const { joint: j, kind } = mech.coords[c];
      return bearings.some((x) => x.joint === j) || j.motor !== null || j.hold === "friction" || (j.bore && kind === "slide");
    };
    const full = stages.at(-1)!;
    const turned = mech.rates(at, { ...full, coords: full.coords.filter((c) => c === coord || !holds(c)) }, coord, stiff, [], way);
    if (bearings.length === 0 || turned.blocked) return null;
    const swings = (motion: Float64Array): boolean => {
      const v = mech.velocity(at, motion);
      const p = movePoint(at.moves[stator], view.part(driver.id).position);
      return bearings.every(({ on }) => turnsOf(v, stator, on) > SHARE || length(subVec(v[stator].v(p), v[on].v(p))) > SHARE);
    };
    const movement = swings(turned.rate) && free.find((m) => swings(m.motion));
    if (!movement) return null;
    // Of the two sides that swing against each other the housing is loose where it holds nothing but the motor, else the side of which fewer parts keep together.
    const on = bearings[0].on;
    const v = mech.velocity(at, movement.motion);
    const together = (side: number): number => mech.ids.reduce((sum, _, b) => {
      const p = movePoint(at.moves[b], mech.partsOf(b)[0].position);
      return sum + (Math.max(turnsOf(v, b, side), length(subVec(v[b].v(p), v[side].v(p)))) > MOVES ? 0 : partsOn(b));
    }, 0);
    const motorLoose = mech.partsOf(stator).every((p) => p.record === driver.id || isBare(p)) || together(stator) < together(on);
    const [loose, holder] = motorLoose ? [stator, (b: number) => !own.has(b)] : [on, (b: number) => b === stator || b === rotor];
    const hinge = mech.live.find((x) => x.joint !== driver.joint && [x.a, x.b].includes(loose) && holder(x.a === loose ? x.b : x.a))?.joint ?? driver.joint;
    const [near, across] = mech.bodyOf(hinge.a) === loose ? [hinge.a, hinge.b] : [hinge.b, hinge.a];
    const part = motorLoose ? view.part(driver.id) : heaviest(mech.partsOf(on));
    return { kind: "loose", movement, part, hinge: view.part([across, near].find((p) => p !== part.id && isBare(view.part(p))) ?? across) };
  };
}

const unitOf = ({ coords }: Mechanism, drive: Drive | null): Driver["unit"] => (drive && coords[drive.coord].kind === "slide" ? "LDU" : "degrees");

const readings = new WeakMap<ModelView, Map<string, Reading>>();

// A view read once per `slide` and `play`, which are those of the analysis: its locks and what each driver moves.
function read(view: ModelView, slide: boolean, play: number): Reading {
  const known = readings.get(view) ?? new Map<string, Reading>();
  readings.set(view, known);
  const key = `${slide}|${play}`;
  const hit = known.get(key);
  if (hit) return hit;
  const analysis = analyse(view, slide, play);
  const { net, mech, movements } = analysis;
  // Whether a spring moves, and with nothing else. The movements leave out what moves only while an axle slides in the hole of a shaft joint, which the drive finds.
  const isOwn = ({ coord, blocked }: Drive): boolean => movements.some((m) => m.coord === coord) || (!blocked && movements.every((m) => Math.abs(m.motion[coord]) <= MOVES));
  const drivers = net.joints.flatMap((joint) => [...(joint.motor ? [["motor", joint.motor] as const] : []), ...joint.hands.map((id) => ["hand", id] as const), ...(joint.spring ? [["spring", joint.a] as const] : []), ...(joint.pushed ? [["push", joint.pushed.part] as const] : [])].flatMap(([by, id]): Driver[] => {
    const drive = driveOf(analysis, joint, by);
    if (by === "spring" && (!drive || mech.falls.has(drive.coord) || !isOwn(drive))) return [];
    return [{ id, by, joint, drive, unit: unitOf(mech, drive), fault: null, backwards: [] }];
  })).sort((a, b) => view.parts.findIndex((p) => p.id === a.id) - view.parts.findIndex((p) => p.id === b.id)); // as the parts were drawn
  const links = turningLinks(analysis);
  const locks = locksOf(analysis, links, new Set(drivers.map((d) => sidesOf(mech, d).stator)));
  const [loose, hangs] = [looseShare(analysis), unheld(analysis, links)];
  for (const d of drivers) {
    const { rotor } = sidesOf(mech, d);
    const named = locks.find((l) => l.bodies.has(rotor)) ?? (d.drive ? undefined : locks.find((l) => l.lock.couplings.some((c) => c.parts.some((p) => mech.bodyOf(p) === rotor))));
    if (named && d.by !== "spring") {
      named.lock.drivers.push(d.id);
      d.fault = { kind: "locked", set: true };
    } else if (!d.drive || d.drive.blocked) d.fault = { kind: "locked", set: false };
    else {
      d.backwards = turnedBackwards(analysis, d.drive);
      if (d.by !== "spring") d.fault = loose(d) ?? hangs(d);
    }
  }
  const reading = { analysis, slides: slide, locks: locks.map((l) => l.lock), drivers };
  known.set(key, reading);
  return reading;
}

const hasBores = (view: ModelView): boolean => networkOf(view, false).joints.some((j) => j.bore);

// The reading of a view before anything is swept: with no part sliding on its axles, or with those that slide when pushed where the first leaves a lock or a hand without a movement.
export function readingOf(view: ModelView, play = LOOSE): Reading {
  const plain = read(view, false, play);
  const stuck = plain.locks.length > 0 || plain.analysis.stuck.size > 0 || plain.drivers.some((d) => d.fault?.kind === "locked")
    || view.parts.some((p) => p.function !== undefined && !p.catalog.motor && p.id === p.record && !plain.drivers.some((d) => (d.by === "hand" || d.by === "push") && d.id === p.id));
  return stuck && hasBores(view) ? read(view, true, play) : plain;
}

// What the teeth of a turning part sweep, in the frame of the part.
export interface Ring {
  centre: Vec3;
  axis: Vec3;
  half: number; // LDU either side of the centre plane
  inner: number; // LDU from the axis
  tips: Float64Array; // LDU from the axis, in each slice one cell thick from `half` before the centre plane on; 0 where no teeth stand
  over: number; // slices in which it has to reach in
}

const rings = new WeakMap<ToothRing, Ring>();

export function ringOf(teeth: ToothRing): Ring {
  const known = rings.get(teeth);
  if (known) return known;
  const { part, line, centre, radius, half, deep, over } = teeth;
  const grid = voxelsOf(part.catalog);
  const back = transpose(part.rotation);
  const [middle, axis] = [mulVec(back, subVec(centre, part.position)), mulVec(back, line.axis)];
  const inner = radius - deep;
  const tips = new Float64Array(Math.ceil((2 * half) / CELL));
  grid.forEachCore([-Infinity, -Infinity, -Infinity], [Infinity, Infinity, Infinity], (x, y, z) => {
    const d: Vec3 = [x - middle[0], y - middle[1], z - middle[2]];
    const along = dot(d, axis);
    const slice = Math.floor((along + half) / CELL);
    const off = Math.sqrt(Math.max(0, dot(d, d) - along * along));
    if (slice >= 0 && slice < tips.length && off >= inner) tips[slice] = Math.max(tips[slice], off);
  });
  const ring = { centre: middle, axis, half, inner, tips, over };
  rings.set(teeth, ring);
  return ring;
}

// How deep the ring of a placed gear's teeth reaches into the solid of a placed part in as many slices as it has to, LDU, and where it reaches deepest; null where it reaches in nowhere.
export function teethIn({ centre, axis, half, inner, tips, over }: Ring, atGear: Placement, part: PartView, at: Placement, keep: (p: Vec3) => boolean): { depth: number; at: Vec3 } | null {
  const back = transpose(at.rotation);
  const [middle, along] = [mulVec(back, subVec(worldPoint(atGear, centre), at.position)), mulVec(back, mulVec(atGear.rotation, axis))];
  const widest = tips.reduce((most, v) => Math.max(most, v), 0);
  const reach = along.map((v) => half * Math.abs(v) + widest * Math.sqrt(Math.max(0, 1 - v * v))) as Vec3;
  const depths = new Float64Array(tips.length);
  let deepest = { depth: 0, at: middle };
  voxelsOf(part.catalog).forEachCore(subVec(middle, reach), addVec(middle, reach), (x, y, z) => {
    const [dx, dy, dz] = [x - middle[0], y - middle[1], z - middle[2]];
    const on = dx * along[0] + dy * along[1] + dz * along[2];
    const slice = Math.floor((on + half) / CELL);
    if (slice < 0 || slice >= tips.length) return;
    const off = Math.sqrt(Math.max(0, dx * dx + dy * dy + dz * dz - on * on));
    const depth = tips[slice] - off;
    if (off < inner || depth <= depths[slice]) return;
    const world = worldPoint(at, [x, y, z]);
    if (!keep(world)) return;
    depths[slice] = depth;
    if (depth > deepest.depth) deepest = { depth, at: world };
  });
  const depth = depths.sort().at(-over)!;
  return depth > 0 ? { depth, at: deepest.at } : null;
}

// Which world points stand among the teeth of a placed part.
function amongTeeth({ centre, axis, half, inner }: Ring, at: Placement): (p: Vec3) => boolean {
  const [middle, along] = [worldPoint(at, centre), mulVec(at.rotation, axis)];
  return (p) => {
    const d = subVec(p, middle);
    const on = dot(d, along);
    return Math.abs(on) <= half && length(subVec(d, scaleVec(along, on))) >= inner;
  };
}

interface Pose {
  at: number; // units of the driver's coordinate
  state: State;
  miss: number; // LDU, the worst closure of a loop up to here
  dead: boolean; // whether a loop stands at its dead point, where it does not close, or may do so, where the run begins
}

// Two parts that meet at a pose; stops: they end the way.
interface Meeting {
  i: number;
  j: number;
  contact: Contact;
  stops: boolean;
  fall: { part: number; by: Coupling } | null; // as of a Hit
  lying: [before: Pose, now: Pose] | null; // where the drive runs a part into what it rests on: the last pose and this one, had the part not fallen on
}

// What fell back on the way to a pose: what pushes each part that did, the one it stands nearest to first, and the pose as it would be had nothing pressed on them.
interface Fall {
  by: Coupling[];
  without: Pose;
}

// The parts of a view on the bodies they travel with, and what of it a sweep leaves out.
interface Layout {
  body: number[]; // per part, the one it travels with
  boxes: Box[]; // as built
  leads: Set<string>; // pairs of which one leads the other by its solid and the way they take is not followed: a link and a sprocket of its loop, and the two of a coupling that says so
  rings: Map<string, ToothRing[]>; // by part
  wheels: Map<string, Set<string>>; // by link, those of its track
  outBetween: (i: number, j: number) => DrawnOut | undefined; // the joint drawn out through which one of two parts moves, so that no position of it on the way is more exact than that
}

// For two parts, the joint drawn out through which one of them moves: one it is in itself, or else, where no way of joints drawn right leads from the one to the other, the worst on the way that is out least.
function outBetween({ net: { view }, mech }: Analysis, body: number[]): (i: number, j: number) => DrawnOut | undefined {
  const bodies = new Map(view.parts.map((p, i) => [p, body[i]]));
  const joints = drawnJoints(view, true).filter((j) => bodies.get(j.a) !== bodies.get(j.b)).sort((x, y) => x.by - y.by);
  const own = new Map(joints.flatMap((j) => (j.by > DRAWN_OUT ? [j.a, j.b].map((p) => [p, j] as const) : []))); // by part, of several the one out most
  const between = new Map<string, DrawnOut>(); // by pair of bodies
  const joined = mech.ids.map((_, b) => [b]); // by body, those a joint so far leads to
  for (const j of joints) {
    const [near, far] = [j.a, j.b].map((p) => joined[bodies.get(p)!]);
    if (near === far) continue;
    if (j.by > DRAWN_OUT) for (const a of near) for (const b of far) between.set(bodyPair(a, b), j);
    const all = [...near, ...far];
    for (const b of all) joined[b] = all;
  }
  return (i, j) => own.get(view.parts[i]) ?? own.get(view.parts[j]) ?? between.get(bodyPair(body[i], body[j]));
}

function layoutOf(an: Analysis): Layout {
  const { net, mech } = an;
  const body = net.view.parts.map((p) => mech.bodyOf(p.id));
  return {
    body,
    boxes: net.view.parts.map((p) => worldBox(p.catalog, p)),
    leads: new Set([
      ...net.loops.flatMap(({ links, sprockets }) => links.flatMap((l) => sprockets.map((s) => pairKey(l.id, s.id)))),
      ...net.couplings.flatMap(({ leads, parts: [a, b] }) => (leads ? [pairKey(a, b)] : [])),
    ]),
    rings: Map.groupBy(ringsIn(net.view), (r) => r.part.id),
    wheels: new Map(net.loops.flatMap((loop) => {
      const wheels = new Set(trackOf(net.view, loop).wheels.map((w) => w.part.id));
      return loop.links.map((l) => [l.id, wheels] as const);
    })),
    outBetween: outBetween(an, body),
  };
}

// The pairs of parts of a run that move against each other, each tested at every pose until it meets.
class Pairs {
  readonly tested = new Set<string>();
  readonly passed = new Map<string, PassedOver>(); // by pair, those that have not met
  resting = new Map<string, Pose>(); // the pairs of which one lies on the other since it fell there, on the way followed, each with the pose as it would be had that part not fallen on
  readonly #rested = new Set<string>(); // those named so on either way
  readonly #view: ModelView;
  readonly #layout: Layout;
  readonly #done: Set<string>; // pairs that have met in this run or one before it, overlap as built, or are not asked about
  readonly #untold: Set<string>; // pairs whose meeting beside a stop was taken back in this run or one before it
  readonly #start: State | null; // of a run that goes on from a pose of another, which names what touches there but for the untold
  readonly #ends: (i: number, j: number) => boolean; // whether a pair ends the way
  readonly #teeth = new Map<string, { from: RigidMove; cut: Contact | null }>(); // by pair of a gear and a part, the last answer and how the part then stood to the gear

  constructor(view: ModelView, layout: Layout, done: Set<string>, untold: Set<string>, start: State | null, ends: (i: number, j: number) => boolean) {
    this.#view = view;
    this.#layout = layout;
    this.#done = done;
    this.#untold = untold;
    this.#start = start;
    this.#ends = ends;
  }

  // Whether two parts meet at a pose, and where: as the collision check says of the model drawn there, but for a slight overlap of a part that moves through a joint drawn out. Teeth against a part without teeth are judged for every phase of the gear instead, but not at a stop: by how deep their ring cuts in, and where that is too little they only brush it.
  meet(i: number, j: number, stops: boolean, { moves }: State): Contact | null {
    const [a, b] = [this.#view.parts[i], this.#view.parts[j]];
    const [ma, mb] = [moves[this.#layout.body[i]], moves[this.#layout.body[j]]];
    const keep = zonesOf(this.#view)(a, b, ma, mb);
    const cut = stops ? null : this.#cut(a, ma, b, mb, keep) ?? this.#cut(b, mb, a, ma, keep);
    if (cut) return cut;
    const [atA, atB] = [moved(a, ma), moved(b, mb)];
    const hit = collide(a, atA, b, atB, keep);
    if (!hit) return null;
    const key = pairKey(a.id, b.id);
    if (!stops && hit.volume < SLIGHT) {
      const teeth = [...this.#teethAgainst(a, b).map((g) => amongTeeth(ringOf(g), atA)), ...this.#teethAgainst(b, a).map((g) => amongTeeth(ringOf(g), atB))];
      if (teeth.length > 0 && !collide(a, atA, b, atB, (p) => keep(p) && !teeth.some((among) => among(p)))) return null;
      const out = this.#layout.outBetween(i, j);
      if (out) {
        this.passed.set(key, { a, b, volume: Math.max(hit.volume, this.passed.get(key)?.volume ?? 0), out });
        return null;
      }
    }
    this.passed.delete(key);
    return { at: hit.centroid, volume: hit.volume, teeth: null };
  }

  // The toothed rings of a part against another that has no teeth; none where that has some, or is a body of the same part.
  #teethAgainst(gear: PartView, part: PartView): ToothRing[] {
    return part.catalog.gear || part.catalog.sprocket || gear.record === part.record ? [] : (this.#layout.rings.get(gear.id) ?? []);
  }

  // Whether the teeth of a gear cut into a part without teeth. The answer depends on how the gear's axis stands to the part alone, so it is asked again only where that has changed.
  #cut(gear: PartView, mg: RigidMove, part: PartView, mp: RigidMove, keep: (p: Vec3) => boolean): Contact | null {
    const own = this.#teethAgainst(gear, part);
    if (own.length === 0) return null;
    const key = `${gear.id}|${part.id}`;
    const seen = against(mp, mg);
    const known = this.#teeth.get(key);
    const same = known && own.every(({ centre, line }) => length(subVec(movePoint(seen, centre), movePoint(known.from, centre))) < 1e-3 && length(subVec(mulVec(seen.rotation, line.axis), mulVec(known.from.rotation, line.axis))) < 1e-5);
    if (same) return known.cut && { ...known.cut, at: movePoint(mp, known.cut.at) };
    const cuts = own.flatMap((g) => {
      const reach = teethIn(ringOf(g), moved(gear, mg), part, moved(part, mp), keep);
      return reach && reach.depth >= g.bites ? [reach] : [];
    });
    const deepest = cuts.sort((x, y) => y.depth - x.depth)[0];
    const cut = deepest ? { at: deepest.at, volume: null, teeth: { gear, depth: deepest.depth } } : null;
    this.#teeth.set(key, { from: seen, cut: cut && { ...cut, at: movePoint(against(mp, STILL), cut.at) } });
    return cut;
  }

  // The part of a pair that lies on the other by a fall alone: without it the two would be clear.
  #fallen(i: number, j: number, { moves }: State, fall: Fall | null): Meeting["fall"] {
    if (!fall || this.meet(i, j, false, fall.without.state)) return null;
    const { body } = this.#layout;
    const part = [i, j].find((p) => !sameMove(moves[body[p]], fall.without.state.moves[body[p]]));
    if (part === undefined) return null;
    const on = (id: string): number => body[this.#view.parts.findIndex((p) => p.id === id)];
    return { part, by: fall.by.find((c) => on(c.parts.at(-1)!) === body[part]) ?? fall.by[0] };
  }

  // The pairs that meet at a pose for the first time, those that end the way there, and those that come to rest on each other. Two that rest so meet where they would touch also had the one not fallen on, and may meet otherwise once they have been apart. `fell`: what fell on the way there, null for nothing. `lies`: the pose there, from the last one, with nothing pressing.
  at(state: State, fell: () => Fall | null, lies: (from: Pose) => Pose): Meeting[] {
    const { parts } = this.#view;
    const { body, boxes: built, leads } = this.#layout;
    const still = state.moves.map((m) => sameMove(m, STILL));
    const boxes = parts.map((p, i) => (still[body[i]] ? built[i] : worldBox(p.catalog, moved(p, state.moves[body[i]]))));
    const order = parts.map((_, i) => i).sort((i, j) => boxes[i].min[0] - boxes[j].min[0]);
    const alike = new Map<number, boolean>();
    const together = (a: number, b: number): boolean => {
      if (a === b || (still[a] && still[b])) return true;
      const key = Math.min(a, b) * still.length + Math.max(a, b);
      const known = alike.get(key) ?? sameMove(state.moves[a], state.moves[b]);
      alike.set(key, known);
      return known;
    };
    const out: Meeting[] = [];
    const before = this.resting;
    this.resting = new Map();
    // In the order in which they begin along x: the ends of the boxes, and the bodies.
    const [least, most] = [[0, 1, 2], [0, 1, 2]].map((axes, end) => axes.map((axis) => Float64Array.from(order, (i) => (end === 0 ? boxes[i].min : boxes[i].max)[axis])));
    const of = Int32Array.from(order, (i) => body[i]);
    for (let p = 0; p < order.length; p += 1) for (let q = p + 1; q < order.length && least[0][q] <= most[0][p]; q += 1) {
      if (least[1][q] > most[1][p] || least[1][p] > most[1][q] || least[2][q] > most[2][p] || least[2][p] > most[2][q] || of[p] === of[q] || together(of[p], of[q])) continue;
      const [i, j] = [Math.min(order[p], order[q]), Math.max(order[p], order[q])];
      const key = pairKey(parts[i].id, parts[j].id);
      if (this.#done.has(key) || leads.has(key)) continue;
      if (!this.tested.has(key)) {
        this.tested.add(key);
        if (this.#touchedBefore(i, j, key)) {
          this.#done.add(key);
          continue;
        }
      }
      if (this.#untold.has(key) && this.#standsAsBegun(i, j, state)) continue;
      const stops = this.#ends(i, j);
      const hit = this.meet(i, j, stops, state);
      if (!hit) continue;
      const last = before.get(key);
      const now = last && lies(last);
      const driven = now ? this.meet(i, j, false, now.state) : null;
      const fall = stops || last ? null : this.#fallen(i, j, state, fell());
      this.passed.delete(key);
      if (fall || (now && !driven)) {
        this.resting.set(key, now ?? fell()!.without);
        if (!this.#rested.has(key)) out.push({ i, j, contact: hit, stops, fall, lying: null });
        this.#rested.add(key);
        continue;
      }
      if (!stops) this.#done.add(key);
      out.push({ i, j, contact: driven ?? hit, stops, fall, lying: last && now ? [last, now] : null });
    }
    return out;
  }

  // Takes back a meeting that is not told, so that the two may still meet on another way or in a run that goes on from this one.
  forget(i: number, j: number): void {
    const key = pairKey(this.#view.parts[i].id, this.#view.parts[j].id);
    this.#done.delete(key);
    this.#rested.delete(key);
    this.#untold.add(key);
  }

  // Whether two parts overlap as built, which the collision check reports, or touch where the run goes on from another that has told it.
  #touchedBefore(i: number, j: number, key: string): boolean {
    const [a, b] = [this.#view.parts[i], this.#view.parts[j]];
    if (collide(a, a, b, b, zonesOf(this.#view)(a, b, STILL, STILL))) return true;
    return this.#start !== null && !this.#untold.has(key) && this.meet(i, j, false, this.#start) !== null;
  }

  // Whether two parts stand to each other as where the run goes on from another: what touched beside the stop there and stays so is no meeting.
  #standsAsBegun(i: number, j: number, { moves }: State): boolean {
    const { body } = this.#layout;
    return this.#start !== null && samePlace(against(this.#start.moves[body[i]], this.#start.moves[body[j]]), against(moves[body[i]], moves[body[j]]));
  }
}

// How far b of a joint stands from its built place against a: LDU `along` its slide, else degrees of its turn.
export function standing(mech: Mechanism, { q, moves }: State, j: MechanismJoint, along = slides(j)): number {
  const [ma, mb] = [moves[mech.bodyOf(j.a)], moves[mech.bodyOf(j.b)]];
  if (along) return dot(subVec(movePoint(mb, j.point), movePoint(ma, j.point)), mulVec(ma.rotation, j.axis));
  const { joint, way } = mech.countedBy(j);
  const edge = mech.tree.find((e) => e?.joint === joint);
  return edge ? ((way * q[edge.coords[0]]) / SCALE) * DEGREES : turnAbout(mulMat(transpose(ma.rotation), mb.rotation), j.axis);
}

// The same per unit of the driver's coordinate; `along`: of its slide, else of its turn.
function speedOf(mech: Mechanism, v: Velocity[], s: State, j: MechanismJoint, along = slides(j)): number {
  const speed = jointSpeed(s, v, mech.bodyOf(j.a), mech.bodyOf(j.b), j);
  return along ? speed.slide : dot(speed.turn, speed.along) * DEGREES;
}

const degreesBetween = (x: Vec3, y: Vec3): number => Math.atan2(length(cross(x, y)), dot(x, y)) * DEGREES;
const bendOf = (mech: Mechanism, { moves }: State, j: MechanismJoint): number => degreesBetween(mulVec(moves[mech.bodyOf(j.a)].rotation, j.axis), mulVec(moves[mech.bodyOf(j.b)].rotation, j.axisB));

export interface Bend {
  joint: MechanismJoint;
  part: PartView; // whose limit it is: the lower one where both parts of the joint have one
  limit: BendLimit;
  drawn: number; // degrees
  beyond: boolean; // drawn bent further than the limit, which then ends no travel
}

const isBending = ({ type }: MechanismJoint): boolean => type === "universal" || type === "cv";

// The universal and constant-velocity joints whose bend has a limit.
export const bendsOf = (view: ModelView, joints: MechanismJoint[]): Bend[] => joints.flatMap((joint): Bend[] => {
  if (!isBending(joint)) return [];
  const limits = [joint.a, joint.b].map((id) => view.part(id)).flatMap((part) => (part.catalog.bendLimit ? [{ part, limit: part.catalog.bendLimit }] : []));
  const lowest = limits.sort((x, y) => x.limit.degrees - y.limit.degrees)[0];
  const drawn = degreesBetween(joint.axis, joint.axisB);
  return lowest ? [{ joint, ...lowest, drawn, beyond: drawn > lowest.limit.degrees + IN_A_RANGE }] : [];
});

// Of such joints without a limit the one that bends furthest, as drawn or on the way of any driver.
export function openBend(view: ModelView, { analysis: { net, mech }, drivers }: Motion): { part: PartView; degrees: number } | null {
  const states = drivers.flatMap((d) => d.runs.flatMap((r) => r.states));
  const open = net.joints.filter((j) => isBending(j) && [j.a, j.b].every((id) => !view.part(id).catalog.bendLimit));
  return open.map((j) => ({ part: view.part(j.a), degrees: states.reduce((most, s) => Math.max(most, bendOf(mech, s, j)), degreesBetween(j.axis, j.axisB)) }))
    .reduce<{ part: PartView; degrees: number } | null>((most, x) => (x.degrees > (most?.degrees ?? 0) ? x : most), null);
}

export interface Fastest { joint: MechanismJoint; run: Run; at: number; times: number }

// The joint of a driver's loops that at some position turns the most times as fast as it usually does, which is the speed it stays under at nine of ten positions of the run. A joint that usually turns next to nothing is not read, nor is a way that ends where a loop binds.
export function fastestOf({ mech, levels }: Analysis, { drive, runs }: DriverMotion): Fastest | null {
  if (!drive) return null;
  const { stages, coord, stiff, way } = drive;
  const joints = [...new Set(stages.at(-1)!.loops.filter((j) => !mech.isPlain(j)).flatMap((j) => [j, ...mech.joinedBy(j)]))];
  if (joints.length === 0) return null;
  let most: Fastest | null = null;
  for (const run of runs) {
    const speeds = run.states.map((s) => mech.velocity(s, mech.rates(s, stages[0], coord, stiff, levels, way).rate));
    const turns = joints.map((j) => speeds.map((v) => turnsOf(v, mech.bodyOf(j.a), mech.bodyOf(j.b))));
    const usual = turns.map((t) => [...t].sort((a, b) => a - b)[Math.floor(t.length * USUAL)]);
    const least = NEXT_TO_NOTHING * Math.max(...usual);
    for (const [i, joint] of joints.entries()) for (const [k, at] of run.at.entries()) {
      const times = turns[i][k] / usual[i];
      if (usual[i] > least && times > (most?.times ?? 0) && run.ends[at < 0 ? 0 : 1]?.kind !== "binds") most = { joint, run, at, times };
    }
  }
  return most;
}

// From its dead point a loop goes on in two ways, each the mirror of the other. Of a step from there and its mirror this gives the one after which the parts of the pose's bodies stand nearer to their places in the first build of the model, as what the driver stands on sees them. The links of a tread or chain, which may lie elsewhere along their loop, are of no body.
function towardsFirst(first: ModelView, { mech, levels }: Analysis, driver: Driver): (from: State, next: Solved) => Solved {
  const { stages, coord, stiff } = driver.drive!;
  const { stator } = sidesOf(mech, driver);
  const both = mech.ids.flatMap((_, body) => mech.partsOf(body).flatMap((p) => {
    const old = first.byId.get(p.id);
    return old?.part === p.part ? [{ p, old, body }] : [];
  }));
  const base = both.find((x) => x.body === stator && !isBare(x.p));
  if (!base) return (_, next) => next;
  const back = transpose(base.old.rotation);
  const stood = both.map(({ old }) => worldPoint(base.p, mulVec(back, subVec(old.position, base.old.position))));
  const apart = ({ moves }: State): number => both.reduce((sum, { p, body }, k) => sum + length(subVec(movePoint(against(moves[stator], moves[body]), p.position), stood[k])) ** 2, 0);
  return (from, next) => {
    const other = mech.step(from, stages.at(-1)!, coord, next.way[coord], stiff, levels, next.way.map((v, c) => (c === coord ? v : -v)));
    return other.miss <= Math.max(next.miss, CLOSES) && apart(other.state) < apart(next.state) - NEARER ? other : next;
  };
}

interface Course {
  an: Analysis;
  driver: Driver;
  links: Link[];
  layout: Layout;
  room: number; // LDU a loop may miss before it binds
  ranges: Map<MechanismJoint, [number, number]>; // of servos, from where they stand to either end of their travel
  done: Set<string>; // as for Pairs
  untold: Set<string>; // as for Pairs
  clutches: (a: number, b: number) => string[]; // as clutchesOf gives them
  swung: number[]; // the shafts that a loop of bars turns unevenly, or that a coupling holding one way takes along
  sprung: boolean; // whether a spring at the end of its travel ends the way
  towards: ((from: State, next: Solved) => Solved) | null; // in a pose of a model with an earlier build, as towardsFirst gives it
  sinks: ((s: State) => boolean) | null; // for what a string holds, which ends at whatever it meets: whether a part of it is below the table
}

// Couplings that slip, in words: those inside a part by that part where there are any, else each by the parts it couples.
export function slipText(view: ModelView, couplings: Coupling[]): string {
  const names = (parts: string[]): string => parts.map((p) => nameOf(view.part(p))).join(" and ");
  const inside = couplings.flatMap(({ kind, inside: part }) => (part ? [{ kind, of: part.of }] : []));
  if (inside.length > 0) return `the ${inside[0].kind}${inside.length > 1 ? "s" : ""} of ${names(inside.map((x) => x.of))}`;
  return couplings.map((c) => `the ${c.kind} of ${names(tiedBy(c))}`).join(" and ");
}

// Follows a driver from a pose one way and, unless it comes round, the other.
function run({ an, driver, links, layout, room, ranges, done, untold, clutches, swung, sprung, towards, sinks }: Course, start: State, from: string): Run {
  const { net, mech, levels } = an;
  const { view } = net;
  const { drive, joint } = driver;
  const { stages, coord, stiff, rate } = drive!;
  const full = stages.at(-1)!;
  const turns = driver.unit === "degrees";
  const perUnit = turns ? DEGREES / SCALE : 1; // units of the driver per unit of its coordinate
  const { stator } = sidesOf(mech, driver);
  const moveIn = ({ moves }: State) => (p: string): RigidMove => moves[mech.bodyOf(p)];
  const rangeOf = (j: MechanismJoint): [number, number] | null => ranges.get(j) ?? j.range;
  const span = (j: MechanismJoint): number => rangeOf(j)![1] - rangeOf(j)![0];
  const ranged = mech.live.map((x) => x.joint).filter((j) => rangeOf(j) && j.hold !== "fit" && (j === joint ? !j.bore || !turns : !j.bore && !(j.spring && !sprung)));
  // Where a coupling runs out is a matter of place, also while its clutch slips and it ties nothing.
  const ending = net.couplings.flatMap(({ parts, ends }): { parts: string[]; ends: Ends; left: number; from: Vec3 }[] => (ends ? [{ parts, ends, left: ends.left(moveIn(start)), from: ends.at(moveIn(start)) }] : []));
  const finest = full.couplings.flatMap(({ gap, shafts: [a, b], finer }) => (gap || finer === null ? [] : [{ a: mech.bodyOf(a), b: mech.bodyOf(b), finer }]));
  // The relations by place that ask for finer steps: the bodies of their first and last shaft and the one these are read against.
  const placed = full.couplings.flatMap(({ gap, shafts, ground, finer }) => (gap && finer !== null ? [{ first: mech.bodyOf(shafts[0]), last: mech.bodyOf(shafts.at(-1)!), base: ground === undefined ? stator : mech.bodyOf(ground), finer }] : []));
  const bends = bendsOf(view, full.carried).filter((b) => !b.beyond);
  const loops = full.loops.filter((j) => !mech.isPlain(j));
  const inLoops = new Set(loops.flatMap((j) => [j, ...mech.joinedBy(j)]));

  const speeds = mech.velocity(drive!.at, rate);
  const own = turnedBy(an, driver, links);
  const pace = (b: number): number => length(subVec(speeds[b].w, speeds[stator].w)); // radians per unit of the coordinate
  const steady = Math.min(...placed.map(({ first, base, finer }) => finer / Math.max(length(subVec(speeds[first].w, speeds[base].w)) * DEGREES, TINY))); // units of the coordinate from one solved pose to the next, at most
  const largest = [...own.keys()].reduce((x, y) => (mech.partsOf(y).length > mech.partsOf(x).length ? y : x));
  const broad = mech.ids.flatMap((_, b) => (mech.partsOf(b).every(isBare) ? [] : [b])); // more than a shaft
  // Whether the track stops what a spring moves: one of the two is a link, the other a wheel of its loop.
  const onTrack = (i: number, j: number): boolean => driver.by === "spring" && [[i, j], [j, i]].some(([p, l]) => layout.wheels.get(view.parts[l].id)?.has(view.parts[p].id));
  const stops = (i: number, j: number): boolean => onTrack(i, j) || ((view.parts[i].stop === true || view.parts[j].stop === true) && (driver.by === "hand" || driver.by === "push" || clutches(layout.body[i], layout.body[j]).length > 0));
  const pairs = new Pairs(view, layout, done, untold, from === "" || from === PAST ? null : start, sinks || (driver.by === "hand" && !turns) ? () => true : stops);

  const letting: Drive = { ...drive!, stages: stages.map((part) => ({ ...part, couplings: part.couplings.filter((c) => !c.oneWay || c.gap) })) };
  const begin: Pose = { at: 0, state: start, miss: 0, dead: loops.length > 0 };
  const onward = ({ state, dead }: Pose, by: number, as: Drive): Solved => {
    const next = follow(an, as, state, by);
    return dead && towards ? towards(state, next) : next;
  };

  // From one pose to another `by` further on, in steps that move no joint of a loop and no relation by place too far; short of it where a loop binds and, if it `pauses`, after a step in which such a relation has moved its last shaft.
  // `passed` is told every pose it solves. `as`: the drive, or the same with nothing pressing.
  const go = (pose: Pose, by: number, pauses = false, passed?: (s: State) => void, as = drive!): { pose: Pose; end: End | null; paused: boolean } => {
    let here = pose;
    for (let left = by; Math.abs(left) > TINY;) {
      const { moves: before } = here.state;
      let step = Math.min(Math.abs(left), steady);
      if (loops.length > 0) {
        const v = mech.velocity(here.state, mech.rates(here.state, stages[0], coord, stiff, levels).rate);
        for (const j of inLoops) for (const b of [mech.bodyOf(j.a), mech.bodyOf(j.b)]) {
          const m = here.state.moves[b];
          const swing = j.type === "ball" ? 0 : length(cross(v[b].w, mulVec(m.rotation, j.axis))) * DEGREES;
          step = Math.min(step, LOOP_SHIFT / Math.max(length(v[b].v(movePoint(m, j.point))), TINY), LOOP_TURN / Math.max(swing, TINY));
        }
        step = Math.min(Math.abs(left), Math.max(step, LOOP_LEAST));
      }
      const next = onward(here, Math.sign(left) * step, as);
      // Without what holds one way, and is no relation by place, it would move on.
      const holds = next.held.filter((c) => !c.gap);
      if (next.miss > CLOSES && holds.length > 0 && follow(an, letting, here.state, Math.sign(left) * step).miss <= CLOSES) {
        const text = holds.map((c) => `the ${c.kind} of ${c.parts.map((p) => nameOf(view.part(p))).join(" and ")}`).join(" and ");
        return { pose: here, end: { kind: "held", text: `${text} ${holds.length > 1 ? "hold" : "holds"} it`, parts: holds.flatMap((c) => c.parts), met: null }, paused: false };
      }
      if (next.miss > room) {
        const what = next.worst!;
        const [parts, text] = "parts" in what ? [what.parts, `${slipText(view, [what])} would have to slip`] : [[what.a, what.b], `the joint of ${nameOf(view.part(what.a))} and ${nameOf(view.part(what.b))} binds`];
        return { pose: here, end: { kind: "binds", text, parts, met: null }, paused: false };
      }
      here = { at: here.at + Math.sign(left) * step, state: next.state, miss: Math.max(here.miss, next.miss), dead: next.miss > CLOSES };
      passed?.(here.state);
      left -= Math.sign(left) * step;
      const { moves } = here.state;
      if (pauses && Math.abs(left) > TINY && placed.some(({ last, base }) => !samePlace(against(before[base], before[last]), against(moves[base], moves[last])))) return { pose: here, end: null, paused: true };
    }
    return { pose: here, end: null, paused: false };
  };

  // In a full turn of each body that the driver turns through teeth, chains and shafts: units of its coordinate, the slowest body's last.
  const rounds = turns ? [...new Set([...own.keys()].map((b) => (2 * Math.PI) / pace(b)))].sort((x, y) => x - y) : [Infinity];
  // Of the driver, until every body has come round. A shaft that a loop of bars turns unevenly, or that is taken along one way, is followed once, and so is what it turns: where it has neither come round nor come back in any of these turns, its angle says how many of the longest it takes.
  const around = ((): number => {
    const longest = rounds.at(-1)!;
    const coupled = new Set(turns ? swung : []);
    for (const x of coupled) for (const { a, b } of links) if (a === x || b === x) for (const next of [a, b]) if (!own.has(next) && next !== stator) coupled.add(next);
    let left = mech.tree.flatMap((e, b) => (e && turnsOnLine(e.joint) && full.coords.includes(e.coords[0]) && (coupled.has(b) || coupled.has(e.parent)) ? [e.coords[0]] : []));
    let pose: Pose = begin;
    const turned = (c: number): number => Math.abs(pose.state.q[c] - start.q[c]) / (2 * Math.PI * SCALE);
    if (left.length > 0) for (const to of rounds) {
      const next = go(pose, to - pose.at);
      if (next.end) return longest;
      pose = next.pose;
      left = left.filter((c) => Math.abs(turned(c) - Math.round(turned(c))) > WHOLE);
    }
    return longest * Math.max(1, ...left.map((c) => Math.ceil(1 / turned(c) - WHOLE)));
  })();

  // What a pose breaks: a range passed, a coupling that has run out, a shaft joint bent too far, the table. A hand feels a spring at the end of its travel and stops, what is powered does not.
  const broken = (s: State): End | null => {
    for (const j of ranged) {
      const v = standing(mech, s, j);
      const [low, high] = rangeOf(j)!;
      if (v < low - IN_A_RANGE || v > high + IN_A_RANGE) return j.spring && j !== joint ? { kind: isPowered(driver) ? "binds" : "range", text: `the shock absorber ${nameOf(view.part(j.a))} is at the end of its travel`, parts: [j.a], met: null } : { kind: "range", text: `${j.rangeOf} at ${nameOf(view.part(j.a))}`, parts: [j.a, j.b], met: null };
    }
    for (const { parts, ends, left } of ending) if (ends.left(moveIn(s)) < Math.min(0, left) - TINY) return { kind: "out", text: ends.text, parts, met: null };
    for (const { joint: j, part, limit } of bends) if (bendOf(mech, s, j) > limit.degrees + IN_A_RANGE) return { kind: "bend", text: `the ${limit.degrees} degrees the joint ${nameOf(part)} bends (${limit.source})`, parts: [j.a, j.b], met: null };
    return sinks?.(s) ? { kind: "table", text: "the table", parts: [], met: null } : null;
  };
  // How far every joint with a range and the first part of every coupling that runs out stands from where the run began: within 1 of it is back.
  const away = (s: State): Vec3[] => [
    ...ranged.map((j): Vec3 => [(standing(mech, s, j) - standing(mech, start, j)) / (RETURNED * span(j)), 0, 0]),
    ...ending.map(({ ends, from: at }) => scaleVec(subVec(ends.at(moveIn(s)), at), 1 / BACK_ON)),
  ];
  // Asked of one pose after another: whether each of these has been back since it left. A crank brings them back, a screw does not.
  const homeward = (): ((s: State) => boolean) => {
    const left: (Vec3 | undefined)[] = []; // where it last stood away
    const home: boolean[] = [];
    return (s) => away(s).map((d, k) => {
      const off = length(d) > 1;
      home[k] = home[k] || !off || (left[k] !== undefined && dot(d, left[k]) < 0);
      if (off && left[k] === undefined) home[k] = false;
      if (off) left[k] = d;
      return home[k];
    }).every(Boolean);
  };

  // Whether the driver neither reaches an end in `around` nor brings every joint back, as with a screw.
  let screwed: boolean | null = null;
  const goesOn = (): boolean => (screwed ??= Number.isFinite(around) && [1, -1].some((way) => {
    const home = homeward();
    let pose: Pose = begin;
    let all = true;
    for (let k = 0; k < STROKE_SAMPLES; k += 1) {
      const next = go(pose, (way * around) / STROKE_SAMPLES);
      if (next.end || broken(next.pose.state)) return false;
      pose = next.pose;
      all = home(pose.state);
    }
    return !all;
  }));

  // How far on the next position lies.
  const ahead = ({ at, state }: Pose): number => {
    const drawn = at === 0 || loops.length === 0;
    const v = drawn ? speeds : mech.velocity(state, mech.rates(state, stages[0], coord, stiff, levels).rate);
    const s = drawn ? drive!.at : state;
    const share = (2 * Math.PI) / SAMPLES_PER_TURN;
    const fine = Math.min(...broad.map((b) => share / Math.max(length(subVec(v[b].w, v[stator].w)), TINY)));
    const stroke = Math.min(...ranged.map((j) => {
      const speed = Math.abs(speedOf(mech, v, s, j));
      return speed > MOVES ? span(j) / speed : Infinity;
    }));
    const rolled = Math.min(...finest.map(({ a, b, finer }) => {
      const speed = length(subVec(v[a].w, v[b].w)) * DEGREES;
      return speed > MOVES ? finer / speed : Infinity;
    }));
    if (stroke === Infinity && rolled === Infinity) return turns ? Math.max(Math.min(fine, share / pace(largest)), around / SAMPLES) : PUSH_STEP;
    const whole = around === Infinity || (stroke < Infinity && goesOn()) ? stroke : around;
    return Math.min(Math.max(fine, whole === Infinity ? 0 : whole / SPARED), stroke / STROKE_SAMPLES, rolled, turns ? Infinity : PUSH_STEP);
  };

  const pressed = full.couplings.filter((c) => mech.pressed.has(c));
  const unpressed: Drive = { ...drive!, stages: stages.map((part) => ({ ...part, couplings: part.couplings.map((c) => (mech.pressed.has(c) ? { ...c } : c)) })) }; // a copy is not among what is pressed on
  const without = (from: Pose, to: number): Pose => go(from, to - from.at, false, undefined, unpressed).pose; // the pose there with nothing pressing on the way
  const fellTo = (before: Pose, now: Pose): Fall | null => {
    if (pressed.length === 0) return null;
    const stayed = without(before, now.at);
    const by = pressed.filter((c) => !samePlace(moveIn(now.state)(c.parts.at(-1)!), moveIn(stayed.state)(c.parts.at(-1)!))).sort((a, b) => a.gap!(moveIn(now.state)) - b.gap!(moveIn(now.state)));
    return by.length > 0 ? { by, without: stayed } : null;
  };

  // Halves the way between two poses down to where two parts first meet: the last pose clear of it, and the first found to touch.
  const firstTouch = ({ i, j, stops, lying }: Meeting, before: Pose, pose: Pose): { clear: Pose; at: number } => {
    let [clear, at, d] = [before, pose.at, pose.at - before.at];
    for (let n = 0; n < TOUCH_HALVINGS; n += 1) {
      d /= 2;
      const half = go(clear, d, false, undefined, lying ? unpressed : drive!).pose;
      if (pairs.meet(i, j, stops, half.state)) at = half.at;
      else clear = half;
    }
    return { clear, at };
  };

  const hits: Hit[] = [];
  let refined = 0;
  const oneWay = (way: 1 | -1): { poses: Pose[]; end: End | null } => {
    const poses: Pose[] = [];
    let pose: Pose = begin;
    const home = homeward();
    pairs.resting = new Map();
    const met: { m: Meeting; before: Pose; pose: Pose }[] = [];
    // Names what met on the way: from where it first touched, in a way that ends, and not what met within `play` of the stop that ended it or beyond that.
    const finish = (end: End | null, stop: number | null = null, play = 0): { poses: Pose[]; end: End | null } => {
      for (const { m, before, pose: at } of met) {
        const last = stop !== null && Math.abs(at.at) > Math.abs(stop) - play;
        const first = last || (end && refined < REFINED) ? firstTouch(m, before, at).at : at.at;
        refined += Number(end !== null);
        if (stop !== null && Math.abs(first) > Math.abs(stop) - play) {
          pairs.forget(m.i, m.j);
          continue;
        }
        hits.push({ a: view.parts[m.i], b: view.parts[m.j], contact: m.contact, at: first * perUnit, state: at.state, fall: m.fall && { ...m.fall, part: view.parts[m.fall.part] } });
      }
      return { poses, end };
    };
    let most = SAMPLES;
    for (let k = 0; k < most; k += 1) {
      const left = around - Math.abs(pose.at);
      const wide = ahead(pose);
      const last = left > TINY * around && wide > left * (1 - TINY); // this position completes the turn
      const by = way * (last ? left : wide);
      const next = go(pose, by, most < FINER * SAMPLES);
      if (next.paused) most += 1;
      let end = next.end ?? broken(next.pose.state);
      let to = next.pose;
      if (end) {
        to = pose;
        for (let n = 1; n <= END_HALVINGS; n += 1) {
          const half = go(to, by / 2 ** n);
          const why = half.end ?? broken(half.pose.state);
          if (why) end = why;
          else to = half.pose;
        }
      }
      if (to !== pose) {
        const before = pose;
        let fall: Fall | null | undefined;
        const found = pairs.at(to.state, () => (fall === undefined ? (fall = fellTo(before, to)) : fall), (from) => without(from, to.at));
        met.push(...found.filter((m) => !m.stops).map((m) => ({ m, before: m.lying?.[0] ?? before, pose: m.lying?.[1] ?? to })));
        const stop = found.filter((m) => m.stops).map((m) => ({ m, ...firstTouch(m, before, to) })).sort((x, y) => Math.abs(x.clear.at) - Math.abs(y.clear.at))[0];
        if (stop) {
          if (stop.clear !== before) poses.push(stop.clear);
          const { i, j, contact } = stop.m;
          const track = onTrack(i, j);
          const [a, b] = (track && layout.wheels.has(view.parts[i].id) ? [j, i] : [i, j]).map((p) => view.parts[p]);
          const slips = clutches(layout.body[i], layout.body[j]);
          const why = track ? "track stops it" : driver.by === "hand" ? "hand stops" : driver.by === "push" ? "push stops" : areClutches(view, slips) ? "clutch slips" : `${slips.join(" and the ")} ${slips.length > 1 ? "slip" : "slips"}`;
          return finish({ kind: "stop", text: `${nameOf(a)} meets ${nameOf(b)}, where the ${why}`, parts: [a.id, b.id], met: { a, b, at: contact.at, clutches: slips } }, stop.clear.at, track ? 0 : STOP_PLAY / perUnit);
        }
        poses.push(to);
        pose = to;
      }
      if (end) return finish(end);
      if (home(pose.state) && Math.abs(pose.at) >= around * (1 - TINY)) return finish(null);
    }
    return finish({ kind: "unswept", text: `${most} positions without an end or a full turn`, parts: [], met: null });
  };
  // The shafts that the drive takes along by whole teeth, read from the poses of one round of its slowest shaft, or of its travel there and back.
  const stepped = (all: Pose[], turnsOn: boolean): Stepped[] => {
    const wheels = takenAlong(an, driver, own);
    if (wheels.length === 0) return [];
    const [first, last] = [all[0], all.at(-1)!];
    const legs = turnsOn ? [rounds.at(-1)!] : [last.at - first.at, first.at - last.at];
    const parts = SAMPLES_PER_TURN * (turnsOn ? Math.min(FASTER, Math.ceil(rounds.at(-1)! / rounds[0])) : 1);
    let pose = turnsOn ? begin : first;
    const seen: State[] = [pose.state];
    for (const leg of legs) for (let k = 0; k < parts; k += 1) {
      const next = go(pose, leg / parts, false, (s) => seen.push(s));
      if (next.end) break;
      pose = next.pose;
    }
    // Degrees from each pose to the next, as what the driver stands on sees it.
    const turnsIn = (b: number): number[] => seen.slice(1).map((s, k) => {
      const [was, is] = [seen[k], s].map(({ moves }) => against(moves[stator], moves[b]).rotation);
      const r = mulMat(is, transpose(was));
      return Math.asin(Math.min(1, length(sineAxis(r)))) * DEGREES;
    });
    const sum = (list: number[]): number => list.reduce((n, v) => n + v, 0);
    return wheels.flatMap(({ part, body, tooth }): Stepped[] => {
      const turned = turnsIn(body);
      const rest = turned.findIndex((v) => v <= RESTS);
      // Each swing from one rest to the next, the one that runs on past the last pose taken up again at the first.
      const all: number[] = rest < 0 ? [sum(turned)] : [];
      let moving = false;
      if (rest >= 0) for (const v of [...turned.slice(rest), ...turned.slice(0, rest)]) {
        if (v > RESTS) all.push(moving ? all.pop()! + v : v);
        moving = v > RESTS;
      }
      const swings = all.filter((v) => v >= tooth * NEARLY); // less is the wobble of a drawn outline
      if (swings.length === 0) return [];
      const teeth = swings.map((v) => Math.floor(v / tooth + NEARLY));
      const alike = teeth.every((n) => n === teeth[0]) ? swings.length : 1; // swings that are told as one
      const whole = sum(teeth) / alike;
      const behind = reached([body], neighbours(links.map((l) => [l.a, l.b])), (b) => !own.has(b) && b !== stator);
      return [{
        part, teeth: whole, of: Math.round(360 / tooth), lost: Math.max(0, sum(swings) / alike - whole * tooth), turns: turnsOn && turns ? (rounds.at(-1)! * perUnit) / 360 / alike : null,
        shafts: behind.map((b) => ({ parts: mech.partsOf(b).map((p) => p.id), degrees: (whole * tooth * sum(turnsIn(b))) / sum(turned) })),
      }];
    });
  };

  const up = oneWay(1);
  // A way that comes round is followed alone, but for what may hold the drive the other way.
  const back = up.end === null && full.couplings.some((c) => c.oneWay && !c.gap) ? go(begin, -ahead(begin)).end : null;
  const down = up.end === null ? { poses: [], end: back?.kind === "held" ? back : null } : oneWay(-1);
  const all = [...down.poses.toReversed(), begin, ...up.poses];
  return { from, start: 0, at: all.map((p) => p.at * perUnit), states: all.map((p) => p.state), ends: [down.end, up.end], steps: stepped(all, comesRound({ ends: [down.end, up.end] })), hits, passed: [...pairs.passed.values()], pairs: pairs.tested.size, miss: Math.max(...all.map((p) => p.miss)) };
}

// How far a driver has turned from one build to another, degrees.
interface Turned {
  by: number;
  circle: number; // after which what tells it stands the same again: a full turn of the part it is read from, or ENDLESS for a slide
}

const ENDLESS = 1e6; // degrees, more than any servo turns
const UNTURNED: Turned = { by: 0, circle: ENDLESS };

// How far a driver has turned from an earlier build to this one: by a joint that moves in one ratio with it, as a gear, a rack or a crank does and a lever behind a link does not; of these a slide first, then what moves most. UNTURNED where no joint tells.
// A hinge is read by a part on either side with a connector off its line, or a point that a kind of motion names (`lobes`), unless that part is a gear, an axle or a pin that nothing is joined to there: how any other part is turned about the line a drawing leaves open.
function turnedSince(first: ModelView, an: Analysis, drive: Drive): Turned {
  const { net: { view }, mech } = an;
  const speeds = eitherWay(an, drive);
  const mated = new Set(view.mated().flatMap((c) => [c.a, c.b]).map((e) => `${e.part}|${e.connector}`));
  const told = mech.live.flatMap(({ joint: j, a: bodyA, b: bodyB }) => [...(turnsOnLine(j) ? [false] : []), ...(slides(j) ? [true] : [])].flatMap((along) => {
    if (j.spring || j.detent || j.hold === "fit") return [];
    const [by, ...others] = speeds.map(({ s, v }) => speedOf(mech, v, s, j, along));
    if (Math.abs(by) < TELLS) return [];
    const offLine = (p: PartView): Vec3[] => [...p.catalog.connectors.filter((c) => !sameLine(connectorLine(p, c), j, LINE_TOLERANCE) && (!isBare(p) || mated.has(`${p.id}|${c.name}`))).map((c) => c.mid), ...kit().motion.flatMap((k) => k.lobes?.(p) ?? [])];
    const [a, b] = ([[j.a, bodyA], [j.b, bodyB]] as const).map(([id, body]) => [view.part(id), ...mech.partsOf(body)].find((p) => first.byId.get(p.id)?.part === p.part && (along || offLine(p).length > 0)));
    if (!a || !b) return [];
    const [oldA, oldB] = [first.byId.get(a.id)!, first.byId.get(b.id)!];
    const seen = (p: Placement, point: Vec3): Vec3 => mulVec(transpose(p.rotation), subVec(point, p.position));
    const [axis, line] = [mulVec(transpose(a.rotation), j.axis), seen(a, j.point)];
    // Of a hinge the direction from its line to the connector or point of b furthest from it, which a part laid the other way round keeps.
    const tip = along ? null : offLine(b).map((at) => ({ at, off: length(cross(subVec(worldPoint(b, at), j.point), j.axis)) })).reduce((x, y) => (y.off > x.off ? y : x)).at;
    const [now, then] = [seen(a, worldPoint(b, tip ?? [0, 0, 0])), seen(oldA, worldPoint(oldB, tip ?? [0, 0, 0]))].map((p) => subVec(p, line));
    const passed = along ? dot(subVec(now, then), axis) : Math.atan2(dot(cross(then, now), axis), dot(then, now) - dot(then, axis) * dot(now, axis)) * DEGREES;
    const ofDriver = (v: number): number => ((v / by) / SCALE) * DEGREES;
    return [{ even: isEven(by, others), along, by: Math.abs(by), turned: { by: ofDriver(passed), circle: along ? ENDLESS : Math.abs(ofDriver(360)) } }];
  }));
  return told.sort((x, y) => Number(y.even) - Number(x.even) || Number(y.along) - Number(x.along) || y.by - x.by)[0]?.turned ?? UNTURNED;
}

// How far a servo stands from the middle of its travel in each build, degrees, by how far it has turned there since the first one, which is UNTURNED. The first build is the middle where all lie within the servo's reach of it. Else the middle is that of the shortest arc that holds a place of every build, of arcs of one length the one that ends at the first build, as long as the servo reaches both its ends. Where it does not, the first build is the middle.
function servoStands(turns: Turned[], most: number): number[] {
  const reach = most + SERVO_PLAY;
  const since = turns.map((t) => t.by);
  if (since.every((v) => Math.abs(v) <= reach)) return since;
  // The first place of a build from `from` on.
  const placeFrom = (from: number, { by, circle }: Turned): number => {
    const rounds = (by - from) / circle;
    return from + (rounds - Math.floor(rounds + TINY)) * circle;
  };
  // An arc begins at a place of a build at or below the first build's, 0, and goes on to the last of the others.
  const arcs = turns.map(({ by, circle }) => (by > 0 ? by - circle : by)).map((from) => ({ from, to: Math.max(0, ...turns.map((t) => placeFrom(from, t))) }));
  const least = Math.min(...arcs.map(({ from, to }) => to - from));
  if (least > 2 * reach) return since;
  const { from, to } = arcs.filter((a) => a.to - a.from <= Math.min(least + ALIKE, 2 * reach)).reduce((x, y) => (y.to < x.to ? y : x));
  return turns.map((t) => placeFrom(from, t) - (from + to) / 2);
}

// What a motor, a hand or a joint that moves by itself drives, and how fast without load.
function trainOf(an: Analysis, driver: Driver, links: Link[], runs: Run[]): Train {
  const { net: { view, couplings }, mech } = an;
  const part = view.part(driver.id);
  const noLoadRpm = driver.by === "motor" ? part.catalog.motor!.noLoadRpm : 0;
  const base: Train = {
    driver: driver.id, hand: driver.by === "hand", ...(driver.by === "push" ? { push: driver.joint.pushed!.by } : {}), function: part.function ?? null, noLoadRpm, unit: driver.unit, travel: null, ends: [null, null],
    locked: driver.fault?.kind === "locked" || driver.fault?.kind === "stands", shafts: [], actuators: [], moves: [], sweep: null,
  };
  const { drive } = driver;
  if (!drive || driver.fault?.kind === "locked") return base;
  const v = mech.velocity(drive.at, drive.rate);
  const { rotor, stator } = sidesOf(mech, driver);
  const ids = (b: number): string[] => mech.partsOf(b).map((p) => p.id);
  const own = driver.unit === "degrees" ? turnedBy(an, driver, links) : new Set<number>();
  const shaftLine = (b: number): Vec3 => {
    const w = subVec(v[b].w, v[stator].w);
    const hinge = mech.live.find((x) => (x.a === b || x.b === b) && turnsOnLine(x.joint) && length(cross(x.joint.axis, w)) < SHARE * length(w));
    return b === rotor ? driver.joint.axis : (hinge?.joint.axis ?? unit(w));
  };
  const full = turnsOf(v, rotor, stator) || 1; // a hair below 1, and 0 where a hand pushes
  const turns = (b: number): number => turnsOf(v, b, stator) / full;
  const axes = new Map([...own.keys()].map((b) => [b, shaftLine(b)]));
  const signed = (b: number): number => turns(b) * (Math.sign(dot(subVec(v[b].w, v[stator].w), axes.get(b)!)) || 1);
  const joined = (on: (j: MechanismJoint) => boolean): ((b: number) => number[]) => neighbours(mech.live.filter((x) => on(x.joint)).map((x) => [x.a, x.b]));
  const fitted = joined(oneShaft);
  const turning = [...own.keys()].map((b) => reached([b], fitted, (x) => own.has(x))).filter((l, k, all) => !all.slice(0, k).some((o) => o.includes(l[0]))); // what is fitted together is one shaft
  // What a shaft carries is joined to it, directly or through others, and moves; it is of no shaft of the train, does not hang, and no other way of joints leads from it to what the driver stands on.
  const next = joined(() => true);
  const hanging = new Set(an.movements.filter((m) => m.held === "hangs").flatMap((m) => m.bodies));
  const rides = (b: number): boolean => !own.has(b) && !hanging.has(b);
  const still = reached([stator], next, rides);
  const goes = (b: number): boolean => goesAgainst(mech, v, b, stator);
  const ridersOf = (bodies: number[]): string[] => {
    const all = reached(bodies, next, (b) => rides(b) && !still.includes(b) && goes(b));
    const parts = new Set(bodies.flatMap(ids));
    return view.parts.filter((p) => all.includes(mech.bodyOf(p.id)) && !parts.has(p.id)).map((p) => p.id);
  };
  const clutches = clutchesOf(an, driver);
  const shafts = turning.map((bodies): Shaft => {
    const [b] = bodies;
    const [axis, first] = [axes.get(b)!, axes.get(rotor)!];
    const lean = dot(axis, first);
    const turned = new Set(links.flatMap((l) => (bodies.includes(l.a) ? [l.b] : bodies.includes(l.b) ? [l.a] : [])).filter((x) => own.has(x) && !bodies.includes(x))).size;
    return {
      body: mech.ids[b], parts: bodies.flatMap(ids), carries: ridersOf(bodies),
      ratio: 1 / turns(b), rpm: noLoadRpm * signed(b),
      direction: Math.abs(lean) < 0.999 ? "crossed" : lean * signed(b) * signed(rotor) > 0 ? "same" : "opposite",
      axis, terminal: turned <= (bodies.includes(rotor) ? 0 : 1), slips: clutches(b, stator),
    };
  });
  const steps = runs[0]?.steps ?? [];
  const taken = new Set(steps.flatMap((s) => s.shafts).flatMap((s) => s.parts));
  const actuators = couplings.flatMap(({ thrust }): Train["actuators"] => {
    if (!thrust || taken.has(thrust.input)) return []; // by whole teeth, at no speed
    const { input, housing, rod, advanceLdu, slowest } = thrust;
    const turnsIn = turnsOf(v, mech.bodyOf(input), mech.bodyOf(housing));
    if (turnsIn <= STANDS) return [];
    const { slide } = view.part(housing).catalog;
    const timesOf = (advance: number): { mmPerSecond: number; secondsPerStroke: number } => {
      const perSecond = (noLoadRpm * (turnsIn / full) * advance) / 60;
      return { mmPerSecond: perSecond * LDU_MM, secondsPerStroke: perSecond > 0 ? slide!.travel / perSecond : 0 };
    };
    const joint = mech.live.find((x) => x.joint.a === housing && x.joint.b === rod)?.joint;
    const extensions = joint && runs.length > 0 ? runs[0].states.map((s) => slide!.at + standing(mech, s, joint)) : [slide!.at];
    return [{ part: housing, ...timesOf(advanceLdu), stroke: [Math.min(...extensions), Math.max(...extensions)], ...(slowest === null ? {} : { slowest: timesOf(slowest) }) }];
  });
  const seen = ({ moves }: State, b: number): RigidMove => against(moves[stator], moves[b]);
  const moves = mech.ids.flatMap((_, b) => (runs.some(({ states, at }) => {
    const start = seen(states[at.indexOf(0)], b);
    return states.some((s) => hasMoved(start, seen(s, b), mech.partsOf(b)));
  }) ? ids(b) : []));
  if (runs.length === 0) return { ...base, shafts, actuators };
  const [{ at, ends }] = runs;
  if (steps.length > 0) base.steps = steps;
  return {
    ...base, shafts, actuators, moves, travel: comesRound(runs[0]) ? null : [at[0], at.at(-1)!], ends: [ends[0]?.text ?? null, ends[1]?.text ?? null],
    sweep: { samples: runs.reduce((n, r) => n + r.at.length, 0), pairs: runs.reduce((n, r) => n + r.pairs, 0), miss: Math.max(...runs.map((r) => r.miss)) },
  };
}

// Sweeps every driver of a reading that is neither locked nor shares its loop with a loose part.
function sweep({ analysis: an, drivers }: Reading, builds: ModelView[], room: number): DriverMotion[] {
  const { net: { view }, mech } = an;
  const [first] = builds;
  const links = turningLinks(an);
  const layout = layoutOf(an);
  const ranges = new Map<MechanismJoint, [number, number]>();
  const turned = new Map<Driver, number>();
  for (const d of drivers) {
    const most = d.by === "motor" ? view.part(d.id).catalog.motor!.travelDegrees : undefined;
    if (most === undefined || builds.length === 1 || !d.drive || d.drive.blocked) continue;
    // A build in which the servo cannot move tells nothing of its turn, which that build's own check says.
    const turns = builds.map((b): Turned => {
      const reading = b === view ? { analysis: an, drivers } : readingOf(b);
      const drive = reading.drivers.find((x) => x.by === "motor" && x.id === d.id)?.drive;
      return b === first || !drive || drive.blocked ? UNTURNED : turnedSince(first, reading.analysis, drive);
    });
    const stands = servoStands(turns, most)[builds.indexOf(view)];
    turned.set(d, stands);
    ranges.set(d.joint, [Math.min(0, -most - stands), Math.max(0, most - stands)]); // from where it stands through its whole travel
  }
  const courses = new Map(drivers.filter((d) => d.fault === null).map((driver): [Driver, Course] => {
    const bars = throughBars(an, driver, links);
    return [driver, {
      an, driver, layout, room, ranges, links: [...links, ...bars.filter((x) => x.even).map((x) => x.link)], swung: [...bars.filter((x) => !x.even).map((x) => x.link.b), ...takenAlong(an, driver, turnedBy(an, driver, links)).map((x) => x.body)],
      done: new Set(), untold: new Set(), clutches: clutchesOf(an, driver), sprung: driver.by !== "spring", towards: first === view ? null : towardsFirst(first, an, driver), sinks: null,
    }];
  }));
  const runs = new Map([...courses].map(([d, course]) => {
    const { at } = d.drive!;
    return [d, [at === an.at ? run(course, mech.built(), "") : run(course, course.towards?.(mech.built(), { state: at, way: at.q, miss: 0, worst: null, held: [] }).state ?? at, PAST)]];
  }));
  // A driver that shares loops with a spring runs again at either end of the spring's travel.
  for (const [d, course] of courses) for (const [spring, [own]] of runs) {
    if (d.by === "spring" || spring.by !== "spring" || !d.drive!.stages.at(-1)!.coords.includes(spring.drive!.coord)) continue;
    for (const k of [0, own.at.length - 1]) runs.get(d)!.push(run({ ...course, sprung: false }, own.states[k], ` with ${nameOf(view.part(spring.id))} at ${own.at[k].toFixed(1)} LDU`));
  }
  // What a motor moves besides the two that meet at a stop goes on while the clutch slips there, from stop to stop or once round, also through the teeth of the clutch gear.
  for (const [d, course] of courses) {
    const open = d.by === "motor" ? [{ course, own: runs.get(d)![0] }] : [];
    for (const { course: before, own } of open) for (const [k, last] of [0, own.at.length - 1].entries()) {
      const met = own.ends[k]?.met;
      if (!met) continue;
      const drive = before.driver.drive!;
      const stages = drive.stages.map((part) => slipping(view, part, met.clutches));
      const rate = mech.rates(drive.at, stages[0], drive.coord, drive.stiff, an.levels, drive.way).rate.map((v) => v * drive.way);
      const [v, { stator }] = [mech.velocity(drive.at, rate), sidesOf(mech, d)];
      if (mech.ids.every((_, b) => !goesAgainst(mech, v, b, stator) || mech.partsOf(b).every(isBare))) continue;
      const driver = { ...d, drive: { ...drive, stages, rate } };
      const next = { ...before, driver, links: [...before.links, ...coupledLinks(mech, stages.at(-1)!.couplings)], clutches: clutchesOf(an, driver) };
      const further = { ...run(next, own.states[last], `${own.from && `${own.from},`} ${areClutches(view, met.clutches) ? "with its clutch" : `with the ${met.clutches.join(" and the ")}`} slipping at ${own.at[last].toFixed(0)} degrees`), start: own.start + own.at[last] };
      runs.get(d)!.push(further);
      open.push({ course: next, own: further });
    }
  }
  return drivers.map((d) => {
    const own = runs.get(d) ?? [];
    const stands = d.by !== "spring" && own.length > 0 && own[0].ends.every((e) => e !== null && e.kind !== "binds") && Math.max(-own[0].at[0], own[0].at.at(-1)!) < HARDLY;
    const driver: Driver = stands ? { ...d, fault: { kind: "stands" } } : d;
    return { ...driver, turned: turned.get(d) ?? 0, runs: own, train: d.by === "spring" ? null : trainOf(an, driver, courses.get(d)?.links ?? links, own) };
  });
}

// The runs of a driver's motion that a loop ends.
export const bound = (d: DriverMotion): Run[] => (d.by === "spring" ? [] : d.runs.filter((r) => r.ends.some((e) => e?.kind === "binds")));

type Swept = Omit<Motion, "drawnOff">;

const locked = ({ locks, drivers }: Swept): number => locks.length + drivers.filter((d) => d.fault?.kind === "stands" || (d.fault?.kind === "locked" && !d.fault.set)).length;
const halted = (m: Swept): number => locked(m) + m.drivers.filter((d) => bound(d).length > 0).length;

// A view swept in its own reading or, where a way of that ends because a loop binds, in the one with parts that slide when pushed, if nothing in that is bound or locked.
function solve(view: ModelView, builds: ModelView[], play: number, room: number): Swept {
  const swept = (r: Reading): Swept => ({ analysis: r.analysis, locks: r.locks, drivers: sweep(r, builds, room) });
  const reading = readingOf(view, play);
  const plain = swept(reading);
  if (reading.slides || !hasBores(view) || !plain.drivers.some((d) => bound(d).length > 0)) return plain;
  const again = swept(read(view, true, play));
  return halted(again) === 0 ? again : plain;
}

// The joints between two parts with how far each is drawn out: by the distance of its two connectors across their axis, of their middles for a ball or constant-velocity joint; a universal joint and what joins the bodies of one part are not out. `fitted`: with those that hold the two fast, such as an axle in a motor.
const drawnJoints = (view: ModelView, fitted: boolean): DrawnOut[] => view.mated().flatMap((c): DrawnOut[] => {
  const kind = view.jointOf(c);
  if (!kind || (kind === "rigid" && !fitted)) return [];
  const [a, b] = [view.part(c.a.part), view.part(c.b.part)];
  if (kind === "universal" || a.record === b.record) return [{ a, b, by: 0 }];
  const [ca, cb] = [worldConnector(a, view.connector(c.a)!), worldConnector(b, view.connector(c.b)!)];
  return [{ a, b, by: kind === "ball" || kind === "cv" ? length(subVec(cb.mid, ca.mid)) : lineMeasure(ca, cb).lateral }];
});

const drawnOut = (view: ModelView): DrawnOut | null => drawnJoints(view, false).reduce<DrawnOut | null>((most, j) => (j.by > (most?.by ?? 0) ? j : most), null);

const motions = new WeakMap<ModelView, { builds: ModelView[]; motion: Motion }[]>();

// The coordinates that change in a run.
export const coordsOf = (mech: Mechanism, { states }: Pick<Run, "states">): number[] => mech.tree.flatMap((e, b) => (e && states.some(({ moves }) => !samePlace(against(moves[e.parent], moves[b]), STILL)) ? e.coords : []));

// The motion of a view, solved once. `builds`: of the model, the first one first and the view among them; how far a servo stands from its middle is read from all of them.
// What is locked or bound in a drawing that is out is solved again with room for the joint drawn furthest out, first in the loops, then in what counts as play too. The solution with the fewest locks and binds stands, the earlier of equals.
export function solveMotion(view: ModelView, builds: ModelView[] = [view]): Motion {
  const known = motions.get(view) ?? [];
  motions.set(view, known);
  const hit = known.find((x) => x.builds.length === builds.length && x.builds.every((b, i) => b === builds[i]));
  if (hit) return hit.motion;
  let motion: Motion = { ...solve(view, builds, LOOSE, ROOM), drawnOff: null };
  const out = halted(motion) > 0 ? drawnOut(view) : null;
  if (out && out.by > DRAWN_OUT) for (const play of [LOOSE, LOOSE + (2 * out.by) / SCALE]) {
    if (halted(motion) === 0) break;
    const roomy = solve(view, builds, play, ROOM + 2 * out.by);
    if (halted(roomy) < halted(motion)) motion = { ...roomy, drawnOff: out };
  }
  known.push({ builds, motion });
  return motion;
}

// What each string holds, followed like what a hand moves from the built pose, each way until it meets a part, an end or, as `sinks` says of a pose of the movement, the table. `hung`: the parts carried on strings, which are in nothing's way.
export function strungRuns(an: Analysis, hung: ReadonlyMap<string, unknown>, sinks: (movement: Movement, s: State) => boolean): { movement: Movement; driver: Driver; run: Run }[] {
  const { net: { view }, mech, movements } = an;
  const [links, layout] = [turningLinks(an), layoutOf(an)];
  return movements.filter((m) => m.held === "string").flatMap((movement) => {
    const { joint } = mech.coords[movement.coord];
    const drive = driveOf(an, joint, "hand");
    if (!drive || drive.blocked) return [];
    const id = movement.bodies.includes(mech.bodyOf(joint.a)) ? joint.a : joint.b;
    const driver: Driver = { id, by: "hand", joint, drive, unit: unitOf(mech, drive), fault: null, backwards: [] };
    const done = new Set([...hung.keys()].flatMap((h) => view.parts.map((p) => pairKey(h, p.id))));
    return [{ movement, driver, run: run({ an, driver, links, layout, room: ROOM, ranges: new Map(), done, untold: new Set(), clutches: () => [], swung: [], sprung: true, towards: null, sinks: (s) => sinks(movement, s) }, mech.built(), "") }];
  });
}
