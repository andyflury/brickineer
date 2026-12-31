import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { parseCsv, writeCsv } from "../../engine/src/inventory/csv.ts";
import { bricklinkXml, byPartCsv, forClaudeMd, parseLots, rebuildInventory, serialiseLots } from "../../engine/src/inventory/rebuild.ts";
import { toldBy } from "../../engine/src/inventory/told.ts";
import { applyChanges, mergeInventory, parseChanges } from "../../engine/src/inventory/merge.ts";
import { identify, identifyImage, parseResponse } from "../../engine/src/inventory/identify.ts";
import type { Identification } from "../../engine/src/inventory/identify.ts";
import { writeInventory } from "../../engine/src/viewer/inventory-page.ts";
import { NO_CHROMIUM } from "../../test/fixtures/chromium.ts";
import { ownFolder } from "../../test/fixtures/ldraw.ts";
import { JPEG } from "../../test/fixtures/pictures.ts";
import { coloursShown, drawSheet, libraryOf, published } from "../../test/fixtures/part-pictures.ts";
import { FIXTURE_WORKSPACE } from "../../test/fixtures/workspace.ts";

const INVENTORY_DIR = FIXTURE_WORKSPACE.inventoryDir;

const HEADER = "part_id,color_id,color,name,qty,source\n";
const FIXTURE = `${HEADER}3713,9,Light Gray,Technic Bush,10,scan\n2780,11,Black,Technic Pin with Friction Ridges,40,estimate\n3713,86,Light Bluish Gray,Technic Bush,5,counted\n`;

