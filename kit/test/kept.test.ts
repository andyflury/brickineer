// A model that may buy keeps the pieces of its .mpd, so that it asks for parts once.
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { linkApp } from "../../engine/src/doctor.ts";
import { getPart } from "../../engine/src/catalog/load.ts";
import type { BomLine } from "../../engine/src/checks/inventory.ts";
import { checkModule, runChecks } from "../../engine/src/checks/run.ts";
import { toModelJson } from "../../engine/src/dsl/export.ts";
import { toMpd } from "../../engine/src/dsl/ldraw-output.ts";
import type { Model, Placed } from "../../engine/src/dsl/model.ts";
import { APP, WORKSPACE_ENV, workspacePaths } from "../../engine/src/paths.ts";
import { writeShortfall } from "../../engine/src/shortfall/page.ts";
import type { ShortfallLine } from "../../engine/src/shortfall/page.ts";
import { readOrders, writeOrders } from "../../engine/src/order/orders.ts";
import type { OrderRecord } from "../../engine/src/order/orders.ts";
import { piecesOf, wholeOf } from "../../engine/src/order/list.ts";
import { saveMpd } from "../../engine/src/sketch/sketch.ts";
import { NO_PICTURES, NOT_DRAWN } from "../../test/fixtures/part-pictures.ts";
import { record } from "../../test/fixtures/shop.ts";
import { copyWorkspace, NO_GEOMETRY } from "../../test/fixtures/workspace.ts";

// A workspace with one model, a shed on sills: a floor and walls in layers, two struts, and a porch that stands in it only as its mirror image, with a layer and a strut of its own.
const root = mkdtempSync(join(tmpdir(), "brickineer-kept-"));
after(() => rmSync(root, { recursive: true, force: true }));
const ws = workspacePaths(root);
copyWorkspace(root);
linkApp(root, APP);
process.env[WORKSPACE_ENV] = root;
const dir = join(ws.modelsDir, "shed");
const url = pathToFileURL(join(dir, "model.ts")).href;
const mpd = join(dir, "shed.mpd");
mkdirSync(dir, { recursive: true });
const SHED = `import { rect, rim, Sketch } from ${JSON.stringify(pathToFileURL(join(APP, "engine/src/sketch/sketch.ts")).href)};
export function make({ buy = true, porch = "porch", deep = 6, reach = 10, color = 4 } = {}) {
  const p = new Sketch(porch);
  p.layer(rect(0, 0, 5, deep), 0, { kind: "plate", label: "step" });
  p.layer(rect(0, 0, 5, deep), 1, { kind: "plate", label: "step" });
  p.strut([0, 12, 0], [reach, 12, 0], { label: "rail" });
  p.step("Lay the step");
  const s = new Sketch("shed", { buy });
  for (const k of [0, 10]) for (const i of [0, 4, 8, 12]) s.brick("3001", [i, k], 0, { label: "sill" });
  s.layer(rect(0, 0, 16, 12), 3, { kind: "plate", layers: 2, label: "floor", color });
  s.layer(rim(0, 0, 16, 12), 5, { layers: 3, label: "wall" });
  for (const k of [0, 1]) s.strut([0, 20, k], [10, 20, k], { label: "brace" });
  s.place(p, [30, 0, 0], { mirror: "x" });
  s.step("Build the shed");
  return s.build();
}
// A floor and a strut under a body that has its own.
export function bodied() {
  const s = new Sketch("shed", { buy: true, scheme: { body: 14, frame: 72, accent: 4 } });
  s.cover(() => {
    s.layer(rect(0, 0, 8, 6), 6, { kind: "plate", label: "roof" });
    s.strut([0, 12, 0], [10, 12, 0], { label: "ridge" });
  });
  for (const k of [0, 4]) s.brick("3001", [0, k], 0, { label: "sill" });
  s.layer(rect(0, 0, 8, 6), 3, { kind: "plate", layers: 2, label: "floor" });
  s.strut([0, 8, 0], [10, 8, 0], { label: "beam" });
  s.step("Build it");
  return s.build();
}
// Two copies of a mirrored pair, each of its halves with a layer, and a field beside them.
export function copies(field) {
  const leaf = new Sketch("leaf");
  leaf.brick("3001", [0, 0], 0);
  leaf.layer(rect(0, 0, 4, 2), 3, { kind: "plate", label: "leaf" });
  leaf.step("Lay a leaf");
  const pair = new Sketch("pair");
  pair.place(leaf, [0, 0, 0]);
  pair.place(leaf, [10, 0, 0], { mirror: "x" });
  pair.step("Place both");
  const s = new Sketch("shed", { buy: true });
  s.place(pair, [0, 0, 0]);
  s.place(pair, [0, 0, 10]);
  if (field) s.layer(rect(30, 0, 8, 2), 0, { kind: "plate", label: "field" });
  s.step("Build the pairs");
  return s.build();
}
export function struts(more) {
  const s = new Sketch("shed", { buy: true });
  if (more) s.strut([0, 8, 5], [8, 8, 5], { label: "new" });
  s.strut([0, 5, 0], [8, 5, 0], { label: "old" });
  s.step("Lay the beams");
  return s.build();
}
// Two layers in the accent's colour, the first drawn only when more is asked.
export function reds(more) {
  const s = new Sketch("shed", { buy: true, scheme: { body: 14, frame: 72, accent: 4 } });
  if (more) s.layer(rect(0, 20, 8, 2), 0, { kind: "plate", label: "new", color: "accent" });
  s.layer(rect(0, 0, 8, 2), 0, { kind: "plate", label: "old", color: "accent" });
  s.step("Lay the plates");
  return s.build();
}
export function deck(...sills) {
  const s = new Sketch("shed", { buy: true });
  for (const k of sills) s.brick("3001", [0, k], 0, { label: "sill" });
  s.layer(rect(0, 0, 4, 12), 3, { kind: "plate", label: "floor" });
  s.step("Build the deck");
  return s.build();
}
export default () => make();
`;
writeFileSync(join(dir, "model.ts"), SHED);
interface Options { buy?: boolean; porch?: string; deep?: number; reach?: number; color?: number }
interface Shed { default: () => Model; make: (o?: Options) => Model; deck: (...sills: number[]) => Model; copies: (field: boolean) => Model; struts: (more: boolean) => Model; bodied: () => Model; reds: (more: boolean) => Model }
const { make, deck, copies, struts, bodied, reds } = (await import(url)) as Shed;

