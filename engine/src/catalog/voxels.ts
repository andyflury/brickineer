// Solid voxels of a part from its LDraw mesh, less its flexible subfiles. Cells are classified by flood fill from outside, so unsealed T-junctions cannot flip parity.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync, inflateSync } from "node:zlib";
import { addVec, dot, mulVec, scaleVec, subVec, ZERO } from "../math.ts";
import type { Vec3 } from "../math.ts";
import { SOLIDS } from "../paths.ts";
import { writeWhole } from "./geometry-file.ts";
import { forEachTriangle } from "./geometry.ts";
import { partLibrary } from "./load.ts";
import { piecesOf } from "./pieces.ts";
import type { CatalogPart } from "./types.ts";

export const CELL = 0.5; // LDU
// The three values of a cell stay 0, 1 and 2: mass.ts adds them up and overlap.ts reads CORE as a bit, four cells at a time.
export const EMPTY = 0;
export const SURFACE = 1;
export const CORE = 2; // inside the surface, so two touching parts never share a core cell

export class VoxelGrid {
  readonly h = CELL;
  readonly origin: Vec3;
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  readonly cells: Uint8Array;
  readonly words: Int32Array; // the same cells four at a time, the first in the lowest byte, but for up to three at the end, which are of the empty margin
  readonly min: Vec3; // exact mesh bounds
  readonly max: Vec3;
  readonly centre: Vec3;

  constructor(origin: Vec3, nx: number, ny: number, nz: number, min: Vec3, max: Vec3) {
    this.origin = origin;
    this.nx = nx;
    this.ny = ny;
    this.nz = nz;
    this.cells = new Uint8Array(nx * ny * nz);
    this.words = new Int32Array(this.cells.buffer, 0, this.cells.length >> 2);
    this.min = min;
    this.max = max;
    this.centre = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  }

  at(x: number, y: number, z: number): number {
    const i = Math.floor((x - this.origin[0]) / this.h);
    const j = Math.floor((y - this.origin[1]) / this.h);
    const k = Math.floor((z - this.origin[2]) / this.h);
    if (i < 0 || j < 0 || k < 0 || i >= this.nx || j >= this.ny || k >= this.nz) return EMPTY;
    return this.cells[i + this.nx * (j + this.ny * k)];
  }

  // Visits the middle of every core cell between two points of the part's frame.
  forEachCore(from: Vec3, to: Vec3, visit: (x: number, y: number, z: number) => void): void {
    const index = (v: number, axis: number): number => Math.floor((v - this.origin[axis]) / this.h);
    const [i0, j0, k0] = from.map((v, axis) => Math.max(0, index(v, axis)));
    const [i1, j1, k1] = to.map((v, axis) => Math.min([this.nx, this.ny, this.nz][axis] - 1, index(v, axis)));
    for (let k = k0; k <= k1; k += 1) for (let j = j0; j <= j1; j += 1) {
      const row = this.nx * (j + this.ny * k);
      for (let i = i0; i <= i1; i += 1) if (this.cells[row + i] === CORE) visit(this.origin[0] + (i + 0.5) * this.h, this.origin[1] + (j + 0.5) * this.h, this.origin[2] + (k + 0.5) * this.h);
    }
  }

  // Visits the middle of every surface cell; with a unit `axis` only of those that lie at `least` or more along it, and of some up to two cells short of it. `least` is asked anew for each row.
  forEachSurface(visit: (p: Vec3) => void, axis: Vec3 = ZERO, least = (): number => -Infinity): void {
    const { origin, nx, ny, nz, h, cells, words } = this;
    for (let k = 0, row = 0; k < nz; k += 1) for (let j = 0; j < ny; j += 1, row += nx) {
      const [y, z] = [origin[1] + (j + 0.5) * h, origin[2] + (k + 0.5) * h];
      const short = least() - h - axis[1] * y - axis[2] * z; // what x has to add
      if (axis[0] === 0 && short > 0) continue;
      const bound = axis[0] === 0 ? 0 : (short / axis[0] - origin[0]) / h - 0.5; // the cell at which it does
      const last = axis[0] < 0 ? Math.min(nx - 1, Math.ceil(bound)) : nx - 1;
      for (let i = axis[0] > 0 ? Math.max(0, Math.floor(bound)) : 0; i <= last; i += 1) {
        const c = row + i;
        if ((c & 3) === 0 && words[c >> 2] === 0) i += 3;
        else if (cells[c] === SURFACE) visit([origin[0] + (i + 0.5) * h, y, z]);
      }
    }
  }
}

