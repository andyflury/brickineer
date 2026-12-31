// Finds the slabs and cuts that make up the solid of a part's body: slabs along one axis, then what is empty in the part cut from them along every axis.
import type { Vec3 } from "../../math.ts";
import { charactersOf } from "../partdown.ts";
import { ACROSS, areaOf, beyond, boxOf, crossings, curvesOf, distance, fit, foldLike, foldTeeth, isInside, isSound, joined, loops, pointsOf } from "./outline.ts";
import type { Axis, Circle, Curves, Outline, P2 } from "./outline.ts";
import { fromEdge, paint } from "./paint.ts";
import { across, cellFor, cornersOf, FINEST, solidGrid } from "./solid.ts";
import type { BodyMesh, Grid } from "./solid.ts";

export interface Region {
  outer: Outline;
  holes: Outline[];
}

export interface Slab {
  axis: Axis;
  from: number; // LDU
  to: number;
  cut: boolean;
  regions: Region[];
  loft: Region[] | null; // the outlines at the far end of a slab whose outline changes on the way
  colour: number; // 16: the one the part is placed in
}

// The teeth of a gear that turns about an axis of its body.
export interface Teeth {
  axis: Axis;
  count: number;
}

const AXES = [0, 1, 2] as const;
const ORDERS = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]] as const;
const WORTH = 0.004; // of the part's volume that a cut mends for each 100 characters it takes
const FINER = 0.6; // the second detail a part with the finest cells is drawn with
const MENDS = 1 / 8; // of the wrong volume: what pieces drawn half way by their own cells mend at least
const COARSER = [2, 3, 4]; // the details a shape that comes out too long is drawn with, until one is short enough
export const LONGEST = 12_000; // characters

// The outlines of a loft part way from its near to its far end; both have the same number of points.
const between = (near: P2[], far: P2[], share: number): P2[] => near.map((p, i) => [p[0] + (far[i][0] - p[0]) * share, p[1] + (far[i][1] - p[1]) * share]);

// The polygons of a slab at a place along its axis: each region's outline and its holes.
function sectionsOf(slab: Slab): (at: number) => { outer: P2[]; holes: P2[][] }[] {
  const near = slab.regions.map((r) => ({ outer: pointsOf(r.outer), holes: r.holes.map(pointsOf) }));
  const far = slab.loft?.map((r) => pointsOf(r.outer));
  if (!far) return () => near;
  return (at) => near.map(({ outer }, i) => ({ outer: between(outer, far[i], (at - slab.from) / (slab.to - slab.from)), holes: [] }));
}

// Whether a point lies between a slab's ends and in its outlines.
export function fillsAt(slab: Slab): (p: Vec3) => boolean {
  const sections = sectionsOf(slab);
  const [u, v] = ACROSS[slab.axis];
  return (p) => {
    const at = p[slab.axis];
    if (at < slab.from || at > slab.to) return false;
    const q: P2 = [p[u], p[v]];
    return sections(at).some(({ outer, holes }) => isInside(outer, q) && !holes.some((h) => isInside(h, q)));
  };
}

// The box of a slab's outlines, at both ends of a loft.
export const spanOf = (slab: Slab): [P2, P2] => boxOf([...slab.regions, ...(slab.loft ?? [])].flatMap((r) => pointsOf(r.outer)));

// A slice across an axis is a mask of w by h cells, or the ascending list of its filled ones.
type Mask = Uint8Array;
interface Slice {
  u: 0 | 1 | 2;
  v: 0 | 1 | 2;
  w: number;
  h: number;
}

const filled = (m: Mask): Int32Array => Int32Array.from([...m.keys()].filter((c) => m[c] === 1));

