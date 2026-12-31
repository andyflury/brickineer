// The rooms of a model: the spaces no part fills that something of a given thickness can be moved through.
import { radiiOf } from "../catalog/connectors.ts";
import { CELL, CORE, EMPTY, SURFACE, voxelsOf } from "../catalog/voxels.ts";
import type { VoxelGrid } from "../catalog/voxels.ts";
import type { CatalogConnector } from "../catalog/types.ts";
import { isBore } from "../dsl/compat.ts";
import { addVec, cross, scaleVec, transpose } from "../math.ts";
import type { Mat3, Vec3 } from "../math.ts";
import { worldBox } from "./overlap.ts";
import type { Box } from "./overlap.ts";
import type { ModelView, PartView } from "./view.ts";

export const OUTSIDE = 0; // the room all round the model
const FILLED = -1;
const UNSEEN = 0;
const HALF_DIAGONAL = Math.sqrt(3) / 2; // of a cube by its edge
const SHIFT = 3;
const BLOCK = 1 << SHIFT; // places along the edge of a block
const BORE_WALL = 10; // LDU from the axis of a hole, within which the part stands on every side of its bore

interface Bore {
  mid: Vec3;
  axis: Vec3;
  sides: Vec3[]; // four directions square to the axis
  half: number;
  radius: number;
}

interface Solid {
  part: PartView;
  box: Box;
  toLocal: Mat3;
  grid: VoxelGrid;
  bores: Bore[];
}

interface Search {
  id: number;
  next: number[][]; // places to spread from, by their distance from the outside
  nearest: number; // the least of these distances that may have one
  met: number | null; // the room of an earlier search or the outside, once it has come there
}

function boreOf({ mid, axis, ref, length: long, secs }: CatalogConnector): Bore {
  const side = cross(axis, ref);
  return { mid, axis, sides: [ref, scaleVec(ref, -1), side, scaleVec(side, -1)], half: long / 2, radius: Math.min(...radiiOf(secs)) };
}

// Whether a point of the part's frame lies in the bore of a hole with the part all round it there. Nothing with a wider end passes such a bore.
function inBore(grid: VoxelGrid, { mid, axis, sides, half, radius }: Bore, x: number, y: number, z: number): boolean {
  const [dx, dy, dz] = [x - mid[0], y - mid[1], z - mid[2]];
  const along = dx * axis[0] + dy * axis[1] + dz * axis[2];
  if (Math.abs(along) > half || dx * dx + dy * dy + dz * dz - along * along > radius * radius) return false;
  const middle = addVec(mid, scaleVec(axis, along));
  return sides.every((side) => {
    for (let r = radius; r <= BORE_WALL; r += CELL) if (grid.at(...addVec(middle, scaleVec(side, r))) !== EMPTY) return true;
    return false;
  });
}

// The model stands in a grid of places 1 LDU apart, in blocks of 8 x 8 x 8. A place is filled only where nothing of the thickness can have its middle within the place's cube, so a gap as wide as the thickness is open wherever it lies on the grid, and one a little narrower may be too. The thickness is 3.47 LDU or more, so that a place in a surface cell, which holds some of the solid, is filled.
export class Rooms {
  private readonly clear: number; // LDU from a place within which no part's solid may stand
  private readonly margin: number; // LDU round a part's box within which it may fill places
  private readonly low: Vec3; // the grid's lowest corner
  private readonly blocks: Vec3; // along each axis
  private readonly size: Vec3; // places along each axis
  private readonly near: (Solid[] | undefined)[]; // by block, the parts that may fill places in it
  private readonly seen: Int32Array[]; // by block, the search that came to each place or FILLED; one entry for a block no part is near, which is entered as a whole
  private readonly rooms: number[] = [OUTSIDE]; // by search, the room it was in

