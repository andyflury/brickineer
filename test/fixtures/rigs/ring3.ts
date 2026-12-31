// A two-speed shaft inside a 5 x 7 frame: a three-stud driving ring on its joiner locks one of two clutch gears, by default with 16 and 20 teeth, two studs under the gears of the motor's shaft, 16 and 12 teeth. `slide`: LDU of the ring from the joiner's middle, 10 in the 16 tooth gear, -10 in the 20 tooth gear. `gears`: studs of either clutch gear from there. `pair`: the clutch gear at +z and the gear of the motor's shaft that drives it.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { Sketch } from "../../../engine/src/sketch/sketch.ts";
import { STUD } from "../../../kit/parts/measures.ts";
import { built } from "../models.ts";

export function ring3(slide: number, gears = 2, [clutch, mate]: [string, string] = ["18946", "4019"]): Model {
  const s = new Sketch("ring3", { stepLimit: null });
  for (const y of [0, 2]) s.part("64179", { hole3: [-2, y, 0], hole16: [2, y, 0] }, { up: "+y", label: y > 0 ? "upper frame" : "frame" });
  for (const x of [-1, 1]) {
    for (const z of [4, -4]) s.beam("32523", [x, 0, z], "+y", { axis: "z" });
    for (const z of [3.5, -3.5]) s.on("2780", [x, 0, z], "z");
    s.on("2780", [x, 2, 3.5], "z");
    s.on("6558", [x, 2, -4], "-z"); // through the beam into frame and motor
  }
  s.on("99499c01", [0, 2, -5], "z", { up: "+y", front: "+z", label: "motor" });
  s.on("60485", [0, 2, -1], "z", { label: "motor shaft" });
  s.on(mate, [0, 2, gears], "z");
  s.on("32270", [0, 2, -gears], "z");
  s.on("18948", [0, 0, 0], "z", { label: "joiner" });
  for (const z of [2.25, -2.25]) s.on("4519", [0, 0, z], "z", { label: z > 0 ? "output" : "output end" });
  s.on(clutch, [0, 0, gears], "z", { label: "clutch gear" });
  s.on("35185", [0, 0, -gears], "z", { label: "20 teeth" });
  s.part("18947", { cyl0: [0, 0, slide / STUD] }, { axis: "z", label: "ring" });
  return built(s);
}
