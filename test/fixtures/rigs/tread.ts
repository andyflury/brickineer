// An arm that a hand turns inside a tread, whose upper and lower run it meets. It is drawn level, clear of both.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { Sketch } from "../../../engine/src/sketch/sketch.ts";
import { built } from "../models.ts";

// A tread round two sprockets whose axles turn in the holes at `rear` and `front` of a beam along x at the origin, in front of it or, for `side` -1, behind it. `axis`: "-z" lays the first link below the rear sprocket and not above it.
export function treadOn(s: Sketch, rear: number, front: number, { side = 1, axis = "z" }: { side?: 1 | -1; axis?: "z" | "-z" } = {}): void {
  for (const x of [rear, front]) {
    s.on("3705", [x, 0, 1.5 * side], "z", { label: "sprocket axle" });
    s.on("57519", [x, 0, 2.5 * side], "z", { label: "sprocket" });
  }
  s.tread([rear, 0, 2.5 * side], [front, 0, 2.5 * side], { axis, label: "tread" });
}

export function armInTread(): Model {
  const s = new Sketch("arm in a tread", { stepLimit: null });
  s.beam("32278", [-7, 0, 0], "+x", { axis: "z", label: "frame" });
  s.on("3705", [0, 0, 1.5], "z", { label: "arm axle" });
  s.beam("6632", [0, 0, 2.5], "+x", { axis: "z", label: "arm", function: "Turn" });
  treadOn(s, -6, 6);
  return built(s);
}
