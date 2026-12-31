// The facts of a part: its size, connectors, drive, limits and cable, as values and as the English words for them, and what the kinds of motion tell of it.
import { cableOf, stallMost, stallMostSource, sureText } from "../catalog/limits.ts";
import { usable } from "../catalog/load.ts";
import { partAt } from "../catalog/pieces.ts";
import type { CatalogConnector, CatalogPart, ConnectorType, Friction } from "../catalog/types.ts";
import type { KindFact } from "../checks/mechanism/kind.ts";
import { worldBox } from "../checks/overlap.ts";
import { worldPoint } from "../dsl/placement.ts";
import type { Placement } from "../dsl/placement.ts";
import { kit } from "../kit.ts";
import { dot, IDENTITY, length, subVec } from "../math.ts";
import type { Vec3 } from "../math.ts";
import { cellKey } from "./cells.ts";
import { coreOf, onStuds, underside } from "./orient.ts";
import { flip, toStuds, unitLdu } from "./units.ts";
import type { Point } from "./units.ts";

// Points are in studs, where `brick` puts a part on studs at cell [0, 0] and level 0, and in the part's own frame for any other.
export interface CellsFact { name: "cells"; wide: number; deep: number; rows: string[] | null } // at turn 0, along x by along z; rows of "#" from the back to the front for a part that leaves some out
export interface AlongFact { name: "along"; ends: { type: ConnectorType; studs: number }[]; axle: number | null } // of a pin or axle, from its - end to its + end; axle: from its first axle end to its last with what lies between, null without one; both in studs to the nearest half
export interface MotorFact { name: "motor"; output: string; rpm: number; stall: number; measured: boolean; travel: number | null } // stall: N·cm, only what it surely gives where not measured; travel: degrees each way
export interface SlideFact { name: "slide"; between: [string, string]; short: number; long: number; travel: number; at: number } // short and long: studs between the two connectors at extension 0 and at travel; travel and at: LDU
export interface ActuatorFact { name: "actuator"; input: string; studs: number; slowest: number | null } // studs a turn; slowest: the least of a derived range whose most is `studs`, null where the turns were counted
export interface BendFact { name: "bend" }
export interface FrictionFact { name: "friction"; kind: Friction }
export interface Run { body: number | null; axis: string; names: [first: string, last: string]; from: Point; to: Point } // evenly spaced connectors, one or at least three; body: null for a part that does not move in itself
export interface ConnectorsFact { name: "connectors"; runs: Run[] }
export interface BoxFact { name: "box"; from: Point; to: Point }
export interface LimitFact { name: "limit"; ncm: number | null; gives: string; source: string }
export interface StallMostFact { name: "stall most"; ncm: number; source: string }
export interface CableFact { name: "cable"; exit: Point; cm: number | null }
export interface MirrorFact { name: "mirror"; part: string } // the part that is its mirror image
export type Fact = CellsFact | AlongFact | MotorFact | KindFact | SlideFact | ActuatorFact | BendFact | FrictionFact | ConnectorsFact | BoxFact | LimitFact | StallMostFact | CableFact | MirrorFact;

const HOLES: ConnectorType[] = ["pin-hole", "axle-hole"];
const JOINING: ConnectorType[] = [...HOLES, "pin", "axle", "ball", "socket", "towball", "towball-socket", "cv-ball", "cv-cup", "spindle"]; // what is told of a part that has any
const AXES = ["x", "y", "z"];
const IDLE: Placement = { rotation: IDENTITY, position: [0, 0, 0] };

export const num = (v: number): string => String(Math.round(v * 100) / 100 || 0);
export const point = (p: Point): string => `(${p.map(num).join(",")})`;
export const apart = (a: CatalogConnector, b: CatalogConnector): number => length(subVec(a.mid, b.mid)) / unitLdu();
export const joining = (p: CatalogPart): CatalogConnector[] => p.connectors.filter((c) => JOINING.includes(c.type));

// Whether `brick` places the part: design may use it and it has an underside that takes studs.
const stands = (p: CatalogPart): boolean => usable(p) && underside(p, IDENTITY).length > 0;

// Where `brick` puts a part at cell [0, 0] and level 0, or the part as drawn when it stands on no studs.
export const standing = (p: CatalogPart): Placement => (usable(p) && onStuds(p, IDENTITY, [0, 0], 0)) || IDLE;

