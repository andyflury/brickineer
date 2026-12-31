// Shape of catalog/catalog.json, the kit's behaviour of parts and a library part's data.
import type { Connector, ConnectorType } from "./connectors.ts";
import type { GearInfo } from "./gears.ts";
import type { HandMapping } from "./mapping.ts";
import type { Mat3, Vec3 } from "../math.ts";
import type { BricknetComparison } from "./bricknet.ts";

export type { Connector, ConnectorType };

export interface CatalogConnector extends Connector {
  name: string; // stable per part: type prefix plus index in position order
}

export type VerificationStatus =
  | "complete" // full known-geometry rule and both mesh checks passed
  | "reviewed" // mesh checks passed, and BrickNet agrees or a person or an agent inspected the connector render
  | "confirmed" // mesh checks passed, and official sets seat a part on every connector that can mate, or on every derived one of a part that would be derived
  | "unverified" // mesh checks passed, nothing confirms the connector set
  | "partial" // a check found a recorded discrepancy
  | "derived" // checks pass only with connectors derived from LDraw hole primitives; set aside until reviewed or confirmed by official sets
  | "failed" // a check found a problem the part's data does not record; set aside
  | "unusable"; // no LDraw mapping, or no usable connectors on a part the kit does not say is bent between others; set aside

// Statuses design refuses: such a part is listed and counted in the inventory but cannot be placed.
export const SET_ASIDE: readonly VerificationStatus[] = ["derived", "failed", "unusable"];

export type ReviewOutcome = "ok" | "corrected" | "flagged";

// person: a maintainer checked the render; agent: a Claude review run, checked again by a second agent, not yet by a person.
export type Reviewer = "person" | "agent";

export interface Review {
  outcome: ReviewOutcome;
  note: string;
  by: Reviewer;
}

// The colours a part exists in, as `source` lists them.
export interface PartColours {
  source: string; // who lists them, such as "Rebrickable"
  in: [code: number, sets: number][]; // LDraw's codes, each with how many sets hold the part in it at any time, the most first, then by code
}

// What the mined official sets show of a part.
export interface Seen {
  sets: number; // that use the part
  of: number; // sets mined
  by: string[]; // for every confirmed connector the first two sets, by number, that seat a part on it, together
  joining: number; // connectors that sets can confirm, as seatable tells them
  open: { type: ConnectorType; mid: Vec3 }[]; // those of them on which fewer than two sets seat a part
  colours?: [code: number, sets: number][]; // the LDraw colours the sets show it in, the finishes of a colour as one, with how many sets do, the most first
}

export interface Verification {
  status: VerificationStatus;
  rule: string | null;
  review: Review | null;
  seen?: Pick<Seen, "sets" | "of" | "by" | "colours">;
  bricknet: BricknetComparison;
  discrepancies: string[]; // every issue the checks found; one the part's data does not record makes the part failed
  findings?: string[]; // why a failed or unusable part is set aside
}

export type Friction = "friction" | "frictionless";

export interface Motor {
  noLoadRpm: number; // at 9 V
  noLoadCurrentA: number; // at 9 V
  stallTorqueNcm: number; // at 9 V, the lowest its sources give
  stallCurrentA: number; // at 9 V
  output: string; // connector name of the output
  travelDegrees?: number; // the output turns to a commanded angle at most this far either side of the middle of its travel; absent: it turns continuously
  speedSource: string;
}

// One LDraw file of a part, placed in part coordinates.
export interface Piece {
  file: string; // LDraw id without .dat
  colour: number; // 16: the placed part's colour
  rotation: Mat3; // part coordinates
  position: Vec3;
  inner?: true; // it yields no connector that joins another part
}

export interface Body {
  pieces: Piece[];
}

export interface Joint {
  kind: "universal" | "spring" | "toggle" | "turntable" | "slide";
  note: string;
  bodies?: string[]; // one connector name per body: a piece belongs to the body whose connector it yields, a piece yielding none to body 0; the join between the bodies is on these connectors
  poses?: [string, string]; // slide only: LDraw files of the part at the two ends of its travel, retracted first
  travel?: number; // spring with bodies only: LDU it shortens from its drawn length
}

export interface Slide {
  axis: Vec3; // direction body 1 moves as it extends, part coordinates, unit
  travel: number; // LDU
  at: number; // extension the part's connectors and pieces describe, 0 to travel
}

// How far a shaft joint bends.
export interface BendLimit {
  degrees: number;
  source: string;
}

export interface Actuator {
  input: string; // connector name of the input
  advanceLdu: number; // extension per input turn, computed from the slide's travel
  derived?: { slowest: number }; // where nobody counted the turns: LDU per input turn at the other end of the range worked out for them
  source: string;
}