// Every cell of a mask w cells wide that is reached from `start` over cells `enter` admits. `enter` admits a cell once.
function flood(start: number, w: number, size: number, enter: (c: number) => boolean): number[] {
  const list = [start];
  for (let i = 0; i < list.length; i += 1) {
    const c = list[i];
    const x = c % w;
    if (x > 0 && enter(c - 1)) list.push(c - 1);
    if (x < w - 1 && enter(c + 1)) list.push(c + 1);
    if (c >= w && enter(c - w)) list.push(c - w);
    if (c < size - w && enter(c + w)) list.push(c + w);
  }
  return list;
}

// The mask with its holes filled: every cell that cannot be reached from its corner.
function withoutHoles(m: Mask, w: number): Mask {
  const out = new Uint8Array(m.length).fill(1);
  out[0] = 0;
  flood(0, w, m.length, (c) => {
    if (!out[c] || m[c]) return false;
    out[c] = 0;
    return true;
  });
  return out;
}

// The mask without what is at most twice `thin` cells wide: shrunk that often, then grown once more often within itself.
function opened(m: Mask, w: number, h: number, thin: number): Mask {
  let e = m;
  const pass = (keep: (from: Mask, c: number) => boolean): void => {
    const from = e;
    e = new Uint8Array(m.length);
    for (let y = 1; y < h - 1; y += 1) for (let c = w * y + 1; c < w * y + w - 1; c += 1) if (keep(from, c)) e[c] = 1;
  };
  for (let k = 0; k < thin; k += 1) pass((from, c) => (from[c] & from[c - 1] & from[c + 1] & from[c - w] & from[c + w]) === 1);
  for (let k = 0; k <= thin; k += 1) pass((from, c) => from[c] === 1 || (m[c] === 1 && (from[c - 1] | from[c + 1] | from[c - w] | from[c + w]) === 1));
  return e;
}

// The connected pieces of a mask with at least `least` cells.
function piecesIn(m: Mask, w: number, least: number): Int32Array[] {
  const left = Uint8Array.from(m);
  const out: Int32Array[] = [];
  for (let c = 0; c < m.length; c += 1) {
    if (!left[c]) continue;
    left[c] = 0;
    const list = flood(c, w, m.length, (d) => {
      if (!left[d]) return false;
      left[d] = 0;
      return true;
    });
    if (list.length >= least) out.push(Int32Array.from(list).sort());
  }
  return out;
}

// True when all but a few of the cells are in the mask.
function within(cells: Int32Array, m: Mask): boolean {
  let missing = 0;
  for (const c of cells) if (!m[c]) missing += 1;
  return missing <= 0.004 * cells.length + 1;
}

const countOf = (m: Mask): number => m.reduce((n, x) => n + x, 0);

// A face of the mesh: its box, its middle and its normal without signs.
interface Face {
  lo: Vec3;
  hi: Vec3;
  middle: Vec3;
  normal: Vec3;
  size: number; // LDU²
}

function facesOf({ triangles, colours }: BodyMesh): Face[] {
  return colours.map((_, t) => {
    const corners = cornersOf(triangles, t);
    const n = across(corners);
    const twice = Math.hypot(...n);
    const of = (pick: (...x: number[]) => number): Vec3 => [0, 1, 2].map((i) => pick(...corners.map((c) => c[i]))) as Vec3;
    return { lo: of(Math.min), hi: of(Math.max), middle: of((a, b, c) => (a + b + c) / 3), normal: n.map((x) => Math.abs(x) / twice) as Vec3, size: twice / 2 };
  });
}

const square = (f: Face, axis: Axis): boolean => f.normal[axis] >= 0.99;

// True for a face that slants against the axis and against both axes across it, so that an outline changes along it.
function slanted(f: Face, axis: Axis): boolean {
  const [u, v] = ACROSS[axis];
  return f.normal[axis] > 0.06 && f.normal[axis] < 0.99 && f.normal[u] > 0.03 && f.normal[v] > 0.03;
}

// What a body is drawn from, whatever the detail.
interface Subject {
  mesh: BodyMesh;
  grid: Grid;
  teeth: Teeth | null;
  faces: Face[];
  curves: Curves[]; // across each axis
}

