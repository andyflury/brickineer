// Walls of beams, for the structure check and the verdict.
import type { Model } from "../../engine/src/dsl/model.ts";
import { Sketch } from "../../engine/src/sketch/sketch.ts";
import type { SketchOptions } from "../../engine/src/sketch/sketch.ts";
import { built } from "./models.ts";

// Upright beams of one kind, `apart` studs from one to the next and each `rise` studs higher than the one before. Those that stand level are pinned to two rails of 13 holes behind them, as far as the rails reach.
export function wall(s: Sketch, id: string, beams: number, { apart = 1, rise = 0 }: { apart?: number; rise?: number } = {}): void {
  for (const y of [1, 3]) s.beam("41239", [1, y, 0], "+z", { axis: "x" });
  for (let n = 0; n < beams; n += 1) {
    s.beam(id, [0, 1 + n * rise, n * apart], "+y", { axis: "x" });
    if (rise === 0 && n * apart < 13) for (const y of [1, 3]) s.on("2780", [0.5, y, n * apart], "x");
  }
}

export function walled(draw: (s: Sketch) => void, options: SketchOptions = { buy: true }): Model {
  const s = new Sketch("walled", { stepLimit: null, ...options });
  draw(s);
  return built(s);
}
