// A finished check that is stored: used again while everything it was made from is the same, by content, and made anew after any change to it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { currentCheck, checkModel } from "../engine/src/checks/run.ts";
import { inputFiles } from "../engine/src/checks/stored.ts";
import type { Found } from "../engine/src/checks/stored.ts";
import { storeOf, GEOMETRY_ROOT } from "../engine/src/catalog/geometry-file.ts";
import { prepareShare } from "../engine/src/community/share.ts";
import { APP, SOLIDS, WORKSPACE_ENV, workspacePaths } from "../engine/src/paths.ts";
import type { WorkspacePaths } from "../engine/src/paths.ts";
import { playCopy } from "../engine/src/play/play.ts";
import { writeOrders } from "../engine/src/order/orders.ts";
import { record } from "./fixtures/shop.ts";
import { copyWorkspace, NO_GEOMETRY } from "./fixtures/workspace.ts";

const SKIP = { skip: NO_GEOMETRY };

// A workspace of its own with the fixture's catalog and inventory, linked to an app and made active for the test, with the files of one model, "small".
async function withSmall(files: Record<string, string>, does: (at: { ws: WorkspacePaths; dir: string }) => Promise<void> | void, app = APP): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "brickineer-stored-"));
  const [ws, before] = [workspacePaths(root), process.env[WORKSPACE_ENV]];
  const dir = join(ws.modelsDir, "small");
  try {
    copyWorkspace(root);
    mkdirSync(join(root, "node_modules"));
    symlinkSync(app, join(root, "node_modules/brickineer"));
    writeFileSync(join(root, "tsconfig.json"), JSON.stringify({ extends: join(APP, "tsconfig.json"), include: ["models"], exclude: [] }));
    mkdirSync(dir, { recursive: true });
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    process.env[WORKSPACE_ENV] = root;
    await does({ ws, dir });
  } finally {
    process.env[WORKSPACE_ENV] = before;
    rmSync(root, { recursive: true, force: true });
  }
}

const MODEL = `import { Sketch } from "brickineer/sketch/sketch.ts";
import { AT } from "./at.ts";
const make = (up: number) => () => {
  const s = new Sketch("small");
  s.brick("3001", [0, 0], 0);
  s.brick("3001", [0, AT], up);
  s.step("Two bricks");
  return s.build();
};
export const title = "Small";
export default make(3);
export const poses = { again: make(3) };
`;
const SMALL = { "model.ts": MODEL, "at.ts": "export const AT: number = 0;\n" };

const USED = /^nothing small was checked with has changed since its last full check, whose result is used$/;
const CHECKED = ["checking small, build 1 of 2", "checking small-again, build 2 of 2"];

// What asking for the check says, with what it finds.
async function ask(): Promise<{ said: string[]; found: Found }> {
  const said: string[] = [];
  const found = await currentCheck("small", (line) => said.push(line));
  return { said, found };
}
const usesStored = async (why: string): Promise<void> => {
  const { said } = await ask();
  assert.ok(said.length === 1 && USED.test(said[0]), `${why}: ${said.join("; ")}`);
};

test("a full check is stored, and used again when nothing has changed", SKIP, () => withSmall(SMALL, async ({ ws, dir }) => {
  const said: string[] = [];
  const { reports, short, file } = await checkModel("small", { say: (line) => said.push(line) });
  assert.deepEqual(said, CHECKED, "one line for each build");
  assert.ok(reports.every((r) => r.ok), short);
  const written = readFileSync(file, "utf8");
  rmSync(file);
  writeFileSync(join(dir, "model.ts"), MODEL); // another date, the same content
  const again = await ask();
  assert.ok(again.said.length === 1 && USED.test(again.said[0]), again.said.join("; "));
  assert.deepEqual([again.found.reports, again.found.short], [JSON.parse(written), short]);
  assert.equal(readFileSync(file, "utf8"), written, "report.json holds the reports that are used");
  said.length = 0;
  await checkModel("small", { say: (line) => said.push(line) });
  assert.deepEqual(said, CHECKED, "check itself always checks");
  assert.ok(existsSync(join(ws.outDir, "small/stored.json")));
}));

