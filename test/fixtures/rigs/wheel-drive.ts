// A motor on a two-row frame whose 8 tooth gear drives a wheel the model stands on, or a bare axle for `wheel` null: the first of `gears`, one of 24 teeth, 2 studs under it, a second one of 40 teeth 4 studs beside that. The last of them is on the wheel's axle. `more` draws further parts.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { Sketch } from "../../../engine/src/sketch/sketch.ts";
import { built, pinnedMotor } from "../models.ts";

export function wheelDrive(motor: string, gears: [string] | [string, string], wheel: string | null = "56145c01", more: (s: Sketch) => void = () => {}): Model {
  const s = new Sketch("wheel-drive", { stepLimit: null });
  pinnedMotor(s, motor);
  s.on("3647", [2, 1.5, -1], "z", { label: "pinion" });
  gears.forEach((id, i) => {
    const x = 2 - 4 * i;
    const last = i === gears.length - 1;
    if (last) s.on("3706", [x, -0.5, -2.5], "z", { label: "wheel axle" });
    else s.on("3705", [x, -0.5, -1], "z");
    s.on(id, [x, -0.5, -1], "z", { label: `gear ${i}` });
    if (last && wheel) s.on(wheel, [x, -0.5, -4], "-z", { label: "wheel" });
  });
  more(s);
  return built(s);
}
