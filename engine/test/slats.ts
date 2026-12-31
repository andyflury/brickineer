// Builds a model of the test-kit's parts for a test.
import assert from "node:assert/strict";
import { ModelView } from "../src/checks/view.ts";
import { toModelJson } from "../src/dsl/export.ts";
import type { Model } from "../src/dsl/model.ts";
import { Sketch } from "../src/sketch/sketch.ts";

// The model that `draw` draws in one step, which has to be without a fault.
export function modelOf(draw: (s: Sketch) => void): Model {
  const s = new Sketch("slats");
  draw(s);
  s.step("");
  const model = s.build();
  assert.deepEqual(model.faults, []);
  return model;
}

export const viewOf = (draw: (s: Sketch) => void): ModelView => new ModelView(toModelJson(modelOf(draw)));
