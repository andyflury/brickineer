// Writes the shape of a part as Partdown, the text of a part in a 3D Builds design: sketches on the planes of its axes, extruded, cut and lofted, in mm with z up.
import { colourValue } from "../catalog/ldraw.ts";
import { partLibrary } from "../catalog/load.ts";
import type { CatalogPart } from "../catalog/types.ts";
import type { Bounds } from "../catalog/voxels.ts";
import { LDU_MM } from "../math.ts";
import type { Vec3 } from "../math.ts";
import { drawingOf } from "./shape/drawing.ts";
import { shapeOf } from "./shape/kept.ts";
import { ACROSS, distance, halfWay, isInside, joined, pointsOf } from "./shape/outline.ts";
import type { Axis, Outline, P2, Path } from "./shape/outline.ts";
import { fillsAt, spanOf } from "./shape/slabs.ts";
import type { Region, Slab } from "./shape/slabs.ts";

const PLANES = ["yz", "xy", "xz"] as const; // the sketch plane across LDraw's x, y and z

// A number as a design's files write it, at most so many decimals.
export function num(x: number, places = 2): string {
  const one = 10 ** places;
  return String(Math.round(x * one) / one + 0);
}

const pair = (p: P2): string => `[${num(p[0])}, ${num(p[1])}]`;

// A point across an LDraw axis in the axes of the sketch on its plane. LDraw's y points down.
function onPlane(axis: Axis, [a, b]: P2): P2 {
  if (axis === 0) return [b * LDU_MM, -a * LDU_MM];
  return axis === 1 ? [a * LDU_MM, b * LDU_MM] : [a * LDU_MM, -b * LDU_MM];
}

// An outline that can be written at any place. Outlines with one key are equal but for their place.
interface Stamp {
  key: string;
  at: P2;
  text: (at: P2) => string;
  still: boolean; // written round the origin of the sketch when repeated, else where the first one stands
}

const centred = (at: P2): string => (pair(at) === "[0, 0]" ? "" : `, center: ${pair(at)}`);

function stampOf(axis: Axis, o: Outline): Stamp {
  switch (o.t) {
    case "circle": {
      const d = num(2 * o.r * LDU_MM);
      return { key: `circle ${d}`, at: onPlane(axis, o.c), text: (at) => `circle(d: ${d}${centred(at)})`, still: true };
    }
    case "rect": {
      const [a, b] = [onPlane(axis, o.lo), onPlane(axis, o.hi)];
      const size = [0, 1].map((i) => num(Math.abs(a[i] - b[i]))).join(", ");
      return { key: `rect ${size}`, at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], text: (at) => `rect(${size}${centred(at)})`, still: true };
    }
    case "slot": {
      const [a, b] = [onPlane(axis, o.a), onPlane(axis, o.b)];
      const along: P2 = [b[0] - a[0], b[1] - a[1]];
      const width = num(o.w * LDU_MM);
      return { key: `slot ${pair(along)} ${width}`, at: a, text: (at) => `slot(from: ${pair(at)}, to: ${pair([at[0] + along[0], at[1] + along[1]])}, width: ${width})`, still: false };
    }
    case "wheel": {
      const tooth = [[0, 0] as P2, ...o.a.map((a, i) => onPlane(axis, [o.r[i] * Math.cos(a), o.r[i] * Math.sin(a)]))].map(pair).join(", ");
      return { key: `wheel ${o.n} ${tooth}`, at: [0, 0], text: () => `spin(polygon([${tooth}]), count: ${o.n})`, still: true };
    }
    case "path": {
      const at = onPlane(axis, o.p[0]);
      const pieces = piecesOf(axis, joined(o), at);
      const start = pieces.at(-1)!.to;
      return { key: `path ${pieces.map((x) => pair(x.to) + (x.over ? pair(x.over) : "")).join()}`, at, text: (to) => pathText(pieces, start, to), still: false };
    }
  }
}

// A piece of a path from the end of the one before it, in mm from the path's first corner: a line, or an arc over a point on it.
interface PathPiece {
  to: P2;
  over: P2 | null;
}

function piecesOf(axis: Axis, { p, arcs }: Path, origin: P2): PathPiece[] {
  const place = (q: P2): P2 => {
    const [x, y] = onPlane(axis, q);
    return [x - origin[0], y - origin[1]];
  };
  return p.map((from, i): PathPiece => {
    const [arc, to] = [arcs[i], p[(i + 1) % p.length]];
    return { to: place(to), over: arc && place(halfWay(arc, from, to)) };
  });
}

function pathText(pieces: PathPiece[], start: P2, at: P2): string {
  const place = (q: P2): string => pair([q[0] + at[0], q[1] + at[1]]);
  if (pieces.every((x) => !x.over)) return `polygon([${[start, ...pieces.slice(0, -1).map((x) => x.to)].map(place).join(", ")}])`;
  const steps = pieces.flatMap((x, i) => {
    if (x.over) return [`arc(${place(x.to)}, through: ${place(x.over)})`];
    return i === pieces.length - 1 ? [] : [`line(${place(x.to)})`]; // a path closes with a line of itself
  });
  return `path(${[place(start), ...steps].join(", ")})`;
}