  constructor(view: ModelView, thick: number) {
    this.clear = thick / 2 - HALF_DIAGONAL;
    this.margin = CELL + this.clear;
    const solids = view.parts.map((part): Solid => ({
      part, box: worldBox(part.catalog, part), toLocal: transpose(part.rotation), grid: voxelsOf(part.catalog),
      bores: part.catalog.connectors.filter(isBore).map(boreOf),
    }));
    const { margin } = this;
    this.low = [0, 1, 2].map((a) => Math.floor(Math.min(...solids.map((s) => s.box.min[a])) - margin)) as Vec3;
    this.blocks = [0, 1, 2].map((a) => Math.ceil((Math.max(...solids.map((s) => s.box.max[a])) + margin - this.low[a]) / BLOCK)) as Vec3;
    this.size = this.blocks.map((n) => n * BLOCK) as Vec3;
    const count = this.blocks[0] * this.blocks[1] * this.blocks[2];
    this.near = new Array<Solid[] | undefined>(count);
    this.seen = new Array<Int32Array>(count);
    for (const s of solids) {
      const [from, to] = [s.box.min.map((v, a) => Math.floor((v - margin - this.low[a]) / BLOCK)), s.box.max.map((v, a) => Math.min(this.blocks[a] - 1, Math.floor((v + margin - this.low[a]) / BLOCK)))];
      for (let k = from[2]; k <= to[2]; k += 1) for (let j = from[1]; j <= to[1]; j += 1) for (let i = from[0]; i <= to[0]; i += 1) {
        const block = i + this.blocks[0] * (j + this.blocks[1] * k);
        (this.near[block] ??= []).push(s);
      }
    }
  }

  // The rooms of the places within `reach` LDU of a point, one for each place that is not filled.
  *around(at: Vec3, reach: number): Generator<number> {
    const own = at.map((v, a) => v - this.low[a] - 0.5);
    const [from, to] = [own.map((v) => Math.ceil(v - reach)), own.map((v) => Math.floor(v + reach))];
    for (let k = from[2]; k <= to[2]; k += 1) for (let j = from[1]; j <= to[1]; j += 1) for (let i = from[0]; i <= to[0]; i += 1) {
      if ((i - own[0]) ** 2 + (j - own[1]) ** 2 + (k - own[2]) ** 2 > reach ** 2) continue;
      const room = this.roomOf(i, j, k);
      if (room !== null) yield room;
    }
  }

  // The room of the place a point lies in, null where it is filled.
  at(point: Vec3): number | null {
    const [i, j, k] = point.map((v, a) => Math.floor(v - this.low[a]));
    return this.roomOf(i, j, k);
  }

  // The first part but `own` on the way from a point, null where none stands on it.
  first(from: Vec3, way: Vec3, own: PartView): PartView | null {
    for (let t = 0; ; t += CELL) {
      const [x, y, z] = addVec(from, scaleVec(way, t));
      const block = this.blockOf(Math.floor(x - this.low[0]), Math.floor(y - this.low[1]), Math.floor(z - this.low[2]));
      if (block === null) return null;
      const met = this.near[block]?.find((s) => s.part.record !== own.record && this.fills(s, x, y, z));
      if (met) return met.part;
    }
  }

  private blockOf(i: number, j: number, k: number): number | null {
    const [a, b, c] = [i >> SHIFT, j >> SHIFT, k >> SHIFT];
    const [nx, ny, nz] = this.blocks;
    return a < 0 || b < 0 || c < 0 || a >= nx || b >= ny || c >= nz ? null : a + nx * (b + ny * c);
  }

  private seenIn(block: number): Int32Array {
    return (this.seen[block] ??= new Int32Array(this.near[block] ? BLOCK ** 3 : 1));
  }

  // Whether a part leaves no room for the thickness round a point of the model.
  private fills(s: Solid, wx: number, wy: number, wz: number): boolean {
    const { part: { position: p }, box: { min, max }, toLocal: m, grid, bores } = s;
    const [c, e] = [this.clear, this.margin];
    if (wx < min[0] - e || wx > max[0] + e || wy < min[1] - e || wy > max[1] + e || wz < min[2] - e || wz > max[2] + e) return false;
    const [dx, dy, dz] = [wx - p[0], wy - p[1], wz - p[2]];
    const x = m[0] * dx + m[1] * dy + m[2] * dz;
    const y = m[3] * dx + m[4] * dy + m[5] * dz;
    const z = m[6] * dx + m[7] * dy + m[8] * dz;
    if (grid.at(x, y, z) >= SURFACE
      || grid.at(x - c, y, z) === CORE || grid.at(x + c, y, z) === CORE
      || grid.at(x, y - c, z) === CORE || grid.at(x, y + c, z) === CORE
      || grid.at(x, y, z - c) === CORE || grid.at(x, y, z + c) === CORE) return true;
    for (const b of bores) if (inBore(grid, b, x, y, z)) return true;
    return false;
  }

