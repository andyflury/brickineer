// Two wheels 86652c01 on a rear axle, each on a pair of L-shaped arms that swing about a line along x under a shock absorber, whose lower eye the level arms move exactly along the shock absorber's own line. A universal joint on that line carries each half shaft on to its wheel, in line with it while the arms are level. A lid stands over the wheels where they meet it before the shock absorbers are all the way in. `turned`: degrees the arms are drawn turned upwards.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { rect, Sketch, turned as turnedBy, union } from "../../../engine/src/sketch/sketch.ts";
import type { Cells, Point } from "../../../engine/src/sketch/sketch.ts";
import { built } from "../models.ts";

const Y = 1.5; // of the pivots and the axle
const PIN = 5; // z of the pivots
const sym = (i: number, k: number, w: number, d: number): Cells => union(rect(i, k, w, d), rect(i, -k - d, w, d)); // on both sides

export function swingArm(turned = 0): Model {
  const s = new Sketch("swing-arm", { buy: true, stepLimit: null });
  s.layer(rect(-2, -3, 5, 6), 0, { kind: "plate", layers: 2, label: "floor" });
  s.layer(union(sym(-2, 3, 1, 4), sym(2, 3, 1, 4)), 0, { kind: "plate", layers: 2, label: "floor" });
  s.layer(union(sym(-2, 2, 1, 5), sym(2, 2, 1, 5), sym(-2, 2, 7, 1), sym(3, 2, 2, 7)), 5, { kind: "plate", layers: 2, label: "deck" });
  s.layer(sym(3, 5, 2, 4), 7, { layers: 2, label: "tower" });
  s.layer(sym(3, 5, 2, 4), 13, { kind: "plate", layers: 2, label: "tower" });
  for (const m of [1, -1]) {
    const cell = (k: number, d: number): number => (m > 0 ? k : -k - d);
    const eye: Point = turnedBy([2, Y, (PIN + 3) * m], [2, Y, PIN * m], "x", -turned * m);
    for (const i of [-2, 2]) s.brick("3701", [i, cell(3, 4)], 2, { turn: 90, label: "arm mount" });
    s.brick("32000", [0, cell(2, 1)], 2, { label: "bearing" });
    s.on("3705", [0.5, Y, 2.5 * m], "z", { label: "half shaft" });
    for (const x of [-1, 2]) s.on("3673", [x, Y, PIN * m], "x");
    s.on("62520c01", [0.5, Y, PIN * m], m > 0 ? "-z" : "+z", { label: "universal joint", bend: m > 0 ? [0, turned] : [turned, 0] });
    s.at([0.5, Y, PIN * m], { rotate: ["x", -turned * m] }, () => {
      for (const x of [-1, 1]) s.part("32526", { hole0: [x, 0, 0], hole6: [x, 2, 4 * m] }, { axis: "x", label: "arm" });
      s.part("48989", { hole0: [0, 0, 4 * m], hole2: [0, 2, 4 * m] }, { axis: "z", label: "hub" });
      s.on("3706", [0, 0, 3.75 * m], "z");
      s.on("3713", [0, 0, 3 * m], "z");
      s.on("86652c01", [0, 0, 5.5 * m], m > 0 ? "+z" : "-z", { label: "wheel" });
    });
    s.on("3673", eye, "x");
    s.part("731c05", { hole0: [2.5, 6.7, (PIN + 3) * m], hole1: [2.5, eye[1], eye[2]] }, { axis: "x", label: "shock absorber" });
    s.on("3673", [3, 6.7, (PIN + 3) * m], "x");
    s.brick("3701", [3, cell(5, 4)], 15, { turn: 90, label: "shock mount" });
  }
  s.layer(union(sym(4, 5, 1, 4), sym(-1, 9, 6, 3)), 15, { kind: "plate", layers: 2, label: "lid" });
  return built(s);
}