const withDir = (fn: (dir: string) => void): void => {
  const dir = mkdtempSync(join(tmpdir(), "inventory-"));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

test("the generated inventory files match a fresh rebuild of inventory.csv", () => {
  const lots = parseLots(readFileSync(join(INVENTORY_DIR, "inventory.csv"), "utf8"));
  assert.equal(bricklinkXml(lots), readFileSync(join(INVENTORY_DIR, "inventory-bricklink.xml"), "utf8"));
  assert.equal(byPartCsv(lots), readFileSync(join(INVENTORY_DIR, "inventory-by-part.csv"), "utf8"));
  assert.equal(forClaudeMd(lots, toldBy(FIXTURE_WORKSPACE.catalogJson)), readFileSync(join(INVENTORY_DIR, "inventory-for-claude.md"), "utf8"));
});

test("a BrickLink list names a part by BrickLink's number where its id is another, with and without a colour", () => {
  const ids = (lots: Parameters<typeof bricklinkXml>[0]): string[] => [...bricklinkXml(lots).matchAll(/<ITEMID>(.*?)<\/ITEMID>/g)].map(([, id]) => id);
  assert.deepEqual(ids([{ part_id: "58119c01", color_id: "86", qty: 1 }, { part_id: "58119c01", qty: 1 }, { part_id: "58120c01", qty: 1 }]), ["59510c01", "59510c01", "58120c01"]);
});

test("inventory.csv survives a parse and rewrite unchanged", () => {
  const text = readFileSync(join(INVENTORY_DIR, "inventory.csv"), "utf8");
  assert.equal(serialiseLots(parseLots(text)), text);
});

test("CSV quoting follows the minimal rule", () => {
  assert.equal(writeCsv([["a", 'say "hi"', "x,y", 3]]), 'a,"say ""hi""","x,y",3\n');
  assert.deepEqual(parseCsv('a,"say ""hi""","x,y",3\r\n\nb,,c\n'), [["a", 'say "hi"', "x,y", "3"], ["b", "", "c"]]);
});

test("a quote mark inside a value is part of it, and one that hides rows is refused", () => {
  withDir((dir) => {
    const csv = join(dir, "inventory.csv");
    const rows = (...names: string[]): string => `${HEADER}${names.map((name, i) => `${i + 1},11,Black,${name},2,counted\n`).join("")}`;
    const inches = ['Tyre 3" wide', "Beam", "Pin", 'Tyre 4" wide'];
    assert.deepEqual(parseLots(rows(...inches)).map((l) => l.name), inches);
    assert.deepEqual(parseCsv('a, "x, y" ,b\n"",c'), [["a", " x, y ", "b"], ["", "c"]], "blanks round a quoted value");
    for (const [names, message] of [
      [['"Tyre', "Beam", '"Wheel'], /^Error: inventory\.csv row 2: text follows the closing quote mark of a value; /],
      [["Beam", '"Tyre', "Pin"], /^Error: inventory\.csv row 3: a quote mark opens a value and none closes it; /],
    ] as const) {
      writeFileSync(csv, rows(...names));
      assert.throws(() => mergeInventory(dir, [PIN]), message);
      assert.equal(readFileSync(csv, "utf8"), rows(...names));
    }
  });
});

test("a part number and a colour number are read without blanks, and one that can match no part is refused", () => {
  assert.deepEqual(parseLots(`${HEADER} 32523 , 11 ,Black,Beam,4,counted\n3713,,,Technic Bush,2,scan\n`).map((l) => [l.part_id, l.color_id]), [["32523", "11"], ["3713", "0"]], "no colour is BrickLink's number for none");
  assert.throws(() => parseLots(`${FIXTURE} ,11,Black,Beam,4,counted\n`), /^Error: inventory\.csv row 5: part_id is empty$/);
  assert.throws(() => parseLots(`${HEADER}32523,Black,Black,Beam,4,counted\n`), /^Error: inventory\.csv row 2: color_id "Black" is not a BrickLink colour number$/);
});

test("rebuild totals parts across colours, sorted by name, with the estimate basis", () => {
  withDir((dir) => {
    writeFileSync(join(dir, "inventory.csv"), FIXTURE);
    const r = rebuildInventory(dir);
    assert.deepEqual([r.partTypes, r.parts], [2, 55]);
    assert.equal(readFileSync(join(dir, "inventory-by-part.csv"), "utf8"), "part_id,name,qty\n3713,Technic Bush,15\n2780,Technic Pin with Friction Ridges,40\n");
    const xml = readFileSync(join(dir, "inventory-bricklink.xml"), "utf8");
    assert.match(xml, /<ITEMID>3713<\/ITEMID><COLOR>86<\/COLOR><MINQTY>5<\/MINQTY>/);
    const md = readFileSync(join(dir, "inventory-for-claude.md"), "utf8");
    assert.match(md, /## Axles and bushes\n\n\| Part \| Name \| Qty \| Basis \|\n\|---\|---\|---\|---\|\n\| 3713 \| Technic Bush \| 15 \| scan \|\n\n## Pins and connectors\n\n\| Part \| Name \| Qty \| Basis \|\n\|---\|---\|---\|---\|\n\| 2780 \| Technic Pin with Friction Ridges \| 40 \| est \|\n/);
  });
});

test("a part is grouped by what the library calls it and listed by the family's name for it", () => {
  withDir((dir) => {
    const inventory = join(dir, "inventory");
    const catalog = join(dir, "catalog/catalog.json");
    for (const folder of [inventory, join(dir, "catalog")]) mkdirSync(folder);
    writeFileSync(join(inventory, "inventory.csv"), `${HEADER}3711,11,Black,Technic Link,120,set\n3585,7,Blue,"Wedge, Plate 7 x 12 Wing Right",1,set\n6641,5,Red,Technic Changeover Catch - + Opening,2,set\nown-1,5,Red,Technic Link,1,counted\n`);
    const groups = (): Record<string, string[]> => {
      rebuildInventory(inventory);
      const sections = readFileSync(join(inventory, "inventory-for-claude.md"), "utf8").split(/^## /m).slice(1);
      return Object.fromEntries(sections.map((s) => [s.split("\n")[0], [...s.matchAll(/^\| (\S+) \| (.+?) \| \d+ /gm)].map((m) => `${m[1]} ${m[2]}`)]));
    };
    const byInventory = { "Steering and suspension": ["3711 Technic Link", "own-1 Technic Link"], "Other parts": ["6641 Technic Changeover Catch - + Opening", "3585 Wedge, Plate 7 x 12 Wing Right"] };
    assert.deepEqual(groups(), byInventory, "before the workspace has a catalog");
    writeFileSync(catalog, readFileSync(FIXTURE_WORKSPACE.catalogJson));
    assert.deepEqual(groups(), {
      "Gears and drive": ["6641 Technic Changeover Catch - + Opening"], "Steering and suspension": ["own-1 Technic Link"], "Wheels, tyres and tracks": ["3711 Technic Link"], "Plates and tiles": ["3585 Wedge, Plate 7 x 12 Wing Right"],
    });
    for (const damaged of ["{", "null", '{"snapshot":{"version":1}}']) {
      writeFileSync(catalog, damaged);
      assert.deepEqual(groups(), byInventory, "a catalog that cannot be read stops no inventory command, nor the build that repairs it");
    }
  });
});

test("merge adds to an existing lot and keeps the less reliable basis", () => {
  const lots = parseLots(FIXTURE);
  const change = { part_id: "3713", color_id: "9", color: "Light Gray", name: "Technic Bush", qty: 4, source: "estimate" as const, photo: "a.jpg" };
  const { lots: out, rows } = applyChanges(lots, [change]);
  assert.deepEqual(rows, [{ part_id: "3713", color_id: "9", before: { qty: 10, source: "scan" }, after: { qty: 14, source: "estimate" } }]);
  assert.equal(out.length, 3);
  assert.equal(lots[0].qty, 10);
  const counted = applyChanges(lots, [{ ...change, color_id: "86", source: "scan" }]);
  assert.deepEqual(counted.rows[0].after, { qty: 9, source: "scan" });
});

test("merge with replace sets a recount", () => {
  const change = { part_id: "2780", color_id: "11", color: "Black", name: "Technic Pin with Friction Ridges", qty: 37, source: "counted" as const, photo: "b.jpg", replace: true };
  const { rows } = applyChanges(parseLots(FIXTURE), [change]);
  assert.deepEqual(rows[0], { part_id: "2780", color_id: "11", before: { qty: 40, source: "estimate" }, after: { qty: 37, source: "counted" } });
});

test("a recount of none takes every row of the part and colour out, and makes none where there was none", () => {
  withDir((dir) => {
    const csv = join(dir, "inventory.csv");
    writeFileSync(csv, FIXTURE);
    const none = { part_id: "3713", color_id: "9", color: "Light Gray", name: "Technic Bush", qty: 0, source: "counted", replace: true };
    const { rows } = mergeInventory(dir, parseChanges([none, { ...none, color_id: "11" }]));
    assert.deepEqual(rows.map((r) => [r.color_id, r.before, r.after]), [["9", { qty: 10, source: "scan" }, null], ["11", null, null]]);
    assert.equal(readFileSync(csv, "utf8"), FIXTURE.replace("3713,9,Light Gray,Technic Bush,10,scan\n", ""));
  });
});

test("merge refuses to add on-hand parts to an ordered lot, unless they are said not to be those ordered", () => {
  const lots = parseLots(`${HEADER}4716,0,Black,Technic Worm Gear,2,ordered\n`);
  const change = { part_id: "4716", color_id: "0", color: "Black", name: "Technic Worm Gear", qty: 2, source: "scan" as const, photo: "c.jpg" };
  assert.throws(() => applyChanges(lots, [change]), /use replace .*"notFromOrder": true/);
  const once = applyChanges(lots, [{ ...change, notFromOrder: true }]);
  assert.deepEqual(once.rows, [{ part_id: "4716", color_id: "0", before: null, after: { qty: 2, source: "scan" } }]);
  const twice = applyChanges(once.lots, [{ ...change, qty: 3, notFromOrder: true }]);
  assert.deepEqual(twice.lots.map((l) => [l.qty, l.source]), [[2, "ordered"], [5, "scan"]], "the next go to the row beside it");
  const recount = applyChanges(twice.lots, [{ ...change, qty: 6, replace: true, notFromOrder: true }]);
  assert.deepEqual(recount.lots.map((l) => [l.qty, l.source]), [[6, "scan"]], "a recount takes the place of every row");
});

test("a row ordered elsewhere counts beside those on hand, and a full count on hand takes the place of them all", () => {
  withDir((dir) => {
    const csv = join(dir, "inventory.csv");
    writeFileSync(csv, `${FIXTURE}3713,9,Light Gray,Technic Bush,6,ordered\n4716,11,Black,Technic Worm Gear,2,ordered\n`);
    assert.equal(rebuildInventory(dir).parts, 63);
    const bush = { part_id: "3713", color_id: "9", color: "Light Gray", name: "Technic Bush", source: "counted" };
    assert.throws(() => mergeInventory(dir, parseChanges([{ ...bush, qty: 1, photo: "a.jpg" }])), /use replace with the full count on hand/);
    assert.throws(() => parseChanges([{ ...bush, qty: 1, photo: "a.jpg", source: "ordered" }]), /source must be one of scan, counted, set, estimate/);
    assert.throws(() => parseChanges([{ ...bush, qty: 1 }]), /photo is required unless/);
    const { rows } = mergeInventory(dir, parseChanges([{ ...bush, qty: 15, replace: true }]));
    assert.deepEqual(rows, [{ part_id: "3713", color_id: "9", before: { qty: 16, source: rows[0].before!.source }, after: { qty: 15, source: "counted" } }]);
    assert.equal(readFileSync(csv, "utf8"), `${HEADER}3713,9,Light Gray,Technic Bush,15,counted\n2780,11,Black,Technic Pin with Friction Ridges,40,estimate\n3713,86,Light Bluish Gray,Technic Bush,5,counted\n4716,11,Black,Technic Worm Gear,2,ordered\n`);
  });
});

test("merge writes new rows, records photos once and rebuilds", () => {
  withDir((dir) => {
    writeFileSync(join(dir, "inventory.csv"), FIXTURE);
    writeFileSync(join(dir, "processed-photos.txt"), "old.jpg\n");
    const changes = parseChanges([
      { part_id: "32524", color_id: "86", color: "Light Bluish Gray", name: "Technic Liftarm Thick 1 x 7", qty: 6, source: "counted", photo: "beams_02.jpg" },
      { part_id: "3713", color_id: "9", color: "Light Gray", name: "Technic Bush", qty: 2, source: "scan", photo: "beams_02.jpg" },
    ]);
    const r = mergeInventory(dir, changes);
    assert.deepEqual(r.rows.map((x) => [x.part_id, x.before?.qty ?? null, x.after?.qty]), [["32524", null, 6], ["3713", 10, 12]]);
    assert.deepEqual(r.photos, ["beams_02.jpg"]);
    assert.equal(readFileSync(join(dir, "processed-photos.txt"), "utf8"), "old.jpg\nbeams_02.jpg\n");
    assert.equal(readFileSync(join(dir, "inventory.csv"), "utf8"), `${HEADER}3713,9,Light Gray,Technic Bush,12,scan\n2780,11,Black,Technic Pin with Friction Ridges,40,estimate\n3713,86,Light Bluish Gray,Technic Bush,5,counted\n32524,86,Light Bluish Gray,Technic Liftarm Thick 1 x 7,6,counted\n`);
    assert.match(readFileSync(join(dir, "inventory-by-part.csv"), "utf8"), /32524,Technic Liftarm Thick 1 x 7,6\n/);
    assert.deepEqual([r.rebuild.partTypes, r.rebuild.parts], [3, 63]);
  });
});

const PIN = { part_id: "2780", color_id: "11", color: "Black", name: "Technic Pin with Friction Ridges", qty: 5, source: "counted" as const, photo: "pins.jpg" };

test("a photo counted before adds nothing a second time, and may replace a count", () => {
  withDir((dir) => {
    writeFileSync(join(dir, "inventory.csv"), FIXTURE);
    const other = { ...PIN, part_id: "3713", color_id: "9", color: "Light Gray", name: "Technic Bush", photo: "bushes.jpg" };
    mergeInventory(dir, [PIN, { ...PIN, qty: 1 }]);
    const files = (): string[] => readdirSync(dir).sort().map((name) => `${name}\n${readFileSync(join(dir, name), "utf8")}`);
    const before = files();
    for (const changes of [[PIN], [other, PIN]]) assert.throws(() => mergeInventory(dir, changes), /^Error: nothing was merged: pins\.jpg .*processed-photos\.txt.*"replace": true.*name of its own/);
    assert.deepEqual(files(), before);
    const { rows, photos } = mergeInventory(dir, [{ ...PIN, qty: 48, replace: true }, other]);
    assert.deepEqual([rows.map((r) => r.after?.qty), photos], [[48, 15], ["bushes.jpg"]]);
    assert.equal(readFileSync(join(dir, "processed-photos.txt"), "utf8"), "pins.jpg\nbushes.jpg\n");
  });
});

test("a byte order mark before the header is no part of the first column's name", () => {
  withDir((dir) => {
    const csv = join(dir, "inventory.csv");
    writeFileSync(csv, `\u{feff}${FIXTURE}`);
    mergeInventory(dir, [PIN]);
    assert.equal(readFileSync(csv, "utf8"), FIXTURE.replace("Ridges,40,", "Ridges,45,"));
    assert.deepEqual(readdirSync(dir).filter((name) => name.includes(".tmp-")), [], "nothing is left beside the inventory");
  });
});

test("an inventory that lacks a column is refused by name, one with a further column is read but not merged into, and neither is written", () => {
  withDir((dir) => {
    const csv = join(dir, "inventory.csv");
    const refused = (text: string, message: RegExp, act: () => unknown): void => {
      writeFileSync(csv, text);
      assert.throws(act, message);
      assert.deepEqual([readFileSync(csv, "utf8"), readdirSync(dir)], [text, ["inventory.csv"]]);
    };
    const merge = () => mergeInventory(dir, [PIN]);
    for (const act of [merge, () => rebuildInventory(dir)]) {
      refused(FIXTURE.replaceAll(",", ";"), /^Error: inventory\.csv: the first line is "part_id;color_id;color;name;qty;source" and lacks part_id, color_id, color, name, qty, source; it must name these columns, separated by commas$/, act);
      refused(FIXTURE.replace("part_id", "part"), /^Error: inventory\.csv: the first line is "part,color_id,color,name,qty,source" and lacks part_id; /, act);
    }
    const boxed = "part_id,color_id,color,name,qty,source,box\n3713,9,Light Gray,Technic Bush,10,scan,A2\n";
    refused(boxed, /^Error: inventory\.csv: a merge would lose the column "box"; /, merge);
    refused(boxed.replace(",box", ","), /^Error: inventory\.csv: a merge would lose the column ""; /, merge);
    assert.deepEqual(parseLots(boxed), parseLots(FIXTURE).slice(0, 1));
    refused(FIXTURE.replace("40,estimate", "40,estimate,,my note"), /^Error: inventory\.csv row 3: a merge would lose "my note", which stands beyond the last column; /, merge);

    writeFileSync(csv, "qty,source,part_id,color_id,color,name,\n40,estimate,2780,11,Black,Technic Pin with Friction Ridges,,\n");
    merge();
    assert.equal(readFileSync(csv, "utf8"), `${HEADER}2780,11,Black,Technic Pin with Friction Ridges,45,estimate\n`, "columns in another order, an empty one without a name, and an empty value beyond the last");
    assert.deepEqual([parseLots(""), parseLots(HEADER)], [[], []]);
  });
});

test("merge rejects malformed changes", () => {
  const good = { part_id: "3713", color_id: "9", color: "Light Gray", name: "Technic Bush", qty: 1, source: "scan", photo: "a.jpg" };
  assert.throws(() => parseChanges({}), /array/);
  for (const over of [{ qty: 0 }, { qty: -1, replace: true }]) assert.throws(() => parseChanges([{ ...good, ...over }]), /qty/);
  assert.throws(() => parseChanges([{ ...good, qty: 1.5 }]), /qty/);
  assert.throws(() => parseChanges([{ ...good, source: "guess" }]), /source/);
  assert.throws(() => parseChanges([{ ...good, color_id: "Gray" }]), /color_id/);
  assert.throws(() => parseChanges([{ ...good, name: "two\nlines" }]), /name/);
});

test("set parts are an exact count: they rank with counted, need no photo, and a tie keeps the lot's basis", () => {
  const { photo: _photo, ...noPhoto } = { part_id: "3713", color_id: "86", color: "Light Bluish Gray", name: "Technic Bush", qty: 3, source: "set", photo: "" };
  assert.deepEqual(parseChanges([noPhoto]), [noPhoto]);
  assert.throws(() => parseChanges([{ ...noPhoto, source: "scan" }]), /photo is required/);
  const lots = parseLots(FIXTURE);
  const change = { ...noPhoto, source: "set" as const };
  assert.deepEqual(applyChanges(lots, [change]).rows[0].after, { qty: 8, source: "counted" });
  assert.deepEqual(applyChanges(lots, [{ ...change, color_id: "9" }]).rows[0].after, { qty: 13, source: "scan" });
  assert.deepEqual(applyChanges(lots, [{ ...change, part_id: "2780", color_id: "11" }]).rows[0].after, { qty: 43, source: "estimate" });
  const setLot = parseLots(`${HEADER}3713,86,Light Bluish Gray,Technic Bush,5,set\n`);
  assert.deepEqual(applyChanges(setLot, [{ ...change, source: "counted", photo: "a.jpg" }]).rows[0].after, { qty: 8, source: "set" });
});

const RESPONSE = {
  listing_id: "res-1",
  bounding_box: { left: 10, upper: 20, right: 300, lower: 200, image_width: 640, image_height: 480, score: 0.97 },
  items: [
    { id: "3713", name: "Technic Bush", img_url: "https://example.invalid/a.webp", external_sites: [], category: "Technic, Bush", type: "part", score: 0.91 },
    { id: "6530", name: "Duplo Technic Gear", img_url: "", external_sites: [], category: null, type: "part", score: 0.52 },
    { id: "8880-1", name: "Supercar", img_url: "", external_sites: [], category: "Set", type: "set", score: 0.5 },
  ],
};

test("identify keeps only validated part candidates", () => {
  const r = parseResponse(RESPONSE);
  assert.deepEqual(r.box, { left: 10, upper: 20, right: 300, lower: 200, imageWidth: 640, imageHeight: 480, score: 0.97 });
  assert.deepEqual(r.candidates, [{ id: "3713", name: "Technic Bush", score: 0.91, category: "Technic, Bush" }, { id: "6530", name: "Duplo Technic Gear", score: 0.52, category: null }]);
  const unsure = (...items: object[]): boolean => parseResponse({ ...RESPONSE, items }).unsure;
  const [best] = RESPONSE.items;
  assert.deepEqual([r.unsure, unsure({ ...best, score: 0.8 }), unsure({ ...best, score: 0.79 }), unsure({ ...best, type: "minifig" }), unsure()], [false, false, true, true, true]);
  assert.throws(() => parseResponse({ items: [] }), /bounding_box/);
  assert.throws(() => parseResponse({ ...RESPONSE, items: [{ ...RESPONSE.items[0], id: "<script>" }] }), /unexpected characters/);
  assert.throws(() => parseResponse({ ...RESPONSE, items: [{ ...RESPONSE.items[0], score: "high" }] }), /score/);
});

test("identify uploads the photo as multipart query_image, without its name and its notes, and reports failures per image", async () => {
  const dir = mkdtempSync(join(tmpdir(), "identify-"));
  try {
    const photo = join(dir, "bush.jpg");
    writeFileSync(photo, Buffer.concat([JPEG.subarray(0, 2), Buffer.from([0xff, 0xfe, 0, 8]), Buffer.from("secret"), JPEG.subarray(2)]));
    let seen: { url: string; field: FormDataEntryValue | null } | null = null;
    const ok = (async (url: string, init: RequestInit) => {
      seen = { url, field: (init.body as FormData).get("query_image") };
      return Response.json(RESPONSE);
    }) as unknown as typeof fetch;
    const r = await identifyImage(photo, ok);
    assert.ok("candidates" in r && r.candidates[0].id === "3713");
    assert.match(seen!.url, /^https:\/\/api\.brickognize\.com\/predict\/parts\/\?top_k_items=\d+$/);
    assert.ok(seen!.field instanceof File && seen!.field.type === "image/jpeg" && seen!.field.name === "photo.jpeg");
    assert.ok(Buffer.from(await (seen!.field as File).arrayBuffer()).equals(JPEG));
    writeFileSync(join(dir, "text.jpg"), "not really a jpeg");
    seen = null;
    assert.match((await identifyImage(join(dir, "text.jpg"), ok) as { error: string }).error, /no JPEG, PNG or WebP and was not sent/);
    assert.equal(seen, null);
    const down = (async () => new Response("busy", { status: 503 })) as unknown as typeof fetch;
    const noWait = async (): Promise<void> => {};
    assert.deepEqual(await identifyImage(photo, down, noWait), { image: "bush.jpg", error: "Brickognize answered HTTP 503" });
    assert.match((await identifyImage(join(dir, "notes.txt"), ok) as { error: string }).error, /unsupported image type/);
    const [first, gone] = await identify([photo, join(dir, "gone.jpg")], ok);
    assert.ok("candidates" in first, "a photo that is not there loses no other photo's answer");
    assert.ok("error" in gone && gone.image === "gone.jpg" && /ENOENT/.test(gone.error));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a photo Brickognize refuses for the moment is sent again, and one it does not take is sent once", async () => {
  const dir = mkdtempSync(join(tmpdir(), "identify-"));
  try {
    const photo = join(dir, "bush.jpg");
    writeFileSync(photo, JPEG);
    // What comes of the answers in turn, null for a lost connection: the result, how often the photo was sent, and the waits in seconds.
    const after = async (...answers: (Response | null)[]): Promise<[found: Identification, sent: number, waits: number[]]> => {
      const waits: number[] = [];
      let sent = 0;
      const fetch = (async (_: string, init: RequestInit) => {
        const answer = answers[sent];
        sent += 1;
        assert.equal(((init.body as FormData).get("query_image") as File).size, JPEG.length);
        if (answer === null) throw new TypeError("fetch failed");
        return answer;
      }) as unknown as typeof globalThis.fetch;
      return [await identifyImage(photo, fetch, async (ms) => void waits.push(ms / 1000)), sent, waits];
    };
    const [found, sent, waits] = await after(new Response("busy", { status: 503 }), Response.json(RESPONSE));
    assert.ok("candidates" in found && found.candidates[0].id === "3713");
    assert.deepEqual([sent, waits], [2, [1]]);
    assert.deepEqual(await after(new Response("no", { status: 400 })), [{ image: "bush.jpg", error: "Brickognize answered HTTP 400" }, 1, []]);
    assert.deepEqual(await after(null, null, null), [{ image: "bush.jpg", error: "fetch failed" }, 3, [1, 2]]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("cards of different sheets each show their own cell, and a part without a picture its number", { skip: NO_CHROMIUM, timeout: 60000 }, async () => {
  const dir = ownFolder(mkdtempSync(join(tmpdir(), "inventory-page-")));
  const browser = await chromium.launch();
  try {
    const grid = { cols: 3, rows: 2 };
    const sheets = [await drawSheet(browser, grid, ["red", "lime", "blue", "yellow", "cyan", "magenta"]), await drawSheet(browser, grid, ["black", "white", "red", "blue", "lime", "gray"])];
    const { answer } = published(1, grid, sheets, ["3001", "3713", "3002", "3003", "2780", "3004", "3005", "3020", "3021", "3022", "32524", "3023"]);
    const out = join(dir, "library");
    mkdirSync(join(out, "parts"), { recursive: true });
    writeFileSync(join(out, "parts/3713.jpg"), "of an earlier page");
    const result = await writeInventory(out, "en", { client: libraryOf(answer).client, dir: join(dir, "kept") }, parseLots(`${FIXTURE}32524,11,Black,Technic Beam 7,2,scan\n3001,5,Red,Brick 2 x 4,1,scan\nown-1,5,Red,A part of ours,1,counted\n`));
    assert.deepEqual(result, { page: join(out, "inventory.html"), pictures: 4, missing: ["own-1"], warning: null });
    assert.deepEqual(readdirSync(join(out, "parts")), ["0.webp", "1.webp"]);
    const page = await browser.newPage();
    await page.goto(pathToFileURL(result.page).href);
    const card = (id: string) => page.locator(".part", { hasText: id });
    for (const [id, colour] of [["3001", "255,0,0"], ["3713", "0,255,0"], ["2780", "0,255,255"], ["32524", "0,255,0"]]) {
      assert.deepEqual(await coloursShown(card(id).locator(".pic")), Array(5).fill(colour), id);
    }
    assert.equal(await card("own-1").locator(".ph").innerText(), "own-1");
  } finally {
    await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
