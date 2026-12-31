import assert from "node:assert/strict";
import { toModelJson } from "../../engine/src/dsl/export.ts";
import { runChecks } from "../../engine/src/checks/run.ts";
import { buildTestBeam } from "./test-beam.ts";

export function checkRoundTrip(): void {
  const json = JSON.parse(JSON.stringify(toModelJson(buildTestBeam())));
  assert.deepEqual(json.parts.map((p: { part: string }) => p.part), ["32524", "2780", "2780", "3649", "4519"]);
  assert.equal(json.connections.length, 5);
  assert.equal(json.joints.length, 5);
  assert.deepEqual(json.steps.map((s: { text: string }) => s.text), ["Zwei Pins in den Balken stecken", "Zahnrad auf die Pins setzen", "Achse in die Mitte des Zahnrads stecken"]);
  assert.equal(runChecks(json).ok, true);
}