function rasterise(triangles: number[], grid: VoxelGrid): void {
  const { origin, nx, ny, h, cells } = grid;
  const step = h / 2;
  for (let t = 0; t < triangles.length; t += 9) {
    const [ax, ay, az] = [triangles[t], triangles[t + 1], triangles[t + 2]];
    const [bx, by, bz] = [triangles[t + 3], triangles[t + 4], triangles[t + 5]];
    const [cx, cy, cz] = [triangles[t + 6], triangles[t + 7], triangles[t + 8]];
    const longest = Math.max(Math.hypot(bx - ax, by - ay, bz - az), Math.hypot(cx - ax, cy - ay, cz - az), Math.hypot(cx - bx, cy - by, cz - bz));
    const n = Math.max(1, Math.ceil(longest / step));
    for (let u = 0; u <= n; u += 1) for (let v = 0; v <= n - u; v += 1) {
      const a = 1 - (u + v) / n;
      const b = u / n;
      const c = v / n;
      const i = Math.floor((a * ax + b * bx + c * cx - origin[0]) / h);
      const j = Math.floor((a * ay + b * by + c * cy - origin[1]) / h);
      const k = Math.floor((a * az + b * bz + c * cz - origin[2]) / h);
      cells[i + nx * (j + ny * k)] = SURFACE;
    }
  }
}

// Marks every cell the outside cannot reach as core. The grid has an empty margin, so cell 0 is outside.
function fill(grid: VoxelGrid): void {
  const { nx, ny, nz, cells } = grid;
  const outside = new Uint8Array(cells.length);
  const stack = new Int32Array(cells.length);
  let top = 0;
  stack[top++] = 0;
  outside[0] = 1;
  const nxy = nx * ny;
  const push = (c: number): void => {
    if (!outside[c] && cells[c] === EMPTY) {
      outside[c] = 1;
      stack[top++] = c;
    }
  };
  while (top > 0) {
    const c = stack[--top];
    const i = c % nx;
    const j = Math.floor(c / nx) % ny;
    const k = Math.floor(c / nxy);
    if (i > 0) push(c - 1);
    if (i < nx - 1) push(c + 1);
    if (j > 0) push(c - nx);
    if (j < ny - 1) push(c + nx);
    if (k > 0) push(c - nxy);
    if (k < nz - 1) push(c + nxy);
  }
  for (let c = 0; c < cells.length; c += 1) if (cells[c] === EMPTY && !outside[c]) cells[c] = CORE;
}

export interface Bounds {
  min: Vec3;
  max: Vec3;
}

export interface PartMesh extends Bounds {
  triangles: number[]; // nine numbers each, in the part's frame
}

// The mesh of a part's pieces, less its flexible subfiles.
export function meshOf(part: CatalogPart): PartMesh {
  const library = partLibrary();
  const triangles: number[] = [];
  for (const piece of piecesOf(part)) {
    const at = (v: Vec3): Vec3 => addVec(mulVec(piece.rotation, v), piece.position);
    forEachTriangle(library, `${piece.file}.dat`, (a, b, c) => triangles.push(...at(a), ...at(b), ...at(c)), part.flexible);
  }
  if (triangles.length === 0) throw new Error(`part ${part.id} has no mesh`);
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let t = 0; t < triangles.length; t += 1) {
    min[t % 3] = Math.min(min[t % 3], triangles[t]);
    max[t % 3] = Math.max(max[t % 3], triangles[t]);
  }
  return { triangles, min, max };
}

