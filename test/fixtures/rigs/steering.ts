// Rack-and-pinion steering: a servo turns a pinion on a rack that slides between two thin beams on a floor of tiles. A link at each end of the rack swings a steering portal, which carries a wheel hub and its wheel.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { Sketch } from "../../../engine/src/sketch/sketch.ts";
import { built } from "../models.ts";

const Y = 0.4; // of the hubs' middles
const RACK = -1.5; // z of the rack
const PIN = 0.5; // z of the kingpins, at x 8 and -8
const LEAN = (20 * Math.PI) / 180; // of the links, clear of the portals' arms

export function steering(): Model {
  const s = new Sketch("steering", { stepLimit: null });
  // Two walls along x on a cross plate, their holes at y 1.5.
  const floor = s.at([0, 0, -0.5], {}, () => {
    for (const x of [-9, 3]) s.brick("32001", [x, 0], -4);
    s.brick("3895", [-6, 0], -3);
    s.brick("3020", [-1, -3], -4, { turn: 90 });
    s.brick("3702", [-4, -3], -3);
    for (const x of [0, -6]) s.brick("3666", [x, 0], 0);
    s.brick("3460", [-4, -3], 0);
    const tile = s.brick("2431", [0, -3], 1, { turn: 90, label: "floor" });
    s.brick("3710", [1, 0], 1);
    s.brick("3710", [-4, -3], 1);
    s.brick("3895", [-6, 0], 2);
    s.brick("3702", [-4, -3], 2);
    s.brick("3894", [-3, -3], 5);
    for (const x of [-9, 3]) s.brick("32001", [x, 0], 5);
    return tile;
  });
  for (const [pins, face, out] of [[0.05, -0.75, "+z"], [-3.05, -2.25, "-z"]] as const) {
    for (const x of [-2, 2]) s.part("89678", { end0: [x, 1.5, pins] }, { axis: out });
    s.beam("32017", [-2, 1.5, face], "+x", { axis: "z", label: "side" });
  }
  s.part("87761", { hole0: [-3, 1.4, RACK], hole1: [3, 1.4, RACK] }, { up: "+y", guide: { by: floor, along: "+x" }, label: "rack" });
  s.on("3705", [0, 2.7, -2.5], "z");
  s.on("94925", [0, 2.7, RACK], "z", { label: "pinion" });
  for (const x of [-1, 1]) s.on("2780", [x, 2.7, -3.5], "z");
  s.part("99498c01", { axlehole0: [0, 2.7, -4] }, { axis: "z", up: "-x", front: "+z", label: "servo" });
  for (const side of [1, -1]) {
    const outwards = side > 0 ? "+x" : "-x";
    s.part("6628", { towball0: [3 * side, Y, RACK], end0: [3 * side, Y + 1.05, RACK] });
    for (const y of [2, -1.15]) s.on("3673", [8 * side, y, PIN], "y");
    s.part("11949", { hole0: [8 * side, Y + 1, PIN], hole1: [8 * side, Y - 1, PIN] }, { front: outwards, label: side > 0 ? "right portal" : "left portal" });
    s.part("92909", { cvcup0: [8 * side, Y, PIN], cyl0: [8.725 * side, Y, PIN] }, { up: "+y" });
    s.on("3705", [10.75 * side, Y, PIN], "x");
    s.on("56145c01", [11.75 * side, Y, PIN], outwards);
    s.part("2739b", { towsocket0: [3 * side, Y, RACK], towsocket1: [8 * side, Y, RACK] }, { up: [0, Math.sin(LEAN), side * Math.cos(LEAN)] });
  }
  return built(s);
}
