// Closed outlines in the plane across an axis: traced round the cells of a slice, fitted to the circles and lines the part's own faces lie on, and drawn as points.
import type { Vec3 } from "../../math.ts";
import { across, cornersOf } from "./solid.ts";
import type { BodyMesh } from "./solid.ts";

export type Axis = 0 | 1 | 2;
export type P2 = [number, number];
export interface Circle {
  c: P2;
  r: number;
}
export type Arc = Circle & { ccw: boolean };
export type Path = { t: "path"; p: P2[]; arcs: (null | Arc)[] }; // from p[i] to p[i + 1]: a line, or an arc
export type Wheel = { t: "wheel"; n: number; a: number[]; r: number[] }; // one tooth, n times round the origin: radius r[i] at angle a[i], the last where the next tooth begins
export type Outline = ({ t: "circle" } & Circle) | { t: "rect"; lo: P2; hi: P2 } | { t: "slot"; a: P2; b: P2; w: number } | Wheel | Path;

export const ACROSS = [[1, 2], [0, 2], [0, 1]] as const; // the two axes of a slice across x, y and z

const FULL = 2 * Math.PI;
const STEPS = 48; // of a circle drawn as points
export const distance = (a: P2, b: P2): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
const middle = (a: P2, b: P2): P2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const onCircle = ({ c, r }: Circle, angle: number): P2 => [c[0] + r * Math.cos(angle), c[1] + r * Math.sin(angle)];
const twentieth = (x: number): number => Math.round(20 * x) / 20;
const tenth = (x: number): number => Math.round(10 * x) / 10;

// Twice the area of the triangle a, b, c, positive when it runs counter-clockwise.
const side = (a: P2, b: P2, c: P2): number => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

// How far p lies from the line through a and b, or from a when the two are one point.
const offChord = (a: P2, b: P2, p: P2): number => {
  const l = distance(a, b);
  return l < 1e-6 ? distance(a, p) : Math.abs(side(a, b, p)) / l;
};

// The angle at which an arc starts and the angle it turns through to its end, positive when counter-clockwise.
function sweepOf(arc: Arc, from: P2, to: P2): { start: number; turn: number } {
  const start = Math.atan2(from[1] - arc.c[1], from[0] - arc.c[0]);
  let turn = Math.atan2(to[1] - arc.c[1], to[0] - arc.c[0]) - start;
  if (arc.ccw) while (turn <= 1e-6) turn += FULL;
  else while (turn >= -1e-6) turn -= FULL;
  return { start, turn };
}

// A path's corners, each arc cut into the number of pieces `cuts` gives for its turn and radius.
function pathPoints(p: P2[], arcs: Path["arcs"], cuts: (turn: number, r: number) => number): P2[] {
  return p.flatMap((from, i): P2[] => {
    const arc = arcs[i];
    if (!arc) return [from];
    const { start, turn } = sweepOf(arc, from, p[(i + 1) % p.length]);
    const n = cuts(turn, arc.r);
    return [from, ...Array.from({ length: n - 1 }, (_, k) => onCircle(arc, start + (turn * (k + 1)) / n))];
  });
}

// An outline as the corners of a polygon.
export function pointsOf(o: Outline): P2[] {
  switch (o.t) {
    case "circle": return Array.from({ length: STEPS }, (_, i) => onCircle(o, (FULL * i) / STEPS));
    case "rect": return [o.lo, [o.hi[0], o.lo[1]], o.hi, [o.lo[0], o.hi[1]]];
    case "wheel": return Array.from({ length: o.n }, (_, k) => o.a.slice(0, -1).map((a, i) => onCircle({ c: [0, 0], r: o.r[i] }, a + (FULL * k) / o.n))).flat();
    case "path": return pathPoints(o.p, o.arcs, (turn) => Math.max(1, Math.round((Math.abs(turn) / FULL) * STEPS)));
    case "slot": {
      const along = Math.atan2(o.b[1] - o.a[1], o.b[0] - o.a[0]);
      const half = STEPS / 2;
      const end = (c: P2, from: number): P2[] => Array.from({ length: half + 1 }, (_, i) => onCircle({ c, r: o.w / 2 }, from + (Math.PI * i) / half));
      return [...end(o.b, along - Math.PI / 2), ...end(o.a, along + Math.PI / 2)];
    }
  }
}

