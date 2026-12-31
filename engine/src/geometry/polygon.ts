// Polygons in a plane.
import type { Vec2 } from "./holes.ts";

// Twice the area of the triangle o, a, b: above 0 where b lies to the left of the way from o to a.
export const crossZ = (o: Vec2, a: Vec2, b: Vec2): number => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);

// The convex hull of points, counter-clockwise, by monotone chain. `slack`: twice the area up to which three corners count as on one line.
export function hull(points: Vec2[], slack = 0): Vec2[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]).filter((p, i, all) => i === 0 || p[0] !== all[i - 1][0] || p[1] !== all[i - 1][1]);
  if (sorted.length < 3) return sorted;
  const half = (list: Vec2[]): Vec2[] => {
    const out: Vec2[] = [];
    for (const p of list) {
      while (out.length > 1 && crossZ(out[out.length - 2], out[out.length - 1], p) <= slack) out.pop();
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return [...half(sorted), ...half(sorted.toReversed())];
}

// How far a point stands from the nearest side of a closed line, below 0 outside it. A line of fewer than 3 corners has no inside.
export function insideBy([x, y]: Vec2, line: Vec2[]): number {
  let [inside, near] = [false, Infinity];
  for (const [i, [x1, y1]] of line.entries()) {
    const [x0, y0] = line.at(i - 1)!;
    const [dx, dy] = [x1 - x0, y1 - y0];
    if (y0 > y !== y1 > y && x < x0 + (dx * (y - y0)) / dy) inside = !inside;
    const along = Math.min(1, Math.max(0, ((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy || 1)));
    near = Math.min(near, Math.hypot(x - x0 - along * dx, y - y0 - along * dy));
  }
  return inside ? near : -near;
}
