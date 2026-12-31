// World transforms of a drive train's parts at a position of its driver. Runs in the browser.
import { Matrix4, Quaternion, Vector3 } from "three";
import type { MotionBody, MotionReel, MotionTrain } from "./types.ts";

export interface Moved {
  parts: number[]; // instance indices
  strands: number[]; // indices into ViewerData.strands
  matrix: Matrix4; // premultiplies each part's built matrix
}

export interface Reeled {
  strand: number; // index into ViewerData.strands
  length: number; // of its last segment
}

// The length of a wound strand's last segment at a position, held between its limits.
export function reelLength(r: MotionReel, position: number): number {
  const free = new Vector3(...r.to).distanceTo(new Vector3(...r.from));
  return Math.min(r.max ?? Infinity, Math.max(r.min, free + r.payout * position));
}

// The two of a train's path positions a position lies between, and the share of the way from the first to the second: folded by the period, else held at the ends.
function between({ at, period }: MotionTrain, position: number): { k: number; share: number } {
  const x = period === null ? position : ((position % period) + period) % period;
  const k = Math.min(at.length - 2, Math.max(0, at.findLastIndex((p) => p <= x)));
  return { k, share: Math.min(1, Math.max(0, (x - at[k]) / (at[k + 1] - at[k]))) };
}

// A path between two of its frames: the turn along the shortest way, its centre along a straight line.
export function pathMatrix({ centre, frames }: NonNullable<MotionBody["path"]>, k: number, share: number): Matrix4 {
  const [a, b] = [frames[k], frames[k + (share > 0 ? 1 : 0)]];
  const turn = new Quaternion(...(a.slice(0, 4) as [number, number, number, number])).slerp(new Quaternion(...(b.slice(0, 4) as [number, number, number, number])), share);
  const [x, y, z] = a.slice(4).map((v, i) => v + (b[4 + i] - v) * share);
  return new Matrix4().makeTranslation(x, y, z).multiply(new Matrix4().makeRotationFromQuaternion(turn)).multiply(new Matrix4().makeTranslation(-centre[0], -centre[1], -centre[2]));
}

// Every body stands at the pose of the one that carries it, or at its path, turned about its own built line. Parts hung on a wound strand move along its last segment as it reels, with what carries the drum. All of it, and `rest` (every part and strand the train does not move), is seen from the ground, which therefore stays still.
export function trainPose(t: MotionTrain, position: number): { moved: Moved[]; rest: Matrix4; reeled: Reeled[] } {
  const poses: Matrix4[] = [];
  for (const { on, turn, path } of t.bodies) {
    let pose = on === null ? new Matrix4() : poses[on].clone();
    if (path) {
      const { k, share } = between(t, position);
      pose = pathMatrix(path, k, share);
    }
    if (turn) {
      const [x, y, z] = turn.point;
      pose.multiply(new Matrix4().makeTranslation(x, y, z)).multiply(new Matrix4().makeRotationAxis(new Vector3(...turn.axis), (turn.per * position * Math.PI) / 180)).multiply(new Matrix4().makeTranslation(-x, -y, -z));
    }
    poses.push(pose);
  }
  const reeled = t.reels.map((r) => ({ strand: r.strand, length: reelLength(r, position) }));
  const hung = t.reels.map((r, k) => {
    const [from, to] = [new Vector3(...r.from), new Vector3(...r.to)];
    const shift = to.clone().sub(from).setLength(reeled[k].length - from.distanceTo(to));
    const { on } = t.bodies[r.body];
    const matrix = (on === null ? new Matrix4() : poses[on].clone()).multiply(new Matrix4().makeTranslation(shift.x, shift.y, shift.z));
    return { parts: r.parts, strands: [], matrix };
  });
  const rest = t.ground === null ? new Matrix4() : poses[t.ground].clone().invert();
  const moved: Moved[] = [...t.bodies.map(({ parts, strands }, k) => ({ parts, strands, matrix: poses[k] })), ...hung];
  for (const m of moved) m.matrix.premultiply(rest);
  return { moved, rest, reeled };
}

export interface MotionSets {
  inTrain: Set<number>; // instances the train moves
  ground: Set<number>; // instances of the ground
  still: number[]; // every other instance
}

// The instances of a train's motion view, by what moves them.
export function motionSets(t: MotionTrain, instanceCount: number): MotionSets {
  const inTrain = new Set([...t.bodies, ...t.reels].flatMap((g) => g.parts));
  const ground = new Set(t.ground === null ? [] : t.bodies[t.ground].parts);
  return { inTrain, ground, still: Array.from({ length: instanceCount }, (_, i) => i).filter((i) => !inTrain.has(i)) };
}

// Each instance's matrix for one frame, from its built matrix: the moved ones by their move, the still ones by `rest`; and the matrix of each strand the train moves.
export function instanceMatrices(t: MotionTrain, position: number, sets: MotionSets, built: Matrix4[]): { matrices: Matrix4[]; strands: Map<number, Matrix4>; rest: Matrix4; reeled: Reeled[] } {
  const { moved, rest, reeled } = trainPose(t, position);
  const matrices: Matrix4[] = new Array(built.length);
  const strands = new Map<number, Matrix4>();
  for (const m of moved) {
    for (const i of m.parts) matrices[i] = m.matrix.clone().multiply(built[i]);
    for (const s of m.strands) strands.set(s, m.matrix);
  }
  for (const i of sets.still) matrices[i] = rest.clone().multiply(built[i]);
  return { matrices, strands, rest, reeled };
}
