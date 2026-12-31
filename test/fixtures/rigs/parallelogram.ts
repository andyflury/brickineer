// Two equal cranks joined by a rod as long as their distance: a full turn passes two poses in which all bars lie on one line. `flat`: drawn in one of them.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { Sketch } from "../../../engine/src/sketch/sketch.ts";
import type { Point } from "../../../engine/src/sketch/sketch.ts";
import { built } from "../models.ts";

export function parallelogram(flat = false): Model {
  const s = new Sketch("parallelogram");
  const tip = (z: number, y: number): Point => (flat ? [0, y, z - 1] : [1, y, z]);
  s.beam("32525", [0, 0, 5], "-z", { axis: "y", label: "base" });
  for (const z of [4, 2]) s.on("2780", [0, -0.5, z], "y");
  s.on("99499c01", [0, -1, 3], "y", { up: "+z", front: "+y", label: "motor" });
  for (const z of [3, -3]) {
    s.on("4519", [0, 0, z], "y");
    s.part("60483", { axlehole0: [0, 1, z], hole0: tip(z, 1) }, { axis: "y", label: z > 0 ? "driven crank" : "crank" });
    s.on("3673", tip(z, 1.5), "y");
  }
  s.beam("32524", tip(3, 2), "-z", { axis: "y", label: "rod" });
  return built(s);
}
