// A wheel with its tyre in an order: the shop gets the rim and the tyre, the family and the model keep the wheel.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { catalogPart, loadCatalog } from "../../engine/src/catalog/load.ts";
import type { CatalogPart } from "../../engine/src/catalog/types.ts";
import { piecesOf } from "../../engine/src/catalog/pieces.ts";
import { partLdrawText, toMpd } from "../../engine/src/dsl/ldraw-output.ts";
import { Model } from "../../engine/src/dsl/model.ts";
import { mergeInventory } from "../../engine/src/inventory/merge.ts";
import { parseLots, rebuildInventory } from "../../engine/src/inventory/rebuild.ts";
import { stockLots } from "../../engine/src/inventory/stock.ts";
import type { ShopCheckLine } from "../../engine/src/library/contract.ts";
import { IDENTITY } from "../../engine/src/math.ts";
import { recordArrival } from "../../engine/src/order/arrival.ts";
import { settle, wholeOf } from "../../engine/src/order/list.ts";
import type { Piece } from "../../engine/src/order/list.ts";
import { readOrders, writeOrders } from "../../engine/src/order/orders.ts";
import { askParts, prepareOrder } from "../../engine/src/order/prepare.ts";
import type { PreparedOrder } from "../../engine/src/order/prepare.ts";
import { sendOrder } from "../../engine/src/order/send.ts";
import { rimAndTyre } from "../../engine/src/order/wheels.ts";
import { meshOfBody } from "../../engine/src/play/shape/solid.ts";
import { drawable } from "../../engine/src/render/render.ts";
import { viewerData } from "../../engine/src/viewer/build.ts";
import { inWorkspace, LATER, playShop, record, THERE, writeModel } from "../../test/fixtures/shop.ts";
import type { Played } from "../../test/fixtures/shop.ts";
import { NO_GEOMETRY } from "../../test/fixtures/workspace.ts";

const [WHEEL, RIM, TYRE] = ["56145c01", "56145", "44309"];
const GEAR = "32198";
const only = { skip: NO_GEOMETRY };
const prepare = (p: Played, missing = false): Promise<PreparedOrder> => prepareOrder(["cart"], { country: "CH", missing, again: false }, p.shop);
const kinds = (lines: { part: string; colour: number; count: number }[]): [string, number, number][] => lines.map(({ part, colour, count }) => [part, colour, count]);
const counts = (lines: { part: string; count: number }[]): [string, number][] => lines.map(({ part, count }) => [part, count]);
const lacking = (p: Played, of: Record<string, ShopCheckLine>): Played => {
  p.stock = ({ part, colour, count }) => {
    const answer = of[`${part}:${colour}`] ?? of[part] ?? THERE;
    return !answer.available && answer.stock !== undefined && answer.stock >= count ? THERE : answer;
  };
  return p;
};
const pieces = (part: string, colour: number, count: number, any = false): Piece[] => Array.from({ length: count }, () => ({ model: "m", part, colour, step: 0, label: null, role: null, any }));

test("a wheel is a rim and a tyre by its LDraw files, and no other assembly is taken apart", only, () => {
  // The second time every part has a title that names a tyre, so that the files alone decide.
  for (const over of [{}, { ldrawTitle: "Part with Tyre" }]) {
    const found = [...loadCatalog().values()].flatMap((p) => { const own = rimAndTyre({ ...p, ...over }); return own ? [[p.id, own.rim, own.tyre]] : []; });
    assert.deepEqual(found.sort(), [["3739c01", "3739", "3740"], ["4185c01", "4185", "2815"], ["41896c01", "41896", "41897"], [WHEEL, RIM, TYRE], ["86652c01", "86652", "32019"]]);
  }
  for (const id of ["9244c01", "731c05", "58120c01"]) assert.equal(rimAndTyre(catalogPart(id)), null, id);
  assert.equal(rimAndTyre({ ...catalogPart(WHEEL), ldraw: [TYRE], ldrawTitle: "Tyre 22/ 30 x 30 ZR" }), null, "a tyre by itself");
});

