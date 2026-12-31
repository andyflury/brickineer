// Which of several shapes, given as triangles, is the nearest from the four sides and above.
import type { Placement } from "../dsl/placement.ts";

const POINT = 4; // LDU between two points at which a side is looked at

// Points, three numbers each, moved from a part's frame to where it stands.
export function placedPoints(points: number[], { rotation: r, position }: Placement): Float32Array {
  const out = new Float32Array(points.length);
  for (let i = 0; i < out.length; i += 3) for (let k = 0; k < 3; k += 1) out[i + k] = r[3 * k] * points[i] + r[3 * k + 1] * points[i + 1] + r[3 * k + 2] * points[i + 2] + position[k];
  return out;
}

// For each shape, a list of triangles in LDU, the points at which it is the nearest from the four sides and above.
export function nearestSeen(shapes: Float32Array[]): number[] {
  const seen = shapes.map(() => 0);
  const [low, high] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  for (const c of shapes) for (let i = 0; i < c.length; i += 1) {
    if (c[i] < low[i % 3]) low[i % 3] = c[i];
    if (c[i] > high[i % 3]) high[i % 3] = c[i];
  }
  // LDraw's y points down, so along it only the side of its lower end is looked at.
  for (const [axis, across, up, ...sides] of [[0, 2, 1, 1, -1], [1, 0, 2, 1], [2, 0, 1, 1, -1]]) for (const side of sides) {
    const [width, height] = [across, up].map((k) => Math.ceil((high[k] - low[k]) / POINT) + 1);
    const [left, top] = [across, up].map((k) => low[k] + POINT / 2); // the first point
    const depth = new Float32Array(width * height).fill(Infinity);
    const nearest = new Int32Array(width * height).fill(-1);
    for (const [n, s] of shapes.entries()) for (let i = 0; i < s.length; i += 9) {
      const ax = (s[i + across] - left) / POINT, bx = (s[i + 3 + across] - left) / POINT, cx = (s[i + 6 + across] - left) / POINT;
      const ay = (s[i + up] - top) / POINT, by = (s[i + 3 + up] - top) / POINT, cy = (s[i + 6 + up] - top) / POINT;
      const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
      if (Math.abs(area) < 1e-6) continue; // seen edge on
      for (let y = Math.max(0, Math.ceil(Math.min(ay, by, cy))); y <= Math.max(ay, by, cy); y += 1) for (let x = Math.max(0, Math.ceil(Math.min(ax, bx, cx))); x <= Math.max(ax, bx, cx); x += 1) {
        const b = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / area;
        const c = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / area;
        if (b < -1e-6 || c < -1e-6 || b + c > 1 + 1e-6) continue;
        const z = side * (s[i + axis] * (1 - b - c) + s[i + 3 + axis] * b + s[i + 6 + axis] * c);
        const at = y * width + x;
        if (z >= depth[at]) continue;
        depth[at] = z;
        nearest[at] = n;
      }
    }
    for (const n of nearest) if (n >= 0) seen[n] += 1;
  }
  return seen;
}
