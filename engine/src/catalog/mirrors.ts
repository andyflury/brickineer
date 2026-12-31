// Finds the parts that are each other's mirror image, such as the left and the right half of a fairing, by the shapes LDraw draws.
import { cross, dot, MAIN_DIRECTIONS, mulVec } from "../math.ts";
import type { Mat3, Vec3 } from "../math.ts";
import { forEachTriangle } from "./geometry.ts";
import type { Library } from "./ldraw.ts";
import type { CatalogPart } from "./types.ts";

const SAME_SIZE = 3; // LDU between two sides of a box that count as one length
const CELL = 2; // LDU; two corners in one cell or in cells side by side lie on each other
const MIRRORED = 0.97; // share of the corners that lie on the other shape, both ways, from which on it is a mirror image

const REFLECTIONS = MAIN_DIRECTIONS.flatMap((x) => MAIN_DIRECTIONS.filter((y) => dot(x, y) === 0).map((y): Mat3 => [...x, ...y, ...cross(y, x)])); // the 24 that lay a box along the axes

const SPAN = 2048; // cells along an axis, more than any part has
const cellOf = (v: Vec3, dx = 0, dy = 0, dz = 0): number => ((Math.floor(v[0] / CELL) + dx) * SPAN + Math.floor(v[1] / CELL) + dy) * SPAN + Math.floor(v[2] / CELL) + dz;

interface Shape {
  size: Vec3; // of its box, LDU
  corners: Vec3[]; // of its triangles, from the middle of the box, to whole LDU, each once
  near: Set<number>; // the cells that hold a corner, and those round them
}

function shapeOf(part: CatalogPart, library: Library): Shape {
  const all: Vec3[] = [];
  for (const file of part.ldraw) forEachTriangle(library, `${file}.dat`, (a, b, c) => all.push(a, b, c), part.flexible);
  const [low, high]: [Vec3, Vec3] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  for (const v of all) for (let k = 0; k < 3; k += 1) {
    if (v[k] < low[k]) low[k] = v[k];
    if (v[k] > high[k]) high[k] = v[k];
  }
  const own = (v: Vec3): Vec3 => v.map((x, k) => Math.round(x - (low[k] + high[k]) / 2)) as Vec3;
  const corners = [...new Map(all.map((v) => own(v)).map((v) => [v.join(), v])).values()];
  const near = new Set<number>();
  for (const v of corners) for (let x = -1; x <= 1; x += 1) for (let y = -1; y <= 1; y += 1) for (let z = -1; z <= 1; z += 1) near.add(cellOf(v, x, y, z));
  return { size: high.map((h, k) => h - low[k]) as Vec3, corners, near };
}

const sameSize = (a: number[], b: number[]): boolean => a.every((v, k) => Math.abs(v - b[k]) <= SAME_SIZE);
const ordered = (v: Vec3): number[] => [...v].sort((a, b) => a - b);

// The share of a's corners that lie on b, in the best of the reflections that lay a's box on b's.
function share(a: Shape, b: Shape): number {
  let best = 0;
  for (const reflection of REFLECTIONS) {
    if (!sameSize(mulVec(reflection, a.size).map(Math.abs), b.size)) continue;
    best = Math.max(best, a.corners.filter((v) => b.near.has(cellOf(mulVec(reflection, v)))).length);
  }
  return best / Math.max(a.corners.length, 1);
}
const areMirrored = (a: Shape, b: Shape): boolean => Math.min(share(a, b), share(b, a)) >= MIRRORED;

// For each part that is no mirror image of itself and whose mirror image is another of the parts, that part's id. Two such parts have as many connectors of each type and boxes of one size, and each lies on the other's reflection. A part is in one pair, that of the first by id, in whatever order the parts are given.
export function mirrorPartners(parts: CatalogPart[], library: Library): Map<string, string> {
  const partners = new Map<string, string>();
  for (const alike of Map.groupBy([...parts].sort((p, q) => (p.id < q.id ? -1 : 1)), (p) => p.connectors.map((c) => c.type).sort().join()).values()) {
    if (alike.length < 2) continue;
    const shapes = alike.map((part) => ({ id: part.id, shape: shapeOf(part, library) }));
    const symmetric = new Map<Shape, boolean>();
    const isOwn = (s: Shape): boolean => symmetric.get(s) ?? symmetric.set(s, areMirrored(s, s)).get(s)!;
    for (const [n, { id: a, shape: one }] of shapes.entries()) for (const { id: b, shape: other } of shapes.slice(n + 1)) {
      if (partners.has(a) || partners.has(b) || !sameSize(ordered(one.size), ordered(other.size)) || isOwn(one) || isOwn(other)) continue;
      if (areMirrored(one, other)) partners.set(a, b).set(b, a);
    }
  }
  return partners;
}
