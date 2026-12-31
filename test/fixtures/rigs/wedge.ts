// A slide along x whose slanted axle runs through a hole of a second slide below it, which goes along z, so that pushing the first moves the second as far; and beside them a crank on a shaft of its own.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { rect, Sketch } from "../../../engine/src/sketch/sketch.ts";
import type { Point } from "../../../engine/src/sketch/sketch.ts";
import { built } from "../models.ts";

const [LOW, HIGH] = [1.5, 3.5]; // y of the second slide and of the first, studs
const D = Math.SQRT1_2;

export function wedge(): Model {
  const s = new Sketch("wedge", { stepLimit: null, buy: true });
  s.layer(rect(-5, -1, 6, 12), 0, { kind: "plate", layers: 2, label: "floor" });
  s.brick("3004", [-5, -1], 2, { turn: 90 });
  for (const level of [5, 6]) s.brick("3023", [-5, -1], level, { turn: 90 });
  s.brick("3700", [-5, -1], 7, { turn: 90, label: "guide along x" });
  s.brick("3700", [-1, 9], 2, { label: "guide along z" });
  s.brick("3700", [-5, 4], 2, { turn: 90, label: "bearing" });
  // A place so far along the slanted axle from the corner of the first slide, and so far square to it.
  const corner = -1.5 * D;
  const at = (y: number, along: number, across = 0): Point => [corner + D * (along - across), y, D * (along + across)];
  s.on("3706", [corner - 3.5, HIGH, 0], "x", { label: "rod along x" });
  s.part("32192", { axlehole1: [corner - 1, HIGH, 0], axlehole0: at(HIGH, 1) }, { up: "+z", label: "first corner", function: "Push" });
  s.on("32073", at(HIGH, 3), [D, 0, D], { label: "slanted rod" });
  s.part("42003", { hole1: at(HIGH, 3.5), axlehole0: at(LOW, 3.5) }, { axis: [D, 0, D], label: "runner" });
  s.on("32062", at(LOW, 3.5, 0.5), [-D, 0, D]);
  const [x, , z] = at(LOW, 3.5, 2);
  s.part("32192", { axlehole0: at(LOW, 3.5, 1), axlehole1: [x, LOW, z + 1] }, { up: "+x", label: "second corner" });
  s.on("3706", [x, LOW, z + 3.5], "z", { label: "rod along z" });
  s.on("4519", [-5.5, LOW, 5], "x", { label: "crank-shaft" });
  s.beam("6632", [-6, LOW, 5], "+y", { axis: "x", label: "crank", function: "Turn" });
  return built(s);
}
