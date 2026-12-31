// One corner of a double wishbone suspension: two equal arms carry a wheel bearing on ball joints, a shock absorber stands on the upper one, and a motor drives the wheel through a half shaft with a constant-velocity joint at each end.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { Sketch } from "../../../engine/src/sketch/sketch.ts";
import { built } from "../models.ts";

// How the wheel is steered: held by a link to the column, by a servo that moves the link through a rack, or not at all.
export type Steering = "held" | "driven" | "free";

export function corner(steering: Steering = "held"): Model {
  const s = new Sketch("corner", { stepLimit: null });
  // Two beams for the arms' pivots, 4 apart, held by a column beside the half shaft; a tower carries the top of the shock absorber.
  s.at([0, 0, -0.5], {}, () => {
    s.brick("3702", [-4, 0], -3);
    s.brick("3034", [-4, -1], 0);
    s.brick("3460", [-4, -1], 1);
    s.brick("3894", [-4, -1], 2, { label: "column" });
    s.brick("32000", [3, -1], 2, { turn: 90 });
    s.brick("3460", [-4, -1], 5);
    s.brick("3034", [-4, -1], 6);
    s.brick("3702", [-4, 0], 7);
    for (const level of [10, 13, 16]) s.brick("3701", [0, 0], level);
    s.brick("2730", [-6, 0], 19);
  });
  for (const [y, name] of [[3.5, "upper arm"], [-0.5, "lower arm"]] as const) {
    s.on("32062", [-3, y, 0], "z");
    s.part("57515", { hole2: [-7, y, 0], towsocket0: [-8, y, 0] }, { up: "+y", label: name });
  }
  s.part("6628", { towball0: [-8, 3.5, 0], end0: [-8, 2.45, 0] });
  s.part("23801", { hole0: [-8, 2.55, 0], hole1: [-8, 0.45, 0] }, { front: "-x", label: "bearing" });
  s.part("6628", { towball0: [-8, -0.5, 0], end0: [-8, 0.55, 0] });

  // The link is as long as the arms and nearly parallel to them.
  const link = (up: "-y" | "-z"): void => void s.part("2739b", { towsocket0: [-3, 1.5, -2], towsocket1: [-8, 1.6, -2] }, { up, label: "tie link" });
  if (steering !== "free") s.part("2736", { axle0: [-8, 0.575, -2], towball0: [-8, 1.6, -2] });
  if (steering === "held") {
    s.part("6628", { end0: [-3, 1.5, -0.95], towball0: [-3, 1.5, -2] });
    link("-y");
  }
  if (steering === "driven") {
    // A short beam on the column is the rack's floor, an upright behind it the outer face; the pinion holds it from above.
    s.on("6558", [0, 1.5, -2], "-z");
    const shelf = s.beam("43857", [0, 1.5, -2], "+x", { axis: "z", label: "shelf" });
    s.on("2780", [1, 1.5, -1.5], "z");
    s.beam("32523", [0, 1.5, -3], "+y", { axis: "z" });
    s.on("32073", [0, 3.5, -1], "z");
    s.on("32270", [0, 3.5, -2], "z", { label: "pinion" });
    const rack = s.part("87761", { hole0: [-3, 2.5, -2], hole1: [3, 2.5, -2] }, { up: "+y", guide: { by: shelf, along: "+x" }, label: "rack" });
    for (const x of [-1, 1]) s.on("2780", [x, 3.5, 0.5], "z");
    s.part("99498c01", { axlehole0: [0, 3.5, 1] }, { axis: "z", up: "+x", front: "-z", label: "servo" });
    s.part("6628", { end0: rack.hole("hole0", 0.05), towball0: [-3, 1.5, -2] });
    link("-z");
  }

  s.part("92909", { cvcup0: [-8, 1.5, 0], axlehole0: [-8.85, 1.5, 0] }, { up: "+y", label: "hub" });
  s.on("3705", [-10.75, 1.5, 0], "x");
  s.on("56145c01", [-11.75, 1.5, 0], "-x", { label: "wheel" });
  s.on("3705", [3, 1.5, 0], "x");
  s.on("6538c", [1, 1.5, 0], "x");
  s.part("92906", { cvcup0: [-1.5, 1.5, 0], axle0: [0.25, 1.5, 0] });
  s.part("32494", { cvball0: [-1.5, 1.5, 0], axlehole0: [-3.25, 1.5, 0] });
  s.part("32494", { cvball0: [-8, 1.5, 0], axlehole0: [-6.25, 1.5, 0] });
  s.on("3705", [-4.75, 1.5, 0], "x", { label: "half shaft" });
  s.on("2780", [4, 1.5, -1], "x");
  s.on("99499c01", [4.5, 1.5, 0], "x", { up: "-y", front: "-x", label: "motor" });

  // Beside the upper arm, 6 LDU into its travel.
  s.on("3673", [-7, 3.5, -0.5], "z");
  s.on("3673", [-5, 8.3, -0.5], "z");
  s.part("731c05", { hole0: [-5, 8.3, -1], hole1: [-7, 3.5, -1] }, { axis: "z", label: "shock absorber" });
  return built(s);
}
