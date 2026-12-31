import { test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { buildSnapshot, serialiseCatalog } from "../engine/src/catalog/build.ts";
import { cachedVersions, catalogSnapshot, parseCatalogSnapshot, proposePart } from "../engine/src/catalog/library.ts";
import type { CatalogSnapshot } from "../engine/src/catalog/library.ts";
import { geometryPath, packGeometry, readGeometry, storedSources, storeGeometry } from "../engine/src/catalog/geometry-file.ts";
import { refOf } from "../engine/src/catalog/ldraw.ts";
import { proposeCatalogPart } from "../engine/src/catalog/propose.ts";
import type { PartData } from "../engine/src/catalog/types.ts";
import { writeTarget, LIBRARY_SITE } from "../engine/src/settings.ts";
import { WORKSPACE_ENV, workspacePaths } from "../engine/src/paths.ts";
import { FIXTURE_SNAPSHOT, NO_BRICKNET, NO_GEOMETRY } from "./fixtures/workspace.ts";
import { filesUnder, ldrawServer, ownFolder } from "./fixtures/ldraw.ts";
import { PNG } from "./fixtures/pictures.ts";
import { geometryUrl } from "../engine/src/library/contract.ts";
import type { CatalogInfo } from "../engine/src/library/contract.ts";

const SITE = "http://127.0.0.1:8787";
const KEY = "maintainer-key";
const WRITE_KEY = { setting: "libraryWriteKey" as const, value: KEY };
const chain = { id: "3711", name: "Technic Chain Link", nameDe: "Kettenglied", by: "person" as const, data: { review: { outcome: "ok", note: "matches", by: "person" } } };

type Published = Omit<CatalogSnapshot["parts"][number], "revision" | "data"> & { data: unknown };

// A library that answers in the form the contract states: published snapshots, the latest of which is the newest with a geometry file, and part proposals, kept as they were sent with the write key.
function library() {
  const snapshots: { version: number; createdAt: string; licence: string; parts: unknown[] }[] = [];
  const geometry = new Map<number, Uint8Array<ArrayBuffer>>();
  const proposals: Record<string, unknown>[] = [];
  const requests: string[] = [];
  let online = true;
  const refuse = (status: number, error: string): Response => Response.json({ error }, { status });
  const latest = (): Response => {
    const newest = snapshots.findLast((s) => geometry.has(s.version));
    if (newest === undefined) return refuse(404, "no snapshot");
    const { version, createdAt, parts } = newest;
    return Response.json({ version, createdAt, url: `/api/catalog/snapshots/${version}.json`, partCount: parts.length } satisfies CatalogInfo);
  };
  const propose = async (request: Request): Promise<Response> => {
    if (request.headers.get("authorization") !== `Bearer ${KEY}`) return refuse(401, "a library write key is required");
    const form = await request.formData();
    const render = form.get("render") as File;
    const proposal = JSON.parse(String(form.get("proposal"))) as Record<string, unknown>;
    proposals.push({ ...proposal, render: [render.type, Buffer.from(await render.arrayBuffer())] });
    return Response.json({ id: proposal.id, revision: 1, status: "proposed" }, { status: 201 });
  };
  const fetch: typeof globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    if (!online) throw new TypeError("fetch failed");
    const request = new Request(input, init);
    const { pathname } = new URL(request.url);
    requests.push(pathname);
    if (request.method === "POST" && pathname === "/api/parts/proposals") return propose(request);
    if (pathname === "/api/catalog/latest") return latest();
    const snapshot = snapshots.find((s) => pathname === `/api/catalog/snapshots/${s.version}.json`);
    if (snapshot !== undefined) return Response.json(snapshot);
    const file = [...geometry].find(([version]) => pathname === geometryUrl(version));
    return file === undefined ? refuse(404, "not found") : new Response(file[1]);
  }) as typeof globalThis.fetch;
  return {
    fetch, requests, proposals,
    publish: (parts: Published[]) => void snapshots.push({ version: snapshots.length + 1, createdAt: "2026-11-13 00:00:00", licence: "CC BY-SA 4.0", parts: parts.map((p) => ({ ...p, revision: 1 })) }),
    putGeometry: (version: number, bytes: Uint8Array) => void geometry.set(version, new Uint8Array(bytes)),
    offline: () => void (online = false),
  };
}

