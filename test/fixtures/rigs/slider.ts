// The gear train with a crank on its output, whose link pushes a rod through the hole of a brick. `upright`: drawn with the crank upright, else in line with the link, at its dead centre. `more` draws further parts.
import type { Model } from "../../../engine/src/dsl/model.ts";
import type { Point, Sketch } from "../../../engine/src/sketch/sketch.ts";
import { threeGearTrain } from "../models.ts";

export const CRANK = 2; // studs from the output's axle to the link's
export const LINK = 4; // studs between the holes at the link's two ends

export function slider(upright = false, more: (s: Sketch) => void = () => {}): Model {
  const [px, py]: [number, number] = [1, -0.5]; // the output's axle
  const [cx, cy]: [number, number] = upright ? [px, py + CRANK] : [px + CRANK, py];
  const end = px + (upright ? Math.sqrt(LINK ** 2 - CRANK ** 2) : CRANK + LINK);
  const at = (z: number): Point => [end, py, z];
  return threeGearTrain((s) => {
    s.beam("6632", [px, py, 2.25], upright ? "+y" : "+x", { axis: "z", label: "crank" });
    s.on("4519", [cx, cy, 3.5], "z");
    s.beam("32316", [cx, cy, 4.5], at(4.5), { axis: "z", label: "link" });
    s.on("3673", at(5), "z");
    s.part("32034", { hole0: at(5.5) }, { axis: "z", front: "+x" });
    s.on("3707", [end + 4.5, py, 5.5], "x", { label: "rod" });
    s.at([0, 0, -0.5], {}, () => {
      s.brick("3700", [9, 5], -3, { turn: 90, label: "guide" });
      s.brick("3035", [7, 0], 0, { turn: 90 });
    });
    more(s);
  });
}