const HEAD = "part_id,color_id,color,name,qty,source";
// Plates and bricks that leave cells open and patches loose, one long beam for three struts. Laid anew with what it lacked, the shed would lack seven other parts.
const STOCK = { "3001": 12, "3004": 9, "3009": 1, "3010": 11, "3622": 11, "3020": 8, "3022": 8, "3023": 19, "32278": 1 };
let lots: string[] = [];
const save = (): void => writeFileSync(ws.inventoryLotsCsv, [HEAD, ...lots, ""].join("\n"));
// The stock by part, with no order.
const own = (stock: Record<string, number>): void => {
  rmSync(ws.ordersJson, { force: true });
  lots = Object.entries(stock).map(([id, n]) => `${id},0,Black,${getPart(id).name},${n},scan`);
  save();
};
beforeEach(() => {
  rmSync(mpd, { force: true });
  own(STOCK);
});

type List = Record<string, number>;
const listOf = (m: Model): List => {
  const { bom } = runChecks(toModelJson(m), { only: "inventory" }).checks[0].data as { bom: BomLine[] };
  return Object.fromEntries(bom.filter((l) => l.shortfall > 0).map((l) => [l.part, l.shortfall]).sort());
};
// The list as the family gets it, and the same recorded as a paid order.
const shown = async (of = dir): Promise<List> => Object.fromEntries((await writeShortfall([of], { pictures: NO_PICTURES, out: join(root, "list") })).parts.map((l) => [l.part, l.shortfall]).sort());
const orderLines = (lines: OrderRecord["lines"], over: Partial<OrderRecord> = {}): void => {
  const orders = readOrders();
  writeOrders([...orders, record(orders.length + 1, { models: ["shed"], whole: false, state: "paid", lines, ...over })]);
};
const order = (list: List): void => orderLines(Object.entries(list).map(([part, count]) => ({ part, colour: 0, count })));
const total = (list: List): number => Object.values(list).reduce((a, b) => a + b, 0);
const pieces = (m: Model, label: RegExp): Placed[] => m.flat().filter((p) => label.test(p.label ?? ""));
const places = (m: Model, label: RegExp): string[] => pieces(m, label).map((p) => `${p.part.id} ${p.position.join(" ")} ${p.rotation.join(" ")}`);
const skip = NO_GEOMETRY;

