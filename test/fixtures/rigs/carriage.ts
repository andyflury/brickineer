// A carriage 4 x 4 on two axles 12 long between two walls 8 apart.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { rect, Sketch } from "../../../engine/src/sketch/sketch.ts";
import { built } from "../models.ts";

export interface CarriageOptions {
  rods?: number[]; // x of the axles it slides on; -1 and 1
  racks?: 1 | 2; // in one line along the axles, with a pinion above their middle; none by default
  servo?: boolean; // a servo turns the pinion, else a crank
  hand?: boolean; // a hand pushes the carriage
  collars?: number[]; // z of bushes on the axles between the walls
  at?: number; // z of the carriage's middle; 0
  more?: (s: Sketch) => void; // draws further parts on the carriage
}

export function carriage({ rods = [-1, 1], racks, servo, hand, collars = [], at = 0, more }: CarriageOptions = {}): Model {
  const s = new Sketch("carriage", { stepLimit: null });
  s.layer(rect(-6, -5, 12, 10), 0, { kind: "plate", layers: 2, label: "floor" });
  for (const k of [-5, 4]) {
    s.brick("3010", [-2, k], 2);
    s.brick("3701", [-2, k], 5, { label: "wall" });
  }
  for (const x of rods) {
    s.on("3708", [x, 2.7, 0], "z", { label: "rod" });
    for (const z of [-5.5, 5.5, ...collars]) s.on("3713", [x, 2.7, z], "z");
  }
  s.at([0, 0, at], {}, () => {
    for (const k of [-2, 1]) s.brick("3701", [-2, k], 5, { label: "carriage", ...(hand && k === -2 ? { function: "push" } : {}) });
    s.brick("3031", [-2, -2], 8);
    if (racks === 1) s.brick("3743", [0, -2], 9, { turn: 90, label: "rack" });
    if (racks === 2) {
      s.brick("3035", [-2, -4], 9, { turn: 90 });
      for (const k of [-4, 0]) s.brick("3743", [0, k], 10, { turn: 90, label: "rack" });
    }
    more?.(s);
  });
  if (racks) {
    const [level, y] = racks === 1 ? [10, 4.7] : [11, 5.1]; // of the pinion's bearings, and of its shaft
    for (const x of [-4, 3]) {
      for (const l of [2, 5]) s.brick("3010", [x, -2], l, { turn: 90 });
      for (let l = 8; l < level; l += 1) s.brick("3710", [x, -2], l, { turn: 90 });
      s.brick("3701", [x, -2], level, { turn: 90, label: "bearing" });
    }
    s.on("3737", [0, y, 0], "x", { label: "shaft" });
    s.on("3713", [-4.5, y, 0], "x");
    s.on("3647", [0.5, y, 0], "x", { label: "pinion" });
    if (servo) {
      s.part("99498c01", { axlehole0: [4.5, y, 0] }, { axis: "x", front: "-x", up: "+z", function: "slide", label: "servo" });
      for (const z of [-1, 1]) s.on("2780", [4, y, z], "x");
    } else s.on("3649", [4.5, y, 0], "x", { label: "crank", function: "slide" });
  }
  return built(s);
}
