// Solid overlap of two placed parts on their voxel grids.
import { boundsOf, CORE, voxelsOf } from "../catalog/voxels.ts";
import type { VoxelGrid } from "../catalog/voxels.ts";
import { addVec, mulMat, mulVec, subVec, transpose, ZERO } from "../math.ts";
import type { Mat3, Vec3 } from "../math.ts";
import type { Placement } from "../dsl/placement.ts";
import type { CatalogPart } from "../catalog/types.ts";

export interface Box {
  min: Vec3;
  max: Vec3;
}

// The box round a box that is turned and then moved.
function boxRound({ min, max }: Box, r: Mat3, by: Vec3): Box {
  const lo: Vec3 = [0, 0, 0];
  const hi: Vec3 = [0, 0, 0];
  for (let i = 0; i < 3; i += 1) {
    const [x, y, z] = [r[3 * i], r[3 * i + 1], r[3 * i + 2]];
    lo[i] = Math.min(x * min[0], x * max[0]) + Math.min(y * min[1], y * max[1]) + Math.min(z * min[2], z * max[2]) + by[i];
    hi[i] = Math.max(x * min[0], x * max[0]) + Math.max(y * min[1], y * max[1]) + Math.max(z * min[2], z * max[2]) + by[i];
  }
  return { min: lo, max: hi };
}

export const worldBox = (part: CatalogPart, p: Placement): Box => boxRound(boundsOf(part), p.rotation, p.position);

export const boxesTouch = (a: Box, b: Box, margin = 0): boolean =>
  a.min[0] <= b.max[0] + margin && b.min[0] <= a.max[0] + margin &&
  a.min[1] <= b.max[1] + margin && b.min[1] <= a.max[1] + margin &&
  a.min[2] <= b.max[2] + margin && b.min[2] <= a.max[2] + margin;

export interface Overlap {
  volume: number; // LDU^3
  centroid: Vec3; // world
}

const cellCount = (g: VoxelGrid): number => g.nx * g.ny * g.nz;

// One bit for every cell of a grid, 32 to a word, the first in the lowest.
type Bits = Int32Array;

const isSet = (bits: Bits, c: number): boolean => ((bits[c >> 5] >>> (c & 31)) & 1) === 1;

const reaches = new WeakMap<VoxelGrid, Bits>();

// The core cells of a grid and all that touch one, of which none is outside: a grid has an empty margin.
function reachOf(g: VoxelGrid): Bits {
  const known = reaches.get(g);
  if (known) return known;
  const reach = new Int32Array(Math.ceil(g.cells.length / 32));
  // CORE is the second bit of a cell; the product brings those of the four cells of a word together in its highest bits.
  for (let w = 0; w < g.words.length; w += 1) reach[w >> 3] |= (Math.imul((g.words[w] >> 1) & 0x01010101, 0x10204080) >>> 28) << (4 * (w & 7));
  for (const step of [1, g.nx, g.nx * g.ny]) {
    const from = reach.slice();
    const at = (w: number): number => (w < 0 || w >= from.length ? 0 : from[w]);
    const [whole, bits] = [step >> 5, step & 31]; // the step in words, and what is left of it
    // A shift by 32 is none, so the other part of a word is shifted by one and then by the rest.
    for (let w = 0; w < reach.length; w += 1) {
      reach[w] |= (at(w - whole) << bits) | ((at(w - whole - 1) >>> 1) >>> (31 - bits)) | (at(w + whole) >>> bits) | ((at(w + whole + 1) << 1) << (31 - bits));
    }
  }
  reaches.set(g, reach);
  return reach;
}

const BLOCK = 8; // cells a side, more than from the middle of a block to its corner

// Which blocks of a grid hold a cell of its reach, and which of them or of those round them do, these with a block more on every side.
interface Blocks {
  nx: number;
  ny: number;
  nz: number;
  own: Uint8Array;
  near: Uint8Array;
}

const blocked = new WeakMap<VoxelGrid, Blocks>();

function blocksOf(g: VoxelGrid): Blocks {
  const known = blocked.get(g);
  if (known) return known;
  const reach = reachOf(g);
  const [nx, ny, nz] = [g.nx, g.ny, g.nz].map((n) => Math.ceil(n / BLOCK));
  const [own, near] = [new Uint8Array(nx * ny * nz), new Uint8Array((nx + 2) * (ny + 2) * (nz + 2))];
  for (let row = 0, k = 0; k < g.nz; k += 1) for (let j = 0; j < g.ny; j += 1, row += g.nx) {
    for (let i = 0, block = nx * ((j >> 3) + ny * (k >> 3)); i < g.nx; i += BLOCK, block += 1) {
      const c = row + i;
      const cells = (reach[c >> 5] >>> (c & 31)) | ((reach[(c >> 5) + 1] << 1) << (31 - (c & 31)));
      if ((cells & (i + BLOCK <= g.nx ? 0xff : (1 << (g.nx - i)) - 1)) !== 0) own[block] = 1;
    }
  }
  for (let k = 0; k < nz; k += 1) for (let j = 0; j < ny; j += 1) for (let i = 0; i < nx; i += 1) {
    if (own[i + nx * (j + ny * k)] === 0) continue;
    for (let z = k; z <= k + 2; z += 1) for (let y = j; y <= j + 2; y += 1) near.fill(1, i + (nx + 2) * (y + (ny + 2) * z), i + 3 + (nx + 2) * (y + (ny + 2) * z));
  }
  const blocks = { nx, ny, nz, own, near };
  blocked.set(g, blocks);
  return blocks;
}

