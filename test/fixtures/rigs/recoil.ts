// A motor turns a crank, whose rod slides a barrel to and fro between two smooth rails: a barrel on a guide, 2 studs of travel.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { motor } from "../../../kit/mechanisms/index.ts";
import { rect, Sketch } from "../../../engine/src/sketch/sketch.ts";
import type { Point } from "../../../engine/src/sketch/sketch.ts";
import { built } from "../models.ts";

const H = 2.7; // studs, of the crank's shaft and the barrel over the table
const CRANK = 1; // studs from the shaft to the crank's pin
const ROD = 6; // studs between the holes at the rod's two ends

export function recoil(): Model {
  const s = new Sketch("recoil", { buy: true, stepLimit: null });
  s.layer(rect(-6, -8, 26, 14), 0, { kind: "plate", layers: 2, label: "base" });
  motor(s, { kind: "M", at: [0, H, -1], dir: "+z", function: "Recoil" });
  s.layer(rect(-2, 0, 4, 1), 2, { label: "sill" });
  s.brick("3701", [-2, 0], 5, { label: "bearing" });
  for (const x of [9, 15]) {
    s.layer(rect(x, 5, 2, 1), 2, { label: "post" });
    s.brick("3700", [x, 5], 5, { label: "rail post" });
  }
  const pin = (z: number): Point => [0, H + CRANK, z];
  const end = Math.sqrt(ROD ** 2 - CRANK ** 2);
  s.on("3705", [0, H, 0], "z", { label: "crank shaft" });
  s.part("60483", { axlehole0: [0, H, 1.5], hole0: pin(1.5) }, { axis: "z", label: "crank" });
  s.on("3673", pin(2), "z", { label: "crank pin" });
  s.beam("32524", pin(2.5), [end, H, 2.5], { axis: "z", label: "rod" });
  s.on("3673", [end, H, 3], "z", { label: "barrel pin" });
  const under = s.beam("32278", [3, H - 1, 3.5], "+x", { axis: "z", label: "rail under" });
  s.beam("32278", [3, H + 1, 3.5], "+x", { axis: "z", label: "rail over" });
  s.beam("40490", [end, H, 3.5], "+x", { axis: "z", label: "barrel", guide: { by: under, along: "x" } });
  for (const x of [10, 16]) {
    s.beam("32523", [x, H - 1, 4.5], "+y", { axis: "z", label: "rail holder" });
    s.on("2780", [x, H, 5], "z");
    for (const d of [-1, 1]) s.on("2780", [x, H + d, 4], "z");
  }
  return built(s);
}
