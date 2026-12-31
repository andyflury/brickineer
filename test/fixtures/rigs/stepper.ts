// A crank whose pin turns a knob wheel in steps, with a bar on the wheel's shaft, and rigs in which the pin takes no knob along.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { Sketch } from "../../../engine/src/sketch/sketch.ts";
import { built } from "../models.ts";

export interface StepperOptions {
  arm?: 1 | 2; // studs from the crank's shaft to its pin; 2
  shafts?: number; // studs from there to the wheel's; 3
  wheel?: "32072" | "5405";
  turned?: number; // degrees of the wheel and its shaft; 0, at which a knob of 32072 looks at the crank
  pins?: 1 | 2; // the second on a crank beyond the wheel, opposite the first; the bar is then a short one behind the frame
  post?: number; // degrees round the wheel, from the bar on, at which a post stands in the way of the bar
  lever?: boolean; // a lever on a hinge at the handle
  slow?: boolean; // the crank's shaft turns once while a hand turns a shaft before it five times
}

// The pin looks away from the wheel as drawn. The bar looks away from the crank.
export function stepper({ arm = 2, shafts = 3, wheel = "32072", turned = 0, pins = 1, post, lever = false, slow = false }: StepperOptions = {}): Model {
  const s = new Sketch("stepper", { stepLimit: null, buy: true });
  s.beam("41239", [-6, 0, 0], "+x", { axis: "z", label: "frame" });
  const both = pins === 2;
  s.on(both ? "3706" : "3705", [0, 0, both ? 0.75 : 0], "z", { label: "shaft" });
  if (arm === 2) s.part("33299", { axlehole0: [0, 0, 1], end0: [-2, 0, 2.05] }, { axis: "z", label: "crank" });
  if (both) s.part("33299", { axlehole0: [0, 0, 3], end0: [2, 0, 1.95] }, { axis: "z", label: "second crank" });
  if (arm === 1) {
    s.part("60483", { axlehole0: [0, 0, 1], hole0: [-1, 0, 1] }, { axis: "z", label: "crank" });
    s.on("3673", [-1, 0, 1.5], "z", { label: "pin" });
  }
  if (slow) {
    s.on("3649", [0, 0, -1], "z");
    s.on("3705", [-3, 0, -1], "z");
    s.on("3647", [-3, 0, -1], "z");
    s.beam("6632", [-3, 0, -2.25], "+y", { axis: "z", label: "handle", function: "Turn" });
  } else s.beam("6632", [0, 0, both ? -1.75 : -0.75], "+y", { axis: "z", label: "handle", function: "Turn" });
  if (lever) {
    s.on("3673", [0, 1, -1], "z");
    s.beam("32316", [0, 1, -1.5], "+y", { axis: "z", label: "lever" });
  }
  s.at([shafts, 0, 0], { rotate: ["z", turned] }, () => {
    s.on(both ? "32073" : "3705", [0, 0, both ? 0 : 1.5], "z", { label: "axle" });
    s.on(wheel, [0, 0, 2], "z", { label: "wheel" });
    if (both) s.part("60483", { axlehole0: [0, 0, -1], hole0: [1, 0, -1] }, { axis: "z", label: "bar" });
    else s.beam("32449", [0, 0, 2.75], "+x", { axis: "z", label: "bar" });
  });
  if (post !== undefined) s.on("3705", [shafts + 2.6 * Math.cos((post * Math.PI) / 180), 2.6 * Math.sin((post * Math.PI) / 180), 4.6], "z", { label: "post" });
  return built(s);
}
