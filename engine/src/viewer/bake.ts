// Bakes LDraw parts into compact binary geometry at generate time. LDraw files are parsed as data only.
import { gzipSync } from "node:zlib";
import type { BufferGeometry, Group, LineSegments, Material, Mesh, Object3D } from "three";
import { Matrix3, Vector3 } from "three";
import { LDrawLoader } from "three/addons/loaders/LDrawLoader.js";
import { LDrawConditionalLineMaterial } from "three/addons/materials/LDrawConditionalLineMaterial.js";
import { colourValue } from "../catalog/ldraw.ts";
import { partLibrary } from "../catalog/load.ts";
import type { CatalogPart } from "../catalog/types.ts";
import { pieceLines } from "../dsl/ldraw-output.ts";
import { IDENTITY } from "../math.ts";
import { startServer } from "../render/server.ts";
import { POSITION_SCALE } from "./app/decode.ts";
import type { Chunk, ColourDef, Shape } from "./types.ts";

const MAIN_COLOUR = "16";

// FileLoader reports progress through a DOM class that Node lacks.
class NodeProgressEvent extends Event {
  constructor(type: string) {
    super(type);
  }
}

interface Soup {
  positions: number[];
  normals: number[];
}

class Writer {
  private readonly buffers: Buffer[] = [];
  private size = 0;

  // Appends an array at a four-byte boundary.
  add(view: ArrayBufferView): void {
    const pad = (4 - (this.size % 4)) % 4;
    if (pad > 0) this.buffers.push(Buffer.alloc(pad));
    const bytes = Buffer.from(view.buffer, view.byteOffset, view.byteLength);
    this.buffers.push(bytes);
    this.size += pad + bytes.length;
  }

  finish(): Buffer {
    return Buffer.concat(this.buffers);
  }
}

function indexed(soup: Soup): { positions: Int16Array; normals: Int8Array; indices: Uint16Array | Uint32Array } {
  const seen = new Map<string, number>();
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i < soup.positions.length; i += 3) {
    const p = [0, 1, 2].map((k) => Math.round(soup.positions[i + k] * POSITION_SCALE));
    const n = [0, 1, 2].map((k) => Math.round(soup.normals[i + k] * 127));
    const key = String.fromCharCode(p[0], p[1], p[2], n[0], n[1], n[2]); // 16 bits of each, as many as are written
    let index = seen.get(key);
    if (index === undefined) {
      index = positions.length / 3;
      seen.set(key, index);
      positions.push(...p);
      normals.push(...n);
    }
    indices.push(index);
  }
  return {
    positions: Int16Array.from(positions), normals: Int8Array.from(normals),
    indices: positions.length / 3 > 65535 ? Uint32Array.from(indices) : Uint16Array.from(indices),
  };
}

function codeOf(material: Material): string {
  return String(material.userData.code);
}

// Collects triangles by colour code and edge lines of one loaded part, in part coordinates.
function collect(group: Group): { soups: Map<string, Soup>; edges: number[] } {
  const soups = new Map<string, Soup>();
  const edges: number[] = [];
  group.updateMatrixWorld(true);
  const v = new Vector3();
  const normalMatrix = new Matrix3();
  group.traverse((o: Object3D) => {
    const mesh = o as Mesh;
    const line = o as LineSegments;
    if (line.isLineSegments && !(o as unknown as { isConditionalLine?: boolean }).isConditionalLine) {
      const p = line.geometry.getAttribute("position");
      for (let i = 0; i < p.count; i += 1) {
        v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld);
        edges.push(v.x, v.y, v.z);
      }
      return;
    }
    if (!mesh.isMesh) return;
    normalMatrix.getNormalMatrix(o.matrixWorld);
    const geometry: BufferGeometry = mesh.geometry;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const p = geometry.getAttribute("position");
    const n = geometry.getAttribute("normal");
    const ranges = geometry.groups.length > 0 ? geometry.groups : [{ start: 0, count: p.count, materialIndex: 0 }];
    for (const r of ranges) {
      const code = codeOf(materials[r.materialIndex ?? 0]);
      const soup = soups.get(code) ?? { positions: [], normals: [] };
      soups.set(code, soup);
      for (let i = r.start; i < r.start + r.count; i += 1) {
        v.fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld);
        soup.positions.push(v.x, v.y, v.z);
        v.fromBufferAttribute(n, i).applyMatrix3(normalMatrix).normalize();
        soup.normals.push(v.x, v.y, v.z);
      }
    }
  });
  return { soups, edges };
}

