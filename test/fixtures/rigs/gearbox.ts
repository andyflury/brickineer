// A two-speed gearbox: a driving ring on a ridged joiner locks one of two 16 tooth clutch gears to the output shaft. One is driven 1:1 from the motor's shaft, the other through 24:40 and a second shaft. A changeover catch moves the ring.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { Sketch } from "../../../engine/src/sketch/sketch.ts";
import { built } from "../models.ts";

const RING = { high: 0.5, neutral: 0, low: -0.5 }; // studs of the ring along the shaft from the joiner's middle
const LEVER = 1.15; // studs from the catch's pivot to its tip

// `more` draws further parts.
export function gearbox(speed: keyof typeof RING = "neutral", more: (s: Sketch) => void = () => {}): Model {
  const s = new Sketch("gearbox", { stepLimit: null });
  s.part("64179", { hole3: [-2, 0, 0], hole16: [2, 0, 0] }, { up: "+y", label: "frame" });
  // At each end of the frame a wall for the three shafts, which run 2 above it, tied to it by an angle beam on opposite sides.
  for (const [z, out] of [[4, "+z"], [-4, "-z"]] as const) {
    const [x, away] = z > 0 ? [-1, 1] : [1, -1];
    s.on("6558", [x, 0, z], out);
    s.on("2780", [-x, 0, z - 0.5 * away], "z");
    s.beam("32523", [-1, 0, z], "+x", { axis: "z" });
    s.part("32526", { hole2: [x, 0, z + away], hole6: [3 * x, 2, z + away] }, { axis: "z" });
    s.on("2780", [x, 2, z + 0.5 * away], "z");
    s.beam("32316", [-2, 2, z], "+x", { axis: "z", label: "wall" });
  }
  s.on("6538b", [0, 2, 0], "z");
  for (const side of [1, -1]) {
    s.on("32073", [0, 2, 2.5 * side], "z", { label: side > 0 ? "output" : "output end" });
    s.on("6542b", [0, 2, 1.5 * side], side > 0 ? "+z" : "-z", { label: side > 0 ? "high gear" : "low gear" });
    s.on("3713", [0, 2, 2.75 * side], "z");
  }
  s.part("6539", { cyl0: [0, 2, RING[speed]] }, { axis: "z", up: [1, -1, 0], label: "ring" });
  s.on("3708", [-2, 2, 0.5], "z", { label: "first shaft" });
  s.on("3708", [2, 2, 0.5], "z", { label: "second shaft" });
  s.on("94925", [-2, 2, 1.5], "z");
  s.on("94925", [2, 2, -1.5], "z");
  s.on("x187", [-2, 2, 6], "z");
  s.on("3649", [2, 2, 6], "z");
  s.on("2780", [-1, 2, -4.5], "z");
  s.on("99499c01", [-2, 2, -5], "z", { up: "-y", front: "+z", label: "motor" });
  s.on("32073", [0, 0, 0], "x");
  s.part("6641", { axlehole0: [0, 0, 0] }, { axis: "x", front: [0, Math.sqrt(LEVER ** 2 - RING[speed] ** 2), RING[speed]], label: "catch" });
  more(s);
  return built(s);
}