interface Drawn {
  slabs: Slab[];
  wrong: number; // the share of the volume that is missing or too much
  score: number; // of its text and of `wrong`; the lower, the better, and Infinity when nothing is built
}

// Cells of a slice in the layers from first to last.
interface Prism {
  cells: Int32Array;
  first: number;
  last: number;
}

// A piece of the solid along an axis, from one plane to another, with its cells in the first and the last layer when its outline changes between them.
interface Piece {
  cells: Int32Array;
  from: number; // index of a plane
  to: number;
  ends: [Int32Array, Int32Array] | null;
}

class Carver {
  private readonly subject: Subject;
  private readonly detail: number; // LDU: about the smallest thing that is drawn
  private readonly necks: boolean; // whether every outline is fitted sound
  private readonly apart: boolean; // whether a piece drawn half way has the outline of its own cells there, or else that of the whole slice
  halved = false; // whether a piece was drawn half way
  private readonly solid: Uint8Array;
  private readonly slices: Slice[];
  private readonly strides: Vec3;
  private readonly planes: number[][]; // along each axis, ascending, the body's ends included
  private readonly total: number; // cells of the solid
  private readonly least: number; // cells of a slice worth an outline
  private readonly gain: number; // cells of the volume worth a slab or a cut
  private readonly thin: number; // cells: half the width a piece of a slice needs

  constructor(subject: Subject, detail: number, necks: boolean, apart: boolean) {
    const { cell, size, cells } = subject.grid;
    this.subject = subject;
    this.detail = detail;
    this.necks = necks;
    this.apart = apart;
    this.solid = cells;
    this.slices = ACROSS.map(([u, v]) => ({ u, v, w: size[u], h: size[v] }));
    this.strides = [1, size[0], size[0] * size[1]];
    this.planes = AXES.map((axis) => this.planesAlong(axis));
    this.total = countOf(cells);
    this.least = Math.max(4, Math.round((2 * detail ** 2) / cell ** 2));
    this.gain = Math.max(6, (4 * detail ** 3) / cell ** 3);
    this.thin = Math.max(1, Math.round((0.45 * detail) / cell));
  }

  // The best of the six orders of the axes: the slabs lie along the first, the cuts are looked for along each in turn.
  draw(): Drawn {
    return ORDERS.map((order) => this.drawAlong(order)).reduce((best, x) => (x.score < best.score ? x : best));
  }

  // Where the body changes along an axis: at faces square to it and at both ends of slanted ones, the largest first where two are close.
  private planesAlong(axis: Axis): number[] {
    const { faces, mesh: { min, max } } = this.subject;
    const { detail } = this;
    const sizes = new Map<number, number>();
    const add = (at: number, size: number): void => {
      const plane = Math.round(10 * at) / 10;
      sizes.set(plane, (sizes.get(plane) ?? 0) + size);
    };
    for (const f of faces) if (square(f, axis)) add(f.middle[axis], f.size);
    for (const f of faces) if (slanted(f, axis) && f.hi[axis] - f.lo[axis] >= 2.4 * detail) for (const end of [f.lo, f.hi]) add(end[axis], f.size / 4);
    const planes = [min[axis], max[axis]];
    const inner = [...sizes].filter(([at, size]) => size > 4 * detail ** 2 && at > min[axis] + 0.5 * detail && at < max[axis] - 0.5 * detail);
    for (const [at] of inner.sort((a, b) => b[1] - a[1])) if (planes.every((p) => Math.abs(p - at) >= 0.99 * detail)) planes.push(at);
    return planes.sort((a, b) => a - b);
  }

  // The first and the last layer of cells between two places along an axis: those whose middle lies there, else the one the middle of the two lies in.
  private layersBetween(axis: Axis, from: number, to: number): [number, number] {
    const { origin, cell, size } = this.subject.grid;
    const at = (x: number): number => (x - origin[axis]) / cell;
    const first = Math.max(0, Math.ceil(at(from) - 0.5 - 1e-6));
    const last = Math.min(size[axis] - 1, Math.floor(at(to) - 0.5 - 1e-6));
    if (first <= last) return [first, last];
    const only = Math.max(0, Math.min(size[axis] - 1, Math.floor(at((from + to) / 2))));
    return [only, only];
  }

