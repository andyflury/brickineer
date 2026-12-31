// A car on four wheels that each spring by themselves: an XL-motor drives the rear axle through a two-speed gearbox in its slow gear, a differential 62821b and two universal joints, a servo steers the front wheels by a rack. A slab of bricks on the front towers ties the two together and weighs as much as a body.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { battery, motor } from "../../../kit/mechanisms/index.ts";
import { minus, rect, Sketch, turned, union } from "../../../engine/src/sketch/sketch.ts";
import type { Cells, Point } from "../../../engine/src/sketch/sketch.ts";
import { built } from "../models.ts";

// The nose points to +x, z 0 is the middle.
const [RX, RY] = [7.5, 3.9]; // rear axle
const [FX, FY] = [31.5, 4.7]; // kingpins, and the line the front arms swing about
const SX = 14; // middle of the joiner on the shift shaft, which lies at the height of the rear axle
const SHIFT = -0.5; // studs of the driving ring from there
const MY = 5.9; // motor shaft
const RACK = 28.5;
const PIN = 5; // z of the lines the arms swing about, the rear one through the middles of the universal joints
const [DARK, GREY] = [0, 71];

const all = (...cells: [Cells, ...Cells[]]): Cells => cells.reduce((a, b) => union(a, b));
const sym = (i: number, k: number, w: number, d: number): Cells => union(rect(i, k, w, d), rect(i, -k - d, w, d)); // on both sides
const cell = (m: 1 | -1, k: number, d: number): number => (m > 0 ? k : -k - d); // of a brick d studs wide on side m
const both = (draw: (m: 1 | -1) => void): void => [1, -1].forEach((m) => draw(m as 1 | -1));

const DROP = 2.2578; // degrees the front arms hang, at which the tyres 86652c01 in front stand as low as those behind
const TOE = 0.341; // degrees either steering knuckle is turned, at which the links 2739b reach the balls of the rack

export function car(): Model {
  const s = new Sketch("car", { title: "Car", buy: true, stepLimit: null });
  chassis(s);
  gearbox(s);
  rearArms(s);
  frontArms(s);
  towers(s);
  s.layer(rect(14, -9, 22, 18), 26, { layers: 4, color: GREY, label: "ballast" });
  return built(s);
}

function chassis(s: Sketch): void {
  s.brick("3709", [13, 1], 7, { turn: 90, label: "lower lever bearing" });
  const floor = minus(
    all(rect(-1, -8, 41, 16), sym(12, 8, 14, 4), sym(10, 8, 2, 1)),
    all(rect(5, -2, 5, 4), rect(11, -2, 6, 4), sym(6, 3, 3, 5), sym(28, 5, 2, 3), sym(30, 4, 3, 4), sym(4, 7, 6, 1), sym(26, 6, 2, 2), sym(28, 7, 12, 1), sym(25, 8, 1, 3)),
  );
  s.layer(rect(26, -5, 6, 10), 5, { kind: "plate", color: DARK, label: "skid plate" });
  s.layer(union(floor, rect(13, 1, 2, 1)), 6, { kind: "plate", color: DARK, label: "floor" });
  s.layer(minus(floor, rect(28, -5, 1, 10)), 7, { kind: "plate", color: DARK, label: "floor" });
  both((m) => {
    s.brick("32000", [7, cell(m, 2, 1)], 8, { color: GREY, label: "half shaft bearing" });
    for (const i of [5, 9]) s.brick("3701", [i, cell(m, 3, 4)], 8, { turn: 90, color: GREY, label: "rear arm mount" });
  });
  for (const i of [10, 17]) s.brick("3895", [i, -6], 8, { turn: 90, color: GREY, label: "gearbox wall" });
  const low = all(
    sym(-1, 2, 6, 5), rect(-1, -2, 5, 4), sym(5, 2, 5, 1), sym(10, 6, 2, 3), sym(11, 4, 6, 3),
    sym(18, 3, 10, 2), rect(24, -3, 4, 6), sym(26, 5, 2, 1), sym(12, 11, 13, 1), sym(18, 5, 1, 6), sym(24, 5, 1, 6),
  );
  s.layer(low, 8, { color: DARK, label: "frame" });
  const deck = minus(
    all(rect(-1, -8, 6, 16), sym(5, 2, 1, 5), sym(5, 2, 5, 1), sym(9, 2, 1, 5), rect(10, -9, 2, 18), rect(12, -12, 13, 24), rect(25, -8, 1, 16), rect(26, -6, 2, 12)),
    all(rect(5, -2, 5, 4), rect(11, -2, 6, 4), rect(18, -3, 6, 6)),
  );
  s.layer(deck, 11, { kind: "plate", color: DARK, label: "deck" });
  s.layer(minus(deck, rect(27, -2, 1, 4)), 12, { kind: "plate", color: DARK, label: "deck" });
  const front = all(rect(29, -1, 1, 2), rect(30, -2, 10, 4), sym(33, 2, 7, 5), sym(30, 2, 3, 2), sym(31, 4, 1, 2));
  s.layer(front, 8, { kind: "plate", color: DARK, label: "front frame" });
  s.layer(minus(front, rect(29, -2, 11, 4), sym(30, 2, 1, 2)), 9, { kind: "plate", color: DARK, label: "front frame" });
}

