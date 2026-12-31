import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { IMAGE_MODEL, IMAGE_SIZE, lackingFamilies, nextNames, notableParts, requestImage, writeConcepts } from "../../engine/src/concept/image.ts";
import { FRAME } from "../looks/picture.ts";
import type { ImageErrorClass } from "../../engine/src/concept/image.ts";
import { parseLots } from "../../engine/src/inventory/rebuild.ts";
import { stockLots } from "../../engine/src/inventory/stock.ts";
import { JPEG } from "../../test/fixtures/pictures.ts";
import "../../test/fixtures/workspace.ts";

const KEY = "sk-test-secret-key";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

interface Call { url: string; init: RequestInit }
function fakeFetch(answer: () => { status: number; body: unknown; headers?: Record<string, string> }, calls: Call[] = []): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const { status, body, headers } = answer();
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
  }) as typeof fetch;
}
const success = () => ({ status: 200, body: { data: [{ b64_json: PNG.toString("base64") }] } });

test("the request posts the model, size, quality and images as data URLs, with the key only in the header", async () => {
  const calls: Call[] = [];
  const source = { data: Buffer.from("source image"), mediaType: "image/png" };
  const result = await requestImage("a bulldozer", [source], KEY, fakeFetch(success, calls));
  assert.ok(result.ok);
  assert.deepEqual(result.data, PNG);
  assert.equal(calls[0].url, "https://api.openai.com/v1/images/edits");
  const body = JSON.parse(String(calls[0].init.body)) as Record<string, unknown>;
  assert.deepEqual(body, {
    model: IMAGE_MODEL, prompt: "a bulldozer", size: IMAGE_SIZE, quality: "high", output_format: "png", n: 1,
    images: [{ image_url: `data:image/png;base64,${source.data.toString("base64")}` }],
  });
  assert.ok(!String(calls[0].init.body).includes(KEY));
  assert.equal((calls[0].init.headers as Record<string, string>).authorization, `Bearer ${KEY}`);
});

test("a prompt alone goes to the generations endpoint without images", async () => {
  const calls: Call[] = [];
  await requestImage("a crane", [], KEY, fakeFetch(success, calls));
  assert.equal(calls[0].url, "https://api.openai.com/v1/images/generations");
  assert.ok(!("images" in (JSON.parse(String(calls[0].init.body)) as object)));
});

const cases: [string, number, unknown, ImageErrorClass][] = [
  ["safety block", 400, { error: { code: "moderation_blocked", message: "no" } }, "safety_block"],
  ["quota", 429, { error: { code: "insufficient_quota", message: "pay" } }, "quota"],
  ["rate limit", 429, { error: { code: "rate_limit_exceeded", message: "slow" } }, "rate_limit"],
  ["refused", 400, { error: { code: "invalid_value", message: "bad size" } }, "refused"],
  ["server error", 500, { error: { message: "down" } }, "transport"],
  ["no JSON object", 502, null, "transport"],
  ["no image", 200, { data: [] }, "empty_result"],
];
for (const [label, status, body, cls] of cases) {
  test(`a ${label} answer is classified as ${cls}`, async () => {
    const result = await requestImage("x", [], KEY, fakeFetch(() => ({ status, body })), async () => {});
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.class, cls);
      assert.ok(!result.message.includes(KEY));
    }
  });
}

test("a page in place of JSON keeps the status of its answer", async () => {
  for (const [status, cls, message] of [[502, "transport", "the image service answered 502: no JSON object"], [413, "refused", "the image service answered 413: no JSON object"], [200, "transport", "the image service answered 200 without a JSON object"]] as const) {
    assert.deepEqual(await requestImage("x", [], KEY, fakeFetch(() => ({ status, body: "<html>Bad gateway</html>" }))), { ok: false, class: cls, message });
  }
});

test("the key is taken out of what the service says", async () => {
  const result = await requestImage("x", [], KEY, fakeFetch(() => ({ status: 401, body: { error: { code: "invalid_api_key", message: `Incorrect API key provided: ${KEY}.` } } })));
  assert.deepEqual(result, { ok: false, class: "refused", message: "the image service answered 401: Incorrect API key provided: …." });
});