test("a whole model is ordered with rim and tyre as lines of their own, in the bag of their wheel", only, () => inWorkspace([], async (ws) => {
  await writeModel(ws, "cart", { steps: [[[GEAR, 4, 90]], [[WHEEL, 71, 2], [GEAR, 0, 80]], [[WHEEL, 7, 2], [GEAR, 4, 90]]] });
  const p = playShop();
  const { lines, bags, pieces: all, total, gaps, notIncluded } = await prepare(p);
  assert.deepEqual(kinds(lines), [[GEAR, 4, 180], [RIM, 71, 4], [TYRE, 0, 4], [GEAR, 0, 80]]);
  assert.deepEqual([all, bags, total, gaps, notIncluded], [268, [174, 94], 500 + 268 * 10, [], []]);
  assert.deepEqual(lines[1].bags, [{ bag: 1, count: 2 }, { bag: 2, count: 2 }]);
  assert.deepEqual(lines[2].bags, lines[1].bags);
  assert.deepEqual([lines[2].name, /Reifen/.test(lines[1].name)], ["Reifen 22/30 x 30", false]);
  await sendOrder("cart", p.shop);
  const [order] = readOrders();
  assert.deepEqual(order.wheels, [{ part: WHEEL, colour: 71, count: 4, pieces: [{ part: RIM, colour: 71 }, { part: TYRE, colour: 0 }] }]);
  assert.deepEqual(kinds(order.lines), kinds(lines));
  assert.deepEqual(order.steps, [90, 82, 92], "the steps count the pieces of the model");
}));

test("what is missing is counted in wheels, and then taken apart", only, () => inWorkspace([`${WHEEL},86,Light Bluish Gray,Wheel,3,scan`], async (ws) => {
  await writeModel(ws, "cart", { steps: [[[WHEEL, 71, 5]]] });
  assert.deepEqual(kinds((await prepare(playShop(), true)).lines), [[RIM, 71, 2], [TYRE, 0, 2]]);
}));

test("a tyre the shop lacks leaves out its wheels whole", only, () => inWorkspace([], async (ws) => {
  await writeModel(ws, "cart", { steps: [[[WHEEL, 71, 4], [GEAR, 4, 1]]] });
  const none = await prepare(lacking(playShop(), { [TYRE]: { available: false, reason: "not_sold" } }));
  assert.deepEqual(kinds(none.lines), [[GEAR, 4, 1]]);
  assert.deepEqual(none.gaps.map(({ part, count, reason, role, pieces: at, wheel }) => [part, count, reason, role, at, wheel?.part]), [[TYRE, 4, "not_sold", null, [{ model: "cart", labels: [`own ${WHEEL}`], steps: [1] }], WHEEL]]);
  assert.deepEqual(counts(none.notIncluded), [[WHEEL, 4]]);

  const some = await prepare(lacking(playShop(), { [TYRE]: { available: false, reason: "out_of_stock", stock: 3 }, [RIM]: { available: false, reason: "out_of_stock", stock: 1 } }));
  assert.deepEqual(kinds(some.lines), [[RIM, 71, 1], [TYRE, 0, 1], [GEAR, 4, 1]]);
  assert.deepEqual(counts(some.gaps), [[RIM, 3], [TYRE, 1]]);
  assert.deepEqual(counts(some.notIncluded), [[WHEEL, 3]]);
}));

test("a tyre is black wherever it is drawn, and its rim has the colour of the wheel", only, async () => {
  const [RED, BLACK, RUBBER] = [4, 0, 256];
  const LOOSE = "32019";
  const model = Model.fromPlacements("cart", [{ text: "Lay down the wheels", items: [WHEEL, "86652c01", LOOSE].map((id, i) => ({ part: catalogPart(id), color: RED, rotation: IDENTITY, position: [200 * i, 0, 0] })) }]);
  const drawn = (text: string): string[] => [...text.matchAll(/^1 (\d+) .* (\S+)$/gm)].map(([, colour, file]) => `${colour} ${file}`);
  const lines = [`${RED} ${RIM}.dat`, `${RUBBER} ${TYRE}.dat`, `${RED} 86652c01.dat`, `${RUBBER} ${LOOSE}.dat`];
  const mpd = toMpd(model);
  assert.deepEqual(drawn(mpd), lines, "the .mpd");
  assert.deepEqual(model.flat().map((p) => p.color), [RED, RED, BLACK], "what the lists and the order count");
  assert.equal(drawable(mpd.replaceAll(`1 ${RUBBER} `, `1 ${RED} `), "cart.mpd"), mpd, "a file written with the tyres in the colour of the wheel is drawn as one written now");
  assert.deepEqual(drawn(partLdrawText(catalogPart(WHEEL), RED)), lines.slice(0, 2), "the picture of the part");
  const { data } = await viewerData(model, "en", "cart");
  assert.deepEqual(data.shapes.map((x) => x.chunks.map((c) => c.colour).sort()), [[RUBBER, null], [RUBBER, null], [RUBBER]], "the viewer");
  assert.deepEqual([...new Set(meshOfBody(catalogPart(WHEEL), 0).colours)].sort(), [16, RUBBER], "the playable copy");
  // Every part of the catalog that is a tyre with others: its titles are those of its files.
  for (const p of loadCatalog().values()) if (!p.bodies && p.ldraw.length > 1) assert.equal(p.ldrawTitle.split(" + ").length, p.ldraw.length, p.id);
  assert.deepEqual([...loadCatalog().values()].filter((p) => piecesOf(p).some((x) => x.colour === RUBBER)).map((p) => p.id).sort(), [LOOSE, WHEEL]);
});

