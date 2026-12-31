// What the family has: inventory.csv and the parts of every order that is paid and has not arrived.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { catalogPart, getPart, loadCatalog, usable } from "../../engine/src/catalog/load.ts";
import { familyOf, partLimits, partStocks } from "../../engine/src/checks/inventory.ts";
import { checkModule } from "../../engine/src/checks/run.ts";
import type { ModelModule } from "../../engine/src/checks/run.ts";
import { lackingFamilies, notableParts } from "../../engine/src/concept/image.ts";
import { mergeInventory, parseChanges } from "../../engine/src/inventory/merge.ts";
import type { Change } from "../../engine/src/inventory/merge.ts";
import { parseLots, rebuildInventory, serialiseLots } from "../../engine/src/inventory/rebuild.ts";
import { lotsOf, stockLots } from "../../engine/src/inventory/stock.ts";
import type { ShopLine } from "../../engine/src/library/contract.ts";
import { lookup } from "../../engine/src/lookup/lookup.ts";
import { recordArrival } from "../../engine/src/order/arrival.ts";
import { ORDER_STATES, readOrders, writeOrders } from "../../engine/src/order/orders.ts";
import type { OrderState } from "../../engine/src/order/orders.ts";
import { askOrders } from "../../engine/src/order/states.ts";
import { APP } from "../../engine/src/paths.ts";
import type { WorkspacePaths } from "../../engine/src/paths.ts";
import { writeShortfall } from "../../engine/src/shortfall/page.ts";
import { bodyCard, partsCard } from "../../engine/src/sketch/card.ts";
import { rect, Sketch } from "../../engine/src/sketch/sketch.ts";
import { writeInventory } from "../../engine/src/viewer/inventory-page.ts";
import { NO_PICTURES } from "../../test/fixtures/part-pictures.ts";
import { codeOf, inWorkspace, LATER, NOW, playShop, record, writeModel } from "../../test/fixtures/shop.ts";
import { NO_GEOMETRY } from "../../test/fixtures/workspace.ts";

const ROWS = ["32198,2,Tan,Technic Gear 20 Tooth Bevel,4,scan", "3022,11,Black,Plate 2 x 2,1,scan"];
const LINES: ShopLine[] = [{ part: "32198", colour: 4, count: 5 }, { part: "3020", colour: 14, count: 8 }, { part: "15458", colour: 72, count: 3 }, { part: "58120c01", colour: 71, count: 1 }];
const GENERATED = ["inventory-by-part.csv", "inventory-for-claude.md", "inventory-bricklink.xml"];

// What each surface says of the stock.
async function surfaces(ws: WorkspacePaths, model: string): Promise<Record<string, string>> {
  rebuildInventory(ws.inventoryDir);
  const said: Record<string, unknown> = Object.fromEntries(GENERATED.map((f) => [f, readFileSync(join(ws.inventoryDir, f), "utf8")]));
  const module = (await import(join(model, "model.ts"))) as ModelModule;
  const out = join(ws.dir, "out-of-test");
  said.check = (await checkModule("cart", module, { out, only: "inventory" }, join(model, "model.ts"))).reports[0].checks;
  said.shortfall = (await writeShortfall([model], { pictures: NO_PICTURES, out })).parts;
  const s = new Sketch("floor");
  s.layer(rect(0, 0, 8, 4), 0, { kind: "plate", label: "floor" });
  s.step("Lay the floor");
  said.sketch = s.build().flat().map((p) => p.part.id);
  said["parts card"] = partsCard(false);
  said["body card"] = bodyCard(false);
  said["part look-up"] = await lookup(["part", "32198"]);
  said["colour look-up"] = await lookup(["colours"]);
  said["inventory page"] = readFileSync((await writeInventory(out, "en", NO_PICTURES, stockLots())).page, "utf8");
  said.concept = [lackingFamilies(stockLots(), false, true), notableParts(stockLots())];
  return Object.fromEntries(Object.entries(said).map(([name, text]) => [name, JSON.stringify(text)]));
}