test("a picture is asked for again after a 429 alone, and not after one that names a quota or a long wait", async (t) => {
  t.mock.method(console, "error", () => {});
  const LIMITED = { status: 429, body: { error: { code: "rate_limit_exceeded", message: "slow" } } };
  // What comes of the answers in turn, the last one for good: the class or ok, the requests, and the waits in seconds.
  const after = async (...answers: { status: number; body: unknown; headers?: Record<string, string> }[]): Promise<[string, number, number[]]> => {
    const [calls, waits]: [Call[], number[]] = [[], []];
    const result = await requestImage("x", [], KEY, fakeFetch(() => (answers.length > 1 ? answers.shift()! : answers[0]), calls), async (ms) => void waits.push(ms / 1000));
    return [result.ok ? "ok" : result.class, calls.length, waits];
  };
  assert.deepEqual(await after({ ...LIMITED, headers: { "retry-after": "7" } }, LIMITED, success()), ["ok", 3, [7, 2]]);
  assert.deepEqual(await after(LIMITED), ["rate_limit", 3, [1, 2]]);
  assert.deepEqual(await after({ ...LIMITED, headers: { "retry-after": "600" } }), ["rate_limit", 1, []]);
  assert.deepEqual(await after({ status: 429, body: { error: { code: "insufficient_quota", message: "pay" } } }), ["quota", 1, []]);
  assert.deepEqual(await after({ status: 503, body: { error: { message: "down" } } }), ["transport", 1, []]);
  let sent = 0;
  await requestImage("x", [], KEY, (async () => { sent += 1; throw new Error("timed out"); }) as typeof fetch, async () => assert.fail("waited"));
  assert.equal(sent, 1);
});

test("a fetch that throws is transport", async () => {
  const result = await requestImage("x", [], KEY, (async () => { throw new Error("offline"); }) as typeof fetch);
  assert.deepEqual(result, { ok: false, class: "transport", message: "offline" });
});

test("file names continue after the highest existing number", () => {
  assert.deepEqual(nextNames([], 2), ["01.png", "02.png"]);
  assert.deepEqual(nextNames(["01.png", "03.png", "prompts.md", "x.png"], 2), ["04.png", "05.png"]);
});

test("notable parts come from the inventory and include the electrics", () => {
  const notable = notableParts(stockLots());
  assert.ok(notable.includes("2x Power Functions M-Motor"));
  assert.ok(notable.some((p) => p.includes("Turntable")));
  assert.ok(!notable.some((p) => p.includes("Gear 24")));
  assert.ok(FRAME("a crane", notable, [], false).endsWith("The model: a crane"));
});

test("lacking families come from the inventory part names", () => {
  assert.deepEqual(lackingFamilies(stockLots(), false, false), ["curved liftarms", "Technic panels", "pneumatic cylinders and hoses"]);
  const csv = "part_id,color_id,color,name,qty,source\n32009,1,White,Technic Liftarm Bent Thick 1 x 11.5 Double,5,scan\n32190,1,White,Technic Panel Fairing #1,0,estimate\n";
  assert.deepEqual(lackingFamilies(parseLots(csv), false, false), ["curved liftarms", "Technic panels", "pneumatic cylinders and hoses", "linear actuators"]);
  assert.deepEqual(lackingFamilies(parseLots(csv.replace(",0,est", ",2,est")), false, false), ["curved liftarms", "pneumatic cylinders and hoses", "linear actuators"]);
});

test("what a picture may show follows from the library's name of a part, and a prompt names it as the family does", () => {
  const renamed = `${HEADER}32009,1,White,Technic Beam 1 x 11.5 Double Bent Thick,5,set\n32072,11,Black,Technic Knob Wheel,4,set\n64227,86,Light Bluish Gray,"Control Unit, IR",2,set\n`;
  assert.deepEqual(lackingFamilies(parseLots(renamed), false, false), ["curved liftarms", "Technic panels", "pneumatic cylinders and hoses", "linear actuators"]);
  assert.deepEqual(notableParts(parseLots(renamed)), ["2x Control Unit, IR"]);
  const own = renamed.replace("32009", "own-1");
  assert.ok(lackingFamilies(parseLots(own), false, false).includes("bent liftarms"), "a part the library lacks is told by the inventory's name");
});