// Equal outlines at their places: one, or one repeated over a row, a grid or a list, whichever is shortest.
function repeated(stamps: Stamp[]): string {
  const [first] = stamps;
  if (stamps.length === 1) return first.text(first.at);
  const at = stamps.map((s): P2 => (first.still ? s.at : [s.at[0] - first.at[0], s.at[1] - first.at[1]]));
  const one = first.text(first.still ? [0, 0] : first.at);
  const [xs, ys] = [0, 1].map((i) => [...new Set(at.map((p) => Math.round(p[i] * 100) / 100))].sort((a, b) => a - b));
  const even = (v: number[]): boolean => v.every((x, i) => i === 0 || Math.abs(x - v[i - 1] - (v[1] - v[0])) < 0.02);
  const list = `[${at.map(pair).join(", ")}]`;
  let places = list;
  if (at.length > 2 && xs.length * ys.length === at.length && even(xs) && even(ys)) {
    const [low, high]: [P2, P2] = [[xs[0], ys[0]], [xs.at(-1)!, ys.at(-1)!]];
    const rule = xs.length === 1 || ys.length === 1
      ? `row(from: ${pair(low)}, to: ${pair(high)}, count: ${at.length})`
      : `grid(center: ${pair([(low[0] + high[0]) / 2, (low[1] + high[1]) / 2])}, count: [${xs.length}, ${ys.length}], step: ${pair([xs[1] - xs[0], ys[1] - ys[0]])})`;
    if (rule.length < list.length) places = rule;
  }
  return `repeat(${one}, at: ${places})`;
}

function grouped(axis: Axis, outlines: Outline[]): string[] {
  const groups = Map.groupBy(outlines.map((o) => stampOf(axis, o)), (s) => s.key);
  return [...groups.values()].map((group) => repeated(group.filter((s, i) => !group.slice(0, i).some((t) => distance(s.at, t.at) < 0.01))));
}

// Regions as one outline, read from left to right: from the outside in, the outlines, their holes, then what stands in a hole.
function regionText(axis: Axis, regions: Region[]): string {
  const rims = regions.map((r) => ({ region: r, inside: pointsOf(r.outer)[0], holes: r.holes.map(pointsOf) }));
  const levels = Map.groupBy(rims, (a) => rims.filter((b) => b !== a && b.holes.some((h) => isInside(h, a.inside))).length);
  return [...levels].sort(([a], [b]) => a - b).map(([, level]) => {
    const outer = grouped(axis, level.map((a) => a.region.outer));
    const holes = grouped(axis, level.flatMap((a) => a.region.holes));
    return outer.join(" + ") + holes.map((h) => ` - ${h}`).join("");
  }).join(" + ");
}

// The outlines at the near and the far end of a loft. The rounded corners at which two teeth of a `spin` meet are a step apart, and the step must be the same at both ends: teeth that meet at another radius at the far end are written out, all in one polygon.
function endsOf(axis: Axis, near: Region[], far: Region[]): string[] {
  const alike = near.every(({ outer }, i) => {
    const end = far[i].outer;
    return outer.t !== "wheel" || end.t !== "wheel" || outer.r[0] === end.r[0];
  });
  const whole = ({ outer }: Region): string => `polygon([${pointsOf(outer).map((p) => pair(onPlane(axis, p))).join(", ")}])`;
  return [near, far].map((end) => (alike ? regionText(axis, end) : end.map(whole).join(" + ")));
}

