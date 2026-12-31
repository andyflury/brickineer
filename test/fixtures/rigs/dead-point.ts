// A four-bar that a hand swings by its crank, 6 studs long on a base of 8, with a link and a rocker of 5 each: with the crank upright link and rocker lie on one line, their dead point, and the crank can go no further. `turn`: degrees of the crank from the base; `side`: of that line, on which link and rocker meet. `more` draws further parts, before the others.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { Sketch } from "../../../engine/src/sketch/sketch.ts";
import type { Point } from "../../../engine/src/sketch/sketch.ts";
import { built } from "../models.ts";

export function deadPoint(turn: number, side: 1 | -1, more: (s: Sketch) => void = () => {}): Model {
  const s = new Sketch("dead point");
  more(s);
  const angle = (turn * Math.PI) / 180;
  const [tx, ty] = [6 * Math.cos(angle), 6 * Math.sin(angle)];
  const [dx, dy] = [8 - tx, -ty];
  const off = (side * Math.sqrt(Math.max(0, 25 - (dx * dx + dy * dy) / 4))) / Math.hypot(dx, dy);
  const tip = (z: number): Point => [tx, ty, z];
  const elbow = (z: number): Point => [tx + dx / 2 - dy * off, ty + dy / 2 + dx * off, z];
  s.beam("40490", [0, 0, 0], "+x", { axis: "z", label: "base" });
  s.on("3673", [0, 0, 0.5], "z");
  s.part("32524", { hole0: [0, 0, 1], hole6: tip(1) }, { axis: "z", label: "crank", function: "Swing" });
  s.on("3673", tip(1.5), "z");
  s.part("32524", { hole0: tip(2), hole5: elbow(2) }, { axis: "z", label: "link" });
  s.on("3673", elbow(1.5), "z");
  s.part("32524", { hole0: [8, 0, 1], hole5: elbow(1) }, { axis: "z", label: "rocker" });
  s.on("3673", [8, 0, 0.5], "z");
  return built(s);
}