const withTyre = (parts: Record<string, unknown>[]): void => {
  const own = parts.find((p) => p.id === WHEEL)! as unknown as CatalogPart;
  parts.push({ ...own, id: TYRE, name: "Tyre 43.2 x 22 ZR", nameDe: "Reifen 43 x 22", ldraw: [TYRE], ldrawTitle: "Tyre 22/ 30 x 30 ZR", connectors: [], colours: undefined } as unknown as Record<string, unknown>);
  parts.push({ ...own, id: RIM, name: "Wheel 30.4 x 20", nameDe: "Rad 30 x 20", ldraw: [RIM], ldrawTitle: "Wheel Rim 20 x 30", connectors: [], colours: { source: "x", in: [[71, 9], [4, 2], [15, 1]] } } as unknown as Record<string, unknown>);
};

test("a loose tyre and those of the wheels are one line, and what it is short of are whole wheels", only, () => inWorkspace([], async () => {
  const { wants } = wholeOf([...pieces(TYRE, 0, 1), ...pieces(WHEEL, 71, 4)]);
  const p = playShop();
  const all = await settle(wants, "CH", "m", p.shop);
  assert.deepEqual(kinds(all.lines), [[TYRE, 0, 5], [RIM, 71, 4]]);
  assert.deepEqual(kinds(all.wheels), [[WHEEL, 71, 4]]);
  const few = await settle(wants, "CH", "m", lacking(playShop(), { [TYRE]: { available: false, reason: "out_of_stock", stock: 3 } }).shop);
  assert.deepEqual([kinds(few.lines), few.short], [[[TYRE, 0, 3], [RIM, 71, 2]], [{ part: WHEEL, count: 2 }]]);
}, withTyre));

test("a wheel wanted in any colour takes a rim of another, and the tyre stays black", only, () => inWorkspace([], async () => {
  const { wants } = wholeOf(pieces(WHEEL, 71, 4));
  const rim = wants.find((w) => w.part === RIM)!;
  rim.any = true;
  const found = await settle(wants, "CH", "m", lacking(playShop(), { [`${RIM}:71`]: { available: false, reason: "not_in_this_colour" } }).shop);
  assert.deepEqual([kinds(found.lines), found.lacks, found.short], [[[RIM, 4, 4], [TYRE, 0, 4]], [], []]);
  assert.deepEqual(found.wheels, [{ part: WHEEL, colour: 4, count: 4, pieces: [{ part: RIM, colour: 4 }, { part: TYRE, colour: 0 }] }]);
}, withTyre));

test("the family gets wheels from a paid order and from its arrival, and a tyre that was ordered loose", only, () => inWorkspace([`${WHEEL},86,Light Bluish Gray,Wheel,3,counted`], (ws) => {
  writeOrders([record(1, {
    state: "paid", lines: [{ part: RIM, colour: 71, count: 4 }, { part: TYRE, colour: 0, count: 5 }],
    wheels: [{ part: WHEEL, colour: 71, count: 4, pieces: [{ part: RIM, colour: 71 }, { part: TYRE, colour: 0 }] }],
  })]);
  rebuildInventory(ws.inventoryDir);
  const had = (): [string, number][] => counts(stockLots().map((l) => ({ part: l.part_id, count: l.qty })));
  assert.deepEqual(had(), [[WHEEL, 3], [TYRE, 1], [WHEEL, 4]]);
  for (const part_id of [WHEEL, RIM]) assert.throws(() => mergeInventory(ws.inventoryDir, [{ part_id, color_id: "86", color: "Light Bluish Gray", name: "x", qty: 1, source: "counted", photo: "a.jpg" }], new Date(LATER)), /order 1, which is paid/);
  assert.equal(recordArrival(1).parts, 9);
  assert.deepEqual(parseLots(readFileSync(ws.inventoryLotsCsv, "utf8")).map((l) => [l.part_id, l.color_id, l.qty]), [[WHEEL, "86", 7], [TYRE, "11", 1]]);
}));

test("a wheel asked for by itself is answered as rim and tyre", only, () => inWorkspace([], async () => {
  const p = lacking(playShop(), { [TYRE]: { available: false, reason: "not_sold" } });
  assert.deepEqual((await askParts(`${WHEEL}:71:4,${GEAR}:4`, "CH", p.shop)).map((a) => [a.part, a.colour, a.count, a.available, a.wheel]), [[RIM, 71, 4, true, WHEEL], [TYRE, 0, 4, false, WHEEL], [GEAR, 4, 1, true, undefined]]);
}));