// The area of a polygon, positive when it runs counter-clockwise.
export function areaOf(p: P2[]): number {
  let twice = 0;
  for (let i = 0; i < p.length; i += 1) {
    const [a, b] = [p[i], p[(i + 1) % p.length]];
    twice += a[0] * b[1] - a[1] * b[0];
  }
  return twice / 2;
}

// Where a polygon's edges cross the line at height y. A point of that line is inside when an odd number of them lies beyond it.
export function crossings(p: P2[], y: number): number[] {
  const out: number[] = [];
  for (let i = 0, j = p.length - 1; i < p.length; j = i, i += 1) {
    const [a, b] = [p[i], p[j]];
    if (a[1] > y !== b[1] > y) out.push(((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]);
  }
  return out;
}

export function beyond(crossed: number[], x: number): boolean {
  let odd = false;
  for (const c of crossed) if (x < c) odd = !odd;
  return odd;
}

export const isInside = (p: P2[], [x, y]: P2): boolean => beyond(crossings(p, y), x);

// The box of a list of points: its low and its high corner.
export function boxOf(p: P2[]): [P2, P2] {
  const lo: P2 = [Infinity, Infinity];
  const hi: P2 = [-Infinity, -Infinity];
  for (const q of p) for (const i of [0, 1]) {
    lo[i] = Math.min(lo[i], q[i]);
    hi[i] = Math.max(hi[i], q[i]);
  }
  return [lo, hi];
}

export interface Line {
  n: P2; // unit normal
  d: number; // from the origin along it
}

// The circles and lines in a slice across an axis that the part's faces lie on.
export interface Curves {
  circles: Circle[];
  lines: Line[];
}

// The radii of the circles round its own axis that a primitive lies on, by its file name: 1 for a cylinder, a disc or an edge, n and n + 1 for a ring or cone of number n.
function radiiIn(file: string): number[] {
  const n = Number(/(?:ring|con)(\d+)/.exec(file)?.[1] ?? 0);
  return [...(/cyl|disc|edge|chrd|ndis/.test(file) ? [1] : []), ...(n > 0 ? [n, n + 1] : [])];
}

export function curvesOf(mesh: BodyMesh, axis: Axis): Curves {
  const [u, v] = ACROSS[axis];
  const circles = new Map<string, Circle>();
  for (const { file, rotation: m, position } of mesh.primitives) {
    const [x, y, z] = [0, 1, 2].map((k): Vec3 => [m[k], m[3 + k], m[6 + k]]);
    const [rx, ry, rz] = [x, y, z].map((c) => Math.hypot(...c));
    if (ry > 1e-9 && Math.abs(y[axis]) / ry < 0.999) continue;
    if (Math.abs(x[axis]) > 1e-3 || Math.abs(z[axis]) > 1e-3 || Math.abs(rx - rz) > 0.02 * rx) continue;
    const c: P2 = [position[u], position[v]];
    for (const r of radiiIn(file).map((k) => k * rx)) if (r > 0.8) circles.set([...c, r].map((k) => k.toFixed(2)).join(), { c, r });
  }
  const lines = new Map<string, Line & { size: number }>();
  mesh.colours.forEach((_, t) => {
    const corners = cornersOf(mesh.triangles, t);
    const normal = across(corners);
    const size = Math.hypot(...normal);
    if (Math.abs(normal[axis]) / size > 0.02) return;
    let n: P2 = [normal[u] / size, normal[v] / size];
    if (n[0] < -1e-6 || (Math.abs(n[0]) < 1e-6 && n[1] < 0)) n = [-n[0], -n[1]];
    const d = n[0] * corners[0][u] + n[1] * corners[0][v];
    const key = [n[0].toFixed(2), n[1].toFixed(2), d.toFixed(1)].join();
    const line = lines.get(key);
    if (line) line.size += size;
    else lines.set(key, { n, d, size });
  });
  return { circles: [...circles.values()], lines: [...lines.values()].filter((l) => l.size > 1).map(({ n, d }) => ({ n, d })) };
}

// The outlines of a mask of w by h cells, along the cells' corners, with the cells on the left: counter-clockwise round cells, clockwise round a hole.
export function loops(mask: Uint8Array, w: number, h: number): P2[][] {
  const row = w + 1;
  const at = (x: number, y: number): number => (x < 0 || y < 0 || x >= w || y >= h ? 0 : mask[x + w * y]);
  const next = new Map<number, number[]>();
  const edge = (ax: number, ay: number, bx: number, by: number): void => {
    const [a, b] = [ax + row * ay, bx + row * by];
    const list = next.get(a);
    if (list) list.push(b);
    else next.set(a, [b]);
  };
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    if (!at(x, y)) continue;
    if (!at(x, y - 1)) edge(x, y, x + 1, y);
    if (!at(x + 1, y)) edge(x + 1, y, x + 1, y + 1);
    if (!at(x, y + 1)) edge(x + 1, y + 1, x, y + 1);
    if (!at(x - 1, y)) edge(x, y + 1, x, y);
  }
  const corner = (c: number): P2 => [c % row, Math.floor(c / row)];
  const out: P2[][] = [];
  while (next.size > 0) {
    const start = next.keys().next().value!;
    const path: P2[] = [];
    let before: P2 | null = null;
    let a = start;
    do {
      const here = corner(a);
      path.push(here);
      const list = next.get(a)!;
      // Where two outlines meet at a corner, each keeps to its own cells by turning left.
      const left = list.length > 1 && before ? list.find((q) => side(before!, here, corner(q)) > 0) : undefined;
      const b: number = left ?? list[0];
      list.splice(list.indexOf(b), 1);
      if (list.length === 0) next.delete(a);
      before = here;
      a = b;
    } while (a !== start);
    out.push(path);
  }
  return out;
}