function cells(p: CatalogPart, at: Placement): CellsFact {
  const under = new Set(underside(p, IDENTITY).map((v) => toStuds(worldPoint(at, v))).map(([x, , z]) => cellKey(Math.floor(x), Math.floor(z))));
  const [wide, deep] = [0, 1].map((n) => 1 + Math.max(...[...under].map((k) => Number(k.split(",")[n]))));
  const rows = Array.from({ length: deep }, (_, k) => Array.from({ length: wide }, (__, i) => (under.has(cellKey(i, k)) ? "#" : ".")).join(""));
  return { name: "cells", wide, deep, rows: under.size === wide * deep ? null : rows };
}

// The axis a connector lies along, or its direction.
export function axisOf(v: Vec3): string {
  const own = flip(v);
  const n = own.findIndex((c) => Math.abs(c) > 0.999);
  return n >= 0 ? AXES[n] : `[${own.map(num).join(",")}]`;
}

const numberOf = (name: string): string => /\d+$/.exec(name)![0];

// Connectors by body and axis, a run of even steps as one.
function runsOf(list: CatalogConnector[], at: Placement): Run[] {
  const bodies = [...new Set(list.map((c) => c.body))].sort();
  if (bodies.length > 1) return bodies.flatMap((b) => runsOf(list.filter((c) => c.body === b), at).map((r) => ({ ...r, body: b! })));
  const follows = (a: CatalogConnector, b: CatalogConnector | undefined): boolean => b?.name === a.name.replace(/\d+$/, (n) => String(Number(n) + 1));
  return [...Map.groupBy(list, (c) => axisOf(c.axis))].flatMap(([axis, cs]) => {
    const out: Run[] = [];
    for (let i = 0; i < cs.length;) {
      let last = i;
      const step = follows(cs[i], cs[i + 1]) ? subVec(cs[i + 1].mid, cs[i].mid) : null;
      while (step && follows(cs[last], cs[last + 1]) && length(subVec(subVec(cs[last + 1].mid, cs[last].mid), step)) < 0.05) last += 1;
      if (last - i < 2) last = i;
      const [from, to] = [cs[i], cs[last]].map((c) => toStuds(worldPoint(at, c.mid)));
      out.push({ body: null, axis, names: [cs[i].name, cs[last].name], from, to });
      i = last + 1;
    }
    return out;
  });
}

function box(p: CatalogPart, at: Placement): BoxFact {
  const b = worldBox(p, at);
  const [one, other] = [toStuds(b.min), toStuds(b.max)];
  return { name: "box", from: one.map((v, i) => Math.min(v, other[i])) as Point, to: one.map((v, i) => Math.max(v, other[i])) as Point };
}

// The end of a gear that looks in a direction of the gear as drawn.
export const endOf = (gear: CatalogPart, towards: Vec3): "+" | "-" => (dot(towards, coreOf(gear)!.axis) > 0 ? "+" : "-");

function slide(p: CatalogPart): Fact[] {
  if (!p.slide) return [];
  const { travel, at } = p.slide;
  const between = [0, 1].map((body) => p.connectors.find((c) => c.body === body && c.type === "pin-hole")!.name) as [string, string];
  const [short, long] = [0, travel].map((extension) => {
    const [a, b] = between.map((name) => partAt(p, extension).connectors.find((c) => c.name === name)!);
    return apart(a, b);
  });
  return [{ name: "slide", between, short, long, travel, at }];
}

// Whether a part is a pin or an axle: everything that joins lies on its line, and it stands on no studs.
function isShaft(p: CatalogPart): boolean {
  const core = coreOf(p);
  return core !== null && ["pin", "axle"].includes(core.connector.type) && joining(p).every((c) => Math.abs(dot(c.axis, core.axis)) > 0.999) && !stands(p);
}

const halves = (ldu: number): number => Math.round((2 * ldu) / unitLdu()) / 2; // studs, to the nearest half

function along(p: CatalogPart): AlongFact {
  const { axis } = coreOf(p)!;
  const at = (c: CatalogConnector): number => dot(c.mid, axis);
  const ends = joining(p).sort((a, b) => at(a) - at(b));
  const axles = ends.filter((c) => c.type === "axle");
  const whole = Math.max(...axles.map((c) => at(c) + c.length / 2)) - Math.min(...axles.map((c) => at(c) - c.length / 2));
  return { name: "along", ends: ends.map((c) => ({ type: c.type, studs: halves(c.length) })), axle: axles.length > 0 ? halves(whole) : null };
}

