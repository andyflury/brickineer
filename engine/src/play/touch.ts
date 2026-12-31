// What parts touch with in a playable copy: a plain box or cylinder each, and one box for each straight run of holes of a beam that bends.
import type { CatalogConnector, CatalogPart } from "../catalog/types.ts";
import { boundsOf, meshOf } from "../catalog/voxels.ts";
import type { Bounds } from "../catalog/voxels.ts";
import type { Box } from "../checks/overlap.ts";
import { isBore, isShaftEnd } from "../dsl/compat.ts";
import { worldPoint } from "../dsl/placement.ts";
import type { Placement } from "../dsl/placement.ts";
import { addVec, cross, dot, length, movePoint, mulVec, PARALLEL, scaleVec, subVec } from "../math.ts";
import type { RigidMove, Vec3 } from "../math.ts";
import { unitLdu } from "../sketch/units.ts";

// LDU, in the axes of a part or of the world. LDraw's y points down.
export interface Solid {
  round: boolean; // a cylinder, along the last of its axes
  centre: Vec3;
  axes: [Vec3, Vec3, Vec3]; // right-handed, unit
  half: Vec3; // half its size along each
}

const ROUND = 0.9; // share of its largest radius that a round part reaches towards all four sides
const NEXT = 0.6; // LDU by which the next hole of a run may lie elsewhere
const RUN_SLACK = 2; // LDU by which a beam may stand out of the boxes of its runs

const [X, Y, Z]: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
export const UPRIGHT: Solid["axes"] = [X, Z, [0, -1, 0]]; // the page's own: the last one points up
const AXES = [[Y, Z, X], UPRIGHT, [X, Y, Z]] as const; // of a solid whose last axis runs along the part's x, y or z
const across = (i: number): number[] => [0, 1, 2].filter((k) => k !== i);
const size = ([a, b, c]: Solid["axes"], v: Vec3): Vec3 => [a, b, c].map((axis) => Math.abs(dot(axis, v))) as Vec3;

export function boxOf({ min, max }: Bounds): Solid {
  return { round: false, centre: scaleVec(addVec(min, max), 0.5), axes: UPRIGHT, half: size(UPRIGHT, scaleVec(subVec(max, min), 0.5)) };
}

// Those of these connectors of the part that run along its x, y or z, with which of the three.
const alongAxes = (part: CatalogPart, which: (c: CatalogConnector) => boolean): { i: number; at: Vec3 }[] => part.connectors.filter(which).flatMap(({ mid, axis }) => {
  const i = axis.findIndex((v) => Math.abs(v) > PARALLEL);
  return i < 0 ? [] : [{ i, at: mid }];
});

// The cylinder of a part that is round about its axle or bore, or null.
function cylinderOf(part: CatalogPart, triangles: number[], { min, max }: Bounds): Solid | null {
  for (const { i, at } of alongAxes(part, (c) => isShaftEnd(c) || isBore(c))) {
    const [u, v] = across(i);
    let widest = 0;
    for (let t = 0; t < triangles.length; t += 3) widest = Math.max(widest, Math.hypot(triangles[t + u] - at[u], triangles[t + v] - at[v]));
    if (![u, v].every((k) => Math.min(max[k] - at[k], at[k] - min[k]) >= ROUND * widest)) continue;
    const centre: Vec3 = [...at];
    centre[i] = (min[i] + max[i]) / 2;
    return { round: true, centre, axes: [...AXES[i]], half: [widest, widest, (max[i] - min[i]) / 2] };
  }
  return null;
}

// The first and the last hole of each straight run of a beam, two holes at least.
function runsOf(holes: Vec3[]): [Vec3, Vec3][] {
  const holeAt = (q: Vec3): Vec3 | undefined => holes.find((h) => length(subVec(h, q)) <= NEXT);
  const pitch = unitLdu(); // between two holes of a beam
  return holes.flatMap((first, k) => holes.flatMap((second): [Vec3, Vec3][] => {
    const step = subVec(second, first);
    if (Math.abs(length(step) - pitch) > NEXT || holeAt(subVec(first, step))) return [];
    let last = second;
    for (let next = holeAt(addVec(last, step)); next; next = holeAt(addVec(last, step))) last = next;
    return k < holes.indexOf(last) ? [[first, last]] : []; // each run once, not from its other end too
  }));
}