const BINS = 24; // of a tooth's pitch

// The place of an angle within the pitch of n teeth, 0 to 1.
const inPitch = (angle: number, n: number): number => {
  const turns = (angle * n) / FULL;
  return turns - Math.floor(turns);
};
const binOf = (angle: number, n: number): number => Math.min(BINS - 1, Math.floor(inPitch(angle, n) * BINS));

// A toothed outline's mean radius in each bin of a pitch, over all n teeth; a bin without a point takes that of the next one with any.
function pitchRadii(path: P2[], n: number): number[] {
  const sum = new Array<number>(BINS).fill(0);
  const count = new Array<number>(BINS).fill(0);
  path.forEach((p, i) => {
    const m = middle(p, path[(i + 1) % path.length]);
    const bin = binOf(Math.atan2(m[1], m[0]), n);
    sum[bin] += Math.hypot(...m);
    count[bin] += 1;
  });
  return sum.map((_, i) => {
    let k = i;
    while (count[k % BINS] === 0 && k < i + BINS) k += 1;
    return sum[k % BINS] / (count[k % BINS] || 1);
  });
}

// A toothed outline as one tooth, or null when its teeth are not alike round the origin.
export function foldTeeth(path: P2[], n: number): Wheel | null {
  const reach = path.map((p) => Math.hypot(...p));
  const [low, high] = [Math.min(...reach), Math.max(...reach)];
  if (high - low < 1.5 || low < 2) return null;
  const radii = pitchRadii(path, n);
  const [root, tip] = [Math.min(...radii), Math.max(...radii)];
  const astray = path.filter((p, i) => Math.abs(reach[i] - radii[binOf(Math.atan2(p[1], p[0]), n)]) > 2.6).length;
  if (astray > 0.12 * path.length || tip - root < 0.45 * (high - low)) return null;
  const start = radii.indexOf(root);
  const tooth = Array.from({ length: BINS + 1 }, (_, i) => ({ a: (((start + i + 0.5) / BINS) * FULL) / n, r: radii[(start + i) % BINS] }));
  const at = tooth.map(({ a, r }) => onCircle({ c: [0, 0], r }, a));
  const keep = [0, BINS];
  while (keep.length < 8) {
    let far = 0.35;
    let worst = -1;
    for (let k = 0; k + 1 < keep.length; k += 1) for (let i = keep[k] + 1; i < keep[k + 1]; i += 1) {
      const off = offChord(at[keep[k]], at[keep[k + 1]], at[i]);
      if (off > far) [far, worst] = [off, i];
    }
    if (worst < 0) break;
    keep.push(worst);
    keep.sort((x, y) => x - y);
  }
  return { t: "wheel", n, a: keep.map((k) => tooth[k].a), r: keep.map((k) => twentieth(tooth[k].r)) };
}

// The tooth of another outline at the angles of `like`.
export function foldLike(path: P2[], like: Wheel): Wheel {
  const radii = pitchRadii(path, like.n);
  return { ...like, r: like.a.map((a) => twentieth(radii[binOf(a, like.n)])) };
}