// The lines of slabs and cuts, those alike in all but their outlines as one. A cut from end to end of `bounds` goes through everything.
function written(slabs: Slab[], bounds: Bounds): string[] {
  const lines: string[] = [];
  const sketches: { id: string; plane: string; at: number; text: string }[] = [];
  const count = { s: 0, a: 0, c: 0 };
  const next = (kind: "s" | "a" | "c"): string => `${kind}${(count[kind] += 1)}`;
  const sketch = (axis: Axis, at: number, text: string): string => {
    const [plane, place] = [PLANES[axis], Number(num(at))];
    const known = sketches.find((s) => s.plane === plane && s.at === place && s.text === text);
    if (known) return known.id;
    const id = next("s");
    sketches.push({ id, plane, at: place, text });
    lines.push(`  sketch ${id} on ${plane}${place === 0 ? "" : `(${num(at)})`} { o = ${text} }`);
    return id;
  };
  const add = (operation: string, colour: number): void => {
    const id = next("a");
    lines.push(`  ${id} = ${operation}`);
    if (colour !== MAIN) lines.push(`  color ${id} "${hexOf(colour)}"`);
  };
  const groups = Map.groupBy(slabs, (s) => (s.loft ? s : [s.axis, s.from, s.to, s.cut, s.colour].join()));
  for (const group of groups.values()) {
    const [{ axis, from, to, cut, regions, loft, colour }] = group;
    // A plane's number grows along LDraw's x and against its y and z.
    const [low, high] = (axis === 0 ? [from, to] : [-to, -from]).map((x) => x * LDU_MM);
    if (loft) {
      const ends = endsOf(axis, regions, loft);
      if (axis !== 0) ends.reverse();
      add(`loft([${sketch(axis, low, ends[0])}, ${sketch(axis, high, ends[1])}])`, colour);
      continue;
    }
    const text = regionText(axis, group.flatMap((s) => s.regions));
    const through = cut && from <= bounds.min[axis] + THROUGH && to >= bounds.max[axis] - THROUGH;
    // An outline drawn before on a parallel plane is used again from there.
    const known = sketches.find((s) => s.plane === PLANES[axis] && s.text === text);
    const base = cut ? high : low;
    const id = known?.id ?? sketch(axis, through ? 0 : base, text);
    const shift = known && !through ? (cut ? known.at - base : base - known.at) : 0;
    const start = Math.abs(shift) > 0.004 ? `, from: ${num(shift)}` : "";
    const depth = num(high - low);
    if (!cut) add(`extrude(${id}, ${depth}${start})`, colour);
    else lines.push(`  ${next("c")} = cut(${id}${through ? "" : `${start}, depth: ${depth}`})`);
  }
  return lines;
}

const MAIN = 16;
const THROUGH = 0.01; // LDU by which a cut may end short of the bounds and still go through

// The main value of an LDraw colour as "#rrggbb".
export const hexOf = (colour: number): string => colourValue(partLibrary(), colour).value.toLowerCase();

// The number of characters slabs of a body with these bounds take as text, those without effect counted too.
export const charactersOf = (slabs: Slab[], bounds: Bounds): number => written(slabs, bounds).join("\n").length;

// The box of all slabs that are built.
function boundsOf(slabs: Slab[]): Bounds {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const slab of slabs) {
    if (slab.cut) continue;
    const [lo, hi] = spanOf(slab);
    const [u, v] = ACROSS[slab.axis];
    for (const [i, low, high] of [[slab.axis, slab.from, slab.to], [u, lo[0], hi[0]], [v, lo[1], hi[1]]]) {
      min[i] = Math.min(min[i], low);
      max[i] = Math.max(max[i], high);
    }
  }
  return { min, max };
}

const END = 0.1; // LDU from a slab's ends at which it is judged first and last

// Without the slabs that add nothing to those before them and the cuts that meet nothing, judged at 60 x 60 x 24 points of each one's box.
function effective(slabs: Slab[]): Slab[] {
  const kept: { cut: boolean; fills: (p: Vec3) => boolean }[] = [];
  return slabs.filter((slab) => {
    const fills = fillsAt(slab);
    const [lo, hi] = spanOf(slab);
    const [u, v] = ACROSS[slab.axis];
    const p: Vec3 = [0, 0, 0];
    const solid = (): boolean => kept.reduce((s, k) => (s === k.cut && k.fills(p) ? !k.cut : s), false);
    for (let a = 0; a < 60; a += 1) for (let b = 0; b < 60; b += 1) for (let c = 0; c < 24; c += 1) {
      p[u] = lo[0] + ((a + 0.41) / 60) * (hi[0] - lo[0]);
      p[v] = lo[1] + ((b + 0.37) / 60) * (hi[1] - lo[1]);
      p[slab.axis] = slab.from + END + (c / 23) * (slab.to - slab.from - 2 * END);
      if (!fills(p) || solid() !== slab.cut) continue;
      kept.push({ cut: slab.cut, fills });
      return true;
    }
    return false;
  });
}

// The lines of a shape's slabs, in mm with z up, without those that have no effect. A slab of colour 16 takes the file's colour.
export function partdownOf(slabs: Slab[]): string[] {
  const drawn = effective(slabs);
  return written(drawn, boundsOf(drawn));
}

// One body of a part placed in a colour, as Partdown: the drawing made by hand, else the shape. `main` is the colour of the file: the placed one for a drawing, the one most slabs have for a shape. A piece of another colour has a line of its own. `drawing` is called before a shape is made for the first time.
export function linesOf(part: CatalogPart, body: number, colour: number, drawing?: () => void): { lines: string[]; main: number } {
  const byHand = drawingOf(part.id, body);
  if (byHand) return { lines: byHand, main: colour };
  const slabs = shapeOf(part, body, drawing).slabs.map((s) => ({ ...s, colour: s.colour === MAIN ? colour : s.colour }));
  const count = new Map<number, number>();
  for (const s of slabs) if (!s.cut) count.set(s.colour, (count.get(s.colour) ?? 0) + 1);
  const main = [...count].reduce((best, x) => (x[1] > best[1] ? x : best))[0];
  return { lines: partdownOf(slabs.map((s) => (s.colour === main ? { ...s, colour: MAIN } : s))), main };
}
