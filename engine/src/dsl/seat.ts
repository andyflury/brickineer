// The one rule for whether two connectors are seated in each other, and the measures it is made of.
import type { CatalogConnector } from "../catalog/types.ts";
import { cross, dot, length, mulVec, scaleVec, subVec } from "../math.ts";
import type { Vec3 } from "../math.ts";
import { ruleOf } from "./compat.ts";
import type { JointRule } from "./compat.ts";
import { worldPoint } from "./placement.ts";
import type { Placement } from "./placement.ts";

export const AXIS_DEGREES = 1; // between two connectors that count as parallel
export const LINE_TOLERANCE = 0.5; // LDU between the two connector lines, bases or middles, whichever the rule measures them by
export const JOINED_MARGIN = 0.01; // LDU by which a shared length must exceed its limit

export interface WorldConnector {
  c: CatalogConnector;
  base: Vec3;
  mid: Vec3;
  axis: Vec3;
  ref: Vec3;
}

export interface Measure {
  degrees: number; // between the two lines, 0 to 90; as seated between the two directions for a pair measured by its bases, 0 to 180, and 0 for one measured by its middles
  lateral: number; // LDU from b's middle to a's line; as seated between the two bases, or between the two middles, for a pair measured by these
  overlap: number; // LDU of shared length along a's axis, negative for a gap; as seated the shorter length for a pair measured by its middles
}

export function worldConnector(p: Placement, c: CatalogConnector): WorldConnector {
  return { c, base: worldPoint(p, c.base), mid: worldPoint(p, c.mid), axis: mulVec(p.rotation, c.axis), ref: mulVec(p.rotation, c.ref) };
}

const turnOf = (a: WorldConnector, b: WorldConnector): number => (Math.atan2(length(cross(a.axis, b.axis)), dot(a.axis, b.axis)) * 180) / Math.PI;

// How the lines of two connectors lie to each other, whatever their types.
export function lineMeasure(a: WorldConnector, b: WorldConnector): Measure {
  const turn = turnOf(a, b);
  const delta = subVec(b.mid, a.mid);
  const along = dot(delta, a.axis);
  return {
    degrees: Math.min(turn, 180 - turn),
    lateral: length(subVec(delta, scaleVec(a.axis, along))),
    overlap: Math.min(a.c.length / 2, along + b.c.length / 2) - Math.max(-a.c.length / 2, along - b.c.length / 2),
  };
}

function measureBy(rule: JointRule | null, a: WorldConnector, b: WorldConnector): Measure {
  if (rule?.seat === "middle") return { degrees: 0, lateral: length(subVec(b.mid, a.mid)), overlap: Math.min(a.c.length, b.c.length) };
  const lines = lineMeasure(a, b);
  return rule?.seat === "base" ? { ...lines, degrees: turnOf(a, b), lateral: length(subVec(b.base, a.base)) } : lines;
}

// How two connectors are seated in each other, measured as the rule of the pair says, and by their lines where they do not mate.
export const measure = (a: WorldConnector, b: WorldConnector): Measure => measureBy(ruleOf(a.c, b.c), a, b);

// A cross engages its hole only at quarter turns. Why two connectors break that, or null.
export function axleRollFault(a: WorldConnector, b: WorldConnector): string | null {
  if (!ruleOf(a.c, b.c)?.quarter) return null;
  const c = Math.abs(dot(a.ref, b.ref));
  return Math.min(c, 1 - c) > 0.01 ? `axle ${a.c.name} and ${b.c.name} are not at a quarter turn: ref cosine ${c.toFixed(3)}` : null;
}

// Whether two connectors are seated in each other: by their bases or middles, or, measured by their lines, by the length they share as well.
export function joined(a: WorldConnector, b: WorldConnector): boolean {
  const rule = ruleOf(a.c, b.c);
  if (!rule) return false;
  const { degrees, lateral, overlap } = measureBy(rule, a, b);
  if (degrees > AXIS_DEGREES || lateral > LINE_TOLERANCE) return false;
  if (rule.seat !== "line") return true;
  const [male, hole] = a.c.gender === "M" ? [a.c, b.c] : [b.c, a.c];
  return !(rule.sameWay?.(male, hole) && dot(a.axis, b.axis) < 0) && overlap - rule.joined(male, hole) > JOINED_MARGIN;
}
