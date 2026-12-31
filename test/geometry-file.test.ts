import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { buildCatalog, inventoryRows, serialiseCatalog, wantedParts, writeCatalog } from "../engine/src/catalog/build.ts";
import { fetchBricknet } from "../engine/src/catalog/bricknet.ts";
import { completeLibrary } from "../engine/src/catalog/complete.ts";
import { geometryPath, packGeometry, parseGeometry, sourcesOf, storeOf } from "../engine/src/catalog/geometry-file.ts";
import type { GeometryFile, GeometryStore } from "../engine/src/catalog/geometry-file.ts";
import { fullSources, makeGeometry } from "../engine/src/catalog/full-library.ts";
import { refOf } from "../engine/src/catalog/ldraw.ts";
import { parseCatalogSnapshot } from "../engine/src/catalog/library.ts";
import type { CatalogSnapshot, LibraryPart } from "../engine/src/catalog/library.ts";
import { Mapper } from "../engine/src/catalog/mapping.ts";
import type { Catalog } from "../engine/src/catalog/types.ts";
import { partPictures } from "../engine/src/inventory/pictures.ts";
import { APP, DATA, FULL_LDRAW, workspacePaths } from "../engine/src/paths.ts";
import { geometryUrl } from "../engine/src/library/contract.ts";
import { filesUnder, ldrawServer, ownFolder, within } from "./fixtures/ldraw.ts";
import { fixtureSnapshot, NO_BRICKNET, NO_FULL_LIBRARY } from "./fixtures/workspace.ts";

const raw = (value: unknown): Buffer => gzipSync(JSON.stringify(value));
let packed: GeometryFile | null = null;
const fixtureGeometry = (): GeometryFile => (packed ??= parseGeometry(packGeometry(makeGeometry(fixtureSnapshot(), fullSources())), 1));
// library.ldraw.org with the files of the whole library on this computer.
const officialServer = () => ldrawServer((key) => (fullSources().library.find(refOf(key)) === key ? fullSources().library.text(refOf(key)) : null));
const noWait = async (): Promise<void> => assert.fail("nothing waits here");

const GEOMETRY = "app/data/library/geometry";

// Runs with a store for single files, that of snapshot 1, deep inside a temporary folder of its own, so that a file written outside the store is seen there.
async function withStore<T>(run: (t: { dir: string; store: GeometryStore; extra: string }) => Promise<T>): Promise<T> {
  const dir = ownFolder(mkdtempSync(join(tmpdir(), "brickineer-single-")));
  try {
    const store = storeOf(1, join(dir, GEOMETRY));
    return await run({ dir, store, extra: store.extra });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the fixture catalog built from its geometry file and single files equals the one built from the whole library", { skip: NO_FULL_LIBRARY || NO_BRICKNET }, () => withStore(async ({ store, extra }) => {
  const snapshot = fixtureSnapshot();
  const stored = sourcesOf(fixtureGeometry(), extra);
  const completed = await completeLibrary(stored, wantedParts(inventoryRows(), snapshot, stored), { fetch: officialServer().fetch, sleep: noWait }, store);
  assert.deepEqual([completed.fetched.length, completed.absent, completed.failed], [5, [], null]);
  const [whole, own] = [fullSources(), completed.sources].map((sources) => {
    const { catalog, errors } = buildCatalog(inventoryRows(), snapshot, sources);
    assert.deepEqual(errors, []);
    return catalog;
  });
  assert.ok(snapshot.parts.length >= 782);
  for (const [i, part] of own.parts.entries()) assert.equal(JSON.stringify(part), JSON.stringify(whole.parts[i]), part.id);
  assert.equal(serialiseCatalog(own), serialiseCatalog(whole));
}));

test("the same snapshot and library give the same bytes", { skip: NO_FULL_LIBRARY }, () => {
  const snapshot = fixtureSnapshot();
  const bytes = packGeometry(makeGeometry(snapshot, fullSources()));
  assert.ok(bytes.equals(packGeometry(makeGeometry({ ...snapshot, parts: snapshot.parts.toReversed() }, fullSources()))), "whatever the order its files are found in");
});

const gear = "0 Technic Gear  8 Tooth\r\n0 !LDRAW_ORG Part UPDATE 2026-10\r\n1 16 0 0 0 1 0 0 0 1 0 0 0 1 s\\3647s01.dat\r\n";
const hand: GeometryFile = {
  snapshot: 3,
  ldrawRelease: "2026-10",
  shadowCommit: "9b1131fb1991f8c0bfc072325e4e12f6271aba35",
  ldraw: { "parts/3647.dat": gear, "parts/s/3647s01.dat": "0 ~Zahn für 3647\r\n3 16 0 0 0 1 0 0 0 1 0\r\n", "p/48/4-4edge.dat": "0 Circle 1.0\n", "ldconfig.ldr": "0 LDraw.org Configuration File\n" },
  shadow: { "parts/3647.dat": "0 LDCad shadow info for \"3647.dat\"\n" },
  keywords: { "3647old": ["3647", "3647b"] },
  notices: { "CAreadme.txt": "CC BY 4.0 – “LDraw”" },
};

