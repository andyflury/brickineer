// A wheel of two arms with a brick hanging at the end of each, driven by a motor through a pair of gears and a chain, 3 to 1.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { Sketch } from "../../../engine/src/sketch/sketch.ts";
import { built } from "../models.ts";

export function wheel(): Model {
  const s = new Sketch("wheel", { stepLimit: null, buy: true });
  for (const [level, x] of [[-6, -7], [-9, -7], [-6, 5], [-9, 5]]) s.brick("3003", [x, -1.5], level);
  s.beam("3703", [-7, -0.5, 0], "+x");
  s.brick("58120c01", [-4, -5.5], 0, { label: "motor", function: "Wheel" });
  s.on("32062", [-3, 1.5, 0.5], "z", { label: "input" });
  s.on("3647", [-3, 1.5, 1], "z");
  s.step("Set the beam on its feet and the motor on it");
  const [low, high] = [-3, 1].map((x) => {
    s.on("3705", [x, -0.5, 1.5], "z", { label: x < 0 ? "idler" : "shaft" });
    return s.on("x187", [x, -0.5, 2], "z", { label: "sprocket" });
  });
  s.on("x187", [-3, -0.5, 1], "z", { label: "gear" });
  s.chain(low, high, { links: 22 });
  s.step("Lay the chain round its gears");
  for (const [z, way] of [[2.75, 1], [3.25, -1]]) {
    s.beam("6632", [1, -0.5, z], way > 0 ? "+x" : "-x", { axis: "z", label: "arm" });
    s.on("32062", [1 + 2 * way, -0.5, 3.6], "z");
    s.part("3700", { hole0: [1 + 2 * way, -0.5, 4.1] }, { axis: "z", up: "+y", color: 4, label: "gondola" });
  }
  return built(s, "Put the arms on the shaft and hang a gondola on each");
}
