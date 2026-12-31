// A body's mesh with its colours and round primitives, and its solid as cells judged by their middle.
import { forEachTriangle } from "../../catalog/geometry.ts";
import { partLibrary } from "../../catalog/load.ts";
import { piecesOf } from "../../catalog/pieces.ts";
import type { CatalogPart } from "../../catalog/types.ts";
import type { Bounds } from "../../catalog/voxels.ts";
import { addVec, cross, dot, length, mulMat, mulVec, scaleVec, subVec } from "../../math.ts";
import type { Mat3, Vec3 } from "../../math.ts";

export interface Primitive {
  file: string;
  rotation: Mat3; // and scale: the primitive's axes in part coordinates
  position: Vec3;
}

export interface BodyMesh extends Bounds {
  triangles: number[]; // nine numbers each, LDU
  colours: number[]; // one for each triangle; 16: the colour the part is placed in
  primitives: Primitive[];
}

const MAIN = 16;
const FLAT = 1e-6; // LDU²: twice the area below which a triangle has no direction

export const cornersOf = (triangles: number[], t: number): [Vec3, Vec3, Vec3] => {
  const [v, i] = [triangles, 9 * t];
  return [[v[i], v[i + 1], v[i + 2]], [v[i + 3], v[i + 4], v[i + 5]], [v[i + 6], v[i + 7], v[i + 8]]];
};

// Across a triangle's plane, as long as twice its area.
export const across = ([a, b, c]: [Vec3, Vec3, Vec3]): Vec3 => cross(subVec(b, a), subVec(c, a));

