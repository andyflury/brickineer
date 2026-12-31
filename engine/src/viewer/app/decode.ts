// Reads the baked geometry, gzip bytes as bake.ts writes them, in the browser and in Node.
import { BufferAttribute, BufferGeometry, Box3 } from "three";
import type { Shape } from "../types.ts";

export const POSITION_SCALE = 20; // stored units per LDU

export interface DecodedChunk {
  colour: number | null;
  geometry: BufferGeometry;
}

export interface DecodedShape {
  chunks: DecodedChunk[];
  lines: BufferAttribute;
  box: Box3;
}

async function gunzip(bytes: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer> {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(stream).arrayBuffer();
}

export async function decodeShapes(shapes: Shape[], bytes: Uint8Array<ArrayBuffer>): Promise<DecodedShape[]> {
  const buffer = await gunzip(bytes);
  let at = 0;
  const take = <T>(make: (offset: number, length: number) => T, length: number, bytes: number): T => {
    if (length === 0) return make(0, 0);
    at = (at + 3) & ~3;
    const view = make(at, length);
    at += length * bytes;
    return view;
  };
  const scaled = (source: Int16Array): Float32Array => Float32Array.from(source, (v) => v / POSITION_SCALE);
  return shapes.map((shape) => {
    const box = new Box3();
    const chunks = shape.chunks.map((c) => {
      const positions = take((o, n) => new Int16Array(buffer, o, n), c.vertices * 3, 2);
      const normals = take((o, n) => new Int8Array(buffer, o, n), c.vertices * 3, 1);
      const wide = c.vertices > 65535;
      const indices = take((o, n) => (wide ? new Uint32Array(buffer, o, n) : new Uint16Array(buffer, o, n)), c.indices, wide ? 4 : 2);
      const geometry = new BufferGeometry();
      geometry.setAttribute("position", new BufferAttribute(scaled(positions), 3));
      geometry.setAttribute("normal", new BufferAttribute(normals, 3, true));
      geometry.setIndex(new BufferAttribute(indices, 1));
      geometry.computeBoundingBox();
      box.union(geometry.boundingBox!);
      return { colour: c.colour, geometry };
    });
    const lines = new BufferAttribute(scaled(take((o, n) => new Int16Array(buffer, o, n), shape.lines * 3, 2)), 3);
    return { chunks, lines, box };
  });
}
