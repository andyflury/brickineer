// Closed polygons of straight beams in one plane: closure, residual, corners and angles; regular rings on whole hole spacings.
import { LINE_TOLERANCE } from "../dsl/seat.ts";
import { unitLdu } from "../sketch/units.ts";
import { round } from "./holes.ts";
import type { Vec2 } from "./holes.ts";
import { readSpec } from "./spec.ts";

export interface Segment {
  kind: "beam" | "leg"; // beam: a hole spacing; leg: a fixed vector that is not a beam
  length: number; // holes
  heading: number | null; // degrees from +u towards +v; null is free
}

export interface LoopSpec {
  spec: string;
  segments: Segment[];
  at: Vec2; // first corner, holes
  centre: Vec2 | null; // reference for r and theta, holes; null is the corners' mean
  tolerance: number; // LDU
  regular: { n: number; length: number | null; radius: number | null } | null; // holes
}

// Grammar: <segment>... or regular <n> <L | rR>, then [at=x,y] [centre=x,y] [tol=<LDU>], in holes and in order round the loop. A segment is 12, a beam of hole spacing 12 with a free heading, 12@90, one at heading 90, or -12,-12, a fixed leg that is not a beam. at= is the first corner, default 0,0; centre= the point r and theta refer to, default the corners' mean; tol= defaults to LINE_TOLERANCE. regular 8 10 is a ring of spacing 10, regular 8 r13.6 the one of whole spacing that comes nearest to radius 13.6.
export function parseSegments(spec: string): LoopSpec {
  const { words, args, number, option } = readSpec(spec, "segments", ["at", "centre", "tol"]);
  const pair = (text: string, what: string): Vec2 => {
    const c = text.split(",");
    if (c.length !== 2) throw new Error(`segments: ${what} is x,y in holes, got "${text}"`);
    return [number(c[0], what), number(c[1], what)];
  };
  const base = { spec: words.join(" "), at: option<Vec2>("at", pair, [0, 0]), centre: option<Vec2 | null>("centre", pair, null), tolerance: option("tol", number, LINE_TOLERANCE) };
  if (args[0] === "regular") {
    if (args.length !== 3) throw new Error("segments: regular takes a side count and a length or a radius, e.g. regular 8 10 or regular 8 r13.6");
    const n = number(args[1], "side count");
    if (!Number.isInteger(n) || n < 3) throw new Error("segments: a regular ring has a whole number of at least 3 sides");
    const radius = args[2].startsWith("r") ? number(args[2].slice(1), "radius") : null;
    const length = radius === null ? number(args[2], "length") : null;
    if ((radius ?? length)! <= 0) throw new Error(`segments: a ring's length or radius is positive, got "${args[2]}"`);
    return { ...base, segments: [], regular: { n, length, radius } };
  }
  if (args.length < 2) throw new Error("segments: a loop needs at least two segments, e.g. 3 4 5");
  const segments = args.map((a): Segment => {
    if (a.includes(",")) {
      const [x, y] = pair(a, "a fixed leg");
      return { kind: "leg", length: Math.hypot(x, y), heading: (Math.atan2(y, x) * 180) / Math.PI };
    }
    const [l, h] = a.split("@");
    const length = number(l, "a beam length");
    if (length <= 0) throw new Error(`segments: a beam length is positive, got "${a}"`);
    return { kind: "beam", length, heading: h === undefined ? null : number(h, "a heading") };
  });
  return { ...base, segments, regular: null };
}

export interface Corner {
  at: Vec2; // holes
  r: number; // LDU from the centre
  theta: number; // degrees about the centre, from +u towards +v
  sweep: number; // degrees about the centre from the previous corner
  angle: number; // degrees between the two segments meeting here
}

export interface Solution {
  headings: number[]; // degrees, one per segment
  corners: Corner[];
}

export interface LoopResult {
  spec: string;
  closes: boolean;
  residual: number; // LDU, the closing gap of the nearest configuration
  freedom: number; // free headings beyond the two that closure fixes; above 0 the loop flexes
  gauge: boolean; // every heading was free, so the first segment was laid at 0
  centre: Vec2; // holes
  segments: Pick<Segment, "kind" | "length">[];
  solutions: Solution[];
}

const rad = (deg: number): number => (deg * Math.PI) / 180;
const deg = (r: number): number => (r * 180) / Math.PI;
const wrap = (d: number): number => {
  let x = ((d % 360) + 360) % 360;
  if (x > 180) x -= 360;
  return x;
};
const vec = (length: number, heading: number): Vec2 => [length * Math.cos(rad(heading)), length * Math.sin(rad(heading))];

