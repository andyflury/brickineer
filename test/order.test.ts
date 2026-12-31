// The orders of a family, against a played shop: prepared, sent, asked for, given up and recorded as arrived.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { rebuildInventory, serialiseLots, parseLots } from "../engine/src/inventory/rebuild.ts";
import { stockLots } from "../engine/src/inventory/stock.ts";
import { SHOP_REASONS } from "../engine/src/library/contract.ts";
import type { ShopCheckLine } from "../engine/src/library/contract.ts";
import { recordArrival } from "../engine/src/order/arrival.ts";
import { changeOrder, hashOf, orderOf, readOrders, writeOrders } from "../engine/src/order/orders.ts";
import type { OrderRecord, OrderState } from "../engine/src/order/orders.ts";
import { askParts, prepareOrder } from "../engine/src/order/prepare.ts";
import type { PreparedOrder, PrepareOptions } from "../engine/src/order/prepare.ts";
import { sendOrder } from "../engine/src/order/send.ts";
import { askOrders, decideWithoutShop, dropOrder } from "../engine/src/order/states.ts";
import { APP } from "../engine/src/paths.ts";
import type { WorkspacePaths } from "../engine/src/paths.ts";
import { codeOf, inWorkspace, LATER, NOW, playShop, PRICE, record, SITE, textOf, THERE, writeModel } from "./fixtures/shop.ts";
import type { Played } from "./fixtures/shop.ts";

const ROWS = ["32198,2,Tan,Technic Gear 20 Tooth Bevel,4,scan", "3713,9,Light Gray,Technic Bush,46,scan"];
const prepare = (p: Played, models: string | string[] = "cart", over: Partial<PrepareOptions> = {}): Promise<PreparedOrder> => prepareOrder([models].flat(), { country: "CH", missing: false, again: false, ...over }, p.shop);
const prepared = (ws: WorkspacePaths, model = "cart"): string => join(ws.outDir, "order", model, "order.json");
const checksOf = (p: Played): { part: string; colour: number; count: number }[][] => p.calls.filter((c) => c.path === "/api/shop/check").map((c) => (JSON.parse(c.body) as { lines: { part: string; colour: number; count: number }[] }).lines);
const refusal = (status: number, body: unknown, headers: Record<string, string> = {}): Response => new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers });
const qtyOf = (part: string): number => stockLots().filter((l) => l.part_id === part).reduce((n, l) => n + l.qty, 0);

test("a whole model that the shop has is asked for in one call, and lies ready with its pictures", () => inWorkspace(ROWS, async (ws) => {
  await writeModel(ws, "cart");
  const p = playShop();
  const result = await prepare(p, "cart", { country: "ch" });
  assert.deepEqual(result.lines.map(({ part, colour, count }) => [part, colour, count]), [["32198", 4, 5], ["3713", 0, 1]]);
  assert.deepEqual([result.country, result.title, result.language, result.pieces, result.bags, result.currency, result.total], ["CH", "Kleiner Wagen", "de", 6, [], "CHF", 500 + 6 * PRICE]);
  assert.deepEqual([result.gaps, result.recoloured, result.notIncluded, result.warnings], [[], [], [], []]);
  assert.deepEqual(result.checks, { cart: "not checked since it changed: run brickineer check cart" });
  assert.deepEqual([result.picture, result.small, result.parts].map(textOf), ["drawn picture", "drawn small", "drawn parts"]);
  assert.deepEqual(p.said, ["Checking 2 kinds of parts with the shop; this can take some minutes."]);
  assert.equal(checksOf(p).length, 1);
  assert.doesNotMatch(JSON.stringify(p.calls), /Wagen|cart|drawn/, "nothing but numbers leaves the computer");
  assert.ok(result.lines.every((l) => l.name !== "" && !("price" in l)));
  writeFileSync(join(result.folder, "old.txt"), "");
  await prepare(p);
  assert.ok(!existsSync(join(result.folder, "old.txt")), "the folder is made anew");
}));

test("every reason for a gap is told with its count, its steps and the colours the shop has", () => inWorkspace(ROWS, async (ws) => {
  await writeModel(ws, "cart");
  for (const reason of SHOP_REASONS.filter((r) => r !== "try_again")) {
    const p = playShop();
    p.stock = ({ part, colour }) => (part === "32198" && colour !== 14 ? { available: false, reason } : THERE);
    const { gaps, notIncluded, lines, total } = await prepare(p);
    assert.equal(checksOf(p).length, 3, reason);
    assert.deepEqual(gaps, [{
      part: "32198", name: gaps[0].name, colour: 4, count: 5, reason, stock: null, role: null, pieces: [{ model: "cart", labels: ["own 32198"], steps: [1] }], otherColours: [{ colour: 14, name: "Gelb" }], allColoursAsked: true,
    }]);
    assert.deepEqual(notIncluded.map(({ part, count }) => [part, count]), [["32198", 5]]);
    assert.deepEqual([lines.map((l) => l.part), total], [["3713"], 500 + PRICE]);
  }
}, (parts) => Object.assign(parts.find((p) => p.id === "32198")!, { colours: { source: "x", in: [[4, 9], [14, 5], [15, 1]] } })));

test("a line short in stock is sent with what is there", () => inWorkspace(ROWS, async (ws) => {
  await writeModel(ws, "cart");
  const p = playShop();
  p.stock = ({ part, count }) => (part === "32198" && count > 2 ? { available: false, reason: "out_of_stock", stock: 2 } : THERE);
  const { gaps, lines, notIncluded } = await prepare(p);
  assert.deepEqual(lines.map((l) => l.count), [2, 1]);
  assert.deepEqual([gaps[0].count, gaps[0].stock, gaps[0].reason], [3, 2, "out_of_stock"]);
  assert.deepEqual(notIncluded.map((l) => l.count), [3]);
}));

test("a line that is lacking only in the third check is a gap too, and one in the fourth ends the preparation", () => inWorkspace(ROWS, async (ws) => {
  await writeModel(ws, "cart", { steps: [[["32198", 4, 5], ["3713", 0, 1], ["6558", 1, 2], ["2780", 0, 3]]] });
  const gone = (...from: [part: string, check: number][]): Played => {
    const p = playShop();
    p.stock = ({ part }, check) => (from.some(([x, since]) => x === part && check >= since) ? { available: false, reason: "not_sold" } : THERE);
    return p;
  };
  const third = gone(["32198", 1], ["3713", 3]);
  assert.deepEqual((await prepare(third)).gaps.map((g) => g.part), ["32198", "3713"]);
  assert.equal(checksOf(third).length, 4);
  const fourth = gone(["32198", 1], ["3713", 3], ["6558", 4]);
  await assert.rejects(prepare(fourth), /stock is moving, and nothing was prepared/);
  assert.equal(checksOf(fourth).length, 4);
}, (parts) => Object.assign(parts.find((p) => p.id === "32198")!, { colours: { source: "x", in: [[4, 9], [14, 5]] } })));

