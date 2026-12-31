// What a mechanism builds by itself, for the test of its range.
import type { Finding } from "../../engine/src/checks/report.ts";
import { runChecks } from "../../engine/src/checks/run.ts";
import { toModelJson } from "../../engine/src/dsl/export.ts";
import type { Fault } from "../../engine/src/dsl/model.ts";
import { rect, Sketch } from "../../engine/src/sketch/sketch.ts";

// Draws on a ground of two layers of plates, 26 x 26 cells round the origin, and returns the faults of the build and the findings of every check but stability, which belongs to a whole model.
export function alone(draw: (s: Sketch) => void): { faults: Fault[]; findings: Finding[] } {
  const s = new Sketch("alone", { stepLimit: null });
  s.layer(rect(-13, -13, 26, 26), 0, { kind: "plate", layers: 2, label: "ground" });
  draw(s);
  s.step("");
  const model = s.build();
  return { faults: model.faults, findings: runChecks(toModelJson(model)).checks.filter((c) => c.check !== "stability").flatMap((c) => c.findings) };
}