test("a change to anything a check reads has the model checked anew, and taking it back does not", { ...SKIP, timeout: 120000 }, () => withSmall(SMALL, async ({ ws, dir }) => {
  await ask();
  const extra = join(storeOf(1, GEOMETRY_ROOT).extra, "p/of-the-test.dat");
  const changes: [string, string, (text: string) => string][] = [
    ["the model's source", join(dir, "model.ts"), (t) => `${t}// a comment\n`],
    ["a file it imports", join(dir, "at.ts"), (t) => t.replace("= 0", "= 1")],
    ["the .mpd beside it", join(dir, "small.mpd"), () => "0 FILE small.ldr\n"],
    ["the catalog", ws.catalogJson, (t) => `${t}\n`],
    ["the inventory", ws.inventoryLotsCsv, (t) => t.replace(/,(\d+),scan/, ",0,scan")],
    ["the family's language", ws.settingsJson, () => '{"language": "en"}'],
    ["a type the source uses", join(dir, "at.ts"), (t) => t.replace("number", "string")],
    ["an LDraw file fetched singly", extra, () => "0 A file\n"],
  ];
  for (const [what, path, change] of changes) {
    const before = existsSync(path) ? readFileSync(path, "utf8") : null;
    const after = change(before ?? "");
    assert.notEqual(after, before, what);
    mkdirSync(join(path, ".."), { recursive: true });
    try {
      writeFileSync(path, after);
      assert.match((await ask()).said[0], /^checking small, build 1 of 2$/, what);
    } finally {
      if (before === null) rmSync(path);
      else writeFileSync(path, before);
    }
    // This process holds the model and the catalog as it first read them, so nothing it checked since was stored.
    await usesStored(`${what}, taken back`);
  }
  writeFileSync(join(ws.dir, "tsconfig.json"), "{");
  assert.deepEqual((await ask()).said, CHECKED, "the types are found anew");
}));

test("an order that is paid has every model checked anew, and one that is open only its own", { ...SKIP, timeout: 120000 }, () => withSmall(SMALL, async () => {
  await ask();
  writeOrders([record(1)]);
  await usesStored("another model's open order");
  writeOrders([record(1, { state: "closed" })]);
  await usesStored("another model's closed order");
  writeOrders([record(1, { state: "paid" })]);
  assert.equal((await ask()).said[0], CHECKED[0], "another model's paid order");
  writeOrders([record(1, { models: ["small"], lines: [] })]);
  assert.equal((await ask()).said[0], CHECKED[0], "its own open order");
}));

test("a partial check is never used as a full one, and leaves the stored one", SKIP, () => withSmall(SMALL, async ({ ws }) => {
  const stored = join(ws.outDir, "small/stored.json");
  for (const options of [{ only: "structure" }, { pose: "again" }, { bare: true }] as const) {
    await checkModel("small", options);
    assert.ok(!existsSync(stored) && !existsSync(join(ws.outDir, "small-bare/stored.json")), JSON.stringify(options));
  }
  await ask();
  await checkModel("small", { only: "structure" });
  const lists = ["small", "small-again"].map((build) => join(ws.outDir, build, "wanted.xml"));
  for (const list of lists) writeFileSync(list, "of another stock"); // as a check of the inventory alone leaves it
  await usesStored("after a partial check");
  assert.deepEqual(lists.filter((list) => existsSync(list)), [], "each build has the list of its stored report");
  assert.equal((JSON.parse(readFileSync(join(ws.outDir, "small/report.json"), "utf8")) as unknown[]).length, 2, "report.json is the full one again");
  writeFileSync(stored, readFileSync(stored, "utf8").slice(0, -40));
  assert.deepEqual((await ask()).said, CHECKED, "a damaged file is none");
}));

test("a check that left poses out is not stored", SKIP, () => withSmall({ ...SMALL, "model.ts": MODEL.replace("default make(3)", "default make(1)") }, async ({ ws }) => {
  const { left } = await checkModel("small");
  assert.deepEqual(left, ["again"]);
  assert.ok(!existsSync(join(ws.outDir, "small/stored.json")));
}));