test("a list the shop has nothing of is refused with the reason of each", () => inWorkspace(ROWS, async (ws) => {
  await writeModel(ws, "cart", { steps: [[["32198", 4, 5]]] });
  const p = playShop();
  p.stock = () => ({ available: false, reason: "not_sold" });
  await assert.rejects(prepare(p), /none of the parts of this list: 32198 in red, not_sold\.$/);
  assert.ok(!existsSync(prepared(ws)));
}));

test("a part the shop could not look up is asked for once more after 5 seconds", () => inWorkspace(ROWS, async (ws) => {
  await writeModel(ws, "cart");
  const later: ShopCheckLine = { available: false, reason: "try_again" };
  const p = playShop();
  p.stock = (_, check) => (check === 1 ? later : THERE);
  assert.deepEqual((await prepare(p)).gaps, []);
  assert.deepEqual(p.waits, [5000]);
  const never = playShop();
  never.stock = () => later;
  rmSync(prepared(ws));
  await assert.rejects(prepare(never), /^Error: The shop cannot answer for 32198 in colour 4 and 3713 in colour 0 at the moment; try again later\.$/);
  assert.equal(checksOf(never).length, 2);
  assert.ok(!existsSync(prepared(ws)));
  const one = playShop();
  one.stock = ({ part }, check) => (check === 1 || part === "3713" ? later : THERE);
  await assert.rejects(prepare(one), /^Error: The shop cannot answer for 3713 in colour 0 at the moment; try again later\.$/);
  await writeModel(ws, "wagon", { steps: [[["32198", 4, 5], ["3713", 0, 1], ["2780", 0, 3]]] });
  const many = playShop();
  many.stock = () => later;
  await assert.rejects(prepare(many, "wagon"), /^Error: The shop cannot answer for \d+ in colour \d+, \d+ in colour \d+ and \d+ in colour \d+ at the moment; try again later\.$/);
}));

test("a check and an order may take 5 minutes, any other request 15 seconds", (t) => inWorkspace(ROWS, async (ws) => {
  await writeModel(ws, "cart");
  const p = playShop();
  const limits: number[] = [];
  t.mock.method(AbortSignal, "timeout", (ms: number) => {
    limits.push(ms);
    return new AbortController().signal;
  });
  await prepare(p);
  await sendOrder("cart", p.shop);
  await askOrders(p.shop);
  assert.deepEqual(p.calls.map((c, i) => [c.path.split("/").slice(3).map((x) => (x.length > 40 ? "code" : x)).join("/"), limits[i]]), [["", 15_000], ["check", 300_000], ["orders", 300_000], ["orders/code/state", 15_000]].map(([path, ms]) => [path, ms]));
}));

test("a model that takes its pieces from the stock, or whose .mpd is not its build, is refused before the shop is asked for a part", () => inWorkspace(ROWS, async (ws) => {
  const p = playShop();
  const dir = await writeModel(ws, "stocky", { buy: false });
  await assert.rejects(prepare(p, "stocky"), (e: Error) => e.message.includes("buy: true") && e.message.includes(join(dir, "model.ts")));
  await writeModel(ws, "bare", { mpd: false });
  await assert.rejects(prepare(p, "bare"), /model\.ts/);
  const stale = await writeModel(ws, "stale");
  writeFileSync(join(stale, "stale.mpd"), readFileSync(join(stale, "stale.mpd"), "utf8").replace(/^1 .*\r?\n/m, ""));
  await assert.rejects(prepare(p, "stale"), /model\.ts/);
  await writeModel(ws, "cart");
  await assert.rejects(prepare(p, ["cart", "stale"]), /--missing/);
  await assert.rejects(prepare(p, "nowhere"), /nowhere/);
  for (const country of ["", "C", "CHE", "1A"]) await assert.rejects(prepare(p, "cart", { country }), /--country/);
  assert.equal(checksOf(p).length, 0);
}));

test("an order has the title of its models or the one given, of 1 to 80 characters, and one that may name a person is told", () => inWorkspace(ROWS, async (ws) => {
  const p = playShop();
  await writeModel(ws, "bare", { title: null });
  await assert.rejects(prepare(p, "bare"), /bare has no title; .*--title/);
  assert.equal((await prepare(p, "bare", { title: " Kran " })).title, "Kran");
  await writeModel(ws, "long", { title: "x".repeat(81) });
  await assert.rejects(prepare(p, "long"), /81 characters and may have 80.*--title/);
  await writeModel(ws, "cart", { language: "en" });
  await assert.rejects(prepare(p, "cart", { title: "  " }), /--title is empty/);
  const named = await prepare(p, "cart", { title: "Emmas Wagen" });
  assert.deepEqual([named.language, named.warnings], ["en", [{ where: "title", kind: "name", text: "Emmas" }]]);
  await writeModel(ws, "crane", { title: "Kran" });
  assert.equal((await prepare(p, ["cart", "crane", "cart"], { missing: true })).title, "Kleiner Wagen, Kran");
}));

test("--missing orders what the stock and the orders on their way leave open, and says when that is nothing", () => inWorkspace(ROWS, async (ws) => {
  await writeModel(ws, "cart");
  const p = playShop();
  const once = await prepare(p, "cart", { missing: true });
  assert.deepEqual(once.lines.map(({ part, colour, count }) => [part, colour, count]), [["32198", 4, 1]]);
  assert.deepEqual((await prepare(p, ["cart", "cart"], { missing: true })).lines.map((l) => l.count), [6]);
  // Paid, and the family did not ask since: the order's parts are the family's before anything is counted.
  writeOrders([record(1, { whole: false, lines: [{ part: "32198", colour: 4, count: 1 }] })]);
  p.orders.set(codeOf(1), { state: "paid", expiresAt: LATER });
  await assert.rejects(prepare(p, "cart", { missing: true }), /nothing is missing for cart/);
  assert.equal(readOrders()[0].state, "paid");
}));

test("what was ordered before stops the same model whole, unless it is wanted again", () => inWorkspace(ROWS, async (ws) => {
  await writeModel(ws, "cart");
  await writeModel(ws, "crane");
  for (const state of ["paid", "shipped"] as const) {
    const p = playShop();
    writeOrders([record(4)]);
    p.orders.set(codeOf(4), { state, expiresAt: LATER });
    await assert.rejects(prepare(p), new RegExp(`ordered on 2026-12-28, as order 4, which is ${state}; --again`));
    assert.equal(checksOf(p).length, 0);
    assert.equal((await prepare(p, "cart", { again: true })).lines.length, 2);
    assert.equal((await prepare(p, "crane")).lines.length, 2, "another model");
  }
  writeOrders([record(4, { state: "arrived" })]);
  await assert.rejects(prepare(playShop()), /which is arrived/);
  writeOrders([record(4, { state: "arrived", whole: false }), record(5, { state: "closed" })]);
  assert.equal((await prepare(playShop())).lines.length, 2);
}));

