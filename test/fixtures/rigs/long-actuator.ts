// The long actuator lies still on a frame beside the motor that turns it, and the end of its rod moves a link that raises an arm on the same frame. `extension`: studs the rod stands out as drawn.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { Sketch } from "../../../engine/src/sketch/sketch.ts";
import type { Point } from "../../../engine/src/sketch/sketch.ts";
import { built } from "../models.ts";

const PIVOT = [11.5, -1] as const; // of the arm, x and y
const RETRACTED = 13.5; // studs, the x of the rod's hole at extension 0
const [ARM, LINK] = [7, 8]; // studs between the pins of the arm and of the link

export function longActuator(extension = 0): Model {
  const s = new Sketch("long-actuator", { buy: true, stepLimit: null });
  const rod = RETRACTED + extension;
  // The arm and the link meet over the line from the pivot to the rod's hole.
  const [dx, dy] = [rod - PIVOT[0], -PIVOT[1]];
  const apart = Math.hypot(dx, dy);
  const along = (ARM ** 2 - LINK ** 2 + apart ** 2) / (2 * apart);
  const over = Math.sqrt(ARM ** 2 - along ** 2);
  const elbow = (z: number): Point => [PIVOT[0] + (along * dx - over * dy) / apart, PIVOT[1] + (along * dy + over * dx) / apart, z];

  s.beam("32278", [-2.5, -1, -2], "+x", { axis: "z", label: "frame" });
  s.part("99499c01", { axlehole0: [-2.5, 0, 0] }, { axis: "x", front: "+x", up: "+y", function: "Lift", label: "motor" });
  s.on("2780", [-2.5, -1, -1.5], "z");
  s.on("3705", [-1, 0, 0], "x", { label: "input" });
  s.part("40918c01", { axlehole0: [0.5, 0, 0], hole0: [rod, 0, 0] }, { axis: "+x", up: "+y", label: "actuator" });
  s.on("6558", [-0.5, -1, -1], "z");
  s.on("4519", [0.5, -1, -1], "z");
  s.on("3673", [...PIVOT, -2.5], "z", { label: "pivot" });
  s.beam("40490", [...PIVOT, -3], elbow(-3), { axis: "z", label: "arm" });
  s.on("3673", elbow(-2.5), "z");
  s.beam("40490", [rod, 0, -2], elbow(-2), { axis: "z", label: "link" });
  s.on("6558", [rod, 0, -1], "z");
  return built(s);
}
