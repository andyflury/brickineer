// World-space view of a model.json for the checks.
import { getPart } from "../catalog/load.ts";
import { partAt, partBent } from "../catalog/pieces.ts";
import type { CatalogConnector, CatalogPart, Joint } from "../catalog/types.ts";
import { isBent } from "../dsl/bent.ts";
import type { Bent } from "../dsl/bent.ts";
import type { JointKind } from "../dsl/compat.ts";
import { jointOf, turnsWithRod } from "../dsl/compat.ts";
import type { ModelJson, PartRecord, StrandRecord } from "../dsl/export.ts";
import { connectorOf } from "../dsl/model.ts";
import type { Connection, End } from "../dsl/model.ts";
import { LINE_TOLERANCE, worldConnector } from "../dsl/seat.ts";
import { subVec, dot, length, scaleVec, cross } from "../math.ts";
import type { Vec3 } from "../math.ts";
import type { PartRef } from "./report.ts";

export interface PartView extends PartRecord {
  catalog: CatalogPart;
  record: string; // id of the model.json part this is, or is a body of
}

// A part as the text of a finding names it, which the short report reads back.
export const nameOf = ({ id, part }: Pick<PartView, "id" | "part">): string => `${id} (${part})`;

// A part as a finding lists it.
export const refOf = ({ id, part }: Pick<PartView, "id" | "part">): PartRef => ({ id, part });

export interface Line {
  point: Vec3;
  axis: Vec3;
}

// A part bent between two others, which has no body.
export type BentView = StrandRecord & Bent & { id: string }; // id: its number and the parts it runs between, as a finding names it

// The record's catalog part at its extension and bend.
function catalogOf(p: PartRecord): CatalogPart {
  const part = getPart(p.part);
  if (p.extension !== undefined) return partAt(part, p.extension);
  return p.bend ? partBent(part, p.bend) : part;
}

// The joint between two bodies of one part: a turntable's rotary joint, an actuator's or a shock absorber's slide, a universal joint's coupling of its yokes.
export type JoinKind = "rotary" | "slide" | "universal";

// The join each kind of joint between bodies forms.
const JOINS: Partial<Record<Joint["kind"], JoinKind>> = { turntable: "rotary", slide: "slide", spring: "slide", universal: "universal" };

// Body 0 of a split part keeps the record's id, body k is `<record>#<first piece file of body k>`.
export const bodyId = (record: string, part: CatalogPart, k: number): string => (k === 0 ? record : `${record}#${part.bodies![k].pieces[0].file}`);

// A part with bodies is one part in the model and one view per body in the checks, each with its own connectors and pieces, without the joint; the gear goes to the body holding the connector it turns on, the actuator to the body holding its input.
export function bodiesOf(p: PartRecord, catalog: CatalogPart): PartView[] {
  if (!catalog.bodies) return [{ ...p, catalog, record: p.id }];
  const { joint: _, gear, actuator, ...rest } = catalog;
  return catalog.bodies.map((body, k) => {
    const connectors = catalog.connectors.filter((c) => c.body === k);
    const holds = (name: string | undefined): boolean => connectors.some((c) => c.name === name);
    const own = { ...(gear && holds(gear.turnsOn) ? { gear } : {}), ...(actuator && holds(actuator.input) ? { actuator } : {}) };
    return { ...p, id: bodyId(p.id, catalog, k), record: p.id, catalog: { ...rest, ...own, bodies: [body], connectors } };
  });
}

// The joins of body 0 to each further body of a split part, on the connectors its joint names for them.
function joinsOf(catalog: CatalogPart, bodies: PartView[]): [Connection, JoinKind][] {
  if (bodies.length < 2) return [];
  const names = catalog.joint?.bodies;
  const kind = catalog.joint && JOINS[catalog.joint.kind];
  if (!names || !kind) throw new Error(`part ${catalog.id} has bodies but no joint between them`);
  return bodies.slice(1).map((b, i): [Connection, JoinKind] => [{ a: { part: bodies[0].id, connector: names[0] }, b: { part: b.id, connector: names[i + 1] }, relation: "mate" }, kind]);
}

