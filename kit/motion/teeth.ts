// What a toothed part is: its gears where it stands in a model, with the measures all kinds of teeth share, and what a mesh of two is told by.
import { boreOf, requireMeasured } from "@brickineer/engine/catalog/gears.ts";
import type { GearInfo, ToothMeasures } from "@brickineer/engine/catalog/gears.ts";
import type { CatalogConnector, CatalogPart } from "@brickineer/engine/catalog/types.ts";
import type { Coupling, Test, ToothRing, Zone } from "@brickineer/engine/checks/mechanism/kind.ts";
import type { PartRef } from "@brickineer/engine/checks/report.ts";
import { nameOf, refOf } from "@brickineer/engine/checks/view.ts";
import type { ModelView, PartView } from "@brickineer/engine/checks/view.ts";
import { worldPoint } from "@brickineer/engine/dsl/placement.ts";
import { worldConnector } from "@brickineer/engine/dsl/seat.ts";
import { dot, mulVec, polar, scaleVec } from "@brickineer/engine/math.ts";
import type { Vec3 } from "@brickineer/engine/math.ts";

export const ROUNDING = 1e-6; // LDU by which a distance may miss a limit it stands exactly at, once its parts are turned
export const NEAR_MISS = 6; // LDU beyond the rule that still reads as an intended mesh
export const FACE_OVERLAP = 6; // LDU of axial offset beyond which two parallel gears do not share teeth
export const AXIS_TOLERANCE = 1; // LDU between axes that must intersect
const BEVEL_TOE = 5; // LDU from a bevel gear's toothed face back to its heel pitch circle; measured on the LDraw meshes
const TEETH_IN = 0.75; // LDU from which the ring that a gear's teeth sweep cuts into the solid of a part without teeth
const TEETH_WIDE = 4; // slices one cell thick, 2 LDU, in which it does
const TEETH_HALF = 12; // LDU either side of a gear's centre plane in which its teeth stand, at least; a worm's run as far as its bore
const TEETH_DEEP = 4; // LDU below its pitch radius from which they do
export const TOOTH_BAND = 4; // LDU either side of the pitch radius in which two that mesh share room; the teeth of turntable 48452cx1 stand 4 LDU above theirs
const TOOTH_WIDTH = 7; // LDU either side of a gear's centre plane in which they do

export const TEETH: ToothMeasures = { pitch: 1.25, high: 2.5, faced: new Set(["bevel", "double-bevel"]) };
export const SPUR_LIKE: ReadonlySet<string> = new Set(["spur", "double-bevel", "clutch"]);

export const pitchRadius = (teeth: number): number => teeth * TEETH.pitch;

// Where a gear can meet a partner on a crossing axis: `depth` LDU from its centre in the direction `towards`.
export interface Face {
  towards: Vec3; // world, unit
  depth: number;
}

export interface Gear extends ToothRing { // its radius is the pitch radius
  teeth: number;
  type: GearInfo["type"];
  faces: Face[]; // of a bevel gear, one per toothed face, at its heel pitch circle
  spacedAs?: number; // of a worm: the tooth count of the spur gear it stands from its wheel like
}

export type MeshKind = "spur" | "bevel" | "crown" | "worm";

export interface Mesh {
  a: Gear;
  b: Gear;
  kind: MeshKind;
  contact: Vec3;
  apex?: Vec3; // axis crossing of a bevel or crown mesh
  distance: number;
  signKnown: boolean; // worm hand is not in the catalog
  wide?: number; // LDU beyond the rule, of a parallel pair that stands more than SPUR_TOLERANCE wide
}

export interface NearMiss {
  a: Gear;
  b: Gear;
  distance: number;
  expected: number;
  rule: string;
  crossing?: Gear | null; // of a pair whose shafts are to cross: the gear further off its seat, or null where the shafts pass each other further than that
  away: Gear[]; // bevel gears whose teeth look away from the axis crossing
}

// The meshes and near misses among some gears, in the order of their pairs.
export interface Meshed {
  meshes: Mesh[];
  nearMisses: NearMiss[];
}

// One way in which two gears mesh.
export interface MeshRule {
  stand(a: Gear, b: Gear, out: Meshed): void; // notes how the two stand to each other, where they are near enough to be meant
  traits?(m: Mesh): Partial<Coupling>; // what sets its coupling apart from that of two that roll on each other
  zones(m: Mesh): Zone[]; // where their teeth meet
}

// A gear with a clutch inside that slips when what it turns is held fast.
export const isSlipGear = (part: CatalogPart): boolean => part.gear?.type === "clutch" && !part.clutch?.freeSpin;

// The toothed rings of a part: a differential's that say where they turn, with the part's measured faces, else the part's one gear.
const ringsOf = ({ gear, differential }: CatalogPart): GearInfo[] =>
  differential ? differential.ringGears.filter((r) => r.turnsOn && r.centre).map((r) => ({ ...r, faces: gear?.faces })) : gear ? [gear] : [];

// Placed gears with a usable axis: the central bore, or the connector a ring of teeth turns about. Racks, gears without either, bevel gears without a toothed face, differentials whose rings do not say where they turn and gears inside joint parts are returned as `unmodelled`. A worm or bevel gear without its measured teeth is refused.
export function gearsOf(view: Pick<ModelView, "parts">): { gears: Gear[]; unmodelled: PartView[] } {
  const gears: Gear[] = [];
  const unmodelled: PartView[] = [];
  for (const p of view.parts) {
    if (!p.catalog.gear) continue;
    const before = gears.length;
    for (const g of ringsOf(p.catalog)) {
      const central = boreOf(p.catalog.connectors);
      const bore = g.turnsOn ? p.catalog.connectors.find((c) => c.name === g.turnsOn) : central;
      if (!bore || !g.teeth || g.type === "rack" || p.catalog.joint) continue;
      requireMeasured(g, nameOf(p), TEETH.faced);
      if (g.faces?.length === 0) continue;
      const w = worldConnector(p, bore);
      const centre = g.centre ? worldPoint(p, g.centre) : w.mid;
      gears.push({ part: p, teeth: g.teeth, type: g.type, bore, line: { point: centre, axis: w.axis }, centre, radius: pitchRadius(g.teeth), faces: central ? facesAlong(p, g, central) : [], spacedAs: g.spacedAs, half: Math.max(TEETH_HALF, bore.length / 2), deep: TEETH_DEEP, bites: TEETH_IN, over: TEETH_WIDE });
    }
    if (gears.length === before) unmodelled.push(p);
  }
  return { gears, unmodelled };
}

// A gear's toothed faces, which the catalog measures along the part's central bore whatever connector the gear turns on.
function facesAlong(p: PartView, g: GearInfo, central: CatalogConnector): Face[] {
  const middle = dot(g.centre ?? central.mid, central.axis);
  const axis = mulVec(p.rotation, central.axis);
  return (g.faces ?? []).map((f) => ({ towards: scaleVec(axis, f.towards), depth: (f.at - middle) * f.towards - BEVEL_TOE }));
}

// The points in the band of a gear's teeth.
export const band = (g: Gear, width = TOOTH_WIDTH, depth = TOOTH_BAND): Test => (p) => {
  const [along, off] = polar(p, g.centre, g.line.axis);
  return Math.abs(along) <= width && Math.abs(off - g.radius) <= depth;
};

export const gearRef = (r: ToothRing): PartRef => ({ ...refOf(r.part), connector: r.bore.name });
