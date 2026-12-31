// A servo on a carrier that hangs on the base by one hinge, and turns an arm through a crank and a rod: it can swing itself as well as the arm. `hinge`: the pin the carrier hangs on. `does`: the function the servo names.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { Sketch } from "../../../engine/src/sketch/sketch.ts";
import { built } from "../models.ts";

export function swingingMotor(does: string | null = "Arm", hinge: "3673" | "2780" = "3673"): Model {
  const s = new Sketch("swinging-motor", { stepLimit: null });
  s.beam("32278", [-4, -3, 1.5], "+x", { axis: "z", label: "base" });
  s.on(hinge, [0, -3, 1], "z", { label: "hinge" });
  s.beam("32524", [0, 3, 0.5], "-y", { axis: "z", label: "carrier" });
  s.on("99498c01", [0, 0, -1.5], "z", { up: "+y", front: "+z", ...(does === null ? {} : { function: does }), label: "servo" });
  for (const y of [1, -1]) s.on("2780", [0, y, 0], "z");
  s.on("3705", [0, 0, 1], "z");
  s.beam("6632", [0, 0, 2.25], "+x", { axis: "z", label: "crank" });
  s.on("4519", [2, 0, 3.5], "z");
  s.beam("40490", [2, 0, 4.5], [6, 3, 4.5], { axis: "z", label: "rod" });
  s.on("3673", [6, 3, 5], "z");
  s.beam("32524", [6, -3, 5.5], "+y", { axis: "z", label: "arm" });
  s.on("3706", [6, -3, 3.5], "z");
  return built(s);
}
