// A subtractor of two differentials whose cases each turn a wheel: one motor turns the outer shafts of both one way, the other their inner shafts against each other. So the first drives both wheels one way and the second one against the other.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { motor } from "../../../kit/mechanisms/index.ts";
import { rect, Sketch } from "../../../engine/src/sketch/sketch.ts";
import { built } from "../models.ts";

const H = 2.7; // studs, of the differentials over the table

export function subtractor(): Model {
  const s = new Sketch("subtractor", { buy: true, stepLimit: null });
  s.layer(rect(-6, -11, 20, 29), 0, { kind: "plate", layers: 2, label: "base" });
  motor(s, { kind: "M", at: [4, H, 0], dir: "-x", function: "Steer" });
  motor(s, { kind: "M", at: [0, H + 2, 10], dir: "-z", function: "Drive" });
  for (const z of [-8, -3, 2, 7]) {
    s.layer(rect(-5, z, 8, 1), 2, { label: "sill" });
    s.brick("3702", [-5, z], 5, { label: "bearing" });
  }
  for (const z of [-8, 7]) {
    s.layer(rect(-2, z, 4, 1), 8, { kind: "plate", layers: 2 });
    s.brick("3701", [-2, z], 10, { label: "bearing top" });
  }
  s.on("32073", [2.5, H, 0], "x", { label: "steer shaft" });
  s.on("32270", [1, H, 0], "x", { label: "steer bevel" });
  for (const [d, side] of [[-1, "left"], [1, "right"]] as const) {
    s.on("32270", [0, H, d], "z", { label: `${side} inner bevel` });
    s.on("3705", [0, H, 2.5 * d], "z", { label: `${side} inner` });
    s.on("3705", [0, H, 7.5 * d], "z", { label: `${side} outer` });
    s.on("6589", [0, H, 5 * d - 0.75], "-z", { label: `${side} side bevel` });
    s.on("6589", [0, H, 5 * d + 0.75], "+z", { label: `${side} side bevel` });
    s.part("6573", { hole0: [0, H, 5 * d - 1.5], hole1: [0, H, 5 * d + 1.5] }, { up: "+y", label: `${side} case` });
    s.on("6589", [0, H - 0.8, 5 * d], "-y", { label: `${side} planet` });
    s.on("4019", [0, H, 8.5 * d], "z", { label: `${side} drive gear` });
    s.on("4019", [0, H + 2, 8.5 * d], "z", { label: "top gear" });
    s.on("x187", [-3, H, 5 * d + 1.5], "z", { label: `${side} output gear` });
    s.on("3706", [-3, H, 6 * d], "z", { label: `${side} output` });
    s.on("4185", [-3, H, 8.5 * d], "z", { label: `${side} wheel` });
  }
  s.on("3737", [0, H + 2, -4], "z", { label: "top shaft" });
  s.on("6538c", [0, H + 2, 1], "z");
  s.on("3737", [0, H + 2, 6], "z", { label: "top shaft" });
  return built(s);
}