test("a model whose code may read what no fingerprint holds is always checked, and the check says why", SKIP, async () => {
  for (const [line, why] of [
    ['import { readFileSync } from "node:fs";\nexport const own = readFileSync(import.meta.filename, "utf8");', /imports node:fs/],
    ["export const day = Date.now();", /at\.ts uses import\(\) or one of /],
    ["export const some = Math.random();", /at\.ts uses /],
    ['export const other = await import("./other.ts");', /at\.ts uses /],
    ["export const lang = process.env.LANG;", /at\.ts uses /],
  ] as const) {
    await withSmall({ ...SMALL, "at.ts": `${line}\nexport const AT: number = 0; // no Date, no process\n`, "other.ts": "export const x = 1;\n" }, async ({ ws }) => {
      const { said } = await ask();
      assert.deepEqual(said.slice(0, 2), CHECKED);
      assert.match(said[2], /^the result of this check is not stored, so the next command that needs it checks again: /);
      assert.match(said[2], why);
      assert.ok(!existsSync(join(ws.outDir, "small/stored.json")));
    });
  }
  await withSmall({ ...SMALL, "at.ts": 'export const AT: number = 0; // the Date, the process and import() in a comment\nexport const words = "a process of the Date";\n' }, async () => {
    await ask();
    await usesStored("words are no code");
  });
});

// Runs a function of the app in `app` in a process of its own and gives what it prints.
const inApp = (app: string, code: string, env: Record<string, string> = {}, first: string[] = []): string => {
  const run = spawnSync(process.execPath, [...first, "--input-type=module", "-e", `await import(${JSON.stringify(join(app, "entry/register.ts"))}); const { currentCheck } = await import(${JSON.stringify(join(app, "engine/src/checks/run.ts"))}); ${code}`], { encoding: "utf8", env: { ...process.env, ...env } });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout;
};
const SAYS = 'await currentCheck("small", (line) => console.log(line));';
const says = (app = APP): string[] => inApp(app, SAYS).trim().split("\n");

test("an imported model is checked anew when its LDraw file changes", SKIP, () => withSmall({
  "model.ts": 'import { importModel } from "brickineer/import/import.ts";\nexport default () => importModel(new URL("./source.mpd", import.meta.url), { name: "small" });\n',
  "source.mpd": readFileSync(join(APP, "test/fixtures/import/small.mpd"), "utf8"),
}, ({ dir }) => {
  assert.deepEqual(says(), ["checking small, build 1 of 1"]);
  assert.match(says().join("\n"), USED);
  writeFileSync(join(dir, "source.mpd"), `${readFileSync(join(dir, "source.mpd"), "utf8")}0 // a remark\n`);
  assert.deepEqual(says(), ["checking small, build 1 of 1"]);
}));

