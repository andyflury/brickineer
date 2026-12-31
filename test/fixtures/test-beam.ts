// Test model: a gear pinned flat on a beam, an axle in its hub. The second pin closes a loop through beam and gear.
import type { Model } from "../../engine/src/dsl/model.ts";
import { Sketch } from "../../engine/src/sketch/sketch.ts";
import { built } from "./models.ts";

const RED = 4;
const BLUE = 1;
const BLACK = 0;
const YELLOW = 14;

export function buildTestBeam(): Model {
  const s = new Sketch("test-beam");
  s.beam("32524", [0, 0, 3], "-z", { axis: "y", color: RED });
  for (const z of [1, 0]) s.on("2780", [0, 0.5, z], "+y", { color: BLUE });
  s.step("Zwei Pins in den Balken stecken");
  s.part("3649", { hole3: [0, 1, 1], hole7: [0, 1, 0] }, { axis: "+y", color: YELLOW });
  s.step("Zahnrad auf die Pins setzen");
  s.on("4519", [-0.5, 2, 0.5], "+y", { color: BLACK });
  return built(s, "Achse in die Mitte des Zahnrads stecken");
}