type Curve = ({ k: "circle" } & Circle) | ({ k: "line" } & Line);

// How far p lies off a curve. A circle's own flat pieces are not counted.
const off = (q: Curve, p: P2): number =>
  q.k === "circle" ? Math.max(0, Math.abs(distance(p, q.c) - q.r) - Math.min(0.25, 0.02 * q.r)) : Math.abs(q.n[0] * p[0] + q.n[1] * p[1] - q.d);

// Where two curves meet nearest to a point, or that point when they do not meet close to it. A circle that ends up to `gap` before the other curve is taken to touch it; past a wider one the point is taken, on the line where one of them is a line.
function meet(a: Curve, b: Curve, near: P2, tolerance: number, gap: number): P2 {
  const pick = (list: P2[]): P2 => {
    const best = list.filter((q) => q.every(Number.isFinite)).sort((x, y) => distance(x, near) - distance(y, near))[0];
    return best && distance(best, near) < 5 * tolerance + 0.5 ? best : near;
  };
  if (a.k === "line" && b.k === "line") {
    const det = a.n[0] * b.n[1] - a.n[1] * b.n[0];
    return Math.abs(det) < 0.02 ? near : pick([[(a.d * b.n[1] - a.n[1] * b.d) / det, (a.n[0] * b.d - a.d * b.n[0]) / det]]);
  }
  if (a.k === "circle" && b.k === "circle") {
    const [dx, dy] = [b.c[0] - a.c[0], b.c[1] - a.c[1]];
    const d = Math.hypot(dx, dy);
    if (d < 1e-6 || Math.max(d - a.r - b.r, Math.abs(a.r - b.r) - d) > gap) return near;
    const x = (d * d + a.r * a.r - b.r * b.r) / (2 * d);
    const y = Math.sqrt(Math.max(0, a.r * a.r - x * x));
    return pick([1, -1].map((s): P2 => [a.c[0] + (x * dx - s * y * dy) / d, a.c[1] + (x * dy + s * y * dx) / d]));
  }
  const [circle, line] = a.k === "circle" ? [a, b as Extract<Curve, { k: "line" }>] : [b as Extract<Curve, { k: "circle" }>, a as Extract<Curve, { k: "line" }>];
  const e = line.d - (line.n[0] * circle.c[0] + line.n[1] * circle.c[1]);
  if (Math.abs(e) - circle.r > gap) {
    const aside = line.n[0] * near[0] + line.n[1] * near[1] - line.d;
    return [near[0] - aside * line.n[0], near[1] - aside * line.n[1]];
  }
  const y = Math.sqrt(Math.max(0, circle.r * circle.r - e * e));
  return pick([1, -1].map((s): P2 => [circle.c[0] + line.n[0] * e - s * line.n[1] * y, circle.c[1] + line.n[1] * e + s * line.n[0] * y]));
}

const TOUCH = 0.025; // LDU: pieces of a path closer than this touch, a hundredth of a mm as it is written
const BULGE = 0.00125; // LDU: how far an arc may stand off the straight pieces it is judged by

// How far p lies from the piece of a line between a and b.
function fromPiece(a: P2, b: P2, p: P2): number {
  const [x, y] = [b[0] - a[0], b[1] - a[1]];
  const share = Math.max(0, Math.min(1, ((p[0] - a[0]) * x + (p[1] - a[1]) * y) / (x * x + y * y || 1)));
  return distance(p, [a[0] + share * x, a[1] + share * y]);
}

// The point half way along an arc.
export function halfWay(arc: Arc, from: P2, to: P2): P2 {
  const { start, turn } = sweepOf(arc, from, to);
  return onCircle(arc, start + turn / 2);
}

// An arc as it is written, from a over m to b: its ends may lie beside the circle it was fitted to.
function arcOver(a: P2, m: P2, b: P2): Arc | null {
  const twice = 2 * side(a, m, b);
  if (Math.abs(twice) < 1e-6) return null;
  const [p, q] = [m, b].map((x): P2 => [x[0] - a[0], x[1] - a[1]]);
  const [pp, qq] = [p, q].map((x) => x[0] ** 2 + x[1] ** 2);
  const [x, y] = [(q[1] * pp - p[1] * qq) / twice, (p[0] * qq - q[0] * pp) / twice];
  return { c: [a[0] + x, a[1] + y], r: Math.hypot(x, y), ccw: twice > 0 };
}

