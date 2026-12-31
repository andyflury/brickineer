// Which two connectors mate and how, by the kit's table of the kinds of connection.
import type { CatalogConnector, CatalogPart, ConnectorType } from "../catalog/types.ts";
import { kit } from "../kit.ts";

export type JointKind = "rigid" | "rotary" | "ball" | "spline" | "cv"; // spline: slides and does not turn; cv: a constant-velocity joint, which bends and carries the turn

// free: moves unless something holds it; friction: a friction pin, or a sprocket on a tread; fit: an axle in the hole of a shaft joint or an actuator's input, which slides when pushed.
export type Hold = "free" | "friction" | "fit";

// What tells whether two connectors mate.
export type Mate = Pick<CatalogConnector, "type" | "gender" | "group" | "secs">;

// One kind of connection: the two ends that fit, how they are seated in each other and what holds them. Lengths are in LDU.
export interface JointRule {
  ends: readonly [male: ConnectorType, female: ConnectorType];
  leaves: JointKind; // the movement left between them
  fits?(male: Mate, female: Mate): JointKind | null; // where the types alone do not say it: the movement left, null for two that do not mate. An end that fits any other fits its own counterpart, of the same sections and group
  seat: "line" | "base" | "middle"; // measured by their lines, by their bases and directions, or by their middles, which holds at any angle
  sameWay?(male: Mate, female: Mate): boolean; // of two measured by their lines: they have to point the same way
  deep(male: CatalogConnector, hole: CatalogConnector): number; // how much of the end has to sit in the hole
  joined(male: CatalogConnector, hole: CatalogConnector): number; // of two measured by their lines: what they have to share more than to be joined
  less: string; // how far an end that shares less reaches into the hole, in the words of a finding
  quarter?: true; // a cross, which fits at quarter turns alone
  slides?(male: CatalogConnector, hole: CatalogConnector): "turning" | "straight" | null; // the end slides along the hole when it is pushed, and turns in it as well or does not
  filled?: true; // several holes hold one end together, and one it fills holds it by itself
  room?: number; // round the middle, in which the holder of a ball lies
  warned?: true; // an end that nothing joins is told of when a hole is near
  collar?: number; // the end has a shoulder that stops it at the mouth, and which may lie this far inside
  holds(male: CatalogPart, hole: CatalogPart): Hold; // what holds the movement left between the two ends, by the part of each
}

let read: Map<ConnectorType, Map<ConnectorType, JointRule>> | undefined;

// The kit's rules by the type of either end, then by that of the other, in the order of its table.
function rulesOf(type: ConnectorType): ReadonlyMap<ConnectorType, JointRule> | undefined {
  if (read === undefined) {
    read = new Map();
    for (const rule of kit().joints) for (const [own, other] of [rule.ends, [rule.ends[1], rule.ends[0]]] as const) {
      if (!read.has(own)) read.set(own, new Map());
      read.get(own)!.set(other, rule);
    }
  }
  return read.get(type);
}

// The movement a rule leaves between two connectors of its types, or null for two that do not mate.
function leftBy(rule: JointRule, a: Mate, b: Mate): JointKind | null {
  if (!rule.fits) return rule.leaves;
  if (a.gender === b.gender) return null;
  return a.gender === "M" ? rule.fits(a, b) : rule.fits(b, a);
}

// The rule by which two connectors mate, whichever is named first, or null for two that do not.
export function ruleOf(a: Mate, b: Mate): JointRule | null {
  const rule = rulesOf(a.type)?.get(b.type);
  return rule && leftBy(rule, a, b) !== null ? rule : null;
}

// The joint two connectors form, or null for two that do not mate.
export function jointOf(a: Mate, b: Mate): JointKind | null {
  const rule = rulesOf(a.type)?.get(b.type);
  return rule ? leftBy(rule, a, b) : null;
}

export const canMate = (a: Mate, b: Mate): boolean => jointOf(a, b) !== null;

// Whether two connectors form a joint about one common middle, which holds at any angle between them.
export const isCentred = (a: Mate, b: Mate): boolean => ruleOf(a, b)?.seat === "middle";

// Whether any connector there could be mates with this one: whether its counterpart does, which has the same sections and group.
export const isMatable = (c: Mate): boolean => matesOf(c.type).some((type) => canMate(c, { ...c, type, gender: c.gender === "M" ? "F" : "M" }));

// Whether a connector is the end of a shaft or a hole for one.
const onShaft = (c: Mate): boolean => kit().shafts.ends.includes(c.type);
export const isShaftEnd = (c: Mate): boolean => c.gender === "M" && onShaft(c);
export const isBore = (c: Mate): boolean => c.gender === "F" && onShaft(c);

// Whether a type is a rod's, or that of a hole which holds a rod rigidly and so turns with it.
export function turnsWithRod(type: ConnectorType): boolean {
  const { rod } = kit().shafts;
  return type === rod || rulesOf(rod)?.get(type)?.leaves === "rigid";
}

// The types a type can mate with.
export const matesOf = (t: ConnectorType): ConnectorType[] => [...(rulesOf(t)?.keys() ?? [])];