test("a geometry file is read as it was written; a path outside parts/ and p/, another snapshot's number and an oversized text are refused by name", () => {
  assert.deepEqual(parseGeometry(packGeometry(hand), 3), hand);
  assert.throws(() => parseGeometry(packGeometry(hand), 4), /catalog snapshot 4.* snapshot: must be 4, not 3/);

  const long = "n".repeat(65);
  for (const name of ["parts/../x.dat", "../x.dat", "/etc/x.dat", "etc/x.dat", "parts/x.dat?y", "parts\\x.dat", `parts/${long}.dat`, "parts/X.dat", "parts/x.ldr", "p/s/../../x.dat", "parts/t/x.dat", "ldconfig.ldr/x.dat", ""]) {
    for (const field of ["ldraw", "shadow"] as const) {
      assert.throws(() => parseGeometry(raw({ ...hand, [field]: { ...hand[field], [name]: "0 x" } }), 3), (e: Error) => e.message.includes(` ${field}: `) && e.message.includes(JSON.stringify(name)), `${field} ${name}`);
    }
  }
  const bad: [Partial<Record<keyof GeometryFile, unknown>>, RegExp][] = [
    [{ ldraw: { "parts/3647.dat": "0".repeat(5_000_001) } }, / ldraw: "parts\/3647\.dat" must be text of at most 5000000 characters/],
    [{ shadow: { "parts/3647.dat": 7 } }, / shadow: "parts\/3647\.dat" must be text/],
    [{ shadow: Object.fromEntries(Array.from({ length: 100_001 }, (_, i) => [`parts/${i}.dat`, ""])) }, / shadow: more than 100000 entries/],
    [{ ldraw: ["0 x"] }, / ldraw: must be an object/],
    [{ keywords: { "../x": ["3647"] } }, / keywords: "\.\.\/x"/],
    [{ keywords: { "3647old": ["../x"] } }, / keywords: "3647old"/],
    [{ keywords: { "3647old": "3647" } }, / keywords: "3647old"/],
    [{ notices: { "CAreadme.txt": null } }, / notices: "CAreadme\.txt" must be text/],
    [{ ldrawRelease: 2026 }, / ldrawRelease: must be text/],
    [{ shadowCommit: undefined }, / shadowCommit: must be text/],
  ];
  for (const [change, message] of bad) assert.throws(() => parseGeometry(raw({ ...hand, ...change }), 3), message);

  assert.throws(() => parseGeometry(Buffer.from("<html>"), 3), /catalog snapshot 3.*incorrect header check/);
  assert.throws(() => parseGeometry(gzipSync("[]"), 3), /catalog snapshot 3.*must be an object/);
  const zeros = gzipSync(Buffer.alloc(16 << 20));
  assert.throws(() => parseGeometry(Buffer.concat(Array.from({ length: 17 }, () => zeros)), 3), /catalog snapshot 3.*larger than 268435456 bytes/);
});