test("an order that can still be paid stops another of its models with its link, and one that cannot be asked for stops every one", () => inWorkspace(ROWS, async (ws) => {
  await writeModel(ws, "cart");
  await writeModel(ws, "crane");
  const p = playShop();
  writeOrders([record(2, { expiresAt: LATER, models: ["crane", "cart"], whole: false })]);
  p.orders.set(codeOf(2), { state: "open", expiresAt: LATER });
  for (const again of [false, true]) await assert.rejects(prepare(p, "cart", { again }), (e: Error) => e.message.includes(`${SITE}/shop/order/${codeOf(2)}`) && e.message.includes(LATER) && e.message.includes("--drop 2"));
  p.answer = ({ path }) => (path.endsWith("/state") ? refusal(500, "") : undefined);
  await assert.rejects(prepare(p, "crane"), /How order 2 stands cannot be told/);
  assert.equal(checksOf(p).length, 0);
}));

test("an order whose pictures cannot be drawn is not prepared to its end", () => inWorkspace(ROWS, async (ws) => {
  await writeModel(ws, "cart");
  const p = playShop();
  await assert.rejects(prepareOrder(["cart"], { country: "CH", missing: false, again: false }, { ...p.shop, draw: async () => { throw new Error("no browser"); } }), /no browser/);
  assert.ok(!existsSync(prepared(ws)));
}));

test("what was prepared is sent as it is, once, and stands in the record", () => inWorkspace(ROWS, async (ws) => {
  await writeModel(ws, "cart", { steps: [[["32198", 4, 90]], [["3713", 0, 90]], [["32198", 4, 80]]] });
  const p = playShop();
  const { lines, bags } = await prepare(p);
  assert.deepEqual(bags, [90, 170]);
  const { order } = JSON.parse(readFileSync(prepared(ws), "utf8")) as { order: unknown };
  mkdirSync(join(ws.outDir, "order-kept/next/cart"), { recursive: true });
  writeFileSync(join(ws.outDir, "order-kept/next/cart/model.ts"), "as it was");
  assert.deepEqual(await sendOrder("cart", p.shop), { n: 1, link: `${SITE}/shop/order/${codeOf(101)}`, expiresAt: LATER });
  assert.deepEqual(p.sent[0].fields.sort(), ["order", "parts", "picture", "small"]);
  assert.deepEqual(p.sent[0].order, order);
  assert.deepEqual(p.sent[0].bytes, { picture: "image/webp drawn picture", small: "image/png drawn small", parts: "image/webp drawn parts" });
  assert.deepEqual(readOrders(), [record(1, {
    code: codeOf(101), sentAt: NOW, expiresAt: LATER, lines: lines.map(({ part, colour, count }) => ({ part, colour, count })), steps: [90, 90, 80], starts: [0, 1], kept: "out/order-kept/1",
  })]);
  assert.equal(textOf(join(ws.outDir, "order-kept/1/cart/model.ts")), "as it was");
  assert.ok(!existsSync(prepared(ws)) && !existsSync(join(ws.outDir, "order-kept/next/cart")));
  await assert.rejects(sendOrder("cart", p.shop), /Order 1 of cart can still be paid/);
  p.orders.get(codeOf(101))!.state = "closed";
  await assert.rejects(sendOrder("cart", p.shop), /nothing is prepared for cart/);
  assert.equal(p.sent.length, 1);
}));

test("a sending broken off after any of its writes is ended by the next command, and nothing is sent twice", () => inWorkspace(ROWS, async (ws) => {
  await writeModel(ws, "cart");
  const p = playShop();
  await prepare(p);
  const next = join(ws.outDir, "order-kept/next/cart");
  const kept = join(ws.outDir, "order-kept/1/cart");
  mkdirSync(next, { recursive: true });
  writeFileSync(join(next, "model.ts"), "as it was");
  const ready = join(ws.dir, "ready");
  cpSync(ws.outDir, ready, { recursive: true });
  await sendOrder("cart", p.shop);
  const recorded = readOrders();
  const breaks: [string, () => void][] = [
    ["the record", () => {}],
    ["half of a copy", () => cpSync(next, kept, { recursive: true })],
    ["the copies", () => { cpSync(next, kept, { recursive: true }); rmSync(next, { recursive: true }); }],
  ];
  for (const [after, reached] of breaks) {
    rmSync(ws.outDir, { recursive: true });
    cpSync(ready, ws.outDir, { recursive: true });
    reached();
    await assert.rejects(sendOrder("cart", p.shop), /Order 1 of cart can still be paid/, after);
    assert.ok(textOf(join(kept, "model.ts")) === "as it was" && !existsSync(next) && !existsSync(prepared(ws)), after);
    assert.deepEqual(readOrders(), [{ ...recorded[0], unpaidAt: NOW }]);
  }
  assert.equal(p.sent.length, 1);
}));

test("two commands that send at the same moment make one order", () => inWorkspace(ROWS, async (ws) => {
  await writeModel(ws, "cart");
  const p = playShop();
  await prepare(p);
  const ends = await Promise.allSettled([sendOrder("cart", p.shop), sendOrder("cart", p.shop)]);
  assert.deepEqual(ends.map((e) => e.status).sort(), ["fulfilled", "rejected"]);
  const [refused] = ends.flatMap((e) => (e.status === "rejected" ? [(e.reason as Error).message] : []));
  assert.match(refused, /what was prepared for cart is being sent by another command/);
  assert.deepEqual([p.sent.length, readOrders().map((o) => o.n)], [1, [1]]);
  assert.deepEqual(readdirSync(join(ws.outDir, "order/cart")).filter((f) => f.endsWith(".json")), []);
}));

test("a sending that a stopped computer broke off is not sent again but prepared anew", () => inWorkspace(ROWS, async (ws) => {
  await writeModel(ws, "cart");
  const p = playShop();
  await prepare(p);
  renameSync(prepared(ws), join(ws.outDir, "order/cart/order.sending.json"));
  await assert.rejects(sendOrder("cart", p.shop), /where it was broken off, prepare the order anew with brickineer order cart --country/);
  await prepare(p);
  assert.equal((await sendOrder("cart", p.shop)).n, 1);
}));