  // The layers between each two planes that follow each other.
  private layersAlong(axis: Axis): [number, number][] {
    const planes = this.planes[axis];
    return planes.slice(1).map((to, i) => this.layersBetween(axis, planes[i], to));
  }

  // Every cell of the slice that is filled in one of the layers.
  private seenThrough(volume: Uint8Array, axis: Axis, first: number, last: number): Mask {
    const { u, v, w, h } = this.slices[axis];
    const m = new Uint8Array(w * h);
    for (let i = first; i <= last; i += 1) for (let y = 0; y < h; y += 1) {
      let c = i * this.strides[axis] + y * this.strides[v];
      for (let x = 0; x < w; x += 1, c += this.strides[u]) if (volume[c]) m[y * w + x] = 1;
    }
    return m;
  }

  private outlined(axis: Axis, first: number, last: number): Mask {
    return withoutHoles(this.seenThrough(this.solid, axis, first, last), this.slices[axis].w);
  }

  // The outlines round cells of a slice, in LDU: the largest one, and those of its holes.
  private tracesOf(cells: Int32Array, axis: Axis): { outer: P2[]; holes: P2[][] } {
    const { u, v, w } = this.slices[axis];
    const { origin, cell } = this.subject.grid;
    const at = Array.from(cells, (c): P2 => [c % w, Math.floor(c / w)]);
    const [lo, hi] = boxOf(at);
    const width = hi[0] - lo[0] + 1;
    const m = new Uint8Array(width * (hi[1] - lo[1] + 1));
    for (const [x, y] of at) m[x - lo[0] + width * (y - lo[1])] = 1;
    const all = loops(m, width, m.length / width).map((loop) => loop.map((q): P2 => [origin[u] + (q[0] + lo[0]) * cell, origin[v] + (q[1] + lo[1]) * cell]));
    const outer = all.reduce((a, b) => (areaOf(b) > areaOf(a) ? b : a));
    return { outer, holes: all.filter((loop) => areaOf(loop) < -2.5 * this.detail ** 2).map((loop) => loop.reverse()) };
  }

  // The cells of a slice as fitted outlines, or null when what comes out is far smaller than they are.
  private regionOf(cells: Int32Array, axis: Axis): Region | null {
    const { curves, teeth, grid } = this.subject;
    const { outer, holes } = this.tracesOf(cells, axis);
    const fitted = (path: P2[]): Outline => fit(path, curves[axis], 1.32 * grid.cell, this.necks);
    const outline = (teeth?.axis === axis ? foldTeeth(outer, teeth.count) : null) ?? fitted(outer);
    if (Math.abs(areaOf(pointsOf(outline))) < 0.4 * areaOf(outer)) return null;
    return { outer: outline, holes: holes.map(fitted) };
  }