test("a part of the snapshot is mapped on the geometry file alone, any other on the files fetched singly too", { skip: NO_FULL_LIBRARY || NO_BRICKNET }, () => {
  const all = fixtureSnapshot();
  const snapshot = { ...all, parts: all.parts.filter((p) => p.id === "30361c") };
  const dir = ownFolder(mkdtempSync(join(tmpdir(), "brickineer-known-")));
  try {
    const extra = join(dir, "extra");
    mkdirSync(join(extra, "parts"), { recursive: true });
    writeFileSync(join(extra, "parts/30361c.dat"), "0 Another Brick\n3 16 0 0 0 20 0 0 0 0 20\n");
    const ws = workspacePaths(dir);
    mkdirSync(ws.inventoryDir, { recursive: true });
    writeFileSync(ws.inventoryByPartCsv, "part_id,name,qty\n30361c,Brick Round,1\n");
    const sources = sourcesOf(makeGeometry(snapshot, fullSources()), extra);
    const mapped = (parts: typeof snapshot.parts) => buildCatalog(inventoryRows(ws), { ...snapshot, parts }, sources).catalog.parts.map((p) => [p.id, p.ldraw, p.mapping.method]);
    assert.deepEqual(mapped(snapshot.parts), [["30361c", ["30361d"], "ldraw-keyword"]]);
    assert.deepEqual(mapped([]), [["30361c", ["30361c"], "direct"]]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a file fetched singly never replaces one of the geometry file, and one with another name is passed over", () => {
  const extra = ownFolder(mkdtempSync(join(tmpdir(), "brickineer-extra-")));
  try {
    const put = (path: string, text: string): void => {
      mkdirSync(dirname(join(extra, path)), { recursive: true });
      writeFileSync(join(extra, path), text);
    };
    for (const path of ["parts/3647.dat", "p/3647.dat", "p/s/3647s01.dat", "LDConfig.ldr"]) put(path, "0 another file\n");
    for (const path of ["parts/turm links.dat", "parts/a/b.dat", "parts/32324.ldr", "x.dat"]) put(path, "0 no LDraw file name\n");
    put("parts/32324.dat", "0 Technic Brick  4 x  4 with Open Center\n");
    const { library, known, shadow } = sourcesOf(hand, extra);
    assert.deepEqual(library.keys(), [...known.keys(), "parts/32324.dat"].sort());
    for (const ref of ["3647.dat", "s\\3647S01.dat", "48/4-4edge.dat", "LDConfig.ldr"]) assert.equal(library.text(ref), known.text(ref), ref);
    assert.equal(library.text("3647.dat"), gear);
    assert.equal(library.find("s\\3647S01.dat"), "parts/s/3647s01.dat");
    assert.equal(library.read("32324.dat")!.title, "Technic Brick  4 x  4 with Open Center");
    assert.equal(known.find("32324.dat"), null);
    assert.deepEqual(shadow.keys(), ["parts/3647.dat"]);
  } finally {
    rmSync(extra, { recursive: true, force: true });
  }
});

test("a place to store in has no default, and a test's own is never the app's data folder", async () => {
  // Nothing here writes or asks, whatever the answer: the first two give paths, and a download is refused by its fetch.
  const none = undefined as unknown as string;
  const never = (async () => assert.fail("asked for")) as unknown as typeof fetch;
  assert.throws(() => geometryPath(3, none), TypeError);
  assert.throws(() => storeOf(3, none), TypeError);
  await assert.rejects(fetchBricknet(none, never), TypeError);
  await assert.rejects(partPictures(["3001"], { client: { site: "http://library.test", fetch: never }, version: 3, dir: none }), TypeError);
  for (const dir of [DATA, join(DATA, "library/geometry"), join(DATA, "nowhere/yet"), join(APP, "data/library")]) assert.throws(() => ownFolder(dir), /is in the app's data folder/, dir);
  assert.throws(() => ownFolder(none), TypeError);
  assert.equal(ownFolder(tmpdir()), tmpdir());
});

test("whatever a test stores in the app's data folder stays out of the checkout's own", () => {
  for (const name of ["library/geometry", "library/geometry/extra/parts/s", "library/catalog", "bricknet", "library/parts", "composites", "films", "pictures", "solids"]) {
    assert.ok(!within(join(DATA, name), join(APP, "data")), `${name} is the checkout's own`);
  }
});

const line = (file: string): string => `1 16 0 0 0 1 0 0 0 1 0 0 0 1 ${file}`;

test("a name that is no LDraw file name is absent, never asked for and never stored", () => withStore(async ({ dir, store, extra }) => {
  const long = "n".repeat(65);
  const names = ["../../../library/official/p/stud.dat", "/etc/passwd.dat", "stud.dat?x=/../../y", "..\\..\\x.dat", "c:\\x.dat", "turm links.dat", "turm.ldr", `${long}.dat`];
  const refs = names.map((name) => name.replaceAll("\\", "/"));
  // The server has a file for every address, so nothing but the check keeps a name from being asked for and stored.
  const server = ldrawServer((key) => (key === "parts/32324.dat" ? ["0 Technic Brick  4 x  4 with Open Center", ...names.map(line), line("s\\3648bs01.dat")].join("\r\n") : "0 A file of any name\n"));
  const stored = sourcesOf(hand, extra);
  const run = (parts: string[]) => completeLibrary(stored, parts, { fetch: server.fetch, sleep: noWait }, store);

  const listed = await run([...names, long]);
  assert.deepEqual([listed.fetched, listed.absent, listed.failed], [[], [...refs.map((ref) => `${ref}.dat`), `${long}.dat`], null], "as part numbers of an inventory");
  assert.deepEqual([server.asked, filesUnder(dir)], [[], []], "nothing is asked for and nothing is stored");

  const part = await run(["32324"]);
  const found = ["parts/32324.dat", "parts/s/3648bs01.dat"];
  assert.deepEqual([part.fetched, part.absent.toSorted(), part.failed], [found, refs.toSorted(), null], "as lines of a fetched file");
  assert.deepEqual(server.asked, found);
  assert.deepEqual(filesUnder(dir), found.map((key) => `${GEOMETRY}/extra/${key}`), "nothing lies outside the folder of single files");
  assert.equal(part.sources.library.find("s\\3648bs01.dat"), "parts/s/3648bs01.dat");
  assert.equal(part.sources.library.text("s/3648bs01.dat"), "0 A file of any name\n");

  for (const name of [...names, long]) {
    const mapping = { ldraw: [name], method: "hand", confidence: "high", note: "" };
    assert.throws(() => parseCatalogSnapshot({ version: 1, createdAt: "", licence: "", parts: [{ id: "3647", revision: 1, name: "Gear", nameDe: null, by: "person", data: { mapping } }] }, 1), /mapping\.ldraw\[0\]: must match/, name);
  }
}));

test("a part outside the library gets its files one by one", { skip: NO_FULL_LIBRARY }, () => withStore(async ({ store, extra }) => {
  const server = officialServer();
  const io = { fetch: server.fetch, sleep: noWait };
  const stored = sourcesOf(fixtureGeometry(), extra);
  assert.equal(stored.library.find("32324.dat"), null);
  const first = await completeLibrary(stored, ["32324"], io, store);
  const keys = ["p/peghole2.dat", "p/peghole3.dat", "p/stug2-3x1.dat", "parts/32324.dat", "parts/s/32324s01.dat"];
  assert.deepEqual([first.fetched.toSorted(), first.absent, first.failed], [keys, [], null]);
  assert.deepEqual(server.asked, first.fetched, "a subpart is asked for in parts/ and a primitive in p/, each once");
  assert.deepEqual(filesUnder(extra), keys);
  for (const key of keys) assert.deepEqual(readFileSync(join(extra, key)), readFileSync(join(FULL_LDRAW, key)), `${key} is stored byte for byte`);
  assert.equal(first.sources.library.find("32324.dat"), "parts/32324.dat", "the completed library finds what the first one had missed");
  assert.deepEqual([first.sources.known, stored.library.find("32324.dat")], [stored.known, null], "the library's parts are mapped on what they were");

  const again = sourcesOf(fixtureGeometry(), extra);
  const second = await completeLibrary(again, ["32324"], io, store);
  assert.deepEqual([second.sources, second.fetched, second.absent, second.failed], [again, [], [], null]);
  assert.equal(server.asked.length, 5, "nothing is asked for again");
  rmSync(join(extra, "p/peghole3.dat"));
  assert.deepEqual((await completeLibrary(sourcesOf(fixtureGeometry(), extra), ["32324"], io, store)).fetched, ["p/peghole3.dat"], "a file missing under one that is there is found");
}));

test("a reference is looked for in p/ and then in parts/, a part's own number in parts/ alone", async () => {
  const files: Record<string, string> = { "p/1-4rin10.dat": "0 Ring 10 x 0.25\n", "p/48/1-4rin10.dat": "0 Hi-Res Ring 10 x 0.25\n", "parts/3648b.dat": "0 Technic Gear 24 Tooth\n", "parts/s/3648bs01.dat": "0 ~Technic Gear 24 Tooth Half\n" };
  // What is asked for, after its own file, of a part that references the given names.
  const asked = (part: string, refs: string[] = []) => withStore(async ({ store }) => {
    const server = ldrawServer((key) => (key === "parts/first.dat" ? ["0 A part", ...refs.map(line)].join("\n") : files[key] ?? null));
    const { absent } = await completeLibrary(sourcesOf(hand), [part], { fetch: server.fetch, sleep: noWait }, store);
    return [server.asked.filter((key) => key !== "parts/first.dat"), absent];
  });
  assert.deepEqual(await asked("first", ["1-4rin10.dat"]), [["p/1-4rin10.dat"], []]);
  assert.deepEqual(await asked("1-4rin10"), [["parts/1-4rin10.dat"], ["1-4rin10.dat"]]);
  assert.deepEqual(await asked("first", ["3648B.DAT"]), [["p/3648b.dat", "parts/3648b.dat"], []]);
  assert.deepEqual(await asked("first", ["48\\1-4rin10.dat", "s\\3648bs01.dat"]), [["p/48/1-4rin10.dat", "parts/s/3648bs01.dat"], []]);
  assert.deepEqual(await asked("first", ["48/none.dat", "s/none.dat", "3647.dat"]), [["p/48/none.dat", "parts/s/none.dat"], ["48/none.dat", "s/none.dat"]]);
});

const HOST = "library.ldraw.org";
const plain = (text: string, status = 200, headers: Record<string, string> = {}) => (): Response => new Response(text, { status, headers });
const lost = (): Response => {
  throw new TypeError("fetch failed", { cause: new Error(`getaddrinfo ENOTFOUND ${HOST}`) });
};

// Asks for the parts first and then second, whose files reference gone.dat, with the given first answers for parts/first.dat and a store of its own.
const asking = (answers: (() => Response)[]) => withStore(async ({ dir, store }) => {
  const server = ldrawServer((key) => (key === "parts/first.dat" || key === "parts/second.dat" ? `0 A part\n${line("gone.dat")}\n` : null), { "parts/first.dat": answers });
  const slept: number[] = [];
  const { fetched, absent, failed } = await completeLibrary(sourcesOf(hand), ["first", "second"], { fetch: server.fetch, sleep: async (ms) => void slept.push(ms / 1000) }, store);
  assert.deepEqual(filesUnder(dir), [...(absent.length > 0 ? [`${GEOMETRY}/1.absent.json`] : []), ...fetched.map((key) => `${GEOMETRY}/extra/${key}`)], "nothing else is stored");
  return { asked: server.asked, slept, fetched, absent, failed };
});

test("a 404 is final, a 429 waits for its Retry-After, one that asks for more than two minutes ends the fetching, and a dead connection is tried three times and then left", (t) => withStore(async ({ store }) => {
  t.mock.method(console, "error", () => {});
  const all = ["parts/first.dat", "p/gone.dat", "parts/gone.dat", "parts/second.dat"];
  const both = { fetched: ["parts/first.dat", "parts/second.dat"], absent: ["gone.dat"], failed: null };
  assert.deepEqual(await asking([]), { asked: all, slept: [], ...both }, "gone.dat is asked for once, though two files name it");
  const missing = ldrawServer((key) => (key === "parts/first.dat" ? `0 A part\n${line("none.dat")}\n` : null));
  const { absent } = await completeLibrary(sourcesOf(hand), ["none", "first", "none"], { fetch: missing.fetch, sleep: noWait }, store);
  assert.deepEqual([missing.asked, absent], [["parts/none.dat", "parts/first.dat", "p/none.dat"], ["none.dat"]], "no address is asked twice");

  const twice = ["parts/first.dat", ...all];
  assert.deepEqual(await asking([plain("", 429, { "retry-after": "7" })]), { asked: twice, slept: [7], ...both });
  assert.deepEqual(await asking([plain("", 429)]), { asked: twice, slept: [60], ...both }, "a minute when the 429 names no wait");
  assert.deepEqual(await asking([plain("", 429, { "retry-after": "120" })]), { asked: twice, slept: [120], ...both });
  assert.deepEqual(await asking([plain("", 503), lost]), { asked: ["parts/first.dat", ...twice], slept: [2, 4], ...both });
  assert.deepEqual(await asking([plain("", 503, { "retry-after": "9" })]), { asked: twice, slept: [9], ...both });

  const ended = (tries: number, slept: number[], why: string) => ({ asked: Array.from({ length: tries }, () => "parts/first.dat"), slept, fetched: [], absent: [], failed: { file: "first.dat", why } });
  assert.deepEqual(await asking([plain("", 429, { "retry-after": "121" })]), ended(1, [], `${HOST} answered HTTP 429 and asks for a wait of 121 seconds`), "nothing more is asked for");
  assert.deepEqual(await asking([plain("", 429), plain("", 429), plain("", 429)]), ended(3, [60, 60], `${HOST} answered HTTP 429`));
  assert.deepEqual(await asking([plain("", 503), plain("", 503), plain("", 503)]), ended(3, [2, 4], `${HOST} answered HTTP 503`));
  assert.deepEqual(await asking([lost, lost, lost]), ended(3, [2, 4], `${HOST} could not be reached (fetch failed: getaddrinfo ENOTFOUND ${HOST})`));
}));

test("an answer that is no LDraw file, one that is too long and a refusal end the fetching at once, and nothing of them is stored", async () => {
  for (const [answer, why] of [
    [plain("<!DOCTYPE html><title>Sign in</title>"), `${HOST} sent something that is not an LDraw file`],
    [plain(""), `${HOST} sent something that is not an LDraw file`],
    [plain("0".repeat(5_000_001)), `${HOST} sent more than 5000000 bytes`],
    [plain("", 403), `${HOST} answered HTTP 403`],
  ] as const) {
    assert.deepEqual(await asking([answer]), { asked: ["parts/first.dat"], slept: [], fetched: [], absent: [], failed: { file: "first.dat", why } });
  }
});

test("the fetching says for how many parts it is, every wait, and how many files have come after every 25", (t) => withStore(async ({ store }) => {
  const said: unknown[] = [];
  t.mock.method(console, "error", (l: unknown) => void said.push(l));
  const subs = Array.from({ length: 50 }, (_, i) => `s/sub${i}.dat`);
  const server = ldrawServer((key) => (key === "parts/first.dat" ? ["0 A part", ...subs.map(line)].join("\n") : key === "parts/none.dat" ? null : "0 A subpart\n"), { "parts/first.dat": [plain("", 429, { "retry-after": "30" })] });
  const io = { fetch: server.fetch, sleep: async () => {} };
  await completeLibrary(sourcesOf(hand), ["3647", "first", "turm links", "none"], io, store);
  assert.deepEqual(said, [`Fetching LDraw files of 2 parts from ${HOST}`, `${HOST} answered HTTP 429; trying again in 30 seconds`, "25 LDraw files fetched", "50 LDraw files fetched"]);
  said.length = 0;
  await completeLibrary(sourcesOf(hand), ["3647", "turm links", "none"], io, store);
  assert.deepEqual(said, [], "without a request it says nothing");
  await completeLibrary(sourcesOf(hand), ["none", "second"], io, store);
  assert.deepEqual(said, [`Fetching LDraw files of 1 parts from ${HOST}`], "a part LDraw is known not to have is not counted");
}));

test("a part whose id is no LDraw name is found by the keyword table", () => withStore(async ({ store, extra }) => {
  const server = ldrawServer((key) => ({ "parts/2817.dat": "0 Plate  2 x  2\n", "parts/3648.dat": "0 Technic Gear 24 Tooth\n" })[key] ?? null);
  const stored = sourcesOf({ ...hand, keywords: { "2817x": ["2817", "2817b"], "3648": ["3648a"] } }, extra);
  const { sources, fetched, absent } = await completeLibrary(stored, ["2817X", "3648", "constructor"], { fetch: server.fetch, sleep: noWait }, store);
  assert.deepEqual(server.asked, ["parts/2817x.dat", "parts/2817.dat", "parts/3648.dat", "parts/constructor.dat"], "the keywords are asked only for a number that LDraw does not have");
  assert.deepEqual([fetched, absent], [["parts/2817.dat", "parts/3648.dat"], ["2817x.dat", "constructor.dat"]]);
  const mapper = new Mapper(sources.library, sources.keywords);
  assert.deepEqual(["2817X", "3648"].map((id) => mapper.map(id, "")).map((m) => [m.ldraw, m.method]), [[["2817"], "ldraw-keyword"], [["3648"], "direct"]]);
}));

const SITE = "http://127.0.0.1:8787";

// A workspace whose inventory lists the parts by number, the library at SITE with one geometry file and `server` as library.ldraw.org, each download kept in the workspace's folder.
function family(dir: string, ids: string[], snapshotParts: Partial<LibraryPart>[], geometry: GeometryFile, server: { fetch: typeof fetch }) {
  const ws = workspacePaths(join(dir, "workspace"));
  mkdirSync(ws.inventoryDir, { recursive: true });
  writeFileSync(ws.settingsJson, JSON.stringify({ librarySite: SITE }));
  writeFileSync(ws.inventoryLotsCsv, `part_id,color_id,color,name,qty,source\n${ids.map((id) => `${id},0,Black,Part,1,counted\n`).join("")}`);
  const snapshot: CatalogSnapshot = { version: geometry.snapshot, createdAt: "", licence: "CC BY-SA 4.0", parts: snapshotParts.map((p) => ({ id: "", revision: 1, name: "", nameDe: null, by: "person", data: {}, ...p })) };
  const requests: string[] = []; // to the library
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    if (!String(input).startsWith(SITE)) return server.fetch(input, init);
    requests.push(String(input).slice(SITE.length));
    return String(input).endsWith(geometryUrl(geometry.snapshot)) ? new Response(new Uint8Array(packGeometry(geometry))) : new Response("", { status: 404 });
  }) as typeof globalThis.fetch;
  const build = async () => {
    const { warnings } = await writeCatalog(ws, snapshot, { fetch, sleep: async () => {}, catalogRoot: join(dir, "catalog"), geometryRoot: join(dir, "geometry") });
    const text = readFileSync(ws.catalogJson, "utf8");
    return { warnings, text, parts: new Map((JSON.parse(text) as Catalog).parts.map((p) => [p.id, p])) };
  };
  return { ws, build, requests };
}

const again = "run brickineer catalog build again when this computer is online";

test("a part that could not be fetched says which file and why, one LDraw does not have says that it has no mapping, and the build finishes", { skip: NO_BRICKNET }, (t) => withStore(async ({ dir }) => {
  t.mock.method(console, "error", () => {});
  let down = true;
  const server = ldrawServer((key) => (key === "parts/32324.dat" ? `0 Technic Brick  4 x  4 with Open Center\n${line("s\\32324s01.dat")}\n${line("lost.dat")}\n` : key === "parts/s/32324s01.dat" && !down ? "0 ~Technic Brick\n" : key === "parts/6628.dat" ? "0 Technic Pin\n" : null));
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const res = await server.fetch(input, init);
    return down && String(input).endsWith("/s/32324s01.dat") ? new Response("", { status: 503 }) : res;
  }) as typeof globalThis.fetch;
  const ids = ["3647", "nolego99", "32324", "6628", "3647old", "turm links"];
  const { build, requests } = family(dir, ids, [{ id: "3647", name: "Technic Gear 8 Tooth" }], hand, { fetch });

  const first = await build();
  const why = `was not fetched: ${HOST} answered HTTP 503`;
  const findings = (parts: typeof first.parts) => ids.slice(1).map((id) => [id, parts.get(id)!.verification.status, parts.get(id)!.verification.findings]);
  assert.deepEqual(findings(first.parts), [
    ["nolego99", "unusable", ["no LDraw mapping", "no usable connectors"]],
    ["32324", "unusable", [`its LDraw file s/32324s01.dat ${why}; ${again}`]],
    ["6628", "unusable", [`its LDraw file 6628.dat ${why}; ${again}`]],
    ["3647old", "unusable", [`its LDraw file 3647old.dat ${why}; ${again}`]], // the keywords name a part that is there, but LDraw may have a file of its own number
    ["turm links", "unusable", ["no LDraw mapping", "no usable connectors"]],
  ]);
  assert.deepEqual(first.warnings, [`the LDraw file s/32324s01.dat ${why}; parts set aside: 32324, 6628, 3647old; ${again}`]);
  assert.deepEqual(first.parts.get("3647")!.ldraw, ["3647"]);
  assert.deepEqual(server.asked, ["parts/nolego99.dat", "parts/32324.dat", ...Array.from({ length: 3 }, () => "parts/s/32324s01.dat")]);

  down = false;
  server.asked.length = 0;
  const second = await build();
  assert.deepEqual(findings(second.parts).map(([id, , finding]) => [id, finding]), [
    ["nolego99", ["no LDraw mapping", "no usable connectors"]],
    ["32324", ["no usable connectors", "incomplete geometry, missing lost.dat"]],
    ["6628", ["no usable connectors"]],
    ["3647old", ["no usable connectors"]],
    ["turm links", ["no LDraw mapping", "no usable connectors"]],
  ]);
  assert.deepEqual(second.warnings, []);
  assert.deepEqual(server.asked, ["parts/s/32324s01.dat", "p/lost.dat", "parts/lost.dat", "parts/6628.dat", "parts/3647old.dat"], "the next build gets the rest, and does not ask again for the number LDraw did not have");
  assert.deepEqual(requests, [geometryUrl(3)], "the geometry file of the version the snapshot states is downloaded once");
}));