// The facts that a part's catalog entry states by itself, without a workspace and without LDraw files.
export function entryFacts(part: CatalogPart): Fact[] {
  const { motor, actuator, joint, pinFriction } = part;
  return [
    ...(isShaft(part) ? [along(part)] : []),
    ...(motor ? [{ name: "motor", output: motor.output, rpm: motor.noLoadRpm, stall: motor.stallTorqueNcm, measured: stallMost(part) !== null, travel: motor.travelDegrees ?? null } as const] : []),
    ...kit().motion.flatMap((k) => k.entry?.(part) ?? []),
    ...slide(part),
    ...(actuator ? [{ name: "actuator", input: actuator.input, studs: actuator.advanceLdu / unitLdu(), slowest: actuator.derived ? actuator.derived.slowest / unitLdu() : null } as const] : []),
    ...(joint?.kind === "universal" ? [{ name: "bend" } as const] : []),
    ...(pinFriction ? [{ name: "friction", kind: pinFriction } as const] : []),
  ];
}

// Every fact of a part, in one order for all parts. A part design refuses is told in its own frame, without cells; one without a mesh has no box.
export function factsOf(part: CatalogPart): Fact[] {
  const at = standing(part);
  const listed = joining(part).length > 0 ? joining(part) : stands(part) ? [] : part.connectors;
  const [limit, cable, most] = [kit().parts.limit(part), cableOf(part), part.motor ? stallMost(part) : null];
  return [
    ...(stands(part) ? [cells(part, at)] : []),
    ...entryFacts(part),
    ...kit().motion.flatMap((k) => k.facts?.(part, at) ?? []),
    ...(listed.length > 0 ? [{ name: "connectors", runs: runsOf(listed, at) } as const] : []),
    ...(part.ldraw.length > 0 ? [box(part, at)] : []),
    ...(limit ? [{ name: "limit", ...limit } as const] : []),
    ...(most !== null ? [{ name: "stall most", ncm: most, source: stallMostSource(part) } as const] : []),
    ...(cable ? [{ name: "cable", exit: toStuds(worldPoint(at, cable.exit)), cm: cable.cm } as const] : []),
    ...(part.mirrorOf ? [{ name: "mirror", part: part.mirrorOf } as const] : []),
  ];
}

function runsText(runs: Run[]): string {
  return runs.map(({ body, axis, names: [first, last], from, to }, n) => {
    const before = runs[n - 1];
    const half = body !== null && body !== before?.body ? `half ${body + 1} ` : "";
    const lead = before && body === before.body && axis === before.axis ? " " : `${before ? "; " : ""}${half}${axis}: `;
    return lead + (first === last ? `${first} ${point(from)}` : `${first}..${numberOf(last)} ${point(from)}..${point(to)}`);
  }).join("");
}

const span = (low: number, high: number): string => (Math.abs(low + high) < 0.02 ? `±${num(high)}` : num(low) === "0" ? num(high) : `${num(low)}..${num(high)}`);

// A fact in English. A run of connectors is its first and its last, and a box the room along x, y and z.
export function factText(fact: Fact): string {
  switch (fact.name) {
    case "cells": return `${fact.wide}x${fact.deep}${fact.rows ? ` ${fact.rows.join("/")}` : ""}`;
    case "along": return `${fact.ends.map((e) => `${e.type} ${e.studs}`).join(" + ")}${fact.ends.filter((e) => e.type === "axle").length > 1 ? `, ${fact.axle} long` : ""}`;
    case "motor": return `output ${fact.output}, ${fact.rpm} rpm, ${fact.measured ? `stalls at ${fact.stall} Ncm` : sureText(fact.stall)}${fact.travel === null ? "" : `, turns ${fact.travel} degrees each way`}`;
    case "teeth":
    case "trait":
    case "looked up": return fact.text;
    case "slide": return `${fact.between.join(" and ")} are ${num(fact.short)} apart at extension 0 and ${num(fact.long)} at ${fact.travel}, shown at ${fact.at}`;
    case "actuator": return `one turn of ${fact.input} moves it ${fact.slowest === null ? num(fact.studs) : `${num(fact.slowest)} to ${num(fact.studs)}, derived`}`;
    case "bend": return "placed with `up`, bend: [a, b] moves the end of half 2 by a degrees that way, to own +y, then by b to own +x; without `up` own x and y may lie either way across the shaft";
    case "friction": return fact.kind === "friction" ? "holds by friction" : "turns freely";
    case "connectors": return runsText(fact.runs);
    case "box": return `box ${fact.from.map((low, i) => span(low, fact.to[i])).join(" ")}`;
    case "limit": return `load limit: ${fact.gives}${fact.ncm === null ? "" : ` from about ${fact.ncm}`} N·cm (${fact.source})`;
    case "stall most": return `highest published stall torque ${fact.ncm} N·cm (${fact.source})`;
    case "cable": return `its cable leaves at ${point(fact.exit)}, ${fact.cm === null ? "length not measured" : `${fact.cm} cm long`}`;
    case "mirror": return `mirror image: ${fact.part}`;
  }
}
