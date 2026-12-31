// Two cylinders on a crankshaft whose pins stand opposite each other. The pistons are drawn 1.6 LDU above the balls of their rods, or, with `driven`, in line with them, and an M motor turns the shaft.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { Sketch } from "../../../engine/src/sketch/sketch.ts";
import { built } from "../models.ts";

export function engine(driven = false): Model {
  const above = driven ? 2 : 2.08; // studs from a crank pin to the socket of its piston
  const s = new Sketch("engine", { stepLimit: null });
  s.part("2853", { axlehole0: [0, 0, -0.75], axle0: [0, -0.5, 0.25] }, { axis: "z" });
  s.part("2854", { axlehole0: [0, -0.5, 0.75], axlehole1: [0, 0.5, 1.25] }, { axis: "z" });
  s.part("2853", { axlehole0: [0, 0, 2.75], axle0: [0, 0.5, 1.75] }, { axis: "z" });
  for (const [pin, rod, z] of [[-0.5, -0.25, 0], [0.5, 2.25, 2]] as const) {
    s.part("2852", { hole0: [0, pin, rod], towball0: [0, pin + 2, z] }, { axis: "z" });
    s.part("2851", { towsocket0: [0, pin + above, z], cyl0: [0, pin + above + 0.2, z] }, { label: "piston" });
    s.part("2850b", { cyl0: [0, 2.325, z], hole0: [-1, 2, z] });
    for (const x of [-1, 1]) s.on("2780", [x, 2, z - 1], "z");
  }
  s.part("60484", { hole0: [-1, 2, -1.5], hole1: [0, 0, -1.5] }, { axis: "z" });
  if (driven) {
    s.on("3705", [0, 0, -2.5], "z");
    s.part("60484", { hole0: [-1, 0, -2.5], hole1: [0, 2, -2.5] }, { axis: "z" });
    for (const y of [1, 2]) s.on("2780", [0, y, -2], "z");
    for (const x of [-1, 1]) s.on("6558", [x, 0, -3], "z");
    s.part("58120c01", { axlehole0: [0, 0, -4], hole0: [-1, 0, -4] }, { axis: "z", label: "motor", function: "Engine" });
  } else s.on("4519", [0, 0, -2], "z");
  return built(s);
}