test("nothing is sent that is old, of other pieces or of another stock", () => inWorkspace(ROWS, async (ws) => {
  const dir = await writeModel(ws, "cart");
  const p = playShop();
  await assert.rejects(sendOrder("cart", p.shop), /nothing is prepared for cart; prepare the order anew with brickineer order cart --country <code>$/);
  await prepare(p);
  p.clock = "2026-12-30T10:00:01.000Z";
  await assert.rejects(sendOrder("cart", p.shop), /more than a day ago; prepare the order anew/);
  p.clock = NOW;
  const mpd = join(dir, "cart.mpd");
  const text = readFileSync(mpd, "utf8");
  writeFileSync(mpd, `${text}0\n`);
  await assert.rejects(sendOrder("cart", p.shop), /cart has changed since the order was prepared/);
  writeFileSync(mpd, text);
  // An order of another model that is paid between the two commands is stock the preparation did not count.
  writeOrders([record(1, { models: ["crane"], expiresAt: LATER })]);
  p.orders.set(codeOf(1), { state: "open", expiresAt: LATER });
  await prepare(p);
  p.orders.get(codeOf(1))!.state = "paid";
  await assert.rejects(sendOrder("cart", p.shop), /what the family has changed since the order was prepared/);
  p.answer = ({ path }) => (path.endsWith("/state") ? refusal(500, "") : undefined);
  await assert.rejects(sendOrder("cart", p.shop), /How order 1 stands cannot be told/);
  assert.equal(p.sent.length, 0);
  assert.ok(existsSync(prepared(ws)));
}));

test("a list is not sent once the stock or the code of a model is another, whole or missing", () => inWorkspace(ROWS, async (ws) => {
  const p = playShop();
  const dir = await writeModel(ws, "cart", { steps: [[["32198", 4, 9]]] });
  const loose = await writeModel(ws, "van", { buy: false, mpd: false, steps: [[["32198", 4, 9]]] });
  for (const [name, folder, missing] of [["cart", dir, false], ["cart", dir, true], ["van", loose, true]] as const) {
    await prepare(p, name, { missing });
    const [stock, code] = [readFileSync(ws.inventoryLotsCsv, "utf8"), readFileSync(join(folder, "model.ts"), "utf8")];
    writeFileSync(ws.inventoryLotsCsv, stock.replace("Bevel,4,", "Bevel,24,"));
    await assert.rejects(sendOrder(name, p.shop), /what the family has changed since the order was prepared; prepare the order anew/);
    writeFileSync(ws.inventoryLotsCsv, stock);
    writeFileSync(join(folder, "model.ts"), `${code}// other\n`);
    await assert.rejects(sendOrder(name, p.shop), new RegExp(`${name} has changed since the order was prepared; prepare the order anew`));
    writeFileSync(join(folder, "model.ts"), code);
  }
  assert.equal(p.sent.length, 0);
  assert.equal((await sendOrder("van", p.shop)).n, 1, "as it was, it goes");
}));

test("no path of an order leads out of the workspace, neither by a name nor by a link, and nothing is sent, moved or deleted by one", () => inWorkspace(ROWS, async (ws) => {
  await writeModel(ws, "cart");
  const away = mkdtempSync(join(tmpdir(), "away-"));
  try {
    const put = (path: string, text = "theirs"): void => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
    const p = playShop();
    p.orders.set(codeOf(1), { state: "open", expiresAt: LATER });
    const [kept, next, order] = ["order-kept/1", "order-kept/next/cart", "order/cart"].map((f) => join(ws.outDir, f));
    // The folder of the copies, of one copy, of the prepared order and all of out/ as links.
    for (const link of [kept, join(kept, "cart"), next, order, join(ws.outDir, "order"), ws.outDir]) {
      rmSync(ws.outDir, { recursive: true, force: true });
      for (const f of ["cart/order.json", "order/cart/order.json", "order.json", "model.ts"]) put(join(away, f));
      if (link !== ws.outDir) for (const f of [join(order, "order.json"), join(next, "model.ts")]) if (!f.startsWith(link)) put(f);
      mkdirSync(dirname(link), { recursive: true });
      symlinkSync(away, link);
      writeOrders([record(1, { kept: "out/order-kept/1", expiresAt: LATER })]);
      const before = readdirSync(away, { recursive: true }).sort();
      for (const run of [() => askOrders(p.shop), () => dropOrder(1, p.shop)]) await assert.rejects(run(), /is a symbolic link/, link);
      assert.deepEqual(readdirSync(away, { recursive: true }).sort(), before, link);
      if (link !== next && !next.startsWith(link)) assert.ok(existsSync(join(next, "model.ts")), link);
      unlinkSync(link);
      rmSync(ws.ordersJson);
    }
    // A picture that is a link, and names in order.json that lead elsewhere.
    rmSync(ws.outDir, { recursive: true, force: true });
    await prepare(p);
    const [picture, file] = [join(order, "picture.webp"), prepared(ws)];
    rmSync(picture);
    symlinkSync(join(away, "model.ts"), picture);
    await assert.rejects(sendOrder("cart", p.shop), /picture\.webp is a symbolic link/);
    const held = JSON.parse(readFileSync(file, "utf8")) as { models: { name: string; dir: string }[] };
    for (const over of [{ models: [held.models[0], { ...held.models[0], name: "../../x" }] }, { models: [held.models[0], { ...held.models[0], name: "x" }] }, { models: [] }, { preparedAt: "later" }, { steps: ["x"] }]) {
      writeFileSync(file, JSON.stringify({ ...held, ...over }));
      await assert.rejects(sendOrder("cart", p.shop), /order\.json cannot be read; prepare the order anew/, JSON.stringify(over));
    }
    assert.equal(p.sent.length, 0);
  } finally {
    rmSync(away, { recursive: true, force: true });
  }
}));

test("a link to another site is refused, a lost answer may be asked for again, and a stock that ran out is named", () => inWorkspace(ROWS, async (ws) => {
  await writeModel(ws, "cart");
  const p = playShop();
  await prepare(p);
  const on = (answer: () => Response): void => void (p.answer = ({ path }) => (path === "/api/shop/orders" ? answer() : undefined));
  for (const link of [`https://other.test/shop/order/${codeOf(9)}`, `${SITE}.other.test/shop/order/${codeOf(9)}`, `${SITE}/shop/order/../${codeOf(9)}`, `${SITE}/${codeOf(9)}`]) {
    on(() => refusal(201, { link, expiresAt: LATER }));
    await assert.rejects(sendOrder("cart", p.shop), (e: Error) => e.message === "The shop's answer cannot be read; update Brickineer.", link);
  }
  on(() => { throw new TypeError("fetch failed"); });
  await assert.rejects(sendOrder("cart", p.shop), /answer did not arrive\. brickineer order cart --send may be given again/);
  on(() => refusal(409, { error: "gone", check: { currency: "CHF", lines: [{ available: false, reason: "out_of_stock", stock: 2 }, { available: true }] } }));
  await assert.rejects(sendOrder("cart", p.shop), /32198 in colour 4: out_of_stock, 2 there.*prepare the order anew/);
  assert.deepEqual([readOrders(), existsSync(prepared(ws))], [[], true]);
  p.answer = null;
  assert.equal((await sendOrder("cart", p.shop)).n, 1);
}));