// The pieces of one body of a part, or of the whole part without bodies.
function wrapper(part: CatalogPart, body: number): string {
  const refs = pieceLines(part.bodies ? { ...part, bodies: [part.bodies[body]] } : part, MAIN_COLOUR, IDENTITY, [0, 0, 0]);
  const name = body === 0 ? part.id : `${part.id}-${body}`;
  return `0 ${name}\n0 Name: ${name}.ldr\n0 !LDRAW_ORG Unofficial_Model\n${refs.join("\n")}\n`;
}

export interface Baked {
  shapes: Shape[];
  geometry: Buffer; // gzip of the arrays of every chunk and edge set, in `shapes` order
}

type Parse = (part: CatalogPart, body: number) => Promise<Group>;

// Runs `use` with a parser of one body of a part into a group, through an LDrawLoader on the local LDraw server, which stops afterwards.
async function withLoader<T>(use: (parse: Parse) => Promise<T>): Promise<T> {
  const global = globalThis as unknown as { ProgressEvent?: unknown };
  global.ProgressEvent ??= NodeProgressEvent;
  const server = await startServer();
  try {
    const loader = new LDrawLoader();
    loader.smoothNormals = true;
    loader.setConditionalLineMaterial(LDrawConditionalLineMaterial);
    loader.setPartsLibraryPath(`${server.origin}/ldraw/`);
    await loader.preloadMaterials(`${server.origin}/ldraw/LDConfig.ldr`);
    return await use((part, body) => new Promise<Group>((done, fail) => loader.parse(wrapper(part, body), done, fail)));
  } finally {
    await server.close();
  }
}

// Arrays per chunk: positions (Int16), normals (Int8), indices (Uint16, or Uint32 past 65535 vertices). Then edge positions (Int16).
export async function bakeShapes(entries: { part: CatalogPart; body: number }[]): Promise<Baked> {
  return withLoader(async (parse) => {
    const writer = new Writer();
    const shapes: Shape[] = [];
    for (const { part, body } of entries) {
      const group = await parse(part, body);
      const { soups, edges } = collect(group);
      const chunks: Chunk[] = [];
      for (const [code, soup] of soups) {
        const { positions, normals, indices } = indexed(soup);
        writer.add(positions);
        writer.add(normals);
        writer.add(indices);
        chunks.push({ colour: code === MAIN_COLOUR ? null : Number(code), vertices: positions.length / 3, indices: indices.length });
      }
      writer.add(Int16Array.from(edges, (x) => Math.round(x * POSITION_SCALE)));
      shapes.push({ id: part.id, body, name: part.name, chunks, lines: edges.length / 3 });
    }
    return { shapes, geometry: gzipSync(writer.finish(), { level: 9 }) };
  });
}

// The conditional lines of each entry in part coordinates, which the bake leaves out: per line 12 floats, its two ends and its two control points. A line shows in a view where both control points fall on the same side of it.
export async function conditionalLines(entries: { part: CatalogPart; body: number }[]): Promise<Float32Array[]> {
  return withLoader(async (parse) => {
    const out: Float32Array[] = [];
    const v = new Vector3();
    for (const { part, body } of entries) {
      const group = await parse(part, body);
      group.updateMatrixWorld(true);
      const lines: number[] = [];
      group.traverse((o: Object3D) => {
        if (!(o as unknown as { isConditionalLine?: boolean }).isConditionalLine) return;
        const g = (o as LineSegments).geometry;
        const ends = [g.getAttribute("position"), g.getAttribute("control0"), g.getAttribute("control1")];
        for (let i = 0; i + 1 < ends[0].count; i += 2) {
          for (const [a, k] of [[ends[0], i], [ends[0], i + 1], [ends[1], i], [ends[2], i]] as const) {
            v.fromBufferAttribute(a, k).applyMatrix4(o.matrixWorld);
            lines.push(v.x, v.y, v.z);
          }
        }
      });
      out.push(Float32Array.from(lines));
    }
    return out;
  });
}

// The colour table of the LDraw library, restricted to the given codes.
export function coloursOf(codes: Iterable<number>): Record<string, ColourDef> {
  const library = partLibrary();
  return Object.fromEntries([...codes].map((code) => [code, colourValue(library, code)]));
}