const HEADER = "part_id,color_id,color,name,qty,source\n";
const sample = `${HEADER}32140,1,White,Technic Liftarm Bent Thick L-Shape 2 x 4,2,estimate\n61927c01,86,Light Bluish Gray,Technic Linear Actuator,2,counted\n`;
const TABLE = "A photograph of a real LEGO Technic model standing on a wooden table at home, soft daylight, the whole model in view.";
const OPAQUE = "No part anywhere is clear or see-through: a window is an open gap, and a lamp, if there is one, is a plain opaque part in the accent colour.";
const lines = (...text: string[]): string => text.join("\n");

test("a model without a body is framed as an open frame of beams, without the part families the stock lacks", () => {
  const curved = `${HEADER}own-1,1,White,Technic Liftarm Curved 1 x 7,5,scan\n`;
  const parts = "It is built only from LEGO Technic beams, liftarms, pins, axles, gears and the notable parts listed below; no stickers, no minifigures, no chrome, no custom or non-LEGO parts, no System bricks with printed details.";
  const open = "A simple model that a parent and a child build together: an open frame of beams with visible Technic holes, pins, axles and gears, little decoration.";
  const moves = "No lights, cab interiors or engine replicas; every movement comes from gears, liftarm linkages or the Power Functions motors, whose grey motors, battery boxes and receiver stay visible.";
  const cases: [csv: string, buy: boolean, lacking: string[], text: string][] = [
    [sample, false, ["curved liftarms", "Technic panels", "pneumatic cylinders and hoses"], lines(
      TABLE, parts, open,
      "None of these are on hand, so none appear: curved liftarms, Technic panels, pneumatic cylinders and hoses.",
      "No beam is curved; a round shape such as a rim or ring is a polygon of straight beams.",
      moves, "Notable parts available: 2x M-Motor; 1x Turntable.", "The model: a crane",
    )],
    [sample, true, [], lines(TABLE, parts, open, moves, "Notable parts available: 2x M-Motor; 1x Turntable.", "The model: a crane")],
    [curved, false, ["bent liftarms", "Technic panels", "pneumatic cylinders and hoses", "linear actuators"], lines(
      TABLE, parts, open,
      "None of these are on hand, so none appear: bent liftarms, Technic panels, pneumatic cylinders and hoses, linear actuators.",
      moves, "Notable parts available: 2x M-Motor; 1x Turntable.", "The model: a crane",
    )],
  ];
  for (const [csv, buy, lacking, text] of cases) {
    assert.deepEqual(lackingFamilies(parseLots(csv), buy, false), lacking);
    assert.equal(FRAME("a crane", ["2x M-Motor", "1x Turntable"], lacking, false), text);
  }
});

