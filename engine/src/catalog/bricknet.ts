// Cross-checks catalog connectors against BrickNet's connector labels, as re-expressed by BrickLayer in BrickWright (MIT).
// The data file is third-party: it is downloaded into data/bricknet/, validated, read as numbers and never executed.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Connector, ConnectorType } from "./connectors.ts";
import { writeWhole } from "./geometry-file.ts";
import { isRecord } from "../fields.ts";
import { RETRY, sendAgain, sleep } from "../library/retry.ts";
import { dot, length, polar, subVec } from "../math.ts";
import type { Vec3 } from "../math.ts";
import { DATA } from "../paths.ts";

export const BRICKNET_SOURCE = {
  repo: "AvaLovelace1/brickwright",
  commit: "f8a90d1a416582e945505398311ffa397aa84959",
  path: "packages/bricklayer/src/bricklayer/ldraw/part_connectivity.json",
};
export const BRICKNET_URL = `https://raw.githubusercontent.com/${BRICKNET_SOURCE.repo}/${BRICKNET_SOURCE.commit}/${BRICKNET_SOURCE.path}`;
export const BRICKNET_FILE = join(DATA, "bricknet", `part_connectivity-${BRICKNET_SOURCE.commit}.json`);

// BrickNet type name to catalog type. Every BrickNet type not listed is ignored, among them `tube` and `post`
// (underside features), `axle_bore`, and the hinge and fixed families.
// A BrickNet `antistud` inside the span of a catalog pin hole is that hole's mouth and needs no anti-stud of its own.
// A catalog `bar-hole` overlapping a catalog pin on its line is the pin's bore, which BrickNet does not label, and is not compared.
export const TYPE_MAP: Readonly<Record<string, ConnectorType>> = {
  stud: "stud", open_stud: "stud", antistud: "anti-stud", pin: "pin", pin_hole: "pin-hole", axle: "axle", axle_hole: "axle-hole", bar: "bar", clip: "bar-hole",
  towball: "towball", towball_socket: "towball-socket",
};
const AXIAL = new Set<ConnectorType>(["pin", "pin-hole", "axle", "axle-hole", "bar", "bar-hole"]);
const COMPARED = new Set(Object.values(TYPE_MAP));

export const POSITION_TOLERANCE = 0.5; // LDU
export const ANGLE_TOLERANCE = 1; // degrees

// One BrickNet connector in the part's LDraw frame: mating axis, and half the slide span for axial types.
export interface BricknetConnector {
  type: string;
  pos: Vec3;
  axis: Vec3;
  half: number;
}
export type Bricknet = Map<string, BricknetConnector[]>;

const isNumbers = (r: unknown, min: number, max: number): r is number[] => Array.isArray(r) && r.length >= min && r.length <= max && r.every((v) => typeof v === "number" && Number.isFinite(v));

const rad = (d: number): number => (d * Math.PI) / 180;

// Mating axis: the frame's -Y under Ry(yaw) Rx(pitch) Rz(roll). Yaw turns about the mating axis of every compared type, so it is left out.
export function bricknetAxis(pitchDeg: number, rollDeg: number): Vec3 {
  const [p, r] = [rad(pitchDeg), rad(rollDeg)];
  return [Math.sin(r), -Math.cos(r) * Math.cos(p), -Math.cos(r) * Math.sin(p)];
}

// A part lists connectors either as rows [x, y, z, pitch_deg, roll_deg, extra] grouped by type name, trailing columns optional,
// or as objects { type, pos, axis, side, length }.
function parseConnectors(id: string, connectors: unknown): BricknetConnector[] {
  const bad = (what: string): Error => new Error(`BrickNet data: part ${id} ${what}`);
  if (Array.isArray(connectors)) {
    return connectors.map((c) => {
      if (!isRecord(c) || typeof c.type !== "string" || !isNumbers(c.pos, 3, 3) || !isNumbers(c.axis, 3, 3) || typeof c.length !== "number" || !Number.isFinite(c.length)) throw bad("has a malformed connector object");
      return { type: c.type, pos: c.pos as Vec3, axis: c.axis as Vec3, half: c.length };
    });
  }
  if (!isRecord(connectors)) throw bad("has no connectors");
  return Object.entries(connectors).flatMap(([type, rows]) => {
    if (!Array.isArray(rows) || !rows.every((r) => isNumbers(r, 3, 6))) throw bad(`type ${type} has malformed rows`);
    return rows.map((r: number[]) => ({ type, pos: [r[0], r[1], r[2]] as Vec3, axis: bricknetAxis(r[3] ?? 0, r[4] ?? 0), half: r[5] ?? 0 }));
  });
}

export function parseBricknet(text: string): Bricknet {
  const json: unknown = JSON.parse(text);
  if (!isRecord(json) || !isRecord(json.parts)) throw new Error("BrickNet data: no parts object");
  const out: Bricknet = new Map();
  for (const [id, entry] of Object.entries(json.parts)) {
    if (!isRecord(entry)) throw new Error(`BrickNet data: part ${id} is not an object`);
    out.set(id.toLowerCase(), parseConnectors(id, entry.connectors));
  }
  return out;
}

