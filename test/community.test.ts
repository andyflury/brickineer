import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { dataOf } from "../engine/src/checks/report.ts";
import { buildModel, checkModel, FETCHED_CODE } from "../engine/src/checks/run.ts";
import { conceptFile, conceptImage } from "../engine/src/community/bake.ts";
import { fetchModel } from "../engine/src/community/fetch.ts";
import { screenModel, screenText } from "../engine/src/community/screen.ts";
import { prepareShare, sendShare } from "../engine/src/community/share.ts";
import { writeImport } from "../engine/src/import/import.ts";
import { playCopy } from "../engine/src/play/play.ts";
import { listedModel, writeShortfall } from "../engine/src/shortfall/page.ts";
import { readSource, writeSource } from "../engine/src/source.ts";
import { APP, WORKSPACE_ENV, workspacePaths } from "../engine/src/paths.ts";
import { writeViewer } from "../engine/src/viewer/build.ts";
import { writeLibrary } from "../engine/src/viewer/library.ts";
import { parseMeta } from "../engine/src/library/contract.ts";
import type { LibraryEntry, ModelDetail, SubmissionMeta } from "../engine/src/library/contract.ts";
import { NO_CHROMIUM } from "./fixtures/chromium.ts";
import { png } from "./fixtures/pictures.ts";
import { FIXTURE_WORKSPACE, NO_GEOMETRY } from "./fixtures/workspace.ts";

const SITE = "https://library.test";

const NO_TEXT = { id: "crane", note: "", title: "", description: "", functions: [], stepText: [], source: "", importedSource: "", author: "The Musters" };

test("flags email addresses, phone numbers, street addresses and first names", () => {
  const kinds = (text: string) => screenText("x", text).map((f) => `${f.kind}:${f.text}`);
  assert.deepEqual(kinds("Write to anna.muster@example.ch"), ["email:anna.muster@example.ch"]);
  assert.deepEqual(kinds("Call 079 123 45 67 or +41 79 123 45 67"), ["phone:079 123 45 67", "phone:+41 79 123 45 67"]);
  assert.deepEqual(kinds("We live at Bahnhofstrasse 12 and 221 Baker Street"), ["address:Bahnhofstrasse 12", "address:221 Baker Street"]);
  assert.deepEqual(kinds("Built by Lena for Noah"), ["name:Lena", "name:Noah"]);
  assert.deepEqual(kinds("Put 2 axles 4L through the 8 tooth gear. The Ferris wheel turns at 0 20 40 60 80 100."), []);
  const model = screenModel({ ...NO_TEXT, title: "Crane", description: "A crane.", functions: ["Turns"], stepText: ["Add the beam"], source: "// for Mia\nexport const title = 'Crane';", author: "Emma Muster" });
  assert.deepEqual(model.map((f) => `${f.where} ${f.kind} ${f.text}`), ["model.ts line 1 name Mia", "author name Emma Muster"]);
  assert.deepEqual(screenModel(NO_TEXT), []);
});

test("flags a first name in small and in capital letters, and in the id, the note and the comments of an imported file", () => {
  const names = (text: string) => screenText("x", text).map((f) => f.text);
  assert.deepEqual(names("fuer emma, FUER EMMA, emmaKran, emmas-bagger, NOAH's"), ["emma", "EMMA", "emma", "emmas", "NOAH"]);
  assert.deepEqual(names("links das gehäuse, rechts eines zahnrads. LINKS EINES MOTORS. its wheels, axles, gears"), []);
  const importedSource = [
    "0 FILE kran.ldr", "0 Author: Emma Muster [emma@example.org]", "1 71 40 -8 -40 1 0 0 0 0.0123456789 0 0 0 1 3031.dat",
    "0 !LDCAD PATH_POINT [pos=0.0123456789 0 0]", "0 // tel 079 123 45 67",
  ].join("\r\n");
  const found = screenModel({ ...NO_TEXT, id: "emma-muster-kran", note: "Emma Muster, 079 123 45 67, tested it", stepText: ["FUER EMMA"], importedSource });
  assert.deepEqual(found.map((f) => `${f.where} ${f.kind} ${f.text}`), [
    "id name emma", "note phone 079 123 45 67", "note name Emma", "step 1 name EMMA",
    "source.mpd line 2 email emma@example.org", "source.mpd line 2 name Emma", "source.mpd line 5 phone 079 123 45 67",
  ]);
});

