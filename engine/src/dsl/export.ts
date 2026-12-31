// model.json: the explicit record of a model that the checks consume.
import type { CatalogConnector, CatalogPart } from "../catalog/types.ts";
import type { Mat3, Vec3 } from "../math.ts";
import { addVec, mulVec } from "../math.ts";
import type { Scheme } from "../sketch/colour.ts";
import { bentOf, isBent } from "./bent.ts";
import { jointOf, ruleOf } from "./compat.ts";
import type { Hold, JointKind } from "./compat.ts";
import { connectorOf, statedOf } from "./model.ts";
import type { Connection, Model, Stated, Strand } from "./model.ts";

export interface PartRecord extends Stated {
  id: string; // unique part key, with submodel instances as path segments
  part: string; // BrickLink ID
  color: number;
  rotation: Mat3;
  position: Vec3;
  extension?: number; // a sliding part's extension, LDU
  bend?: [number, number]; // a universal joint placed bent, degrees about its x axis, then its y axis; a turntable's toothed half turned, [0, degrees]
}

export interface JointRecord {
  connection: number; // index into connections
  kind: JointKind;
  friction: boolean;
  point: Vec3; // world point on the axis
  axis: Vec3; // world unit axis
}

export interface StepRecord {
  text: string;
  submodel: string | null; // instance path
  parts: string[];
}

export type StrandRecord = Strand; // in world coordinates

export interface ModelJson {
  name: string;
  parts: PartRecord[];
  connections: Connection[];
  strands: StrandRecord[];
  joints: JointRecord[];
  steps: StepRecord[];
  buy?: true; // parts beyond the stock may be bought
  scheme?: Scheme; // the colours of a model with a body; a model without one has none
  catalogSnapshot?: number | null; // the library's catalog snapshot of the catalog the model was built with
}

export function toModelJson(model: Model): ModelJson {
  const flat = model.flat();
  const byKey = new Map(flat.map((p) => [p.key, p]));
  const connections = model.flatConnections();
  const joints: JointRecord[] = [];
  connections.forEach((c, connection) => {
    if (c.relation !== "mate") return;
    const [pa, pb] = [byKey.get(c.a.part)!, byKey.get(c.b.part)!];
    const [ca, cb] = [connectorOf(pa.part, c.a.connector), connectorOf(pb.part, c.b.connector)];
    const kind = jointOf(ca, cb);
    if (!kind) return;
    const axis = mulVec(pa.rotation, ca.axis);
    joints.push({ connection, kind, friction: holdOf([pa.part, ca], [pb.part, cb]) === "friction", point: addVec(mulVec(pa.rotation, ca.mid), pa.position), axis });
  });
  return {
    name: model.name,
    parts: flat.map((p) => ({
      id: p.key,
      part: p.part.id,
      color: p.color,
      rotation: p.rotation,
      position: p.position,
      ...(p.part.slide ? { extension: p.part.slide.at } : {}),
      ...(p.part.bend ? { bend: p.part.bend } : {}),
      ...statedOf(p),
    })),
    connections,
    strands: model.flatStrands().map(({ points, color, start, to, cover, ...rest }) => ({ points, color, start, to, ...bentOf(rest), ...(cover ? { cover } : {}) })),
    joints,
    steps: model.flatSteps(),
    ...(model.buy ? { buy: true as const } : {}),
    ...(model.scheme ? { scheme: model.scheme } : {}),
  };
}

// How many parts a model has, those bent between others among them.
export const partsIn = ({ parts, strands }: Pick<ModelJson, "parts" | "strands">): number => parts.length + strands.filter(isBent).length;

type Mated = readonly [part: CatalogPart, connector: CatalogConnector];

// What holds the movement left between two mated ends, whichever is named first, by the kit's rule, which takes the part of the male end first.
export function holdOf(a: Mated, b: Mated): Hold {
  const [male, hole] = a[1].gender === "M" ? [a, b] : [b, a];
  return ruleOf(male[1], hole[1])?.holds(male[0], hole[0]) ?? "free";
}
