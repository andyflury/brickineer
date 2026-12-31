// What only a model on wheels or tracks has: the load at which these skid, and a frame that its springs let down to the ground.
import { boundsOf } from "../catalog/voxels.ts";
import { worldPoint } from "../dsl/placement.ts";
import { reached } from "../graph.ts";
import { kit } from "../kit.ts";
import { knownIfAny } from "../knowledge/load.ts";
import { addVec, LDU_MM, length, movePoint, scaleVec, subVec } from "../math.ts";
import type { RigidMove, Vec3 } from "../math.ts";
import { behindTreads, besideOf, shaftWith, stallOf, together } from "./loads.ts";
import type { Load } from "./loads.ts";
import { gramsOf } from "./mass.ts";
import { LEVEL_AXIS } from "./mechanism/solver.ts";
import type { Analysis, State } from "./mechanism/solver.ts";
import { against, moved } from "./mechanism/sweep.ts";
import type { Motion } from "./mechanism/sweep.ts";
import type { Train } from "./motion.ts";
import type { Finding } from "./report.ts";
import { GROUND_TOLERANCE, lowestParts, lowOf, strandHung, tableParts, tableY } from "./stability.ts";
import { roundOf } from "./treads.ts";
import { nameOf, refOf } from "./view.ts";
import type { ModelView, PartView } from "./view.ts";

const KEEPS = 0.02; // LDU a part's middle may move against the frame and still belong to it
const GRAVITY = 9.81; // N per kg

// When the tyres of a motor's wheels skid or its track slips, with the whole weight on them.
export interface Skid {
  wheel: string; // the driven wheel that skids last, or the sprocket in a track that does
  link: string | null; // the part the track is made of; null for a wheel
  grip: number;
  tested: boolean; // the grip was measured on this wheel's tyre or this link
  grams: number; // of the model
  share: number; // of the stall torque at which it skids; from 1 on the motor stalls before
}

// What passes a motor's turn on to the ground.
interface Standing {
  part: PartView;
  radius: number; // LDU at which the ground holds it: of a wheel its middle's height, of a sprocket that of the bars round it
  link: string | null;
}

const isWheel = (p: PartView): boolean => kit().parts.is(p.catalog).wheel;
// The middle of a part's box, which stays where it is while an axle, a gear or a differential turns.
const middleOf = (p: PartView): Vec3 => {
  const { min, max } = boundsOf(p.catalog);
  return worldPoint(p, scaleVec(addVec(min, max), 0.5));
};
const most = <T>(list: T[], of: (x: T) => number): T | null => list.reduce<T | null>((x, y) => (x === null || of(y) > of(x) ? y : x), null);