test("a part added to inventory.csv by hand is in the next catalog, and in the generated files", { skip: NO_BRICKNET }, (t) => withStore(async ({ dir }) => {
  t.mock.method(console, "error", () => {});
  const { ws, build } = family(dir, ["3647"], [{ id: "3647", name: "Technic Gear 8 Tooth" }], hand, ldrawServer(() => null));
  assert.deepEqual([...(await build()).parts.keys()], ["3647"]);
  assert.match(readFileSync(join(ws.inventoryDir, "inventory-for-claude.md"), "utf8"), /^## Gears and drive\n\n.*\n.*\n\| 3647 \| Part \|/m, "the first build groups a part by its name in the new catalog");
  writeFileSync(ws.inventoryLotsCsv, `${readFileSync(ws.inventoryLotsCsv, "utf8")}6628,11,Black,"Pin, 1/2"" long",4,counted\n`);
  const { parts } = await build();
  assert.deepEqual([...parts.values()].map((p) => [p.id, p.name, p.source]), [["3647", "Technic Gear 8 Tooth", "inventory"], ["6628", 'Pin, 1/2" long', "inventory"]]);
  assert.equal(readFileSync(ws.inventoryByPartCsv, "utf8"), 'part_id,name,qty\n3647,Part,1\n6628,"Pin, 1/2"" long",4\n');
  assert.deepEqual(readdirSync(dirname(ws.catalogJson)), ["catalog.json"]);
}));

test("what LDraw does not have is asked for once per geometry file", { skip: NO_BRICKNET }, (t) => withStore(async ({ dir }) => {
  t.mock.method(console, "error", () => {});
  let down = false;
  const server = ldrawServer((key) => (key === "parts/32324.dat" ? `0 Technic Brick\n${line("lost.dat")}\n` : null));
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => (down && String(input).endsWith("/32324.dat") ? lost() : server.fetch(input, init))) as typeof globalThis.fetch;
  const asked = async (g: GeometryFile) => {
    server.asked.length = 0;
    const { text } = await family(dir, ["nolego99", "32324"], [], g, { fetch }).build();
    return { asked: [...server.asked], text };
  };
  const record = join(dir, "geometry/3.absent.json");
  const gone = ["p/lost.dat", "parts/lost.dat", "parts/nolego99.dat"];

  down = true;
  assert.deepEqual((await asked(hand)).asked, ["parts/nolego99.dat"]);
  assert.deepEqual(JSON.parse(readFileSync(record, "utf8")), ["parts/nolego99.dat"], "a run that ends in a failure keeps what it had learned");
  down = false;
  const first = await asked(hand);
  assert.deepEqual(first.asked, ["parts/32324.dat", "p/lost.dat", "parts/lost.dat"]);
  assert.deepEqual(JSON.parse(readFileSync(record, "utf8")), gone);
  assert.deepEqual(await asked(hand), { asked: [], text: first.text }, "the next build asks for nothing and gives the same catalog");
  assert.deepEqual((await asked({ ...hand, snapshot: 4 })).asked, ["parts/nolego99.dat", "p/lost.dat", "parts/lost.dat"], "another geometry file has a record of its own");
  assert.deepEqual(filesUnder(join(dir, "geometry")), ["3.absent.json", "3.json.gz", "4.absent.json", "4.json.gz", "extra/parts/32324.dat"]);

  for (const damaged of ["[\"parts/nolego99.dat\"", "{\"parts/nolego99.dat\": 1}", "null"]) {
    writeFileSync(record, damaged);
    assert.deepEqual(await asked(hand), { asked: ["parts/nolego99.dat", "p/lost.dat", "parts/lost.dat"], text: first.text }, damaged);
    assert.deepEqual(JSON.parse(readFileSync(record, "utf8")), gone);
  }
  writeFileSync(record, JSON.stringify(["../../x.dat", 7, "parts/nolego99.dat"]));
  assert.deepEqual((await asked(hand)).asked, ["p/lost.dat", "parts/lost.dat"]);
  assert.deepEqual(JSON.parse(readFileSync(record, "utf8")), gone, "an entry of another form is passed over");
}));

