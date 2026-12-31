// Findings and reports: the machine-readable output of every check.
import { kit } from "../kit.ts";
import type { Vec3 } from "../math.ts";
import type { InventoryData } from "./inventory.ts";
import type { MotionReport } from "./motion.ts";
import type { StabilityData } from "./stability.ts";

export type Severity = "error" | "warning" | "info"; // info carries a result, never a fault

export interface PartRef {
  id: string; // part key in model.json
  part: string; // BrickLink ID
  connector?: string;
}

export interface Finding {
  severity: Severity;
  code: string;
  message: string;
  parts: PartRef[];
  fix: string; // one line
  location?: Vec3; // world LDU
  volume?: number; // LDU^3
}

export interface CheckReport<D = unknown> {
  check: string;
  errors: number;
  warnings: number;
  findings: Finding[];
  data: D;
}

// A world place as a finding gives it, to a tenth of an LDU.
export const placeOf = (v: Vec3): Vec3 => v.map((c) => Math.round(c * 10) / 10) as Vec3;

// A place or a move in LDU as text in studs: x to the right, y up, z to the front.
export const studsText = (v: Vec3): string => `(${[v[0], -v[1], -v[2]].map((c) => Math.round(c * (1000 / kit().grid.unit)) / 1000 || 0).join(", ")})`;

export const CHECKS = ["inventory", "connection", "collision", "kinematics", "structure", "stability"] as const;
export type CheckName = (typeof CHECKS)[number];

// The data of the checks whose data others read.
interface CheckData {
  inventory: InventoryData;
  kinematics: MotionReport;
  stability: StabilityData;
}

// What a check of a report says besides its findings; undefined where that check did not run.
export const dataOf = <C extends keyof CheckData>({ checks }: Pick<Report, "checks">, check: C): CheckData[C] | undefined => checks.find((c) => c.check === check)?.data as CheckData[C] | undefined;

export interface Report {
  model: string;
  bare?: true; // the build without its covers
  pose?: string; // the pose a model module exports, absent for its default build
  ok: boolean;
  errors: number;
  warnings: number;
  checks: CheckReport[];
  catalogSnapshot?: number | null; // the library's catalog snapshot the checked catalog was built from
}

export function checkReport<D>(check: string, findings: Finding[], data: D): CheckReport<D> {
  return {
    check,
    errors: findings.filter((f) => f.severity === "error").length,
    warnings: findings.filter((f) => f.severity === "warning").length,
    findings,
    data,
  };
}

export const fullReport = (model: string, checks: CheckReport[]): Report => ({ model, ...totals(checks) });

// Checks with their verdict: ok without an error in any of them.
export function totals(checks: CheckReport[]): Pick<Report, "ok" | "errors" | "warnings" | "checks"> {
  const errors = checks.reduce((n, c) => n + c.errors, 0);
  return { ok: errors === 0, errors, warnings: checks.reduce((n, c) => n + c.warnings, 0), checks };
}
