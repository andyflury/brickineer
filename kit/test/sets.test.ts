import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { countSets, fetchSet, importSets, propose, setNumber } from "../../engine/src/inventory/sets.ts";
import type { Client } from "../../engine/src/inventory/sets.ts";

const FIXTURES = join(import.meta.dirname, "../../test/fixtures/rebrickable");
const fixture = (name: string): unknown => JSON.parse(readFileSync(join(FIXTURES, name), "utf8"));
const KEY = "test-key-123";
const API = "https://rebrickable.com/api/v3/lego/sets/42133-1/";

interface Call {
  url: string;
  auth: string | null;
}

// A fetch that answers from the recorded fixtures by URL, after `limited` 429 answers.
function fakeClient(limited = 0): { client: Client; calls: Call[]; slept: number[] } {
  const calls: Call[] = [];
  const slept: number[] = [];
  let throttle = limited;
  const routes: Record<string, unknown> = {
    [API]: fixture("set-42133-1.json"),
    [`${API}parts/?page_size=1000&inc_part_details=1&inc_color_details=1`]: fixture("parts-42133-1-page1.json"),
    [`${API}parts/?inc_color_details=1&inc_part_details=1&page=2&page_size=1000`]: fixture("parts-42133-1-page2.json"),
  };
  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, auth: new Headers(init?.headers).get("authorization") });
    if (throttle > 0) {
      throttle -= 1;
      return new Response("{}", { status: 429, headers: { "retry-after": "3" } });
    }
    return url in routes ? Response.json(routes[url]) : new Response('{"detail":"Not found."}', { status: 404 });
  }) as typeof fetch;
  return { client: { apiKey: KEY, fetch: fakeFetch, sleep: async (ms) => void slept.push(ms) }, calls, slept };
}

test("a set number without a variant gets -1, and repeats count as quantity", () => {
  assert.equal(setNumber("42100"), "42100-1");
  assert.equal(setNumber("42100-2"), "42100-2");
  assert.throws(() => setNumber("42100/../x"), /not a set number/);
  assert.deepEqual(countSets(["42133", "42133-1", "8880"]), [{ set_num: "42133-1", quantity: 2 }, { set_num: "8880-1", quantity: 1 }]);
});

test("a set's parts follow every page, leave out spares and stickers, and carry BrickLink numbers", async () => {
  const { client, calls } = fakeClient();
  const set = await fetchSet(client, "42133-1");
  assert.equal(set.name, "Telehandler");
  assert.equal(set.stickers, 1);
  assert.deepEqual(set.parts.map((p) => [p.rebrickable, p.bricklink, p.colorId, p.color, p.qty]), [
    ["2780", "2780", "11", "Black", 18],
    ["3648b", "3648", "86", "Light Bluish Gray", 2],
    ["32524", "32524", "3", "Yellow", 4],
    ["65470", null, "85", "Dark Bluish Gray", 1],
  ]);
  assert.equal(calls.length, 3);
  assert.ok(calls.every((c) => c.auth === `key ${KEY}`));
});

test("a 429 waits for Retry-After and tries again", async () => {
  const { client, calls, slept } = fakeClient(2);
  await fetchSet(client, "42133-1");
  assert.deepEqual(slept, [3000, 3000]);
  assert.equal(calls.length, 5);
});

test("a server error and a lost connection are tried again a bounded number of times, and then keep their reason", async () => {
  const slept: number[] = [];
  const asking = (answer: () => Response): Client => ({ apiKey: KEY, fetch: (async () => answer()) as typeof fetch, sleep: async (ms) => void slept.push(ms) });
  await assert.rejects(fetchSet(asking(() => new Response("<html>", { status: 502 })), "42133-1"), /Rebrickable answered HTTP 502$/);
  assert.deepEqual(slept, [1000, 2000, 4000, 8000, 16000]);
  slept.length = 0;
  await assert.rejects(fetchSet(asking(() => { throw new TypeError("fetch failed"); }), "42133-1"), /Rebrickable could not be reached \(fetch failed\)$/);
  assert.equal(slept.length, 5);
});

