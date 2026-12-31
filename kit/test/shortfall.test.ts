import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { checkInventory, partLimits } from "../../engine/src/checks/inventory.ts";
import type { BomLine } from "../../engine/src/checks/inventory.ts";
import { ModelView } from "../../engine/src/checks/view.ts";
import { getPart } from "../../engine/src/catalog/load.ts";
import type { CatalogPart } from "../../engine/src/catalog/types.ts";
import { toModelJson } from "../../engine/src/dsl/export.ts";
import type { ModelJson, PartRecord } from "../../engine/src/dsl/export.ts";
import { toMpd } from "../../engine/src/dsl/ldraw-output.ts";
import type { Model } from "../../engine/src/dsl/model.ts";
import { IDENTITY } from "../../engine/src/math.ts";
import type { Vec3 } from "../../engine/src/math.ts";
import { APP, WORKSPACE_ENV, workspacePaths } from "../../engine/src/paths.ts";
import { combine, PICTURE_SIDE, writeShortfall } from "../../engine/src/shortfall/page.ts";
import type { DrawColoured, ShortfallLine } from "../../engine/src/shortfall/page.ts";
import { air } from "../../test/fixtures/rigs/air.ts";
import { NO_CHROMIUM } from "../../test/fixtures/chromium.ts";
import { coloursShown, drawSheet, libraryOf, NO_PICTURES, NOT_DRAWN, published } from "../../test/fixtures/part-pictures.ts";
import { copyWorkspace, NO_GEOMETRY, NO_STOCK } from "../../test/fixtures/workspace.ts";

// A model of parts in a row that touch nothing: 3 bevel gears (4 scanned), 5 bricks 1 x 1 with hole (10 estimated) and one bush (plenty).
const USES: Record<string, number> = { "32198": 3, "6541": 5, "3713": 1 };

function smallModel(root: string, uses = USES): string {
  const dir = join(root, "small-cart");
  mkdirSync(dir, { recursive: true });
  const row = Object.entries(uses).flatMap(([part, n]) => Array.from({ length: n }, () => part)).map((part, i) => `  s.on(${JSON.stringify(part)}, [${4 * i}, 0, 0], "z");`);
  writeFileSync(join(dir, "model.ts"), `import { Sketch } from ${JSON.stringify(pathToFileURL(join(APP, "engine/src/sketch/sketch.ts")).href)};\nexport default () => {\n  const s = new Sketch("small-cart");\n${row.join("\n")}\n  s.step("Parts");\n  return s.build();\n};\n`);
  return dir;
}

const items = (xml: string): Record<string, number> =>
  Object.fromEntries([...xml.matchAll(/<ITEM><ITEMTYPE>P<\/ITEMTYPE><ITEMID>([^<]+)<\/ITEMID><MINQTY>(\d+)<\/MINQTY><\/ITEM>/g)].map((m) => [m[1], Number(m[2])]));