  // The cells of a slab, judged by their middle.
  private prismsOf(slab: Slab): Prism[] {
    const { axis } = slab;
    const { u, v, w, h } = this.slices[axis];
    const { origin, cell } = this.subject.grid;
    const sections = sectionsOf(slab);
    const [first, last] = this.layersBetween(axis, slab.from, slab.to);
    const middleOf = (along: Axis, i: number): number => origin[along] + (i + 0.5) * cell;
    const inside = ({ outer, holes }: { outer: P2[]; holes: P2[][] }): Int32Array => {
      const cells: number[] = [];
      const [lo, hi] = boxOf(outer);
      const [x0, y0] = [Math.max(0, Math.floor((lo[0] - origin[u]) / cell)), Math.max(0, Math.floor((lo[1] - origin[v]) / cell))];
      const [x1, y1] = [Math.min(w, Math.ceil((hi[0] - origin[u]) / cell) + 1), Math.min(h, Math.ceil((hi[1] - origin[v]) / cell) + 1)];
      for (let y = y0; y < y1; y += 1) {
        const [rim, ...bored] = [outer, ...holes].map((p) => crossings(p, middleOf(v, y)));
        for (let x = x0; x < x1; x += 1) {
          const at = middleOf(u, x);
          if (beyond(rim, at) && !bored.some((b) => beyond(b, at))) cells.push(x + w * y);
        }
      }
      return Int32Array.from(cells);
    };
    if (!slab.loft) return sections(slab.from).map((s) => ({ cells: inside(s), first, last }));
    return Array.from({ length: last - first + 1 }, (_, k) => sections(middleOf(axis, first + k)).map((s) => ({ cells: inside(s), first: first + k, last: first + k }))).flat();
  }

  // How many cells of the prisms are unlike `value` in the volume. With `set` they are given it.
  private unlike(volume: Uint8Array, axis: Axis, prisms: Prism[], value: 0 | 1, set = false): number {
    const { u, v, w } = this.slices[axis];
    let n = 0;
    for (const { cells, first, last } of prisms) for (const at of cells) {
      const x = at % w;
      let c = x * this.strides[u] + ((at - x) / w) * this.strides[v] + first * this.strides[axis];
      for (let i = first; i <= last; i += 1, c += this.strides[axis]) if (volume[c] !== value) {
        if (set) volume[c] = value;
        n += 1;
      }
    }
    return n;
  }

  private drawAlong(order: readonly Axis[]): Drawn {
    const { mesh } = this.subject;
    const built = new Uint8Array(this.solid.length);
    const adds = this.addSlabs(built, order[0]);
    const slabs = [...adds, ...this.cutSlabs(built, order)];
    built.fill(0);
    for (const s of slabs) this.unlike(built, s.axis, this.prismsOf(s), s.cut ? 0 : 1, true);
    let wrong = 0;
    for (let c = 0; c < built.length; c += 1) if (built[c] !== this.solid[c]) wrong += 1;
    return { slabs, wrong: wrong / this.total, score: adds.length === 0 ? Infinity : (charactersOf(slabs, mesh) + 150) * (1 + (14 * wrong) / this.total) };
  }

  // The outlines between the planes along an axis as slabs, the largest first, each as long as it stays inside the solid. They are added to `built`.
  private addSlabs(built: Uint8Array, axis: Axis): Slab[] {
    const layers = this.layersAlong(axis);
    const planes = this.planes[axis];
    const { w, h } = this.slices[axis];
    const outlines = layers.map(([first, last]) => this.outlined(axis, first, last));
    const pieces = layers.flatMap((_, l): Piece[] => this.taperedPieces(axis, l, outlines[l]) ?? piecesIn(opened(outlines[l], w, h, this.thin), w, this.least).map((cells) => ({ cells, ...reachOf(cells, l, outlines), ends: null })));
    const prismOf = (p: Piece): Prism => ({ cells: p.cells, first: layers[p.from][0], last: layers[p.to][1] });
    const cellsOf = (p: Piece): number => p.cells.length * (prismOf(p).last - prismOf(p).first + 1);
    const slabs: Slab[] = [];
    for (const piece of pieces.sort((a, b) => cellsOf(b) - cellsOf(a))) {
      if (this.unlike(built, axis, [prismOf(piece)], 1) < this.gain) continue;
      const slab = this.slabOf(axis, piece, planes[piece.from], planes[piece.to + 1]);
      if (slab && this.unlike(built, axis, this.prismsOf(slab), 1, true) > 0) slabs.push(slab);
    }
    return slabs;
  }

