// The sketch frame: 1 unit of the kit's grid, a stud, x right, y up, z to the front. LDraw's frame is the same one turned half round x, in LDU.
import type { Placement } from "../dsl/placement.ts";
import { kit } from "../kit.ts";
import { addVec, IDENTITY, length, mulVec, rotationAbout, subVec, unit } from "../math.ts";
import type { Mat3, Vec3 } from "../math.ts";

export const unitLdu = (): number => kit().grid.unit;
export const levelLdu = (): number => kit().grid.level; // one plate

export type Point = [x: number, y: number, z: number]; // studs
export type AxisName = "x" | "y" | "z";
export type Dir = AxisName | `+${AxisName}` | `-${AxisName}` | Point; // an axis without a sign: either way round

// A call that cannot be carried out as written, with what to write instead.
export class Refusal extends Error {
  readonly fix: string;
  constructor(message: string, fix: string) {
    super(message);
    this.fix = fix;
  }
}

// A direction of the sketch frame in LDraw's, or back: the same turn both ways.
export const flip = ([x, y, z]: Vec3): Vec3 => [x, 0 - y, 0 - z];
export const toLdu = ([x, y, z]: Point): Vec3 => [unitLdu() * x, 0 - unitLdu() * y, 0 - unitLdu() * z];
export const toStuds = ([x, y, z]: Vec3): Point => [x / unitLdu(), 0 - y / unitLdu(), 0 - z / unitLdu()];

export interface Heading {
  dir: Vec3; // LDraw frame, unit
  signed: boolean; // false: either way round
}

const AXES: Record<AxisName, Vec3> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

export function heading(d: Dir): Heading {
  if (typeof d === "string") {
    const m = /^([+-]?)([xyz])$/.exec(d);
    if (!m) throw new Refusal(`"${d}" is no direction`, 'Use "x", "+x" or "-x", likewise y and z, or a vector [x, y, z].');
    const own = flip(AXES[m[2] as AxisName]);
    return { dir: m[1] === "-" ? [0 - own[0], 0 - own[1], 0 - own[2]] : own, signed: m[1] !== "" };
  }
  if (!Array.isArray(d) || d.length !== 3 || !d.every(Number.isFinite) || length(d) < 1e-9) throw new Refusal(`${JSON.stringify(d)} is no direction`, 'Use "+x", "-x" or "x", likewise y and z, or a vector [x, y, z] with a length.');
  return { dir: unit(flip(d)), signed: true };
}

export interface Turn {
  turn?: number; // degrees about y, counter-clockwise seen from above
  rotate?: [Dir, number]; // or about any direction, counter-clockwise seen from its + end
}

export function rotationOf({ turn, rotate }: Turn): Mat3 {
  if (turn !== undefined && rotate !== undefined) throw new Refusal("it takes turn or rotate, not both", "Nest two frames with at().");
  if (rotate) return rotationAbout(heading(rotate[0]).dir, rotate[1]);
  return turn ? rotationAbout(heading("y").dir, turn) : IDENTITY;
}

export const frameAt = (origin: Point, turn: Turn): Placement => ({ rotation: rotationOf(turn), position: toLdu(origin) });

// A point turned about the line through `centre` along `axis`, counter-clockwise seen from the axis's + end.
export function turned(p: Point, centre: Point, axis: Dir, degrees: number): Point {
  const c = toLdu(centre);
  return toStuds(addVec(c, mulVec(rotationAbout(heading(axis).dir, degrees), subVec(toLdu(p), c))));
}

// A direction of LDraw's frame as the author of a sketch writes it: an axis with its sign, or a vector.
export function showDir(v: Vec3): string {
  const p = flip(v).map((c) => Math.round(c * 1000) / 1000 || 0);
  const n = p.findIndex((c) => Math.abs(c) === 1);
  return n < 0 ? `[${p.join(", ")}]` : `"${p[n] < 0 ? "-" : "+"}${"xyz"[n]}"`;
}

// LDU as studs, to a hundredth, and as text.
export const studs = (v: number): number => Math.round((v / unitLdu()) * 100) / 100 || 0;
export const inStuds = (v: number): string => `${studs(v)} ${studs(v) === 1 ? "stud" : "studs"}`;

// A point as text, to a hundredth of a stud.
export const show = (p: readonly number[]): string => `(${p.map((v) => Math.round(v * 100) / 100 || 0).join(", ")})`;
