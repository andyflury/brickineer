// The built model that the checks, the viewer and the .mpd read: parts and submodels at their placements, step by step, and the connections found between them.
import { getPart } from "../catalog/load.ts";
import { partAt, partBent, tyreColour } from "../catalog/pieces.ts";
import type { CatalogConnector, CatalogPart } from "../catalog/types.ts";
import { kit, roles } from "../kit.ts";
import { det, mulMat, mulVec, scaleVec } from "../math.ts";
import type { Vec3 } from "../math.ts";
import type { Scheme } from "../sketch/colour.ts";
import { bentOf } from "./bent.ts";
import type { Bent } from "./bent.ts";
import type { StepRecord } from "./export.ts";
import { findConnections } from "./found.ts";
import { mirrorPart, placedImage, reflection } from "./mirror.ts";
import type { MirrorAxis } from "./mirror.ts";
import { compose, worldPoint } from "./placement.ts";
import type { Placement } from "./placement.ts";

// The author's name for a part or a submodel and its line in model.ts, for reports. A key identifies it, never a label.
export interface Named {
  label?: string;
  line?: number;
  cover?: true; // part of the model's body and of none of its mechanisms; never written to LDraw
}

// What a model states of a part beside its place and its colour; never written to LDraw.
export interface Stated extends Named {
  own?: true; // of a model with a scheme: wanted in this colour
  stop?: true; // an end stop a slip-clutch-limited joint turns against
  function?: string; // on a motor, or on a part a hand turns or pushes: what it drives, in the model's language
  works?: Works;
  chosen?: Chosen;
}

export interface Placed extends Placement, Stated {
  key: string; // unique within the model that returned it
  part: CatalogPart;
  color: number;
}

// What a part does in the model that no geometry shows, in a role that a kind of motion of the kit has.
export interface Works {
  as: string; // the role
  on: string; // the key of the part it does it to
  free: Vec3; // by the role, the axis about which that part goes on turning right-handed past it, or the way in which this one is pressed on it; in the own coordinates of the part that does it, unit
}

// Of a model with a scheme, a part whose number the sketch chose: a piece of a layer, or a strut by the connectors at its two ends.
export type Chosen = "layer" | [from: string, to: string];

// How a part stands in itself: a sliding part needs its extension, but for a shock absorber, which is at rest without one; a universal joint is straight without a bend.
export interface PartOptions {
  extension?: number; // LDU, 0 retracted to the part's slide travel extended
  bend?: [number, number]; // degrees about the part's x axis, then its y axis, turning its far half about its origin; [0, degrees] turns a turntable's toothed half
}

export interface ModelOptions {
  stepLimit?: number; // parts above which a step is split; none by default
  title?: string; // the submodel's name a child reads, in its model's language
  buy?: boolean; // parts beyond the stock may be bought; read of the model that is checked, not of its submodels
  scheme?: Scheme; // the colours of a model with a body, read likewise
}

export const STEP_LIMIT = 10; // parts per step a child follows comfortably

export interface End {
  part: string; // Placed.key
  connector: string;
}

export interface Connection {
  a: End;
  b: End;
  relation: "mate" | "hung" | "guide"; // hung: a carries on a strand from b, holding it without touching; guide: a slides between smooth faces of b and of what is fixed to it, and the two connectors only name the parts
  grams?: number; // hung only: a load the builders add at a's connector, beyond the parts
  slide?: Vec3; // guide only: the direction a slides along, in a's own coordinates, unit
}

// A string: a polyline in this model's coordinates. One the builders supply is drawn but never a part, so the BOM and the checks never count it; one of a part (`Bent`) is counted like any part.
export interface Strand extends Partial<Bent> {
  points: Vec3[];
  color: number;
  start: End | null; // the part connector at its first point; null for one of a part
  to: string | null; // the part its far end is tied to, or, of a string that carries a part, the last one it runs over; null for one of a part
  cover?: true;
  label?: string;
}

export interface Step {
  text: string;
  items: (Placed | Instance)[]; // in placement order
  parts: Placed[]; // of `items`
  instances: Instance[]; // of `items`
  strands: Strand[];
}

export class ConnectionError extends Error {}

export function connectorOf(part: CatalogPart, name: string): CatalogConnector {
  const c = part.connectors.find((x) => x.name === name);
  if (!c) throw new ConnectionError(`${part.id} has no connector ${name}; it has ${part.connectors.map((x) => x.name).join(" ")}`);
  return c;
}