test("a shop that is closed, does not deliver, is busy or cannot be read is told in one sentence, and nothing is stored", (t) => inWorkspace(ROWS, async (ws) => {
  t.mock.method(console, "error", () => {}); // the lines before a request is tried again
  await writeModel(ws, "cart");
  await writeModel(ws, "other");
  const csv = "brickineer shortfall cart lists the missing parts to buy elsewhere.";
  const closed = `The Brickineer shop is closed at the moment. ${csv}`;
  const elsewhere = `The Brickineer shop does not deliver to CH. It delivers to AT, DE. ${csv}`;
  const [unavailable, unreadable] = ["The shop cannot answer at the moment; try again later.", "The shop's answer cannot be read; update Brickineer."];
  const lost = (): Response => { throw new TypeError("fetch failed"); };
  const cases: [string, () => Response, string][] = [
    ["409 and no country", () => refusal(409, { error: "closed", countries: [] }), closed],
    ["409 and others", () => refusal(409, { error: "no", countries: ["AT", "DE"] }), elsewhere],
    ["429 with a wait", () => refusal(429, {}, { "retry-after": "601" }), "Too many requests; try again in 11 minutes."],
    ["429 of a moment", () => refusal(429, {}, { "retry-after": "45" }), "Too many requests; try again in 1 minute."],
    ["429 without", () => refusal(429, {}), "Too many requests; try again later."],
    ["503", () => refusal(503, "down"), unavailable],
    ["no JSON", () => refusal(200, "<html>"), unreadable],
    ["another form", () => refusal(200, { hello: 1 }), unreadable],
  ];
  const message = (run: Promise<unknown>): Promise<string> => run.then(() => assert.fail("not refused"), (e: Error) => e.message);
  for (const [name, answer, says] of [...cases, ["no connection", lost, unavailable] as const]) for (const path of ["/api/shop", "/api/shop/check"]) {
    if (path === "/api/shop" && name.startsWith("409")) continue;
    const p = playShop();
    p.answer = (c) => (c.path === path ? answer() : undefined);
    assert.equal(await message(prepare(p)), says, `${name} at ${path}`);
    assert.equal((await message(askParts("32198:4", "CH", p.shop))), says.replace("shortfall cart", "shortfall <model>"), `${name}, asked`);
    assert.ok(!existsSync(join(ws.outDir, "order")), name);
  }
  for (const [countries, says] of [[[], closed], [["AT", "DE"], elsewhere]] as const) {
    const p = playShop();
    p.countries = [...countries];
    assert.equal(await message(prepare(p)), says);
    assert.equal(checksOf(p).length, 0);
  }
  const none = playShop();
  none.answer = () => refusal(404, "not found");
  assert.equal(await message(prepare(none)), closed, "a site without a shop");
  const p = playShop();
  await prepare(p);
  for (const [name, answer, says] of cases) {
    p.answer = (c) => (c.path === "/api/shop/orders" ? answer() : undefined);
    assert.equal(await message(sendOrder("cart", p.shop)), says, `${name}, sent`);
  }
  assert.deepEqual(readOrders(), []);
  // An order that was sent is asked for while the shop is closed.
  p.answer = null;
  await sendOrder("cart", p.shop);
  p.countries = [];
  assert.equal((await askOrders(p.shop))[0].state, "open");
}));

test("each state the shop tells is recorded, counted and told the same a second time", () => inWorkspace(ROWS, async () => {
  const cases: [from: OrderState, told: "open" | "paid" | "shipped" | "closed" | null, to: OrderState, counts: boolean][] = [
    ["open", "open", "open", false], ["open", "paid", "paid", true], ["open", "shipped", "shipped", true], ["open", "closed", "closed", false],
    ["paid", "paid", "paid", true], ["paid", "shipped", "shipped", true], ["paid", "closed", "closed", false], ["shipped", "paid", "shipped", true], ["shipped", "shipped", "shipped", true],
    ["open", null, "closed", false],
  ];
  for (const [from, told, to, counts] of cases) {
    const p = playShop();
    writeOrders([record(1, { state: from })]);
    if (told !== null) p.orders.set(codeOf(1), { state: told, expiresAt: LATER });
    const why = `${from}, ${told}`;
    const [first] = await askOrders(p.shop);
    assert.deepEqual([first.before, first.state, first.error], [from, to, undefined], why);
    assert.deepEqual([first.link, first.expiresAt], [to === "open" || to === "closed" ? `${SITE}/shop/order/${codeOf(1)}` : undefined, to === "open" ? LATER : undefined], why);
    const file = textOf(join(process.env.CLAUDE_PLUGIN_OPTION_WORKSPACE!, "inventory/orders.json"));
    const byPart = (): string => readFileSync(join(process.env.CLAUDE_PLUGIN_OPTION_WORKSPACE!, "inventory/inventory-by-part.csv"), "utf8");
    assert.match(byPart(), new RegExp(`^32198,.*,${counts ? 9 : 4}$`, "m"), why);
    const [second] = await askOrders(p.shop);
    assert.deepEqual([second.before, second.state], [to, to]);
    assert.equal(textOf(join(process.env.CLAUDE_PLUGIN_OPTION_WORKSPACE!, "inventory/orders.json")), file, why);
  }
}));

test("an order whose link has ended stays open where the site has no shop to ask, and the family's word ends it", () => inWorkspace(ROWS, async () => {
  const gone = playShop();
  gone.answer = () => refusal(404, { error: "not found" });
  gone.clock = "2026-12-30T09:00:01.000Z";
  writeOrders([record(1)]);
  const [asked] = await askOrders(gone.shop);
  assert.deepEqual([asked.state, readOrders()[0].state], ["open", "open"]);
  assert.match(asked.error!, /^The shop cannot answer at the moment.*--arrived 1 --without-shop.*--drop 1 --without-shop/);
  await assert.rejects(dropOrder(1, gone.shop), /The shop cannot answer at the moment/);
  assert.equal(readOrders()[0].state, "open");
  assert.equal((await dropOrder(1, gone.shop, true)).state, "closed");
}));

