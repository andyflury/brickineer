// A motor hangs in a frame on two feet and turns an arm of 3.5 studs that comes round between them. `level`: of the frame; at 5 the arm goes 0.8 studs below the ground, at 8 it stays above it. `by`: a hand on the arm in place of the motor; `load`: a brick that hangs on a string from the arm to below the ground.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { rect, Sketch, union } from "../../../engine/src/sketch/sketch.ts";
import { built } from "../models.ts";

export function lowArm({ level = 5, by = "motor", load = false }: { level?: 5 | 8; by?: "motor" | "hand"; load?: boolean } = {}): Model {
  const s = new Sketch("low-arm", { stepLimit: null });
  const y = 0.4 * level + 0.7; // of the axle
  s.layer(union(rect(-8, -2, 2, 5), rect(6, -2, 2, 5)), 0, { kind: "plate", layers: level, label: "foot" });
  s.brick("3703", [-8, 0], level, { label: "frame" });
  if (by === "motor") {
    for (const x of [-1, 1]) s.on("2780", [x, y, 1], "z");
    s.on("58121c01", [0, y, 1.5], "z", { up: "-y", front: "-z", function: "Turn", label: "motor" });
  }
  s.on("3706", [0, y, -1], "z");
  const arm = s.beam("32449", [0, y, -1.5], "+x", { axis: "z", label: "arm", ...(by === "hand" ? { function: "Turn" } : {}) });
  if (load) s.hang("3700", "hole0", s.string([[arm, "hole1"], [2, -1, -1.5]]), { label: "load" });
  return built(s);
}