test("a model whose list is recorded as ordered lacks nothing and is built of the same pieces", { skip }, async () => {
  saveMpd(make(), url);
  const written = readFileSync(mpd, "utf8");
  const list = await shown();
  assert.ok(total(list) > 10 && list["32525"] === 2, JSON.stringify(list));
  assert.deepEqual(listOf(make()), list, "the check and the page have one list");
  order(list);
  for (const round of [1, 2]) {
    assert.deepEqual([listOf(make()), await shown()], [{}, {}], `round ${round}`);
    saveMpd(make(), url);
    assert.equal(readFileSync(mpd, "utf8"), written);
  }
  rmSync(mpd);
  assert.equal(total(listOf(make())), 7, "chosen anew from the stock with the ordered parts it would lack others");

  // With a scheme the parts of the body are ordered in its colour, yellow, and the others in any, here green.
  own({ "3001": 2, "3020": 4, "3022": 25, "32278": 1 });
  const { folder, file, module } = await laidOut("scheme/shed", { "scheme/shed/model.ts": SHED.replace("default () => make()", "default () => bodied()").replace(/label: "(roof|ridge)"/g, '$&, color: "body"') });
  const inColours = async (): Promise<ShortfallLine[]> => (await writeShortfall([folder], { pictures: NO_PICTURES, draw: NOT_DRAWN, out: join(root, "list") })).parts;
  const written2 = (): string => {
    saveMpd(module.default(), pathToFileURL(file).href);
    return readFileSync(join(folder, "shed.mpd"), "utf8");
  };
  const first = written2();
  const lacking = await inColours();
  assert.deepEqual(lacking.map((l) => [l.part, l.colour, l.shortfall]), [["3036", 14, 1], ["3036", undefined, 1], ["32525", 14, 1]], "a plate for the roof, one for the floor, and a beam for the ridge");
  orderLines(lacking.map((l) => ({ part: l.part, colour: l.colour ?? 2, count: l.shortfall })));
  for (const round of [1, 2]) assert.deepEqual([await inColours(), written2()], [[], first], `in colours, round ${round}`);
});

test("a layer asked for other cells is laid anew, takes no piece a kept one needs, and nothing else changes", { skip }, () => {
  own({ ...STOCK, "3022": 60 });
  saveMpd(make(), url);
  order(listOf(make()));
  const [before, wider] = [make(), make({ deep: 8 })];
  assert.deepEqual(places(wider, /^(sill|floor|wall|brace|rail)/), places(before, /^(sill|floor|wall|brace|rail)/));
  assert.equal(pieces(wider, /^step/).reduce((n, p) => n + p.part.connectors.filter((c) => c.type === "stud").length, 0), 2 * 5 * 8);
  assert.ok(Object.keys(listOf(wider)).every((id) => id === "3623" || id === "3023" || id === "3024"), JSON.stringify(listOf(wider)));
  assert.deepEqual(places(make({ color: 1 }), /./), places(before, /./), "a colour is no other piece");
});

test("a strut whose ends move is chosen anew, and the others keep their beams", { skip }, () => {
  saveMpd(make(), url);
  const [before, longer] = [make(), make({ reach: 12 })];
  order(listOf(before));
  assert.deepEqual(pieces(before, /^(brace|rail)/).map((p) => p.part.id), ["32278", "32525", "32525"]);
  assert.deepEqual(pieces(longer, /^(brace|rail)/).map((p) => p.part.id), ["32278", "32525", "41239"]);
  assert.deepEqual(places(longer, /^(sill|floor|wall|step)/), places(before, /^(sill|floor|wall|step)/));
});

test("a kept piece the stock no longer has is a line of the list, never another piece", { skip }, async () => {
  saveMpd(make(), url);
  const written = readFileSync(mpd, "utf8");
  order(await shown());
  lots = lots.map((l) => l.replace(/^3010,(.*),11,scan$/, "3010,$1,8,scan").replace(/^32278,(.*),1,scan$/, "32278,$1,0,scan"));
  save();
  assert.equal(toMpd(make()), written);
  assert.deepEqual(await shown(), { "3010": 3, "32278": 1 });
});