test("an order the shop does not tell of keeps its state, and the others are asked for", (t) => inWorkspace(ROWS, async () => {
  const printed: string[] = [];
  t.mock.method(console, "error", (line: string) => printed.push(line));
  const p = playShop();
  writeOrders([record(1, { expiresAt: LATER }), record(2, { state: "paid" }), record(3), record(4, { state: "arrived" }), record(5, { state: "closed" })]);
  p.orders.set(codeOf(3), { state: "paid", expiresAt: LATER });
  p.answer = ({ path }) => (path.includes(codeOf(2)) ? refusal(500, "") : undefined);
  const found = await askOrders(p.shop);
  assert.deepEqual(found.map((o) => [o.n, o.state, o.error]), [
    [1, "open", "The shop does not know this order."], [2, "paid", "The shop cannot answer at the moment; try again later."], [3, "paid", undefined], [4, "arrived", undefined], [5, "closed", undefined],
  ]);
  assert.ok(!p.calls.some((c) => c.path.includes(codeOf(4)) || c.path.includes(codeOf(5))));
  assert.ok(printed.length > 0);
  assert.doesNotMatch(printed.join("\n") + found.map((o) => o.error).join(), new RegExp(codeOf(2)), "no code is printed");
}));

test("an open order is given up, and one that is being paid or is paid is not", () => inWorkspace(ROWS, async () => {
  const p = playShop();
  writeOrders([record(1, { expiresAt: LATER })]);
  p.orders.set(codeOf(1), { state: "open", expiresAt: LATER });
  p.answer = ({ method }) => (method === "DELETE" ? refusal(409, { error: "a payment is under way" }) : undefined);
  const paying = await dropOrder(1, p.shop);
  assert.deepEqual([paying.state, paying.error], ["open", "The shop does not give the order up: a payment is under way"]);
  p.answer = null;
  p.orders.get(codeOf(1))!.state = "paid";
  const paid = await dropOrder(1, p.shop);
  assert.deepEqual([paid.state, paid.error, readOrders()[0].state, qtyOf("32198")], ["paid", "The shop does not give the order up: this order is paid", "paid", 9]);
  await assert.rejects(dropOrder(1, p.shop), /order 1 is paid and cannot be given up here/);
  await assert.rejects(dropOrder(7, p.shop), /there is no order 7/);
  // Open, already closed at the shop, and forgotten there after its end.
  writeOrders([record(1, { expiresAt: LATER }), record(2, { expiresAt: LATER }), record(3)]);
  p.orders.set(codeOf(1), { state: "open", expiresAt: LATER });
  p.orders.set(codeOf(2), { state: "closed", expiresAt: LATER });
  for (const n of [1, 2, 3]) assert.deepEqual(await dropOrder(n, p.shop).then((o) => [o.before, o.state, o.error]), ["open", "closed", undefined], String(n));
  const calls = p.calls.length;
  assert.equal((await dropOrder(1, p.shop)).before, "closed");
  assert.equal(p.calls.length, calls);
}));

const files = (ws: WorkspacePaths): Record<string, string> => Object.fromEntries(["orders.json", "inventory.csv", "inventory-by-part.csv", "inventory-for-claude.md", "inventory-bricklink.xml"].map((f) => [f, readFileSync(join(ws.inventoryDir, f), "utf8")]));
const put = (ws: WorkspacePaths, held: Record<string, string>): void => { for (const [f, text] of Object.entries(held)) writeFileSync(join(ws.inventoryDir, f), text); };
const ORDERED: OrderRecord = record(1, { state: "shipped", lines: [{ part: "32198", colour: 4, count: 5 }, { part: "3713", colour: 71, count: 2 }, { part: "32198", colour: 14, count: 1 }] });

test("an arrival broken off after any of its writes counts every part once and ends as an unbroken one", () => inWorkspace([...ROWS, "32198,5,Red,Technic Gear 20 Tooth Bevel,3,counted"], async (ws) => {
  writeOrders([ORDERED]);
  rebuildInventory(ws.inventoryDir);
  const before = files(ws);
  const counts = (): number[] => [qtyOf("32198"), qtyOf("3713")];
  assert.deepEqual(counts(), [13, 48]);
  assert.deepEqual([recordArrival(1).parts, counts()], [8, [13, 48]]);
  const after = files(ws);
  assert.deepEqual(parseLots(after["inventory.csv"]).map((l) => [l.part_id, l.color_id, l.qty, l.source]), [["32198", "2", 4, "scan"], ["3713", "9", 46, "scan"], ["32198", "5", 8, "counted"], ["3713", "86", 2, "counted"], ["32198", "3", 1, "counted"]]);
  const half = `${JSON.stringify([{ ...ORDERED, arriving: { before: hashOf(before["inventory.csv"]), after: hashOf(after["inventory.csv"]) } }], null, 1)}\n`;
  const made = Object.keys(before).slice(2);
  for (let written = 0; written <= 2 + made.length; written += 1) {
    const reached = Object.fromEntries(Object.keys(before).map((f, i) => [f, i < written ? (f === "orders.json" ? half : after[f]) : before[f]]));
    put(ws, reached);
    assert.deepEqual(counts(), [13, 48], `${written} writes`);
    const p = playShop();
    p.orders.set(ORDERED.code, { state: "shipped", expiresAt: ORDERED.expiresAt });
    const [asked] = await askOrders(p.shop);
    assert.equal(asked.error, written === 0 ? undefined : "Its arrival is not finished: run brickineer order --arrived 1.");
    assert.deepEqual(counts(), [13, 48]);
    recordArrival(1);
    assert.deepEqual(files(ws), after, `${written} writes`);
    assert.deepEqual(counts(), [13, 48]);
  }
  assert.match(recordArrival(1).says, /before, and nothing was changed/);
  assert.deepEqual(files(ws), after);
}));

test("an inventory edited while an arrival is half written is left alone until the edit is undone", () => inWorkspace(ROWS, async (ws) => {
  writeOrders([{ ...ORDERED, arriving: { before: "0".repeat(64), after: "1".repeat(64) } }]);
  const text = readFileSync(ws.inventoryLotsCsv, "utf8");
  for (const run of [() => recordArrival(1), () => stockLots()]) assert.throws(run, /changed while the arrival of order 1 was half recorded/);
  assert.equal(readFileSync(ws.inventoryLotsCsv, "utf8"), text);
  writeOrders([{ ...ORDERED, arriving: { before: hashOf(text), after: "1".repeat(64) } }, record(2, { state: "paid" })]);
  assert.throws(() => recordArrival(2), /the arrival of order 1 is not finished: run brickineer order --arrived 1/);
  recordArrival(1);
  recordArrival(2);
  assert.equal(qtyOf("32198"), 4 + 6 + 5);
}));

test("only a paid order arrives, and an inventory with a column of its own is not written", () => inWorkspace(ROWS, async (ws) => {
  writeOrders([record(1), record(2, { state: "closed" }), record(3, { state: "paid" })]);
  assert.throws(() => recordArrival(1), /order 1 is open.*brickineer order asks/);
  assert.throws(() => recordArrival(2), /order 2 is closed/);
  assert.throws(() => recordArrival(9), /there is no order 9/);
  const text = "part_id,color_id,color,name,qty,source,box\n32198,2,Tan,Gear,4,scan,7\n";
  writeFileSync(ws.inventoryLotsCsv, text);
  assert.throws(() => recordArrival(3), /"box"/);
  assert.deepEqual([readFileSync(ws.inventoryLotsCsv, "utf8"), readOrders()[2].arriving], [text, undefined]);
}));

