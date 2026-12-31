// A three-stud driving ring on its joiner in a 5 x 7 frame, and two studs over it a rotary catch on a shaft that a lever turns. `quarters`: quarter turns of the catch from where the lobe over the ring stands level with the joiner's middle; `slide`: LDU of the ring from there.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { Sketch } from "../../../engine/src/sketch/sketch.ts";
import { STUD } from "../../../kit/parts/measures.ts";
import { built } from "../models.ts";

export function shifter(quarters: number, slide: number): Model {
  const s = new Sketch("shifter", { stepLimit: null });
  for (const y of [0, 2]) s.part("64179", { hole3: [-2, y, 0], hole16: [2, y, 0] }, { up: "+y" });
  for (const x of [-1, 1]) for (const [z, way] of [[4, 1], [-4, -1]] as const) {
    s.beam("32523", [x, 0, z], "+y", { axis: "z" });
    for (const y of [0, 2]) s.on("2780", [x, y, z - 0.5 * way], "z");
  }
  s.on("18948", [0, 0, 0], "z");
  for (const z of [2.25, -2.25]) s.on("4519", [0, 0, z], "z");
  s.part("18947", { cyl0: [0, 0, slide / STUD] }, { axis: "z", label: "ring" });
  s.at([0, 2, 0], { rotate: ["z", 90 * quarters + 90] }, () => {
    s.part("35188", { axlehole0: [0, 0, 0] }, { axis: "z", up: "+y", label: "catch" });
    s.on("3737", [0, 0, 1], "z");
    s.beam("6632", [0, 0, 4.75], "+y", { axis: "z", label: "lever", function: "Shift" });
  });
  return built(s);
}