// Whether two pieces of a closed polygon cross or come closer than `touch`, other than where one follows the other, or one turns back on the one before it.
function tangled(pts: P2[], touch: number): boolean {
  const n = pts.length;
  const at = (i: number): P2 => pts[i % n];
  for (let i = 0; i < n; i += 1) {
    const [a, b, next] = [at(i), at(i + 1), at(i + 2)];
    if (distance(a, b) < touch || fromPiece(a, b, next) < touch || fromPiece(b, next, a) < touch) return true;
    for (let j = i + 2; j < n - (i === 0 ? 1 : 0); j += 1) {
      const [c, d] = [at(j), at(j + 1)];
      if ([0, 1].some((k) => Math.min(c[k], d[k]) > Math.max(a[k], b[k]) + touch || Math.max(c[k], d[k]) < Math.min(a[k], b[k]) - touch)) continue;
      if (side(a, b, c) * side(a, b, d) < -1e-9 && side(c, d, a) * side(c, d, b) < -1e-9) return true;
      if (Math.min(fromPiece(a, b, c), fromPiece(a, b, d), fromPiece(c, d, a), fromPiece(c, d, b)) < touch) return true;
    }
  }
  return false;
}

// Whether an outline neither crosses nor touches itself as it is written.
export function isSound(o: Outline): boolean {
  if (o.t !== "path") return true;
  const { p, arcs } = joined(o);
  const written = arcs.map((arc, i) => {
    const to = p[(i + 1) % p.length];
    return arc && arcOver(p[i], halfWay(arc, p[i], to), to);
  });
  return !tangled(pathPoints(p, written, (turn, r) => Math.max(2, Math.ceil(Math.abs(turn) / (2 * Math.acos(1 - Math.min(0.5, BULGE / r)))))), TOUCH);
}

const OFF_ARC = 0.4; // LDU: an end of an arc farther than this from its circle is reached by a line
const FLAT_ARC = 0.05; // LDU: an arc that bulges less is a line, as is one written over three points of a line
const SAME = 0.05; // LDU: corners closer than this are one

// A path as it is written: each end of an arc far from its circle is reached by a line, and no line turns back on the one before it.
export function joined({ p, arcs }: Path): Path {
  interface Piece {
    to: P2;
    arc: Arc | null;
  }
  const pieces = p.flatMap((from, i): Piece[] => {
    const [arc, to] = [arcs[i], p[(i + 1) % p.length]];
    if (!arc) return [{ to, arc }];
    const { start, turn } = sweepOf(arc, from, to);
    const astray = (q: P2): boolean => Math.abs(distance(q, arc.c) - arc.r) > OFF_ARC;
    const [first, last] = [astray(from) ? onCircle(arc, start) : from, astray(to) ? onCircle(arc, start + turn) : to];
    if (arc.r * (1 - Math.cos(turn / 2)) < FLAT_ARC || offChord(first, last, onCircle(arc, start + turn / 2)) < TOUCH / 2) return [{ to, arc: null }];
    return [...(first === from ? [] : [{ to: first, arc: null }]), { to: last, arc }, ...(last === to ? [] : [{ to, arc: null }])];
  });
  const least = pieces.some((x) => x.arc) ? 2 : 3; // pieces that enclose an area: an arc and its chord, or three lines
  for (let i = 0, sound = 0; pieces.length > least && sound < pieces.length; i = (i + 1) % pieces.length) {
    const [before, piece, next] = [-1, 0, 1].map((k) => pieces[(i + k + pieces.length) % pieces.length]);
    const [a, b] = [distance(before.to, piece.to), distance(piece.to, next.to)];
    const turnsBack = !next.arc && (piece.to[0] - before.to[0]) * (next.to[0] - piece.to[0]) + (piece.to[1] - before.to[1]) * (next.to[1] - piece.to[1]) < -0.99 * a * b;
    if (piece.arc || (a >= SAME && !turnsBack)) {
      sound += 1;
      continue;
    }
    if (a < SAME && next.arc) before.to = piece.to;
    pieces.splice(i, 1);
    i = (i - 1 + pieces.length) % pieces.length;
    sound = 0;
  }
  return { t: "path", p: pieces.map((_, i) => pieces.at(i - 1)!.to), arcs: pieces.map((x) => x.arc) };
}

