// A round belt in the grooves of two pulleys on parallel shafts: both turn as its straight run moves, the same way, or against each other where it is crossed, and it slips when what it turns is held fast.
import type { CatalogPart } from "@brickineer/engine/catalog/types.ts";
import { loadCatalog, usable } from "@brickineer/engine/catalog/load.ts";
import { PLAIN, rolling } from "@brickineer/engine/checks/mechanism/kind.ts";
import type { MotionKind, Wheel } from "@brickineer/engine/checks/mechanism/kind.ts";
import type { Finding } from "@brickineer/engine/checks/report.ts";
import { nameOf, refOf } from "@brickineer/engine/checks/view.ts";
import type { BentView, ModelView } from "@brickineer/engine/checks/view.ts";
import { worldPoint } from "@brickineer/engine/dsl/placement.ts";
import { known } from "@brickineer/engine/knowledge/load.ts";
import { LDU_MM, length, mulVec, subVec } from "@brickineer/engine/math.ts";
import { num } from "@brickineer/engine/sketch/facts.ts";
import { inStuds } from "@brickineer/engine/sketch/units.ts";
import { OVERRIDES } from "../parts/behaviour.ts";
import { BELTS, grooveOf, loopRound } from "../parts/flexible.ts";
import { sharedRun } from "./chain.ts";

const STRETCH = 4 / 3; // of its own length, up to which a belt is stretched without a warning
const CLOSE = 0.01; // LDU to which a distance that fits is found

interface Belt {
  belt: BentView;
  a: Wheel; // each at the middle of the belt in its groove
  b: Wheel;
  apart: number; // LDU between their shafts
}

const beltsIn = (view: ModelView): Belt[] => view.bent.filter((s) => Object.hasOwn(BELTS, s.part)).map((belt) => {
  const [a, b] = belt.ends.map((e): Wheel => {
    const part = view.part(e.part);
    const { at, axis, radius } = grooveOf({ id: part.part })!;
    const centre = worldPoint(part, at);
    return { part, line: { point: centre, axis: mulVec(part.rotation, axis) }, centre, radius: radius + BELTS[belt.part].thick / 2 };
  });
  return { belt, a, b, apart: length(subVec(b.centre, a.centre)) };
});

// The length of a belt's inside, LDU, which lies on the bottom of the grooves: the shortest it is at rest by its sources, below which it hangs loose, and the longest that the longest of them stretches to.
function insideOf(id: string): [least: number, most: number] {
  const { low, high } = known(`belt-${id}-inside`)!;
  return [(Math.PI * low * 10) / LDU_MM, (STRETCH * Math.PI * high * 10) / LDU_MM];
}

// The distance of two shafts, LDU, `least` or more, at which a loop round the bottoms of these two grooves is so long; null where it is longer at every one.
function apartFor(a: number, b: number, crossed: boolean, long: number, least = a + b): number | null {
  let [low, high] = [least, long];
  const at = (apart: number): number => loopRound(a, b, apart + CLOSE, crossed)!.long;
  if (at(low) > long) return null;
  while (high - low > CLOSE) {
    const middle = (low + high) / 2;
    if (at(middle) > long) high = middle;
    else low = middle;
  }
  return low;
}

// The belts a design may state: those the catalog holds.
const stated = (): string[] => Object.keys(BELTS).filter((id) => {
  const part = loadCatalog().get(id);
  return part !== undefined && usable(part);
});

const bottoms = ({ a, b }: Belt): [number, number] => [grooveOf({ id: a.part.part })!.radius, grooveOf({ id: b.part.part })!.radius];

