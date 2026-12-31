// Gear data: its shape, and what an LDraw mesh shows of a gear's teeth.
import { isBore } from "../dsl/compat.ts";
import { across, dot, length, scaleVec, subVec } from "../math.ts";
import type { Vec3 } from "../math.ts";
import { forEachTriangle } from "./geometry.ts";
import type { Library } from "./ldraw.ts";
import type { CatalogConnector } from "./types.ts";

const BORE_OFF_AXIS = 1; // LDU from the part origin, in LDraw gears are centred there
const FACE_PLANE = 0.05; // LDU within which mesh corners lie in one face

// A bevel gear's toothed face: where it cuts the bore's axis, in LDU from the part origin along that axis, and which way along the axis it looks.
export interface ToothedFace {
  at: number;
  towards: 1 | -1;
}

// A rack's straight row of teeth, in part coordinates.
export interface RackInfo {
  at: Vec3; // middle of the row, on its pitch line
  along: Vec3; // unit, along the row
  normal: Vec3; // unit, out of the teeth
  pitchLdu: number; // tooth to tooth
  length: number; // of the toothed row, LDU
}

export interface GearInfo {
  teeth: number | null;
  type: "spur" | "bevel" | "double-bevel" | "crown" | "worm" | "rack" | "clutch";
  turnsOn?: string; // connector whose line the teeth turn about, for a gear without a central bore
  centre?: [number, number, number]; // part coordinates of the middle of the tooth band, on the line the teeth turn about, where that is not the middle of the bore
  faces?: ToothedFace[]; // of a bevel gear, measured; empty when its mesh shows none
  spacedAs?: number; // of a worm, measured: the tooth count of the spur gear it stands from its wheel like
  rack?: RackInfo; // of a rack
}

// The teeth of a kit's gears, by which their drawings are read.
export interface ToothMeasures {
  pitch: number; // LDU of pitch radius for each tooth
  high: number; // LDU from the pitch circle to a full tooth's tip
  faced: ReadonlySet<string>; // the types whose teeth stand on a face
}

// The hole a gear or sprocket turns on: of the holes for a shaft whose line passes the part origin, the one with its middle nearest to it.
export function boreOf(connectors: CatalogConnector[]): CatalogConnector | null {
  const holes = connectors.filter(isBore);
  const offAxis = (c: CatalogConnector): number => length(across(c.mid, c.axis));
  const central = holes.filter((c) => offAxis(c) <= BORE_OFF_AXIS);
  return central.sort((a, b) => length(a.mid) - length(b.mid))[0] ?? null;
}

// What a worm's or bevel gear's LDraw mesh shows of its teeth. A worm is spaced as the spur gear whose tips reach as far as its thread. A bevel gear's toothed face is an end of its toothed part whose rim lies inside the pitch circle; an end whose rim lies outside it is the gear's back.
export function measureGear(lib: Library, ldraw: string[], gear: GearInfo, connectors: CatalogConnector[], teeth: ToothMeasures, flexible: readonly string[] = []): Pick<GearInfo, "faces" | "spacedAs"> {
  const bore = boreOf(connectors);
  if (!bore || !gear.teeth || (gear.type !== "worm" && !teeth.faced.has(gear.type))) return {};
  const corners: { along: number; radius: number }[] = [];
  const add = (v: Vec3): void => {
    const along = dot(v, bore.axis);
    corners.push({ along, radius: length(subVec(v, scaleVec(bore.axis, along))) });
  };
  for (const file of ldraw) forEachTriangle(lib, `${file}.dat`, (a, b, c) => [a, b, c].forEach(add), flexible);
  if (corners.length === 0) return {};
  const reach = (list: typeof corners): number => list.reduce((r, c) => Math.max(r, c.radius), 0);
  if (gear.type === "worm") return { spacedAs: Math.round((reach(corners) - teeth.high) / teeth.pitch) };
  const pitch = gear.teeth * teeth.pitch;
  const toothed = corners.filter((c) => c.radius >= pitch - teeth.high);
  const faces: ToothedFace[] = [];
  for (const towards of [-1, 1] as const) {
    const at = towards * toothed.reduce((m, c) => Math.max(m, towards * c.along), -Infinity);
    if (Number.isFinite(at) && reach(corners.filter((c) => Math.abs(c.along - at) <= FACE_PLANE)) < pitch) faces.push({ at: Math.round(at * 1000) / 1000, towards });
  }
  return { faces };
}

// Refuses a worm or bevel gear whose catalog entry lacks its measured teeth. `who` names the gear in the message; `faced`: as in ToothMeasures.
export function requireMeasured(gear: GearInfo, who: string, faced: ToothMeasures["faced"]): void {
  if ((gear.type === "worm" && gear.spacedAs === undefined) || (faced.has(gear.type) && !gear.faces)) throw new Error(`${who}: the catalog does not hold this gear's measured teeth; run brickineer catalog build`);
}