test("an answer that breaks off is asked for again, and one that is no JSON fails with what was asked", async () => {
  const { client, slept } = fakeClient();
  let broken = 1;
  const breaking: Client = { ...client, fetch: (async (...asked: Parameters<typeof fetch>) => (broken-- > 0 ? new Response(new ReadableStream({ start: (c) => c.error(new TypeError("terminated")) })) : client.fetch(...asked))) as typeof fetch };
  assert.equal((await fetchSet(breaking, "42133-1")).name, "Telehandler");
  assert.deepEqual(slept, [1000]);
  broken = Infinity;
  await assert.rejects(fetchSet(breaking, "42133-1"), /^Error: set 42133-1: Rebrickable could not be reached \(terminated\)$/);
  slept.length = 0;
  await assert.rejects(fetchSet({ ...client, fetch: (async () => new Response("<html>")) as typeof fetch }, "42133-1"), /^Error: set 42133-1: Rebrickable's answer is not valid JSON$/);
  assert.deepEqual(slept, []);
});

test("an unknown set, a refused key and a next page off the API fail without the key in the message", async () => {
  const { client } = fakeClient();
  await assert.rejects(fetchSet(client, "1-1"), (e: Error) => /not found on Rebrickable/.test(e.message) && !e.message.includes(KEY));
  const refused: Client = { ...client, fetch: (async () => new Response("{}", { status: 401 })) as typeof fetch };
  await assert.rejects(fetchSet(refused, "42133-1"), (e: Error) => /refused the key/.test(e.message) && !e.message.includes(KEY));
  const page = { ...(fixture("parts-42133-1-page1.json") as object), next: "https://evil.example/steal" };
  const offsite: Client = { ...client, fetch: (async (u: string | URL | Request) => Response.json(String(u) === API ? fixture("set-42133-1.json") : page)) as typeof fetch };
  await assert.rejects(fetchSet(offsite, "42133-1"), /unexpected next page/);
});

test("the proposal multiplies by quantity, merges lots and lists unmapped parts", async () => {
  const { client } = fakeClient();
  const set = await fetchSet(client, "42133-1");
  const p = propose([{ inventory: set, quantity: 2 }]);
  assert.deepEqual(p.sets, [{ set_num: "42133-1", name: "Telehandler", quantity: 2, pieces: 50 }]);
  assert.deepEqual(p.lots.map((l) => [l.part_id, l.color_id, l.qty, l.source]), [["2780", "11", 36, "set"], ["3648", "86", 4, "set"], ["32524", "3", 8, "set"], ["65470", "85", 2, "set"]]);
  assert.deepEqual(p.unmapped, [{ set_num: "42133-1", rebrickable: "65470", name: "Technic Axle and Pin Connector Hub, 2 Axles (Dark Bluish Gray)", missing: ["part"] }]);
  assert.equal(p.stickers, 2);
});

test("a sets.csv that lacks a column is refused by name before anything is merged", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sets-"));
  try {
    const [inventory, sets] = [join(dir, "inventory.csv"), join(dir, "sets.csv")];
    const before = ["part_id,color_id,color,name,qty,source\n2780,11,Black,Technic Pin with Friction Ridges,10,counted\n", "set_num;name;quantity;added\n42133-1;Telehandler;1;2026-11-12\n"];
    writeFileSync(inventory, before[0]);
    writeFileSync(sets, before[1]);
    const merge = () => importSets(["42133"], { client: fakeClient().client, inventoryDir: dir, outDir: join(dir, "out"), merge: true, again: true });
    await assert.rejects(merge(), /^Error: sets\.csv: the first line is "set_num;name;quantity;added" and lacks set_num, name, quantity, added; /);
    assert.deepEqual([readFileSync(inventory, "utf8"), readFileSync(sets, "utf8")], before);
    writeFileSync(sets, "\u{feff}set_num,name,quantity,added\n42133-1,Telehandler,1,2026-11-12\n");
    await merge();
    assert.equal(readFileSync(sets, "utf8"), "set_num,name,quantity,added\n42133-1,Telehandler,2,2026-11-12\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a sets.csv with a quantity that is no count or a value of the family's own is refused before anything is merged", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sets-"));
  try {
    const [inventory, sets] = [join(dir, "inventory.csv"), join(dir, "sets.csv")];
    const before = "part_id,color_id,color,name,qty,source\n2780,11,Black,Technic Pin with Friction Ridges,10,counted\n";
    writeFileSync(inventory, before);
    for (const [text, message] of [
      ["set_num,name,quantity,added\n1-1,Set,2x,2026-01-01\n", /^Error: sets\.csv row 2: quantity "2x" is not a whole number$/],
      ["set_num,name,quantity,added\n1-1,Set,,2026-01-01\n", /^Error: sets\.csv row 2: quantity "" is not a whole number$/],
      ["set_num,name,quantity,added,note\n1-1,Set,2,2026-01-01,in the attic\n", /^Error: sets\.csv: a merge would lose the column "note"; keep it in another file, sets\.csv holds set_num, name, quantity, added$/],
      ["set_num,name,quantity,added\n1-1,Set,2,2026-01-01,in the attic\n", /^Error: sets\.csv row 2: a merge would lose "in the attic", /],
    ] as const) {
      writeFileSync(sets, text);
      for (const merge of [true, false]) await assert.rejects(importSets(["42133"], { client: fakeClient().client, inventoryDir: dir, outDir: join(dir, "out"), merge }), message);
      assert.deepEqual([readFileSync(inventory, "utf8"), readFileSync(sets, "utf8")], [before, text]);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a merge that fails after the parts are written has recorded its sets, and a merge says how many of each were in before", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sets-"));
  try {
    const blocked = join(dir, "inventory-for-claude.md");
    writeFileSync(join(dir, "inventory.csv"), "part_id,color_id,color,name,qty,source\n");
    mkdirSync(blocked);
    const merge = (again?: boolean) => importSets(["42133"], { client: fakeClient().client, inventoryDir: dir, outDir: join(dir, "out"), merge: true, again, now: new Date("2026-11-12T10:20:30Z") });
    await assert.rejects(merge(), /EISDIR/);
    assert.match(readFileSync(join(dir, "inventory.csv"), "utf8"), /^2780,.*,18,set$/m);
    assert.equal(readFileSync(join(dir, "sets.csv"), "utf8"), "set_num,name,quantity,added\n42133-1,Telehandler,1,2026-11-12\n");
    rmSync(blocked, { recursive: true });
    await assert.rejects(merge(), /^Error: nothing was merged: /);
    assert.deepEqual((await merge(true)).sets, [{ set_num: "42133-1", name: "Telehandler", quantity: 1, pieces: 25, before: 1 }]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("import writes the proposal, and only a merge changes the inventory and records the sets", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sets-"));
  try {
    const inventoryDir = join(dir, "inventory");
    const outDir = join(dir, "out");
    mkdirSync(inventoryDir);
    const before = "part_id,color_id,color,name,qty,source\n2780,11,Black,Technic Pin with Friction Ridges,10,counted\n32524,3,Yellow,Technic Liftarm Thick 1 x 7,5,estimate\n";
    writeFileSync(join(inventoryDir, "inventory.csv"), before);
    const now = new Date("2026-11-12T10:20:30Z");
    const dry = await importSets(["42133"], { client: fakeClient().client, inventoryDir, outDir, merge: false, now });
    assert.equal(dry.proposal, join(outDir, "inventory/sets-2026-11-12T10-20-30.csv"));
    assert.equal(readFileSync(dry.proposal, "utf8"), "part_id,color_id,color,name,qty,source\n2780,11,Black,Technic Pin with Friction Ridges Lengthwise and Center Slots,18,set\n3648,86,Light Bluish Gray,Technic Gear 24 Tooth (2nd Version - 1 Axle Hole),2,set\n32524,3,Yellow,Technic Beam 1 x 7 Thick,4,set\n65470,85,Dark Bluish Gray,\"Technic Axle and Pin Connector Hub, 2 Axles\",1,set\n");
    assert.deepEqual([dry.partTypes, dry.pieces, dry.merged], [4, 25, undefined]);
    assert.equal(readFileSync(join(inventoryDir, "inventory.csv"), "utf8"), before);

    const merged = await importSets(["42133"], { client: fakeClient().client, inventoryDir, outDir, merge: true, now });
    assert.deepEqual([dry.sets[0].before, merged.sets[0].before], [0, 0]);
    assert.deepEqual(merged.merged!.rows.map((r) => [r.part_id, r.before, r.after]), [
      ["2780", { qty: 10, source: "counted" }, { qty: 28, source: "counted" }],
      ["3648", null, { qty: 2, source: "set" }],
      ["32524", { qty: 5, source: "estimate" }, { qty: 9, source: "estimate" }],
      ["65470", null, { qty: 1, source: "set" }],
    ]);
    assert.deepEqual(merged.merged!.photos, []);
    await importSets(["42133"], { client: fakeClient().client, inventoryDir, outDir, merge: true, again: true, now: new Date("2026-12-01T00:00:00Z") });
    assert.equal(readFileSync(join(inventoryDir, "sets.csv"), "utf8"), "set_num,name,quantity,added\n42133-1,Telehandler,2,2026-11-12\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a set is merged beside a row ordered elsewhere, which stays as it is", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sets-"));
  try {
    writeFileSync(join(dir, "inventory.csv"), "part_id,color_id,color,name,qty,source\n3648,86,Light Bluish Gray,Technic Gear 24 Tooth,3,ordered\n");
    await importSets(["42133"], { client: fakeClient().client, inventoryDir: dir, outDir: join(dir, "out"), merge: true });
    assert.deepEqual([...readFileSync(join(dir, "inventory.csv"), "utf8").matchAll(/^3648,.*,(\d+,\w+)$/gm)].map(([, row]) => row), ["3,ordered", "2,set"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a merge that names a recorded set changes nothing until another copy is confirmed, and a proposal says how many are recorded", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sets-"));
  try {
    const inventoryDir = join(dir, "inventory");
    mkdirSync(inventoryDir);
    writeFileSync(join(inventoryDir, "inventory.csv"), "part_id,color_id,color,name,qty,source\n");
    const { client } = fakeClient();
    // Answers for the set 1-1 as for 42133-1.
    const both: Client = { ...client, fetch: ((url: string, init?: RequestInit) => client.fetch(url.replace("/1-1/", "/42133-1/"), init)) as typeof fetch };
    const run = (sets: string[], options: { merge: boolean; again?: boolean }) => importSets(sets, { client: both, inventoryDir, outDir: join(dir, "out"), ...options });
    const files = (): string[][] => readdirSync(inventoryDir).sort().map((f) => [f, readFileSync(join(inventoryDir, f), "utf8")]);

    await run(["42133", "42133-1"], { merge: true });
    const before = files();
    assert.match(readFileSync(join(inventoryDir, "sets.csv"), "utf8"), /^42133-1,Telehandler,2,/m);
    assert.ok(before.length > 3, "the derived files are there to compare");
    await assert.rejects(run(["1", "42133"], { merge: true }), /^Error: nothing was merged: sets\.csv holds 42133-1 Telehandler \(2 copies\) already\. If the family owns another copy of it, run this with --again$/);
    assert.deepEqual(files(), before);
    assert.deepEqual((await run(["1", "42133"], { merge: false })).sets.map((s) => [s.set_num, s.before]), [["1-1", 0], ["42133-1", 2]]);
    assert.deepEqual(files(), before);

    await run(["1", "42133"], { merge: true, again: true });
    assert.match(readFileSync(join(inventoryDir, "inventory.csv"), "utf8"), /^2780,.*,72,set$/m);
    await assert.rejects(run(["1", "42133"], { merge: true }), /sets\.csv holds 1-1 Telehandler \(1 copy\), 42133-1 Telehandler \(3 copies\) already\. If the family owns another copy of each, /);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
