import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TYPE_MAP, bricknetAxis, compareWithBricknet, fetchBricknet, parseBricknet } from "../../engine/src/catalog/bricknet.ts";
import type { Connector } from "../../engine/src/catalog/connectors.ts";
import { ownFolder } from "../../test/fixtures/ldraw.ts";

const near = (a: number[], b: number[]): boolean => a.every((v, i) => Math.abs(v - b[i]) < 1e-9);

const hole = (z: number): Connector => ({
  type: "pin-hole", base: [0, -10, z], mid: [0, 0, z], axis: [0, 1, 0], ref: [-1, 0, 0], length: 20, gender: "F", through: true, secs: "R 8 2 R 6 16 R 8 2", group: null, source: "beamhole.dat",
});
const stud = (x: number): Connector => ({
  type: "stud", base: [x, 0, 0], mid: [x, -2, 0], axis: [0, -1, 0], ref: [1, 0, 0], length: 4, gender: "M", through: false, secs: "R 6 4", group: null, source: "stud.dat",
});

// A 1 x 3 beam in BrickNet's form: pin holes at the centre, anti-studs at both mouths, plus an ignored post.
const beam = {
  parts: {
    "32523": {
      connectors: {
        pin_hole: [[0, 0, -20, 180, 0, 10], [0, 0, 0, -180, 0, 10], [0, 0, 20, 180, 0, 9]],
        antistud: [[0, -10, -20, 180, 0], [0, 10, -20, 0, 0], [0, -10, 0, 180, 0], [0, 10, 0, 0, 0], [0, -10, 20, 180, 0], [0, 10, 20, 0, 0]],
        post: [[0, 8, 0, 0, 0]],
      },
    },
    "3023": { connectors: [{ type: "stud", pos: [-10, 0, 0], axis: [0, -1, 0], side: [1, 0, 0], length: 0 }, { type: "stud", pos: [10, 0, 0], axis: [0, -1, 0], side: [1, 0, 0], length: 0 }] },
  },
};
const data = parseBricknet(JSON.stringify(beam));

test("the type mapping covers the Technic, stud and ball joint types and leaves out tube and post", () => {
  assert.equal(TYPE_MAP.pin_hole, "pin-hole");
  assert.equal(TYPE_MAP.axle_hole, "axle-hole");
  assert.equal(TYPE_MAP.antistud, "anti-stud");
  assert.equal(TYPE_MAP.open_stud, "stud");
  assert.equal(TYPE_MAP.clip, "bar-hole");
  assert.equal(TYPE_MAP.towball_socket, "towball-socket");
  for (const t of ["pin", "axle", "stud", "bar", "towball"]) assert.equal(TYPE_MAP[t], t);
  for (const t of ["tube", "post", "axle_bore", "hinge_26_in"]) assert.equal(TYPE_MAP[t], undefined);
});

test("the mating axis is the frame's -Y after pitch about X and roll about Z", () => {
  assert.ok(near(bricknetAxis(0, 0), [0, -1, 0]));
  assert.ok(near(bricknetAxis(180, 0), [0, 1, 0]));
  assert.ok(near(bricknetAxis(-90, 0), [0, 0, 1]));
  assert.ok(near(bricknetAxis(0, 90), [1, 0, 0]));
});

test("a matching part agrees, with hole mouths and ignored types not counted", () => {
  const r = compareWithBricknet(data, ["32523"], [hole(-20), hole(0), hole(20)]);
  assert.deepEqual(r, { result: "agree", discrepancies: [] });
  assert.equal(compareWithBricknet(data, ["3023"], [stud(-10), stud(10)]).result, "agree");
});

test("one moved connector is a discrepancy on both sides, and its old mouths lose their hole", () => {
  const r = compareWithBricknet(data, ["32523"], [hole(-20), hole(0), hole(40)]);
  assert.equal(r.result, "disagree");
  assert.equal(r.discrepancies.length, 4);
  assert.match(r.discrepancies[0], /^pin-hole pin-hole at 0 0 40 .* has no BrickNet match$/);
  assert.match(r.discrepancies[1], /^BrickNet pin_hole at 0 0 20 .* has no catalog match$/);
  assert.match(r.discrepancies[2], /^BrickNet antistud at 0 -10 20 .* has no catalog match$/);
});

test("a stud turned upside down disagrees on its axis", () => {
  const flipped: Connector = { ...stud(10), axis: [0, 1, 0] };
  assert.equal(compareWithBricknet(data, ["3023"], [stud(-10), flipped]).result, "disagree");
});