test("flags the possessive of a first name and no ordinary word ending in s", () => {
  const names = (text: string) => screenText("x", text).map((f) => `${f.kind}:${f.text}`);
  assert.deepEqual(names("Emmas Kran und Noahs Roboter"), ["name:Emmas", "name:Noahs"]);
  assert.deepEqual(names("Emma's crane, Jonas' robot, Jonas's car and Noah’s boat"), ["name:Emma", "name:Jonas", "name:Jonas", "name:Noah"]);
  assert.deepEqual(names("Links das Gehäuse des Motors. Rechts eines Zahnrads, Kranarms und Getriebes. Its Wheels, Axles, Pins, Gears, Turns. Dieses Haus, Bus, Gas, Kreis, Fuss."), []);
  const model = screenModel({ ...NO_TEXT, title: "Emmas Kran", author: "Noahs Werkstatt" });
  assert.deepEqual(model.map((f) => `${f.where} ${f.kind} ${f.text}`), ["title name Emmas", "author name Noahs Werkstatt"]);
});

// A published model as the library answers for it.
const detailOf = (m: LibraryEntry, over: Partial<ModelDetail> = {}): ModelDetail => ({
  id: m.id, title: m.title, description: m.description, language: m.language, difficulty: m.difficulty, parts: m.parts, steps: m.steps, functions: m.functions, author: m.author, status: "published", built: m.built,
  appVersion: m.appVersion, licence: m.licence, createdAt: "", updatedAt: "", downloads: 0, picture: `/library/${m.id}/picture.png`, viewer: `/library/${m.id}/viewer.html`, mpd: `/library/${m.id}/${m.id}.mpd`, source: `/library/${m.id}/model.ts`,
  concept: m.concept ? `/library/${m.id}/concept.webp` : null, translations: [], example: false, bom: m.bom, version: 1, versions: [{ version: 1, createdAt: "", note: null, appVersion: m.appVersion }], remixOf: null, remixes: [], ...over,
});

interface Submitted {
  versions: { meta: SubmissionMeta; files: Map<string, File> }[];
  waits: boolean; // for review
}

// A library that answers in the form the contract states: it takes a submission as proposed, a share key's next version once `waits` is false, a name another model has with a number after it, and serves a model that does not wait.
function library(): { models: Map<string, Submitted>; full: (now: boolean) => void; fetch: typeof fetch } {
  const models: Map<string, Submitted> = new Map();
  let full = false;
  const refuse = (status: number, error: string): Response => Response.json({ error }, { status });
  const submit = async (request: Request): Promise<Response> => {
    if (full) return refuse(503, "too many models wait for review");
    const form = await request.formData();
    const meta = parseMeta(String(form.get("metadata")));
    if (typeof meta === "string") return refuse(400, meta);
    const files = new Map([...form].filter((field): field is [string, File] => field[1] instanceof File));
    for (const path of ["viewer.html", "picture.png", `${meta.id}.mpd`, "model.ts"]) if (!files.has(path)) return refuse(400, `${path} is missing`);
    if (meta.concept !== files.has("concept.webp")) return refuse(400, "concept must be true exactly when concept.webp is sent");
    const [own, known] = [...models].find(([, m]) => m.versions[0].meta.shareKey === meta.shareKey) ?? [];
    if (known?.waits) return refuse(409, `the previous version of ${own} awaits review; send the next one after it is decided`);
    let id = own ?? meta.id;
    for (let n = 2; own === undefined && models.has(id); n += 1) id = `${meta.id}-${n}`;
    const versions = [...(known?.versions ?? []), { meta: { ...meta, id }, files }];
    models.set(id, { versions, waits: true });
    return Response.json({ id, status: "proposed", version: versions.length }, { status: 201 });
  };
  const fetcher = (async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    const { pathname } = new URL(request.url);
    if (request.method === "POST" && pathname === "/api/submissions") return submit(request);
    const [, id, path] = /^\/(?:api\/models|library)\/([^/]+)(?:\/(?:download\/)?([^/]+))?$/.exec(pathname) ?? [];
    const model = models.get(id);
    if (model === undefined || model.waits) return refuse(404, "not found");
    const { meta, files } = model.versions.at(-1)!;
    if (path === undefined) return Response.json(detailOf(meta));
    const file = files.get(path);
    return file === undefined ? refuse(404, "not found") : new Response(file);
  }) as typeof fetch;
  return { models, full: (now) => void (full = now), fetch: fetcher };
}