// Takes corners that lie closer than `least` to the next one out of a path of more than three, those that begin an arc only when `arcsToo` is set.
function dropShort(p: P2[], arcs: Path["arcs"], least: number, arcsToo: boolean): void {
  for (let i = p.length - 1; i >= 0 && p.length > 3; i -= 1) {
    if (distance(p[i], p[(i + 1) % p.length]) >= least || (arcs[i] && !arcsToo)) continue;
    p.splice(i, 1);
    arcs.splice(i, 1);
  }
}

const LEAST_RUN = 6; // pieces of a path that show a curve

// A closed path along cell corners, taken piece by piece from one corner to the next.
interface Trace {
  path: P2[];
  mids: P2[]; // of the pieces
  lo: P2; // the path's box
  hi: P2;
  tolerance: number; // how far the middle of a piece may stand off its curve
}

const wrap = (i: number, { path: { length } }: Trace): number => (i + length) % length;

// The trace as one circle: a known one, or one in the middle of its box.
function circleOf({ path, mids, lo, hi, tolerance }: Trace, known: Circle[]): Outline | null {
  const holds = (q: Circle): boolean => mids.every((p) => off({ k: "circle", ...q }, p) < tolerance);
  const spans = (q: Circle): boolean => [0, 1].every((i) => Math.abs(2 * q.r - (hi[i] - lo[i])) < 4 * tolerance);
  const found = known.find((q) => spans(q) && holds(q));
  if (found) return { t: "circle", c: found.c, r: found.r };
  const even: Circle = { c: middle(lo, hi), r: twentieth(Math.sqrt(Math.abs(areaOf(path)) / Math.PI)) };
  return even.r > 1.5 * tolerance && holds(even) ? { t: "circle", c: [twentieth(even.c[0]), twentieth(even.c[1])], r: even.r } : null;
}

// The curves a trace may run on: those of the faces that reach it, and the circles round a known middle that its farthest pieces lie on.
function curvesNear({ mids, lo, hi, tolerance }: Trace, known: Curves): Curve[] {
  const middles: P2[] = [[0, 0]];
  for (const { c } of known.circles) if (!middles.some((m) => distance(m, c) < 0.05)) middles.push(c);
  const rims = middles.slice(0, 40).flatMap((c): Circle[] => {
    const reach = mids.map((p) => distance(p, c));
    const far = Math.max(...reach);
    const rim = reach.filter((r) => r > far - tolerance);
    return rim.length > 8 ? [{ c, r: twentieth(rim.reduce((x, y) => x + y, 0) / rim.length) }] : [];
  });
  const reaches = ({ c, r }: Circle): boolean => [0, 1].every((i) => c[i] + r > lo[i] - 1 && c[i] - r < hi[i] + 1);
  const passes = ({ n: [x, y], d }: Line): boolean => Math.abs(x * (lo[0] + hi[0]) + y * (lo[1] + hi[1]) - 2 * d) <= Math.abs(x) * (hi[0] - lo[0]) + Math.abs(y) * (hi[1] - lo[1]) + 2 * tolerance;
  return [...[...known.circles, ...rims].filter(reaches).map((q): Curve => ({ k: "circle", ...q })), ...known.lines.filter(passes).map((q): Curve => ({ k: "line", ...q }))];
}

interface Run {
  from: number; // index of a piece; below 0 when the run begins before the path's first
  to: number;
  curve: Curve;
}
const lengthOf = (r: Run | null): number => (r ? r.to - r.from + 1 : 0);