test("a ball joint is compared by its place, its axis and which half it is", () => {
  const net = parseBricknet(JSON.stringify({ parts: { ball: { connectors: { towball: [[0, 0, 10, 0, 0]] } }, bare: { connectors: { post: [[0, 0, 0, 0, 0]] } } } }));
  const ball = (type: "towball" | "towball-socket", z: number): Connector => ({ type, base: [0, 0, z], mid: [0, 0, z], axis: [0, -1, 0], ref: [1, 0, 0], length: 0, gender: type === "towball" ? "M" : "F", through: true, secs: "", group: null, source: "ball.dat" });
  assert.deepEqual(compareWithBricknet(net, ["ball"], [ball("towball", 10)]), { result: "agree", discrepancies: [] });
  for (const other of [[ball("towball", 12)], [ball("towball-socket", 10)]]) assert.equal(compareWithBricknet(net, ["ball"], other).discrepancies.length, 2);
  assert.deepEqual(compareWithBricknet(net, ["ball"], []).result, "disagree", "one the catalog lacks");
  assert.deepEqual(compareWithBricknet(net, ["bare"], [ball("towball", 10)]).result, "disagree", "one BrickNet lacks");
});

test("a part of which neither side has a connector of a compared type gives no evidence", () => {
  const net = parseBricknet(JSON.stringify({ parts: { bare: { connectors: { post: [[0, 0, 0, 0, 0]] } } } }));
  assert.deepEqual(compareWithBricknet(net, ["bare"], [{ ...stud(0), type: "generic" }]), { result: "absent", discrepancies: [] });
});

test("a part absent from BrickNet gives no evidence", () => {
  assert.deepEqual(compareWithBricknet(data, ["99999"], [stud(0)]), { result: "absent", discrepancies: [] });
  assert.equal(compareWithBricknet(data, ["32523", "99999"], [hole(0)]).result, "absent");
});

test("malformed BrickNet data is rejected", () => {
  assert.throws(() => parseBricknet("[]"), /no parts object/);
  assert.throws(() => parseBricknet(JSON.stringify({ parts: { a: { connectors: { stud: [[0, 0]] } } } })), /malformed rows/);
  assert.throws(() => parseBricknet(JSON.stringify({ parts: { a: { connectors: { stud: [[0, 0, "x"]] } } } })), /malformed rows/);
  assert.throws(() => parseBricknet(JSON.stringify({ parts: { a: { connectors: [{ type: "stud", pos: [0, 0] }] } } })), /malformed connector/);
});

test("the download validates before it writes and keeps an existing file", async () => {
  const dir = ownFolder(mkdtempSync(join(tmpdir(), "bricknet-")));
  try {
    const file = join(dir, "sub", "bricknet.json");
    const bad = (async () => new Response("{}")) as unknown as typeof fetch;
    await assert.rejects(fetchBricknet(file, bad), /no parts object/);
    assert.equal(existsSync(file), false);
    const good = (async () => new Response(JSON.stringify(beam))) as unknown as typeof fetch;
    await fetchBricknet(file, good);
    assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), beam);
    const never = (async () => assert.fail("fetched again")) as unknown as typeof fetch;
    await fetchBricknet(file, never);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a download that fails for the moment is tried again, a refusal ends it, and nothing is written until it came", async () => {
  const dir = ownFolder(mkdtempSync(join(tmpdir(), "bricknet-")));
  try {
    const file = join(dir, "bricknet.json");
    const waits: number[] = [];
    // Answers in turn, null for a lost connection.
    const download = (...answers: (Response | null)[]): Promise<void> => fetchBricknet(file, (async () => {
      const answer = answers.shift();
      if (answer === null) throw new TypeError("fetch failed");
      return answer ?? assert.fail("asked once more");
    }) as unknown as typeof fetch, async (ms) => void waits.push(ms / 1000));
    await assert.rejects(download(new Response("", { status: 404 })), /^Error: BrickNet download failed: HTTP 404 for https:/);
    assert.deepEqual(waits, []);
    await assert.rejects(download(null, null, null), /^TypeError: fetch failed$/);
    assert.deepEqual(waits.splice(0), [1, 2]);
    assert.equal(existsSync(file), false);
    await download(new Response("", { status: 503 }), Response.json(beam));
    assert.deepEqual([waits, JSON.parse(readFileSync(file, "utf8"))], [[1], beam]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