  // The pieces of a layer whose outline changes from one end to the other, or null for any other layer and for one whose pieces at its ends do not pair up.
  private taperedPieces(axis: Axis, l: number, outline: Mask): Piece[] | null {
    const { detail, least } = this;
    const [from, to] = this.planes[axis].slice(l, l + 2);
    const [first, last] = this.layersBetween(axis, from, to);
    const slope = this.subject.faces.reduce((n, f) => (f.middle[axis] >= from && f.middle[axis] <= to && slanted(f, axis) ? n + f.size : n), 0);
    if (slope <= 3 * detail || last - first < 2 || to - from < detail) return null;
    const { w } = this.slices[axis];
    const ends = [first, last].map((i) => this.outlined(axis, i, i));
    const [a, b] = ends.map(countOf);
    if (Math.abs(a - b) <= 0.05 * Math.max(a, b) || Math.min(a, b) <= least) return null;
    const [near, far] = ends.map((m) => piecesIn(m, w, least));
    const whole = piecesIn(outline, w, least);
    if (near.length !== whole.length || far.length !== whole.length) return null;
    const pairs = whole.map((cells): Piece | null => {
      const own = new Set(cells);
      const [x, y] = [near, far].map((list) => list.find((q) => own.has(q[q.length >> 1])));
      return x && y ? { cells, from: l, to: l, ends: [x, y] } : null;
    });
    if (!pairs.every((p) => p !== null)) return null;
    const once = (i: 0 | 1): boolean => new Set(pairs.map((p) => p.ends![i])).size === pairs.length;
    return once(0) && once(1) ? pairs : null;
  }

  // A piece of the solid as a slab without holes: a loft where its ends differ and their outlines are alike, else with its outline half way. Null when its outline cannot be fitted or nothing of it is left half way.
  private slabOf(axis: Axis, { cells, ends }: Piece, from: number, to: number): Slab | null {
    const slab = (outer: Outline, end: Outline | null): Slab => ({ axis, from, to, cut: false, regions: [{ outer, holes: [] }], loft: end && [{ outer: end, holes: [] }], colour: 16 });
    if (!ends) {
      const region = this.regionOf(cells, axis);
      return region && slab(region.outer, null);
    }
    const [near, far] = ends.map((end) => this.regionOf(end, axis));
    if (!near || !far) return null;
    const alike = near.outer.t === "wheel" && far.outer.t === "wheel" ? foldLike(this.tracesOf(ends[1], axis).outer, near.outer) : likened(near.outer, far.outer, to - from);
    if (alike) return slab(near.outer, alike);
    const [first, last] = this.layersBetween(axis, from, to);
    const half = Math.round((first + last) / 2);
    this.halved = true;
    const own = new Set(cells);
    const middle = filled(this.outlined(axis, half, half)).filter((c) => !this.apart || own.has(c));
    const region = middle.length === 0 ? null : this.regionOf(middle, axis);
    return region && slab(region.outer, null);
  }