  // Comes to a place in a search. A free one that no search has seen is the search's own from now on, and one to spread from; of one an earlier search has seen the room is met.
  private enter(search: Search, i: number, j: number, k: number): void {
    const block = this.blockOf(i, j, k);
    if (block === null) {
      search.met = OUTSIDE;
      return;
    }
    const seen = this.seenIn(block);
    const whole = seen.length === 1;
    const place = whole ? 0 : (i & (BLOCK - 1)) + BLOCK * ((j & (BLOCK - 1)) + BLOCK * (k & (BLOCK - 1)));
    const by = seen[place];
    if (by === search.id || by === FILLED) return;
    if (by !== UNSEEN) {
      search.met = this.rooms[by];
      return;
    }
    if (!whole) for (const s of this.near[block]!) if (this.fills(s, this.low[0] + i + 0.5, this.low[1] + j + 0.5, this.low[2] + k + 0.5)) {
      seen[place] = FILLED;
      return;
    }
    seen[place] = search.id;
    const [a, b, c] = whole ? [i & -BLOCK, j & -BLOCK, k & -BLOCK] : [i, j, k];
    const [nx, ny, nz] = this.size;
    const off = Math.min(a, b, c, nx - 1 - a, ny - 1 - b, nz - 1 - c);
    (search.next[off] ??= []).push(a + nx * (b + ny * c));
    if (off < search.nearest) search.nearest = off;
  }

  // The room of a place, null where it is filled. A search spreads from the place, the nearest to the model's outside first, until it is outside, comes to a place of an earlier search or has seen the whole room.
  private roomOf(i0: number, j0: number, k0: number): number | null {
    const search: Search = { id: this.rooms.length, next: [], nearest: Infinity, met: null };
    this.enter(search, i0, j0, k0);
    if (search.met !== null) return search.met;
    if (search.nearest === Infinity) return null;
    this.rooms.push(search.id);
    const [nx, ny] = this.size;
    while (search.met === null && search.nearest < search.next.length) {
      const place = search.next[search.nearest]?.pop();
      if (place === undefined) {
        search.nearest += 1;
        continue;
      }
      const [i, j, k] = [place % nx, Math.floor(place / nx) % ny, Math.floor(place / (nx * ny))];
      if (this.seenIn(this.blockOf(i, j, k)!).length === 1) this.leaveBlock(search, [i, j, k]);
      else {
        this.enter(search, i - 1, j, k);
        this.enter(search, i + 1, j, k);
        this.enter(search, i, j - 1, k);
        this.enter(search, i, j + 1, k);
        this.enter(search, i, j, k - 1);
        this.enter(search, i, j, k + 1);
      }
    }
    return (this.rooms[search.id] = search.met ?? search.id);
  }

  // Comes from a block that was entered as a whole to all places beside it.
  private leaveBlock(search: Search, at: Vec3): void {
    for (let axis = 0; axis < 3; axis += 1) for (const beside of [at[axis] - 1, at[axis] + BLOCK]) {
      const p: Vec3 = [...at];
      p[axis] = beside;
      const other = this.blockOf(...p);
      const step = other === null || !this.near[other] ? BLOCK : 1;
      const [u, v] = [(axis + 1) % 3, (axis + 2) % 3];
      for (let a = 0; a < BLOCK; a += step) for (let b = 0; b < BLOCK; b += step) {
        p[u] = at[u] + a;
        p[v] = at[v] + b;
        this.enter(search, ...p);
      }
    }
  }
}
