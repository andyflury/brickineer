import { test } from "node:test";
import assert from "node:assert/strict";
import { CATEGORIES, categoryOf } from "../parts/category.ts";
import type { Category } from "../parts/category.ts";
import { MOTOR_IDS } from "../parts/motors.ts";
import { loadCatalog } from "../../engine/src/catalog/load.ts";
import { fixtureSnapshot } from "../../test/fixtures/workspace.ts";

const names = new Map(fixtureSnapshot().parts.map((p) => [p.id, p.name]));
const categoryOfPart = (id: string): Category => categoryOf(names.get(id)!);

test("every part of the library is in one of twelve categories, 53 of them in Other", () => {
  const counts = Object.fromEntries(CATEGORIES.map((c) => [c, 0]));
  for (const name of names.values()) counts[categoryOf(name)]++;
  const other = [...names].filter(([, name]) => categoryOf(name) === "other").map(([id, name]) => `${id} ${name}`);
  assert.deepEqual(counts, { beams: 62, axles: 24, pins: 82, gears: 81, steering: 54, wheels: 39, motors: 23, pneumatics: 26, panels: 78, bricks: 99, plates: 171, other: 53 }, `${JSON.stringify(counts)}; in Other:\n${other.join("\n")}`);
});

test("twenty parts whose names leave the category open have the one they belong in", () => {
  const seen: [Category, string[]][] = [
    ["beams", ["32310", "32311", "33299", "39370", "79768"]],
    ["pins", ["x346"]],
    ["gears", ["2851", "61069", "61510", "3736", "4185", "4185c01", "35442"]],
    ["steering", ["15460", "46490c01", "65416"]],
    ["pneumatics", ["61927c01", "75c04"]],
    ["panels", ["23950"]],
    ["other", ["44374"]],
  ];
  const expected = seen.flatMap(([category, ids]) => ids.map((id) => [id, category]));
  assert.equal(expected.length, 20);
  assert.deepEqual(expected.map(([id]) => [id, categoryOfPart(id)]), expected);
});

test("every catalog part named a motor counts as a motor", () => {
  const motors = [...loadCatalog().values()].filter((p) => /\bmotor\b/i.test(p.name)).map((p) => p.id).sort();
  assert.deepEqual(motors, ["12787c01", "21980", "54675c02", "58120c01", "58121c01", "71427c01", "99498c01", "99499c01", "bb0959c01", "bb0960c01"]);
  assert.deepEqual(motors.filter((id) => !MOTOR_IDS.includes(id)), []);
});

test("the fan of a jet engine is no gear", () => {
  assert.equal(categoryOf("Jet Engine Fan with 10 Blades and Technic Pin"), "other"); // x577
});

test("a part is sorted by what it is, not by its print", () => {
  assert.match(names.get("32523pb11")!, /gear/i);
  assert.equal(categoryOfPart("32523pb11"), "beams");
});
