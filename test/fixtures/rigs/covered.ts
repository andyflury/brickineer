// A motor on a wall of Technic bricks that turns a long arm by gears of 8 and 24 teeth, in a scheme and with a body: a hood of two panels on the wall's back, a roof laid as a layer, and a panel on the arm. The wall stands on layers, a strut lies across it and a deck plate on it.
import type { Model } from "../../../engine/src/dsl/model.ts";
import type { Scheme } from "../../../engine/src/sketch/colour.ts";
import { rect, Sketch, union } from "../../../engine/src/sketch/sketch.ts";
import type { Point, SketchOptions } from "../../../engine/src/sketch/sketch.ts";
import { built } from "../models.ts";

export const SCHEME: Scheme = { body: 14, frame: 72, accent: 4 };
const PIVOT: Point = [2, -0.5, 0];

export interface Covered extends Pick<SketchOptions, "buy" | "scheme"> {
  frame?: "deck gone" | "deck moved" | "deck painted" | "deck a cover" | "gears exchanged" | "no stop" | "no function" | "loose brick"; // what is otherwise in it
  covers?: "none" | "roof moved" | "roof painted" | "arm panel by numbers" | "axle in the way"; // by numbers: in the model's frame, whatever the arm does; in the way: of the arm as it turns
  lock?: boolean; // a cover that holds the arm: an axle through it and the wall
  arm?: number; // degrees the arm is drawn turned
}

export function covered({ frame, covers, lock = false, arm = 0, buy = true, scheme = SCHEME }: Covered = {}): Model {
  const s = new Sketch("covered", { buy, scheme, stepLimit: null });
  s.layer(union(rect(-8, -4, 4, 10), rect(4, -4, 4, 10)), -27, { kind: "plate", layers: 2, label: "foot" });
  s.layer(union(rect(-8, 0, 4, 2), rect(4, 0, 4, 2)), -25, { layers: 7, label: "leg" });
  s.layer(rect(-8, 0, 16, 2), -4, { kind: "plate", label: "sill" });
  const [small, large] = frame === "gears exchanged" ? ["x187", "3647"] : ["3647", "x187"];
  const deck = (): void => {
    s.brick("3020", [frame === "deck moved" ? 3 : 4, -1], 5, { label: "deck", ...(frame === "deck painted" ? { color: 4 } : {}) });
  };
  const wall = s.at([0, 0, 0.5], {}, () => {
    s.beam("3703", [-7, -0.5, 0], "+x", { label: "wall" });
    for (const level of [0, 1]) s.brick("3460", [-4, -0.5], level);
    const upper = s.beam("3703", [-7, 1.5, 0], "+x", { label: "wall" });
    for (const x of [1, 3]) s.on("2780", [x, 1.5, 0.5], "z");
    s.on("58120c01", [2, 1.5, 1], "z", { up: "+y", front: "-z", label: "motor", ...(frame === "no function" ? {} : { function: "Swing" }) });
    s.on("4519", [2, 1.5, 0], "z", { label: "motor shaft" });
    s.on(small, [2, 1.5, -1], "z", { label: "pinion" });
    return upper;
  });
  const onArm = (turned: number, draw: () => void): void => s.at([PIVOT[0], PIVOT[1], 0.5], { rotate: ["z", turned] }, draw);
  onArm(arm, () => {
    s.on("3705", [0, 0, -1], "z", { label: "arm shaft" });
    s.on(large, [0, 0, -1], "z", { label: "wheel" });
    s.part("32271", { axlehole0: [0, 0, -2], hole5: [-6, 0, -2] }, { axis: "+z", label: "arm" });
  });
  s.join([wall, s.strut([-6, 1.5, -0.5], [-2, 1.5, -0.5], { label: "tie", ...(frame === "no stop" ? {} : { stop: true }) })]);
  if (frame !== "deck gone" && frame !== "deck a cover") deck();
  if (frame === "loose brick") s.brick("3001", [12, 0], 0, { label: "loose" });
  s.step("Frame");
  s.cover(() => {
    if (frame === "deck a cover") deck();
    if (covers === "none") return;
    s.at([0, 0, 0.5], {}, () => {
      for (const at of [[-7, 1.5], [-3, 1.5], [-7, -0.5], [-3, -0.5], [5, 1.5], [7, 1.5]]) s.on("2780", [at[0], at[1], 0.5], "z", { label: "hood pin" });
      s.part("71709", { hole3: [-7, 1.5, 1], hole12: [-3, -0.5, 1] }, { axis: "+z", color: "body", label: "hood" });
      s.part("71709", { hole11: [5, 1.5, 1], hole3: [5, 5.5, 1] }, { axis: "-z", color: "body", label: "hood" });
      if (covers === "axle in the way") s.on("3705", [-4, 1.5, -1], "z", { label: "axle" });
      if (lock) s.on("4519", [-1, -0.5, -1], "z", { label: "lock" });
    });
    s.layer(rect(covers === "roof moved" ? -7 : -8, -1, 8, 2), 5, { kind: "plate", color: covers === "roof painted" ? "accent" : "body", label: "roof" });
    onArm(covers === "arm panel by numbers" ? 0 : arm, () => {
      for (const x of [-2, -6]) s.on("2780", [x, 0, -2.5], "z", { label: "arm pin" });
      s.part("71709", { hole3: [-2, 0, -3], hole11: [-6, 0, -3] }, { axis: "+z", color: "body", label: "arm panel" });
    });
  });
  return built(s, "Body");
}
