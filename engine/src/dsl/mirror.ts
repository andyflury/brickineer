// Resolves the mirror image of a part to a real part: itself reflected through a local plane, or its catalogued opposite.
import { getPart } from "../catalog/load.ts";
import type { CatalogConnector, CatalogPart } from "../catalog/types.ts";
import { voxelsOf } from "../catalog/voxels.ts";
import type { VoxelGrid } from "../catalog/voxels.ts";
import { addVec, dot, length, mulMat, mulVec, subVec } from "../math.ts";
import type { Mat3, Vec3 } from "../math.ts";
import type { Placement } from "./placement.ts";

export type MirrorAxis = "x" | "y" | "z";

export class MirrorError extends Error {}

const CONNECTOR_MATCH = 0.5; // LDU
const MATCH_REQUIRED = 0.985; // share of surface cells that must land on the image's surface, both ways

export function reflection(axis: MirrorAxis): Mat3 {
  return [axis === "x" ? -1 : 1, 0, 0, 0, axis === "y" ? -1 : 1, 0, 0, 0, axis === "z" ? -1 : 1];
}

export interface PartMirror {
  part: CatalogPart; // the real part that is the image
  local: Mat3; // reflection L such that image point = L * original point + shift
  shift: Vec3;
  connector(name: string): string; // the image connector's name; fails if the image has none
}

// Share of a's surface cells that L maps within one cell of b's surface.
function surfaceMatch(a: VoxelGrid, b: VoxelGrid, local: Mat3, shift: Vec3): number {
  let total = 0;
  let hit = 0;
  const near = (p: Vec3): boolean => {
    for (let dx = -1; dx <= 1; dx += 1) for (let dy = -1; dy <= 1; dy += 1) for (let dz = -1; dz <= 1; dz += 1) {
      if (b.at(p[0] + dx * b.h, p[1] + dy * b.h, p[2] + dz * b.h) === 1) return true;
    }
    return false;
  };
  a.forEachSurface((p) => {
    total += 1;
    if (near(addVec(mulVec(local, p), shift))) hit += 1;
  });
  return hit / Math.max(total, 1);
}

function connectorImage(from: CatalogPart, to: CatalogPart, local: Mat3, shift: Vec3, name: string): string {
  const c = from.connectors.find((x) => x.name === name);
  if (!c) throw new MirrorError(`${from.id} has no connector ${name}`);
  const mid = addVec(mulVec(local, c.mid), shift);
  const axis = mulVec(local, c.axis);
  const image = to.connectors.find((o: CatalogConnector) => {
    if (o.type !== c.type || Math.abs(o.length - c.length) > CONNECTOR_MATCH || length(subVec(o.mid, mid)) > CONNECTOR_MATCH) return false;
    const d = dot(o.axis, axis);
    return c.through ? Math.abs(d) > 0.999 : d > 0.999;
  });
  if (!image) throw new MirrorError(`mirror of ${from.id} has no connector matching ${name}; use a connector whose image exists on ${to.id}`);
  return image.name;
}

// Local mirror planes to try: the three axis planes, then the two vertical diagonals of corner parts.
const PLANES: Mat3[] = [reflection("x"), reflection("y"), reflection("z"), [0, 0, 1, 0, 1, 0, 1, 0, 0], [0, 0, -1, 0, 1, 0, -1, 0, 0]];

const cache = new Map<string, PartMirror>();

// The image of a part as the catalog has it, neither extended nor bent.
export function mirrorPart({ id }: Pick<CatalogPart, "id">): PartMirror {
  const hit = cache.get(id);
  if (hit) return hit;
  const part = getPart(id);
  const target = part.mirrorOf ? getPart(part.mirrorOf) : part;
  const a = voxelsOf(part);
  const b = voxelsOf(target);
  let found: PartMirror | null = null;
  let best = 0;
  for (const local of PLANES) {
    const shift = subVec(b.centre, mulVec(local, a.centre));
    const back = subVec(a.centre, mulVec(local, b.centre));
    const score = Math.min(surfaceMatch(a, b, local, shift), surfaceMatch(b, a, local, back));
    if (score > best) {
      best = score;
      if (score >= MATCH_REQUIRED) found = { part: target, local, shift, connector: (name) => connectorImage(part, target, local, shift, name) };
    }
    if (found) break;
  }
  if (!found) {
    const missing = part.mirrorOf ? `its opposite ${target.id} does not match` : "it has no mirror plane and no catalogued opposite";
    throw new MirrorError(`part ${part.id} (${part.name}) cannot be mirrored: ${missing} (best surface match ${best.toFixed(3)}); replace it in the mirrored sequence or build that side separately`);
  }
  cache.set(id, found);
  return found;
}

// The part that is the image of a placed part in the plane through the origin normal to the axis, where it lies.
export function placedImage(part: CatalogPart, at: Placement, axis: MirrorAxis): Placement & { part: CatalogPart } {
  const [m, s] = [mirrorPart(part), reflection(axis)];
  const rotation = mulMat(mulMat(s, at.rotation), m.local);
  return { part: m.part, rotation, position: subVec(mulVec(s, at.position), mulVec(rotation, m.shift)) };
}
