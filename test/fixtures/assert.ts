// What several tests assert of a number and read of a list of findings. It imports nothing of the kit, so that a test of the engine can use it.
import assert from "node:assert/strict";
import type { Finding } from "../../engine/src/checks/report.ts";

export const near = (value: number, wanted: number, within: number, what = "it"): void => assert.ok(Math.abs(value - wanted) <= within, `${what}: ${value}, not ${wanted} within ${within}`);

// The findings of a severity as texts, each its code and its message.
export const said = (findings: Finding[], severity: Finding["severity"] = "error"): string[] => findings.filter((f) => f.severity === severity).map((f) => `${f.code}: ${f.message}`);