export class ModelView {
  readonly json: ModelJson;
  readonly parts: PartView[];
  readonly byId: Map<string, PartView>;
  readonly connections: Connection[]; // the model's, each end on the body that holds its connector
  readonly joins: Connection[]; // between the bodies of one part
  readonly strands: StrandRecord[]; // the strings the builders supply, each start on the body that holds its connector
  readonly bent: BentView[]; // the parts bent between others, no strings that hold or wind; each end on the body that holds its connector
  private readonly kinds: Map<Connection, JoinKind>;

  constructor(json: ModelJson) {
    this.json = json;
    const catalogs = json.parts.map(catalogOf);
    const bodies = json.parts.map((p, i) => bodiesOf(p, catalogs[i]));
    this.parts = bodies.flat();
    this.byId = new Map(this.parts.map((p) => [p.id, p]));
    const split = new Map(bodies.filter((b) => b.length > 1).map((b) => [b[0].record, b]));
    const onBody = (e: End): End => {
      const list = split.get(e.part);
      const body = list?.find((b) => b.catalog.connectors.some((c) => c.name === e.connector));
      return body ? { ...e, part: body.id } : e;
    };
    this.connections = json.connections.map((c) => ({ ...c, a: onBody(c.a), b: onBody(c.b) }));
    this.strands = json.strands.filter((s) => !isBent(s)).map((s) => ({ ...s, start: s.start && onBody(s.start) }));
    this.bent = json.strands.filter(isBent).map((s) => {
      const ends: Bent["ends"] = [onBody(s.ends[0]), onBody(s.ends[1])];
      return { ...s, ends, id: `${s.part} from ${ends[0].part} to ${ends[1].part}` };
    }).map((s, i, all) => {
      const n = all.slice(0, i).filter((o) => o.id === s.id).length;
      return n === 0 ? s : { ...s, id: `${s.id}, ${n + 1}` };
    });
    this.kinds = new Map(bodies.flatMap((b, i) => joinsOf(catalogs[i], b)));
    this.joins = [...this.kinds.keys()];
  }

  part(id: string): PartView {
    const p = this.byId.get(id);
    if (!p) throw new Error(`model.json connection names unknown part ${id}`);
    return p;
  }

  // The BrickLink number of a part or of one bent between others, by its id.
  numberOf(id: string): string {
    return this.bent.find((b) => b.id === id)?.part ?? this.part(id).part;
  }

  connector(e: End): CatalogConnector | null {
    return this.part(e.part).catalog.connectors.find((c) => c.name === e.connector) ?? null;
  }

  ref(e: End): PartRef {
    return { id: e.part, part: this.part(e.part).part, connector: e.connector };
  }

  // The joint a mated connection forms: a join's kind, else the compatibility table's, or null if the pair is not in it.
  jointOf(c: Connection): JointKind | JoinKind | null {
    const join = this.kinds.get(c);
    if (join) return join;
    const [a, b] = [this.connector(c.a), this.connector(c.b)];
    return a && b ? jointOf(a, b) : null;
  }

  // The mates, then the joins.
  mated(): Connection[] {
    return [...this.connections.filter((c) => c.relation === "mate"), ...this.joins];
  }
}

export function lineOf(view: ModelView, c: Connection): Line {
  const p = view.part(c.a.part);
  const w = worldConnector(p, view.connector(c.a)!);
  return { point: w.mid, axis: w.axis };
}

export function sameLine(a: Line, b: Line, tolerance: number): boolean {
  if (length(cross(a.axis, b.axis)) > 0.01) return false;
  const d = subVec(b.point, a.point);
  return length(subVec(d, scaleVec(a.axis, dot(d, a.axis)))) <= tolerance;
}

// The faces of a connector: it and every hole on its line that holds a rod rigidly, which turn as one.
export function facesOn(part: CatalogPart, connector: string): string[] {
  const out = connectorOf(part, connector);
  const line: Line = { point: out.mid, axis: out.axis };
  return part.connectors.filter((c) => c === out || (c.gender === "F" && turnsWithRod(c.type) && sameLine(line, { point: c.mid, axis: c.axis }, LINE_TOLERANCE))).map((c) => c.name);
}

// What `read` finds in a view, read once.
export function oncePerView<T>(read: (view: ModelView) => T): (view: ModelView) => T {
  const known = new WeakMap<ModelView, T>();
  return (view) => {
    if (!known.has(view)) known.set(view, read(view));
    return known.get(view)!;
  };
}