export interface Tread {
  kind: "chain" | "tread";
  pitchLdu: number;
  note: string;
}

export interface Sprocket {
  teeth: number;
  outerDiameterMm: number;
  note: string;
}

// Teeth on the end face of a ring or a clutch gear, which lock the two when one stands inside the other.
export interface Dogs {
  face: Vec3; // middle of the end face, part coordinates
  axis: Vec3; // unit, out of the part
}

export interface Clutch {
  note: string;
  freeSpin: boolean;
  dogs?: (Dogs & { depth: number })[]; // depth: LDU a ring's teeth can enter
}

// A driving ring: slides on a ridged joiner and locks a clutch gear at either end.
export interface Ring {
  dogs: Dogs[];
  groove: { at: Vec3; axis: Vec3; inner: number; outer: number; width: number }; // where a changeover catch rides; radii and width in LDU
  detents: number[]; // slides from the joiner's middle at which the ring holds, LDU
  note: string;
}

// A changeover catch, whose tips ride in the grooves of driving rings, in each ring's the one that points to it.
export interface Catch {
  tips: Vec3[]; // part coordinates
  note: string;
}

export interface Differential {
  housing: string;
  ringGears: { teeth: number; type: GearInfo["type"]; turnsOn?: string; centre?: Vec3 }[]; // turnsOn and centre as in GearInfo; the gear check follows a ring that names both
  note: string;
}

export interface Mass {
  grams: number; // as used, with batteries for a battery box
  source: string;
}

export interface Semantics {
  gear?: GearInfo;
  sprocket?: Sprocket;
  joint?: Joint;
  tread?: Tread;
  clutch?: Clutch;
  differential?: Differential;
  motor?: Motor;
  actuator?: Actuator;
  ring?: Ring;
  catch?: Catch;
  bendLimit?: BendLimit;
  mass?: Mass; // parts whose solid volume is far from their mass
  equivalentTo?: string[]; // BrickLink IDs treated as interchangeable
}

// A part's behaviour, kept in the kit. The engine's code interprets it and writes it into the catalog. Its connector patch adds connectors of the app's own types only. The figures of a motor, an actuator and a bend limit are facts of the knowledge base and never stand here.
export type PartLogic = Pick<Semantics, "gear" | "sprocket" | "joint" | "tread" | "clutch" | "differential" | "ring" | "catch"> & {
  motor?: Pick<Motor, "output">;
  actuator?: Pick<Actuator, "input">;
  connectors?: ConnectorPatch;
};

// Field paths or plain statements that rest on memory or convention rather than LDraw data.
export type Unverified = string[];

export interface ConnectorPatch {
  remove?: { type: ConnectorType; near: [number, number, number] }[];
  add?: Omit<Connector, "source">[];
}

// A part's data in the library's catalog snapshot: everything about one part that is data rather than code.
export interface PartData {
  connectors?: ConnectorPatch;
  flexible?: string[]; // LDraw subfiles of cable and plug, left out of the solid volume
  discrepancies?: string[]; // exact issue strings accepted by the build
  review?: Review;
  unverified?: Unverified;
  mass?: Mass;
  equivalentTo?: string[];
  mapping?: HandMapping; // replaces the automatic BrickLink to LDraw mapping
  seen?: Seen;
  colours?: PartColours; // absent: not known
  rebrickable?: string; // its number at Rebrickable, where that is not the BrickLink number; no catalog carries it
}

export interface CatalogPart extends Semantics {
  id: string; // BrickLink ID
  name: string; // the library's, which tells what the part is; the inventory's for a part the library lacks
  nameDe?: string; // the library's German name
  source: "inventory" | "shared"; // shared: a library part the inventory lacks
  ldraw: string[]; // LDraw IDs; several means an assembly placed with one transform
  ldrawTitle: string;
  mapping: { method: string; note: string };
  pinFriction?: Friction;
  flexible?: string[]; // LDraw subfiles of cable and plug, left out of the solid volume
  colours?: PartColours; // absent: not known
  connectors: CatalogConnector[];
  bodies?: Body[]; // computed from the LDraw pieces for a part whose joint names its bodies
  slide?: Slide; // computed from the joint's two pose files, or from a spring's travel
  bend?: [number, number]; // degrees about the part's x axis, then its y axis; set by partBent only
  verification: Verification;
  unverified?: Unverified;
  mirrorOf?: string; // BrickLink ID of the part that is its mirror image, computed from the shapes of the parts
}

export interface Catalog {
  sources: { ldraw: string; shadow: string; bricknet: string; library: string; licence: string };
  snapshot: { version: number; createdAt: string }; // the library's catalog snapshot the part data comes from
  parts: CatalogPart[];
}
