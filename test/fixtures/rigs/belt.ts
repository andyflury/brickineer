// A belt round two pulleys in front of a Technic brick, the first turned by a hand or a motor; and a pneumatic cylinder with what is tied to it.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { Sketch } from "../../../engine/src/sketch/sketch.ts";
import type { Ref } from "../../../engine/src/sketch/sketch.ts";
import { built } from "../models.ts";

export interface BeltOptions {
  of?: string; // x90
  second?: string; // the pulley that is driven, 4185
  apart?: number; // holes along the brick from the first shaft to the second, 3
  crossed?: boolean;
  motor?: boolean; // an M motor turns the first shaft, two holes above the second, else a crank does
  load?: "arm" | "stopped" | "geared" | "none"; // a liftarm on the second shaft, one between two stops, which needs the motor, two equal gears that turn the shafts against each other, which need the crank and 3 holes, or nothing
  color?: number | "accent";
  more?: (s: Sketch, pulleys: { driver: Ref; driven: Ref }) => void;
}

const Y = -0.5; // of the holes of the brick
const FIRST = -3; // x of the first shaft

export function belt({ of = "x90", second = "4185", apart = 3, crossed, motor = false, load = "arm", color, more }: BeltOptions = {}): Model {
  const s = new Sketch("belt", { stepLimit: null, buy: true });
  s.beam("3703", [-7, Y, 0], "+x", { label: "brick" });
  if (motor) s.brick("58120c01", [FIRST - 1, -5.5], 0, { label: "motor" });
  const [y, x] = [motor ? Y + 2 : Y, FIRST + apart];
  s.on(motor ? "3705" : "3706", [FIRST, y, motor ? 1.5 : 0.5], "z", { label: "first shaft" });
  const driver = s.on("4185", [FIRST, y, 1], "z", { label: "driver" });
  if (!motor) s.beam("6632", [FIRST, y, 2.25], "-y", { axis: "z", label: "crank", function: "Turn" });
  s.on("3706", [x, Y, 0.5], "z", { label: "second shaft" });
  const driven = s.on(second, [x, Y, 1], "z", { label: "driven" });
  s.step("Pulleys");
  s.string([[driver, "axlehole0"]], { to: driven, of, crossed, color, label: "belt" });
  s.step("Belt");
  const z = motor ? 2.25 : -1.75;
  if (load === "arm" || load === "stopped") s.beam("6632", [x, Y, z], "-y", { axis: "z", label: "arm" });
  if (load === "stopped") for (const side of [-2, 2]) {
    s.on("3705", [x + side, Y, 1.5], "z");
    s.on("3713", [x + side, Y, 2.5], "z", { stop: true, label: "stop" });
  }
  if (load === "geared") for (const at of [FIRST, x]) s.on("x187", [at, Y, -1], "z", { label: "gear" });
  more?.(s, { driver, driven });
  return built(s);
}

// A cylinder on one pin through its foot, and a switch on the same brick. `tied`: a hose from the switch to a port of the cylinder, a string of the builders in its place, or nothing.
export function hose(tied: "hose" | "string" | "none"): Model {
  const s = new Sketch("hose", { stepLimit: null, buy: true });
  s.beam("3703", [-7, Y, 0], "+x", { label: "brick" });
  const valve = s.brick("4694c01", [-6, -0.5], 0, { label: "switch" });
  s.on("3673", [2, Y, 0.5], "z", { label: "pin" });
  const cylinder = s.part("19475c01", { hole1: [2, Y, 1] }, { axis: "z", up: "+y", extension: 0, label: "cylinder" });
  if (tied !== "none") s.string([[valve, "bar1"], ...(tied === "hose" ? [[0, 4, 3] as [number, number, number]] : [])], { to: [cylinder, "bar0"], label: tied, ...(tied === "hose" ? { of: "5102" } : {}) });
  return built(s);
}
