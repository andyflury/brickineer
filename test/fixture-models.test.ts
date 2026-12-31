// What each model of the test workspace writes and what its checks say, as recorded.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runChecks } from "../engine/src/checks/run.ts";
import type { ModelModule } from "../engine/src/checks/run.ts";
import { ModelView } from "../engine/src/checks/view.ts";
import { toModelJson } from "../engine/src/dsl/export.ts";
import { toMpd } from "../engine/src/dsl/ldraw-output.ts";
import type { Model } from "../engine/src/dsl/model.ts";
import { APP } from "../engine/src/paths.ts";
import { FIXTURE_WORKSPACE, NO_GEOMETRY } from "./fixtures/workspace.ts";

type Findings = Record<string, object[]>; // of the default build by the model's name, of a pose by `<model>-<pose>`

// Findings as a multiset: a build's are the same ones in any order.
const multiset = (findings: object[]): string[] => findings.map((f) => JSON.stringify(f)).sort();

// Compares the findings of a model's default build and every pose with the recorded ones, and returns the builds' keys.
function keepsFindings(name: string, module: ModelModule, recorded: Findings): string[] {
  const builds: [string, () => Model][] = [[name, module.default], ...Object.entries(module.poses ?? {}).map(([pose, build]): [string, () => Model] => [`${name}-${pose}`, build])];
  const views = builds.map(([, build]) => new ModelView(toModelJson(build())));
  for (const [k, [key]] of builds.entries()) {
    const findings = runChecks(views[k].json, { builds: views }).checks.flatMap((c) => c.findings.map((f) => ({ check: c.check, severity: f.severity, code: f.code, message: f.message })));
    assert.deepEqual(multiset(findings), multiset(recorded[key]), key);
  }
  return builds.map(([key]) => key);
}

test("each fixture model writes its recorded .mpd and keeps its recorded findings", { skip: NO_GEOMETRY }, async () => {
  const recorded = JSON.parse(readFileSync(join(APP, "test/fixtures/fixture-model-record.json"), "utf8")) as Record<string, { mpd: string; findings: Findings }>; // `mpd`: the SHA-256 of toMpd
  assert.deepEqual(readdirSync(FIXTURE_WORKSPACE.modelsDir).sort(), Object.keys(recorded).sort());
  for (const [name, { mpd, findings }] of Object.entries(recorded)) {
    const module = (await import(join(FIXTURE_WORKSPACE.modelsDir, name, "model.ts"))) as ModelModule;
    assert.equal(createHash("sha256").update(toMpd(module.default())).digest("hex"), mpd, name);
    assert.deepEqual(keepsFindings(name, module, findings).sort(), Object.keys(findings).sort(), name);
  }
});