// Runs with two empty folders, for catalog snapshots and for their geometry files.
const withRoot = async (run: (root: string, geometryRoot: string) => Promise<void>) => {
  const dir = ownFolder(mkdtempSync(join(tmpdir(), "catalog-")));
  const root = join(dir, "catalog");
  mkdirSync(root);
  try {
    await run(root, join(dir, "geometry"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const geometryOf = (version: number): Buffer => packGeometry({ snapshot: version, ldrawRelease: "2026-10", shadowCommit: "9b1131f", ldraw: { "parts/3711.dat": "0 Technic Chain Link\n" }, shadow: {}, keywords: {}, notices: {} });

test("the latest snapshot is downloaded once, a pin builds from its version, and offline the newest download stands in", () => withRoot(async (root, geometryRoot) => {
  const lib = library();
  const from = (fetch: typeof globalThis.fetch, pin?: number) => catalogSnapshot({ client: { site: SITE, fetch, sleep: async () => {} }, root, geometryRoot, pin });
  const latest = (pin?: number) => from(lib.fetch, pin);
  await assert.rejects(latest(), /no catalog snapshot: the parts library could not be asked for one \(.*404 no snapshot\) and none is downloaded in /);
  lib.publish([chain]);
  lib.putGeometry(1, geometryOf(1));
  lib.requests.length = 0;
  const first = await latest();
  assert.deepEqual([first.snapshot.version, first.downloaded, first.warning, first.snapshot.parts[0].nameDe], [1, true, null, "Kettenglied"]);
  assert.deepEqual(lib.requests, ["/api/catalog/latest", "/api/catalog/snapshots/1.json", geometryUrl(1)]);
  assert.deepEqual([filesUnder(root), filesUnder(geometryRoot)], [["1.json"], ["1.json.gz"]]);
  lib.requests.length = 0;
  assert.equal((await latest()).downloaded, false);
  assert.deepEqual(lib.requests, ["/api/catalog/latest"], "a downloaded snapshot is not fetched again");

  lib.publish([{ ...chain, data: {} }]);
  lib.putGeometry(2, geometryOf(2));
  const refusing = (async (input: string | URL | Request, init?: RequestInit) => (String(input).endsWith(geometryUrl(2)) ? new Response("", { status: 503 }) : lib.fetch(input, init))) as typeof globalThis.fetch;
  const without = await from(refusing);
  assert.equal(without.snapshot.version, 1, "a snapshot whose geometry file does not come is not built from");
  assert.match(without.warning!, /could not be asked for its latest catalog \(.*geometry\/2\.json\.gz: 503\); built from downloaded catalog snapshot 1/);
  assert.deepEqual(filesUnder(root), ["1.json"], "nor stored");
  lib.requests.length = 0;
  const second = await latest();
  assert.deepEqual([second.snapshot.version, second.snapshot.parts[0].data], [2, {}]);
  assert.deepEqual(cachedVersions(root), [2, 1]);
  const pinned = await latest(1);
  assert.deepEqual([pinned.snapshot.version, pinned.downloaded], [1, false]);
  assert.deepEqual(lib.requests.filter((r) => r.includes("/geometry/")), [geometryUrl(2)], "one request for each version's geometry file");

  lib.publish([chain]);
  await assert.rejects(latest(3), /geometry file of catalog snapshot 3, which the setting catalogSnapshot pins, is not downloaded in .* and the parts library could not send it \(.*404 not found\)/);
  assert.deepEqual(cachedVersions(root), [2, 1]);

  lib.offline();
  const offline = await latest();
  assert.equal(offline.snapshot.version, 2);
  assert.match(offline.warning!, /could not be asked for its latest catalog \(fetch failed\); built from downloaded catalog snapshot 2/);
  await assert.rejects(latest(3), /catalog snapshot 3, which the setting catalogSnapshot pins, is not downloaded in .* and the parts library could not send it \(fetch failed\)/);
  await assert.rejects(latest(0), /catalogSnapshot must be a snapshot version/);
  rmSync(join(geometryRoot, "2.json.gz"));
  assert.equal((await latest()).snapshot.version, 1, "a version whose geometry file is missing does not stand in");
  rmSync(join(geometryRoot, "1.json.gz"));
  await assert.rejects(latest(), /no catalog snapshot: .*fetch failed.* Run brickineer catalog build again when this computer is online/);
}));

test("a stored geometry file that is damaged is downloaded again, and never stands in", () => withRoot(async (root, geometryRoot) => {
  const lib = library();
  for (const version of [1, 2]) {
    lib.publish([{ ...chain, data: version === 1 ? chain.data : {} }]);
    lib.putGeometry(version, geometryOf(version));
    await catalogSnapshot({ client: { site: SITE, fetch: lib.fetch }, root, geometryRoot });
  }
  const latest = () => catalogSnapshot({ client: { site: SITE, fetch: lib.fetch, sleep: async () => {} }, root, geometryRoot });
  writeFileSync(geometryPath(2, geometryRoot), "junk");
  lib.requests.length = 0;
  assert.equal((await latest()).snapshot.version, 2);
  assert.deepEqual(lib.requests, ["/api/catalog/latest", geometryUrl(2)]);
  assert.ok(readFileSync(geometryPath(2, geometryRoot)).equals(geometryOf(2)));
  writeFileSync(geometryPath(2, geometryRoot), "junk");
  lib.offline();
  assert.equal((await latest()).snapshot.version, 1, "the older whole one stands in");
}));

test("a damaged geometry file is an error, and neither file is stored", () => withRoot(async (root, geometryRoot) => {
  const lib = library();
  lib.publish([chain]);
  lib.putGeometry(1, geometryOf(1));
  await catalogSnapshot({ client: { site: SITE, fetch: lib.fetch }, root, geometryRoot });
  lib.publish([{ ...chain, data: {} }]);
  for (const [bytes, message] of [
    [geometryOf(2).subarray(0, 100), /^Error: the geometry file of catalog snapshot 2: unexpected end of file$/],
    [geometryOf(1), /^Error: the geometry file of catalog snapshot 2: snapshot: must be 2, not 1$/],
    [gzipSync(JSON.stringify({ snapshot: 2, ldrawRelease: "", shadowCommit: "", ldraw: { "../../x.dat": "0" }, shadow: {}, keywords: {}, notices: {} })), /^Error: the geometry file of catalog snapshot 2: ldraw: "\.\.\/\.\.\/x\.dat" is not a well-formed name$/],
  ] as const) {
    lib.putGeometry(2, bytes);
    for (const pin of [undefined, 2]) await assert.rejects(catalogSnapshot({ client: { site: SITE, fetch: lib.fetch }, root, geometryRoot, pin }), message, "though snapshot 1 is downloaded");
  }
  assert.deepEqual([filesUnder(root), filesUnder(geometryRoot)], [["1.json"], ["1.json.gz"]]);
}));

test("a snapshot is checked before it is stored: paths, types and versions", () => withRoot(async (root, geometryRoot) => {
  const good = { version: 1, createdAt: "2026-11-13 00:00:00", licence: "CC BY-SA 4.0", parts: [{ ...chain, revision: 1 }] };
  assert.equal(parseCatalogSnapshot(good, 1).parts.length, 1);
  const bad: [unknown, RegExp][] = [
    [{ ...good, version: 2 }, /not a snapshot of that version/],
    [{ ...good, parts: [{ ...chain, revision: 1, id: "../x" }] }, /id: must match/],
    [{ ...good, parts: [{ ...chain, revision: 1 }, { ...chain, revision: 1 }] }, /3711 twice/],
    [{ ...good, parts: [{ ...chain, revision: 1, data: { flexible: ["../../etc/passwd.dat"] } }] }, /flexible\[0\]: must match/],
    [{ ...good, parts: [{ ...chain, revision: 1, data: { mapping: { ldraw: ["../x"], method: "hand", confidence: "high", note: "" } } }] }, /mapping\.ldraw\[0\]: must match/],
    [{ ...good, parts: [{ ...chain, revision: 1, data: { connectors: { add: [{ type: "laser", through: true, group: null }] } } }] }, /connectors\.add\[0\]\.type: must be one of .*, not "laser"$/],
    [{ ...good, parts: [{ ...chain, revision: 1, data: { review: { outcome: "ok", note: "x", by: "robot" } } }] }, /review\.by: must be one of/],
  ];
  for (const [value, message] of bad) assert.throws(() => parseCatalogSnapshot(value, 1), message);
  assert.deepEqual(parseCatalogSnapshot({ ...good, parts: [{ ...chain, revision: 1, data: { future: 1, mirrorOf: "3712", unverified: ["mass"] } }] }, 1).parts[0].data, { unverified: ["mass"] }, "unknown keys are left out, and so is mirrorOf, which older snapshots carry");

  const lib = library();
  lib.publish([{ ...chain, data: { flexible: ["../x.dat"] } }]);
  lib.putGeometry(1, geometryOf(1));
  storeGeometry(7, geometryOf(7), geometryRoot);
  writeFileSync(join(root, "7.json"), JSON.stringify({ version: 7, createdAt: "2026-11-01 00:00:00", licence: "CC BY-SA 4.0", parts: [{ ...chain, revision: 1 }] }));
  await assert.rejects(catalogSnapshot({ client: { site: SITE, fetch: lib.fetch }, root, geometryRoot }), (e: Error) => !/could not be asked/.test(e.message) && /flexible\[0\]: must match/.test(e.message), "a snapshot that fails its check is an error, though another is downloaded");
  rmSync(join(root, "7.json"));
  assert.deepEqual([readdirSync(root), readdirSync(geometryRoot)], [[], ["7.json.gz"]], "nothing is written");
  writeFileSync(join(root, "1.json"), "{ not json");
  await assert.rejects(catalogSnapshot({ client: { site: SITE, fetch: lib.fetch }, root, geometryRoot, pin: 1 }), /flexible\[0\]: must match/, "an unreadable download is fetched again");
}));

test("a snapshot with what the sets saw is read, and a wrong number in it is refused by name", () => {
  const seen = { sets: 3, of: 183, by: ["8-1", "42083-1"], joining: 2, open: [{ type: "axle-hole", mid: [0, 10, -2.5] }] };
  const read = (value: unknown) => parseCatalogSnapshot({ version: 1, createdAt: "2026-12-24 00:00:00", licence: "CC BY-SA 4.0", parts: [{ ...chain, revision: 1, data: { seen: value } }] }, 1).parts[0].data;
  assert.deepEqual(read({ ...seen, later: 1 }), { seen });
  assert.deepEqual(read({ ...seen, by: [], open: [] }).seen, { ...seen, by: [], open: [] });
  const coloured = { ...seen, colours: [[0, 3], [71, 1]] };
  assert.deepEqual(read(coloured).seen, coloured);
  const at = "catalog snapshot 1 3711.seen";
  const wrong: [Record<string, unknown> | null, string][] = [
    [null, `${at}: must be an object`],
    [{ sets: 2.5 }, `${at}.sets: must be a whole number`],
    [{ of: -1 }, `${at}.of: must be a whole number`],
    [{ sets: 184 }, `${at}.sets: must be at most the 183 of .of`],
    [{ joining: "2" }, `${at}.joining: must be a whole number`],
    [{ by: ["42083-1", "42083"] }, `${at}.by[1]: must match`],
    [{ by: "42083-1" }, `${at}.by: must be a list`],
    [{ open: {} }, `${at}.open: must be a list`],
    [{ open: [{ type: "towball", mid: [0, 0, 0] }] }, `${at}.open[0].type: must be one of stud, `],
    [{ open: [{ type: "pin", mid: [0, 0] }] }, `${at}.open[0].mid: must be three numbers`],
    [{ colours: { 0: 3 } }, `${at}.colours: must be a list`],
    [{ colours: [[0, 1], [4]] }, `${at}.colours[1]: must be two whole numbers`],
    [{ colours: [[0, 1.5]] }, `${at}.colours[0]: must be two whole numbers`],
    [{ colours: [["0", 1]] }, `${at}.colours[0]: must be two whole numbers`],
    [{ colours: [[0, 2], [4, 1], [0, 1]] }, `${at}.colours[2]: names the colour 0 twice`],
    [{ colours: [[0, 4]] }, `${at}.colours[0]: must count at most the 3 of .sets`],
  ];
  for (const [over, message] of wrong) assert.throws(() => read(over && { ...seen, ...over }), (e: Error) => e.message.startsWith(message), message);
});

test("a snapshot with the colours a part exists in is read, and a wrong one is refused by name", () => {
  const colours = { source: "Rebrickable", in: [[0, 40], [71, 1]] };
  const read = (value: unknown) => parseCatalogSnapshot({ version: 1, createdAt: "2026-12-27 00:00:00", licence: "CC BY-SA 4.0", parts: [{ ...chain, revision: 1, data: { colours: value } }] }, 1).parts[0].data;
  assert.deepEqual(read(colours), { colours });
  assert.deepEqual(read({ ...colours, asOf: "2026-12-27" }), { colours }, "a further key is left out");
  const at = "catalog snapshot 1 3711.colours";
  const wrong: [unknown, string][] = [
    [colours.in, `${at}: must be an object`],
    [{ in: colours.in }, `${at}.source: must be text of 1 to 100 characters`],
    [{ ...colours, source: "" }, `${at}.source: must be text of 1 to 100 characters`],
    [{ ...colours, source: "x".repeat(101) }, `${at}.source: must be text of 1 to 100 characters`],
    [{ source: "Rebrickable" }, `${at}.in: must be a list`],
    [{ ...colours, in: [] }, `${at}.in: must name a colour`],
    [{ ...colours, in: [[0, 40], [71]] }, `${at}.in[1]: must be two whole numbers`],
    [{ ...colours, in: [[0, 1.5]] }, `${at}.in[0]: must be two whole numbers`],
    [{ ...colours, in: [[-1, 2]] }, `${at}.in[0]: must be two whole numbers`],
    [{ ...colours, in: [[0, 40], [71, 0]] }, `${at}.in[1]: must count at least one set`],
    [{ ...colours, in: [[0, 40], [71, 1], [0, 2]] }, `${at}.in[2]: names the colour 0 twice`],
  ];
  for (const [value, message] of wrong) assert.throws(() => read(value), (e: Error) => e.message.startsWith(message), message);
});

test("a part proposal sends the data, render and note with the write key", async () => {
  const lib = library();
  const sent = await proposePart({ client: { site: SITE, fetch: lib.fetch, key: WRITE_KEY }, id: "53178", name: "Pneumatic Cylinder Bracket", nameDe: null, by: "agent", note: "Derived holes match the render", data: { review: { outcome: "ok", note: "Two derived pin holes", by: "agent" } }, render: PNG });
  assert.deepEqual(sent, { id: "53178", revision: 1, status: "proposed" });
  assert.deepEqual(lib.proposals, [{ id: "53178", name: "Pneumatic Cylinder Bracket", nameDe: null, by: "agent", note: "Derived holes match the render", data: { review: { outcome: "ok", note: "Two derived pin holes", by: "agent" } }, render: ["image/png", PNG] }]);
  const base = { client: { site: SITE, fetch: lib.fetch }, id: "53178", name: "x", nameDe: null, by: "agent" as const, note: "n", data: {}, render: PNG };
  await assert.rejects(proposePart(base), /libraryWriteKey is not set/);
  await assert.rejects(proposePart({ ...base, client: { ...base.client, key: WRITE_KEY }, note: " " }), /--note must say/);
  await assert.rejects(proposePart({ ...base, client: { ...base.client, key: WRITE_KEY }, data: { equivalentTo: ["../x"] } }), /equivalentTo\[0\]: must match/);
});

test("a snapshot or a proposal with a connector type of the app's own is refused by name", async () => {
  const lib = library();
  const client = { site: SITE, fetch: lib.fetch, key: WRITE_KEY };
  const spot = { base: [0, 0, 0], mid: [0, 0, 0], axis: [0, 0, 1], ref: [1, 0, 0], length: 0, gender: "M", through: true, secs: "", group: null };
  for (const type of ["towball", "towball-socket", "cv-ball", "cv-cup", "spindle"]) {
    const data = { connectors: { add: [{ type, ...spot }] } };
    const refused = /3711\.connectors\.add\[0\]\.type: must be one of stud, /;
    assert.throws(() => parseCatalogSnapshot({ version: 1, createdAt: "2026-11-13 00:00:00", licence: "CC BY-SA 4.0", parts: [{ ...chain, revision: 1, data }] }, 1), refused, type);
    await assert.rejects(proposePart({ client, id: "3711", name: "Technic Chain Link", nameDe: null, by: "agent", note: "n", data: data as never, render: PNG }), refused, type);
  }
  assert.deepEqual(lib.requests, [], "nothing is sent");
});

const NO_BUILD = { skip: NO_GEOMETRY || NO_BRICKNET }; // what a catalog build reads

test("a part's number at Rebrickable is read from its data and leaves the catalog as it is, and one of another form is refused by name", NO_BUILD, () => {
  const read = (data: unknown): CatalogSnapshot => parseCatalogSnapshot({ version: 1, createdAt: "2026-11-13 00:00:00", licence: "CC BY-SA 4.0", parts: [{ id: "58121c01", revision: 1, name: "Power Functions XL-Motor", nameDe: null, by: "person", data }] }, 1);
  const own = read({ rebrickable: "58121" });
  assert.deepEqual(own.parts[0].data, { rebrickable: "58121" });
  const catalogOf = (snapshot: CatalogSnapshot): string => serialiseCatalog(buildSnapshot(snapshot, storedSources(1)).catalog);
  assert.equal(catalogOf(own), catalogOf(read({})));
  for (const rebrickable of ["", "58121/../x", "-58121", "5".repeat(33), 58121]) assert.throws(() => read({ rebrickable }), /58121c01\.rebrickable: must match/, String(rebrickable));
});

// The geometry file of snapshot 1 without the files of the given parts, and a library.ldraw.org that has every file on this computer.
function without(...parts: string[]) {
  const g = readGeometry(1);
  const { library } = storedSources(1);
  const ldraw = Object.fromEntries(Object.entries(g.ldraw).filter(([key]) => !parts.some((part) => key === `parts/${part}.dat`)));
  return { bytes: packGeometry({ ...g, ldraw }), server: ldrawServer((key) => (library.find(refOf(key)) === key ? library.text(refOf(key)) : null)) };
}

// A render as the reviewer's sheet is written, by its path.
function picture(dir: string): string {
  const path = join(dir, "render.png");
  writeFileSync(path, PNG);
  return path;
}

test("catalog propose builds the part alone with the proposed data, shows what it would send, and sends it with its render only when asked to", { skip: NO_BUILD.skip }, () => withRoot(async (root, geometryRoot) => {
  copyFileSync(FIXTURE_SNAPSHOT, join(root, "1.json"));
  const { bytes, server } = without();
  storeGeometry(1, bytes, geometryRoot);
  const lib = library();
  const client = { site: SITE, fetch: lib.fetch, key: WRITE_KEY };
  const ldraw = { fetch: server.fetch, sleep: async () => {} };
  const rendered: string[] = [];
  const render = async (part: { id: string; connectors: unknown[] }) => {
    rendered.push(`${part.id} ${part.connectors.length}`);
    return picture(root);
  };
  const base = { client, root, geometryRoot, ldraw, render, outDir: root, send: true };
  const { verification, ...shown } = await proposeCatalogPart({ ...base, client: { site: SITE, fetch: lib.fetch }, id: "3711", note: "Recheck", by: "person", send: false });
  assert.equal(verification.status, "reviewed");
  assert.deepEqual(shown, {
    site: SITE, render: join(root, "render.png"), sent: null,
    proposal: { id: "3711", name: "Technic Chain Link", nameDe: "Kettenglied", by: "person", note: "Recheck", data: { review: { outcome: "ok", note: "Connector set matches the render", by: "person" } } },
  });
  assert.deepEqual([lib.requests, rendered.splice(0).length], [[], 1], "nothing is sent, and no key is needed");
  const kept = await proposeCatalogPart({ ...base, id: "3711", note: "Recheck", by: "person" });
  assert.equal(kept.verification.status, "reviewed");
  assert.deepEqual(kept.sent, { id: "3711", revision: 1, status: "proposed" });
  const [{ data, nameDe, render: picked }] = lib.proposals;
  assert.deepEqual(picked, ["image/png", PNG]);
  assert.deepEqual(data, { review: { outcome: "ok", note: "Connector set matches the render", by: "person" } }, "the snapshot's data when none is given");
  assert.equal(nameDe, "Kettenglied");

  const flagged = { review: { outcome: "flagged", note: "Clip too loose", by: "agent" } } as const;
  const changed = await proposeCatalogPart({ ...base, id: "3713", note: "Flag", by: "agent", data: { ...flagged, connectors: { remove: [{ type: "axle-hole", near: [0, 0, 0] }] } } });
  assert.deepEqual(changed.verification.review, flagged.review);
  assert.deepEqual(rendered.map((r) => r.split(" ")[0]), ["3711", "3713"]);
  assert.deepEqual(server.asked, [], "the geometry file holds both");
  await assert.rejects(proposeCatalogPart({ ...base, id: "3713", note: "x", by: "agent", data: { connectors: { remove: [{ type: "stud", near: [99, 99, 99] }] } } }), /removes no connector of type stud/);
  await assert.rejects(proposeCatalogPart({ ...base, id: "nope", note: "x", by: "agent" }), /not in the catalog/);
  await assert.rejects(proposeCatalogPart({ ...base, root: join(root, "empty"), id: "3711", note: "x", by: "agent" }), /has no data in the downloaded catalog snapshot 1; pass --data/);
  await assert.rejects(proposeCatalogPart({ ...base, geometryRoot: join(root, "empty"), id: "3711", note: "x", by: "agent" }), /the LDraw files of catalog snapshot 1 are not on this computer; run brickineer catalog build/);
}));

test("catalog propose fetches the files of a part the geometry file lacks, and sends nothing when they do not come or the catalog names no snapshot", { skip: NO_BUILD.skip }, () => withRoot(async (root, geometryRoot) => {
  const { bytes, server } = without("3713");
  storeGeometry(1, bytes, geometryRoot);
  let lib = library();
  let down = true;
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => (down ? new Response("", { status: 403 }) : server.fetch(input, init))) as typeof globalThis.fetch;
  const propose = (data: PartData) => proposeCatalogPart({ client: { site: SITE, fetch: lib.fetch, key: WRITE_KEY }, root, geometryRoot, ldraw: { fetch, sleep: async () => {} }, render: async () => picture(root), outDir: root, send: true, id: "32324", note: "Checked", by: "agent", data });
  const review = { outcome: "ok", note: "Matches the render", by: "agent" } as const;
  await assert.rejects(propose({ review }), /^Error: nothing was sent: the LDraw file 32324\.dat of 32324 was not fetched: library\.ldraw\.org answered HTTP 403$/);
  assert.deepEqual(lib.requests, []);
  down = false;
  assert.equal((await propose({ review })).verification.status, "reviewed", "the part maps to the file just fetched");
  assert.equal(server.asked[0], "parts/32324.dat");
  lib = library();
  await propose({ review, mapping: { ldraw: ["3713"], method: "hand", confidence: "high", note: "" } });
  assert.ok(server.asked.includes("parts/3713.dat"), "and to the file the data names");

  const env = process.env[WORKSPACE_ENV];
  const ws = workspacePaths(join(root, "workspace"));
  mkdirSync(join(ws.dir, "catalog"), { recursive: true });
  writeFileSync(ws.marker, "{}");
  writeFileSync(ws.catalogJson, JSON.stringify({ parts: [{ id: "32324", name: "Technic Brick" }] }));
  lib.requests.length = 0;
  try {
    process.env[WORKSPACE_ENV] = ws.dir;
    await assert.rejects(propose({ review }), /the workspace's catalog names no catalog snapshot; run brickineer catalog build/);
  } finally {
    process.env[WORKSPACE_ENV] = env;
  }
  assert.deepEqual(lib.requests, []);
}));

test("a keyed request goes to --site or settings.local.json's librarySite, never a workspace's", () => withRoot(async (root) => {
  assert.deepEqual(writeTarget(undefined, root), { site: LIBRARY_SITE, key: undefined });
  writeFileSync(join(root, "settings.local.json"), JSON.stringify({ libraryWriteKey: "k", librarySite: "http://127.0.0.1:8787" }));
  assert.deepEqual(writeTarget(undefined, root), { site: "http://127.0.0.1:8787", key: { setting: "libraryWriteKey", value: "k" } });
  assert.deepEqual(writeTarget("https://other.test", root), { site: "https://other.test", key: { setting: "libraryWriteKey", value: "k" } });
}));