// The mesh of one body of a part in the part's axes, less the part's flexible subfiles.
export function meshOfBody(part: CatalogPart, body: number): BodyMesh {
  const pieces = part.bodies ? part.bodies[body].pieces : piecesOf(part);
  const mesh: BodyMesh = { triangles: [], colours: [], primitives: [], min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  for (const piece of pieces) {
    const at = (v: Vec3): Vec3 => addVec(mulVec(piece.rotation, v), piece.position);
    const colourOf = (code: number): number => (code === MAIN ? piece.colour : code);
    forEachTriangle(partLibrary(), `${piece.file}.dat`, (a, b, c, colour) => {
      const corners: [Vec3, Vec3, Vec3] = [at(a), at(b), at(c)];
      if (length(across(corners)) <= FLAT) return;
      mesh.colours.push(colourOf(colour));
      for (const p of corners) {
        mesh.triangles.push(...p);
        for (let i = 0; i < 3; i += 1) {
          mesh.min[i] = Math.min(mesh.min[i], p[i]);
          mesh.max[i] = Math.max(mesh.max[i], p[i]);
        }
      }
    }, part.flexible, (file, mat, pos) => mesh.primitives.push({ file, rotation: mulMat(piece.rotation, mat), position: at(pos) }));
  }
  if (mesh.colours.length === 0) throw new Error(`body ${body} of part ${part.id} has no mesh`);
  return mesh;
}

export interface Grid extends Bounds {
  cell: number; // LDU
  origin: Vec3;
  size: Vec3; // cells along x, y and z
  cells: Uint8Array; // 1: solid
}

// The grid's place round a mesh, with a margin of empty cells.
function frameOf({ min, max }: Bounds, cell: number): Pick<Grid, "origin" | "size"> {
  const origin = min.map((v) => (Math.floor(v / cell + 1e-6) - 3) * cell) as Vec3;
  return { origin, size: max.map((v, i) => Math.ceil((v - origin[i]) / cell) + 3) as Vec3 };
}

export const FINEST = 0.25; // LDU

// Small parts have fine cells, large ones coarse cells.
export function cellFor(mesh: Bounds): number {
  const [x, y, z] = frameOf(mesh, 1).size;
  const cells = x * y * z;
  return cells < 60_000 ? FINEST : cells > 1_400_000 ? 1 : 0.5;
}

// The point of a triangle nearest to p.
function nearest(p: Vec3, a: Vec3, b: Vec3, c: Vec3): Vec3 {
  const [ab, ac] = [subVec(b, a), subVec(c, a)];
  const from = (corner: Vec3): [number, number] => [dot(ab, subVec(p, corner)), dot(ac, subVec(p, corner))];
  const [d1, d2] = from(a);
  if (d1 <= 0 && d2 <= 0) return a;
  const [d3, d4] = from(b);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return addVec(a, scaleVec(ab, d1 / (d1 - d3)));
  const [d5, d6] = from(c);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return addVec(a, scaleVec(ac, d2 / (d2 - d6)));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return addVec(b, scaleVec(subVec(c, b), (d4 - d3) / (d4 - d3 + (d5 - d6))));
  const den = 1 / (va + vb + vc);
  return addVec(addVec(a, scaleVec(ab, vb * den)), scaleVec(ac, vc * den));
}

const NONE = -1;
const REACH = 6; // cells

// The solid of a mesh. A cell near a face is solid when its middle lies behind the nearest one, any other when the outside does not reach it. Which side of a face is its front is found from the outside, not from the file's winding.
export function solidGrid(mesh: BodyMesh, cell: number): Grid {
  const { triangles, colours } = mesh;
  const { origin, size } = frameOf(mesh, cell);
  const [nx, ny, nz] = size;
  const nxy = nx * ny;
  const near = 0.95 * cell;
  const least = new Float32Array(nxy * nz).fill(1e9); // to the nearest face
  const face = new Int32Array(least.length).fill(NONE); // that face
  const ahead = new Float32Array(least.length); // of its plane
  const normals = colours.map((_, t) => {
    const n = across(cornersOf(triangles, t));
    return scaleVec(n, 1 / length(n));
  });

  colours.forEach((_, t) => {
    const [a, b, c] = cornersOf(triangles, t);
    const normal = normals[t];
    const plane = dot(normal, a);
    const lo = [0, 1, 2].map((i) => Math.max(0, Math.floor((Math.min(a[i], b[i], c[i]) - near - origin[i]) / cell)));
    const hi = [0, 1, 2].map((i) => Math.min(size[i] - 1, Math.floor((Math.max(a[i], b[i], c[i]) + near - origin[i]) / cell)));
    for (let k = lo[2]; k <= hi[2]; k += 1) for (let j = lo[1]; j <= hi[1]; j += 1) for (let i = lo[0]; i <= hi[0]; i += 1) {
      const p: Vec3 = [origin[0] + (i + 0.5) * cell, origin[1] + (j + 0.5) * cell, origin[2] + (k + 0.5) * cell];
      const off = dot(normal, p) - plane;
      if (Math.abs(off) > near) continue;
      const distance = length(subVec(p, nearest(p, a, b, c)));
      if (distance > near) continue;
      const at = i + nx * (j + ny * k);
      // Of two faces equally near, as at an edge, the one the middle lies farther ahead of or behind decides.
      if (distance < least[at] - 1e-4 || (distance < least[at] + 1e-4 && Math.abs(off) > Math.abs(ahead[at]))) {
        least[at] = Math.min(least[at], distance);
        face[at] = t;
        ahead[at] = off;
      }
    }
  });

  const outside = new Uint8Array(least.length);
  const stack = new Int32Array(least.length);
  let top = 0;
  const reach = (c: number): void => {
    if (outside[c] || face[c] !== NONE) return;
    outside[c] = 1;
    stack[top++] = c;
  };
  reach(0);
  while (top > 0) {
    const c = stack[--top];
    const i = c % nx;
    const j = Math.floor(c / nx) % ny;
    const k = Math.floor(c / nxy);
    if (i > 0) reach(c - 1);
    if (i < nx - 1) reach(c + 1);
    if (j > 0) reach(c - nx);
    if (j < ny - 1) reach(c + nx);
    if (k > 0) reach(c - nxy);
    if (k < nz - 1) reach(c + nxy);
  }

  // Whether a place lies in the outside or in the part; null where a face is near.
  const isOut = (p: Vec3): boolean | null => {
    const [i, j, k] = p.map((x, a) => Math.floor((x - origin[a]) / cell));
    if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) return true;
    const c = i + nx * j + nxy * k;
    return face[c] === NONE ? outside[c] === 1 : null;
  };
  // 1 for a face whose normal looks to the outside, -1 for one whose normal looks into the part, by a vote of four of its points; 0 for one both sides of which look alike.
  const sides = colours.map((_, t) => {
    const corners = cornersOf(triangles, t);
    let vote = 0;
    for (const shares of [[1 / 3, 1 / 3, 1 / 3], [0.6, 0.2, 0.2], [0.2, 0.6, 0.2], [0.2, 0.2, 0.6]]) for (const side of [1, -1]) {
      const out = isOut([0, 1, 2].map((i) => corners.reduce((sum, p, n) => sum + shares[n] * p[i], side * 2.2 * cell * normals[t][i])) as Vec3);
      if (out !== null) vote += out ? side : -side;
    }
    return Math.sign(vote);
  });
  const cells = Uint8Array.from(face, (t, c) => {
    if (t === NONE) return 1 - outside[c];
    if (sides[t] !== 0) return ahead[c] * sides[t] < 0 ? 1 : 0;
    // Such a face lies in the part or under another one: the cell is what is found on its own side of it.
    const middle: Vec3 = [origin[0] + ((c % nx) + 0.5) * cell, origin[1] + ((Math.floor(c / nx) % ny) + 0.5) * cell, origin[2] + (Math.floor(c / nxy) + 0.5) * cell];
    for (let far = 1; far <= REACH; far += 1) {
      const out = isOut(addVec(middle, scaleVec(normals[t], Math.sign(ahead[c]) * far * cell)));
      if (out !== null) return out ? 0 : 1;
    }
    return 1;
  });
  return { cell, origin, size, cells, min: mesh.min, max: mesh.max };
}