test("a paid and a shipped order count in full on every surface, any other on none", { skip: NO_GEOMETRY }, () => inWorkspace(ROWS, async (ws) => {
  const model = await writeModel(ws, "cart");
  const before = await surfaces(ws, model);
  const text = readFileSync(ws.inventoryLotsCsv, "utf8");
  writeFileSync(ws.inventoryLotsCsv, serialiseLots([...parseLots(text), ...lotsOf(LINES, "ordered", ws.catalogJson)]));
  const owned = await surfaces(ws, model);
  writeFileSync(ws.inventoryLotsCsv, text);
  for (const state of ORDER_STATES) {
    writeOrders([record(1, { state, lines: LINES, models: ["other"] })]);
    const said = await surfaces(ws, model);
    const counts = state === "paid" || state === "shipped";
    for (const name of Object.keys(said)) {
      assert.notEqual(owned[name], before[name], `${name} shows the parts`);
      assert.equal(said[name], counts ? owned[name] : before[name], `${name}, ${state}`);
    }
  }
}));

test("inventory.csv is read by the stock, a merge and an arrival alone", () => {
  const code = (dir: string): string[] => readdirSync(join(APP, dir), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts")).map((f) => join(dir, f));
  const named = [...code("engine/src"), ...code("bin"), ...code("entry"), ...code("kit").filter((f) => !f.startsWith("kit/test/"))].filter((f) => /inventoryLotsCsv|"[^"\s]*inventory\.csv"/.test(readFileSync(join(APP, f), "utf8").replace(/\/\/.*$/gm, "")));
  assert.deepEqual(named.sort(), [
    "engine/src/doctor.ts", // its date
    "engine/src/inventory/merge.ts",
    "engine/src/inventory/rebuild.ts", // its name, in an error
    "engine/src/inventory/stock.ts",
    "engine/src/order/arrival.ts",
    "engine/src/paths.ts",
    "engine/src/workspace.ts", // which makes it
  ]);
});

const change = (over: Partial<Change>): Change[] => parseChanges([{ part_id: "32198", color_id: "5", color: "Red", name: "Technic Gear 20 Tooth Bevel", qty: 1, source: "counted", photo: `${JSON.stringify(over).length}.jpg`, ...over }]);
const limitOf = (part: string): number => partLimits()(getPart(part)).limit;
const ownedOf = (part: string): number => partStocks()(getPart(part)).owned;

test("a part with an estimated row and an order has the same limit before and after the arrival", () => inWorkspace(["32198,5,Red,Technic Gear 20 Tooth Bevel,10,estimate"], () => {
  writeOrders([record(1, { state: "shipped" })]);
  assert.deepEqual([limitOf("32198"), ownedOf("32198")], [7 + 5, 15]);
  recordArrival(1);
  assert.deepEqual([limitOf("32198"), ownedOf("32198")], [7 + 5, 15]);
}));

test("whatever comes first, a recount, other parts or the arrival, each part is counted once", async () => {
  const run = (does: (ws: WorkspacePaths) => void): Promise<void> => inWorkspace(["32198,5,Red,Technic Gear 20 Tooth Bevel,4,scan"], (ws) => {
    writeOrders([record(1, { state: "paid" })]);
    assert.equal(ownedOf("32198"), 9);
    does(ws);
  });
  await run((ws) => {
    recordArrival(1);
    mergeInventory(ws.inventoryDir, change({ qty: 8, replace: true }));
    assert.equal(ownedOf("32198"), 8, "arrived, then recounted");
  });
  await run((ws) => {
    const text = readFileSync(ws.inventoryLotsCsv, "utf8");
    for (const over of [{ qty: 9, replace: true }, { qty: 5 }, { qty: 5, color_id: "11", color: "Black" }]) {
      assert.throws(() => mergeInventory(ws.inventoryDir, change(over)), /32198 is in order 1, which is paid.*--arrived 1 first.*"notFromOrder": true/);
      assert.equal(readFileSync(ws.inventoryLotsCsv, "utf8"), text);
    }
    assert.ok(!existsSync(join(ws.inventoryDir, "processed-photos.txt")));
    recordArrival(1);
    mergeInventory(ws.inventoryDir, change({ qty: 9, replace: true }));
    assert.equal(ownedOf("32198"), 9, "recounted first, which is refused");
  });
  await run((ws) => {
    mergeInventory(ws.inventoryDir, change({ qty: 6, replace: true, notFromOrder: true }));
    assert.equal(ownedOf("32198"), 11, "what was there is 6, not 4");
    recordArrival(1);
    assert.equal(ownedOf("32198"), 11, "recounted, then arrived");
  });
  await run((ws) => {
    mergeInventory(ws.inventoryDir, change({ part_id: "3713", name: "Technic Bush", qty: 3 }));
    assert.deepEqual([ownedOf("32198"), ownedOf("3713")], [9, 3]);
    recordArrival(1);
    assert.deepEqual([ownedOf("32198"), ownedOf("3713")], [9, 3], "other parts added in between");
  });
  await run((ws) => {
    writeOrders([{ ...readOrders()[0], arriving: { before: "0".repeat(64), after: "1".repeat(64) } }]);
    assert.throws(() => mergeInventory(ws.inventoryDir, change({ part_id: "3713", name: "Technic Bush", qty: 3 })), /the arrival of order 1 is not finished/);
    rmSync(ws.ordersJson);
  });
});

test("a part is refused where its equivalent lies in an order that has not arrived", () => inWorkspace([], (ws) => {
  const [part, other] = [...loadCatalog().values()].filter(usable).map(familyOf).find((f) => f.length > 1 && f.every((id) => loadCatalog().has(id)))!;
  writeOrders([record(1, { state: "paid", lines: [{ part, colour: 4, count: 5 }] })]);
  assert.throws(() => mergeInventory(ws.inventoryDir, change({ part_id: other, qty: 5 })), (e: Error) => e.message.includes(`${other} is counted together with ${part}, which is in order 1, which is paid`));
  assert.equal(partLimits()(catalogPart(part)).owned, 5);
}));

test("a parcel is not added beside an open order before the shop was asked, and an order that is closed or unpaid stops nothing", () => inWorkspace(["32198,5,Red,Technic Gear 20 Tooth Bevel,4,scan"], async (ws) => {
  const at = (iso: string): Date => new Date(iso);
  const merge = (now: Date): unknown => mergeInventory(ws.inventoryDir, change({ qty: 5 }), now);
  const text = readFileSync(ws.inventoryLotsCsv, "utf8");
  const told = async (state: OrderState | null): Promise<void> => {
    writeFileSync(ws.inventoryLotsCsv, text);
    rmSync(join(ws.inventoryDir, "processed-photos.txt"), { force: true });
    writeOrders([record(1)]); // sent on 28 December at 10:00, its link ended a day later at 9:00
    assert.throws(() => merge(at("2026-12-29T10:00:01.000Z")), (e: Error) => /order 1, which may be paid by now\. Run brickineer order first/.test(e.message) && !e.message.includes("--without-shop"));
    assert.throws(() => merge(at("2026-12-30T09:00:01.000Z")), /its link ended on 2026-12-29T09:00:00.000Z.*--arrived 1 --without-shop.*--drop 1 --without-shop/);
    assert.equal(readFileSync(ws.inventoryLotsCsv, "utf8"), text);
    const p = playShop();
    if (state !== null) p.orders.set(codeOf(1), { state: state as "open", expiresAt: LATER });
    await askOrders(p.shop);
  };
  await told("shipped");
  assert.throws(() => merge(at(NOW)), /which is shipped/);
  recordArrival(1);
  assert.equal(ownedOf("32198"), 9);
  for (const state of ["closed", null, "open"] as const) {
    await told(state);
    merge(at(NOW));
    assert.equal(ownedOf("32198"), 9, String(state));
  }
  assert.throws(() => mergeInventory(ws.inventoryDir, change({ qty: 6 }), at("2026-12-30T10:00:01.000Z")), /Run brickineer order first/, "what the shop said a day ago");
}));