test("share refuses a model without an author or with a name the library cannot take", async () => {
  const options = { site: SITE, appVersion: "0.0.0", say: () => {} };
  await assert.rejects(prepareShare("rolling-chassis", options), /pass --author/);
  const dir = mkdtempSync(join(tmpdir(), "brickineer-share-"));
  try {
    mkdirSync(join(dir, "my_car"));
    writeFileSync(join(dir, "my_car/model.ts"), "export default () => null;\n");
    await assert.rejects(prepareShare(join(dir, "my_car"), { ...options, author: "The Musters" }), /3 to 48 lowercase letters/);
    mkdirSync(join(dir, "split-car"));
    writeFileSync(join(dir, "split-car/model.ts"), `import { frame } from "./frame.ts";\nexport default frame;\n`);
    await assert.rejects(prepareShare(join(dir, "split-car"), { ...options, author: "The Musters" }), /uses other files \(\.\/frame\.ts\)/);
    for (const [line, named] of [['import "./frame.ts";', "./frame.ts"], ['import { frame } from "/home/x/frame.ts";', "/home/x/frame.ts"], ['const frame = await import("file:///home/x/frame.ts");', "file:///home/x/frame.ts"],
      ['readFileSync(join(import.meta.dirname, "data.json"));', "import.meta.dirname"], ["readFileSync(import.meta.filename);", "import.meta.filename"]]) {
      writeFileSync(join(dir, "split-car/model.ts"), `${line}\nexport default () => null;\n`);
      await assert.rejects(prepareShare(join(dir, "split-car"), { ...options, author: "The Musters" }), (e: Error) => e.message.includes(`uses other files (${named});`), line);
    }
    mkdirSync(join(dir, "no-source"));
    writeFileSync(join(dir, "no-source/model.ts"), `export default () => importModel(new URL("./source.mpd", import.meta.url), {});\n`);
    await assert.rejects(prepareShare(join(dir, "no-source"), { ...options, author: "The Musters" }), /uses other files \(\.\/source\.mpd\)/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A gear pinned on a beam, an axle in its hub, built from parts the fixture inventory holds.
const GEAR_BEAM = `import { Sketch } from "brickineer/sketch/sketch.ts";

export const title = "Zahnrad am Balken";
export const language = "de";
export const functions = ["Dreht"];

export default function build() {
  const s = new Sketch("gear-beam");
  s.beam("32524", [0, 0, 3], "-z", { axis: "y", color: 71 });
  for (const z of [1, 0]) s.on("2780", [0, 0.5, z], "y", { color: 0 });
  s.step("Zwei Pins in den Balken stecken");
  s.part("3649", { hole3: [0, 1, 1], hole7: [0, 1, 0] }, { axis: "+y", color: 7 });
  s.step("Zahnrad auf die Pins setzen");
  s.on("4519", [-0.5, 2, 0.5], "y", { color: 0 });
  s.step("Achse in die Mitte des Zahnrads stecken");
  return s.build();
}
`;

// The CONCEPT.md of a model that shows a picture.
const cardOf = (picture: string): string => `# Zahnrad\n\nEin **Zahnrad** auf einem Balken.\n\n![Bild](${picture})\n`;
const drawing = (blue: number): Buffer => png(30, 20, () => [10, 20, blue]);

test("share shows what it would send, and --send sends exactly that until the library has taken it", { skip: NO_GEOMETRY || NO_CHROMIUM, timeout: 180000 }, async () => {
  const { dir, restore } = emptyWorkspace();
  const folder = join(dir, "models/gear-beam");
  mkdirSync(join(folder, "concept"), { recursive: true });
  writeFileSync(join(folder, "model.ts"), GEAR_BEAM);
  writeFileSync(join(folder, "CONCEPT.md"), cardOf("concept/01.png"));
  writeFileSync(join(folder, "concept/01.png"), drawing(200));
  writeFileSync(join(dir, "inventory/inventory.csv"), readFileSync(FIXTURE_WORKSPACE.inventoryLotsCsv));
  const { models, full, fetch } = library();
  const options = { site: SITE, author: "The Musters", contact: "parent@example.com", appVersion: "0.0.0", say: () => {} };
  const send = (over: Partial<Parameters<typeof sendShare>[1]> = {}) => sendShare("gear-beam", { confirmText: false, fetch, say: () => {}, ...over });
  try {
    await assert.rejects(send(), /nothing of gear-beam is prepared to be sent; show it anew with brickineer share gear-beam --author/);
    mkdirSync(join(dir, "wiki/builds"), { recursive: true });
    writeFileSync(join(dir, "wiki/builds/gear-beam-big-2026-12-01.md"), "# Build\n\nBuild: complete\n");
    writeFileSync(join(dir, "wiki/builds/gear-beam-2026-12-01.md"), "# Build\n\nBuild: stopped\n");
    const shown = await prepareShare("gear-beam", options);
    assert.equal(shown.url, `${SITE}/api/submissions`);
    assert.deepEqual(shown.files.map((f) => f.path), ["concept.webp", "gear-beam.mpd", "model.ts", "picture.png", "viewer.html"]);
    assert.equal(shown.payload, join(workspacePaths(dir).outDir, "share/gear-beam"));
    assert.deepEqual(JSON.parse(readFileSync(join(shown.payload, "metadata.json"), "utf8")), shown.metadata);
    const { author, contact, built, language, concept, description } = shown.metadata;
    assert.deepEqual({ author, contact, built, language, concept, description }, { author: "The Musters", contact: "parent@example.com", built: false, language: "de", concept: true, description: "Ein Zahnrad auf einem Balken." });
    assert.equal("status" in shown.metadata, false);
    assert.deepEqual(shown.warnings, []);
    assert.match(shown.screening ?? "", /knows common first names only/);
    assert.equal(existsSync(join(folder, "SOURCE.md")), false);

    // What was shown is not sent once the model, its card, the picture on it or the payload is another.
    for (const [file, text] of [[join(folder, "model.ts"), `${GEAR_BEAM}// other\n`], [join(folder, "CONCEPT.md"), `${cardOf("concept/01.png")}More.\n`], [join(folder, "concept/01.png"), drawing(100)], [join(shown.payload, "metadata.json"), "{}"], [join(shown.payload, "concept.webp"), "other"]] as const) {
      const before = readFileSync(file);
      writeFileSync(file, text);
      await assert.rejects(send(), /has changed since it was shown; show it anew/, file);
      writeFileSync(file, before);
    }
    assert.equal(existsSync(join(folder, "SOURCE.md")), false, "no key is written, so nothing was about to be sent");

    // The library has a model of that name from another family, stores the submission under the next one, and its answer never arrives.
    models.set("gear-beam", { versions: [{ meta: { ...shown.metadata, shareKey: "A".repeat(22) }, files: new Map() }], waits: false });
    const lost = (async (input: string | URL | Request, init?: RequestInit) => {
      assert.ok(String(input).startsWith(`${SITE}/`), "it goes to the site it was shown for");
      await fetch(input, init);
      throw new TypeError("connection lost");
    }) as typeof globalThis.fetch;
    await assert.rejects(send({ fetch: lost }), /connection lost/);
    const key = readSource(folder)?.shareKey;
    assert.match(key ?? "", /^[A-Za-z0-9_-]{22}$/);
    await assert.rejects(send(), /409 the previous version of gear-beam-2 awaits review/);
    assert.equal(readSource(folder)?.shareKey, key);
    assert.deepEqual([[...models.keys()], models.get("gear-beam-2")!.versions.length], [["gear-beam", "gear-beam-2"], 1]);
    models.delete("gear-beam-2");

    assert.deepEqual(await send(), { id: "gear-beam-2", status: "proposed", version: 1 });
    const { meta, files } = models.get("gear-beam-2")!.versions[0];
    assert.deepEqual([meta.author, meta.contact, [...files.keys()], meta.shareKey], ["The Musters", "parent@example.com", shown.files.map((f) => f.path), key]);
    for (const [path, file] of files) assert.ok(Buffer.from(await file.arrayBuffer()).equals(readFileSync(join(shown.payload, path))), path);
    assert.equal(readFileSync(join(shown.payload, "metadata.json"), "utf8").includes(key!), false);
    await assert.rejects(send(), /nothing of gear-beam is prepared to be sent/);
    models.get("gear-beam-2")!.waits = false;

    // With warnings nobody confirmed, the command prints each of them before it refuses, and sends nothing.
    writeFileSync(join(dir, "wiki/builds/gear-beam-2026-12-02.md"), "# Build\n\nBuild: complete\n");
    const said: string[] = [];
    const next = await prepareShare("gear-beam", { ...options, note: "tested by emma and noah", say: (line) => said.push(line) });
    const warned = ['personal data? note: name "emma"', 'personal data? note: name "noah"'];
    assert.deepEqual([said.slice(1), next.screening, next.metadata.built], [warned, null, true]);
    assert.deepEqual(next.warnings, ["emma", "noah"].map((text) => ({ where: "note", kind: "name", text })));
    const cli = (...args: string[]) => spawnSync(process.execPath, [join(APP, "bin/brickineer.ts"), "share", "gear-beam", ...args], { encoding: "utf8" });
    const unconfirmed = cli("--send");
    assert.deepEqual([unconfirmed.status, unconfirmed.stdout, unconfirmed.stderr.trimEnd().split("\n")], [1, "", [
      ...warned, "the model's text may hold personal data (2 warnings, listed above); change it and show it anew with brickineer share gear-beam --author <display name>, or pass --confirm-text once you have checked every one",
    ]]);
    for (const args of [["--send", "--note", "other"], ["--send", "--site", "http://127.0.0.1:9"], ["--author", "The Musters", "--confirm-text"]]) {
      const mixed = cli(...args);
      assert.deepEqual([mixed.status, mixed.stdout], [1, ""], args.join(" "));
      assert.match(mixed.stderr, /brickineer share <model> --send \[--confirm-text\]/);
    }

    // A full library refuses the version; the same command sends it once there is room.
    full(true);
    await assert.rejects(send({ confirmText: true }), { message: "the library takes no models at the moment (503 too many models wait for review). gear-beam stays ready to send: run the same command again later" });
    full(false);
    assert.deepEqual(await send({ confirmText: true }), { id: "gear-beam-2", status: "proposed", version: 2 });
    assert.equal(readSource(folder)?.shareKey, key);
    assert.deepEqual([[...models.keys()], models.get("gear-beam-2")!.versions.map((v) => v.meta.versionNote)], [["gear-beam", "gear-beam-2"], [undefined, "tested by emma and noah"]]);

    // What the library would refuse is refused before, and leaves nothing that could be sent.
    await assert.rejects(prepareShare("gear-beam", { ...options, description: "x".repeat(1001) }), /the library would refuse gear-beam: description must be 1 to 1000 characters/);
    await assert.rejects(send(), /nothing of gear-beam is prepared to be sent/);
  } finally {
    restore();
  }
});

test("only a picture of the concept/ folder goes with a model, its own or that of the model it translates", () => {
  const root = mkdtempSync(join(tmpdir(), "brickineer-card-"));
  try {
    const [crane, english] = [join(root, "crane"), join(root, "crane-en")];
    for (const file of ["crane/concept/01.png", "crane-en/concept/02.png", "crane/photo.png", "family.png", "other/concept/01.png"]) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), drawing(1));
    }
    const shows = (dir: string, picture: string): string | null => {
      writeFileSync(join(dir, "CONCEPT.md"), cardOf(picture));
      return conceptFile(dir);
    };
    assert.equal(conceptFile(crane), null);
    assert.equal(shows(crane, "concept/01.png"), join(crane, "concept/01.png"));
    for (const picture of ["concept/01.png", "../crane/concept/01.png"]) assert.equal(shows(english, picture), join(crane, "concept/01.png"));
    assert.equal(shows(english, "concept/02.png"), join(english, "concept/02.png"));
    for (const picture of ["photo.png", "../family.png", "concept/../photo.png", join(root, "family.png"), "../other/concept/01.png", "https://example.org/x.png"]) assert.throws(() => shows(crane, picture), /outside the model's concept\/ folder/, picture);
    assert.throws(() => shows(crane, "concept/03.png"), /shows concept\/03\.png, which does not exist/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// The same as a model whose parent chose a buy list.
const GEAR_BEAM_BUYING = GEAR_BEAM.replace('new Sketch("gear-beam")', 'new Sketch("gear-beam", { buy: true })');

test("a model with parts to buy can be shared", { skip: NO_GEOMETRY || NO_CHROMIUM, timeout: 120000 }, async () => {
  const { dir, restore } = emptyWorkspace();
  const options = { site: SITE, author: "The Musters", description: "Ein Zahnrad auf einem Balken.", appVersion: "0.0.0", say: () => {} };
  try {
    for (const [name, source] of [["gear-owned", GEAR_BEAM], ["gear-bought", GEAR_BEAM_BUYING]]) {
      mkdirSync(join(dir, "models", name));
      writeFileSync(join(dir, "models", name, "model.ts"), source);
    }
    await assert.rejects(prepareShare("gear-owned", options), /gear-owned has 4 check errors; fix them before sharing:\n {2}inventory: /);
    const shared = await prepareShare("gear-bought", options);
    assert.deepEqual([shared.metadata.concept, shared.files.map((f) => f.path)], [false, ["gear-bought.mpd", "model.ts", "picture.png", "viewer.html"]]);
  } finally {
    restore();
  }
});

// A workspace with an empty inventory and the fixture's catalog, linked to the app, made active for the test.
function emptyWorkspace(): { dir: string; restore: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-fetch-"));
  const ws = workspacePaths(dir);
  mkdirSync(ws.inventoryDir, { recursive: true });
  mkdirSync(ws.modelsDir);
  writeFileSync(ws.marker, '{"workspace": 1}\n');
  writeFileSync(ws.settingsJson, '{"language": "en"}\n');
  writeFileSync(ws.inventoryLotsCsv, "part_id,color_id,color,name,qty,source\n2780,0,Black,Technic Pin,1,scan\n");
  cpSync(FIXTURE_WORKSPACE.catalogJson, ws.catalogJson);
  mkdirSync(join(dir, "node_modules"));
  symlinkSync(APP, join(dir, "node_modules/brickineer"), "dir");
  writeFileSync(join(dir, "package.json"), '{"type": "module", "private": true}\n');
  const before = process.env[WORKSPACE_ENV];
  process.env[WORKSPACE_ENV] = dir;
  return { dir, restore: () => {
    process.env[WORKSPACE_ENV] = before;
    rmSync(dir, { recursive: true, force: true });
  } };
}

// A library serving one published model, whose model.ts is the fixture's rolling chassis by default.
function publishedSite(appVersion: string, source = readFileSync(join(FIXTURE_WORKSPACE.modelsDir, "rolling-chassis/model.ts"), "utf8"), mpd = "0 FILE chassis.mpd\n"): typeof fetch {
  const detail = detailOf({
    id: "chassis", title: "Chassis", description: "A chassis.", language: "en", difficulty: "small", parts: 120, steps: 20, functions: ["Turns"], author: "Brickineer", built: false, appVersion, licence: "CC BY-SA 4.0", concept: true,
    bom: [], catalogSnapshot: 1,
  });
  const files: Record<string, string> = {
    "/api/models/chassis": JSON.stringify(detail), "/api/models/chassis/download/model.ts": source,
    "/library/chassis/chassis.mpd": mpd, "/library/chassis/concept.webp": "RIFF....WEBP",
  };
  return (async (input: string | URL | Request) => {
    const body = files[new URL(String(input)).pathname];
    return body === undefined ? new Response("{}", { status: 404 }) : new Response(body);
  }) as typeof fetch;
}

// What the skill does once the parent has said yes.
const accept = (model: string): void => renameSync(join(model, FETCHED_CODE), join(model, "model.ts"));

test("library fetch puts a model into models/, records its source and runs nothing of it", async () => {
  const { dir, restore } = emptyWorkspace();
  try {
    const ran = join(dir, "ran");
    const source = `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(ran)}, "");\nexport default () => null;\n`;
    const result = await fetchModel("chassis", { site: SITE, appVersion: "0.1.0", fetch: publishedSite("0.0.3", source) });
    assert.equal(existsSync(ran), false, "the fetched model.ts has run");
    assert.equal(result.model, join(dir, "models/chassis"));
    assert.deepEqual(result.files, ["SOURCE.md", "concept.webp", "model.json", "model.ts.fetched"]);
    for (const f of result.files) assert.ok(existsSync(join(result.model, f)), f);
    assert.equal(readFileSync(join(result.model, "model.ts.fetched"), "utf8"), source);
    assert.deepEqual({ ...readSource(result.model) }, { author: "Brickineer", sourceUrl: `${SITE}/en/models/chassis`, licence: "CC BY-SA 4.0", remixOf: "chassis", appVersion: "0.0.3" });
    const record = JSON.parse(readFileSync(join(result.model, "model.json"), "utf8")) as ModelDetail;
    assert.deepEqual([record.id, record.version, "versions" in record], ["chassis", 1, false]);
    assert.match(result.versionNote ?? "", /written for Brickineer 0\.0\.3 and this app is 0\.1\.0/);
    await assert.rejects(fetchModel("chassis", { site: SITE, appVersion: "0.0.0", fetch: publishedSite("0.0.0") }), /exists; pass --as/);
    const again = await fetchModel("chassis", { site: SITE, as: "chassis-2", appVersion: "0.0.9", fetch: publishedSite("0.0.0") });
    assert.equal(again.versionNote, null);
    await assert.rejects(fetchModel("missing", { site: SITE, appVersion: "0.0.0", fetch: publishedSite("0.0.0") }), /has no published model missing/);
  } finally {
    restore();
  }
});

test("no command runs the code of a fetched model before the parent's yes, brickineer library included", async () => {
  const { dir, restore } = emptyWorkspace();
  try {
    const ran = join(dir, "ran");
    const source = `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(ran)}, "");\nexport default () => null;\n`;
    const { model } = await fetchModel("chassis", { site: SITE, appVersion: "0.0.0", fetch: publishedSite("0.0.0", source) });
    const none = (async () => new Response("{}", { status: 404 })) as typeof fetch;
    const { models } = await writeLibrary(join(dir, "out/library"), { client: { site: SITE, fetch: none, sleep: async () => {} }, dir: join(dir, "pictures") });
    assert.deepEqual(models, []);
    const commands = [
      () => checkModel("chassis"), () => buildModel("chassis", [], false), () => writeViewer("chassis", join(dir, "chassis.html")), () => listedModel("chassis"),
      () => writeShortfall(["chassis"], { pictures: { client: { site: SITE, fetch: none, sleep: async () => {} }, dir: join(dir, "pictures") } }),
      () => playCopy("chassis", { things: [], touch: [], load: null }, { now: new Date(0) }), () => prepareShare("chassis", { author: "A", site: SITE, appVersion: "0.0.0", say: () => {} }),
    ];
    for (const run of commands) await assert.rejects(run(), (e: Error) => e.message.includes(`rename ${join(model, "model.ts.fetched")} to model.ts`));
    assert.equal(existsSync(ran), false, "the fetched code has run");
    accept(model);
    await buildModel("chassis", [], false);
    assert.equal(existsSync(ran), true);
    await assert.rejects(checkModel("no-such"), /no model at .*no-such\/model\.ts$/);
  } finally {
    restore();
  }
});

test("a record the library sends broken leaves no folder, and the picture comes from the library alone", async () => {
  const { dir, restore } = emptyWorkspace();
  try {
    const asked: string[] = [];
    const site = publishedSite("0.0.0");
    const answering = (over: object | null): typeof fetch => (async (input: string | URL | Request) => {
      asked.push(String(input));
      if (new URL(String(input)).pathname !== "/api/models/chassis") return site(input);
      return Response.json(over === null ? null : { ...(await (await site(input)).json()) as object, ...over });
    }) as typeof fetch;
    for (const [over, named] of [[{ appVersion: undefined }, "appVersion"], [{ author: 3, licence: "" }, "author, licence"], [{ concept: 1 }, "concept"], [null, "it"]] as const) {
      asked.length = 0;
      await assert.rejects(fetchModel("chassis", { site: SITE, appVersion: "0.0.0", fetch: answering(over) }), { message: `the library's record of chassis cannot be read: ${named}` });
      assert.deepEqual([asked.length, existsSync(join(dir, "models/chassis"))], [1, false]);
    }
    asked.length = 0;
    await fetchModel("chassis", { site: SITE, appVersion: "0.0.0", fetch: answering({ concept: "https://elsewhere.test/x.webp" }) });
    assert.ok(asked.includes(`${SITE}/library/chassis/concept.webp`) && asked.every((url) => url.startsWith(`${SITE}/`)), asked.join());
  } finally {
    restore();
  }
});

test("library fetch brings the source.mpd that a model.ts names in single quotes", async () => {
  const { restore } = emptyWorkspace();
  try {
    const source = `import { importModel } from "brickineer/import/import.ts";\nexport default () => importModel(new URL('./source.mpd', import.meta.url), { name: "small" });\n`;
    const site = publishedSite("0.0.0", source);
    const small = readFileSync(join(APP, "test/fixtures/import/small.mpd"), "utf8");
    const fetch = (async (input: string | URL | Request) => (new URL(String(input)).pathname === "/library/chassis/source.mpd" ? new Response(small) : site(input))) as typeof globalThis.fetch;
    const { model } = await fetchModel("chassis", { site: SITE, as: "small", appVersion: "0.0.0", fetch });
    assert.equal(readFileSync(join(model, "source.mpd"), "utf8"), small);
  } finally {
    restore();
  }
});

test("a field of SOURCE.md reads back as that field and no other, whatever ends a line in it", () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-source-"));
  try {
    for (const end of ["\n", "\r", "\x85", "\u{2028}", "\u{2029}"]) {
      writeSource(dir, { author: `Bob${end}- shareKey: AAAA`, remixOf: "crane" });
      assert.deepEqual({ ...readSource(dir) }, { author: "Bob - shareKey: AAAA", remixOf: "crane" }, JSON.stringify(end));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the check of a fetched model lists what the family lacks, and its model.ts writes the .mpd from the family's stock, not the author's pieces", { timeout: 120000, skip: NO_GEOMETRY }, async () => {
  const { dir, restore } = emptyWorkspace();
  writeFileSync(join(dir, "inventory/inventory.csv"), "part_id,color_id,color,name,qty,source\n3020,0,Black,Plate 2 x 4,2,scan\n");
  const source = `import { rect, saveMpd, Sketch } from "brickineer/sketch/sketch.ts";
export default function make() {
  const s = new Sketch("deck", { buy: true });
  s.layer(rect(0, 0, 4, 4), 0, { kind: "plate" });
  s.step("Deck");
  return s.build();
}
if (import.meta.main) saveMpd(make(), import.meta.url);
`;
  const author = "0 FILE deck.ldr\n1 71 40 -8 -40 1 0 0 0 1 0 0 0 1 3031.dat\n0 STEP\n0 NOFILE\n";
  try {
    const { model, files } = await fetchModel("chassis", { site: SITE, as: "deck", appVersion: "0.0.0", fetch: publishedSite("0.0.0", source, author) });
    assert.ok(!files.includes("deck.mpd"));
    accept(model);
    const lacks = async (name: string): Promise<{ missing: [string, number][]; wantedList: string | null | undefined }> => {
      const { reports } = await checkModel(name, { only: "inventory" });
      const inventory = dataOf(reports[0], "inventory")!;
      return { missing: inventory.bom.filter((l) => l.shortfall > 0).map((l): [string, number] => [l.part, l.shortfall]).sort(), wantedList: inventory.wantedList };
    };
    assert.deepEqual(await lacks("deck"), { missing: [], wantedList: null });
    const run = spawnSync(process.execPath, [join(model, "model.ts")], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(readFileSync(join(model, "deck.mpd"), "utf8").match(/\S+\.dat/g), ["3020.dat", "3020.dat"]);

    accept((await fetchModel("chassis", { site: SITE, as: "gear-bought", appVersion: "0.0.0", fetch: publishedSite("0.0.0", GEAR_BEAM_BUYING) })).model);
    assert.deepEqual(await lacks("gear-bought"), { missing: [["2780", 2], ["32524", 1], ["3649", 1], ["4519", 1]], wantedList: join(dir, "out/gear-bought/wanted.xml") });
  } finally {
    restore();
  }
});

test("an imported model travels with its source.mpd: share sends it, and library fetch writes it back", { skip: NO_GEOMETRY || NO_CHROMIUM, timeout: 180000 }, async () => {
  const { dir, restore } = emptyWorkspace();
  try {
    const small = join(APP, "test/fixtures/import/small.mpd");
    writeImport(small, { name: "small-frame", sourceUrl: "https://example.org/small", licence: "CC BY 4.0" });
    assert.deepEqual({ ...readSource(join(dir, "models/small-frame")) }, { file: "small.mpd", author: "Test Author", sourceUrl: "https://example.org/small", licence: "CC BY 4.0" });
    writeFileSync(join(dir, "inventory/inventory.csv"), readFileSync(FIXTURE_WORKSPACE.inventoryLotsCsv));
    const { models, fetch } = library();
    const shared = await prepareShare("small-frame", { site: SITE, author: "The Musters", description: "A small frame.", appVersion: "0.0.0", say: () => {} });
    assert.ok(shared.files.some((f) => f.path === "source.mpd"));
    assert.equal(shared.metadata.sourceUrl, "https://example.org/small");
    assert.equal((await sendShare("small-frame", { confirmText: true, fetch, say: () => {} })).id, "small-frame");
    const submitted = models.get("small-frame")!;
    assert.equal(await submitted.versions[0].files.get("source.mpd")!.text(), readFileSync(small, "utf8"));
    submitted.waits = false;
    const fetched = await fetchModel("small-frame", { site: SITE, as: "frame-copy", appVersion: "0.0.0", fetch });
    assert.ok(fetched.files.includes("source.mpd"));
    assert.equal(readFileSync(join(fetched.model, "source.mpd"), "utf8"), readFileSync(small, "utf8"));
    assert.equal(readSource(fetched.model)?.remixOf, "small-frame");
  } finally {
    restore();
  }
});

test("the skill asks before a fetched model runs, and checks it only after the yes", () => {
  const skill = readFileSync(join(APP, ".claude/skills/design-model/SKILL.md"), "utf8");
  const section = skill.split(/^(?=## )/m).find((s) => s.startsWith("## A model from the library"))!;
  const [fetched, asked, renamed, checked, written] = ["brickineer library fetch <id>", "ask whether it may run", "rename `<workspace>/models/<id>/model.ts.fetched` to `model.ts`", "brickineer check <id> --only inventory", "node <workspace>/models/<id>/model.ts"].map((words) => section.indexOf(words));
  assert.ok(fetched > 0 && fetched < asked && asked < renamed && renamed < checked && checked < written, String([fetched, asked, renamed, checked, written]));
});

test("the concept picture is the first image of the card", () => {
  assert.equal(conceptImage("# Crane\n\nA crane.\n\n![Seen from the front](concept/02.png)\n\n![Behind](concept/back.png)\n"), "concept/02.png");
  assert.equal(conceptImage("# Crane\n\nSee [the site](https://example.org).\n"), null);
});
