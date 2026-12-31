// The shape of a part's body, made once per computer and kept in the app's data folder.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync, inflateSync } from "node:zlib";
import { boreOf } from "../../catalog/gears.ts";
import { writeWhole } from "../../catalog/geometry-file.ts";
import type { CatalogPart } from "../../catalog/types.ts";
import { SHAPES } from "../../paths.ts";
import type { Axis } from "./outline.ts";
import { slabsOf } from "./slabs.ts";
import type { Slab, Teeth } from "./slabs.ts";
import { meshOfBody } from "./solid.ts";
import type { BodyMesh } from "./solid.ts";

// In the part's axes, each body where the catalog holds it.
export interface Shape {
  slabs: Slab[]; // in the order they are built and cut
}

export const SHAPE_RULES = 3; // the number of the rules that turn a mesh into slabs: solidGrid, slabsOf and what they call. Raised whenever they give other slabs

// The file name of the shape of a mesh: a hash of all that its slabs depend on.
export function shapeName(rules: number, { triangles, colours, primitives }: BodyMesh, teeth: Teeth | null): string {
  const round = primitives.map(({ file, rotation, position }) => [file, ...rotation, ...position]);
  return createHash("sha256").update(JSON.stringify([rules, teeth, round, colours])).update(new Float64Array(triangles)).digest("hex");
}

// The teeth of a body's gear, when it turns about one of the part's axes. A worm's thread is no teeth.
export function teethOf({ gear, connectors }: CatalogPart, body: number): Teeth | null {
  if (!gear?.teeth || gear.type === "worm") return null;
  const held = connectors.filter((c) => (c.body ?? 0) === body);
  const bore = gear.turnsOn ? held.find((c) => c.name === gear.turnsOn) : boreOf(held);
  const axis = bore?.axis.findIndex((x) => Math.abs(x) > 0.999) ?? -1;
  return axis < 0 ? null : { axis: axis as Axis, count: gear.teeth };
}

// A kept shape, or null when there is none or the file holds something else.
function read(file: string): Shape | null {
  try {
    const kept = JSON.parse(inflateSync(readFileSync(file)).toString("utf8")) as Shape | null;
    return Array.isArray(kept?.slabs) && kept.slabs.length > 0 ? kept : null;
  } catch {
    return null;
  }
}

// The shape of one body of a part as the catalog holds it, neither slid nor bent: read from the disk, or else made and kept there. A folder that cannot be written keeps none. `drawing` is called before one is made.
export function shapeOf(part: CatalogPart, body: number, drawing?: () => void): Shape {
  const mesh = meshOfBody(part, body);
  const teeth = teethOf(part, body);
  const file = join(SHAPES, shapeName(SHAPE_RULES, mesh, teeth));
  const kept = read(file);
  if (kept !== null) return kept;
  drawing?.();
  const shape: Shape = { slabs: slabsOf(mesh, teeth) };
  try {
    writeWhole(file, deflateSync(JSON.stringify(shape)));
  } catch { /* none is kept */ }
  return shape;
}