test("a snapshot part the geometry file lacks is fetched by its mapping, and without one is set aside unasked", { skip: NO_BRICKNET }, (t) => withStore(async ({ dir }) => {
  t.mock.method(console, "error", () => {});
  const server = ldrawServer((key) => (key === "parts/6628.dat" ? "0 Technic Pin with Friction and Towball\n" : null));
  const part = async (data: LibraryPart["data"]) => {
    const { parts } = await family(dir, [], [{ id: "6628", name: "Technic Pin with Towball", data }], hand, server).build();
    const { ldraw, ldrawTitle, verification } = parts.get("6628")!;
    return { asked: [...server.asked], ldraw, ldrawTitle, findings: verification.findings };
  };
  assert.deepEqual(await part({}), { asked: [], ldraw: [], ldrawTitle: "", findings: ["no LDraw mapping", "no usable connectors"] });
  assert.deepEqual(await part({ mapping: { ldraw: ["6628"], method: "hand", confidence: "high", note: "LDraw's own number" } }), {
    asked: ["parts/6628.dat"], ldraw: ["6628"], ldrawTitle: "Technic Pin with Friction and Towball", findings: ["no usable connectors"], // the hand-made file has no holes or pins
  });
}));

test("a part of an older snapshot whose pose file cannot be fetched is set aside, and the build finishes", { skip: NO_BRICKNET }, (t) => withStore(async ({ dir }) => {
  t.mock.method(console, "error", () => {});
  const { build } = family(dir, [], [{ id: "61927c01", name: "Technic Linear Actuator" }], { ...hand, ldraw: { ...hand.ldraw, "parts/61927c01.dat": `0 ~Moved to 61927-f2\n${line("61927-f2.dat")}\n`, "parts/61927-f2.dat": "0 Technic Linear Actuator\n" } }, { fetch: async () => lost() });
  const { parts, warnings } = await build();
  const why = `was not fetched: ${HOST} could not be reached (fetch failed: getaddrinfo ENOTFOUND ${HOST})`;
  assert.deepEqual(parts.get("61927c01")!.verification.findings, [`its LDraw file 61927-f1.dat ${why}; ${again}`]);
  assert.deepEqual(warnings, [`the LDraw file 61927-f1.dat ${why}; parts set aside: 61927c01; ${again}`]);
}));