  // What is empty in the solid and full in `built`, as cuts along each axis in turn, the largest first. They are taken from `built`, and those that mend too little for their length are left out of the list.
  private cutSlabs(built: Uint8Array, order: readonly Axis[]): Slab[] {
    const uncut = Uint8Array.from(built);
    const cuts: { slab: Slab; mends: number }[] = [];
    for (const axis of order) {
      const layers = this.layersAlong(axis);
      const planes = this.planes[axis];
      const { w, h } = this.slices[axis];
      const empty = layers.map(([first, last]) => this.seenThrough(this.solid, axis, first, last).map((x) => 1 - x));
      const found: { prism: Prism; from: number; to: number; size: number }[] = [];
      layers.forEach(([first, last], l) => {
        for (const volume of [built, uncut]) {
          const wrong = this.seenThrough(volume, axis, first, last).map((x, c) => x & empty[l][c]);
          for (const cells of piecesIn(opened(wrong, w, h, this.thin), w, this.least)) {
            const { from, to } = reachOf(cells, l, empty);
            const prism = { cells, first: layers[from][0], last: layers[to][1] };
            const size = this.unlike(built, axis, [prism], 0);
            const known = found.some((f) => f.from === from && f.to === to && f.prism.cells.length === cells.length && f.prism.cells.every((c, i) => c === cells[i]));
            if (size >= this.gain && !known) found.push({ prism, from, to, size });
          }
        }
      });
      for (const { prism, from, to } of found.sort((a, b) => b.size - a.size)) {
        if (this.unlike(built, axis, [prism], 0) < this.gain) continue;
        const region = this.regionOf(prism.cells, axis);
        if (!region) continue;
        const slab: Slab = { axis, from: planes[from], to: planes[to + 1], cut: true, regions: [region], loft: null, colour: 16 };
        const prisms = this.prismsOf(slab);
        const wrong = this.unlike(this.solid, axis, prisms, 0);
        const right = this.unlike(built, axis, prisms, 0);
        if (wrong > 0.5 * right) continue;
        cuts.push({ slab, mends: right - wrong });
        this.unlike(built, axis, prisms, 0, true);
      }
    }
    // Cuts alike in shape and depth are written as one line, so they stay or go together.
    const alike = Map.groupBy(cuts, ({ slab: { axis, from, to, regions: [{ outer }] } }) => [axis, from, to, outer.t, sizeOf(outer)].join());
    const worthy = new Set([...alike.values()].filter((group) => {
      const mends = group.reduce((n, c) => n + c.mends, 0) / this.total;
      const characters = Math.max(20, charactersOf(group.map((c) => c.slab), this.subject.mesh) - 30);
      return mends / (characters / 100) >= WORTH;
    }).flat());
    return cuts.filter((c) => worthy.has(c)).map((c) => c.slab);
  }
}

// How far cells found in one layer reach either way while they stay in the layers' masks.
function reachOf(cells: Int32Array, layer: number, masks: Mask[]): { from: number; to: number } {
  let [from, to] = [layer, layer];
  while (from > 0 && within(cells, masks[from - 1])) from -= 1;
  while (to < masks.length - 1 && within(cells, masks[to + 1])) to += 1;
  return { from, to };
}

// What tells outlines of one kind apart by their size.
function sizeOf(o: Outline): string {
  if (o.t === "circle") return o.r.toFixed(1);
  if (o.t === "rect") return [0, 1].map((i) => (o.hi[i] - o.lo[i]).toFixed(1)).join();
  return o.t === "path" ? String(o.p.length) : "";
}

// The outline at the far end of a loft with its corners in the order of those at the near end, or null when the two are too unlike to be joined.
function likened(near: Outline, far: Outline, depth: number): Outline | null {
  if (near.t !== far.t) return null;
  let end = far;
  if (near.t === "path" && far.t === "path") {
    const n = near.p.length;
    if (far.p.length !== n) return null;
    const apart = near.p.map((_, by) => near.p.reduce((sum, p, i) => sum + distance(p, far.p[(i + by) % n]), 0));
    const by = apart.indexOf(Math.min(...apart));
    const turned = <T>(list: T[]): T[] => list.map((_, i) => list[(i + by) % n]);
    const [p, arcs] = [turned(far.p), turned(far.arcs)];
    if (Math.max(...near.p.map((q, i) => distance(q, p[i]))) > 6 + 1.5 * depth || near.arcs.some((a, i) => !a !== !arcs[i])) return null;
    end = { t: "path", p, arcs };
  }
  const written = (o: Outline): number => (o.t === "path" ? joined(o).p.length : 0);
  return pointsOf(near).length === pointsOf(end).length && written(near) === written(end) ? end : null;
}

const FLUSH = 0.1; // LDU: outlines and circles closer than this run together

// Whether one outline holds all of another, judged at the other's corners and at 40 x 40 points of its box.
function covers(outer: P2[], inner: P2[]): boolean {
  const holds = (q: P2): boolean => isInside(outer, q) || fromEdge(outer, q) < FLUSH;
  const [lo, hi] = boxOf(inner);
  const within = Array.from({ length: 1600 }, (_, i): P2 => [lo[0] + (((i % 40) + 0.41) / 40) * (hi[0] - lo[0]), lo[1] + ((Math.floor(i / 40) + 0.37) / 40) * (hi[1] - lo[1])]);
  return inner.every(holds) && within.every((q) => !isInside(inner, q) || holds(q));
}