export const SOLID_RULES = 1; // the number of the rules that turn a mesh into cells: emptyGrid, rasterise and fill. Raised whenever they give other cells

// The file name of the solid of these triangles: a hash of all that its cells depend on.
export const solidName = (rules: number, cell: number, triangles: number[]): string => createHash("sha256").update(`${rules} ${cell} `).update(new Float64Array(triangles)).digest("hex");

// A grid round a mesh with a margin of empty cells.
function emptyGrid({ min, max }: Bounds): VoxelGrid {
  const lo = min.map((v) => (Math.floor(v / CELL) - 2) * CELL) as Vec3;
  const size = max.map((v, i) => Math.ceil((v - lo[i]) / CELL) + 3);
  return new VoxelGrid(lo, size[0], size[1], size[2], min, max);
}

// Fills the cells from a kept solid. False, with no cell filled, when there is none, when zlib or its checksum finds it damaged, or when it holds another number of cells.
function readSolid(file: string, cells: Uint8Array): boolean {
  try {
    const kept = inflateSync(readFileSync(file), { maxOutputLength: cells.length, chunkSize: cells.length + 1 }); // in one piece, which nothing puts together
    if (kept.length !== cells.length) return false;
    cells.set(kept);
    return true;
  } catch {
    return false;
  }
}

// The solid of a mesh, read from the folder `dir` or else made and kept there. A folder that cannot be written keeps none.
export function solidOf(mesh: PartMesh, dir: string): VoxelGrid {
  const grid = emptyGrid(mesh);
  const file = join(dir, solidName(SOLID_RULES, CELL, mesh.triangles));
  if (readSolid(file, grid.cells)) return grid;
  rasterise(mesh.triangles, grid);
  fill(grid);
  try {
    writeWhole(file, deflateSync(grid.cells, { level: 1 }));
  } catch { /* none is kept */ }
  return grid;
}

interface Shape {
  is: PartMesh | VoxelGrid; // the mesh until the grid is asked for
}

const shapes = new Map<string, Shape>(); // by part and pieces, so each body and each pose of a part has its own
const byPart = new WeakMap<CatalogPart, Shape>(); // the same by part object, so the key is written once for each

function shapeOf(part: CatalogPart): Shape {
  let shape = byPart.get(part);
  if (shape === undefined) {
    const key = `${part.id} ${JSON.stringify(piecesOf(part))}`;
    shape = shapes.get(key);
    if (shape === undefined) shapes.set(key, (shape = { is: meshOf(part) }));
    byPart.set(part, shape);
  }
  return shape;
}

// The exact bounds of a part's mesh, without making its grid.
export const boundsOf = (part: CatalogPart): Bounds => shapeOf(part).is;

export function voxelsOf(part: CatalogPart): VoxelGrid {
  const shape = shapeOf(part);
  if (!(shape.is instanceof VoxelGrid)) shape.is = solidOf(shape.is, SOLIDS);
  return shape.is;
}

// What lies of the faces of a part's mesh between two planes square to an axis, each by its corners, all in the part's frame.
export function facesBetween(part: CatalogPart, axis: Vec3, low: number, high: number): Vec3[][] {
  const { triangles } = meshOf(part);
  const out: Vec3[][] = [];
  for (let t = 0; t < triangles.length; t += 9) {
    let face = [0, 3, 6].map((k): Vec3 => [triangles[t + k], triangles[t + k + 1], triangles[t + k + 2]]);
    for (const [sign, limit] of [[1, high], [-1, -low]]) {
      const over = (p: Vec3): number => sign * dot(p, axis) - limit;
      face = face.flatMap((p, i) => {
        const q = face[(i + 1) % face.length];
        const [a, b] = [over(p), over(q)];
        return [...(a <= 0 ? [p] : []), ...(a * b < 0 ? [addVec(p, scaleVec(subVec(q, p), a / (a - b)))] : [])];
      });
    }
    if (face.length > 0) out.push(face);
  }
  return out;
}