// The catalog part at its extension and bend, refusing a part that needs an extension without one and an extension or a bend the part does not take.
export function partFor(id: string, options: PartOptions): CatalogPart {
  const part = getPart(id);
  if (part.slide && part.joint?.kind !== "spring" && options.extension === undefined) throw new ConnectionError(`${id} slides: give its extension, 0 to ${part.slide.travel} LDU`);
  const slid = options.extension === undefined ? part : partAt(part, options.extension);
  return options.bend === undefined ? slid : partBent(slid, options.bend);
}

export class Instance {
  readonly name: string;
  readonly model: Model;
  readonly placement: Placement;
  readonly label?: string;
  readonly line?: number;
  readonly cover?: true; // and with it all it holds

  constructor(name: string, model: Model, placement: Placement, named: Named = {}) {
    this.name = name;
    this.model = model;
    this.placement = placement;
    this.label = named.label;
    this.line = named.line;
    this.cover = named.cover;
  }

  // A part of the submodel as placed in the parent, under its key there.
  of(p: Placed): Placed {
    return { ...p, ...compose(this.placement, p), key: `${this.name}/${p.key}`, ...(p.works ? { works: { ...p.works, on: `${this.name}/${p.works.on}` } } : {}), ...(this.cover ? { cover: true } : {}) };
  }
}

const prefix = (name: string, e: End): End => ({ part: `${name}/${e.part}`, connector: e.connector });

