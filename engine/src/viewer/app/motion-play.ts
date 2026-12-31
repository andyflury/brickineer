// A drive train played on the scene: the parts it moves in their colour, the rest dimmed, posed at a playback time, `timeScale` seconds of playback per second.
import { instanceMatrices, motionSets } from "../motion-pose.ts";
import { driverPosition, driverSpeed, SECONDS_PER_TURN } from "../motion-rates.ts";
import type { MotionTrain, ViewerData } from "../types.ts";
import type { PartScene, ShownPart } from "./scene.ts";

export interface MotionPlay {
  entries: ShownPart[]; // what to show: every part, or with `isolated` only the moving ones
  strands: number[];
  moving: Set<number>; // instances the train moves
  pose(seconds: number): { position: number; rest: number[]; reeled: number[] }; // places every shown part and strand after `seconds` of playback; position: the driver's
}

export function motionPlay(scene: PartScene, data: ViewerData, train: MotionTrain, isolated: boolean, timeScale = 1): MotionPlay {
  const all = data.instances.map((_, i) => i);
  const sets = motionSets(train, all.length);
  const moving = train.ground === null ? sets.inTrain : new Set(all.filter((i) => !sets.ground.has(i)));
  const entries = all.filter((i) => !isolated || moving.has(i)).map((instance): ShownPart => ({ instance, state: moving.has(instance) ? "normal" : "dim" }));
  const strands = isolated ? [] : data.strands.map((_, i) => i);
  const speed = driverSpeed(train, SECONDS_PER_TURN);
  const pose = (seconds: number): { position: number; rest: number[]; reeled: number[] } => {
    const position = driverPosition(train, speed, seconds * timeScale);
    const { matrices, strands: moved, rest, reeled } = instanceMatrices(train, position, sets, scene.matrices);
    matrices.forEach((m, i) => scene.place(i, m));
    for (const s of strands) scene.placeStrand(s, moved.get(s) ?? rest);
    for (const r of reeled) scene.reelStrand(r.strand, r.length);
    scene.invalidate();
    return { position, rest: rest.toArray(), reeled: reeled.map((r) => r.length) };
  };
  return { entries, strands, moving, pose };
}