// Of the load on a part, when the tyres of the wheels it leads to skid: those on the ground, on a level axle, that it lies on the way to from a motor that turns it. A sprocket in a closed tread with a link on the ground is such a wheel, unless the tread alone turns it. Null for a part on no such way.
export function skidsOf(view: ModelView, analysis: Analysis, trains: Train[]): (load: Pick<Load, "part" | "motors">) => Skid | null {
  const ground = tableY(view);
  const grams = gramsOf(view.parts);
  const { net: { couplings, loops }, mech } = analysis;
  const next = besideOf(analysis);
  const table = tableParts(view);
  const standing: Standing[] = [
    ...table.filter(isWheel).map((part) => ({ part, radius: ground - part.position[1], link: null })),
    ...loops.filter((l) => l.closed && l.kind === "tread" && l.links.some((p) => table.includes(p))).flatMap(({ links: [{ catalog: link }], sprockets }) => sprockets.flatMap((part) => {
      const round = roundOf(part.catalog, link, 0);
      return round ? [{ part, radius: round.radius, link: link.id }] : [];
    })),
  ];
  const bodyOf = (id: string): number => mech.bodyOf(id);
  const ways = trains.map((train) => {
    const bodies = new Set(train.shafts.flatMap((s) => s.parts.map(bodyOf)));
    const behind = behindTreads(train, analysis);
    const wheels = standing.filter(({ part, link }) => {
      const shaft = shaftWith(train, part.id);
      return shaft !== undefined && Math.abs(shaft.axis[1]) < LEVEL_AXIS && (link === null || !behind.has(shaft));
    });
    // Whether a part lies on the way from the motor to a wheel: no single other body cuts it off from both. Of a gear what it meshes lies there too, as that loads it.
    const leads = (id: string, wheel: PartView): boolean => {
      const ends = [train.shafts[0].parts[0], wheel.id].map(bodyOf);
      const on = (b: number): boolean => [...bodies].every((c) => c === b || reached([b], next, (x) => x !== c && bodies.has(x)).some((x) => ends.includes(x)));
      const own = bodyOf(id);
      return on(own) && (!view.part(id).catalog.gear || couplings.some(({ parts }) => parts.includes(id) && parts.map(bodyOf).some((b) => b !== own && on(b))));
    };
    return { train, wheels, leads };
  });
  return ({ part, motors }) => most(ways.filter(({ train }) => motors.includes(train.driver)).flatMap(({ train, wheels, leads }) => wheels.filter((w) => leads(part, w.part)).map(({ part: { id, part: wheel }, radius, link }): Skid => {
    const own = knownIfAny(link === null ? `tyre-grip-${wheel}` : `tread-grip-${link}`);
    const grip = own?.high ?? kit().parts.strength.grip;
    const turning = together(train, trains).reduce((sum, t) => sum + stallOf(view, t) * Math.abs(shaftWith(t, id)?.ratio ?? 0), 0); // N·cm on all the wheels of its shafts
    return { wheel: id, link, grip, tested: own !== null, grams, share: ((grams / 1000) * GRAVITY * grip * radius * LDU_MM) / 10 / turning };
  })), (s) => s.share);
}

// A frame that reaches the ground before a wheel is all the way up on its spring. The frame is the heaviest body with all that keeps its place against it while the springs move, but for what hangs on a string.
export function frameFindings(view: ModelView, { analysis: { mech }, drivers }: Motion): Finding[] {
  const states = drivers.flatMap((d) => (d.by === "spring" && d.runs.length > 0 ? d.runs[0].states : []));
  const table = tableParts(view);
  const wheels = table.filter(isWheel);
  if (states.length === 0 || wheels.length === 0) return [];
  const base = most(mech.ids.map((_, b) => b), (b) => gramsOf(mech.partsOf(b)))!;
  const seen = (p: PartView, { moves }: State): RigidMove => against(moves[base], moves[mech.bodyOf(p.id)]); // from the frame
  const keeps = (p: PartView): boolean => {
    const middle = middleOf(p);
    return states.every((s) => length(subVec(movePoint(seen(p, s), middle), middle)) <= KEEPS);
  };
  const hung = strandHung(view);
  const frame = mech.ids.flatMap((_, b) => mech.partsOf(b)).filter((p) => !hung.has(p.id) && keeps(p));
  const lowest = most(lowestParts(frame), (x) => x.low);
  if (!lowest || frame.some((p) => table.includes(p))) return [];
  // How far a wheel's lowest point comes up, which its lean on a swinging arm lessens, where its axle stands highest.
  const rise = (p: PartView): number => {
    const poses = states.map((s) => moved(p, seen(p, s)));
    return lowOf(p) - lowOf(p, poses.reduce((x, y) => (y.position[1] < x.position[1] ? y : x)));
  };
  const { wheel, rises } = most(wheels.map((p) => ({ wheel: p, rises: rise(p) })), (x) => x.rises)!;
  const stands = tableY(view) - lowest.low;
  if (stands >= rises - GROUND_TOLERANCE) return [];
  const mm = (ldu: number): string => (ldu * LDU_MM).toFixed(1);
  return [{
    severity: "warning", code: "low-frame",
    message: `the frame stands ${mm(stands)} mm over the ground and ${nameOf(wheel)} rises ${mm(rises)} mm on its spring, so the frame touches first; its lowest part is ${nameOf(lowest.part)}`,
    parts: [lowest.part, wheel].map(refOf), fix: "Take larger wheels or build the frame higher.",
  }];
}
