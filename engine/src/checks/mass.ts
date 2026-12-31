// What the parts of a model weigh.
import { getPart } from "../catalog/load.ts";
import { CELL, voxelsOf } from "../catalog/voxels.ts";
import type { VoxelGrid } from "../catalog/voxels.ts";
import type { CatalogPart } from "../catalog/types.ts";
import { worldPoint } from "../dsl/placement.ts";
import { kit } from "../kit.ts";
import { addVec, LDU_MM, scaleVec } from "../math.ts";
import type { Vec3 } from "../math.ts";
import type { PartView } from "./view.ts";

interface PartMass {
  grams: number;
  centre: Vec3; // part frame
  source: "catalog" | "volume";
}

// How many core cells a solid is as heavy as, a surface cell counted half, and its centroid.
interface Weight {
  cells: number;
  centre: Vec3; // part frame
}

const weights = new WeakMap<VoxelGrid, Weight>(); // by voxel grid, so each body of a part has its own

function weightOf(part: CatalogPart): Weight {
  const g = voxelsOf(part);
  const hit = weights.get(g);
  if (hit) return hit;
  const { cells, words, origin, nx, ny, nz, h } = g;
  // A core cell holds 2 and a surface cell 1, so the halves of a row are the sum of its cells. Every sum is a whole number of eighths, which adds up exactly.
  let weight = 0;
  const sum: Vec3 = [0, 0, 0];
  for (let k = 0, row = 0; k < nz; k += 1) for (let j = 0; j < ny; j += 1, row += nx) {
    let [halves, along] = [0, 0]; // of the row's cells, and those times where each stands in it
    for (let i = 0; i < nx;) {
      const c = row + i;
      const whole = (c & 3) === 0 && i + 4 <= nx; // four cells of this row in one word
      const four = whole ? words[c >> 2] : cells[c];
      if (four !== 0) {
        const own = Math.imul(four, 0x01010101) >>> 24; // the sum of the four
        halves += own;
        along += own * i + ((four >>> 8) & 3) + 2 * ((four >>> 16) & 3) + 3 * (four >>> 24);
      }
      i += whole ? 4 : 1;
    }
    const w = halves / 2;
    weight += w;
    sum[0] += w * (origin[0] + 0.5 * h) + (along / 2) * h;
    sum[1] += w * (origin[1] + (j + 0.5) * h);
    sum[2] += w * (origin[2] + (k + 0.5) * h);
  }
  const out: Weight = { cells: weight, centre: scaleVec(sum, 1 / weight) };
  weights.set(g, out);
  return out;
}

// The share a body has of the solids of all bodies of its part; 1 for a part that is not split.
function shareOf(part: CatalogPart, cells: number): number {
  if (part.bodies?.length !== 1) return 1;
  const whole = getPart(part.id);
  return cells / whole.bodies!.reduce((sum, body) => sum + weightOf({ ...whole, bodies: [body] }).cells, 0);
}

// The mass and centre of a part or of one body of it: its catalog mass if it has one, which its bodies share by their solids, else its solid volume times the kit's density, with surface cells counted half. The centre is the solid's centroid either way.
export function massOf(part: CatalogPart): PartMass {
  const { cells, centre } = weightOf(part);
  return part.mass
    ? { grams: part.mass.grams * shareOf(part, cells), centre, source: "catalog" }
    : { grams: cells * (CELL * LDU_MM) ** 3 * kit().parts.density, centre, source: "volume" };
}

// What some parts weigh together, and that times where their centre of mass lies in the world.
export function weigh(parts: PartView[]): { grams: number; moment: Vec3 } {
  let grams = 0;
  let moment: Vec3 = [0, 0, 0];
  for (const p of parts) {
    const m = massOf(p.catalog);
    grams += m.grams;
    moment = addVec(moment, scaleVec(worldPoint(p, m.centre), m.grams));
  }
  return { grams, moment };
}

export const gramsOf = (parts: PartView[]): number => parts.reduce((sum, p) => sum + massOf(p.catalog).grams, 0);

export const heaviest = (parts: PartView[]): PartView => parts.reduce((x, y) => (massOf(y.catalog).grams > massOf(x.catalog).grams ? y : x));
