// A wheel hub on two pairs of level arms under a shock absorber, driven through two universal joints and an axle between them. The joints stand nearer to each other than the ends of the arms, so the axle slides in them as the arms swing.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { rect, Sketch } from "../../../engine/src/sketch/sketch.ts";
import { built } from "../models.ts";

const ARMS = 2.5; // y midway between the two pairs of pivots
const Y = 2.3; // of the drive shaft
const Z = 0.5;
const PIVOT = 5.5; // x of the pivots

export function driveShaft(): Model {
  const s = new Sketch("drive-shaft", { buy: true, stepLimit: null });
  const drop = Y - ARMS; // of the hub under the pivots
  const reach = Math.sqrt(16 - drop * drop);
  const hub = PIVOT + reach;
  s.layer(rect(0, -3, 6, 7), 0, { kind: "plate", layers: 2, label: "floor" });
  for (const k of [-3, 3]) {
    s.brick("32000", [5, k], 2, { label: "pivot" });
    s.layer(rect(5, k, 2, 1), 5, { kind: "plate", layers: 2, label: "wall" });
    s.brick("32000", [5, k], 7, { label: "pivot" });
  }
  s.layer(rect(1, 0, 2, 2), 2, { kind: "plate", layers: 2, label: "bearing foot" });
  for (const i of [1, 2]) s.brick("32000", [i, 0], 4, { turn: 90, label: "bearing" });
  for (const y of [ARMS - 1, ARMS + 1]) {
    for (const z of [Z - 1, Z + 1]) s.beam("32316", [PIVOT, y, z], [hub, y + drop, z], { label: "arm" });
    s.on("44294", [PIVOT, y, Z], "z", { label: "arm axle" });
    for (const z of [Z - 2, Z + 2]) s.on("3713", [PIVOT, y, z], "z");
    s.on("3705", [hub, y + drop, Z], "z", { label: "hub axle" });
    for (const z of [Z - 1.75, Z + 1.75]) s.on("4265c", [hub, y + drop, z], "z");
  }
  s.part("32184", { axlehole0: [hub, Y + 1, Z], axlehole1: [hub, Y - 1, Z] }, { axis: "z", label: "hub" });
  s.on("4519", [2.5, Y, Z], "x", { label: "half shaft" });
  s.on("62520c01", [4.5, Y, Z], "-x", { up: "+y", label: "inner joint" });
  s.on("32062", [6, Y, Z], "x", { label: "drive shaft" });
  s.on("62520c01", [7.5, Y, Z], "+x", { up: "+y", label: "outer joint" });
  s.on("32073", [hub + 1, Y, Z], "x", { label: "wheel axle" });
  const eye: [number, number, number] = [PIVOT + reach / 2, ARMS + 1 + drop / 2, Z + 2];
  s.part("731c04", { hole0: [7.5, 8.7, Z + 2], hole1: eye }, { axis: "z", label: "shock absorber" });
  s.on("2780", [eye[0], eye[1], Z + 1.5], "z", { label: "eye pin" });
  s.on("6558", [7.5, 8.7, Z + 2], "z", { label: "top pin" });
  s.layer(rect(5, 3, 3, 1), 10, { kind: "plate", label: "wall" });
  s.layer(rect(5, 3, 3, 1), 11, { layers: 3, label: "wall" });
  for (const k of [1, 3]) s.brick("32000", [6, k], 20, { label: "shock mount" });
  s.layer(rect(6, 1, 2, 3), 23, { kind: "plate", layers: 2, label: "lid" });
  return built(s);
}