test("an arrival recorded while another command waits for the shop stays, and counts once", () => inWorkspace(ROWS, async (ws) => {
  await writeModel(ws, "van", { steps: [[["3713", 0, 1]]] });
  const both = [record(1, { state: "paid" }), record(2, { models: ["x"], lines: [{ part: "3713", colour: 0, count: 1 }], expiresAt: LATER })];
  const play = (): Played => {
    const p = playShop();
    for (const n of [1, 2]) p.orders.set(codeOf(n), { state: "paid", expiresAt: LATER });
    return p;
  };
  const text = readFileSync(ws.inventoryLotsCsv, "utf8");
  // While the first order itself is asked for, while a later one is, while one is given up and while one is sent.
  for (const [on, run] of [[codeOf(1), askOrders], [codeOf(2), askOrders], ["DELETE", (shop) => dropOrder(2, shop)], ["orders", (shop) => sendOrder("van", shop)]] as [string, (shop: Played["shop"]) => Promise<unknown>][]) {
    writeFileSync(ws.inventoryLotsCsv, text);
    writeOrders(on === "orders" ? [both[0]] : both);
    const p = play();
    if (on === "orders") await prepare(p, "van");
    p.answer = ({ path, method }) => {
      if (path.endsWith(`/${on}/state`) || method === on || path === `/api/shop/${on}`) recordArrival(1);
      return undefined;
    };
    await run(p.shop);
    assert.deepEqual([readOrders()[0].state, readOrders().length, qtyOf("32198")], ["arrived", 2, 9], on);
    recordArrival(1);
    assert.equal(qtyOf("32198"), 9);
  }
}));

test("an order whose arrival is half written stays as it is, whatever the shop says of it meanwhile", () => inWorkspace(ROWS, async (ws) => {
  writeOrders([record(1, { state: "paid" })]);
  const arriving = { before: hashOf(readFileSync(ws.inventoryLotsCsv, "utf8")), after: "1".repeat(64) };
  const p = playShop();
  p.orders.set(codeOf(1), { state: "closed", expiresAt: LATER });
  p.answer = () => void changeOrder((all) => ({ ...orderOf(all, 1), arriving }));
  await askOrders(p.shop);
  assert.deepEqual(readOrders(), [record(1, { state: "paid", arriving })]);
}));

test("a state never goes back, and one order is written without the others", () => inWorkspace(ROWS, () => {
  writeOrders([record(1, { state: "shipped" }), record(2)]);
  assert.equal(changeOrder((all) => ({ ...orderOf(all, 1), state: "open" })).state, "shipped");
  changeOrder((all) => {
    all[0].title = "another";
    return { ...orderOf(all, 2), state: "closed" };
  });
  assert.deepEqual(readOrders().map((o) => o.state), ["shipped", "closed"]);
  assert.equal(readOrders()[0].title, record(1).title);
}));

test("commands at the same moment lose no write, and a lock left behind blocks none for good", () => inWorkspace(ROWS, async (ws) => {
  const lock = join(ws.inventoryDir, "orders.lock");
  writeOrders([1, 2, 3, 4].map((n) => record(n, { state: "paid" })));
  const run = (n: number): Promise<number | null> => new Promise((done) => spawn(process.execPath, [join(APP, "bin/brickineer.ts"), "order", "--arrived", String(n)], { stdio: "ignore" }).on("close", done));
  writeFileSync(lock, "");
  const running = Promise.all([1, 2, 3, 4, 1, 2].map(run));
  await new Promise((done) => setTimeout(done, 2500)); // all of them wait by now
  assert.deepEqual([...new Set(readOrders().map((o) => o.state))], ["paid"]);
  rmSync(lock);
  assert.deepEqual(await running, [0, 0, 0, 0, 0, 0]);
  assert.deepEqual([readOrders().map((o) => o.state), qtyOf("32198"), existsSync(lock)], [["arrived", "arrived", "arrived", "arrived"], 24, false]);
  writeFileSync(lock, "");
  const old = new Date(Date.now() - 31_000);
  utimesSync(lock, old, old);
  changeOrder((all) => orderOf(all, 1));
  assert.ok(!existsSync(lock));
}));

