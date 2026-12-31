// Hole pattern search: catalog parts whose holes on one axis contain a pattern, under rotation, translation and mirroring in that plane.
import type { CatalogPart } from "../catalog/types.ts";
import type { PartLimit } from "../checks/inventory.ts";
import { LINE_TOLERANCE } from "../dsl/seat.ts";
import type { Vec3 } from "../math.ts";
import { unitLdu } from "../sketch/units.ts";
import { apart, partHoles, round } from "./holes.ts";
import type { HolePoint, Vec2 } from "./holes.ts";
import { readSpec } from "./spec.ts";

export type HoleKind = "pin" | "axle" | "any";

export interface PatternPoint {
  at: Vec2; // LDU
  kind: HoleKind;
}

export interface Pattern {
  spec: string;
  shape: "square" | "rect" | "ring" | "points";
  ring?: { n: number; radius: number | null }; // radius in LDU; null means any
  holes: HoleKind; // kind of the pattern's holes unless a point names its own
  centre: HoleKind | null;
  points: PatternPoint[]; // origin (0, 0) is the centre for square, rect and ring
  tolerance: number; // LDU
}

const KINDS: readonly HoleKind[] = ["pin", "axle", "any"];

function kind(text: string, what: string): HoleKind {
  if (!KINDS.includes(text as HoleKind)) throw new Error(`pattern: ${what} must be pin, axle or any, got "${text}"`);
  return text as HoleKind;
}

const ringPoints = (n: number, radius: number, k: HoleKind): PatternPoint[] =>
  Array.from({ length: n }, (_, i) => ({ at: [radius * Math.cos((2 * Math.PI * i) / n), radius * Math.sin((2 * Math.PI * i) / n)] as Vec2, kind: k }));

// Grammar: <shape> <arguments> [holes=pin|axle|any] [centre=pin|axle|any] [tol=<LDU>]; see USAGE in bin/brickineer.ts.
export function parsePattern(spec: string): Pattern {
  const { words, args: [, ...args], number, option } = readSpec(spec, "pattern", ["holes", "centre", "tol"]);
  const [shape] = words;
  const holes = option("holes", kind, "any");
  const centre = option<HoleKind | null>("centre", kind, null);
  const tolerance = option("tol", number, LINE_TOLERANCE);
  let points: PatternPoint[];
  let ring: Pattern["ring"];
  if (shape === "square" || shape === "rect") {
    const size = shape === "square" ? (args.length === 1 ? [args[0], args[0]] : []) : (args.length === 1 ? args[0].split("x") : []);
    if (size.length !== 2) throw new Error(shape === "square" ? "pattern: square takes one side length in holes, e.g. square 2" : "pattern: rect takes <a>x<b> in holes, e.g. rect 2x4");
    const [a, b] = size.map((s) => number(s, "side") * unitLdu() / 2);
    points = [[-a, -b], [a, -b], [a, b], [-a, b]].map((at) => ({ at: at as Vec2, kind: holes }));
  } else if (shape === "ring") {
    if (args.length < 1 || args.length > 2) throw new Error("pattern: ring takes a count and an optional radius, e.g. ring 4 r1.581");
    const n = number(args[0], "ring count");
    if (!Number.isInteger(n) || n < 2) throw new Error("pattern: ring count must be a whole number of at least 2");
    if (args[1] !== undefined && !args[1].startsWith("r")) throw new Error(`pattern: ring radius is written r<holes>, e.g. r1.581, got "${args[1]}"`);
    const radius = args[1] === undefined ? null : number(args[1].slice(1), "ring radius") * unitLdu();
    ring = { n, radius };
    points = radius === null ? [] : ringPoints(n, radius, holes);
  } else if (shape === "points") {
    if (args.length === 0) throw new Error("pattern: points takes x,y pairs in holes, e.g. points 0,0 2,0 1,1:axle");
    points = args.map((a) => {
      const [xy, k] = a.split(":");
      const c = xy.split(",");
      if (c.length !== 2) throw new Error(`pattern: a point is x,y in holes, got "${a}"`);
      return { at: [number(c[0], "x") * unitLdu(), number(c[1], "y") * unitLdu()] as Vec2, kind: k === undefined ? holes : kind(k, `point ${a}`) };
    });
  } else {
    throw new Error(`pattern: shape must be square, rect, ring or points, got "${shape ?? ""}"`);
  }
  if (centre !== null && shape === "points") throw new Error("pattern: centre= applies to square, rect and ring; give points a point with :axle or :pin instead");
  if (centre !== null && ring?.radius !== null) points.push({ at: [0, 0], kind: centre });
  return { spec: words.join(" "), shape, ring, holes, centre, points, tolerance };
}

export interface PatternPlacement {
  holes: string[]; // one per pattern point, in pattern order
  origin: Vec2; // where the pattern's (0, 0) lands, in holes; the centre of square, rect and ring
  rotation: number; // degrees
  mirrored: boolean;
  radius?: number; // holes, for a ring
}

const fits = (k: HoleKind, type: HolePoint["type"]): boolean => k === "any" || (k === "pin" ? type === "pin-hole" : type === "axle-hole");