// Whether an arc of one outline lies on a circle or an arc of the other. Two whole circles or slots are written alike and do not count.
function shareRound(a: Outline, b: Outline): boolean {
  const roundsOf = (o: Outline): Circle[] => {
    if (o.t === "slot") return [o.a, o.b].map((c) => ({ c, r: o.w / 2 }));
    return o.t === "circle" ? [o] : o.t === "path" ? o.arcs.filter((x) => x !== null) : [];
  };
  return (a.t === "path" || b.t === "path") && roundsOf(a).some((x) => roundsOf(b).some((y) => distance(x.c, y.c) < FLUSH && Math.abs(x.r - y.r) < FLUSH));
}

// The slabs with each ending where another along the same axis begins that holds its outline and has a round side in common with it: rounded to the file's decimals, the two sides lie a hair apart, and the page cannot join solids that overlap there. A slab that such another passes in its middle stays as it is, and so does one of another colour.
export function parted(slabs: Slab[]): Slab[] {
  const own = slabs.map((s) => ({ ...s }));
  const plain = own.filter((s) => !s.cut && !s.loft);
  for (let changed = true; changed;) {
    changed = false;
    for (const s of plain) for (const t of plain) {
      if (s === t || s.axis !== t.axis || s.colour !== t.colour || Math.min(s.to, t.to) <= Math.max(s.from, t.from)) continue;
      const [inner, outer] = [s.regions[0].outer, t.regions[0].outer];
      const [low, high] = [t.from <= s.from, t.to >= s.to];
      if ((!low && !high) || !shareRound(inner, outer) || !covers(pointsOf(outer), pointsOf(inner))) continue;
      if (low) s.from = Math.min(t.to, s.to);
      else s.to = t.from;
      changed = true;
    }
  }
  return own.filter((s) => s.to > s.from);
}

// The slabs and cuts of a body, in the order they are built and cut. A drawing with an outline that touches itself is made again with the necks its outlines have. One with a piece drawn half way is made with the whole slice there and with the piece's own cells, which stand only where their score is lower and they mend enough of the volume.
export function slabsOf(mesh: BodyMesh, teeth: Teeth | null): Slab[] {
  const cell = cellFor(mesh);
  const subject: Subject = { mesh, teeth, grid: solidGrid(mesh, cell), faces: facesOf(mesh), curves: AXES.map((axis) => curvesOf(mesh, axis)) };
  let halved = false;
  const drawnWith = (apart: boolean, necks: boolean): Drawn => {
    const at = (detail: number): Drawn => {
      const carver = new Carver(subject, detail, necks, apart);
      const drawn = carver.draw();
      halved ||= carver.halved;
      return drawn;
    };
    let drawn = at(1);
    if (cell === FINEST) {
      const finer = at(FINER);
      if (finer.score < drawn.score) drawn = finer;
    }
    paint(drawn.slabs, mesh);
    for (const detail of COARSER) {
      if (charactersOf(drawn.slabs, mesh) <= LONGEST) break;
      drawn = at(detail);
      paint(drawn.slabs, mesh);
    }
    return drawn;
  };
  const sound = (apart: boolean): Drawn => {
    const drawn = drawnWith(apart, false);
    return drawn.slabs.every((s) => [...s.regions, ...(s.loft ?? [])].every((r) => [r.outer, ...r.holes].every(isSound))) ? drawn : drawnWith(apart, true);
  };
  const whole = sound(false);
  if (!halved) return parted(whole.slabs);
  const own = sound(true);
  return parted((own.score < whole.score && own.wrong <= (1 - MENDS) * whole.wrong ? own : whole).slabs);
}