test("a sketch that has another name, as in a pose, keeps its pieces", { skip }, () => {
  saveMpd(make(), url);
  const before = make();
  order(listOf(before));
  assert.deepEqual(places(make({ porch: "porch-174" }), /./), places(before, /./));
});

test("a layer whose support alone changes keeps its pieces, and the check says what hangs loose and how to choose anew", { skip }, async () => {
  own({ "3001": 2, "3031": 3 });
  // Three plates 4 x 4, each seam over a sill; then the middle one over neither.
  const [held, apart] = [[3, 7], [1, 9]];
  const found = async (sills: number[]): Promise<string[]> => (await checkModule("shed", { default: () => deck(...sills) }, { out: join(root, "out") }, join(dir, "model.ts"))).reports[0].checks.flatMap((c) => c.findings).filter((f) => f.code === "floating" || f.code === "mpd-differs").map((f) => `${f.code} ${f.fix}`);
  saveMpd(deck(...held), url);
  assert.deepEqual(await found(held), []);
  assert.deepEqual(places(deck(...apart), /^floor/), places(deck(...held), /^floor/));
  const [differs, ...floating] = await found(apart);
  assert.match(differs, /^mpd-differs Run node .*model\.ts to write it again\. Layers and struts asked for the same keep the pieces it holds; before parts are ordered, delete it first to choose every piece anew\.$/);
  const loose = /^floating .* Or, only before parts are ordered, delete shed\.mpd, so that its layers are laid anew\.$/;
  assert.ok(floating.length > 0 && floating.every((f) => loose.test(f)), floating.join("\n"));
  // Written again as told, what hangs loose is all that is left, and its fix still names the way out.
  saveMpd(deck(...apart), url);
  assert.deepEqual(await found(apart), floating);
  rmSync(mpd);
  assert.deepEqual(await found(apart), []);
});

test("the kept pieces of every copy of a submodel are gone from the stock", { skip }, () => {
  own({ "3001": 4, "3022": 9, "3024": 16 });
  const before = copies(false);
  saveMpd(before, url);
  const after = copies(true);
  assert.deepEqual([pieces(before, /^leaf/).map((p) => p.part.id), listOf(before)], [Array(8).fill("3022"), {}]);
  assert.deepEqual(places(after, /^leaf/), places(before, /^leaf/));
  assert.deepEqual([pieces(after, /^field/).map((p) => p.part.id).sort(), listOf(after)], [["3022", ...Array(12).fill("3024")], {}]);
});

test("a new strut takes no beam that a kept one needs", { skip }, () => {
  own({ "40490": 1, "32525": 1 });
  saveMpd(struts(false), url);
  const m = struts(true);
  assert.deepEqual([pieces(m, /./).map((p) => [p.label, p.part.id]), listOf(m)], [[["new", "32525"], ["old", "40490"]], {}]);
});

test("a new layer in a colour takes no piece of it that a kept one needs", { skip }, () => {
  lots = [["3022", 5, 4], ["3023", 5, 8], ["3022", 0, 9]].map(([id, colour, n]) => `${id},${colour},A colour,${getPart(String(id)).name},${n},scan`);
  save();
  saveMpd(reds(false), url);
  const m = reds(true);
  assert.deepEqual([pieces(m, /^old/).map((p) => p.part.id), [...new Set(pieces(m, /^new/).map((p) => p.part.id))], listOf(m)], [Array(4).fill("3022"), ["3023"], {}]);
});

test("a model with covers keeps the pieces of its frame and those of its covers", { skip }, () => {
  own({ "3001": 2, "3022": 25, "32278": 1 });
  const before = bodied();
  assert.deepEqual([pieces(before, /^(beam|ridge)/).map((p) => `${p.label} ${p.part.id}`).sort(), before.bare!.flat().length], [["beam 32278", "ridge 32525"], before.flat().filter((p) => !p.cover).length], "the frame has the first choice");
  saveMpd(before, url);
  const list = listOf(before);
  assert.ok(total(list) > 1, JSON.stringify(list));
  order(list);
  const again = bodied();
  assert.deepEqual([listOf(again), toMpd(again), places(again.bare!, /./)], [{}, toMpd(before), places(before.bare!, /./)]);
});