test("a model named twice needs twice its parts, short against the inventory's usable counts", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "brickineer-shortfall-"));
  try {
    const dir = smallModel(tmp);
    const result = await writeShortfall([dir, dir], { pictures: NO_PICTURES, out: join(tmp, "out") });
    const limitOf = partLimits();
    const expected = Object.entries(USES)
      .map(([part, n]) => ({ part, needed: 2 * n, ...limitOf(getPart(part)) }))
      .map((e) => ({ ...e, shortfall: Math.max(0, e.needed - e.limit) }))
      .filter((e) => e.shortfall > 0);
    assert.deepEqual(expected.map((e) => e.part).sort(), ["32198", "6541"]);
    assert.deepEqual(result.models, ["small-cart", "small-cart"]);
    assert.deepEqual(result.parts.map(({ part, needed, limit, owned, shortfall, models }) => ({ part, needed, limit, owned, shortfall, models })),
      expected.map(({ part, needed, limit, owned, shortfall }) => ({ part, needed, limit, owned, shortfall, models: ["small-cart"] })).sort((a, b) => a.part.localeCompare(b.part)));
    assert.deepEqual(items(readFileSync(result.xml, "utf8")), Object.fromEntries(expected.map((e) => [e.part, e.shortfall])));
    assert.match(readFileSync(result.page, "utf8"), /<html lang="de">/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("a part the estimated count would cover is marked to be counted first", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "brickineer-shortfall-"));
  try {
    const dir = smallModel(tmp);
    for (const [language, text] of [["de", "Zählt zuerst nach: Geschätzt habt ihr genug."], ["en", "Count first: by estimate you have enough."]] as const) {
      const result = await writeShortfall([dir, dir], { pictures: NO_PICTURES, out: join(tmp, "out"), language });
      assert.deepEqual(result.parts.map(({ part, needed, owned, limit, recount }) => [part, needed, owned, limit, recount]), [["32198", 6, 4, 4, false], ["6541", 10, 10, 7, true]]);
      const [, bevel, brick] = readFileSync(result.page, "utf8").split('<li class="part"');
      assert.deepEqual([bevel, brick].map((row) => row.includes(text)), [false, true], language);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

// What the page of a small model that uses these parts says in a workspace whose inventory has these lots.
async function pageWith(lots: string[], uses: Record<string, number>): Promise<{ parts: ShortfallLine[]; page: string; xml: string }> {
  const tmp = mkdtempSync(join(tmpdir(), "brickineer-shortfall-"));
  const own = workspacePaths(join(tmp, "nothing"));
  copyWorkspace(own.dir, NO_STOCK);
  mkdirSync(own.inventoryDir);
  writeFileSync(own.inventoryLotsCsv, ["part_id,color_id,color,name,qty,source", ...lots, ""].join("\n"));
  const given = process.env[WORKSPACE_ENV];
  process.env[WORKSPACE_ENV] = own.dir;
  try {
    const { parts, page, xml } = await writeShortfall([smallModel(tmp, uses)], { pictures: NO_PICTURES, draw: NOT_DRAWN, out: join(tmp, "out"), language: "en" });
    return { parts, page: readFileSync(page, "utf8"), xml: readFileSync(xml, "utf8") };
  } finally {
    if (given === undefined) delete process.env[WORKSPACE_ENV];
    else process.env[WORKSPACE_ENV] = given;
    rmSync(tmp, { recursive: true, force: true });
  }
}

const MOTOR = "71427c01";
const motors = (count: number): string => `${MOTOR},5,Red,Electric 9V Mini-Motor,${count},counted`;

test("with an empty stock the page is the list of all parts and speaks of none that is missing or owned", async () => {
  const { parts, page, xml } = await pageWith([], USES);
  assert.deepEqual(Object.fromEntries(parts.map((p) => [p.part, p.shortfall])), USES);
  assert.ok(parts.every((p) => p.colour !== undefined), "each in the colour it is drawn in");
  assert.equal([...xml.matchAll(/<COLOR>/g)].length, parts.length);
  assert.match(page, /<h1>Parts to order<\/h1>/);
  assert.match(page, /because apart from electric parts your inventory is empty/);
  assert.match(page, /<p class="missing">5×/);
  assert.doesNotMatch(page, /owned|usable|Missing parts/);
});

test("a stock of electric parts alone gives the same list, less what is owned", async () => {
  const enough = await pageWith([motors(2)], { ...USES, [MOTOR]: 2 });
  assert.deepEqual(enough, await pageWith([], USES), "a motor recorded in another colour is not to buy");
  const { parts, page } = await pageWith([motors(1)], { ...USES, [MOTOR]: 2 });
  assert.deepEqual(parts.filter((p) => p.colour === undefined).map((p) => [p.part, p.shortfall]), [[MOTOR, 1]]);
  assert.match(page, /<h1>Parts to order<\/h1>/);
  const { page: usual, parts: missing } = await pageWith([motors(2), "3713,86,Light Bluish Gray,Technic Bush,1,counted"], USES);
  assert.match(usual, /<h1>Missing parts<\/h1>/, "one brick makes it the list of what is missing");
  assert.ok(missing.every((p) => p.colour === undefined));
});

test("models that use equivalent parts need them together", () => {
  const bomOf = (name: string, part: string): { name: string; bom: BomLine[] } => {
    const parts = [0, 1, 2].map((i) => ({ id: `p${i}`, part, color: 0, rotation: IDENTITY, position: [80 * i, 0, 0] as Vec3 }));
    return { name, bom: (checkInventory(new ModelView({ name, parts, connections: [], strands: [], joints: [], steps: [] })).data as { bom: BomLine[] }).bom };
  };
  const [worm, wormWithHole] = [bomOf("a", "4716"), bomOf("b", "32905")];
  assert.deepEqual([worm, wormWithHole].flatMap((m) => m.bom.map((l) => [l.needed, l.limit, l.shortfall])), [[3, 4, 0], [3, 4, 0]]);
  assert.deepEqual(combine([worm, wormWithHole]).map(({ part, needed, limit, shortfall, models }) => ({ part, needed, limit, shortfall, models })), [{ part: "4716", needed: 6, limit: 4, shortfall: 2, models: ["a", "b"] }]);
});

// Runs in a workspace whose inventory is these rows of part, BrickLink colour, count and source.
async function owning<T>(rows: string[], run: () => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-shortfall-ws-"));
  const before = process.env[WORKSPACE_ENV];
  try {
    copyWorkspace(dir);
    writeFileSync(workspacePaths(dir).inventoryLotsCsv, ["part_id,color_id,color,name,qty,source", ...rows.map((row) => row.split(",")).map(([id, colour, n, source]) => `${id},${colour},A colour,A part,${n},${source}`), ""].join("\n"));
    process.env[WORKSPACE_ENV] = dir;
    return await run();
  } finally {
    process.env[WORKSPACE_ENV] = before;
    rmSync(dir, { recursive: true, force: true });
  }
}

const SCHEME = { body: 14, frame: 72, accent: 4 };

test("two models add their needs by colour", async () => {
  const bomOf = (name: string, colours: Partial<ModelJson>, ...rows: [part: string, color: number | null, n: number][]): { name: string; bom: BomLine[] } => {
    const parts = rows.flatMap(([part, color, n], row) => Array.from({ length: n }, (_, i): PartRecord => ({ id: `p${row}-${i}`, part, color: color ?? 72, ...(color === null ? {} : { own: true }), rotation: IDENTITY, position: [80 * i, 0, 80 * row] })));
    return { name, bom: (checkInventory(new ModelView({ name, parts, connections: [], strands: [], joints: [], steps: [], ...colours })).data as { bom: BomLine[] }).bom };
  };
  const body: Partial<ModelJson> = { buy: true, scheme: SCHEME };
  await owning(["4716,3,3,scan", "32905,11,2,scan"], async () => {
    const boms = [bomOf("a", body, ["4716", 14, 2], ["4716", null, 1]), bomOf("b", body, ["32905", 14, 2], ["32905", null, 1]), bomOf("c", { buy: true }, ["32905", 14, 1])];
    assert.ok(boms.flatMap((b) => b.bom).every((l) => l.shortfall === 0), "each alone lacks nothing");
    const lines = combine(boms).map(({ part, colour, needed, limit, shortfall, look, models }) => ({ part, colour, needed, limit, shortfall, look, models }));
    assert.deepEqual(lines, [
      { part: "4716", colour: 14, needed: 4, limit: 3, shortfall: 1, look: false, models: ["a", "b"] },
      { part: "4716", colour: null, needed: 3, limit: 2, shortfall: 1, look: false, models: ["a", "b", "c"] },
    ]);
    // One that may not buy, and one without a scheme, ask for any colour.
    assert.deepEqual(combine([boms[2], boms[2], bomOf("d", { scheme: SCHEME }, ["4716", 14, 5])]).map((l) => [l.colour, l.needed, l.shortfall]), [[null, 7, 2]]);
  });
});

// A model in a scheme that may buy, with its .mpd: 3 bevel gears of the body, 2 red ones and 2 of the frame, or as many of another part.
async function schemed(root: string, part = "32198"): Promise<string> {
  const dir = join(root, "red-cart");
  mkdirSync(dir, { recursive: true });
  const row = ["body", "body", "body", "accent", "accent", "frame", "frame"].map((role, i) => `  s.on("${part}", [${4 * i}, 0, 0], "z", { color: "${role}" });`);
  writeFileSync(join(dir, "model.ts"), `import { Sketch } from ${JSON.stringify(pathToFileURL(join(APP, "engine/src/sketch/sketch.ts")).href)};\nexport default () => {\n  const s = new Sketch("red-cart", { buy: true, scheme: ${JSON.stringify(SCHEME)} });\n${row.join("\n")}\n  s.step("Parts");\n  return s.build();\n};\n`);
  const module = (await import(pathToFileURL(join(dir, "model.ts")).href)) as { default: () => Model };
  writeFileSync(join(dir, "red-cart.mpd"), toMpd(module.default()));
  return dir;
}

test("the wanted list names a colour where one is wanted, by BrickLink's number", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "brickineer-shortfall-"));
  try {
    await owning(["32198,3,1,scan", "32198,11,1,set"], async () => {
      const dir = await schemed(tmp);
      for (const [language, missing] of [["en", ["2 missing, in red", "2 missing, in yellow", "1 missing"]], ["de", ["2 fehlen, in Rot", "2 fehlen, in Gelb", "1 fehlen"]]] as const) {
        const result = await writeShortfall([dir], { pictures: NO_PICTURES, draw: NOT_DRAWN, out: join(tmp, "out"), language });
        assert.deepEqual(result.parts.map((l) => [l.part, l.colour, l.shortfall]), [["32198", 4, 2], ["32198", 14, 2], ["32198", undefined, 1]]);
        assert.deepEqual(readFileSync(result.xml, "utf8").match(/<ITEMID>.*(?=<\/ITEM>)/g), ["<ITEMID>32198</ITEMID><COLOR>5</COLOR><MINQTY>2</MINQTY>", "<ITEMID>32198</ITEMID><COLOR>3</COLOR><MINQTY>2</MINQTY>", "<ITEMID>32198</ITEMID><MINQTY>1</MINQTY>"]);
        assert.deepEqual([...readFileSync(result.page, "utf8").matchAll(/<p class="missing">([^<]*)</g)].map((m) => m[1]), missing);
      }
    });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("a part whose recorded colour is another is not said to be looked for", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "brickineer-shortfall-"));
  try {
    for (const [source, look] of [["scan", true], ["estimate", true], ["set", false], ["ordered", false]] as const) {
      await owning(["32198,3,1,scan", `32198,86,12,${source}`], async () => {
        const dir = await schemed(join(tmp, source));
        for (const [language, text] of [["en", "Look for it first: you have this part, and nobody has recorded in which colour."], ["de", "Schaut zuerst nach: Ihr habt dieses Teil, und die Farbe hat niemand erfasst."]] as const) {
          const result = await writeShortfall([dir], { pictures: NO_PICTURES, draw: NOT_DRAWN, out: join(tmp, "out"), language });
          assert.deepEqual(result.parts.map((l) => [l.colour, l.shortfall, l.look]), [[4, 2, look], [14, 2, look]], source);
          assert.equal(readFileSync(result.page, "utf8").split(text).length - 1, look ? 2 : 0, `${source} ${language}`);
        }
      });
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("a line in a colour its part does not exist in says so, and none where that is not known", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "brickineer-shortfall-"));
  try {
    // The pin exists in black alone, by the fixture's source or by one with another name; of the axle only what sets show is known.
    for (const [part, source, printed] of [["2780", "Rebrickable", "Rebrickable"], ["2780", "Brick & Almanac", "Brick &amp; Almanac"], ["32073", null, null]] as const) await owning(["3713,3,1,scan"], async () => {
      const file = workspacePaths(process.env[WORKSPACE_ENV]!).catalogJson;
      const { parts, ...rest } = JSON.parse(readFileSync(file, "utf8")) as { parts: CatalogPart[] };
      writeFileSync(file, JSON.stringify({ ...rest, parts: parts.map((p) => (source !== null && p.id === part ? { ...p, colours: { ...p.colours, source } } : p)) }));
      const dir = await schemed(join(tmp, printed ?? "none"), part);
      for (const [language, text] of [["en", `By ${printed} no set has it in this colour.`], ["de", `Laut ${printed} kommt es in keinem Set in dieser Farbe vor.`]] as const) {
        const result = await writeShortfall([dir], { pictures: NO_PICTURES, draw: NOT_DRAWN, out: join(tmp, "out"), language });
        assert.deepEqual(result.parts.map((l) => [l.colour, l.absent]), [[4, source], [14, source], [undefined, undefined]]);
        const [, ...rows] = readFileSync(result.page, "utf8").split('<li class="part"');
        assert.deepEqual(rows.map((row) => row.includes(text)), [source !== null, source !== null, false], language);
        assert.ok(source !== null || rows.every((row) => !/no set has it|in keinem Set/.test(row)), language);
      }
    });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("the page names what is cut to length, each kind once with its whole length, and the wanted list does not", { skip: NO_GEOMETRY }, async () => {
  const tmp = mkdtempSync(join(tmpdir(), "brickineer-shortfall-"));
  const rig = async (name: string, hoses: string): Promise<string> => {
    const dir = join(tmp, name);
    mkdirSync(dir);
    writeFileSync(join(dir, "model.ts"), `import { air } from ${JSON.stringify(pathToFileURL(join(APP, "test/fixtures/rigs/air.ts")).href)};\nexport default () => air(${hoses});\n`);
    const module = (await import(pathToFileURL(join(dir, "model.ts")).href)) as { default: () => Model };
    writeFileSync(join(dir, `${name}.mpd`), toMpd(module.default()));
    return dir;
  };
  try {
    const [lift, dry] = [await rig("lift", ""), await rig("dry", "{ hoses: [] }")];
    const { bom } = checkInventory(new ModelView(toModelJson(air()))).data as { bom: BomLine[] };
    const cm = bom.reduce((n, l) => n + (l.cut ?? 0) * l.needed, 0);
    assert.ok(cm > 0);
    for (const [language, says, name, pieces] of [["en", "Cut these from what you have; the stock does not count them:", "Pneumatic hose", "pieces"], ["de", "Schneidet das von dem ab, was ihr habt; der Bestand zählt es nicht:", "Luftschlauch", "Stücken"]] as const) {
      const result = await writeShortfall([lift, dry, lift], { pictures: NO_PICTURES, out: join(tmp, "out"), language });
      assert.deepEqual(result.cut, [{ part: "5102", cm: 2 * cm, pieces: 6 }]);
      const page = readFileSync(result.page, "utf8");
      assert.equal(page.split(says).length - 1, 1, language);
      assert.deepEqual([...page.matchAll(/<li class="cut">([^<]*)</g)].map((m) => m[1]), [`${name}, ${2 * cm} cm in 6 ${pieces}`]);
      assert.ok(result.parts.length > 0 && result.parts.every((l) => l.part !== "5102"));
      assert.doesNotMatch(readFileSync(result.xml, "utf8"), /5102/);
      const none = await writeShortfall([dry], { pictures: NO_PICTURES, out: join(tmp, "dry-out"), language });
      assert.deepEqual(none.cut, []);
      assert.ok(!/class="cut"/.test(readFileSync(none.page, "utf8")) && !readFileSync(none.page, "utf8").includes(says), language);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("a model that does not build is an error naming it", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "brickineer-shortfall-"));
  try {
    mkdirSync(join(tmp, "broken"));
    writeFileSync(join(tmp, "broken/model.ts"), `export default () => { throw new Error("no fit"); };\n`);
    await assert.rejects(writeShortfall([join(tmp, "broken")], { pictures: NO_PICTURES, out: join(tmp, "out") }), /broken does not build: no fit/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("the page lists the missing parts under the models' titles and exports the wanted list", { skip: NO_CHROMIUM, timeout: 60000 }, async () => {
  const tmp = mkdtempSync(join(tmpdir(), "brickineer-shortfall-"));
  const browser = await chromium.launch();
  try {
    const dir = smallModel(tmp);
    writeFileSync(join(dir, "model.ts"), `${readFileSync(join(dir, "model.ts"), "utf8")}export const title = "Small Cart";\n`);
    const result = await writeShortfall([dir, dir], { pictures: NO_PICTURES, out: join(tmp, "out"), language: "en" });
    const page = await (await browser.newContext({ acceptDownloads: true })).newPage();
    await page.goto(pathToFileURL(result.page).href);
    assert.equal(await page.locator("li.part").count(), 2);
    assert.equal(await page.locator("input, button").count(), 0);
    assert.match(await page.locator("main").innerText(), /For Small Cart\n[^]*75 % of an estimated count is usable/);
    assert.doesNotMatch(await page.locator("main").innerText(), /small-cart/);
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Export wanted list" }).click()]);
    assert.equal(download.suggestedFilename(), "wanted-list.xml");
    assert.equal(readFileSync(await download.path(), "utf8"), readFileSync(result.xml, "utf8"));
  } finally {
    await browser.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("the page is one file that shows its pictures from any folder, each sheet in it once", { skip: NO_CHROMIUM, timeout: 60000 }, async () => {
  const tmp = mkdtempSync(join(tmpdir(), "brickineer-shortfall-"));
  const browser = await chromium.launch();
  try {
    const dir = smallModel(tmp);
    const grid = { cols: 2, rows: 1 };
    const { answer } = published(1, grid, [await drawSheet(browser, grid, ["red", "lime"]), await drawSheet(browser, grid, ["blue", "yellow"])], ["3001", "32198", "6541", "3713"]);
    const { page: file, warning } = await writeShortfall([dir, dir], { pictures: { client: libraryOf(answer).client, dir: join(tmp, "kept") }, out: join(tmp, "out") });
    assert.equal(warning, null);
    assert.equal(readFileSync(file, "utf8").match(/data:image\/webp/g)?.length, 2);
    mkdirSync(join(tmp, "sent"));
    renameSync(file, join(tmp, "sent/parts.html"));
    for (const gone of ["out", "kept"]) rmSync(join(tmp, gone), { recursive: true });
    const page = await browser.newPage();
    await page.goto(pathToFileURL(join(tmp, "sent/parts.html")).href);
    for (const [id, colour] of [["32198", "0,255,0"], ["6541", "0,0,255"]]) assert.deepEqual(await coloursShown(page.locator(`[data-part="${id}"] .pic`)), Array(5).fill(colour), id);
    const without = await writeShortfall([dir, dir], { pictures: NO_PICTURES, out: join(tmp, "out") });
    assert.match(without.warning!, /^no pictures for 2 parts: /);
    assert.match(readFileSync(without.page, "utf8"), /<div class="ph">32198<\/div>/);
  } finally {
    await browser.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});

// A library whose one sheet has a picture of each of these parts; the bytes are no picture, only a sheet's.
const catalogued = (...ids: string[]): ReturnType<typeof libraryOf> => libraryOf(published(1, { cols: ids.length, rows: 1 }, [Buffer.from("RIFF0000WEBPsheet")], ids).answer);

test("a line wanted in a colour shows the part drawn in it, one that cannot be drawn its number, and one in any colour the catalogue's picture", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "brickineer-shortfall-"));
  const red = Buffer.from("the red one");
  const asked: [part: string, colour: number, size: number][] = [];
  const draw: DrawColoured = async (parts, size, lost) => parts.map(({ part, colour }) => {
    asked.push([part.id, colour, size]);
    if (colour === 4) return red;
    lost.push("no yellow today");
    return null;
  });
  const shown = (page: string): string[] => readFileSync(page, "utf8").split('<li class="part"').slice(1).map((row) => /<(?:img|span|div) class="(?:pic|ph)[^>]*>/.exec(row)![0]);
  try {
    await owning(["3713,3,1,scan"], async () => {
      const dir = await schemed(tmp);
      const options = { pictures: { client: catalogued("32198").client, dir: join(tmp, "kept") }, out: join(tmp, "out") };
      const { page, warning } = await writeShortfall([dir], { ...options, draw });
      assert.deepEqual(asked, [["32198", 4, PICTURE_SIDE], ["32198", 14, PICTURE_SIDE]]);
      const [first, second, any] = shown(page);
      assert.equal(first, `<img class="pic" src="data:image/webp;base64,${red.toString("base64")}" alt="">`);
      assert.equal(second, '<div class="ph">');
      assert.match(any, /^<span class="pic sheet-0"/);
      assert.equal(warning, "no pictures in their colour for 1 parts: no yellow today");

      const failed = await writeShortfall([dir], { ...options, draw: async () => { throw new Error("no LDraw files"); } });
      assert.deepEqual(shown(failed.page).map((tag) => tag.slice(0, 5)), ["<div ", "<div ", "<span"]);
      assert.equal(failed.warning, "no pictures in their colour for 2 parts: no LDraw files");
    });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("a page whose every line has a colour asks for no sheet and holds none", async () => {
  const tmp = mkdtempSync(join(tmpdir(), "brickineer-shortfall-"));
  try {
    await owning([], async () => {
      const { client, asked } = catalogued(...Object.keys(USES));
      const { page, warning } = await writeShortfall([smallModel(tmp)], { pictures: { client, dir: join(tmp, "kept") }, draw: async (parts) => parts.map(({ part }) => Buffer.from(part.id)), out: join(tmp, "out") });
      assert.deepEqual([asked, warning], [[], null]);
      const html = readFileSync(page, "utf8");
      assert.equal(html.match(/data:image\/webp/g)?.length, Object.keys(USES).length);
      assert.doesNotMatch(html, /sheet-/);
    });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("the page shows each part in the colour it is wanted in, and a second page draws nothing", { skip: NO_GEOMETRY || NO_CHROMIUM, timeout: 120000 }, async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), "brickineer-shortfall-"));
  const browser = await chromium.launch();
  try {
    await owning(["3713,3,1,scan"], async () => {
      const dir = await schemed(tmp);
      const launch = t.mock.method(chromium, "launch");
      const write = async (): Promise<string> => {
        const { page, warning } = await writeShortfall([dir], { pictures: NO_PICTURES, out: join(tmp, "out") });
        assert.match(warning!, /^no pictures for 1 parts: [^\n]*$/, "of the line in any colour alone");
        return readFileSync(page, "utf8");
      };
      const first = await write();
      assert.equal(launch.mock.callCount(), 1);
      assert.equal(await write(), first);
      assert.equal(launch.mock.callCount(), 1, "the kept pictures are read");
    });
    const page = await browser.newPage();
    await page.goto(pathToFileURL(join(tmp, "out/index.html")).href);
    // Of each picture its side and the mean of its strongly coloured pixels.
    const seen = await page.locator("img.pic").evaluateAll((images) => images.map((el) => {
      const image = el as HTMLImageElement;
      const c = new OffscreenCanvas(image.naturalWidth, image.naturalHeight).getContext("2d")!;
      c.drawImage(image, 0, 0);
      const px = c.getImageData(0, 0, image.naturalWidth, image.naturalHeight).data;
      const [sum, n] = [[0, 0, 0], [0]];
      for (let i = 0; i < px.length; i += 4) if (Math.max(px[i], px[i + 1], px[i + 2]) - Math.min(px[i], px[i + 1], px[i + 2]) > 80) {
        n[0] += 1;
        for (const k of [0, 1, 2]) sum[k] += px[i + k];
      }
      return { side: image.naturalWidth, share: n[0] / (px.length / 4), mean: sum.map((v) => v / n[0]) };
    }));
    assert.deepEqual(seen.map(({ side }) => side), [PICTURE_SIDE, PICTURE_SIDE]);
    assert.ok(seen.every(({ share }) => share > 0.1), JSON.stringify(seen));
    const [red, yellow] = seen.map(({ mean }) => mean);
    assert.ok(red[0] > 2 * red[1] && yellow[1] > 0.6 * yellow[0] && yellow[1] > 1.5 * yellow[2], JSON.stringify(seen));
  } finally {
    await browser.close();
    rmSync(tmp, { recursive: true, force: true });
  }
});