// Every placement of the points on distinct holes, one per set of holes.
export function placements(points: PatternPoint[], holes: HolePoint[], tolerance: number): PatternPlacement[] {
  const found = new Map<string, PatternPlacement>();
  if (points.length === 0) return [];
  const p0 = points[0];
  const far = points.reduce((best, p, i) => (apart(p.at, p0.at) > apart(points[best].at, p0.at) ? i : best), 0);
  for (const mirrored of [false, true]) {
    const pts = points.map((p) => ({ ...p, at: (mirrored ? [p.at[0], -p.at[1]] : p.at) as Vec2 }));
    const a = pts[0];
    const b = pts[far];
    const d = apart(a.at, b.at);
    for (const ha of holes) {
      if (!fits(a.kind, ha.type)) continue;
      for (const hb of far === 0 ? [ha] : holes) {
        if (far !== 0 && (hb === ha || !fits(b.kind, hb.type) || Math.abs(apart(ha.at, hb.at) - d) > 2 * tolerance)) continue;
        const angle = far === 0 ? 0 : Math.atan2(hb.at[1] - ha.at[1], hb.at[0] - ha.at[0]) - Math.atan2(b.at[1] - a.at[1], b.at[0] - a.at[0]);
        const c = Math.cos(angle);
        const s = Math.sin(angle);
        const map = (p: Vec2): Vec2 => [ha.at[0] + c * (p[0] - a.at[0]) - s * (p[1] - a.at[1]), ha.at[1] + s * (p[0] - a.at[0]) + c * (p[1] - a.at[1])];
        const used: HolePoint[] = [];
        for (const p of pts) {
          const target = map(p.at);
          const hit = holes.find((h) => !used.includes(h) && fits(p.kind, h.type) && apart(h.at, target) <= tolerance);
          if (!hit) break;
          used.push(hit);
        }
        if (used.length !== pts.length) continue;
        const key = used.map((h) => h.name).sort().join(" ");
        if (found.has(key)) continue;
        const origin = map([0, 0]);
        let rotation = round((angle * 180) / Math.PI, 2) % 360;
        if (rotation < 0) rotation += 360;
        found.set(key, { holes: used.map((h) => h.name), origin: [round(origin[0] / unitLdu()), round(origin[1] / unitLdu())], rotation: round(rotation, 2), mirrored });
      }
    }
  }
  return [...found.values()];
}

// Ring placements at every radius the holes allow, or at the given one.
function ringPlacements(pattern: Pattern, holes: HolePoint[]): PatternPlacement[] {
  const { n, radius } = pattern.ring!;
  const radii = new Set<number>();
  if (radius !== null) radii.add(radius);
  else {
    for (const a of holes) for (const b of holes) if (a !== b) radii.add(Math.round((apart(a.at, b.at) / (2 * Math.sin(Math.PI / n))) * 100) / 100);
  }
  const found = new Map<string, PatternPlacement>();
  for (const r of [...radii].sort((x, y) => x - y)) {
    const points = ringPoints(n, r, pattern.holes);
    if (pattern.centre !== null) points.push({ at: [0, 0], kind: pattern.centre });
    for (const p of placements(points, holes, pattern.tolerance)) {
      const key = [...p.holes].sort().join(" ");
      if (!found.has(key)) found.set(key, { ...p, radius: round(r / unitLdu()) });
    }
  }
  return [...found.values()];
}

export interface PatternMatch {
  part: string;
  name: string;
  owned: number;
  estimate: boolean;
  limit: number;
  axis: Vec3;
  plane: [string, string];
  placements: number;
  examples: PatternPlacement[];
}

const EXAMPLES = 4;

export function findPattern(pattern: Pattern, parts: Iterable<CatalogPart>, limitOf: (p: CatalogPart) => PartLimit): PatternMatch[] {
  const matches: PatternMatch[] = [];
  for (const part of parts) {
    for (const { axis, plane, holes } of partHoles(part)) {
      if (holes.length < pattern.points.length) continue;
      const found = pattern.shape === "ring" ? ringPlacements(pattern, holes) : placements(pattern.points, holes, pattern.tolerance);
      if (found.length === 0) continue;
      const { owned, estimate, limit } = limitOf(part);
      matches.push({ part: part.id, name: part.name, owned, estimate, limit, axis, plane, placements: found.length, examples: found.sort((a, b) => Math.hypot(...a.origin) - Math.hypot(...b.origin) || (a.radius ?? 0) - (b.radius ?? 0)).slice(0, EXAMPLES) });
    }
  }
  return matches.sort((a, b) => Number(b.limit > 0) - Number(a.limit > 0) || a.part.localeCompare(b.part));
}

export function findSummary(pattern: Pattern, matches: PatternMatch[]): string {
  const owned = matches.filter((m) => m.limit > 0);
  const lines = [`pattern "${pattern.spec}": ${matches.length} matches, ${owned.length} usable from the inventory`];
  for (const m of matches) {
    const stock = m.limit > 0 ? `owned ${m.owned}${m.estimate ? " (estimate)" : ""}, limit ${m.limit}` : "not owned";
    lines.push(`  ${m.part} ${m.name}: ${stock}; axis (${m.axis.join(", ")}), ${m.placements} placement${m.placements === 1 ? "" : "s"}`);
    for (const e of m.examples) {
      const ring = e.radius !== undefined ? ` radius ${e.radius}` : "";
      lines.push(`    ${e.holes.join(" ")}  origin (${e.origin.join(", ")})${ring} rotated ${e.rotation}${e.mirrored ? " mirrored" : ""}`);
    }
  }
  return lines.join("\n");
}