// Where the files of a model lie, and which of them calls build().
const CALLED = 'export default () => make();\n';
const LAYOUTS: [name: string, model: string, files: Record<string, string>][] = [
  ["in a folder with brackets and a space", "Lego (Kinder)/shed", { "Lego (Kinder)/shed/model.ts": SHED }],
  ["in a folder with an umlaut and a time", "Modelle für Jonas 12:30:15/shed", { "Modelle für Jonas 12:30:15/shed/model.ts": SHED }],
  ["by a file beside it", "a/shed", { "a/shed/model.ts": `import { make } from "./build.ts";\n${CALLED}`, "a/shed/build.ts": SHED }],
  ["by a file in a folder of its own", "b/shed", { "b/shed/model.ts": `import { make } from "./lib/build.ts";\n${CALLED}`, "b/shed/lib/build.ts": SHED }],
  ["by a file several models share", "c/shed", { "c/shed/model.ts": `import { make } from "../shared.ts";\n${CALLED}`, "c/shared.ts": SHED }],
  ["by another model's model.ts", "d/shed", { "d/shed/model.ts": `import { make } from "../other/model.ts";\n${CALLED}`, "d/other/model.ts": SHED }],
  ["through many calls", "e/shed", { "e/shed/model.ts": 'import { deep } from "../shared.ts";\nexport default () => deep(30);\n', "e/shared.ts": `${SHED}export const deep = (n) => (n === 0 ? make() : deep(n - 1));\n` }],
];
async function laidOut(model: string, files: Record<string, string>): Promise<{ folder: string; file: string; module: Shed }> {
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  const file = join(root, model, "model.ts");
  return { folder: join(root, model), file, module: (await import(pathToFileURL(file).href)) as Shed };
}
for (const [name, model, files] of LAYOUTS) {
  test(`a model built ${name} keeps its pieces`, { skip }, async () => {
    const { folder, file, module } = await laidOut(model, files);
    // The pieces of the other model, laid from another stock, are not this one's.
    if (name.startsWith("by another")) {
      own({ "3001": 99, "3024": 9999, "3005": 9999, "32525": 9 });
      const other = (await import(pathToFileURL(join(folder, "../other/model.ts")).href)) as Shed;
      saveMpd(other.default(), pathToFileURL(join(folder, "../other/model.ts")).href);
      own(STOCK);
    }
    saveMpd(module.default(), pathToFileURL(file).href);
    const written = readFileSync(join(folder, "shed.mpd"), "utf8");
    assert.equal(written, toMpd(make()), "the pieces of the same model in a folder without an .mpd");
    order(await shown(folder));
    assert.deepEqual([await shown(folder), toMpd(module.default()) === written], [{}, true]);
    // The same through a link to the folder it lies in.
    const link = join(root, `link ${name}`);
    symlinkSync(join(folder, ".."), link);
    assert.deepEqual(await shown(join(link, "shed")), {});
  });
}

test("a model that may buy and that no function of its model.ts builds is a fault, and gets no list", { skip }, async () => {
  const { folder, file, module } = await laidOut("f/shed", { "f/shed/model.ts": 'export { default } from "./lib/build.ts";\n', "f/shed/lib/build.ts": SHED });
  const message = "the model may buy and would choose its pieces anew after an order: nothing shows that shed/model.ts builds it";
  const fix = "Let model.ts itself call what builds it: export default () => make().";
  const [report] = (await checkModule("shed", module, { out: join(root, "out"), only: "inventory" }, file)).reports;
  assert.deepEqual([report.ok, report.checks[0].findings.map((f) => [f.severity, f.code, f.message, f.fix])], [false, [["error", "build", message, fix]]]);
  saveMpd(module.default(), pathToFileURL(file).href);
  await assert.rejects(shown(folder), { message: `shed: ${message}. ${fix}` });
});

test("a list says that it is of the .mpd's pieces and how one of new pieces is made before an order", { skip }, async () => {
  saveMpd(make(), url);
  const { notes } = await writeShortfall([dir, dir], { pictures: NO_PICTURES, out: join(root, "list") });
  assert.deepEqual(notes, [`The list is of the pieces shed.mpd holds. Before any part of it is ordered, make it from pieces chosen anew: delete that file, run node ${join(dir, "model.ts")} and ask again. Once parts are ordered, never delete it.`]);
});