// The differential with its half shafts, the shift shaft and the motor's, geared 12:20 at x 12 and 16:16 at x 16.
function gearbox(s: Sketch): void {
  s.on("62821b", [RX, RY, 0], "z", { label: "differential" });
  s.on("6589", [RX, RY + 0.75, 0], "+y", { label: "planet" });
  both((m) => {
    s.on("6589", [RX, RY, 0.75 * m], m > 0 ? "+z" : "-z", { label: "side gear" });
    s.on("3705", [RX, RY, 2.5 * m], "z", { label: "half shaft" });
  });

  s.on("32198", [9.27, RY, 0], "-x", { label: "bevel pinion" });
  s.on("4265c", [9.75, RY, 0], "x");
  s.on("3705", [11.14, RY, 0], "x", { label: "output shaft" });
  s.on("4265c", [11.25, RY, 0], "x");
  s.on("35185", [12, RY, 0], "x", { label: "slow gear" });
  s.on("18948", [SX, RY, 0], "x", { label: "joiner" });
  s.part("18947", { cyl0: [SX + SHIFT, RY, 0] }, { axis: "x", color: 4, label: "driving ring" });
  s.on("18946", [16, RY, 0], "+x", { label: "fast gear" });
  s.on("4265c", [16.75, RY, 0], "x");
  s.on("4519", [16.3, RY, 0], "x", { label: "front shift shaft" });

  s.brick("3709", [13, 1], 12, { turn: 90, label: "upper lever bearing" });
  s.at([SX, 0, 2], { rotate: ["y", (Math.asin(SHIFT / 1.15) * -180) / Math.PI] }, () => {
    s.part("6641", { axlehole0: [0, RY, 0], axlehole1: [0, RY, 0.9] }, { axis: "y", label: "shift catch" });
    s.on("44294", [0, 6.35, 0], "y", { label: "lever axle" });
    s.part("32140", { axlehole0: [0, 9, 0], hole2: [3, 9, 0] }, { axis: "y", color: 4, label: "gear lever", function: "Gears" });
    s.on("3713", [0, 8, 0], "y");
  });

  s.brick("3701", [10, -2], 13, { turn: 90, color: GREY, label: "upper shaft bearing" });
  motor(s, { kind: "XL", at: [18, MY, 0], dir: "-x", floor: null, function: "Drive" });
  s.on("60485", [14.5, MY, 0], "x", { label: "motor shaft" });
  s.on("32270", [12, MY, 0], "x", { label: "slow pinion" });
  s.on("4019", [16, MY, 0], "x", { label: "fast pinion" });
}

function rearArms(s: Sketch): void {
  both((m) => {
    s.at([RX, RY, PIN * m], {}, () => {
      for (const x of [-1, 1]) s.part("32526", { hole0: [x, 0, 0], hole6: [x, 2, 4 * m] }, { axis: "x", color: 4, label: "rear arm" });
      s.part("48989", { hole0: [0, 0, 4 * m], hole2: [0, 2, 4 * m] }, { axis: "z", label: "rear hub" });
      s.on("3706", [0, 0, 3.75 * m], "z", { label: "rear wheel axle" });
      s.on("3713", [0, 0, 3 * m], "z");
      s.on("86652c01", [0, 0, 5.5 * m], m > 0 ? "+z" : "-z", { label: "rear wheel" });
      s.on("3713", [0, 0, 6.5 * m], "z");
      s.on("62520c01", [0, 0, 0], m > 0 ? "-z" : "+z", { label: "universal joint" });
    });
    for (const x of [6, 9]) s.on("3673", [x, RY, PIN * m], "x");
  });
}