function corners(segments: Segment[], headings: number[], at: Vec2, centre: Vec2 | null): { corners: Corner[]; centre: Vec2 } {
  const pts: Vec2[] = [at];
  for (let i = 0; i < segments.length - 1; i++) {
    const d = vec(segments[i].length, headings[i]);
    pts.push([pts[i][0] + d[0], pts[i][1] + d[1]]);
  }
  const c: Vec2 = centre ?? [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
  const theta = pts.map((p) => deg(Math.atan2(p[1] - c[1], p[0] - c[0])));
  const n = segments.length;
  return {
    centre: [round(c[0]), round(c[1])],
    corners: pts.map((p, i) => ({
      at: [round(p[0]), round(p[1])],
      r: round(Math.hypot(p[0] - c[0], p[1] - c[1]) * unitLdu(), 2),
      theta: round(theta[i], 2),
      sweep: round(wrap(theta[i] - theta[(i + n - 1) % n]), 2),
      angle: round(180 - Math.abs(wrap(headings[i] - headings[(i + n - 1) % n])), 2),
    })),
  };
}

function solveRegular(spec: LoopSpec): LoopResult {
  const { n, length, radius } = spec.regular!;
  const chord = 2 * Math.sin(Math.PI / n);
  const best = length ?? Math.max(1, Math.ceil(radius! * chord - 0.5)); // the nearest whole spacing, of two as near the smaller
  const segments: Segment[] = Array.from({ length: n }, (_, i) => ({ kind: "beam", length: best, heading: (360 * i) / n }));
  return fromHeadings(spec, segments, [segments.map((s) => s.heading!)], 0, false, 0);
}

function fromHeadings(spec: LoopSpec, segments: Segment[], solutions: number[][], residual: number, gauge: boolean, freedom: number): LoopResult {
  const solved = solutions.map((h) => ({ headings: h.map((x) => round(wrap(x), 2)), ...corners(segments, h, spec.at, spec.centre) }));
  const centre = solved[0]?.centre ?? spec.centre ?? spec.at;
  return {
    spec: spec.spec,
    closes: residual <= spec.tolerance,
    residual: round(residual, 3),
    freedom,
    gauge,
    centre,
    segments: segments.map((s) => ({ kind: s.kind, length: round(s.length) })),
    solutions: solved.map(({ headings, corners: c }) => ({ headings, corners: c })),
  };
}

// Up to two free headings are solved, both mirror solutions; with every heading free the first segment lies at 0.
export function solveLoop(spec: LoopSpec): LoopResult {
  if (spec.regular) return solveRegular(spec);
  const segments = spec.segments.map((s) => ({ ...s }));
  const gauge = segments.every((s) => s.heading === null);
  if (gauge) segments[0].heading = 0;
  const free = segments.flatMap((s, i) => (s.heading === null ? [i] : []));
  const fixed = segments.reduce<Vec2>((sum, s) => {
    if (s.heading === null) return sum;
    const d = vec(s.length, s.heading);
    return [sum[0] + d[0], sum[1] + d[1]];
  }, [0, 0]);
  const target: Vec2 = [-fixed[0], -fixed[1]]; // the free segments must sum to this
  const gap = Math.hypot(target[0], target[1]);
  const headingsWith = (values: number[]): number[] => segments.map((s, i) => s.heading ?? values[free.indexOf(i)]);
  if (free.length === 0) return fromHeadings(spec, segments, [headingsWith([])], gap * unitLdu(), gauge, 0);
  if (free.length === 1) {
    const l = segments[free[0]].length;
    return fromHeadings(spec, segments, [headingsWith([deg(Math.atan2(target[1], target[0]))])], Math.abs(gap - l) * unitLdu(), gauge, 0);
  }
  if (free.length > 2) {
    const lengths = free.map((i) => segments[i].length);
    const longest = Math.max(gap, ...lengths);
    const reach = gap + lengths.reduce((a, b) => a + b, 0) - longest;
    return fromHeadings(spec, segments, [], Math.max(0, longest - reach) * unitLdu(), gauge, free.length - 2);
  }
  // Two free beams a and b: a triangle on the gap, two mirror solutions.
  const a = segments[free[0]].length;
  const b = segments[free[1]].length;
  const phi = deg(Math.atan2(target[1], target[0]));
  const residual = Math.max(0, gap - (a + b), Math.abs(a - b) - gap) * unitLdu();
  if (gap < 1e-9) return fromHeadings(spec, segments, [], residual, gauge, Math.abs(a - b) * unitLdu() <= spec.tolerance ? 1 : 0);
  const cosAlpha = Math.max(-1, Math.min(1, (a * a + gap * gap - b * b) / (2 * a * gap)));
  const alpha = deg(Math.acos(cosAlpha));
  const solutions = (alpha < 1e-6 || alpha > 180 - 1e-6 ? [alpha] : [alpha, -alpha]).map((sign) => {
    const h1 = phi + sign;
    const d1 = vec(a, h1);
    const h2 = deg(Math.atan2(target[1] - d1[1], target[0] - d1[0]));
    return headingsWith([h1, h2]);
  });
  return fromHeadings(spec, segments, solutions, residual, gauge, 0);
}

const fmt = (v: Vec2): string => `(${v[0]}, ${v[1]})`;

export function loopSummary(r: LoopResult): string {
  const lines: string[] = [];
  const state = r.freedom > 0 ? `flexes with ${r.freedom} degree${r.freedom === 1 ? "" : "s"} of freedom; ${r.closes ? "can close" : `cannot close, short by ${r.residual} LDU`}` : r.closes ? `closes, residual ${r.residual} LDU` : `does not close, residual ${r.residual} LDU`;
  lines.push(`loop "${r.spec}": ${state}`);
  if (r.gauge) lines.push("  all headings free: the first segment is laid at 0 degrees");
  r.solutions.forEach((s, k) => {
    if (r.solutions.length > 1) lines.push(`  solution ${k + 1}:`);
    s.corners.forEach((c, i) => {
      lines.push(`    corner ${i} at ${fmt(c.at)} holes, r ${c.r} LDU, theta ${c.theta}, sweep ${c.sweep}, angle ${c.angle}; then ${r.segments[i].kind} ${r.segments[i].length} at ${s.headings[i]}`);
    });
  });
  lines.push(`  centre ${fmt(r.centre)} holes`);
  return lines.join("\n");
}
