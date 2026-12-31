// The holes of a catalog part for pins and axles, grouped by axis direction and projected on the plane across it.
import type { CatalogPart } from "../catalog/types.ts";
import { cross, dot, unit } from "../math.ts";
import type { Vec3 } from "../math.ts";

export type Vec2 = [number, number];

export interface HolePoint {
  name: string;
  type: "pin-hole" | "axle-hole";
  at: Vec2; // LDU in the plane
}

export interface AxisGroup {
  axis: Vec3; // first non-zero component positive
  plane: [string, string]; // names of the in-plane coordinates
  holes: HolePoint[];
}

const REPEATED = 0.01; // LDU within which two holes of a type are one

export const round = (n: number, digits = 3): number => {
  const k = 10 ** digits;
  const r = Math.round(n * k) / k;
  return r === 0 ? 0 : r;
};

export const apart = (a: Vec2, b: Vec2): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

function canonical(axis: Vec3): Vec3 {
  const a = unit(axis);
  const first = a.find((c) => Math.abs(c) > 1e-6) ?? 1;
  return first < 0 ? [-a[0], -a[1], -a[2]] : a;
}

// In-plane basis: the other two part axes for an axis-aligned direction, else a perpendicular pair.
function basis(axis: Vec3): { plane: [string, string]; u: Vec3; v: Vec3 } {
  const near = (i: number): boolean => Math.abs(Math.abs(axis[i]) - 1) < 1e-6;
  if (near(0)) return { plane: ["y", "z"], u: [0, 1, 0], v: [0, 0, 1] };
  if (near(1)) return { plane: ["x", "z"], u: [1, 0, 0], v: [0, 0, 1] };
  if (near(2)) return { plane: ["x", "y"], u: [1, 0, 0], v: [0, 1, 0] };
  const least = [0, 1, 2].reduce((a, b) => (Math.abs(axis[b]) < Math.abs(axis[a]) ? b : a));
  const e: Vec3 = [0, 0, 0];
  e[least] = 1;
  const u = unit([e[0] - axis[0] * dot(e, axis), e[1] - axis[1] * dot(e, axis), e[2] - axis[2] * dot(e, axis)]);
  return { plane: ["u", "v"], u, v: cross(axis, u) };
}

// The axes of a part's holes, the one with the most holes first, each hole once.
export function partHoles(part: CatalogPart): AxisGroup[] {
  const groups: (AxisGroup & { u: Vec3; v: Vec3 })[] = [];
  for (const { name, type, axis: own, mid } of part.connectors) {
    if (type !== "pin-hole" && type !== "axle-hole") continue;
    const axis = canonical(own);
    let group = groups.find((g) => dot(g.axis, axis) > 0.9999);
    if (!group) groups.push(group = { axis: axis.map((x) => round(x, 6)) as Vec3, ...basis(axis), holes: [] });
    group.holes.push({ name, type, at: [round(dot(mid, group.u)), round(dot(mid, group.v))] });
  }
  return groups.sort((a, b) => b.holes.length - a.holes.length)
    .map(({ axis, plane, holes }) => ({ axis, plane, holes: holes.filter((h, n) => holes.findIndex((o) => o.type === h.type && apart(o.at, h.at) < REPEATED) === n) }));
}