// The runs of a trace on its curves, the longest first, then straight ones over what is left. `owner` holds the run each piece belongs to, -1 for none; two runs on one curve stay apart.
function runsOf(trace: Trace, known: Curves): { runs: Run[]; owner: Int32Array } {
  const { path, mids, tolerance } = trace;
  const n = path.length;
  const at = (i: number): number => wrap(i, trace);
  const runs: Run[] = [];
  const owner = new Int32Array(n).fill(-1);
  const claim = (run: Run): void => {
    for (let i = run.from; i <= run.to; i += 1) owner[at(i)] = runs.length;
    runs.push(run);
  };

  interface Candidate {
    curve: Curve;
    near: Uint8Array; // 1 for each piece that lies on the curve
    run: Run | null; // the longest whose pieces are free
  }
  const longest = ({ curve, near }: Candidate): Run | null => {
    const lies = (i: number): boolean => owner[at(i)] < 0 && near[at(i)] === 1;
    let best: Run | null = null;
    for (let i = 0; i < n; i += 1) {
      if (!lies(i)) continue;
      const run: Run = { from: i, to: i, curve };
      if (i === 0) while (run.from > -n && lies(run.from - 1)) run.from -= 1;
      while (run.to + 1 < run.from + n && lies(run.to + 1)) run.to += 1;
      i = run.to;
      if (lengthOf(run) <= lengthOf(best)) continue;
      const flat = curve.k === "circle" && lengthOf(run) < n && offChord(mids[at(run.from)], mids[at(run.to)], mids[at(Math.round((run.from + run.to) / 2))]) < 1.1 * tolerance;
      if (!flat) best = run;
    }
    return best;
  };
  let candidates = curvesNear(trace, known)
    .map((curve): Candidate => ({ curve, near: Uint8Array.from(mids, (p) => (off(curve, p) < tolerance ? 1 : 0)), run: null }))
    .filter((c) => c.near.reduce((sum, x) => sum + x, 0) >= LEAST_RUN);
  for (const c of candidates) c.run = longest(c);
  while (candidates.length > 0) {
    const best = candidates.reduce((a, b) => (lengthOf(b.run) > lengthOf(a.run) ? b : a));
    const { run } = best;
    if (!run || lengthOf(run) < LEAST_RUN) break;
    if (run.curve.k === "line" && lengthOf(run) < n && distance(mids[at(run.from)], mids[at(run.to)]) < 3 * tolerance) {
      candidates = candidates.filter((c) => c !== best);
      continue;
    }
    claim(run);
    const taken = Array.from({ length: lengthOf(run) }, (_, i) => at(run.from + i));
    for (const c of candidates) if (taken.some((i) => c.near[i] === 1)) c.run = longest(c);
  }

  const straighten = (from: number, to: number): void => {
    const [p, q] = [path[at(from)], path[at(to + 1)]];
    const length = distance(p, q);
    if (length < 1e-9) return;
    const line: Line = { n: [(q[1] - p[1]) / length, -(q[0] - p[0]) / length], d: 0 };
    line.d = line.n[0] * p[0] + line.n[1] * p[1];
    for (const i of [0, 1]) if (Math.abs(line.n[1 - i]) * length < 1.3 * tolerance && length > 1.5) {
      line.n = i ? [0, 1] : [1, 0];
      let sum = 0;
      for (let k = from; k <= to; k += 1) sum += mids[at(k)][i];
      line.d = twentieth(sum / (to - from + 1));
    }
    const curve: Curve = { k: "line", ...line };
    let far = 0;
    let bend = from;
    for (let k = from; k <= to; k += 1) {
      const e = off(curve, path[at(k)]);
      if (e > far) [far, bend] = [e, k];
    }
    if (far > tolerance && bend > from) {
      straighten(from, bend - 1);
      straighten(bend, to);
    } else if (to - from + 1 >= 4) claim({ from, to, curve });
  };
  const first = owner.findIndex((o) => o >= 0);
  if (first < 0) {
    const reach = path.map((p) => distance(p, path[0]));
    const far = reach.indexOf(Math.max(...reach));
    straighten(0, far - 1);
    straighten(far, n - 1);
  } else for (let i = first; i < first + n; i += 1) if (owner[at(i)] < 0 && owner[at(i - 1)] >= 0) {
    let to = i;
    while (to + 1 < first + n && owner[at(to + 1)] < 0) to += 1;
    straighten(i, to);
  }
  return { runs, owner };
}

// Four corners as a rectangle along the axes, or between two arcs of one radius as a slot.
function plainer(p: P2[], arcs: Path["arcs"], area: number): Outline | null {
  if (p.length !== 4) return null;
  const level = (a: P2, b: P2): boolean => Math.abs(a[0] - b[0]) < 0.02 || Math.abs(a[1] - b[1]) < 0.02;
  if (arcs.every((a) => !a) && p.every((q, i) => level(q, p[(i + 1) % 4]))) {
    const [lo, hi] = boxOf(p);
    return { t: "rect", lo, hi };
  }
  const ends = arcs.filter((a) => a !== null);
  if (ends.length !== 2 || !arcs[0] !== !arcs[2] || Math.abs(ends[0].r - ends[1].r) >= 0.05) return null;
  const [{ c: a, r }, { c: b }] = ends;
  const apart = distance(a, b);
  return apart > 0.3 && Math.abs(Math.PI * r * r + apart * 2 * r - area) < 0.1 * area ? { t: "slot", a, b, w: 2 * r } : null;
}

