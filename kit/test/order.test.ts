// The lines of an order: from every piece of a model, from what models lack, and what becomes of those the shop has not.
import { test } from "node:test";
import assert from "node:assert/strict";
import { getPart, loadCatalog, usable } from "../../engine/src/catalog/load.ts";
import type { CatalogPart } from "../../engine/src/catalog/types.ts";
import { bomOf } from "../../engine/src/checks/inventory.ts";
import type { Model } from "../../engine/src/dsl/model.ts";
import { missingOf, piecesOf, settle, wholeOf } from "../../engine/src/order/list.ts";
import type { Piece, Want } from "../../engine/src/order/list.ts";
import type { ShopReason } from "../../engine/src/library/contract.ts";
import { combine } from "../../engine/src/shortfall/page.ts";
import { rect, Sketch } from "../../engine/src/sketch/sketch.ts";
import { air } from "../../test/fixtures/rigs/air.ts";
import { belt } from "../../test/fixtures/rigs/belt.ts";
import { inWorkspace, playShop, THERE } from "../../test/fixtures/shop.ts";
import type { Played } from "../../test/fixtures/shop.ts";
import { smallModels } from "../../test/fixtures/small-models.ts";
import { NO_GEOMETRY } from "../../test/fixtures/workspace.ts";
import { colourFrom } from "../looks/colours.ts";
import { categoryOf } from "../parts/category.ts";

const sum = (ns: number[]): number => ns.reduce((a, b) => a + b, 0);
const lines = (wants: Want[]): [string, number, number][] => wants.map((w) => [w.part, w.colour, w.count]);

test("the lines of a whole model and what is left out are its pieces, no motor and no old grey among the lines", { skip: NO_GEOMETRY }, async () => {
  let motors = 0;
  for (const [name, module] of (await smallModels()).filter(([name]) => name !== "rolling-chassis")) { // its wheels are listed as rims and tyres
    const model = module.default();
    const pieces = piecesOf(name, model);
    const { wants, left } = wholeOf(pieces);
    const bom = bomOf(model);
    const needed = Object.fromEntries([...Map.groupBy(pieces, (p) => p.part)].map(([part, own]) => [part, own.length]).sort());
    const listed = Object.fromEntries([...Map.groupBy([...wants, ...left], (w) => w.part)].map(([part, own]) => [part, sum(own.map((w) => w.count))]).sort());
    assert.deepEqual(listed, needed, name);
    assert.equal(sum(bom.map((l) => l.needed)), pieces.length, name);
    assert.ok(left.every((l) => categoryOf(getPart(l.part).name) === "motors") && !wants.some((w) => categoryOf(getPart(w.part).name) === "motors"));
    motors += left.length;
    assert.ok(!wants.some((w) => w.colour === 7 || w.colour === 8));
    assert.equal(new Set(wants.map((w) => `${w.part}:${w.colour}`)).size, wants.length);
    const first = wants.map((w) => pieces.indexOf(w.pieces[0]));
    assert.deepEqual(first, first.toSorted((a, b) => a - b), "in the order of building");
  }
  assert.ok(motors > 0);
});

test("a belt is ordered by its number, and a motor and a hose cut to length are not", { skip: NO_GEOMETRY }, () => {
  const { wants, left } = wholeOf(piecesOf("belt", belt({ motor: true, color: 4 })));
  assert.deepEqual(lines(wants).filter(([part]) => part === "x90"), [["x90", 4, 1]]);
  assert.deepEqual(left, [{ part: "58120c01", count: 1 }]);
  assert.deepEqual(wholeOf(piecesOf("air", air())).left, [{ part: "5102", count: 3 }]);
});

// Sills in any colour, a roof in the body's and a ridge in the accent's.
const shed = (sills: number): Model => {
  const s = new Sketch("shed", { buy: true, scheme: { body: 14, frame: 72, accent: 4 } });
  s.cover(() => s.layer(rect(0, 0, 4, 2), 3, { kind: "plate", label: "roof", color: "body" }));
  for (let n = 0; n < sills; n += 1) s.brick("3001", [0, 0 + 4 * n], 0, { label: "sill" });
  s.brick("3020", [10, 0], 0, { label: "ridge", color: "accent" });
  s.step("Build it");
  return s.build();
};
const missing = (models: [string, Model][]): Want[] => missingOf(combine(models.map(([name, m]) => ({ name, bom: bomOf(m) }))), models.flatMap(([name, m]) => piecesOf(name, m))).wants;

test("what two models lack is one list, a part wanted in any colour in the one most of its pieces have", { skip: NO_GEOMETRY }, () => inWorkspace(["3001,5,Red,Brick 2 x 4,1,counted"], () => {
  const list = missing([["shed", shed(3)], ["barn", shed(1)]]);
  const sill = list.find((w) => w.part === "3001")!;
  assert.deepEqual([sill.count, sill.any], [3, true]);
  assert.deepEqual([...new Set(sill.pieces.map((p) => p.model))], ["shed", "barn"]);
  const own = list.filter((w) => !w.any);
  assert.deepEqual(own.map((w) => [w.colour, [...new Set(w.pieces.map((p) => p.role))]]).sort(), [[14, ["body"]], [4, ["accent"]]]);
  assert.ok(own.every((w) => w.count === w.pieces.length && w.pieces.every((p) => p.step >= 0 && p.label !== null)));

  const drawn = (...colours: number[]): number => missingOf([{ part: "3001", countedAs: "3001", colour: null, shortfall: 1 }], colours.map((c) => piece("3001", c, true))).wants[0].colour;
  assert.deepEqual([drawn(4, 1, 1), drawn(4, 1, 4), drawn(4, 1), drawn(4, 7, 71)], [1, 4, 1, 71], "the lower code of equals, and an old grey as the new one");
}));

