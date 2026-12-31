// A sequential gearbox: one rotary shifter between two ring shafts, a quarter turn of which slides the driving ring of one or the other into the next clutch gear. A hand turns the input, a second one or a servo the shift shaft.
import type { Model } from "../../../engine/src/dsl/model.ts";
import type { Point } from "../../../engine/src/sketch/sketch.ts";
import { rect, Sketch } from "../../../engine/src/sketch/sketch.ts";
import { built } from "../models.ts";

type Line = [x: number, y: number]; // of a shaft along z
const SHIFT: Line = [6, 2.7];
const MIDDLE = 6.5; // z of the joiners and the shifter

// What stands where round the shifter, studs from its shaft and from its middle.
export interface Layout {
  a: Line; // the two ring shafts
  b: Line;
  input: Line;
  output: Line;
  rings: [a: number[], b: number[]]; // of the ring on each, by gear, 0 to 3
  beside: number; // the clutch gears, to either side
  axis: "+z" | "-z"; // of the shifter
}
const LAYOUT: Layout = { a: [2, 0], b: [0, 2], input: [2, 2], output: [3, 2], rings: [[0, 0.5, 0, -0.5], [0.5, 0, -0.5, 0]], beside: 2, axis: "-z" };

// `gear`: 0 to 3, quarter turns of the shifter clockwise from the front; -2 is gear 2 drawn half a turn the other way. `three`: without the clutch gear behind the ring on B, so that gear 2 is neutral. `servo`: the teeth of two gears over which a servo turns the shift shaft, its own first; else a lever on that shaft names the function.
export function sequential(gear: -2 | 0 | 1 | 2 | 3, { three = false, servo, layout = LAYOUT }: { three?: boolean; servo?: [16 | 24, 16]; layout?: Layout } = {}): Model {
  const { rings, beside, axis } = layout;
  const [A, B, INPUT, OUTPUT] = [layout.a, layout.b, layout.input, layout.output].map(([x, y]): Line => [SHIFT[0] + x, SHIFT[1] + y]);
  const s = new Sketch("sequential", { buy: true, stepLimit: null });
  const at = ([x, y]: Line, z: number): Point => [x, y, z];
  s.layer(servo ? rect(0, -7, 12, 22) : rect(4, 0, 8, 15), 0, { kind: "plate", layers: 2, label: "base" });
  for (const z of [3, 9, 12]) {
    s.layer(rect(5, z, 6, 1), 2, { label: "sill" });
    s.brick("3894", [5, z], 5, { label: "lower" });
    s.layer(rect(5, z, 6, 1), 8, { kind: "plate", layers: 2, label: "spacer" });
    s.brick("3894", [5, z], 10, { label: "upper" });
  }
  for (const [shaft, name, places] of [[A, "A", rings[0]], [B, "B", rings[1]]] as const) {
    s.on("3737", at(shaft, 8), "z", { label: `shaft ${name}` });
    s.on("26287", at(shaft, MIDDLE), "z", { label: `joiner ${name}` });
    s.part("18947", { cyl0: at(shaft, MIDDLE + places[(gear + 4) % 4]) }, { axis: "z", label: `ring ${name}` });
    if (!three || name === "A") s.on("18946", at(shaft, MIDDLE - beside), "z", { label: `16 on ${name}` });
    s.on("35185", at(shaft, MIDDLE + beside), "z", { label: `20 on ${name}` });
  }
  s.on("60485", at(INPUT, 5.5), "z", { label: "input shaft" });
  s.on("94925", at(INPUT, MIDDLE - beside), "z");
  s.on("32270", at(INPUT, MIDDLE + beside), "z");
  s.on("4185", at(INPUT, 1.5), "z", { label: "input wheel", function: "Drive" });
  s.on("32269", at(A, 10.5), "z", { label: "20 fixed on A" });
  s.on("x187", at(B, 11.5), "z", { label: "24 fixed on B" });
  s.on("32073", at(OUTPUT, 11.5), "z", { label: "output shaft" });
  s.on("94925", at(OUTPUT, 10.5), "z");
  s.on("x187", at(OUTPUT, 11.5), "z");
  s.beam("6632", at(OUTPUT, 13.5), "+y", { axis: "z", label: "output arm" });
  if (servo) {
    const [own, other] = servo;
    const x = SHIFT[0] - (own + other) / 16;
    s.layer(rect(1, -6, 1, 4), 2, { label: "sill" });
    for (const z of [-6, -4]) s.brick("32000", [1, z], 5, { turn: 90, label: "servo wall" });
    for (const z of [-5.5, -3.5]) s.on("2780", [2, SHIFT[1], z], "x");
    s.part("99498c01", { axlehole0: [x, SHIFT[1], 0.5] }, { axis: "z", up: "+y", front: "+z", label: "servo", function: "Shift" });
    s.at([x, SHIFT[1], 0], { rotate: ["z", (90 * gear * other) / own] }, () => {
      s.on("4519", [0, 0, 1.5], "z", { label: "servo axle" });
      s.on(own === 24 ? "x187" : "4019", [0, 0, 2.5], "z", { label: "servo gear" });
    });
  }
  s.at(at(SHIFT, 0), { rotate: ["z", -90 * gear] }, () => {
    s.on(servo ? "3707" : "3708", [0, 0, servo ? 6 : 4], "z", { label: "shift shaft" });
    s.part("35188", { axlehole0: [0, 0, MIDDLE] }, { axis, up: "+y", label: "shifter" });
    if (servo) s.on("4019", [0, 0, 2.5], "z", { label: "shift gear" });
    else s.beam("6632", [0, 0, -1.25], "+y", { axis: "z", label: "shift lever", function: "Shift" });
  });
  return built(s);
}