test("a cylinder whose second drawing is not on this computer stays a part without a stroke", { skip: NO_FULL_LIBRARY || NO_BRICKNET }, (t) => withStore(async ({ dir }) => {
  t.mock.method(console, "error", () => {});
  const all = fixtureSnapshot();
  const snapshot = { ...all, parts: all.parts.filter((p) => p.id === "19475c01") };
  const g = makeGeometry(snapshot, fullSources());
  delete g.ldraw["parts/19475-f2.dat"];
  let answer: () => Promise<Response> = async () => lost();
  const { build } = family(dir, [], snapshot.parts, g, { fetch: (async (input: string | URL | Request, init?: RequestInit) => (String(input).endsWith("/19475-f2.dat") ? answer() : officialServer().fetch(input, init))) as typeof globalThis.fetch });
  const built = async () => {
    const { parts, warnings } = await build();
    const { joint, slide, bodies, connectors, verification } = parts.get("19475c01")!;
    return { stroke: slide?.travel, kind: joint?.kind, bodies: bodies?.length, on: connectors.map((c) => c.body), status: verification.status, findings: verification.findings, warnings };
  };
  const rigid = { stroke: undefined, kind: undefined, bodies: undefined, on: Array.from({ length: 5 }, () => undefined), status: "reviewed", findings: undefined };

  const why = `was not fetched: ${HOST} could not be reached (fetch failed: getaddrinfo ENOTFOUND ${HOST})`;
  assert.deepEqual(await built(), { ...rigid, warnings: [`the LDraw file 19475-f2.dat ${why}; parts set aside: none; ${again}`, `19475c01 stands without its stroke: its LDraw file 19475-f2.dat ${why}; ${again}`] });

  answer = async () => new Response("", { status: 404 });
  assert.deepEqual(await built(), { ...rigid, warnings: ["19475c01 stands without its stroke: its LDraw file 19475-f2.dat is not in LDraw"] });

  rmSync(join(dir, "geometry/1.absent.json"));
  answer = async () => new Response(fullSources().library.text("19475-f2.dat")!);
  assert.deepEqual(await built(), { stroke: 38, kind: "slide", bodies: 2, on: [0, 0, 0, 1, 0], status: "reviewed", findings: undefined, warnings: [] });
}));

test("an altered file beside the geometry file changes no part of the library", { skip: NO_FULL_LIBRARY || NO_BRICKNET }, () => withStore(async ({ dir, extra }) => {
  const all = fixtureSnapshot();
  const snapshot = { ...all, parts: all.parts.filter((p) => ["3647", "30361c"].includes(p.id)) };
  const g = makeGeometry(snapshot, fullSources());
  const ws = workspacePaths(dir);
  mkdirSync(ws.inventoryDir, { recursive: true });
  writeFileSync(ws.inventoryByPartCsv, "part_id,name,qty\n3647,Technic Gear 8 Tooth,1\n");
  const built = () => serialiseCatalog(buildCatalog(inventoryRows(ws), snapshot, sourcesOf(g, extra)).catalog);
  const before = built();
  const altered = "0 Technic Gear  9 Tooth\n3 16 0 0 0 20 0 0 0 0 20\n";
  for (const key of ["parts/3647.dat", "p/3647.dat", "parts/30361c.dat"]) {
    mkdirSync(dirname(join(extra, key)), { recursive: true });
    writeFileSync(join(extra, key), altered);
  }
  assert.equal(built(), before);
}));
