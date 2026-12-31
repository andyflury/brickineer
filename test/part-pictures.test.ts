// The part pictures an installation takes from the library: what it asks for, keeps and refuses.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { partPictures } from "../engine/src/inventory/pictures.ts";
import { partsUrl, pictureUrl } from "../engine/src/library/contract.ts";
import { filesUnder, ownFolder } from "./fixtures/ldraw.ts";
import { libraryOf, published } from "./fixtures/part-pictures.ts";

const webp = (length: number): Buffer => Buffer.concat([Buffer.from("RIFF\0\0\0\0WEBP", "latin1"), Buffer.alloc(length - 12, length)]);
const SHEETS = [webp(100), webp(200), webp(300)];
const IDS = ["p0", "p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "p9", "p10", "p11", "p12"];
const { facts, answer } = published(7, { cols: 3, rows: 2 }, SHEETS, IDS); // six cells a sheet
const [first, second, third] = facts.sheets.at.map((at) => pictureUrl(7, at));
const MOST = 5 * 1024 * 1024;

const withDir = (fn: (dir: string) => Promise<void>) => async (): Promise<void> => {
  const dir = ownFolder(mkdtempSync(join(tmpdir(), "part-pictures-")));
  try {
    await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

test("only the sheets that hold a wanted part are asked for, each once, and a second run asks for nothing", withDir(async (dir) => {
  const { client, asked } = libraryOf(answer);
  const found = await partPictures(["p12", "p1", "own-part", "p4"], { client, version: 7, dir });
  assert.deepEqual(found, {
    sheets: [join(dir, "7-0.webp"), join(dir, "7-300.webp")], cols: 3, rows: 2, warning: null,
    cells: new Map([["p1", { sheet: 0, column: 1, row: 0 }], ["p4", { sheet: 0, column: 1, row: 1 }], ["p12", { sheet: 1, column: 0, row: 0 }]]),
  });
  assert.deepEqual([asked, found.sheets.map((file) => readFileSync(file))], [[partsUrl(7), first, third], [SHEETS[0], SHEETS[2]]]);
  assert.deepEqual(await partPictures(["p12", "p1", "own-part", "p4"], { client, version: 7, dir }), found);
  assert.equal(asked.length, 3);
  assert.equal((await partPictures(["p6"], { client, version: 7, dir })).cells.size, 1);
  assert.deepEqual(asked.slice(3), [second], "a part of another sheet");
  const none = libraryOf(() => assert.fail("asked for"));
  assert.equal((await partPictures([], { client: none.client, version: 8, dir })).warning, null, "no part needs no facts");
}));

test("a part without a picture in the facts has no cell, and its sheet is not asked for", withDir(async (dir) => {
  const { client, asked } = libraryOf((path) => (path === partsUrl(7) ? JSON.stringify({ ...facts, parts: facts.parts.map((p) => (p.id === "p6" ? { id: p.id } : p)) }) : answer(path)));
  const found = await partPictures(["p0", "p6"], { client, version: 7, dir });
  assert.deepEqual([[...found.cells.keys()], found.warning, asked], [["p0"], null, [partsUrl(7), first]]);
}));

test("facts that are not in order are refused with the reason and not kept", withDir(async (dir) => {
  const { cols, rows, at } = facts.sheets;
  const cases: [answered: unknown, reason: RegExp][] = [
    [[], /must be an object/], [{ ...facts, version: 6 }, /are those of snapshot 6/], [{ ...facts, version: undefined }, /version: must be a whole number/],
    ...[0, 101, 1.5, "3"].flatMap((n): [unknown, RegExp][] => [[{ ...facts, sheets: { cols: n, rows, at } }, /cols: must be/], [{ ...facts, sheets: { cols, rows: n, at } }, /rows: must be/]]),
    ...[[-1, 5], [0, 0], [0, 1.5], [0], "0-5", [0, MOST + 1]].map((span): [unknown, RegExp] => [{ ...facts, sheets: { cols, rows, at: [span, ...at.slice(1)] } }, /at\[0\]: must be/]),
    [{ ...facts, sheets: { cols, rows, at: at.slice(0, 2) } }, /2 sheets do not hold 13 parts/],
    ...["../p0", "P0", "", 5].map((id): [unknown, RegExp] => [{ ...facts, parts: [{ id }] }, /parts\[0\]\.id: must match/]),
    [{ ...facts, more: "x".repeat(MOST) }, /larger than 5242880 bytes/],
  ];
  for (const [answered, reason] of cases) {
    const { client, asked } = libraryOf(() => JSON.stringify(answered));
    const { cells, sheets, warning } = await partPictures(["p0", "p1"], { client, version: 7, dir });
    assert.deepEqual([cells.size, sheets, asked, filesUnder(dir)], [0, [], [partsUrl(7)], []], String(reason));
    assert.match(warning!, /^no pictures for 2 parts: /);
    assert.match(warning!, reason);
  }
  const html = await partPictures(["p0"], { client: libraryOf(() => "<html>").client, version: 7, dir });
  assert.match(html.warning!, /the answer is not JSON/);
}));

test("a sheet of another length or that is no WebP is refused and not kept, and the other sheets show", withDir(async (dir) => {
  for (const wrong of [webp(199), webp(201), Buffer.alloc(200, "<html>")]) {
    const { client } = libraryOf((path) => (path === second ? new Uint8Array(wrong) : answer(path)));
    const { cells, warning } = await partPictures(["p0", "p6", "p7"], { client, version: 7, dir });
    assert.deepEqual([[...cells.keys()], filesUnder(dir)], [["p0"], ["7-0.webp", "7.json"]]);
    assert.equal(warning, `no pictures for 2 parts: ${second}: not a WebP of 200 bytes`);
  }
}));

test("without a connection the kept sheets still show, and a file damaged on the disk is asked for again", withDir(async (dir) => {
  const online = libraryOf(answer);
  await partPictures(["p0"], { client: online.client, version: 7, dir });
  const offline = libraryOf(() => { throw new TypeError("fetch failed"); });
  const some = await partPictures(["p0", "p6"], { client: offline.client, version: 7, dir });
  assert.deepEqual([[...some.cells.keys()], some.sheets, some.warning], [["p0"], [join(dir, "7-0.webp")], "no pictures for 1 parts: fetch failed"]);
  const none = await partPictures(["p0", "p6"], { client: offline.client, version: 8, dir });
  assert.deepEqual([none.cells.size, none.warning], [0, "no pictures for 2 parts: fetch failed"]);

  for (const name of ["7.json", "7-0.webp"]) writeFileSync(join(dir, name), "cut");
  const { client, asked } = libraryOf(answer);
  assert.equal((await partPictures(["p0"], { client, version: 7, dir })).warning, null);
  assert.deepEqual(asked, [partsUrl(7), first]);
}));

test("a snapshot the library has no pictures of gives a warning", withDir(async (dir) => {
  const { cells, warning } = await partPictures(["p0"], { client: libraryOf(() => null).client, version: 7, dir });
  assert.deepEqual([cells.size, filesUnder(dir)], [0, []]);
  assert.match(warning!, /^no pictures for 1 parts: .*\/api\/catalog\/parts\/7\.json: 404 not found$/);
}));
