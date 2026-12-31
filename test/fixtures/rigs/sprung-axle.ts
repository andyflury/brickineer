// Two wheels 56145c01, each on two L-shaped arms that swing about a line along x under a shock absorber on a tower, and a brick that hangs on a string nearer to the ground than the frame. `keel`: layers of plates under the floor; at 3 the frame stands on the ground as the wheels do.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { minus, rect, Sketch, union } from "../../../engine/src/sketch/sketch.ts";
import type { Cells } from "../../../engine/src/sketch/sketch.ts";
import { built } from "../models.ts";

const Y = 1.5; // of the arms' pivots and the axles
const PIN = 5; // z of the pivots
const sym = (i: number, k: number, w: number, d: number): Cells => union(rect(i, k, w, d), rect(i, -k - d, w, d)); // on both sides

export function sprungAxle(keel: 0 | 1 | 3): Model {
  const s = new Sketch("sprung-axle", { buy: true, stepLimit: null });
  if (keel > 0) s.layer(rect(-2, -2, 6, 4), -keel, { kind: "plate", layers: keel, label: "keel" });
  s.layer(minus(rect(-2, -7, 5, 14), sym(-1, 3, 3, 4)), 0, { kind: "plate", layers: 2, label: "floor" });
  s.layer(union(sym(-2, 2, 1, 5), sym(2, 2, 1, 5), sym(-2, 2, 7, 1), sym(3, 2, 2, 7)), 5, { kind: "plate", layers: 2, label: "deck" });
  s.layer(sym(3, 5, 2, 4), 7, { layers: 2, label: "tower" });
  s.layer(sym(3, 5, 2, 4), 13, { kind: "plate", layers: 2, label: "tower" });
  for (const m of [1, -1]) {
    const cell = (k: number): number => (m > 0 ? k : -k - 4);
    for (const i of [-2, 2]) s.brick("3701", [i, cell(3)], 2, { turn: 90, label: "arm mount" });
    for (const x of [-1, 2]) s.on("3673", [x, Y, PIN * m], "x");
    for (const x of [-0.5, 1.5]) s.part("32526", { hole0: [x, Y, PIN * m], hole6: [x, Y + 2, (PIN + 4) * m] }, { axis: "x", label: "arm" });
    s.part("48989", { hole0: [0.5, Y, (PIN + 4) * m], hole2: [0.5, Y + 2, (PIN + 4) * m] }, { axis: "z", label: "hub" });
    s.on("3706", [0.5, Y, (PIN + 5.25) * m], "z");
    s.on("56145c01", [0.5, Y, (PIN + 7.5) * m], m > 0 ? "+z" : "-z", { label: "wheel" });
    s.on("3673", [2, Y, (PIN + 3) * m], "x");
    s.part("731c05", { hole0: [2.5, 6.7, (PIN + 2) * m], hole1: [2.5, Y, (PIN + 3) * m] }, { axis: "x", label: "shock absorber" });
    s.on("3673", [3, 6.7, (PIN + 2) * m], "x");
    s.brick("3701", [3, cell(5)], 15, { turn: 90, label: "shock mount" });
  }
  const boom = s.brick("3702", [-8, 0], 2, { label: "boom" });
  s.hang("3700", "hole0", s.string([[boom, "hole0"], [-7, Y, 1.5], [-7, 0, 1.5]]), { label: "hook" });
  return built(s);
}
