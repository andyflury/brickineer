// Layers of bricks and plates: which cells other parts leave free, and the pieces of the stock that cover them so that each layer locks the one below.
import { loadCatalog, usable } from "../catalog/load.ts";
import type { CatalogPart } from "../catalog/types.ts";
import { CORE, voxelsOf } from "../catalog/voxels.ts";
import type { VoxelGrid } from "../catalog/voxels.ts";
import { countedAs, linesOf, partStocks } from "../checks/inventory.ts";
import type { PartStock } from "../checks/inventory.ts";
import { worldBox } from "../checks/overlap.ts";
import type { Box } from "../checks/overlap.ts";
import { seatsOf, Standing } from "../dsl/fit.ts";
import { worldPoint } from "../dsl/placement.ts";
import type { Placement } from "../dsl/placement.ts";
import { sameTransform } from "../import/map.ts";
import { kit } from "../kit.ts";
import { mulVec, rotationAbout, IDENTITY } from "../math.ts";
import { cellKey } from "./cells.ts";
import type { Cells } from "./cells.ts";
import { heading, levelLdu, toStuds, unitLdu } from "./units.ts";
import type { Written } from "./written.ts";

export type Kind = "brick" | "plate";

// What a model that takes parts one after the other leaves of the stock: each is taken in a colour, LDraw's code, or with null in any. A copy goes on from what is taken by then.
export class Stock {
  readonly #taken: Map<string, Map<number | null, number>>; // by countedAs of the part, then by colour
  readonly #lots: { of?: (part: CatalogPart) => PartStock; known: Map<string, PartStock> }; // by countedAs, read when first asked
  constructor(from?: Stock) {
    this.#taken = new Map(from ? [...from.#taken].map(([id, own]) => [id, new Map(own)]) : []);
    this.#lots = from ? from.#lots : { known: new Map() };
  }
  // Parts beyond the stock may be taken: they are bought.
  take(part: CatalogPart, count: number, colour: number | null): void {
    const id = countedAs(part);
    if (!this.#taken.has(id)) this.#taken.set(id, new Map());
    const own = this.#taken.get(id)!;
    own.set(colour, (own.get(colour) ?? 0) + count);
  }
  // How many are left for a further need in a colour, as the inventory check would count them, never below 0.
  left(part: CatalogPart, colour: number | null): number {
    const id = countedAs(part);
    if (!this.#lots.known.has(id)) this.#lots.known.set(id, (this.#lots.of ??= partStocks())(part));
    const needs = new Map([[colour, 0], ...(this.#taken.get(id) ?? [])]);
    return linesOf([...needs].map(([c, count]) => ({ colour: c, count })), this.#lots.known.get(id)!)[0].left;
  }
}

interface Piece {
  part: CatalogPart;
  long: number;
  wide: number;
}

// The rectangular brick or plate a part is, as a layer uses it; null for any other part.
export function pieceOf(kind: Kind, part: CatalogPart): Piece | null {
  const { piece } = kit().parts.is(part);
  return piece?.kind === kind ? { part, long: piece.long, wide: piece.wide } : null;
}

// The rectangular bricks or plates a design may use, the largest first.
function piecesOf(kind: Kind): Piece[] {
  return [...loadCatalog().values()].filter(usable).flatMap((part) => pieceOf(kind, part) ?? []).sort((a, b) => b.long * b.wide - a.long * a.wide || b.long - a.long || a.part.id.localeCompare(b.part.id));
}

// Those that are left in a colour, in the same order.
const piecesLeft = (kind: Kind, stock: Stock, colour: number | null): Piece[] => piecesOf(kind).filter((p) => stock.left(p.part, colour) > 0);

// The rectangular bricks or plates that are left in a colour as text, the largest first.
export const showStock = (kind: Kind, stock: Stock, colour: number | null): string => piecesLeft(kind, stock, colour).map((p) => `${p.part.id} ${p.wide}x${p.long} x${stock.left(p.part, colour)}`).join(", ");

// How many levels a course of a kind is high.
export const highOf = (kind: Kind): number => kit().layer.high[kind];

// One layer of one kind, its underside `level` levels above y 0.
export interface Course {
  label: string;
  kind: Kind;
  level: number;
  cells: Cells;
}

// A part that stands before the layers are laid.
export interface Solid extends Placement {
  label: string;
  part: CatalogPart;
}

export interface Laid {
  pieces: (Placement & { part: CatalogPart })[];
  open: Cells; // that no piece was left for
  filled: Map<string, string>; // the label of what fills a cell, by its key
  kept: boolean; // whether the pieces are those the model was last written with
}

const STUD_FIT = 0.025; // studs a stud may lie off the middle of its cell
const SIDE = 0.5; // LDU a sample keeps from the sides of its cell

// The cells of a course that a placed part reaches into: into the room of a piece, but for the stud it is pressed on, or into the room of a piece's stud.
function reached(s: Solid, box: Box, grid: VoxelGrid, course: Course, cells: Set<string>): string[] {
  const [stud, plate, { high: knob, room, core }] = [unitLdu(), levelLdu(), kit().layer.stud];
  const bottom = -plate * course.level;
  const top = bottom - plate * highOf(course.kind);
  const [low, high] = [Math.min(box.max[1], bottom) - SIDE, Math.max(box.min[1], top - knob) + SIDE]; // y points down
  if (low < high) return [];
  const r = s.rotation;
  const hits = (i: number, k: number): boolean => {
    const [x0, x1] = [Math.max(box.min[0], stud * i) + SIDE, Math.min(box.max[0], stud * (i + 1)) - SIDE];
    const [z0, z1] = [Math.max(box.min[2], -stud * (k + 1)) + SIDE, Math.min(box.max[2], -stud * k) - SIDE];
    for (let y = low; y >= high; y -= 1) for (let x = x0; x <= x1; x += 1) for (let z = z0; z <= z1; z += 1) {
      const off = Math.hypot(x - stud * (i + 0.5), z + stud * (k + 0.5));
      if (y < top ? off > core : y > bottom - knob - SIDE && off < room) continue;
      const [a, b, c] = [x - s.position[0], y - s.position[1], z - s.position[2]];
      if (grid.at(r[0] * a + r[3] * b + r[6] * c, r[1] * a + r[4] * b + r[7] * c, r[2] * a + r[5] * b + r[8] * c) === CORE) return true;
    }
    return false;
  };
  const out: string[] = [];
  for (let i = Math.floor(box.min[0] / stud); i * stud < box.max[0]; i += 1) for (let k = Math.floor(-box.max[2] / stud); k * stud < -box.min[2]; k += 1) {
    if (cells.has(cellKey(i, k)) && hits(i, k)) out.push(cellKey(i, k));
  }
  return out;
}

// Sets of joined parts, by number.
class Groups {
  private readonly parent: number[] = [];
  find(n: number): number {
    let r = n;
    while ((this.parent[r] ?? r) !== r) r = this.parent[r];
    this.parent[n] = r;
    return r;
  }
  join(a: number, b: number): void {
    this.parent[this.find(a)] = this.find(b);
  }
}

// Lays the courses from the lowest up, each piece `times` from the stock for a sketch placed that often. A cell that a part or an earlier course fills is left out. Its pieces are of the colour `colours` has for it, null for any. With `buy` the cells the stock leaves open and the pieces it leaves loose take further pieces, beyond the stock. A course keeps the pieces `written` for it, which are not taken from the stock.
export function layCourses(courses: Course[], solids: Solid[], stock: Stock, colours: Map<Course, number | null>, times: number, buy: boolean, written: Written[][]): Map<Course, Laid> {
  const out = new Map<Course, Laid>();
  const shapes = solids.map((s) => ({ s, box: worldBox(s.part, s), grid: voxelsOf(s.part) }));
  courses.forEach((course, n) => {
    const filled = new Map<string, string>();
    for (const before of courses.slice(0, n)) {
      if (before.level >= course.level + highOf(course.kind) || course.level >= before.level + highOf(before.kind)) continue;
      const theirs = new Set(before.cells.map((c) => cellKey(...c)));
      for (const c of course.cells) if (theirs.has(cellKey(...c)) && !out.get(before)!.filled.has(cellKey(...c))) filled.set(cellKey(...c), before.label);
    }
    const wanted = new Set(course.cells.map((c) => cellKey(...c)).filter((k) => !filled.has(k)));
    for (const { s, box, grid } of shapes) for (const k of reached(s, box, grid, course, wanted)) if (!filled.has(k)) filled.set(k, s.label);
    out.set(course, { pieces: [], open: [], filled, kept: false });
  });

  const standing = new Standing();
  const groups = new Groups();
  const studs = new Map<string, number>(); // the part whose stud faces up, by level and cell
  let count = 0;
  const stand = (part: CatalogPart, at: Placement): void => {
    for (const other of standing.joins(part, at).owners) groups.join(count, other);
    standing.add(seatsOf(count, part, at));
    for (const c of part.connectors) {
      if (c.type !== "stud" || mulVec(at.rotation, c.axis)[1] > -0.999) continue;
      const [x, y, z] = toStuds(worldPoint(at, c.base));
      const [i, level, k] = [x - 0.5, (y * unitLdu()) / levelLdu(), z - 0.5].map(Math.round);
      if (Math.max(Math.abs(x - 0.5 - i), Math.abs(y - (level * levelLdu()) / unitLdu()), Math.abs(z - 0.5 - k)) < STUD_FIT) studs.set(`${level}:${cellKey(i, k)}`, count);
    }
    count += 1;
  };
  for (const s of solids) stand(s.part, s);
  for (const course of [...courses].sort((a, b) => a.level - b.level)) {
    const laid = out.get(course)!;
    const cells = course.cells.filter((c) => !laid.filled.has(cellKey(...c)));
    const ground: Ground = {
      alongX: Math.round(course.level / highOf(course.kind)) % 2 === 0,
      under: (i, k) => studs.get(`${course.level}:${cellKey(i, k)}`) ?? -1,
      groupOf: (n) => groups.find(n),
    };
    const colour = colours.get(course)!;
    const left = (p: CatalogPart): number => Math.floor(stock.left(p, colour) / times);
    const kept = writtenFor(course, cells, written);
    laid.kept = kept !== null;
    let bond = kept ? { tiles: kept, open: [], loose: 0 } : cover(cells, piecesLeft(course.kind, stock, colour), left, ground);
    if (buy && (bond.open.length > 0 || bond.loose > 0)) bond = coverBuying(cells, bond, piecesOf(course.kind), left, ground);
    laid.open = bond.open;
    for (const t of bond.tiles) {
      const at = placeOf(course, t);
      laid.pieces.push({ part: t.part, ...at });
      if (!kept) stock.take(t.part, times, colour);
      stand(t.part, at);
    }
  }
  return out;
}

interface Tile {
  part: CatalogPart;
  i: number; // lowest corner
  k: number;
  w: number; // cells along x
  d: number; // cells along z
}

const placeOf = ({ level, kind }: Course, t: Tile): Placement => ({
  rotation: t.w >= t.d ? IDENTITY : rotationAbout(heading("y").dir, 90),
  position: [unitLdu() * (t.i + t.w / 2), -levelLdu() * (level + highOf(kind)), -unitLdu() * (t.k + t.d / 2)],
});

// The pieces of the first list that cover exactly these cells of a course, in the order they were laid; null where none does.
function writtenFor(course: Course, cells: Cells, written: Written[][]): Tile[] | null {
  const wanted = new Set(cells.map((c) => cellKey(...c)));
  const keysOf = (t: Tile): string[] => Array.from({ length: t.w * t.d }, (_, n) => cellKey(t.i + (n % t.w), t.k + Math.floor(n / t.w)));
  for (const list of written) {
    const tiles = list.flatMap((at): Tile[] => {
      const piece = pieceOf(course.kind, at.part);
      if (!piece) return [];
      const [w, d] = Math.abs(at.rotation[0]) > 0.5 ? [piece.long, piece.wide] : [piece.wide, piece.long];
      const t: Tile = { part: at.part, i: Math.round(at.position[0] / unitLdu() - w / 2), k: Math.round(-at.position[2] / unitLdu() - d / 2), w, d };
      return sameTransform(at, placeOf(course, t)) && keysOf(t).every((key) => wanted.has(key)) ? [t] : [];
    });
    const covered = tiles.flatMap(keysOf);
    if (covered.length === wanted.size && new Set(covered).size === wanted.size) return tiles;
  }
  return null;
}

// What a layer is laid on.
interface Ground {
  alongX: boolean; // the way its long pieces run by preference
  under: (i: number, k: number) => number; // the part whose stud a cell stands on, -1 for none
  groupOf: (part: number) => number; // the group that part is joined to
}

// The pieces of a layer.
interface Cover {
  tiles: Tile[];
  open: Cells; // that no piece was left for
  loose: number; // looseOf the tiles
}

const TRIES = 24; // bonds compared for a layer
const MORE_TRIES = 150; // while cells stay open or pieces loose
const LARGE = 8; // cells beyond which a larger piece is hardly better, so that the largest are not spent first
// What a piece is worth in the bond, against one cell it covers.
const WORTH = { area: 0.1, seam: -0.8, stranded: -6, held: 1.5, joins: 4, unheld: -3, narrow: -1.5, along: 0.5, bought: -10, jitter: 4 };
// What a bond costs: an open cell, a loose group, a seam above a seam, a piece of one and of two cells, a piece beyond the stock.
const COST = { open: 1000, loose: 20, seam: 0.3, one: 3, two: 1, bought: 10 };

// The groups a layer of cells cannot help ending up in: one for each patch of touching cells, any number where none of them stands on anything.
function fewestGroups(cells: Cells, { under }: Ground): number {
  if (cells.every(([i, k]) => under(i, k) === -1)) return Infinity;
  const numbers = new Map(cells.map(([i, k], n) => [cellKey(i, k), n]));
  const patches = new Groups();
  cells.forEach(([i, k], n) => {
    for (const near of [numbers.get(cellKey(i + 1, k)), numbers.get(cellKey(i, k + 1))]) if (near !== undefined) patches.join(n, near);
  });
  return new Set(cells.map((_, n) => patches.find(n))).size;
}

// How many groups the pieces of a layer end up in beyond the fewest, each joined to others through the groups it stands on. `groupUnder` is the group under a cell of a piece, counted from the piece's lowest corner, -1 for none.
function looseOf<T extends Pick<Tile, "w" | "d">>(tiles: T[], groupUnder: (tile: T, a: number, b: number) => number, fewest: number): number {
  const ends = new Groups();
  const seen = new Map<number, number>(); // number of a group below, after those of the pieces
  tiles.forEach((t, n) => {
    for (let b = 0; b < t.d; b += 1) for (let a = 0; a < t.w; a += 1) {
      const g = groupUnder(t, a, b);
      if (g === -1) continue;
      if (!seen.has(g)) seen.set(g, tiles.length + seen.size);
      ends.join(n, seen.get(g)!);
    }
  });
  return Math.max(0, new Set(tiles.map((_, n) => ends.find(n))).size - fewest);
}

// A layer that the stock leaves open or loose, with further pieces: first any piece on the open cells alone, the pieces of the stock staying where they lie; where pieces are loose even so, the whole layer once more, from the stock and at a price beyond it, if that leaves fewer loose.
function coverBuying(cells: Cells, fromStock: Cover, pieces: Piece[], leftOf: (part: CatalogPart) => number, ground: Ground): Cover {
  const more = cover(fromStock.open, pieces, () => Infinity, ground);
  const tiles = [...fromStock.tiles, ...more.tiles];
  const groupUnder = (t: Tile, a: number, b: number): number => {
    const below = ground.under(t.i + a, t.k + b);
    return below === -1 ? -1 : ground.groupOf(below);
  };
  const filled: Cover = { tiles, open: more.open, loose: looseOf(tiles, groupUnder, fewestGroups(cells, ground)) };
  if (filled.loose === 0) return filled;
  const again = cover(cells, pieces, leftOf, ground, true);
  return again.loose < filled.loose ? again : filled;
}

// Covers cells with the pieces left, or with `beyond` also with more of them than are left: the cheapest of a fixed run of bonds, each laid from the lowest or the highest corner.
function cover(cells: Cells, pieces: Piece[], leftOf: (part: CatalogPart) => number, ground: Ground, beyond = false): Cover {
  if (cells.length === 0) return { tiles: [], open: [], loose: 0 };
  const { alongX, under, groupOf } = ground;
  const margin = 1 + Math.max(1, ...pieces.map((p) => p.long)); // holds every cell a piece or its neighbours reach
  const [is, ks] = [cells.map((c) => c[0]), cells.map((c) => c[1])];
  const [i0, k0] = [Math.min(...is) - margin, Math.min(...ks) - margin];
  const wide = Math.max(...is) - i0 + 1 + margin;
  const size = wide * (Math.max(...ks) - k0 + 1 + margin);
  const wanted = new Uint8Array(size);
  const below = new Int32Array(size);
  const groups = new Int32Array(size);
  for (let c = 0; c < size; c += 1) {
    below[c] = under(i0 + (c % wide), k0 + Math.floor(c / wide));
    groups[c] = below[c] === -1 ? -1 : groupOf(below[c]);
  }
  const order = cells.map(([i, k]) => i - i0 + wide * (k - k0)).sort((a, b) => a - b);
  for (const c of order) wanted[c] = 1;
  const bare = order.every((c) => below[c] === -1);
  const stock = pieces.map((p) => leftOf(p.part));
  const counted = pieces.map((p) => pieces.findIndex((q) => countedAs(q.part) === countedAs(p.part))); // the piece whose count a piece is taken from, one for a part and its equivalents
  const fewest = fewestGroups(cells, ground);

  interface Bond { tiles: { n: number; c: number; w: number; d: number }[]; open: number[]; loose: number; cost: number }
  const layOnce = (seed: number): Bond => {
    const step = seed % 2 === 0 ? 1 : -1; // from the lowest corner on, or from the highest
    const free = wanted.slice();
    const left = stock.slice();
    let state = seed * 7919 + 1;
    const jitter = (): number => {
      state = (state * 48271) % 2147483647;
      return seed === 0 ? 0 : (WORTH.jitter * (state % 1000)) / 1000;
    };
    const seam = (a: number, b: number): number => (below[a] !== -1 && below[b] !== -1 && below[a] !== below[b] ? 1 : 0);
    const bond: Bond = { tiles: [], open: [], loose: 0, cost: 0 };
    const [held, joined]: number[][] = [[], []];
    for (let at = 0; at < order.length; at += 1) {
      const c = order[step === 1 ? at : order.length - 1 - at];
      if (free[c] === 0) continue;
      let best: { n: number; c: number; w: number; d: number; seams: number; score: number } | null = null;
      for (let n = 0; n < pieces.length; n += 1) {
        const bought = left[counted[n]] < 1;
        if (bought && !beyond) continue;
        const p = pieces[n];
        for (let turn = 0; turn < (p.long === p.wide ? 1 : 2); turn += 1) {
          const [w, d] = turn === 0 ? [p.long, p.wide] : [p.wide, p.long];
          const low = step === 1 ? c : c - (w - 1) - wide * (d - 1);
          let fits = true;
          for (let b = 0; b < d && fits; b += 1) for (let a = 0; a < w; a += 1) if (free[low + a + wide * b] === 0) {
            fits = false;
            break;
          }
          if (!fits) continue;
          held.length = 0;
          joined.length = 0;
          for (let b = 0; b < d; b += 1) for (let a = 0; a < w; a += 1) {
            const cell = low + a + wide * b;
            if (below[cell] === -1) continue;
            if (!held.includes(below[cell])) held.push(below[cell]);
            if (!joined.includes(groups[cell])) joined.push(groups[cell]);
          }
          for (let b = 0; b < d; b += 1) for (let a = 0; a < w; a += 1) free[low + a + wide * b] = 0;
          // A free cell beside the piece is stranded when every cell next to it is taken.
          const alone = (cell: number): number => (free[cell] === 1 && free[cell + 1] === 0 && free[cell - 1] === 0 && free[cell + wide] === 0 && free[cell - wide] === 0 ? 1 : 0);
          let [seams, stranded] = [0, 0];
          for (let b = 0; b < d; b += 1) {
            const [first, last] = [low + wide * b, low + w - 1 + wide * b];
            seams += seam(first - 1, first) + seam(last, last + 1);
            stranded += alone(first - 1) + alone(last + 1);
          }
          for (let a = 0; a < w; a += 1) {
            const [first, last] = [low + a, low + a + wide * (d - 1)];
            seams += seam(first - wide, first) + seam(last, last + wide);
            stranded += alone(first - wide) + alone(last + wide);
          }
          for (let b = 0; b < d; b += 1) for (let a = 0; a < w; a += 1) free[low + a + wide * b] = 1;
          const area = w * d;
          const score = Math.min(area, LARGE) + WORTH.area * area + WORTH.seam * seams + WORTH.stranded * stranded + WORTH.held * Math.min(held.length, 3) + WORTH.joins * Math.max(0, joined.length - 1)
            + (!bare && held.length === 0 ? WORTH.unheld : 0) + (p.wide === 1 ? WORTH.narrow : 0) + (w >= d === alongX ? WORTH.along : 0) + (bought ? WORTH.bought : 0) + jitter();
          if (!best || score > best.score) best = { n, c: low, w, d, seams, score };
        }
      }
      if (!best) {
        bond.open.push(c);
        free[c] = 0;
        continue;
      }
      if (left[counted[best.n]] < 1) bond.cost += COST.bought;
      left[counted[best.n]] -= 1;
      for (let b = 0; b < best.d; b += 1) for (let a = 0; a < best.w; a += 1) free[best.c + a + wide * b] = 0;
      bond.tiles.push({ n: best.n, c: best.c, w: best.w, d: best.d });
      bond.cost += COST.seam * best.seams + (best.w * best.d === 1 ? COST.one : best.w * best.d === 2 ? COST.two : 0);
    }
    bond.loose = looseOf(bond.tiles, (t, a, b) => groups[t.c + a + wide * b], fewest);
    bond.cost += COST.open * bond.open.length + COST.loose * bond.loose;
    return bond;
  };

  let best = layOnce(0);
  const unsettled = (): boolean => best.open.length > 0 || best.loose > 0;
  for (let seed = 1; seed < (unsettled() ? MORE_TRIES : TRIES); seed += 1) {
    const next = layOnce(seed);
    if (next.cost < best.cost) best = next;
  }
  const cellAt = (c: number): [number, number] => [i0 + (c % wide), k0 + Math.floor(c / wide)];
  return {
    tiles: best.tiles.map((t) => {
      const [i, k] = cellAt(t.c);
      return { part: pieces[t.n].part, i, k, w: t.w, d: t.d };
    }),
    open: best.open.sort((a, b) => a - b).map(cellAt),
    loose: best.loose,
  };
}