// Whether a part's solid has an inside, without which it collides with nothing.
export const isSolid = (part: CatalogPart): boolean => reachOf(voxelsOf(part)).some((word) => word !== 0);

// An eighth of a grid's cells, those with i + 3j + 5k divisible by 8: of every layer along each axis an eighth, so that a flat contact one cell thick is seen.
export const STAGGERED = "staggered";
const EIGHTH = 8;

// Core-to-core overlap of the cells of the smaller grid that `stride` takes: every `stride`th along each axis, or the STAGGERED ones. `keep` drops exempt world points.
export function overlap(partA: CatalogPart, a: Placement, partB: CatalogPart, b: Placement, stride: number | typeof STAGGERED, keep: (p: Vec3) => boolean): Overlap | null {
  const [ga, gb] = [voxelsOf(partA), voxelsOf(partB)];
  if (cellCount(ga) > cellCount(gb)) return overlap(partB, b, partA, a, stride, keep);
  const [boxA, boxB] = [worldBox(partA, a), worldBox(partB, b)];
  if (!boxesTouch(boxA, boxB)) return null;

  const toLocalA = transpose(a.rotation);
  // What the two boxes share, and how far b's grid reaches, both in a's frame.
  const shared: Box = { min: boxA.min.map((v, i) => Math.max(v, boxB.min[i]) - a.position[i]) as Vec3, max: boxA.max.map((v, i) => Math.min(v, boxB.max[i]) - a.position[i]) as Vec3 };
  const { min: lo, max: hi } = boxRound(shared, toLocalA, ZERO);
  const whole: Box = { min: gb.origin, max: [gb.origin[0] + gb.nx * gb.h, gb.origin[1] + gb.ny * gb.h, gb.origin[2] + gb.nz * gb.h] };
  const { min: near, max: far } = boxRound(whole, mulMat(toLocalA, b.rotation), mulVec(toLocalA, subVec(b.position, a.position)));
  if (lo.some((v, i) => far[i] < v || near[i] > hi[i])) return null;
  const index = (v: number, axis: number, n: number): number => Math.min(n - 1, Math.max(0, Math.floor((v - ga.origin[axis]) / ga.h)));
  const [step, along] = stride === STAGGERED ? [1, EIGHTH] : [stride, stride]; // from layer to layer and row to row, and within a row
  // Every `stride`th cell counts from the first in which the world boxes cross; those that b's grid does not reach are passed over.
  const cells = (axis: number, n: number): [number, number] => {
    const first = index(lo[axis], axis, n);
    const skipped = Math.max(0, index(near[axis], axis, n) - first);
    return [first + Math.ceil(skipped / step) * step, Math.min(index(hi[axis], axis, n), index(far[axis], axis, n))];
  };
  const [[i0, i1], [j0, j1], [k0, k1]] = [cells(0, ga.nx), cells(1, ga.ny), cells(2, ga.nz)];

  const m = mulMat(transpose(b.rotation), a.rotation);
  const v = mulVec(transpose(b.rotation), subVec(a.position, b.position));
  const [ox, oy, oz] = ga.origin;
  const h = ga.h;
  const { cells: ca, nx, ny } = ga;
  const { cells: cb, nx: bx, ny: by, nz: bz, origin: ob, h: hb } = gb;
  // The cell of b's grid that a point of a's frame lies in; outside the grid its first cell, which is empty.
  const cellOf = (x: number, y: number, z: number): number => {
    const u = Math.floor((m[0] * x + m[1] * y + m[2] * z + v[0] - ob[0]) / hb);
    const w = Math.floor((m[3] * x + m[4] * y + m[5] * z + v[1] - ob[1]) / hb);
    const t = Math.floor((m[6] * x + m[7] * y + m[8] * z + v[2] - ob[2]) / hb);
    return u < 0 || w < 0 || t < 0 || u >= bx || w >= by || t >= bz ? 0 : u + bx * (w + by * t);
  };
  let hits = 0;
  const sum: Vec3 = [0, 0, 0];
  const look = (i: number, j: number, k: number): void => {
    if (ca[i + nx * (j + ny * k)] !== CORE) return;
    const x = ox + (i + 0.5) * h;
    const y = oy + (j + 0.5) * h;
    const z = oz + (k + 0.5) * h;
    if (cb[cellOf(x, y, z)] !== CORE) return;
    const world = addVec(mulVec(a.rotation, [x, y, z]), a.position);
    if (!keep(world)) return;
    hits += 1;
    sum[0] += world[0];
    sum[1] += world[1];
    sum[2] += world[2];
  };
  if (stride === 1) {
    // Blocks of two cells a side: none of the eight lies a cell's length from the middle, so where that is in no cell that is or touches a core cell of b, no cell of the block is in one. It holds on either side of a cell's face, so the middle may be rounded.
    const [own, reach] = [reachOf(ga), reachOf(gb)];
    // Of the larger blocks of a, those with nothing in them, or with nothing of b in the block their middle lies in or next to it, are passed over whole.
    const [mine, theirs] = [blocksOf(ga), blocksOf(gb)];
    const clear = new Uint8Array(mine.own.length); // 1: passed over, 2: looked through
    const isClear = (block: number, i: number, j: number, k: number): boolean => {
      if (clear[block] === 0) {
        const [x, y, z] = [ox + (i + 0.5) * BLOCK * h, oy + (j + 0.5) * BLOCK * h, oz + (k + 0.5) * BLOCK * h];
        const u = Math.floor((m[0] * x + m[1] * y + m[2] * z + v[0] - ob[0]) / (hb * BLOCK)) + 1;
        const w = Math.floor((m[3] * x + m[4] * y + m[5] * z + v[1] - ob[1]) / (hb * BLOCK)) + 1;
        const t = Math.floor((m[6] * x + m[7] * y + m[8] * z + v[2] - ob[2]) / (hb * BLOCK)) + 1;
        const outside = u < 0 || w < 0 || t < 0 || u >= theirs.nx + 2 || w >= theirs.ny + 2 || t >= theirs.nz + 2;
        clear[block] = mine.own[block] === 0 || outside || theirs.near[u + (theirs.nx + 2) * (w + (theirs.ny + 2) * t)] === 0 ? 1 : 2;
      }
      return clear[block] === 1;
    };
    const open = (j: number, k: number): boolean => {
      for (let i = i0 >> 3; i <= i1 >> 3; i += 1) if (!isClear(i + mine.nx * (j + mine.ny * k), i, j, k)) return true;
      return false;
    };
    const [m0, m3, m6] = [m[0], m[3], m[6]]; // the way of a row in b's grid, in its cells for each cell of a, both grids having cells of one size
    for (let k = k0; k <= k1; k += 2) for (let j = j0; j <= j1; j += 2) {
      if (!open(j >> 3, k >> 3)) {
        j += (7 - (j & 7)) & ~1; // to the last of these rows in the blocks
        continue;
      }
      const y = oy + (j + 1) * h;
      const z = oz + (k + 1) * h;
      // Where the middle of the row's first block lies in b's grid, in cells.
      const u0 = (m0 * (ox + h) + m[1] * y + m[2] * z + v[0] - ob[0]) / hb;
      const w0 = (m3 * (ox + h) + m[4] * y + m[5] * z + v[1] - ob[1]) / hb;
      const t0 = (m6 * (ox + h) + m[7] * y + m[8] * z + v[2] - ob[2]) / hb;
      const row = nx * (j + ny * k);
      const blocks = mine.nx * ((j >> 3) + mine.ny * (k >> 3));
      for (let i = i0; i <= i1;) {
        const last = Math.min(i1, i | 7); // of the row's cells in this block
        if (isClear((i >> 3) + blocks, i >> 3, j >> 3, k >> 3)) {
          i += ((last - i) & ~1) + 2;
          continue;
        }
        for (; i <= last; i += 2) {
          if (!isSet(own, row + i)) continue;
          const u = Math.floor(u0 + i * m0);
          const w = Math.floor(w0 + i * m3);
          const t = Math.floor(t0 + i * m6);
          if (u < 0 || w < 0 || t < 0 || u >= bx || w >= by || t >= bz || !isSet(reach, u + bx * (w + by * t))) continue;
          for (let c = k; c <= k + 1 && c <= k1; c += 1) for (let q = j; q <= j + 1 && q <= j1; q += 1) for (let p = i; p <= i + 1 && p <= i1; p += 1) look(p, q, c);
        }
      }
    }
  } else {
    for (let k = k0; k <= k1; k += step) for (let j = j0; j <= j1; j += step) {
      const from = stride === STAGGERED ? (EIGHTH - ((i0 + 3 * j + 5 * k) % EIGHTH)) % EIGHTH : 0;
      for (let i = i0 + from; i <= i1; i += along) look(i, j, k);
    }
  }
  if (hits === 0) return null;
  return { volume: hits * h ** 3 * step * step * along, centroid: [sum[0] / hits, sum[1] / hits, sum[2] / hits] };
}