// A box for each straight run of holes of a beam that bends, or null for a part that is none.
function bentOf(part: CatalogPart, triangles: number[], bounds: Bounds): Solid[] | null {
  const { min, max } = bounds;
  for (const [i, holes] of Map.groupBy(alongAxes(part, isBore), (h) => h.i)) {
    const runs = runsOf(holes.map((h) => h.at));
    if (runs.length < 2) continue;
    const edge = Math.min(...holes.flatMap(({ at }) => across(i).flatMap((k) => [at[k] - min[k], max[k] - at[k]]))); // from a hole to the side of the beam
    const boxes = runs.map(([first, last]): Solid => {
      const centre = scaleVec(addVec(first, last), 0.5);
      centre[i] = (min[i] + max[i]) / 2;
      const long = length(subVec(last, first));
      const run = scaleVec(subVec(last, first), 1 / long);
      return { round: false, centre, axes: [run, cross(AXES[i][2], run), AXES[i][2]], half: [long / 2 + edge, edge, (max[i] - min[i]) / 2] };
    });
    const holds = ({ centre, axes, half }: Solid, q: Vec3): boolean => axes.every((axis, k) => Math.abs(dot(axis, subVec(q, centre))) <= half[k] + RUN_SLACK);
    // The corners of a triangle of the mesh and the middles of its sides.
    const isCovered = (t: number): boolean => {
      const [a, b, c] = [0, 3, 6].map((k): Vec3 => [triangles[t + k], triangles[t + k + 1], triangles[t + k + 2]]);
      return [a, b, c, ...[[a, b], [b, c], [c, a]].map(([p, q]) => scaleVec(addVec(p, q), 0.5))].every((q) => boxes.some((s) => holds(s, q)));
    };
    let t = 0;
    while (t < triangles.length && isCovered(t)) t += 9;
    if (t >= triangles.length) return boxes;
  }
  return null;
}

// The shapes a part touches with, in its own axes.
export function standInsOf(part: CatalogPart): Solid[] {
  const mesh = meshOf(part);
  const round = cylinderOf(part, mesh.triangles, mesh);
  return round ? [round] : (bentOf(part, mesh.triangles, mesh) ?? [boxOf(mesh)]);
}

// The box of a part's mesh where the part stands.
export function standingBox(part: CatalogPart, at: Placement): Solid {
  return placedAt(boxOf(boundsOf(part)), at);
}

export const placedAt = (s: Solid, at: Placement): Solid => ({ ...s, centre: worldPoint(at, s.centre), axes: s.axes.map((v) => mulVec(at.rotation, v)) as Solid["axes"] });
export const movedBy = (s: Solid, m: RigidMove): Solid => ({ ...s, centre: movePoint(m, s.centre), axes: s.axes.map((v) => mulVec(m.rotation, v)) as Solid["axes"] });

// How far a solid reaches from its centre in a direction.
function reach({ round, axes, half }: Solid, way: Vec3): number {
  const [a, b, c] = size(axes, way);
  return round ? half[2] * c + half[0] * Math.sqrt(Math.max(0, 1 - c * c)) : half[0] * a + half[1] * b + half[2] * c;
}

// The box round a solid.
export function around(s: Solid): Box {
  const half = [X, Y, Z].map((way) => reach(s, way)) as Vec3;
  return { min: subVec(s.centre, half), max: addVec(s.centre, half) };
}

// The world y of its lowest point.
export const bottomOf = (s: Solid): number => s.centre[1] + reach(s, Y);

// The points a solid comes down on: the corners of a box, the lowest point of either end of a cylinder.
export function lowPoints({ round, centre, axes, half }: Solid): Vec3[] {
  const [a, b, c] = axes.map((v, i) => scaleVec(v, half[i]));
  if (!round) return [1, -1].flatMap((i) => [1, -1].flatMap((j) => [1, -1].map((k) => addVec(centre, addVec(scaleVec(a, i), addVec(scaleVec(b, j), scaleVec(c, k)))))));
  const down = subVec(Y, scaleVec(axes[2], axes[2][1])); // square to the cylinder
  const rim = length(down) < 1e-6 ? down : scaleVec(down, half[0] / length(down));
  return [1, -1].map((k) => addVec(centre, addVec(scaleVec(c, k), rim)));
}

// Whether a solid is at least `by` away from a way: another one at its places one after the other, and all between them. False where only a point of an edge tells the two apart.
export function isClear(s: Solid, way: Solid[], by: number): boolean {
  const [first] = way;
  const apart = (n: Vec3): boolean => {
    const at = dot(s.centre, n);
    const own = reach(s, n);
    const spans = way.map((w) => [dot(w.centre, n) - reach(w, n), dot(w.centre, n) + reach(w, n)]);
    return Math.min(...spans.map(([low]) => low)) - at - own >= by || at - own - Math.max(...spans.map(([, high]) => high)) >= by;
  };
  if ([...s.axes, ...first.axes].some(apart)) return true;
  return s.axes.some((a) => first.axes.some((b) => {
    const n = cross(a, b);
    return length(n) > 1e-3 && apart(scaleVec(n, 1 / length(n)));
  }));
}