test("the record is written by one function alone", () => {
  const root = join(APP, "engine/src");
  assert.deepEqual(readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts") && /\bwriteOrders\b/.test(readFileSync(join(root, f), "utf8"))), ["order/orders.ts"]);
});

test("the family says how an open order ended only once its link is long over and the shop tells nothing", (t) => inWorkspace(ROWS, async () => {
  t.mock.method(console, "error", () => {}); // the lines before a request is tried again
  const down = playShop();
  down.answer = () => refusal(500, "");
  const end = async (n: number): Promise<number> => (await decideWithoutShop(n, "paid", down.shop), recordArrival(n).parts);
  writeOrders([record(1)]); // its link ended an hour ago
  for (const run of [() => end(1), () => dropOrder(1, down.shop, true)]) await assert.rejects(run(), /--without-shop is for one that ended more than a day ago/);
  const [soon] = await askOrders(down.shop);
  assert.doesNotMatch(soon.error!, /--without-shop/);
  down.clock = "2026-12-30T09:00:01.000Z";
  const [late] = await askOrders(down.shop);
  assert.match(late.error!, /cannot answer at the moment.*its link ended on 2026-12-29T09.*--arrived 1 --without-shop.*--drop 1 --without-shop/);
  assert.equal(readOrders()[0].state, "open", "nothing is guessed");
  assert.deepEqual([await end(1), readOrders()[0].state, qtyOf("32198")], [5, "arrived", 9]);
  writeOrders([record(1)]);
  const dropped = await dropOrder(1, down.shop, true);
  assert.deepEqual([dropped.state, dropped.error, qtyOf("32198")], ["closed", undefined, 9]);
  // The shop tells after all, and its word counts.
  const up = playShop();
  up.clock = down.clock;
  for (const state of ["paid", "closed"] as const) {
    writeOrders([record(1)]);
    up.orders.set(codeOf(1), { state, expiresAt: LATER });
    if (state === "paid") assert.match((await dropOrder(1, up.shop, true)).error!, /not given up: the shop can be asked, and it is paid/);
    else {
      await decideWithoutShop(1, "paid", up.shop);
      assert.throws(() => recordArrival(1), /order 1 is closed/);
    }
    assert.equal(readOrders()[0].state, state);
  }
}));

test("single parts are answered in the order they were asked, without a price", () => inWorkspace(ROWS, async () => {
  const p = playShop();
  p.stock = ({ part, colour }) => (part === "3713" ? { available: false, reason: "out_of_stock", stock: 1 } : colour === 14 ? { available: false, reason: "not_sold" } : THERE);
  const found = await askParts("32198:4:2,58120c01:0, 3713:0:7,32198:14", "de", p.shop);
  assert.deepEqual(found.map(({ part, colour, count, available, reason, stock }) => [part, colour, count, available, reason, stock]), [
    ["32198", 4, 2, true, undefined, undefined], ["58120c01", 0, 1, false, "electric", undefined], ["3713", 0, 7, false, "out_of_stock", 1], ["32198", 14, 1, false, "not_sold", undefined],
  ]);
  assert.equal(found[0].colourName, "Rot");
  assert.ok(found.every((f) => f.name !== "" && !("price" in f)));
  assert.deepEqual(checksOf(p)[0].map((l) => l.part), ["32198", "3713", "32198"]);
  assert.deepEqual(p.said, ["Checking 2 kinds of parts with the shop; this can take some minutes."]);
  const quiet = playShop();
  for (const bad of ["", "32198", "32198:red", "32198:4:0", "32198:4:2:1", "32198:4,,3713:0"]) await assert.rejects(askParts(bad, "CH", quiet.shop), /is no part:colour/, bad);
  await assert.rejects(askParts("no-such-part:4", "CH", quiet.shop), /no-such-part/);
  await assert.rejects(askParts(Array<string>(501).fill("32198:4").join(), "CH", quiet.shop), /501 parts are too many/);
  assert.equal(quiet.calls.length, 0);
}));

const serve = async (answer: (method: string, path: string) => [number, unknown]): Promise<{ server: Server; site: string; seen: string[] }> => {
  const seen: string[] = [];
  const server = createServer((request, response) => {
    seen.push(`${request.method} ${request.url}`);
    const [status, body] = answer(request.method!, request.url!);
    request.resume().on("end", () => response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body)));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { server, site: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen };
};

test("each form of the command asks the site of settings.local.json, never the workspace's, and prints no code but in a link", () => inWorkspace(ROWS, async (ws) => {
  await writeModel(ws, "cart");
  const own = await serve((method, path) => (path.endsWith("/check") ? [200, { currency: "CHF", lines: [{ available: true, price: 5 }], total: 5 }] : path === "/api/shop" ? [200, { countries: ["CH"] }] : [200, { state: method === "DELETE" ? "closed" : "open", expiresAt: LATER }]));
  const other = await serve(() => [500, {}]);
  try {
    const local = join(ws.dir, "local");
    mkdirSync(local);
    writeFileSync(join(local, "settings.local.json"), JSON.stringify({ librarySite: own.site }));
    writeFileSync(ws.settingsJson, JSON.stringify({ language: "de", librarySite: other.site }));
    const run = (...args: string[]): Promise<{ code: number | null; out: string; err: string }> => new Promise((done) => {
      const child = spawn(process.execPath, [join(APP, "bin/brickineer.ts"), "order", ...args], { env: { ...process.env, CLAUDE_PLUGIN_DATA: local, CLAUDE_PLUGIN_OPTION_WORKSPACE: ws.dir } });
      let [out, err] = ["", ""];
      child.stdout.on("data", (d) => (out += String(d)));
      child.stderr.on("data", (d) => (err += String(d)));
      child.on("close", (code) => done({ code, out, err }));
    });
    const reset = (state: OrderState = "open"): void => writeOrders([record(1, { state, expiresAt: LATER })]);
    const link = `${own.site}/shop/order/${codeOf(1)}`;
    const forms: [args: string[], state: OrderState, code: number, asked: RegExp | null][] = [
      [["cart", "--country", "CH"], "open", 1, /^GET .*state$/], [["cart", "--send"], "open", 1, /^GET .*state$/], [["--ask", "32198:4", "--country", "CH"], "open", 0, /^GET \/api\/shop$/],
      [[], "open", 0, /^GET .*state$/], [["--drop", "1"], "open", 0, /^DELETE /], [["--arrived", "1"], "paid", 0, null],
      [["--arrived", "1", "--without-shop"], "paid", 0, null], [["--drop", "1", "--without-shop"], "closed", 0, null],
    ];
    for (const [args, state, code, asked] of forms) {
      reset(state);
      own.seen.length = 0;
      const result = await run(...args);
      assert.equal(result.code, code, `${args.join(" ")}: ${result.err}`);
      if (asked === null) assert.deepEqual(own.seen, []);
      else assert.match(own.seen[0], asked, args.join(" "));
      assert.doesNotMatch((result.out + result.err).replaceAll(link, ""), new RegExp(codeOf(1)), args.join(" "));
      if (code === 0) JSON.parse(result.out);
    }
    assert.deepEqual(other.seen, []);
    own.server.close();
    reset();
    for (const args of [["--country", "CH"], ["cart"], ["cart", "--send", "--country", "CH"], ["--drop", "1", "--arrived", "1"], ["--site", other.site], ["--drop", "x"], ["--without-shop"], ["cart", "--ask", "32198:4", "--country", "CH"]]) assert.equal((await run(...args)).code, 1, args.join(" "));
    const bare = await run("--country", "CH");
    assert.match(bare.err, /brickineer order --ask <part:colour/);
  } finally {
    own.server.close();
    other.server.close();
  }
}));

test("a record that is damaged is named by its field, never with what stands there", () => inWorkspace(ROWS, async (ws) => {
  for (const [over, field] of [[{ code: "short-secret" }, "code"], [{ state: "lost" }, "state"], [{ models: ["../x"] }, "models"], [{ arriving: { before: "x" } }, "arriving"], [{ kept: "../../photos" }, "kept"], [{ kept: "out/order-kept/1" }, "kept"], [{ unpaidAt: "soon" }, "unpaidAt"], [{ lines: [{ part: "x" }] }, "lines"], [{ wheels: [{ part: "x", colour: 0, count: 1 }] }, "wheels"]] as const) {
    writeFileSync(ws.ordersJson, JSON.stringify([record(1), { ...record(2), ...over }]));
    assert.throws(() => readOrders(), (e: Error) => e.message === `${ws.ordersJson}: ${field} of entry 2 is not what an order has there`);
  }
  writeFileSync(ws.ordersJson, JSON.stringify([record(1), record(1)]));
  assert.throws(() => readOrders(), /two orders of one number/);
  writeFileSync(ws.ordersJson, "{");
  assert.throws(() => readOrders(), /is not valid JSON$/);
  assert.equal(serialiseLots(parseLots(readFileSync(ws.inventoryLotsCsv, "utf8"))), readFileSync(ws.inventoryLotsCsv, "utf8"));
}));
