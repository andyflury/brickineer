// A house of bricks on two layers of plates, closed by two more, for the check of a cable's way.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { battery } from "../../../kit/mechanisms/battery.ts";
import { motor } from "../../../kit/mechanisms/motor.ts";
import { minus, rect, rim, Sketch } from "../../../engine/src/sketch/sketch.ts";
import type { Cells } from "../../../engine/src/sketch/cells.ts";
import { built } from "../models.ts";

export interface House {
  back?: number; // studs free behind the motor's place, whose back is at z -6
  courses?: number; // of its walls, each one brick high
  gap?: Cells; // cells left out of the wall's second course, y 2 to 3.2
  above?: Cells; // of its third course, y 3.2 to 4.4
  holes?: boolean; // the back wall's second course is a brick with pin holes
  lid?: number; // plates it is closed with, one on the other
}

const COURSE = 3; // levels

// Walls one stud thick round x -3 to 3 and z -6 - back to 2. The brick labelled "door" stands in the second course of the back wall at x -1 to 1 unless the gap takes its cells.
export function house(s: Sketch, { back = 2, courses = 3, gap = [], above = [], holes = false, lid = 2 }: House = {}): void {
  const [i, k, w, d] = [-4, -7 - back, 8, 10 + back];
  s.layer(rect(i, k, w, d), 0, { kind: "plate", layers: 2, label: "ground" });
  if (holes) s.brick("3701", [-2, k], 2 + COURSE, { label: "holes" });
  else if (!gap.some(([a, b]) => a === -1 && b === k)) s.brick("3004", [-1, k], 2 + COURSE, { label: "door" });
  for (let n = 0; n < courses; n += 1) s.layer(minus(rim(i, k, w, d), ...(n === 1 ? [gap] : n === 2 ? [above] : [])), 2 + n * COURSE, { label: "wall" });
  s.layer(rect(i, k, w, d), 2 + courses * COURSE, { kind: "plate", layers: lid, label: "lid" });
}

// The house with an M-motor in it, whose cable leaves at (0, 3.475, -5.8), a battery box beside it and, when asked for, an IR receiver on its lid or outside with its sockets against the back wall.
export function housedMotor({ receiver, ...options }: House & { receiver?: "on the lid" | "behind the wall" } = {}): Model {
  const s = new Sketch("housed-motor", { stepLimit: null, buy: true });
  motor(s, { kind: "M", at: [0, 2.3, 0], dir: "+z" });
  battery(s, { at: [12.5, -3] });
  house(s, options);
  if (receiver === "on the lid") s.brick("58123c01", [-2, -5], 2 + 3 * COURSE + (options.lid ?? 2), { label: "receiver" });
  if (receiver === "behind the wall") {
    s.layer(rect(-4, -14, 8, 5), 0, { kind: "plate", layers: 2, label: "yard" });
    s.brick("58123c01", [-2, -13], 2, { turn: 180, label: "receiver" });
  }
  return built(s);
}

// A battery box in a closed box of bricks whose lid of so many plates lies on it, and an M-motor outside.
export function boxedBattery(lid: number): Model {
  const s = new Sketch("boxed-battery", { stepLimit: null, buy: true });
  motor(s, { kind: "M", at: [-14, 2.3, 0], dir: "+z" });
  const { top } = battery(s, { at: [0.5, 0] });
  const [i, k, w, d] = [-9, -3, 19, 6];
  s.layer(rect(i, k, w, d), 0, { kind: "plate", layers: 2, label: "ground" });
  for (let level = 2; level < top; level += COURSE) s.layer(rim(i, k, w, d), level, { label: "wall" });
  s.layer(rect(i, k, w, d), top, { kind: "plate", layers: lid, label: "lid" });
  return built(s);
}

// The house with an IR receiver in it, behind an M-motor or, without one there, beside one that stands outside.
export function housedReceiver(motorInside: boolean): Model {
  const s = new Sketch("housed-receiver", { stepLimit: null, buy: true });
  motor(s, { kind: "M", at: [motorInside ? 0 : 12, 2.3, 0], dir: "+z", label: "motor" });
  if (!motorInside) s.layer(rect(-2, -5, 4, 4), 2, { label: "base" });
  s.brick("58123c01", motorInside ? [-2, -11] : [-2, -5], motorInside ? 2 : 5, { label: "receiver" });
  house(s, { courses: 6, back: motorInside ? 6 : 1 });
  return built(s);
}
