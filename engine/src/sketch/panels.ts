// Which side of a panel is the smooth one, by the shape LDraw draws.
import { forEachTriangle } from "../catalog/geometry.ts";
import { partLibrary } from "../catalog/load.ts";
import type { CatalogPart } from "../catalog/types.ts";
import type { Vec3 } from "../math.ts";
import { flip } from "./units.ts";
import type { AxisName } from "./units.ts";

const POINT = 2; // LDU between neighbouring points of a height map
const STEP = 3; // LDU in depth between two neighbouring points from which on the side is uneven there
const LARGE = 0.6; // share of the largest outline a side has at least
const SMOOTHER = 0.7; // share of the opposite side's unevenness a smooth side has at most

interface Side {
  axis: number; // of LDraw's
  sign: 1 | -1;
  area: number; // points of its outline
  uneven: number; // share of neighbouring points more than STEP apart in depth
}

// A part seen from one end of an axis: the outermost surface over every point of a grid across it.
function sideOf(triangles: Vec3[][], axis: number, sign: 1 | -1): Side {
  const [u, w] = [0, 1, 2].filter((k) => k !== axis);
  const corners = triangles.flat();
  const low = (k: number): number => Math.floor(corners.reduce((m, v) => Math.min(m, v[k]), Infinity) / POINT);
  const high = (k: number): number => Math.ceil(corners.reduce((m, v) => Math.max(m, v[k]), -Infinity) / POINT);
  const [u0, w0, wide, deep] = [low(u), low(w), high(u) - low(u), high(w) - low(w)];
  const heights = new Float64Array(wide * deep).fill(-Infinity);
  for (const [p, q, r] of triangles) {
    const twice = (q[u] - p[u]) * (r[w] - p[w]) - (r[u] - p[u]) * (q[w] - p[w]);
    if (Math.abs(twice) < 1e-6) continue; // it is seen edge on
    const first = (k: number): number => Math.ceil(Math.min(p[k], q[k], r[k]) / POINT - 0.5);
    const last = (k: number): number => Math.floor(Math.max(p[k], q[k], r[k]) / POINT - 0.5);
    for (let i = first(u); i <= last(u); i += 1) for (let j = first(w); j <= last(w); j += 1) {
      const [x, y] = [(i + 0.5) * POINT - p[u], (j + 0.5) * POINT - p[w]];
      const b = (x * (r[w] - p[w]) - (r[u] - p[u]) * y) / twice;
      const c = ((q[u] - p[u]) * y - x * (q[w] - p[w])) / twice;
      if (b < -1e-6 || c < -1e-6 || b + c > 1 + 1e-6) continue;
      const at = (i - u0) * deep + j - w0;
      heights[at] = Math.max(heights[at], sign * (p[axis] + b * (q[axis] - p[axis]) + c * (r[axis] - p[axis])));
    }
  }
  let [area, pairs, steps] = [0, 0, 0];
  for (let i = 0; i < wide; i += 1) for (let j = 0; j < deep; j += 1) {
    const own = heights[i * deep + j];
    if (own === -Infinity) continue;
    area += 1;
    for (const next of [i + 1 < wide ? heights[(i + 1) * deep + j] : -Infinity, j + 1 < deep ? heights[i * deep + j + 1] : -Infinity]) {
      if (next === -Infinity) continue;
      pairs += 1;
      if (Math.abs(next - own) > STEP) steps += 1;
    }
  }
  return { axis, sign, area, uneven: steps / Math.max(1, pairs) };
}

// The side of a part to show, as a direction of the part as drawn: the evenest of its large sides, where it is clearly evener than the one opposite; null where no side is.
export function smoothSide(part: CatalogPart): `${"+" | "-"}${AxisName}` | null {
  const triangles: Vec3[][] = [];
  for (const file of part.ldraw) forEachTriangle(partLibrary(), `${file}.dat`, (...[a, b, c]) => triangles.push([a, b, c]), part.flexible);
  const sides = [0, 1, 2].flatMap((axis) => ([1, -1] as const).map((sign) => sideOf(triangles, axis, sign)));
  const largest = Math.max(...sides.map((s) => s.area));
  const [best] = sides.filter((s) => s.area >= LARGE * largest).sort((a, b) => a.uneven - b.uneven);
  const opposite = sides.find((s) => s.axis === best.axis && s.sign !== best.sign)!;
  if (best.uneven >= opposite.uneven || best.uneven > SMOOTHER * opposite.uneven) return null;
  const out = flip([0, 1, 2].map((k) => (k === best.axis ? best.sign : 0)) as Vec3)[best.axis];
  return `${out > 0 ? "+" : "-"}${(["x", "y", "z"] as const)[best.axis]}`;
}