test("a model that was ordered whole lacks nothing but what its order left out", { skip }, async () => {
  saveMpd(make(), url);
  const { wants } = wholeOf(piecesOf("shed", make()));
  own({});
  const [first, ...others] = wants;
  orderLines(others.map(({ part, colour, count }) => ({ part, colour, count })), { whole: true });
  const elsewhere = others.filter((w) => w.part === first.part).reduce((n, w) => n + w.count, 0);
  assert.equal(elsewhere, 0);
  assert.deepEqual(await shown(), { [first.part]: first.count });
});

test("a model with an order is never told to have its .mpd deleted, and one whose order was closed is", { skip }, async () => {
  own({ "3001": 2, "3031": 3 });
  saveMpd(deck(3, 7), url);
  const fixes = async (): Promise<string[]> => (await checkModule("shed", { default: () => deck(1, 9) }, { out: join(root, "out") }, join(dir, "model.ts"))).reports[0].checks.flatMap((c) => c.findings).filter((f) => f.code === "floating" || f.code === "mpd-differs").map((f) => `${f.code} ${f.fix}`);
  const advice = async (): Promise<string[]> => {
    saveMpd(deck(3, 7), url);
    const told = await fixes();
    assert.ok(told.some((f) => f.startsWith("floating")) && told.some((f) => f.startsWith("mpd-differs")));
    writeFileSync(mpd, "0 FILE shed.ldr\n0 NOFILE\n0 FILE shed.ldr\n0 NOFILE\n");
    let fault = "";
    try {
      saveMpd(make(), url);
    } catch (e) {
      fault = (e as Error).message;
    }
    assert.match(fault, /cannot be read/);
    const report = (await checkModule("shed", { default: () => make() }, { out: join(root, "out") }, join(dir, "model.ts"))).reports[0];
    const unread = report.checks.flatMap((c) => c.findings).filter((f) => f.message.includes("cannot be read"));
    assert.ok(unread.length > 0);
    rmSync(mpd);
    saveMpd(make(), url);
    return [...told, ...unread.map((f) => f.fix ?? ""), ...(await writeShortfall([dir], { pictures: NO_PICTURES, out: join(root, "list") })).notes];
  };
  const deletes = /\bdelete\b(?! it\.$)/i;
  const without = await advice();
  assert.ok(without.length >= 4 && without.every((f) => deletes.test(f)), without.join("\n"));
  writeOrders([record(1, { models: ["shed"], state: "closed" })]);
  assert.deepEqual(await advice(), without);
  for (const state of ["open", "paid", "shipped", "arrived"] as const) {
    writeOrders([record(1, { models: ["shed"], state, lines: [] })]);
    const told = await advice();
    assert.ok(told.length >= 3 && !told.some((f) => deletes.test(f)), `${state}: ${told.join("\n")}`);
    assert.ok(told.includes("Restore the file: the parts of an order are the pieces it holds."), told.join("\n"));
  }
});

test("a model that may not buy follows the stock", { skip }, () => {
  const plenty = { "3001": 99, "3020": 99, "3004": 99, "3023": 99, "3024": 99, "32525": 9 };
  own(plenty);
  saveMpd(make({ buy: false }), url);
  own({ ...plenty, "3020": 0, "3022": 99 });
  const m = make({ buy: false });
  assert.deepEqual([m.faults.filter((f) => !f.note), listOf(m)], [[], {}]);
  assert.ok(m.flat().some((p) => p.part.id === "3022") && !m.flat().some((p) => p.part.id === "3020"));
});

test("a list is given only of the .mpd that model.ts builds", { skip }, async () => {
  const refused = { message: `shed.mpd is missing or not what model.ts builds, and the list is of the pieces it holds: run node ${join(dir, "model.ts")}, then ask again` };
  await assert.rejects(shown(), refused);
  saveMpd(make({ deep: 8 }), url);
  await assert.rejects(shown(), refused);
  saveMpd(make(), url);
  assert.ok(total(await shown()) > 0);
});

test("an .mpd that cannot be read is a fault and stays as it is", { skip }, () => {
  writeFileSync(mpd, "0 FILE shed.ldr\n0 NOFILE\n0 FILE shed.ldr\n0 NOFILE\n");
  assert.throws(() => saveMpd(make(), url), /^Error: shed is not finished, it has 1 fault:\n {2}shed\.mpd, whose pieces the model keeps, cannot be read: the file names shed\.ldr twice$/);
  assert.match(readFileSync(mpd, "utf8"), /^0 FILE shed\.ldr\n0 NOFILE\n0 FILE/);
});
