// Rigs of a motor whose slip gear moves a rack or cranks a slide, each without two parts in one place.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { Sketch } from "../../../engine/src/sketch/sketch.ts";
import type { Ref } from "../../../engine/src/sketch/sketch.ts";
import { built } from "../models.ts";

const SLIPS = -3; // x of the slip gear's axle
const BESIDE = 0; // and of the second gear's

// Two beams along x, their first holes at `from`, tied by a plate at either end, with a motor on the first that turns an axle over that of the slip gear.
function framed(name: string, from = -9): { s: Sketch; frame: Ref } {
  const s = new Sketch(name, { stepLimit: null, buy: true });
  const [frame] = [0, 6].map((z) => s.beam("3703", [from, -0.5, z], "+x"));
  for (const x of [from - 1, from + 14]) s.brick("3460", [x, -0.5], 0, { turn: 90 });
  s.brick("58120c01", [-4, -5.5], 0, { label: "motor" });
  s.on("3705", [SLIPS, 1.5, 1.5], "z");
  return { s, frame };
}

// The motor's 8t on the slip gear, whose axle turns an arm between two stops.
function armed(s: Sketch): void {
  s.on("3647", [SLIPS, 1.5, 1], "z");
  s.on("3707", [SLIPS, -0.5, 3], "z");
  s.on("76019", [SLIPS, -0.5, 1], "z", { label: "slip gear" });
  s.beam("6632", [SLIPS, -0.5, 4.25], "-y", { axis: "z" });
  for (const side of [-2, 2]) {
    s.on("3705", [SLIPS + side, -0.5, 5.75], "z");
    s.on("3713", [SLIPS + side, -0.5, 4.5], "z", { stop: true });
  }
}

const rackUnder = (s: Sketch, frame: Ref, id: string, half: number, x: number, y: number, z: number): Ref =>
  s.part(id, { hole0: [x - half, y, z], hole1: [x + half, y, z] }, { axis: "y", up: "+y", label: "rack", guide: { by: frame, along: "x" } });

// `pinion`: what runs on the rack, the slip gear or a second gear on the axle of one that meshes with it. `way`: a rack of 22 teeth, the same with a stop on the frame half a stud before one end of it, which it meets before the arm meets a stop, or one of 8 teeth, which ends before that too.
export function slipPinion(pinion: "slip gear" | "second gear", way: "long" | "barred" | "short" = "long"): Model {
  const [over, z] = pinion === "slip gear" ? [SLIPS, 1] : [BESIDE, 2];
  const { s, frame } = framed("slip-pinion", over - 6);
  armed(s);
  if (pinion === "second gear") {
    s.on("3707", [BESIDE, -0.5, 3], "z");
    s.on("x187", [BESIDE, -0.5, 1], "z");
    s.on("x187", [BESIDE, -0.5, z], "z", { label: pinion });
  }
  const [rack, half] = way === "short" ? ["87761", 3] : ["64781", 6];
  rackUnder(s, frame, rack, half, over, -2.25, z);
  if (way === "barred") s.brick("3622", [over + 7, -0.5], -6, { turn: 90, label: "bar", stop: true });
  return built(s);
}

// The slip gear over a long rack with a peg, which passes a post beyond what the arm lets the rack go, and beside it a train off its teeth whose last gear turns once in 225 turns of the motor.
export function slipPeg(): Model {
  const { s, frame } = framed("slip-peg", -6);
  armed(s);
  rackUnder(s, frame, "64781", 6, SLIPS, -2.25, 1);
  s.on("6558", [3, -3.25, 1], "y", { label: "peg" });
  s.on("2780", [6, -0.5, -0.5], "z");
  s.beam("32316", [6, -0.5, -1], "-y", { axis: "z" });
  s.on("3705", [6, -4.5, 0.5], "z", { label: "post" });
  for (const [id, x, z] of [["3705", -1, 1.5], ["3705", 2, 1.5], ["32073", 5, 2], ["3705", 3, 5.5], ["4519", 5, 6]] as const) s.on(id, [x, -0.5, z], "z");
  s.on("3647", [-1, -0.5, 1], "z");
  for (const [n, [small, large, id]] of ([[-1, 2, "3649"], [2, 5, "3649"], [5, 3, "x187"], [3, 5, "x187"]] as const).entries()) {
    s.on("3647", [small, -0.5, n + 2], "z");
    s.on(id, [large, -0.5, n + 2], "z");
  }
  return built(s);
}

// A motor whose axle bears the slip gear itself, over a short rack with a round stop beyond either end, which it meets before its last tooth. `fast`: a gear without a clutch in its place.
export function slipRack(fast = false): Model {
  const { s, frame } = framed("slip-rack");
  s.on(fast ? "x187" : "76019", [SLIPS, 1.5, 1], "z", { label: "pinion" });
  rackUnder(s, frame, "87761", 3, SLIPS, -0.25, 1);
  for (const side of [-5, 5]) {
    s.on("3705", [SLIPS + side, -0.5, 1], "z");
    s.on("3713", [SLIPS + side, -0.5, 1], "z", { stop: true });
  }
  return built(s);
}

// The motor's 8t on the slip gear, whose axle cranks a slide along x against a post. `degrees`: of the crank from +x, as built.
export function slipCrank(degrees: number): Model {
  const { s, frame } = framed("slip-crank", -8);
  s.on("3647", [SLIPS, 1.5, 1], "z");
  s.on("3707", [SLIPS, -0.5, 3.5], "z");
  s.on("76019", [SLIPS, -0.5, 1], "z", { label: "slip gear" });
  const [along, up] = [Math.cos, Math.sin].map((of) => 2 * of((degrees * Math.PI) / 180));
  const [x, y] = [SLIPS + along, -0.5 + up];
  const end = x + Math.sqrt(4 ** 2 - up ** 2);
  s.beam("6632", [SLIPS, -0.5, 7.25], [x, y, 7.25], { axis: "z" });
  s.on("4519", [x, y, 8.5], "z");
  s.beam("32316", [x, y, 9.5], [end, -0.5, 9.5], { axis: "z" });
  s.on("3673", [end, -0.5, 10], "z");
  s.beam("32316", [end, -0.5, 10.5], "+x", { axis: "z", label: "slide", guide: { by: frame, along: "x" } });
  s.on("3708", [6, -0.5, 7], "z", { label: "post", stop: true });
  return built(s);
}
