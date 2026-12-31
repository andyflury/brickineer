// An arm that a motor swings, with a small gear on it that runs round the gear of a crank in line with the motor, so that both the crank and the arm turn the small gear.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { Sketch } from "../../../engine/src/sketch/sketch.ts";
import { built } from "../models.ts";

export function carriedGear(): Model {
  const s = new Sketch("carried-gear", { stepLimit: null });
  for (const x of [-7, 5]) s.brick("3795", [x, -0.5], -4, { turn: 90 });
  s.beam("3703", [-7, -0.5, 0], "+x");
  s.brick("58120c01", [-4, -5.5], 0, { label: "motor", function: "Swing" });
  s.beam("3703", [-7, -0.5, 5], "+x");
  for (const level of [0, 1]) s.brick("3460", [-4, 4.5], level);
  s.beam("3703", [-7, 1.5, 5], "+x");
  s.step("Build both walls and put the motor on one");
  s.on("4519", [-3, 1.5, 1], "z");
  s.beam("6632", [-3, 1.5, 2.25], "+x", { axis: "z", label: "arm" });
  s.on("32062", [-2, 1.5, 2.9], "z");
  s.on("3647", [-2, 1.5, 3], "z", { label: "carried" });
  s.on("3706", [-3, 1.5, 5.7], "z", { label: "shaft" });
  s.on("3647", [-3, 1.5, 3], "z");
  s.on("4019", [-3, 1.5, 7], "z", { label: "crank", function: "Spin" });
  return built(s, "Put the arm on the motor and the crank through the other wall");
}
