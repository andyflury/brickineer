// How Slats turn each other. Two cogs mesh side by side alone, with 1.5 LDU between their shafts for each tooth of both together and 2 LDU more; a cog of 30 teeth slips on its rod when what it turns is held fast. Two oval wheels two units apart turn opposite ways, a turn for a turn but unevenly. A band turns two cogs alike, a turner blows a rod out by itself, an oval pushes a slat that is said to be its finger, and a part that is said to be a hook holds a cog one way.
import { PLAIN, rolling } from "@brickineer/engine/checks/mechanism/kind.ts";
import type { Coupling, MotionKind, MoveOf, Term, ToothRing } from "@brickineer/engine/checks/mechanism/kind.ts";
import { SCALE, slideRange } from "@brickineer/engine/checks/mechanism/network.ts";
import { lineOf } from "@brickineer/engine/checks/view.ts";
import type { ModelView, PartView } from "@brickineer/engine/checks/view.ts";
import { worldConnector } from "@brickineer/engine/dsl/seat.ts";
import type { FlexiblePart } from "@brickineer/engine/kit.ts";
import { cross, dot, length, mulVec, polar, scaleVec, subVec, transpose, unit } from "@brickineer/engine/math.ts";
import type { RigidMove, Vec3 } from "@brickineer/engine/math.ts";
import { THICK, UNIT } from "./parts.ts";

const NONE: Vec3 = [0, 0, 0];
const PITCH = 1.5; // LDU of radius for each tooth
const APART = 2; // LDU between two shafts beyond that
const EVEN = 0.5; // LDU off the rule up to which two cogs mesh
const MEANT = 5; // LDU off it up to which they were meant to
const TOOTH = 2.5; // LDU either side of the radius in which the teeth stand
const SLIPS = 30; // teeth

interface Cog extends ToothRing {
  teeth: number;
}

const cogOf = (part: PartView): Cog | null => {
  const teeth = part.catalog.gear?.teeth;
  if (!teeth) return null;
  const [bore] = part.catalog.connectors;
  const { mid, axis } = worldConnector(part, bore);
  return { part, teeth, bore, line: { point: mid, axis }, centre: mid, radius: PITCH * teeth + APART / 2, half: THICK / 2, deep: TOOTH, bites: 0.5, over: 2 };
};

interface Pair {
  a: Cog;
  b: Cog;
  distance: number;
  rule: number;
}

// Every two cogs side by side that are near enough to be meant to mesh.
function pairsOf(view: ModelView): Pair[] {
  const cogs = view.parts.flatMap((p) => cogOf(p) ?? []);
  return cogs.flatMap((a, i) => cogs.slice(i + 1).flatMap((b): Pair[] => {
    const [along, distance] = polar(b.centre, a.centre, a.line.axis);
    const rule = PITCH * (a.teeth + b.teeth) + APART;
    return Math.abs(dot(a.line.axis, b.line.axis)) > 0.999 && Math.abs(along) < THICK && Math.abs(distance - rule) <= MEANT ? [{ a, b, distance, rule }] : [];
  }));
}

const isEven = ({ distance, rule }: Pair): boolean => Math.abs(distance - rule) <= EVEN;
const meshesOf = (view: ModelView): Pair[] => pairsOf(view).filter(isEven);

export const COGS: MotionKind = {
  name: "cogs",
  couplings: (view) => meshesOf(view).map(({ a, b }) => {
    const parts = [a.part.id, b.part.id];
    return { ...PLAIN, kind: "cogs", parts, shafts: parts, terms: rolling({ ...a, radius: a.teeth }, { ...b, radius: b.teeth }), slips: [a, b].filter((c) => c.teeth === SLIPS).map((c) => c.part.id) };
  }),
  zones: (view) => meshesOf(view).map(({ a, b }) => [a.part.id, b.part.id, [a, b].map((c) => [[c.part.id, (p) => Math.abs(length(subVec(p, c.centre)) - c.radius) <= TOOTH]])]),
  rings: (part) => {
    const cog = cogOf(part);
    return cog ? [cog] : [];
  },
  misfits: (view) => pairsOf(view).filter((x) => !isEven(x)).map(({ a, b, distance, rule }) => ({
    severity: "error", code: "cog-distance", message: `cogs ${a.part.id} and ${b.part.id} are ${distance.toFixed(1)} LDU apart, the mesh needs ${rule.toFixed(1)}`,
    parts: [a, b].map(({ part }) => ({ id: part.id, part: part.part })), fix: "Move them to that distance.",
  })),
  reports: (view) => meshesOf(view).map(({ a, b, distance }) => ({ kind: "cogs", gears: [{ id: a.part.id, part: a.part.part }, { id: b.part.id, part: b.part.part }], teeth: [a.teeth, b.teeth], distance })),
};