test("a model with a body is framed with covers, and with bricks where the stock has no panel", async () => {
  const parts = (covers: string): string => `It is built only from LEGO Technic beams, liftarms, ${covers}, pins, axles, gears and the notable parts listed below; no stickers, no minifigures, no chrome, no custom or non-LEGO parts, no System bricks with printed details.`;
  const finished = "A finished model such as an official LEGO Technic set: smooth covers in one body colour give it a clear shape, the frame is in a second colour, and one accent colour marks what moves or lifts. Pins and Technic holes show where the covers are fastened.";
  const built = (shape: string): string => `A finished model with a closed body: its walls and decks are built of ordinary studded LEGO bricks and plates in one body colour, with the seams between them and rows of round studs on top in plain view, and shaped by ${shape}. The frame is in a second colour, and one accent colour marks what moves or lifts. Pins and Technic holes show where the body is fastened to the frame.`;
  const covered = (details: string, inside = "covers"): string => `Motors, battery boxes and gears sit inside or behind the ${inside}, the receiver looks out, and each mechanism shows where it works. The details that tell the machine are there, such as ${details}.`;
  const text = (lacking: string[]): string => FRAME("a crane", ["2x M-Motor"], lacking, true);
  assert.equal(text([]), lines(TABLE, parts("panels"), finished, covered("a cab, a grille or lamps"), "Notable parts available: 2x M-Motor.", "The model: a crane"));
  const list = "None of these are on hand, so none appear: curved liftarms, Technic panels, tiles, slopes, transparent parts.";
  const bricks = text(["curved liftarms", "Technic panels", "tiles", "slopes", "transparent parts"]);
  assert.equal(bricks, lines(
    TABLE, parts("bricks and plates"), built("steps, without a slanted or curved face"), list,
    "No beam is curved; a round shape such as a rim or ring is a polygon of straight beams.", OPAQUE,
    covered("a cab", "walls"), "Notable parts available: 2x M-Motor.", "The model: a crane",
  ));
  assert.ok(!/smooth|panel/i.test(bricks.replace(list, "")));
  const sloped = text(["Technic panels"]);
  assert.ok(sloped.includes(parts("bricks and plates, tiles, slopes")) && sloped.includes(built("steps and slopes")));
  assert.ok(text(["Technic panels", "tiles"]).includes(parts("bricks and plates, slopes")));
  for (const lacking of [[], ["Technic panels"]]) {
    for (const phrase of ["an open frame of beams", "No lights, cab interiors or engine replicas", "stay visible", "beams, liftarms, pins, axles, gears"]) assert.ok(!text(lacking).includes(phrase), phrase);
  }
  const dir = mkdtempSync(join(tmpdir(), "concept-"));
  try {
    const calls: Call[] = [];
    await writeConcepts({ dir, idea: "a crane", notable: ["2x M-Motor"], lacking: ["tiles"], body: true, count: 1, apiKey: KEY, fetch: fakeFetch(success, calls) });
    assert.equal((JSON.parse(String(calls[0].init.body)) as { prompt: string }).prompt, text(["tiles"]));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the picture of a body promises no tile, slope or lamp the stock lacks", () => {
  const TILE = "3069b,11,Black,Tile 1 x 2 with Groove,4,set\n";
  const LAMP = "4073,12,Trans-Clear,Plate Round 1 x 1,2,set\n";
  const frame = (csv: string, buy = false): string => FRAME("a truck", [], lackingFamilies(parseLots(csv), buy, true), true);
  const lacked = ["curved liftarms", "Technic panels", "pneumatic cylinders and hoses", "tiles", "slopes", "transparent parts"];
  assert.deepEqual(lackingFamilies(parseLots(sample), false, true), lacked);
  assert.ok(frame(sample).includes(`None of these are on hand, so none appear: ${lacked.join(", ")}.`));
  for (const csv of [sample, sample + TILE, sample + LAMP]) assert.ok(!/grille|lamps/.test(frame(csv)));
  assert.ok(frame(sample).includes(OPAQUE) && !frame(sample + LAMP).includes(OPAQUE));
  assert.ok(frame(sample + TILE + LAMP).includes("such as a cab, a grille or lamps."));
  for (const slope of ["Slope 45 2 x 2", "Slope Inverted 45 2 x 1", "Brick Sloped 45° 2 x 4", "Technic Slope Long 1 x 6 with 3 Pin Holes"]) {
    assert.ok(!lackingFamilies(parseLots(`${sample}3037,5,Red,${slope},6,set\n`), false, true).includes("slopes"), slope);
  }
  assert.deepEqual(lackingFamilies(parseLots(sample), true, true), []);
  assert.ok(!frame(sample, true).includes("on hand"));
});

test("a lot whose name holds a comma is read with its count", () => {
  const csv = `${HEADER}56145,85,Dark Bluish Gray,"Wheel 30.4mm D. x 20mm, Reinforced Rim",4,set\n11946,5,Red,"Technic Panel Fairing #21 5L Small Smooth, Side B",2,set\n`;
  assert.deepEqual(notableParts(parseLots(csv)), ["4x Wheel 30.4mm D. x 20mm, Reinforced Rim"]);
  assert.ok(!lackingFamilies(parseLots(csv), false, false).includes("Technic panels"));
});

test("concepts are numbered, logged in prompts.md and keep the key out of every output", async () => {
  const dir = mkdtempSync(join(tmpdir(), "concept-"));
  try {
    writeFileSync(join(dir, "01.png"), Buffer.concat([JPEG.subarray(0, 2), Buffer.from([0xff, 0xfe, 0, 8]), Buffer.from("secret"), JPEG.subarray(2)]));
    const from = join(dir, "01.png");
    const calls: Call[] = [];
    let n = 0;
    const result = await writeConcepts({
      dir, idea: "bigger blade", notable: ["1x L-Motor"], lacking: [], body: false, from, count: 2, apiKey: KEY,
      fetch: fakeFetch(() => (++n === 2 ? { status: 400, body: { error: { code: "moderation_blocked", message: "no" } } } : success()), calls),
    });
    assert.deepEqual((JSON.parse(String(calls[0].init.body)) as { images: unknown }).images, [{ image_url: `data:image/jpeg;base64,${JPEG.toString("base64")}` }], "the picture goes without its notes");
    assert.deepEqual(result.paths, [join(dir, "02.png")]);
    assert.deepEqual(result.errors, ["safety_block: the image was blocked: no"]);
    assert.deepEqual(readdirSync(dir).sort(), ["01.png", "02.png", "prompts.md"]);
    const log = readFileSync(join(dir, "prompts.md"), "utf8");
    const lines = log.trim().split("\n").filter((l) => l.startsWith("- "));
    assert.equal(lines.length, 1);
    assert.ok(lines[0].startsWith(`- \`02.png\` from \`${from}\`: `));
    assert.ok(lines[0].endsWith("The model: bigger blade"));
    assert.ok(!log.includes(KEY) && !JSON.stringify(result).includes(KEY));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("each picture is on disk as soon as its own request answers, under a number nobody took meanwhile", async () => {
  const dir = join(mkdtempSync(join(tmpdir(), "concept-")), "concept");
  try {
    const answers: (() => void)[] = [];
    const held = (async () => {
      assert.ok(existsSync(dir), "the folder is made before a picture is asked for");
      await new Promise<void>((done) => answers.push(done));
      return fakeFetch(success)("");
    }) as typeof fetch;
    const running = writeConcepts({ dir, idea: "a crane", notable: [], lacking: [], body: false, count: 2, apiKey: KEY, fetch: held });
    const logged = (): string[] => [...readFileSync(join(dir, "prompts.md"), "utf8").matchAll(/^- `(.+?)`/gm)].map((m) => m[1]);
    writeFileSync(join(dir, "01.png"), "another command's");
    answers[1]();
    for (let i = 0; i < 200 && !existsSync(join(dir, "prompts.md")); i += 1) await new Promise((done) => setTimeout(done, 5));
    assert.deepEqual([readdirSync(dir).sort(), logged()], [["01.png", "02.png", "prompts.md"], ["02.png"]]);
    answers[0]();
    assert.deepEqual(await running, { paths: [join(dir, "02.png"), join(dir, "03.png")], errors: [] });
    assert.deepEqual(logged(), ["02.png", "03.png"]);
    assert.equal(readFileSync(join(dir, "01.png"), "utf8"), "another command's");
  } finally {
    rmSync(join(dir, ".."), { recursive: true, force: true });
  }
});

test("no picture is asked for when its folder cannot be made", async () => {
  const dir = mkdtempSync(join(tmpdir(), "concept-"));
  try {
    writeFileSync(join(dir, "file"), "");
    const calls: Call[] = [];
    await assert.rejects(writeConcepts({ dir: join(dir, "file/concept"), idea: "x", notable: [], lacking: [], body: false, count: 2, apiKey: KEY, fetch: fakeFetch(success, calls) }), /ENOTDIR/);
    assert.equal(calls.length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("count is limited to 1 to 2", async () => {
  for (const count of [0, 1.5, 3]) await assert.rejects(writeConcepts({ dir: tmpdir(), idea: "x", notable: [], lacking: [], body: false, count, apiKey: KEY, fetch: fakeFetch(success) }), /--count must be 1 to 2/);
});
