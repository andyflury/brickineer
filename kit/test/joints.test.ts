// The kinds of connection: which two ends mate, how deep they have to sit and what holds them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CONNECTOR_TYPES } from "../../engine/src/catalog/connectors.ts";
import { getPart } from "../../engine/src/catalog/load.ts";
import type { CatalogConnector, ConnectorType } from "../../engine/src/catalog/types.ts";
import { canMate, isMatable, jointOf, ruleOf } from "../../engine/src/dsl/compat.ts";
import type { Hold, JointKind } from "../../engine/src/dsl/compat.ts";

const MALE = ["pin", "axle", "stud", "bar", "ball", "towball", "cv-ball", "spindle"];

// An end of a type and a length, by itself in no group and of one round step.
const end = (type: ConnectorType, length: number, more: Partial<CatalogConnector> = {}): CatalogConnector => ({
  name: type, type, base: [0, 0, 0], mid: [0, 0, length / 2], axis: [0, 0, 1], ref: [1, 0, 0], length, gender: MALE.includes(type) ? "M" : "F", through: true, secs: `R 6 ${length}`, group: null, source: "test", ...more,
});
const shaft = { gender: "M", group: "pneuCyl" } as const;

interface Row {
  male: CatalogConnector;
  hole: CatalogConnector;
  joint: JointKind;
  deep: number; // LDU
  joined: number | null; // LDU; null for two that are joined where their bases or middles meet
  hold: Hold;
  rubs: Hold; // where the part of the male end is a friction pin
}

const ROWS: Row[] = [
  { male: end("pin", 20), hole: end("pin-hole", 16), joint: "rotary", deep: 12, joined: 8, hold: "free", rubs: "friction" },
  { male: end("axle", 80), hole: end("pin-hole", 20), joint: "rotary", deep: 15, joined: 10, hold: "free", rubs: "free" },
  { male: end("axle", 80), hole: end("axle-hole", 60), joint: "rigid", deep: 45, joined: 19.5, hold: "fit", rubs: "fit" },
  { male: end("stud", 4), hole: end("anti-stud", 8), joint: "rigid", deep: 3, joined: null, hold: "free", rubs: "free" },
  { male: end("stud", 4), hole: end("pin-hole", 20), joint: "rotary", deep: 3, joined: 2, hold: "free", rubs: "free" },
  { male: end("bar", 40), hole: end("bar-hole", 20), joint: "rotary", deep: 15, joined: 10, hold: "free", rubs: "free" },
  { male: end("bar", 40), hole: end("clip", 8), joint: "rotary", deep: 6, joined: 4, hold: "free", rubs: "free" },
  { male: end("bar", 12), hole: end("notch", 16), joint: "rotary", deep: 9, joined: 6, hold: "free", rubs: "free" },
  { male: end("ball", 16), hole: end("socket", 12), joint: "ball", deep: 9, joined: null, hold: "free", rubs: "free" },
  { male: end("towball", 16), hole: end("towball-socket", 8), joint: "ball", deep: 6, joined: null, hold: "free", rubs: "free" },
  { male: end("cv-ball", 20), hole: end("cv-cup", 20), joint: "cv", deep: 15, joined: null, hold: "free", rubs: "free" },
  { male: end("spindle", 20), hole: end("axle-hole", 40), joint: "rotary", deep: 15, joined: 10, hold: "free", rubs: "free" },
  { male: end("other-cyl", 60, shaft), hole: end("other-cyl", 40, { group: "pneuCyl" }), joint: "rotary", deep: 30, joined: 20, hold: "free", rubs: "free" },
];

test("every pair of the table joins as deep and as firmly as its row here says", () => {
  const [beam, friction] = [getPart("32524"), getPart("2780")];
  for (const { male, hole, joint, deep, joined, hold, rubs } of ROWS) {
    const pair = `${male.type} in ${hole.type}`;
    const rule = ruleOf(male, hole);
    assert.ok(rule, `${pair} mates`);
    assert.equal(ruleOf(hole, male), rule, `${pair}, the hole named first`);
    assert.deepEqual([jointOf(male, hole), jointOf(hole, male)], [joint, joint], pair);
    assert.equal(Number(rule.deep(male, hole).toFixed(6)), deep, `${pair}: how deep`);
    assert.equal(rule.seat === "line" ? rule.joined(male, hole) : null, joined, `${pair}: from where on it is joined`);
    assert.deepEqual([rule.holds(beam, beam), rule.holds(beam, friction), rule.holds(friction, beam)], [hold, hold, rubs], `${pair}: what holds it`);
  }
  const cross = ruleOf(end("axle", 20), end("axle-hole", 20))!;
  assert.equal(cross.joined(end("axle", 20), end("axle-hole", 20)), 10, "a short axle is joined by half of it");
  const [cylinder, piston] = [end("other-cyl", 40, { group: "pneuCyl" }), end("other-cyl", 60, shaft)];
  const slides = (male: CatalogConnector, hole: CatalogConnector): string | null => ruleOf(male, hole)!.slides?.(male, hole) ?? null;
  assert.deepEqual([slides(end("axle", 80), end("pin-hole", 20)), slides(end("pin", 20), end("pin-hole", 20)), slides(piston, cylinder), slides(piston, { ...cylinder, through: false })], ["turning", null, "straight", null]);
});

test("two ends the table lacks do not mate, whichever is named first", () => {
  const listed = new Set(ROWS.flatMap(({ male, hole }) => [`${male.type} ${hole.type}`, `${hole.type} ${male.type}`]));
  const mating: string[] = [];
  for (const a of CONNECTOR_TYPES) for (const b of CONNECTOR_TYPES) {
    const [one, other] = [end(a, 20, { gender: "M", group: "g" }), end(b, 20, { gender: "F", group: "g" })];
    if (ruleOf(one, other) !== null) mating.push(`${a} ${b}`);
    assert.equal(canMate(one, other), ruleOf(one, other) !== null, `${a} and ${b}`);
  }
  assert.deepEqual(mating.sort(), [...listed].sort());

  const steps = { secs: "R 8 4 R 6 16" };
  const none: [string, CatalogConnector, CatalogConnector][] = [
    ["the halves of joints of two sizes", end("cv-ball", 20, { group: "cv6" }), end("cv-cup", 20, { group: "cv8" })],
    ["cylinders of two groups", end("other-cyl", 60, shaft), end("other-cyl", 40, { group: "techEngine" })],
    ["cylinders of one step in no group", end("other-cyl", 60, { gender: "M" }), end("other-cyl", 40)],
    ["cylinders whose steps differ by more than 0.3", end("other-cyl", 60, { gender: "M", secs: "R 8.4 4 R 6 16" }), end("other-cyl", 40, steps)],
    ["two shafts of one group", end("other-cyl", 60, shaft), end("other-cyl", 60, shaft)],
  ];
  for (const [what, a, b] of none) assert.deepEqual([ruleOf(a, b), ruleOf(b, a)], [null, null], what);
  assert.ok(ruleOf(end("other-cyl", 60, { gender: "M", ...steps }), end("other-cyl", 40, steps)), "steps that follow each other");
  assert.deepEqual([end("finger", 10), end("generic", 10), end("other-cyl", 40), end("other-cyl", 40, steps), end("cv-cup", 20, { group: "cv8" })].map(isMatable), [false, false, false, true, true]);
});
