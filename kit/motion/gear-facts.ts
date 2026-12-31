// What the look-up and the parts card tell of a gear: its teeth, where it stands from the crossing with its partner, and what stands in and drives a differential.
import { loadCatalog, usable } from "@brickineer/engine/catalog/load.ts";
import type { CatalogPart } from "@brickineer/engine/catalog/types.ts";
import type { KindFact } from "@brickineer/engine/checks/mechanism/kind.ts";
import { bodiesOf } from "@brickineer/engine/checks/view.ts";
import { addVec, dot, IDENTITY, length, scaleVec, subVec } from "@brickineer/engine/math.ts";
import type { Vec3 } from "@brickineer/engine/math.ts";
import { axisOf, endOf, num, point } from "@brickineer/engine/sketch/facts.ts";
import { toStuds, unitLdu } from "@brickineer/engine/sketch/units.ts";
import type { Point } from "@brickineer/engine/sketch/units.ts";
import { crossingMesh, facesOf, SEAT_TOLERANCE, seatDistance } from "./crossing.ts";
import type { CrossingKind } from "./crossing.ts";
import { gearsOf } from "./teeth.ts";
import type { Gear } from "./teeth.ts";

// The gear as the gear check reads it from the part's catalog entry, also of a part design refuses; null for teeth no check follows.
const gearOf = (p: CatalogPart): Gear | null => gearsOf({ parts: bodiesOf({ id: p.id, part: p.id, color: 0, rotation: IDENTITY, position: [0, 0, 0] }, p) }).gears[0] ?? null;

// The gears among some parts that turn on a shaft of their own; a differential's ring stands on its case.
export const gearsOnShafts = (parts: CatalogPart[]): Gear[] => parts.flatMap((p) => (p.gear && !p.differential ? (gearOf(p) ?? []) : []));

// The gears on shafts among the parts a design may use.
export const catalogGears = (): Gear[] => gearsOnShafts([...loadCatalog().values()].filter(usable));

// Where the middle of a gear stands from the crossing of its shaft with its partner's.
export interface Seat {
  id: string;
  end: "+" | "-" | null; // of the gear that looks towards the crossing; null: either, at the same distance
  from: number; // studs
}

// The seats of a gear on a shaft at a right angle to its partner's: one for each end when the two differ, else one.
export function seatsOf(gear: Gear, partner: Gear, kind: CrossingKind): Seat[] {
  const faces = facesOf(gear, kind);
  const alike = faces.length === 2 && faces[0].depth === faces[1].depth;
  return (alike ? faces.slice(0, 1) : faces).map((face) => ({ id: gear.part.part, end: alike ? null : endOf(gear.part.catalog, face.towards), from: seatDistance(face, partner) / unitLdu() }));
}

// What stands in the case of a differential, seated from the point `at` of the case's axis, and which bevel gears turn its ring, by teeth, each seated from the point where its shaft crosses that axis.
export interface Inside {
  axis: string; // of the case
  spindle: string;
  at: Point;
  gears: Seat[]; // the kinds of bevel gear that fit, one on the spindle and one on each half shaft
  ring: number; // teeth
  drives: { teeth: number; at: Point; seats: Seat[] }[]; // none for a spur ring
}

// Null for a part whose ring or spindle no check follows.
export function differentialOf(p: CatalogPart): Inside | null {
  const ring = p.differential ? gearOf(p) : null;
  const spindle = p.connectors.find((c) => c.type === "spindle");
  if (!ring || !spindle) return null;
  const bevels = catalogGears().filter((g) => crossingMesh(g, g) === "bevel");
  const onAxis = (v: Vec3): Vec3 => addVec(ring.centre, scaleVec(ring.line.axis, dot(subVec(v, ring.centre), ring.line.axis)));
  const middle = onAxis(spindle.mid);
  const out = length(subVec(spindle.mid, middle));
  const gears = bevels.flatMap((g) => seatsOf(g, g, "bevel")).filter(({ from }) => Math.abs(from * unitLdu() - out) <= SEAT_TOLERANCE);
  const [face] = facesOf(ring, "bevel");
  const crossing = (g: Gear): Vec3 => addVec(ring.centre, scaleVec(face.towards, seatDistance(face, g)));
  const drives = [...Map.groupBy(bevels.filter((g) => crossingMesh(g, ring) === "bevel"), (g) => g.teeth)].sort(([a], [b]) => a - b).map(([teeth, list]) => ({ teeth, at: toStuds(crossing(list[0])), seats: list.flatMap((g) => seatsOf(g, ring, "bevel")) }));
  return { axis: axisOf(ring.line.axis), spindle: spindle.name, at: toStuds(middle), gears, ring: ring.teeth, drives };
}

const seatText = ({ id, end, from }: Seat): string => `${id}${end ? ` (${end} end)` : ""} ${num(from)}`;

// What the other gears of the catalog add to a part: those in and on a differential.
export function catalogFacts(p: CatalogPart): KindFact[] {
  const found = differentialOf(p);
  if (!found) return [];
  const { axis, spindle, at, gears, drives } = found;
  return [
    ...(gears.length > 0 ? [`three equal bevel gears stand in it, one on ${spindle} and one on each half shaft along ${axis}, each gear's middle this far from ${point(at)} and the end named towards it: ${gears.map(seatText).join(", or ")}`] : []),
    ...(drives.length > 0 ? [`its ring is driven by a bevel gear on a shaft square to ${axis} that crosses it at this point, the gear's middle this far from there and the end named towards it: ${drives.map(({ teeth, at: crossing, seats }) => `${teeth} teeth at ${point(crossing)}: ${seats.map(seatText).join(", ")}`).join("; ")}`] : []),
  ].map((text): KindFact => ({ name: "looked up", text }));
}

// What a gear's own entry says of its teeth: their number, or that no check follows them, where their middle is when it is not that of the bore, and the end that a gear with one toothed face looks to.
export function entryFacts(p: CatalogPart): KindFact[] {
  const { differential, gear: own, joint } = p;
  if (!own || own.rack) return [];
  const gear = gearOf(p);
  if (!gear) return [{ name: "teeth", kind: own.type, count: null, text: "no check follows its teeth" }];
  const teeth = (text: string): KindFact => ({ name: "teeth", kind: gear.type, count: gear.teeth, text });
  if (differential) return [teeth(`${gear.type} ring of ${gear.teeth} teeth round its case`)];
  const plane = joint ? ` round y in the plane y ${num(toStuds(gear.centre)[1])}, turned by angle` : own.centre && !own.turnsOn ? `, their middle and so the gear's at ${point(toStuds(gear.centre))}; \`on\` puts that of ${gear.bore.name} at its point` : "";
  return [
    teeth(gear.type === "worm" ? "worm" : `${gear.teeth} teeth${plane}`),
    ...(gear.faces.length === 1 ? [{ name: "trait", text: `toothed side at its ${endOf(p, gear.faces[0].towards)} end` } as const] : []),
  ];
}
