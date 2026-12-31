// What a drive does: the shafts of its train that bear something, which way they turn, and what it slides and swings, told from the positions it was swept through.
import { dot, scaleVec, STILL, subVec } from "../math.ts";
import type { RigidMove, Vec3 } from "../math.ts";
import { flip } from "../sketch/units.ts";
import { besideOf, idleIn } from "./loads.ts";
import { heaviest } from "./mass.ts";
import { isShaftJoint, slides, turnsOnLine } from "./mechanism/network.ts";
import type { State } from "./mechanism/solver.ts";
import { against, isAxleConnector, isBare, MOVED, MOVED_TURN, samePlace, sidesOf, standing } from "./mechanism/sweep.ts";
import type { DriverMotion, Motion } from "./mechanism/sweep.ts";
import type { Shaft, Train } from "./motion.ts";
import type { ModelView, PartView } from "./view.ts";

const SIDES = ["the right", "above", "the front"]; // x, y and z of the sketch frame
const LEANS = 1e-6; // by which an axis has to run further along one side than along another
export const FACING = 0.9; // cosine between two directions that count as one

// A body on no shaft of the train that a drive moves against one that rests.
export interface Moved {
  part: string; // the heaviest of the body
  how: "slides" | "swings";
  by: number; // LDU or degrees from one end of its way to the other
  parts: number; // of the body
}

export interface Does {
  outputs: string[]; // ids of the bodies of the shafts that bear something, those that carry most first
  ways: Record<string, Vec3>; // by body, for the driver's own shaft and each output: the world axis it turns right-handed about while the driver goes on; none past a worm
  moved: Moved[]; // the bodies of most parts first
}

// Whether a part of a shaft only passes the turn on: a gear, an axle, a pin, a bush, an axle connector, a driving ring, the joiner it slides on, or a half of a shaft joint.
export function passesOn(view: ModelView): (p: PartView) => boolean {
  const joiners = new Set(view.mated().flatMap((c) => {
    const ends = [c.a.part, c.b.part];
    return view.jointOf(c) === "spline" && ends.some((id) => view.part(id).catalog.ring) ? ends : [];
  }));
  return (p) => isBare(p) || isAxleConnector(p) || p.catalog.ring !== undefined || joiners.has(p.id) || isShaftJoint(p);
}

// The shafts that bear something. In a train without one that moves nothing else either, its last shafts, those that only turn along left out where others are left.
function outputsOf(view: ModelView, { analysis }: Motion, train: Train, moved: Moved[]): Shaft[] {
  const passes = passesOn(view);
  const bearing = train.shafts.filter((s) => s.carries.length > 0 || s.parts.some((id) => !passes(view.part(id))));
  if (bearing.length > 0 || train.actuators.length > 0 || moved.length > 0 || train.steps) return bearing;
  const last = train.shafts.filter((s) => s.terminal);
  const idle = idleIn(train, analysis, besideOf(analysis));
  const busy = last.filter((s) => !idle.has(s));
  return busy.length > 0 ? busy : last;
}

// What slides or swings on something that rests, as the driver's own side sees it. Left out are what the driver holds itself, the train's shafts, what it takes along by whole teeth, its actuators, their rods and the halves of any part that moves by itself where they carry nothing heavier, and what is no more than a shaft, unless a relation by place moves it.
function movedBy(view: ModelView, { analysis: { net, mech } }: Motion, d: DriverMotion, { shafts, steps = [], actuators }: Train): Moved[] {
  if (d.runs.length === 0) return [];
  const [{ states }] = d.runs;
  const { rotor, stator } = sidesOf(mech, d);
  const seen = ({ moves }: State, b: number): RigidMove => against(moves[stator], moves[b]);
  const rests = mech.ids.map((_, b) => states.every((s) => samePlace(seen(s, b), STILL)));
  const told = new Set([...(d.by === "push" ? [] : [rotor]), ...[...[...shafts, ...steps.flatMap((s) => s.shafts)].flatMap((s) => s.parts), ...actuators.map((a) => a.part)].map((id) => mech.bodyOf(id))]);
  const pushing = new Set([...actuators.map((a) => a.part), ...net.joints.flatMap((j) => j.pushed?.part ?? [])].map((id) => view.part(id).record));
  const placed = new Set(net.couplings.flatMap((c) => (c.gap ? c.parts.filter((p) => !c.shafts.includes(p) && p !== c.ground) : []))); // by a relation by place, which passes no turn on to them
  const most = new Map<number, Moved>(); // by body
  for (const { joint, a, b } of mech.live) {
    if (rests[a] === rests[b]) continue;
    const body = rests[a] ? b : a;
    const parts = mech.partsOf(body);
    const part = heaviest(parts);
    if (told.has(body) || parts.every((p) => (isBare(p) || isAxleConnector(p)) && !placed.has(p.id)) || pushing.has(part.record)) continue;
    const goes = (how: Moved["how"], least: number): Moved[] => {
      const at = states.map((s) => standing(mech, s, joint, how === "slides"));
      const by = Math.max(...at) - Math.min(...at);
      return by < least ? [] : [{ part: part.id, how, by, parts: parts.length }];
    };
    for (const way of [...(slides(joint) ? goes("slides", MOVED) : []), ...(turnsOnLine(joint) ? goes("swings", MOVED_TURN) : [])]) {
      const known = most.get(body);
      if (!known || (known.how === way.how ? way.by > known.by : way.how === "slides")) most.set(body, way);
    }
  }
  return [...most.values()].sort((x, y) => y.parts - x.parts);
}

// The axis each of these shafts turns right-handed about while the driver goes on.
function waysOf({ analysis: { mech } }: Motion, d: DriverMotion, shafts: Shaft[]): Does["ways"] {
  if (!d.drive) return {};
  const v = mech.velocity(d.drive.at, d.drive.rate);
  const { stator } = sidesOf(mech, d);
  return Object.fromEntries(shafts.filter((s) => s.direction !== "unknown").map(({ body, axis }) => {
    const turn = dot(subVec(v[mech.bodyOf(body)].w, v[stator].w), axis);
    return [body, turn < 0 ? scaleVec(axis, -1) : axis];
  }));
}

// Which way something turns that turns right-handed about an axis: seen from the side of the three the axis runs along furthest.
export function wayText(axis: Vec3): string {
  const seen = flip(axis);
  const most = seen.reduce((best, v, i) => (Math.abs(v) > Math.abs(seen[best]) + LEANS ? i : best), 0);
  return `${seen[most] > 0 ? "ccw" : "cw"} from ${Math.abs(seen[most]) < FACING ? "about " : ""}${SIDES[most]}`;
}

// What a motor or a hand does.
export function doesOf(view: ModelView, motion: Motion, d: DriverMotion): Does {
  const train = d.train!;
  const moved = movedBy(view, motion, d, train);
  const load = (s: Shaft): number => s.parts.length + s.carries.length;
  const outputs = outputsOf(view, motion, train, moved).sort((x, y) => load(y) - load(x));
  return { outputs: outputs.map((s) => s.body), ways: waysOf(motion, d, [...train.shafts.slice(0, 1), ...outputs]), moved };
}