export const loadBricknet = (file = BRICKNET_FILE): Bricknet => parseBricknet(readFileSync(file, "utf8"));

// Downloads the pinned file once, tried again as RETRY says; an existing file is kept.
export async function fetchBricknet(file: string, fetcher: typeof fetch = fetch, pause = sleep): Promise<void> {
  if (existsSync(join(file))) return; // join refuses a missing path, before anything is asked for
  const { answer, body } = await sendAgain(BRICKNET_URL, () => fetcher(BRICKNET_URL, { signal: AbortSignal.timeout(120_000) }), RETRY, pause);
  if (!answer.ok) throw new Error(`BrickNet download failed: HTTP ${answer.status} for ${BRICKNET_URL}`);
  const text = new TextDecoder().decode(body);
  parseBricknet(text);
  writeWhole(file, text);
}

interface Feature {
  label: string;
  type: ConnectorType;
  point: Vec3; // base for studs, anti-studs and ball joints, span centre for axial types
  axis: Vec3;
  half: number; // half span along the axis, axial types only
}

const fmt = (v: Vec3): string => v.map((x) => Math.round(x * 10) / 10 || 0).join(" ");

function theirFeatures(list: BricknetConnector[]): Feature[] {
  return list.flatMap((c): Feature[] => {
    const type = TYPE_MAP[c.type];
    if (!type) return [];
    return [{ label: `BrickNet ${c.type} at ${fmt(c.pos)} axis ${fmt(c.axis)}`, type, point: c.pos, axis: c.axis, half: AXIAL.has(type) ? c.half : 0 }];
  });
}

const ourFeature = (c: Connector & { name?: string }): Feature => ({
  label: `${c.name ?? c.type} ${c.type} at ${fmt(AXIAL.has(c.type) ? c.mid : c.base)} axis ${fmt(c.axis)}`,
  type: c.type,
  point: AXIAL.has(c.type) ? c.mid : c.base,
  axis: c.axis,
  half: AXIAL.has(c.type) ? c.length / 2 : 0,
});

const cosTolerance = Math.cos(rad(ANGLE_TOLERANCE));

// Studs and ball joints match at one point with the same axis. Axial features match on one line when one span contains the other.
function matches(a: Feature, b: Feature): boolean {
  if (a.type !== b.type) return false;
  const cos = dot(a.axis, b.axis);
  if (!AXIAL.has(a.type)) return cos >= cosTolerance && length(subVec(a.point, b.point)) <= POSITION_TOLERANCE;
  if (Math.abs(cos) < cosTolerance) return false;
  const [along, perp] = polar(b.point, a.point, a.axis);
  if (perp > POSITION_TOLERANCE) return false;
  const t = POSITION_TOLERANCE;
  const bInA = along - b.half >= -a.half - t && along + b.half <= a.half + t;
  const aInB = -along - a.half >= -b.half - t && -along + a.half <= b.half + t;
  return bInA || aInB;
}

// `f` lies on the line of a `host`-type feature and overlaps its span.
function inside(f: Feature, ours: Feature[], host: ConnectorType): boolean {
  return ours.some((h) => {
    if (h.type !== host || Math.abs(dot(h.axis, f.axis)) < cosTolerance) return false;
    const [along, perp] = polar(f.point, h.point, h.axis);
    return perp <= POSITION_TOLERANCE && Math.abs(along) <= h.half + f.half + POSITION_TOLERANCE;
  });
}

export interface BricknetComparison {
  result: "agree" | "disagree" | "absent";
  discrepancies: string[];
}

// Compares the catalog connectors of a part made of `ldraw` files with BrickNet's, on the mapped types only; absent where neither has one of these.
export function compareWithBricknet(bricknet: Bricknet, ldraw: string[], connectors: (Connector & { name?: string })[]): BricknetComparison {
  const parts = ldraw.map((id) => bricknet.get(id.toLowerCase()));
  if (parts.some((p) => p === undefined)) return { result: "absent", discrepancies: [] };
  const all = connectors.filter((c) => COMPARED.has(c.type)).map(ourFeature);
  const ours = all.filter((f) => !(f.type === "bar-hole" && inside(f, all, "pin")));
  const theirs = parts.flatMap((p) => theirFeatures(p!)).filter((f) => !(f.type === "anti-stud" && inside(f, ours, "pin-hole")));
  if (ours.length + theirs.length === 0) return { result: "absent", discrepancies: [] };
  const discrepancies = [
    ...ours.filter((o) => !theirs.some((t) => matches(o, t))).map((o) => `${o.label} has no BrickNet match`),
    ...theirs.filter((t) => !ours.some((o) => matches(o, t))).map((t) => `${t.label} has no catalog match`),
  ];
  return { result: discrepancies.length === 0 ? "agree" : "disagree", discrepancies };
}