// The front arms with their kingpins and wheels, and the rack with its servo, which links 2739b tie to the steering knuckles.
function frontArms(s: Sketch): void {
  const slide = s.brick("3069", [28, -1], 7, { turn: 90, label: "rack slide" });
  for (const k of [-5, 1]) s.brick("2431", [28, k], 7, { turn: 90, label: "rack slide" });
  s.beam("3702", [RACK, RY, 3], "-z", { color: GREY, label: "rack carriage", guide: { by: slide, along: "z" } });
  s.brick("3743", [28, -2], 11, { turn: 90, color: 4, label: "rack" });
  both((m) => {
    const hang = -DROP * m;
    const inner: Point = [RACK + 1.05, RY, 3 * m];
    const [x, y, z] = turned(turned([-2, -1, 2.95 * m], [0, 0, 4 * m], "y", TOE * m), [0, 0, 0], "x", hang);
    const outer: Point = [FX + x, FY + y, PIN * m + z];
    s.at([FX, FY, PIN * m], { rotate: ["x", hang] }, () => {
      s.beam("32316", [-1, 0, 0], [-1, 0, 4 * m], { axis: "x", color: 4, label: "front arm" });
      s.part("32526", { hole0: [1, 0, 0], hole6: [1, -2, 4 * m] }, { axis: "x", color: 4, label: "front arm" });
      s.part("48989", { hole0: [0, 0, 4 * m], hole2: [0, 0, 2 * m] }, { axis: "y", label: "upper kingpin bearing" });
      s.part("48989", { hole0: [0, -2, 4 * m], hole2: [0, -2, 2 * m] }, { axis: "y", label: "lower kingpin bearing" });
      s.at([0, 0, 4 * m], { rotate: ["y", TOE * m] }, () => {
        s.on("3705", [0, -1, 0], "y", { label: "kingpin" });
        s.part("42003", { axlehole0: [0, -1, 0], hole1: [-2, -1, 0] }, { axis: "y", label: "steering knuckle" });
        s.on("3705", [-1, -1, 0.5 * m], "z", { label: "front wheel axle" });
        s.on("3713", [-1, -1, -m], "z");
        s.on("86652c01", [-1, -1, 1.75 * m], m > 0 ? "+z" : "-z", { label: "front wheel" });
        s.part("6628", { end0: [-2, -1, 0], towball0: [-2, -1, -1.05 * m] }, { label: "knuckle ball" });
      });
    });
    s.on("32073", [32.5, FY, PIN * m], "x", { label: "front arm axle" });
    s.on("4265c", [34.25, FY, PIN * m], "x");
    s.brick("3701", [31, cell(m, 2, 4)], 10, { turn: 90, color: GREY, label: "front arm mount" });
    s.brick("3701", [33, cell(m, 3, 4)], 10, { turn: 90, color: GREY, label: "front arm mount" });
    s.part("6628", { end0: [RACK, RY, 3 * m], towball0: inner }, { label: "rack ball" });
    s.part("2739b", { towsocket0: outer, towsocket1: inner }, { up: "+y", label: "steering link" });
  });
  motor(s, { kind: "servo", at: [32, 5.5, 0], dir: "-x", floor: 9, function: "Steering" });
  s.brick("3701", [27, -2], 12, { turn: 90, color: GREY, label: "steering shaft bearing" });
  s.on("3706", [30, 5.5, 0], "x", { label: "steering shaft" });
  s.on("3647", [RACK, 5.5, 0], "x", { label: "steering pinion" });
}

// What the shock absorbers stand under, with the shelf of the battery box.
function towers(s: Sketch): void {
  s.layer(union(sym(33, 3, 3, 5), sym(31, 2, 2, 2)), 13, { kind: "plate", color: DARK, label: "front tower" });
  s.layer(sym(34, 5, 2, 3), 14, { layers: 3, color: DARK, label: "front tower" });
  both((m) => {
    const low = (x: number): Point => turned([x, FY, 8 * m], [x, FY, PIN * m], "x", -DROP * m);
    s.on("3673", low(33), "x");
    s.part("731c05", { hole0: [33.5, 9.9, 7 * m], hole1: low(33.5) }, { axis: "x", label: "front shock" });
    s.on("3673", [34, 9.9, 7 * m], "x");
    s.brick("3701", [34, cell(m, 4, 4)], 23, { turn: 90, color: GREY, label: "front shock mount" });
  });
  s.layer(sym(35, 4, 1, 4), 23, { color: DARK, label: "front tower" });

  s.layer(union(sym(10, 5, 2, 4), sym(2, 5, 3, 2)), 13, { color: DARK, label: "rear tower" });
  s.layer(minus(sym(2, 5, 10, 2), sym(9, 6, 1, 1)), 16, { kind: "plate", layers: 2, color: DARK, label: "battery shelf" });
  s.layer(sym(10, 7, 2, 2), 16, { kind: "plate", layers: 2, color: DARK, label: "rear tower" });
  s.layer(sym(10, 5, 2, 4), 18, { color: DARK, label: "rear tower" });
  both((m) => {
    s.on("3673", [9, RY, 8 * m], "x");
    s.part("731c05", { hole0: [9.5, 9.1, 7 * m], hole1: [9.5, RY, 8 * m] }, { axis: "x", label: "rear shock" });
    s.on("3673", [10, 9.1, 7 * m], "x");
    s.brick("3701", [10, cell(m, 5, 4)], 21, { turn: 90, color: GREY, label: "rear shock mount" });
  });
  s.layer(sym(11, 5, 1, 4), 21, { color: DARK, label: "rear tower" });
  battery(s, { at: [5, 0.5], switch: "-x", long: "z", floor: 18 });
}
