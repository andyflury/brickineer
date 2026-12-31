// A step's fly-in: its parts and assemblies come in along their flyFrom offsets and land in their built position.
import { Matrix4 } from "three";
import type { ViewerStep } from "../types.ts";
import type { PartScene } from "./scene.ts";

const FLY_MS = 900;
const FLY_PAUSE_MS = 150;

const ease = (t: number): number => 1 - (1 - t) ** 3;

// Places the step's flying parts at share `t` of their way in, eased: 0 at their start offset, 1 built. Parts without an offset stay built.
function flightPose(scene: PartScene, step: ViewerStep, t: number): void {
  const left = 1 - ease(Math.max(0, Math.min(1, t)));
  const shifted = new Matrix4();
  step.current.forEach((instance, k) => {
    const from = step.flyFrom[k];
    if (from === null) return;
    shifted.copy(scene.matrices[instance]);
    shifted.elements[12] += from[0] * left;
    shifted.elements[13] += from[1] * left;
    shifted.elements[14] += from[2] * left;
    scene.place(instance, shifted);
  });
  scene.invalidate();
}

// Flies the step in: its parts wait FLY_PAUSE_MS at their start, then land over FLY_MS. Returns a function that stops the flight where it is.
export function fly(scene: PartScene, step: ViewerStep): () => void {
  if (step.flyFrom.every((o) => o === null)) return () => undefined;
  flightPose(scene, step, 0);
  const start = performance.now() + FLY_PAUSE_MS;
  let frame = 0;
  const tick = (now: number): void => {
    const t = Math.max(0, Math.min(1, (now - start) / FLY_MS));
    flightPose(scene, step, t);
    frame = t < 1 ? requestAnimationFrame(tick) : 0;
  };
  frame = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(frame);
}
