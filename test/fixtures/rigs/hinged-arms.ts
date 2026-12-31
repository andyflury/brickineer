// Two wheels 3739c01, each on an arm that swings about a line along x under an upright shock absorber, with a universal joint 9244c01 on that line, and apart from them a motor that turns nothing but an axle. With a shock absorber pressed in, a turn of the motor lets the arm creep by up to 0.2 LDU.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { rect, Sketch, union } from "../../../engine/src/sketch/sketch.ts";
import type { Cells } from "../../../engine/src/sketch/sketch.ts";
import { built } from "../models.ts";

const [X, Y] = [8, 5.1]; // of the wheels' axles
const PIN = 5; // z of the line an arm swings about
const both = (i: number, w: number): Cells => union(rect(i, 2, w, 2), rect(i, -4, w, 2)); // on both sides

export function hingedArms(): Model {
  const s = new Sketch("hinged-arms", { buy: true, stepLimit: null });
  s.layer(both(4, 8), 10, { kind: "plate", label: "frame" });
  for (const i of [4, 11]) s.brick("3895", [i, -6], 11, { turn: 90, label: "arm mount" });
  for (const k of [2, -3]) s.brick("3894", [5, k], 11, { label: "bearing" });
  s.layer(both(4, 8), 14, { kind: "plate", label: "frame" });
  s.layer(both(4, 8), 15, { label: "frame" });
  s.layer(union(both(4, 3), both(9, 3)), 18, { layers: 2, label: "tower" });
  for (const i of [5, 10]) s.brick("3703", [i, -8], 24, { turn: 90, label: "shock mount" });
  for (const m of [1, -1]) {
    const cell = (k: number, d: number): number => (m > 0 ? k : -k - d);
    s.on("3705", [X, Y, 2 * m], "z", { label: "half shaft" });
    s.on("9244c01", [X, Y, PIN * m], "z", { label: "universal joint" });
    for (const level of [10, 14]) s.brick("3032", [5, cell(5, 4)], level, { label: "arm" });
    for (const i of [5, 10]) s.brick("3701", [i, cell(4, 4)], 11, { turn: 90, label: "arm" });
    s.brick("3894", [5, cell(8, 1)], 11, { label: "arm" });
    s.on("44294", [X, Y, 9.5 * m], "z", { label: "wheel axle" });
    s.on("3713", [X, Y, 7.5 * m], "z");
    s.on("3739c01", [X, Y, 11.5 * m], "z", { label: "wheel" });
    for (const x of [5, 11]) s.on("3673", [x, Y, PIN * m], "x");
    for (const y of [Y, 10.3]) s.on("2780", [5, y, 7 * m], "x");
    s.part("731c05", { hole0: [4.5, 10.3, 7 * m], hole1: [4.5, Y, 7 * m] }, { axis: "x", label: "shock absorber" });
  }
  s.on("99499c01", [37, 7.1, 0], "x", { up: "+y", front: "-x", function: "Drive", label: "motor" });
  s.on("3737", [32.5, 7.1, 0], "x", { label: "motor shaft" });
  return built(s);
}