test("a change to a file of the app has the model checked anew", { ...SKIP, timeout: 120000 }, async () => {
  const app = mkdtempSync(join(tmpdir(), "brickineer-app-"));
  try {
    for (const name of ["engine", "kit", "entry", "test-kit", "package.json"]) cpSync(join(APP, name), join(app, name), { recursive: true });
    mkdirSync(join(app, "node_modules/@brickineer"), { recursive: true });
    for (const name of readdirSync(join(APP, "node_modules"))) if (name !== "@brickineer") symlinkSync(join(APP, "node_modules", name), join(app, "node_modules", name));
    for (const name of ["engine", "kit", "test-kit"]) symlinkSync(join(app, name), join(app, "node_modules/@brickineer", name));
    await withSmall(SMALL, () => {
      assert.deepEqual(says(app), CHECKED);
      assert.match(says(app).join("\n"), USED);
      for (const name of ["engine/src/checks/structure.ts", "kit/craft/limits.ts"]) {
        writeFileSync(join(app, name), `${readFileSync(join(app, name), "utf8")}// changed\n`);
        assert.deepEqual(says(app), CHECKED, name);
        assert.match(says(app).join("\n"), USED);
      }
    }, app);
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
});

test("the fingerprint covers every file a check reads", SKIP, () => withSmall({ ...SMALL, "small.mpd": "0 FILE small.ldr\n" }, async ({ ws, dir }) => {
  const list = join(ws.dir, "reads.txt");
  const run = (): string[] => {
    inApp(APP, SAYS, { BRICKINEER_TEST_READS: list }, ["--import", join(APP, "test/fixtures/reads.ts")]);
    return readFileSync(list, "utf8").trim().split("\n").map((line) => JSON.parse(line) as string);
  };
  const covered = new Set(inputFiles(join(dir, "model.ts")));
  // What the list leaves out, each with why it changes no finding.
  const others = [
    ws.outDir, // what the check itself writes
    storeOf(1, GEOMETRY_ROOT).extra, // every file in it is covered, so a new one is too
    ws.inventoryLotsCsv, ws.ordersJson, // the stock and whether the model has an order, both of which the fingerprint holds
    SOLIDS, // named by the hash of what they are made from
    join(APP, "node_modules"), // esbuild, which finds the imports
    ws.marker, ws.settingsJson, join(process.env.CLAUDE_PLUGIN_DATA!, "settings.local.json"), // the language, which the fingerprint holds, and where the workspace lies
    join(APP, "test/fixtures"), // this test's own
    join(ws.dir, "tsconfig.json"), join(dir, "tsconfig.json"), join(ws.modelsDir, "tsconfig.json"), // typeFindings, which reads them anew
  ];
  const folders = [...covered].flatMap((path) => path.split(sep).map((_, i, all) => all.slice(0, i + 1).join(sep)));
  const read = run();
  assert.ok(read.includes(ws.catalogJson) && read.includes(join(dir, "at.ts")) && read.includes(join(APP, "engine/src/checks/structure.ts")), "the reads are seen");
  assert.deepEqual(read.filter((path) => !covered.has(path) && !folders.includes(path) && !others.some((o) => path === o || path.startsWith(o + sep))), []);
}));

const SHARING = { site: "http://127.0.0.1:9", author: "The Musters", description: "Two bricks.", appVersion: "0.0.0" };
const PLAYING = { things: [], touch: [], load: null };

test("play after a check does not check again, and says when it reads the movements", SKIP, () => withSmall({ ...SMALL, "model.ts": `${MODEL}export const language = "en";\n` }, async () => {
  await checkModel("small");
  const said: string[] = [];
  await assert.rejects(playCopy("small", PLAYING, { now: new Date(0), say: (line) => said.push(line) }), Error, "no function of it moves");
  assert.ok(said.length === 2 && USED.test(said[0]) && said[1] === "reading how small moves", said.join("; "));
}));

test("play and share refuse a model whose stored check has an error, as they do after a check", SKIP, () => withSmall({ "model.ts": MODEL.replace('import { AT } from "./at.ts";\n', "").replace("AT", "0").replace(/make\(3\)/g, "make(1)").replace(/export const poses.*\n/, "") }, async ({ ws }) => {
  const refusals = async (): Promise<{ said: string[]; play: string; share: string }> => {
    const said: string[] = [];
    const say = (line: string): void => void said.push(line);
    const message = (run: Promise<unknown>): Promise<string> => run.then(() => assert.fail("not refused"), (e: Error) => e.message);
    return { play: await message(playCopy("small", PLAYING, { now: new Date(0), say })), share: await message(prepareShare("small", { ...SHARING, say })), said };
  };
  const first = await refusals();
  assert.match(first.play, /^small: FAILS, [^]*collision 1: /);
  assert.match(first.share, /^small has \d+ check errors?; fix them before sharing:\n {2}(?:connection|collision): /);
  assert.equal(first.said.length, 2);
  assert.ok(first.said[0] === "checking small, build 1 of 1" && USED.test(first.said[1]), "share uses the check that play made");
  const second = await refusals();
  assert.deepEqual([second.play, second.share], [first.play, first.share]);
  assert.ok(second.said.every((line) => USED.test(line)) && second.said.length === 2, second.said.join("; "));
  assert.ok(!existsSync(join(ws.outDir, "small/play")) && !existsSync(join(ws.outDir, "share")));
}));
