// The parts that are bent to run between two others: the round rubber belts and the air hose. A designer states one as a string of it.
import type { CatalogConnector, CatalogPart } from "@brickineer/engine/catalog/types.ts";
import type { FlexibleEnd, FlexiblePart } from "@brickineer/engine/kit.ts";
import { addVec, cross, dot, length, PARALLEL, scaleVec, subVec, unit } from "@brickineer/engine/math.ts";
import type { Vec3 } from "@brickineer/engine/math.ts";
import { inStuds } from "@brickineer/engine/sketch/units.ts";
import { OVERRIDES } from "./behaviour.ts";

// How thick the band of each round belt is, LDU, measured on the LDraw mesh of 85543, 85545 and 85546. How wide a belt is, is a fact, `belt-<part>-inside`.
export const BELTS: Record<string, { thick: number }> = { x71: { thick: 4.25 }, x89: { thick: 4 }, x90: { thick: 3.75 } };

const STEP = Math.PI / 12; // radians between two points of a belt on its pulley
const FLAT = 1; // LDU by which two grooves may lie out of one plane
const STUB = 20; // LDU a hose runs straight out of what it is pushed on

// The way of a loop round two circles whose middles lie `apart`: the angle, from the line to the other, at which its runs leave the first, and its length. Null where the circles leave no run between them.
export function loopRound(a: number, b: number, apart: number, crossed: boolean): { leaves: number; long: number } | null {
  const across = crossed ? a + b : a - b;
  if (apart <= Math.abs(across)) return null;
  const leaves = Math.acos(across / apart);
  return { leaves, long: 2 * Math.sqrt(apart ** 2 - across ** 2) + 2 * (a * (Math.PI - leaves) + b * (crossed ? Math.PI - leaves : leaves)) };
}

export const grooveOf = ({ id }: Pick<CatalogPart, "id">) => OVERRIDES[id]?.groove;

function roundPulleys(thick: number, from: FlexibleEnd, to: FlexibleEnd, { through, crossed }: { through: Vec3[]; crossed: boolean }): ReturnType<FlexiblePart["way"]> {
  if (through.length > 0) return { wrong: "a belt runs straight from one pulley to the other", fix: "Leave out the points between the two." };
  const [a, b] = [from, to].map(({ part, point, way }) => {
    const { at, axis, radius } = grooveOf(part)!;
    return { middle: point(at), axis: way(axis), radius: radius + thick / 2 };
  });
  const between = subVec(b.middle, a.middle);
  const beside = Math.abs(dot(between, a.axis));
  if (Math.abs(dot(a.axis, b.axis)) < PARALLEL) return { wrong: "the shafts of its two pulleys are not parallel", fix: "Give both pulleys the same axis." };
  if (beside > FLAT) return { wrong: `the grooves of its two pulleys lie ${inStuds(beside)} beside each other`, fix: "Move one pulley along its shaft until both grooves lie in one plane." };
  const loop = loopRound(a.radius, b.radius, length(between), crossed);
  if (!loop) return { wrong: "its two pulleys leave no straight run between them", fix: "Move their shafts apart." };
  const u = unit(between);
  const w = cross(a.axis, u);
  const on = (c: typeof a, angle: number): Vec3 => addVec(c.middle, scaleVec(addVec(scaleVec(u, Math.cos(angle)), scaleVec(w, Math.sin(angle))), c.radius));
  const arc = (c: typeof a, start: number, end: number): Vec3[] => {
    const steps = Math.ceil(Math.abs(end - start) / STEP);
    return Array.from({ length: steps + 1 }, (_, k) => on(c, start + ((end - start) * k) / steps));
  };
  const { leaves } = loop;
  const far = crossed ? leaves - Math.PI : leaves; // where the first run meets the second pulley
  return { points: [on(a, leaves), ...arc(b, far, -far), ...arc(a, -leaves, leaves - 2 * Math.PI)], closed: true };
}

const belt = ({ thick }: { thick: number }): FlexiblePart => ({
  ends: (part, c) => {
    const groove = grooveOf(part);
    return groove !== undefined && c.type === "axle-hole" && length(cross(subVec(c.mid, groove.at), groove.axis)) < FLAT;
  },
  takes: `A belt runs round two pulleys with a groove, ${Object.keys(OVERRIDES).filter((id) => OVERRIDES[id].groove).join(" and ")}, each named by the hole on its shaft: [pulley, "axlehole0"].`,
  way: (from, to, by) => roundPulleys(thick, from, to, by),
});

export const HOSE = "5102";

// The connectors of a pneumatic part on which a hose is pushed.
export function takesHose({ id }: Pick<CatalogPart, "id">, { name, type }: CatalogConnector): boolean {
  const air = OVERRIDES[id]?.air;
  if (!air) return false;
  if ("ports" in air) return air.ports.includes(name);
  return "valve" in air ? [air.valve.inlet, ...air.valve.outlets].includes(name) : type === "bar";
}

const hose: FlexiblePart = {
  name: { en: "Pneumatic hose", de: "Luftschlauch" },
  cut: true,
  ends: takesHose,
  takes: "A hose runs between the ports of cylinders, switches, pumps, tanks and T-pieces, each named: [part, \"bar0\"]. `lookup part` shows them.",
  way: (from, to, { through }) => {
    const [first, last] = [from, to].map(({ connector, point, way }) => [point(connector.mid), addVec(point(connector.mid), scaleVec(way(connector.axis), STUB))]);
    return { points: [...first, ...through, ...last.toReversed()], closed: false };
  },
};

export const FLEXIBLE: Record<string, FlexiblePart> = { ...Object.fromEntries(Object.entries(BELTS).map(([id, size]) => [id, belt(size)])), [HOSE]: hose };