// One outline along cell corners as a shape on the curves its faces lie on; `tolerance` is how far the middle of a cell's edge may stand off its curve. Curves that nearly meet are taken to touch; with `necks` only where that closes no neck, and the outline is sound.
export function fit(path: P2[], known: Curves, tolerance: number, necks: boolean): Outline {
  const [lo, hi] = boxOf(path);
  const trace: Trace = { path, mids: path.map((p, i) => middle(p, path[(i + 1) % path.length])), lo, hi, tolerance };
  const circle = circleOf(trace, known.circles);
  if (circle) return circle;

  // The runs in their order round the outline, each from its first to its last piece, and the corners between them.
  const { runs, owner } = runsOf(trace, known);
  const order: { run: number; from: number; to: number }[] = [];
  owner.forEach((run, i) => {
    if (run < 0) return;
    const last = order.at(-1);
    if (last?.run === run) last.to = i;
    else order.push({ run, from: i, to: i });
  });
  if (order.length > 1 && order[0].run === order.at(-1)!.run) order[0].from = order.pop()!.from;
  if (order.length < 2) return { t: "rect", lo, hi };
  const area = Math.abs(areaOf(path));
  // The runs with corners where their curves meet, or null when the outline they make crosses itself or, with `necks`, touches itself.
  const cornersAt = (gap: number): Outline | null => {
    const ends = order.map((x, i) => {
      const y = order[(i + 1) % order.length];
      return meet(runs[x.run].curve, runs[y.run].curve, middle(path[wrap(x.to + 1, trace)], path[y.from]), tolerance, gap);
    });
    const p = order.map((_, i) => ends[(i - 1 + order.length) % order.length]);
    const arcs = order.map(({ run, from, to }): Arc | null => {
      const { curve } = runs[run];
      if (curve.k === "line") return null;
      const half = wrap(Math.floor((from + to + (from <= to ? 0 : path.length)) / 2) - path.length, trace);
      return { c: curve.c, r: curve.r, ccw: side(curve.c, path[from], trace.mids[half]) > 0 };
    });
    dropShort(p, arcs, 0.05, false);
    const plain = plainer(p, arcs, area);
    if (plain) return plain;
    const rounded = p.map((q): P2 => [tenth(q[0]), tenth(q[1])]);
    dropShort(rounded, arcs, 0.15, true);
    const fitted: Path = { t: "path", p: rounded, arcs };
    return rounded.length > 2 && (necks ? isSound(fitted) : !tangled(pathPoints(rounded, arcs, () => 8), 0)) ? fitted : null;
  };
  const curved = cornersAt(Infinity) ?? (necks ? cornersAt(tolerance) : null);
  if (curved) return curved;
  let straight = cornered(trace.mids, tolerance);
  for (let finer = tolerance / 2; necks && !isSound(straight) && finer > 0.01; finer /= 2) straight = cornered(trace.mids, finer);
  return straight;
}

// An outline as straight pieces between its own points, for one whose curves would cross or touch.
function cornered(p: P2[], tolerance: number): Path {
  const n = p.length;
  const farthest = (from: P2): number => {
    const reach = p.map((q) => distance(q, from));
    return reach.indexOf(Math.max(...reach));
  };
  const one = farthest(p[0]);
  const two = farthest(p[one]);
  const keep = new Set([one, two]);
  const split = (from: number, to: number): void => {
    let far = 0;
    let at = -1;
    for (let i = from + 1; i < to; i += 1) {
      const e = offChord(p[from % n], p[to % n], p[i % n]);
      if (e > far) [far, at] = [e, i];
    }
    if (far <= 0.75 * tolerance) return;
    keep.add(at % n);
    split(from, at);
    split(at, to);
  };
  split(Math.min(one, two), Math.max(one, two));
  split(Math.max(one, two), Math.min(one, two) + n);
  const corners = p.filter((_, i) => keep.has(i)).map((q): P2 => [tenth(q[0]), tenth(q[1])]);
  return { t: "path", p: corners, arcs: corners.map(() => null) };
}