const piece = (part: string, colour: number, any = false): Piece => ({ model: "m", part, colour, step: 0, label: null, role: null, any });
const want = (part: string, colour: number, count: number, any = false): Want => ({ part, colour, count, any, pieces: Array.from({ length: count }, () => piece(part, colour, any)) });
const known = (parts: Record<string, unknown>[]): void => void Object.assign(parts.find((p) => p.id === "3020")!, { colours: { source: "x", in: [[7, 9], [4, 5], [14, 3], [8, 2], [15, 1], [9999, 1]] } });
const only = (p: Played, has: Record<string, number>, reason: ShopReason = "out_of_stock"): Played => {
  p.stock = ({ part, colour, count }) => {
    const there = has[`${part}:${colour}`] ?? 0;
    return there >= count ? THERE : reason === "out_of_stock" ? { available: false, reason, stock: there } : { available: false, reason };
  };
  return p;
};
const asked = (p: Played): string[][] => p.calls.map((c) => (JSON.parse(c.body) as { lines: { part: string; colour: number; count: number }[] }).lines.map((l) => `${l.part}:${l.colour}:${l.count}`));

test("a part wanted in any colour takes the first other one the shop has enough of, beside what the list wants there", () => inWorkspace([], async () => {
  const free = only(playShop(), { "3020:4": 9, "3020:14": 9 });
  const first = await settle([want("3020", 1, 6, true)], "CH", "m", free.shop);
  assert.deepEqual([first.lines, first.lacks], [[{ part: "3020", colour: 4, count: 6 }], []]);
  assert.deepEqual(asked(free), [["3020:1:6"], ["3020:71:6", "3020:4:6", "3020:14:6", "3020:72:6", "3020:15:6"], ["3020:4:6"]], "old greys as new ones, and no colour without a number");

  // Red is on the list already: 4 and 6 are more than the 9 there are, so it is yellow.
  const beside = only(playShop(), { "3020:4": 9, "3020:14": 9 });
  const both = await settle([want("3020", 4, 4), want("3020", 1, 6, true)], "CH", "m", beside.shop);
  assert.deepEqual(both.lines, [{ part: "3020", colour: 4, count: 4 }, { part: "3020", colour: 14, count: 6 }]);
  // With 10 of them the two are one line.
  const joined = await settle([want("3020", 4, 4), want("3020", 1, 6, true)], "CH", "m", only(playShop(), { "3020:4": 10 }).shop);
  assert.deepEqual([joined.lines, joined.check.total], [[{ part: "3020", colour: 4, count: 10 }], 600]);
}, known));

test("a part wanted in its own colour stays a gap, with the colours that have all it lacks", () => inWorkspace([], async () => {
  const p = only(playShop(), { "3020:1": 2, "3020:4": 3, "3020:14": 4, "3001:4": 1 });
  const { lines: sent, lacks } = await settle([want("3020", 1, 6), want("3001", 4, 1)], "CH", "m", p.shop);
  assert.deepEqual(sent, [{ part: "3020", colour: 1, count: 2 }, { part: "3001", colour: 4, count: 1 }]);
  assert.deepEqual(lacks.map(({ want: w, ...l }) => [w.part, l]), [["3020", { count: 4, reason: "out_of_stock", stock: 2, otherColours: [14], allAsked: true }]]);
}, known));

test("the lines of a call are shared evenly between the gaps, and one whose colours were not all asked says so", () => inWorkspace([], async () => {
  const parts = [...loadCatalog().values()].filter(usable).slice(0, 25).map((p) => p.id);
  const p = playShop();
  p.stock = ({ part, colour }) => (colour === 4 && part !== parts[0] ? { available: false, reason: "not_in_this_colour" } : THERE);
  const { lacks } = await settle(parts.map((part) => want(part, 4, 1)), "CH", "m", p.shop);
  assert.deepEqual(asked(p).map((l) => l.length), [25, 500, 1]);
  assert.deepEqual([...new Set(lacks.slice(0, 22).map((l) => l.otherColours.length))].sort(), [22, 23]);
  assert.deepEqual(lacks.slice(22).map((l) => l.otherColours.length), [2, 0], "one with two other colours, and one of which the catalog names none");
  assert.deepEqual(lacks.map((l) => l.allAsked), Array.from({ length: 24 }, (_, i) => i === 22));
}, (parts) => {
  const codes = Array.from({ length: 400 }, (_, code) => code).filter((code) => colourFrom.code(code) !== null && colourFrom.code(code)!.countsAs === undefined).slice(0, 40);
  for (const [i, p] of (parts as unknown as CatalogPart[]).filter(usable).slice(0, 25).entries()) Object.assign(p, i === 24 ? { colours: undefined, verification: { ...p.verification, seen: undefined } } : { colours: { source: "x", in: (i === 23 ? codes.slice(0, 2) : codes).map((c) => [c, 1]) } });
}));

test("a colour the shop has no number for is a gap that is never asked for", () => inWorkspace([], async () => {
  const p = only(playShop(), { "3020:4": 5, "3001:4": 1 });
  const { lacks } = await settle([want("3020", 9999, 5), want("3001", 4, 1)], "CH", "m", p.shop);
  assert.deepEqual(lacks.map((l) => [l.want.colour, l.reason, l.otherColours]), [[9999, "not_in_this_colour", [4]]]);
  assert.ok(!asked(p).flat().some((l) => l.includes(":9999:")));
}, known));

test("more than 500 lines are refused before the shop is asked", () => {
  const many = Array.from({ length: 501 }, (_, n) => piece("3020", 10_000 + n));
  assert.throws(() => wholeOf(many), /the list has 501 parts by colour, and the shop takes at most 500/);
});
