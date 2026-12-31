// A crank whose pin turns in a block that slides up and down on a yoke, which slides along x: two hinges and two slides in one loop, with a hand on the pin and one on the crank; and beside them a bar on a shaft of its own.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { rect, Sketch } from "../../../engine/src/sketch/sketch.ts";
import { built } from "../models.ts";

const [LOW, HIGH] = [1.5, 5.5]; // y of the yoke's slide and of the crank's shaft, studs

export function yoke(): Model {
  const s = new Sketch("yoke", { stepLimit: null, buy: true });
  s.on("32062", [0, HIGH + 1, 2], "z", { label: "pin", function: "Pin" });
  s.layer(rect(-7, 0, 9, 4), 0, { kind: "plate", layers: 2, label: "floor" });
  for (const level of [2, 5, 8]) s.brick("3004", [-1, 0], level, { label: "tower" });
  s.brick("3023", [-1, 0], 11, { label: "tower" });
  s.brick("3700", [-1, 0], 12, { label: "bearing" });
  s.brick("6541", [-6, 2], 2, { turn: 90, label: "guide" });
  s.on("32062", [0, HIGH, 1], "z", { label: "shaft" });
  s.part("60483", { axlehole0: [0, HIGH, 1.5], hole0: [0, HIGH + 1, 1.5] }, { axis: "z", label: "crank", function: "Crank" });
  s.part("6536", { axlehole0: [0, HIGH + 1, 2.5], hole0: [-1, HIGH + 1, 2.5] }, { axis: "z", label: "block" });
  s.on("32073", [-1, LOW + 3, 2.5], "y", { label: "upright rod" });
  s.part("32014", { axlehole0: [-1, LOW + 1, 2.5], axlehole1: [-2, LOW, 2.5] }, { up: "+y", label: "corner" });
  s.on("3706", [-4.5, LOW, 2.5], "x", { label: "level rod" });
  s.brick("3700", [-5, 0], 2, { label: "bar's bearing" });
  s.on("4519", [-4, LOW, 0], "z", { label: "bar-shaft" });
  s.beam("6632", [-4, LOW, -1], "+y", { axis: "z", label: "bar", function: "Turn" });
  return built(s);
}