// A band round two cogs, each `PITCH` a tooth from its middle, its line drawn from middle to middle and back.
export const BAND: FlexiblePart = {
  name: { en: "Band", de: "Band" },
  ends: (part) => part.gear !== undefined,
  takes: "A band goes round two cogs.",
  way: (from, to) => {
    const [a, b] = [from, to].map(({ connector, point }) => point(connector.mid));
    return { points: [a, b, a], closed: true };
  },
};

// Two cogs in one band turn the same way, as fast as their rims.
export const BANDS: MotionKind = {
  name: "bands",
  couplings: (view) => view.bent.map(({ id, ends }) => {
    const [a, b] = ends.map((e) => view.part(e.part));
    const { axis } = worldConnector(a, a.catalog.connectors[0]);
    const turn = (part: PartView, way: 1 | -1) => (move: MoveOf): Term => ({ part: part.id, at: NONE, force: NONE, moment: scaleVec(mulVec(move(part.id).rotation, axis), way * PITCH * part.catalog.gear!.teeth!) });
    return { ...PLAIN, kind: "bands", parts: [a.id, b.id], shafts: [a.id, b.id], slips: [id], terms: (move) => [turn(a, 1)(move), turn(b, -1)(move)] };
  }),
};

// A turner blows a rod out of either of the holes beside its output.
export const BLOWS: MotionKind = {
  name: "blows",
  couplings: () => [],
  joint: (view, c) => {
    const turner = [c.a, c.b].find((e) => view.part(e.part).part === "turner" && e.connector !== "socket0");
    const rod = [c.a, c.b].some((e) => view.part(e.part).part === "rod4");
    return turner && rod ? { type: "prismatic", range: slideRange(view, c, lineOf(view, c).axis), rangeOf: "the rod's hold", pushed: { part: turner.part, by: "wind in" } } : null;
  },
};

// A part that works as a hook lets a cog turn one way past it, tooth by tooth, wherever it stands.
export const HOOKS: MotionKind = {
  name: "hooks",
  roles: { hook: { does: "past which a cog turns one way alone", free: "turn" } },
  couplings: (view) => view.parts.flatMap(({ id, rotation, works }): Coupling[] => {
    if (works?.as !== "hook") return [];
    const free = scaleVec(mulVec(rotation, works.free), SCALE);
    const turn = (part: string, way: 1 | -1) => (move: MoveOf): Term => ({ part, at: NONE, force: NONE, moment: scaleVec(mulVec(move(works.on).rotation, free), way) });
    return [{ ...PLAIN, kind: "hook", parts: [id, works.on], shafts: [id, works.on], ground: id, oneWay: true, tooth: 360 / view.part(works.on).catalog.gear!.teeth!, terms: (move) => [turn(works.on, 1)(move), turn(id, -1)(move)] }];
  }),
};

const TURN = 2 * Math.PI;
const AHEAD = 0.3; // radians the second of two ovals runs ahead at most, and half of what an oval pushes a finger round
const FINE = 3; // degrees the first turns at most from one position to the next

// How far the second of two ovals has turned back when the first has turned this far from where they are built, radians, and how fast it then turns.
export const ovalTurn = (angle: number): number => angle + AHEAD * Math.sin(2 * angle);
const ovalSpeed = (angle: number): number => 1 + 2 * AHEAD * Math.cos(2 * angle);