// The key, in a mirrored model, of the image of the part at `key`: every submodel on the path is its own mirror.
const imageKey = (key: string): string => key.replace(/@(\d+)\//g, "-mirror@$1/");

// What is stated of a part where a mark may also be false, which says nothing.
type Said = Omit<Stated, "own" | "stop"> & { own?: boolean; stop?: boolean };

// The statements about a part, those alone that say something.
export const statedOf = (p: Said): Stated => ({
  ...(p.own ? { own: true } : {}),
  ...(p.stop ? { stop: true } : {}),
  ...(p.function !== undefined ? { function: p.function } : {}),
  ...(p.works ? { works: p.works } : {}),
  ...(p.chosen ? { chosen: p.chosen } : {}),
  ...(p.label !== undefined ? { label: p.label } : {}),
  ...(p.line !== undefined ? { line: p.line } : {}),
  ...(p.cover ? { cover: true } : {}),
});

// A part at a given placement, with everything a model states about it.
export interface PartAt extends Placement, Said {
  part: CatalogPart; // at its extension and bend
  color: number;
  hung?: { connector: string; from: End; grams?: number }; // carried on a string that starts at `from`; grams: a load beyond the parts
  guide?: { by: string; slide: Vec3 }; // slides between smooth faces of the part `by` and of what is fixed to it, along a unit direction in its own coordinates
}

export interface SubmodelAt extends Named {
  model: Model;
  placement: Placement;
}

export interface PlacedStep {
  text: string;
  items: (PartAt | SubmodelAt)[]; // in placement order
  strands?: Strand[];
}

// What went wrong at a part or a submodel while a model was built.
export interface Fault extends Named {
  message: string;
  fix: string;
  note?: true; // worth knowing, no fault
}

export class Model {
  readonly name: string;
  readonly parts: Placed[] = [];
  readonly steps: Step[] = [];
  readonly connections: Connection[] = [];
  readonly instances: Instance[] = [];
  readonly strands: Strand[] = [];
  readonly faults: Fault[] = [];
  private readonly stepLimit: number | null;
  readonly title: string | null;
  readonly buy: boolean;
  readonly scheme: Scheme | null; // null for a model without a body
  keeps: string | null = null; // the path of the .mpd whose pieces a model that may buy keeps, there or not yet; null where no model.ts was seen to build it
  bare: Model | null = null; // the build without covers; null for a model without any
  private readonly mirrors = new Map<MirrorAxis, Model>();

  private constructor(name: string, options: ModelOptions) {
    this.name = name;
    this.stepLimit = options.stepLimit ?? null;
    this.title = options.title ?? null;
    this.buy = options.buy ?? false;
    this.scheme = options.scheme ?? null;
  }

  // A model of parts and submodels at given placements, step by step. Its connections are those found between its parts and one per hung and per guided part; a string, a hung or a guided part and one that works on another that name a part or a connector the model lacks are refused.
  static fromPlacements(name: string, steps: PlacedStep[], options: ModelOptions = {}): Model {
    const m = new Model(name, options);
    const hung: Connection[] = [];
    const guided: { placed: Placed; by: string; slide: Vec3 }[] = [];
    for (const { text, items, strands = [] } of steps) {
      m.strands.push(...strands);
      m.step(text, items.map((item) => {
        if ("model" in item) return m.putSubmodel(item);
        const placed = m.putPart(item);
        if (item.hung) hung.push({ a: { part: placed.key, connector: item.hung.connector }, b: item.hung.from, relation: "hung", ...(item.hung.grams !== undefined ? { grams: item.hung.grams } : {}) });
        if (item.guide) guided.push({ placed, ...item.guide });
        return placed;
      }), strands);
    }
    const byKey = new Map(m.flat().map((p) => [p.key, p]));
    const partAtKey = (key: string): Placed => {
      const p = byKey.get(key);
      if (!p) throw new ConnectionError(`${name} has no part ${key}`);
      return p;
    };
    for (const e of [...m.strands.flatMap((t) => [...(t.start ? [t.start] : []), ...(t.ends ?? [])]), ...hung.flatMap((c) => [c.a, c.b])]) connectorOf(partAtKey(e.part).part, e.connector);
    for (const t of m.strands) if (t.to !== null) partAtKey(t.to);
    for (const p of m.parts) if (p.works) partAtKey(p.works.on);
    const first = (p: Placed): End => ({ part: p.key, connector: p.part.connectors[0].name });
    const guides = guided.map(({ placed, by, slide }): Connection => ({ a: first(placed), b: first(partAtKey(by)), relation: "guide", slide }));
    for (const c of [...findConnections(m), ...hung, ...guides]) m.connections.push(c);
    return m;
  }

  // A tyre by itself is placed in the colour of tyres, whichever is asked for.
  private putPart(item: PartAt): Placed {
    const { part, rotation, position } = item;
    const color = kit().parts.tyre.alone(part.ldrawTitle) ? tyreColour() : item.color;
    const placed: Placed = { rotation, position, key: `p${this.parts.length}`, part, color, ...statedOf(item) };
    this.parts.push(placed);
    return placed;
  }

  private putSubmodel(item: SubmodelAt): Instance {
    const instance = new Instance(`${item.model.name}@${this.instances.length}`, item.model, item.placement, item);
    this.instances.push(instance);
    return instance;
  }

  // Adds a step. Over the model's step limit it becomes consecutive steps of near equal size in placement order, texts numbered "(1/n)"; a submodel counts as one part. Strands go to the last of them.
  private step(text: string, items: (Placed | Instance)[], strands: Strand[]): void {
    const n = this.stepLimit ? Math.max(1, Math.ceil(items.length / this.stepLimit)) : 1;
    for (let i = 0; i < n; i += 1) {
      const chunk = items.slice(Math.floor((i * items.length) / n), Math.floor(((i + 1) * items.length) / n));
      this.steps.push({
        text: n > 1 ? `${text} (${i + 1}/${n})` : text,
        items: chunk,
        parts: chunk.filter((x): x is Placed => !(x instanceof Instance)),
        instances: chunk.filter((x): x is Instance => x instanceof Instance),
        strands: i === n - 1 ? strands : [],
      });
    }
  }

  // Every part of this model and its submodels, in this model's coordinates.
  flat(): Placed[] {
    return [...this.parts, ...this.instances.flatMap((i) => i.model.flat().map((p) => i.of(p)))];
  }

  // Its steps in build order, each step's submodels before its own parts.
  flatSteps(): StepRecord[] {
    return this.steps.flatMap((s) => [
      ...s.instances.flatMap((i) => i.model.flatSteps().map((t) => ({ text: t.text, submodel: t.submodel === null ? i.name : `${i.name}/${t.submodel}`, parts: t.parts.map((key) => `${i.name}/${key}`) }))),
      { text: s.text, submodel: null, parts: s.parts.map((p) => p.key) },
    ]);
  }

  flatConnections(): Connection[] {
    return [
      ...this.connections,
      ...this.instances.flatMap((i) => i.model.flatConnections().map((c) => ({ ...c, a: prefix(i.name, c.a), b: prefix(i.name, c.b) }))),
    ];
  }

  // The strings of this model and its submodels, in this model's coordinates.
  flatStrands(): Strand[] {
    return [
      ...this.strands,
      ...this.instances.flatMap((i) => i.model.flatStrands().map((t) => ({
        ...t, points: t.points.map((q) => worldPoint(i.placement, q)), start: t.start && prefix(i.name, t.start), to: t.to === null ? null : `${i.name}/${t.to}`,
        ...(t.ends ? { ends: [prefix(i.name, t.ends[0]), prefix(i.name, t.ends[1])] as [End, End] } : {}), ...(i.cover ? { cover: true as const } : {}),
      }))),
    ];
  }

  // The same build sequence reflected in a plane normal to the axis, its connections found on the image. Each part resolves to a real part in a proper orientation and the image has every connection, or this fails.
  mirrored(axis: MirrorAxis = "z"): Model {
    const hit = this.mirrors.get(axis);
    if (hit) return hit;
    const s = reflection(axis);
    const parts = new Map(this.flat().map((p) => [p.key, p]));
    const endImage = (e: End): End => ({ part: imageKey(e.part), connector: mirrorPart(parts.get(e.part)!.part).connector(e.connector) });
    const stated = (relation: Connection["relation"]): Map<string, Connection> => new Map(this.connections.filter((c) => c.relation === relation).map((c) => [c.a.part, c]));
    const [hung, guided] = [stated("hung"), stated("guide")];
    const partImage = (p: Placed): PartAt => {
      if (p.part.bend?.some((degrees) => degrees !== 0)) throw new ConnectionError(`mirror of ${p.part.id} ${p.key} is bent; place the mirrored half's own joint with its bend`);
      const m = mirrorPart(p.part);
      const { part, rotation, position } = placedImage(p.part, p, axis);
      if (det(rotation) < 0) throw new ConnectionError(`mirror of ${p.part.id} is not a proper rotation`);
      const [c, g] = [hung.get(p.key), guided.get(p.key)];
      return {
        part: p.part.slide ? partAt(part, p.part.slide.at) : part, rotation, position,
        color: p.color, ...statedOf(p),
        ...(p.works ? { works: { as: p.works.as, on: imageKey(p.works.on), free: scaleVec(mulVec(m.local, p.works.free), roles()[p.works.as].free === "turn" ? -1 : 1) } } : {}), // a turn's axis is mirrored the other way
        ...(p.chosen ? { chosen: p.chosen === "layer" ? p.chosen : [m.connector(p.chosen[0]), m.connector(p.chosen[1])] } : {}),
        ...(c ? { hung: { connector: m.connector(c.a.connector), from: endImage(c.b), grams: c.grams } } : {}),
        ...(g ? { guide: { by: imageKey(g.b.part), slide: mulVec(m.local, g.slide!) } } : {}),
      };
    };
    const instanceImage = (i: Instance): SubmodelAt => ({
      model: i.model.mirrored(axis), placement: { rotation: mulMat(mulMat(s, i.placement.rotation), s), position: mulVec(s, i.placement.position) },
      label: i.label, line: i.line, cover: i.cover,
    });
    const steps = this.steps.map((step): PlacedStep => ({
      text: step.text,
      items: step.items.map((x) => (x instanceof Instance ? instanceImage(x) : partImage(x))),
      strands: step.strands.map((t) => ({ points: t.points.map((q) => mulVec(s, q)), color: t.color, start: t.start && endImage(t.start), to: t.to && imageKey(t.to), ...bentOf(t), ...(t.ends ? { ends: [endImage(t.ends[0]), endImage(t.ends[1])] as [End, End] } : {}), ...(t.cover ? { cover: true as const } : {}), label: t.label })),
    }));
    const out = Model.fromPlacements(`${this.name}-mirror`, steps, { title: this.title ?? undefined, buy: this.buy });
    if (out.connections.length < this.connections.length) {
      const pairOf = (image: (key: string) => string) => ({ a, b }: Connection): string => [image(a.part), image(b.part)].sort().join(" ");
      const left = Map.groupBy(out.connections, pairOf((key) => key));
      const lost = [...Map.groupBy(this.connections, pairOf(imageKey))].find(([pair, list]) => list.length > (left.get(pair)?.length ?? 0))![1][0];
      const [a, b] = [lost.a, lost.b].map(({ part }) => `${parts.get(part)!.label ?? part} (${parts.get(part)!.part.id})`);
      throw new ConnectionError(`the mirror images of ${a} and ${b} do not join as the two do`);
    }
    this.mirrors.set(axis, out);
    return out;
  }
}
