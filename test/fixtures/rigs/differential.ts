// A differential axle in a 5 x 7 frame: a motor drives the ring through a 20 tooth pinion, each output shaft carries a wheel. `adder`: a second motor, held by a beam on the frame, turns the left shaft instead of its wheel. `tied`: instead of the wheels a 24 tooth gear on either shaft meshes one on a common shaft above the frame, which turns, or which a liftarm on its cross holds; or, for "second", the right shaft carries the pinion of a second differential between two bare shafts instead of its wheel.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { Sketch } from "../../../engine/src/sketch/sketch.ts";
import { built } from "../models.ts";

export function differential(adder = false, tied?: "turning" | "held" | "second"): Model {
  const s = new Sketch("differential", { stepLimit: null });
  s.part("64179", { hole3: [-2, 0, 0], hole16: [2, 0, 0] }, { up: "+y", label: "frame" });
  for (const [side, name] of [[-1, "left"], [1, "right"]] as const) {
    const wheeled = !(adder && side < 0);
    if (wheeled) s.on("32073", [3 * side, 0, 0], "x", { label: name });
    else s.on("3705", [2.5 * side, 0, 0], "x", { label: name });
    s.on("6589", [0.75 * side, 0, 0], side < 0 ? "-x" : "+x", { label: `${name} bevel` });
    if (!wheeled || (tied === "second" && side > 0)) continue;
    s.on("4265c", [2.75 * side, 0, 0], "x");
    if (tied === "turning" || tied === "held") for (const y of [0, 3]) s.on("x187", [3.5 * side, y, 0], "x");
    else s.on("56145c01", [4.35 * side, 0, 0], side < 0 ? "-x" : "+x", { label: `${name} wheel` });
  }
  if (adder) {
    for (const z of [-2, 2]) s.on("2780", [-2.5, 0, z], "x");
    s.beam("32316", [-3, 0, -2], "+z", { axis: "x" });
    for (const z of [-1, 1]) s.on("2780", [-3.5, 0, z], "x");
    s.on("99499c01", [-4, 0, 0], "x", { up: "+y", front: "+x", label: "side motor" });
  }
  if (tied === "second") {
    s.beam("32316", [3, 0, -2], "+z", { axis: "x" });
    for (const [x, z] of [[2.5, -2], [2.5, 2], [3.5, -1], [3.5, 1]]) s.on("2780", [x, 0, z], "x");
    s.at([7, 0, 0], { turn: 90 }, () => {
      s.part("64179", { hole3: [-2, 0, 0], hole16: [2, 0, 0] }, { up: "+y" });
      for (const [side, name] of [[-1, "left"], [1, "right"]] as const) {
        s.on("32073", [3 * side, 0, 0], "x", { label: `second ${name}` });
        s.on("6589", [0.75 * side, 0, 0], side < 0 ? "-x" : "+x");
        s.on("4265c", [2.75 * side, 0, 0], "x");
      }
      s.part("62821b", { hole0: [-1.25, 0, 0], hole1: [1.25, 0, 0] }, { up: "+y", label: "second case" });
      s.on("6589", [0, 0.75, 0], "+y");
      s.on("32269", [0, 0, -2], "z");
    });
  } else if (tied) {
    s.part("64179", { hole3: [-2, 3, 0], hole16: [2, 3, 0] }, { up: "+y" });
    for (const x of [-1, 1]) {
      s.beam("32316", [x, 0, 4], "+y", { axis: "z" });
      for (const y of [0, 3]) s.on("2780", [x, y, 3.5], "z");
    }
    s.on("3708", [0, 3, 0], "x", { label: "tie" });
    if (tied === "held") {
      s.on("2780", [-2.5, 3, 2], "x");
      s.part("32140", { axlehole0: [-3, 3, 0], hole1: [-3, 3, 2] }, { axis: "x" });
    }
  }
  s.part("62821b", { hole0: [-1.25, 0, 0], hole1: [1.25, 0, 0] }, { up: "+y", label: "case" });
  s.on("6589", [0, 0.75, 0], "+y", { label: "planet" });
  s.on("4519", [0, 0, -3], "z");
  s.on("32269", [0, 0, -2], "z", { label: "pinion" });
  for (const x of [-1, 1]) s.on("2780", [x, 0, -3.5], "z");
  s.on("99499c01", [0, 0, -4], "z", { up: "+y", front: "+z", label: "motor" });
  return built(s);
}