// The slats in which the rod of a part turns.
const slatsOf = (view: ModelView, part: PartView): string[] => {
  const joined = (id: string): string[] => view.mated().flatMap(({ a, b }) => (a.part === id ? [b.part] : b.part === id ? [a.part] : []));
  return joined(part.id).flatMap(joined).filter((id) => view.part(id).part === "slat5");
};

// How far an oval pushes a finger round when its long side has turned this far from the slat it turns in, radians.
export const fingerTurn = (angle: number): number => AHEAD * (1 - Math.cos(angle));

// A slat that works as a finger on an oval is pushed round by it, the way it says, and never pulled back.
export const FINGERS: MotionKind = {
  name: "fingers",
  roles: { finger: { does: "that an oval pushes round", free: "turn" } },
  couplings: (view) => view.parts.flatMap(({ id, rotation, works }): Coupling[] => {
    if (works?.as !== "finger") return [];
    const oval = view.part(works.on);
    const [frame] = slatsOf(view, oval);
    const free = mulVec(rotation, works.free);
    const [along, long] = [view.part(frame), oval].map((p) => mulVec(p.rotation, [1, 0, 0]));
    // How far a direction of a part, as built, has turned about `free` from the slat's length, as the slat sees it.
    const turned = (move: MoveOf, part: string, own: Vec3): number => {
      const now = mulVec(transpose(move(frame).rotation), mulVec(move(part).rotation, own));
      return Math.atan2(dot(cross(along, now), free), dot(along, now));
    };
    const drawn = fingerTurn(Math.atan2(dot(cross(along, long), free), dot(along, long)));
    return [{
      ...PLAIN, kind: "fingers", parts: [oval.id, frame, id], shafts: [oval.id], ground: frame, oneWay: true, finer: FINE,
      gap: (move) => SCALE * (turned(move, id, along) - fingerTurn(turned(move, oval.id, long)) + drawn),
      terms: (move) => {
        const speed = AHEAD * Math.sin(turned(move, oval.id, long));
        const turn = scaleVec(mulVec(move(frame).rotation, free), SCALE);
        return ([[id, 1], [oval.id, -speed], [frame, speed - 1]] as const).map(([part, share]) => ({ part, at: NONE, force: NONE, moment: scaleVec(turn, share) }));
      },
    }];
  }),
};

export const OVALS: MotionKind = {
  name: "ovals",
  couplings: (view) => {
    const ovals = view.parts.filter((p) => p.part === "oval");
    return ovals.flatMap((a, i) => ovals.slice(i + 1).flatMap((b): Coupling[] => {
      const frame = slatsOf(view, a).find((id) => slatsOf(view, b).includes(id));
      if (frame === undefined || Math.abs(length(subVec(b.position, a.position)) - 2 * UNIT) > EVEN) return [];
      const { axis } = worldConnector(a, a.catalog.connectors[0]);
      const side = unit(subVec(b.position, a.position));
      // How far a part has turned about the axis from where it was built, as the slat sees it.
      const turned = (part: RigidMove, base: RigidMove): number => {
        const now = mulVec(transpose(base.rotation), mulVec(part.rotation, side));
        return Math.atan2(dot(cross(side, now), axis), dot(side, now));
      };
      return [{
        ...PLAIN, kind: "ovals", parts: [a.id, b.id, frame], shafts: [a.id, b.id], ground: frame, finer: FINE,
        gap: (move) => {
          const off = turned(move(b.id), move(frame)) + ovalTurn(turned(move(a.id), move(frame)));
          return SCALE * (off - TURN * Math.round(off / TURN));
        },
        terms: (move, even) => {
          const speed = even ? 1 : ovalSpeed(turned(move(a.id), move(frame)));
          const turn = scaleVec(mulVec(move(frame).rotation, axis), SCALE);
          return ([[b.id, 1], [a.id, speed], [frame, -1 - speed]] as const).map(([part, share]) => ({ part, at: NONE, force: NONE, moment: scaleVec(turn, share) }));
        },
      }];
    }));
  },
};