function lengthFinding(own: Belt): Finding[] {
  const { belt: { part, crossed = false }, a, b, apart } = own;
  const [first, second] = bottoms(own);
  const way = loopRound(first, second, apart, crossed)!.long;
  const [least, most] = insideOf(part);
  if (way >= least && way <= most) return [];
  const loose = way < least;
  const fits = loose ? apartFor(first, second, crossed, least, crossed ? first + second : Math.abs(first - second)) : apartFor(first, second, crossed, most);
  const others = stated().filter((id) => insideOf(id)[0] <= way && way <= insideOf(id)[1]);
  const mm = (ldu: number): string => (ldu * LDU_MM).toFixed(0);
  const [one, other] = [a.part, b.part];
  return [{
    severity: loose ? "error" : "warning", code: "belt-length",
    message: `belt ${part} has ${mm(way)} mm to go round ${nameOf(one)} and ${nameOf(other)}, ${inStuds(apart)} apart, ${loose ? `less than its own ${mm(least)}, so it hangs loose` : `and reaches ${mm(most)} when it is stretched by a third`}`,
    parts: [one, other].map(refOf),
    fix: [
      fits === null ? `It fits these two at no distance${others.length > 0 ? "" : ": take smaller pulleys, or gears or a chain"}.` : `Set their shafts ${inStuds(fits)} apart or ${loose ? "more" : "less"}.`,
      ...(others.length > 0 ? [`At this distance ${others.join(" or ")} fits.`] : []),
    ].join(" "),
  }];
}

const PULLEYS = Object.keys(OVERRIDES).filter((id) => grooveOf({ id })).sort((a, b) => grooveOf({ id: a })!.radius - grooveOf({ id: b })!.radius); // the smallest first
const PAIRS = PULLEYS.flatMap((a, n) => PULLEYS.slice(n).map((b) => [a, b, a === b ? `two ${a}` : `${a} and ${b}`]));

// Which pulleys belts go round without being stretched by more than a third, and how far apart these may stand.
function reachText(belts: string[]): string {
  const reaches = belts.map((id) => ({ id, pairs: PAIRS.flatMap(([a, b, words]) => {
    const reach = apartFor(grooveOf({ id: a })!.radius, grooveOf({ id: b })!.radius, false, insideOf(id)[1]);
    return reach === null ? [] : [`${words} up to ${inStuds(reach)} apart`];
  }) }));
  const short = reaches.filter((r) => r.pairs.length === 0).map((r) => r.id);
  return [
    ...reaches.filter((r) => r.pairs.length > 0).map(({ id, pairs }) => `${id} goes round ${pairs.join(" and ")}, any other two stretch it by more than a third`),
    ...(short.length > 0 ? [`${short.join(" and ")} ${short.length > 1 ? "are" : "is"} too short for any two`] : []),
  ].join("; ");
}

// Told only where the catalog holds a belt.
function saysOf({ id }: CatalogPart): string[] {
  const belts = stated();
  if (belts.length === 0 || !(grooveOf({ id }) || belts.includes(id))) return [];
  const longest = belts.at(-1)!;
  const [small, large] = [PULLEYS[0], PULLEYS.at(-1)!];
  const radius = (pulley: string): number => grooveOf({ id: pulley })!.radius + BELTS[longest].thick / 2;
  return [`A belt turns pulley ${PULLEYS.join(" or ")} by another in its plane: \`s.string([[driver, "axlehole0"]], { to: driven, of: "${longest}" })\`; \`crossed: true\` turns it the other way. ${small} turns ${large} at ${num(radius(large) / radius(small))}:1. ${reachText(belts)}. It slips at a stop. The check cannot say what force it carries: keep heavy loads behind gears.`];
}

export const BELT: MotionKind = {
  name: "belt",
  couplings: (view) => beltsIn(view).map(({ belt, a, b }) => {
    const parts = [a.part.id, b.part.id];
    return { ...PLAIN, kind: "belt", parts, shafts: parts, terms: (belt.crossed ? rolling : sharedRun)(a, b), slips: [belt.id] };
  }),
  misfits: (view) => beltsIn(view).flatMap(lengthFinding),
  says: saysOf,
};
