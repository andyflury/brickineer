import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { buildCatalog, inventoryRows } from "../engine/src/catalog/build.ts";
import { geometryPath, packGeometry, storedSources, storeGeometry, storeOf } from "../engine/src/catalog/geometry-file.ts";
import { appData, diagnose, doctor, doctorCommand, familyWarnings, fix, lockedPackages, passes, summary } from "../engine/src/doctor.ts";
import type { FixActions, Probes } from "../engine/src/doctor.ts";
import { APP, APP_LOCAL_SETTINGS, optionHint, WORKSPACE_ENV } from "../engine/src/paths.ts";
import { ownFolder } from "./fixtures/ldraw.ts";
import { recordArrival } from "../engine/src/order/arrival.ts";
import { writeOrders } from "../engine/src/order/orders.ts";
import { record } from "./fixtures/shop.ts";
import { FIXTURE_WORKSPACE, fixtureSnapshot, NO_BRICKNET, NO_GEOMETRY } from "./fixtures/workspace.ts";

const SECRET = "sk-very-secret";

// The geometry file of snapshot 3 with one part, and a catalog built from that snapshot.
const GEOMETRY = packGeometry({ snapshot: 3, ldrawRelease: "2026-10", shadowCommit: "9b1131f", ldraw: { "parts/3647.dat": "0 Technic Gear  8 Tooth\n" }, shadow: {}, keywords: {}, notices: {} });
const catalogOf = (parts: { id: string; source: string; ldraw: string[]; verification: { status: string } }[]): string => JSON.stringify({ snapshot: { version: 3, createdAt: "" }, parts });
const part = (id: string, source: string, status: string, ldraw = ["3647"]) => ({ id, source, ldraw, verification: { status } });

interface Setup {
  app: string;
  local: string;
  ws: string;
  probes: Probes;
}

// An app folder with a lock file and its packages, a local folder with the BrickNet file and a geometry file, and a valid workspace with a fresh catalog.
function withApp(fn: (s: Setup) => Promise<void>): () => Promise<void> {
  return async () => {
    const root = mkdtempSync(join(tmpdir(), "doctor-"));
    try {
      const app = join(root, "app");
      const local = join(root, "local");
      const ws = join(root, "ws");
      const data = appData(local);
      writeFileSync(join(mkdirP(app), "package-lock.json"), JSON.stringify({ packages: { "": {}, "node_modules/three": { version: "0.187.0" }, "node_modules/@types/node": { version: "24.19.2" }, "node_modules/three/node_modules/x": {}, "node_modules/@esbuild/darwin-arm64": { optional: true }, "node_modules/typescript": { dev: true } } }));
      for (const [name, version] of [["three", "0.187.0"], ["@types/node", "24.19.2"]]) installed(app, name, version);
      mkdirP(dirname(ownFolder(data.bricknet)));
      writeFileSync(data.bricknet, "{}");
      storeGeometry(3, GEOMETRY, ownFolder(data.geometry));
      writeFileSync(join(mkdirP(ws), "brickineer.json"), "{}");
      symlinkSync(app, join(mkdirP(join(ws, "node_modules")), "brickineer"), "dir");
      writeFileSync(join(mkdirP(join(ws, "inventory")), "inventory.csv"), "");
      writeFileSync(join(mkdirP(join(ws, "catalog")), "catalog.json"), catalogOf([]));
      utimesSync(join(ws, "inventory/inventory.csv"), new Date(2026, 0, 1), new Date(2026, 0, 1));
      const sources = ["kit/parts/behaviour.ts", "kit/knowledge/facts/", "kit/knowledge/trials.json"].map((name): Probes["sources"][number] => [name, join(app, name)]);
      const probes: Probes = { app, sources, local, node: "v24.12.0", workspace: () => ws, settings: () => ({ language: "en", workspace: ws, openaiApiKey: SECRET }), chromium: async () => null, chromiumFile: () => null };
      await fn({ app, local, ws, probes });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  };
}

function installed(app: string, name: string, version: string): void {
  writeFileSync(join(mkdirP(join(app, "node_modules", name)), "package.json"), JSON.stringify({ version }));
}

function mkdirP(dir: string): string {
  mkdirSync(dir, { recursive: true });
  return dir;
}

const byCheck = (findings: { check: string; status: string }[]): Record<string, string> => Object.fromEntries(findings.map((f) => [f.check, f.status]));

test("lockedPackages reads the top level of package-lock.json, optional packages left out, and development ones too where they are not wanted", withApp(async ({ app }) => {
  const [three, types] = [{ name: "three", version: "0.187.0" }, { name: "@types/node", version: "24.19.2" }];
  assert.deepEqual(lockedPackages(app, false), [three, types]);
  assert.deepEqual(lockedPackages(app, true), [three, types, { name: "typescript", version: undefined }]);
}));

test("a package in another version than the lock's counts as absent, and fix installs the lock's", withApp(async ({ app, probes }) => {
  const modules = async () => (await diagnose(probes)).find((f) => f.check === "node_modules")!;
  installed(app, "three", "0.180.0");
  const { status, detail } = await modules();
  assert.deepEqual([status, detail], ["missing", "1 locked packages absent or in another version: three"]);
  const result = await doctor({ fix: true }, probes, { ...never, run: () => installed(app, "three", "0.187.0") });
  assert.deepEqual([result.fixed, result.ok], [[`installed the npm packages into ${join(app, "node_modules")}`], true]);
  writeFileSync(join(app, "node_modules/three/package.json"), "");
  assert.equal((await modules()).status, "missing", "a file an install that broke off left");
}));

test("one fix after an update that raises playwright-core installs the packages and the Chromium they ask for, and a second finds nothing to do", withApp(async ({ app, probes }) => {
  const asks = (): string => JSON.parse(readFileSync(join(app, "node_modules/three/package.json"), "utf8")).version;
  let [browser, started] = ["0.180.0", 0];
  const own: Probes = { ...probes, chromium: async () => {
    started += 1;
    return asks() === browser ? null : `Executable doesn't exist for ${asks()}`;
  } };
  const actions: FixActions = { ...never, run: (_, args) => {
    if (args[0] !== "ci") browser = asks();
    else installed(app, "three", "0.187.0");
  } };
  installed(app, "three", "0.180.0");
  assert.deepEqual([byCheck(await diagnose(own)).chromium, started], ["missing", 0], "no browser of the old packages starts");
  const first = await doctor({ fix: true }, own, actions);
  assert.deepEqual([first.fixed, first.ok], [[`installed the npm packages into ${join(app, "node_modules")}`, "installed Chromium for playwright-core"], true]);
  const second = await doctor({ fix: true }, own, never);
  assert.deepEqual([second.fixed, second.notes, second.ok], [[], [], true]);
}));

test("a complete setup passes, and missing optional keys do not fail it", withApp(async ({ probes }) => {
  const findings = await diagnose(probes);
  assert.deepEqual(byCheck(findings), {
    node: "ok", node_modules: "ok", chromium: "ok", bricknet: "ok", workspace: "ok", "workspace-link": "ok", catalog: "ok",
    openaiApiKey: "ok", rebrickableApiKey: "missing",
  });
  assert.ok(passes(findings));
  assert.ok(!JSON.stringify(findings).includes(SECRET));
  assert.ok(!summary(findings).includes(SECRET));
  assert.match(summary(findings), /missing rebrickableApiKey +not set in this session: inventory from set numbers .* is off \(optional\)\n +fix: set rebrickableApiKey in \/plugin > brickineer > Configure options, then start a new session; if it was set since this session started, the new session is all it needs$/);
}));

test("a missing key is an option in the plugin, and a line of settings.local.json in a checkout", withApp(async ({ app, probes }) => {
  const missing = async (p: Probes) => (await diagnose(p)).find((f) => f.check === "rebrickableApiKey")!;
  const inPlugin = await missing(probes);
  assert.equal(inPlugin.fix, "set rebrickableApiKey in /plugin > brickineer > Configure options, then start a new session; if it was set since this session started, the new session is all it needs");
  assert.match(inPlugin.detail, /^not set in this session: /, "a session has the options of its start");
  const inCheckout = await missing({ ...probes, local: app });
  assert.equal(inCheckout.fix, `add rebrickableApiKey to ${APP_LOCAL_SETTINGS}`);
  assert.match(inCheckout.detail, /^not set: /);
  assert.equal(optionHint("k"), optionHint("k", true), "a data folder of its own is the plugin's");
}));

test("a key nothing reads any more is named with its file, without its value, and fails nothing", withApp(async ({ local, probes }) => {
  const file = join(local, "settings.local.json");
  writeFileSync(file, JSON.stringify({ brickowlApiKey: SECRET }));
  const findings = await diagnose(probes);
  assert.deepEqual(findings.filter((f) => f.check === "brickowlApiKey"), [{ check: "brickowlApiKey", status: "ok", mandatory: false, detail: `brickowlApiKey is no longer used; you can delete it from ${file}` }]);
  assert.ok(passes(findings));
  assert.ok(!JSON.stringify(findings).includes(SECRET));
}));

test("each missing or wrong part is reported with its fix and fails the setup", withApp(async ({ app, local, ws, probes }) => {
  rmSync(join(app, "node_modules/three"), { recursive: true });
  rmSync(appData(local).bricknet);
  utimesSync(join(ws, "catalog/catalog.json"), new Date(2025, 0, 1), new Date(2025, 0, 1));
  const findings = await diagnose({ ...probes, chromium: async () => "browserType.launch: Executable doesn't exist at /x\nmore" });
  const status = byCheck(findings);
  assert.deepEqual([status.node_modules, status.chromium, status.bricknet, status.catalog], ["missing", "missing", "missing", "wrong"]);
  const fixes = Object.fromEntries(findings.map((f) => [f.check, f.fix]));
  assert.equal(fixes.node_modules, `brickineer doctor --fix runs npm ci --omit=dev --ignore-scripts --no-update-notifier in ${app}`);
  assert.match(fixes.chromium!, /^brickineer doctor --fix installs it; .* install-deps chromium$/);
  assert.equal(fixes.catalog, "brickineer catalog build");
  assert.ok(!passes(findings));
}));

test("the catalog is stale when the kit's behaviour of parts is newer", withApp(async ({ app, probes }) => {
  const path = join(mkdirP(join(app, "kit/parts")), "behaviour.ts");
  writeFileSync(path, "");
  utimesSync(path, new Date(2099, 0, 1), new Date(2099, 0, 1));
  const finding = (await diagnose(probes)).find((f) => f.check === "catalog")!;
  assert.equal(finding.status, "wrong");
  assert.match(finding.detail, /older than .*kit\/parts\/behaviour\.ts/);
  utimesSync(path, new Date(2020, 0, 1), new Date(2020, 0, 1));
  assert.equal(byCheck(await diagnose(probes)).catalog, "ok");
}));

test("a paid order leaves the catalog as it is, and an arrival asks for a new one", withApp(async ({ ws, probes }) => {
  const before = process.env[WORKSPACE_ENV];
  process.env[WORKSPACE_ENV] = ws;
  const catalog = async () => (await diagnose(probes)).find((f) => f.check === "catalog")!;
  try {
    writeFileSync(join(ws, "inventory/inventory.csv"), "part_id,color_id,color,name,qty,source\n");
    utimesSync(join(ws, "inventory/inventory.csv"), new Date(2026, 0, 1), new Date(2026, 0, 1));
    utimesSync(join(ws, "catalog/catalog.json"), new Date(2026, 0, 2), new Date(2026, 0, 2));
    writeOrders([record(1, { state: "paid" })]);
    assert.equal((await catalog()).status, "ok");
    recordArrival(1);
    const { detail, fix } = await catalog();
    assert.deepEqual([detail, fix], ["catalog.json is older than inventory.csv", "brickineer catalog build"]);
  } finally {
    process.env[WORKSPACE_ENV] = before;
  }
}));

test("the catalog is stale when a fact or a trial of the kit is newer", withApp(async ({ app, probes }) => {
  const files = ["kit/knowledge/facts/parts.json", "kit/knowledge/facts/shafts.json", "kit/knowledge/trials.json"].map((name) => join(app, name));
  const at = (file: string, year: number): void => utimesSync(file, new Date(year, 0, 1), new Date(year, 0, 1));
  for (const file of files) {
    writeFileSync(join(mkdirP(dirname(file)), basename(file)), "[]");
    at(file, 2020);
  }
  const catalog = async () => (await diagnose(probes)).find((f) => f.check === "catalog")!;
  assert.equal((await catalog()).status, "ok");
  for (const [file, name] of [[files[1], "kit/knowledge/facts/"], [files[2], "kit/knowledge/trials.json"]]) {
    at(file, 2099);
    const { status, detail, fix } = await catalog();
    assert.deepEqual([status, detail, fix], ["wrong", `catalog.json is older than ${name}`, "brickineer catalog build"]);
    at(file, 2020);
  }
}));

// The files of engine/src/catalog/ that a catalog build runs.
function buildFiles(name = "build.ts", found = new Set<string>()): Set<string> {
  if (found.has(name)) return found;
  found.add(name);
  for (const [, next] of readFileSync(join(APP, "engine/src/catalog", name), "utf8").matchAll(/^import \{[^}]*\} from "\.\/([^"/]+)";$/gm)) buildFiles(next, found);
  return found;
}

test("the installed app's catalog is stale when any file is newer that decides a catalog entry", () => {
  const ws = mkdtempSync(join(tmpdir(), "doctor-sources-"));
  try {
    for (const [file, text] of [["brickineer.json", "{}"], ["inventory/inventory.csv", ""], ["catalog/catalog.json", catalogOf([])]]) writeFileSync(join(mkdirP(dirname(join(ws, file))), basename(file)), text);
    utimesSync(join(ws, "catalog/catalog.json"), new Date(2000, 0, 1), new Date(2000, 0, 1));
    const run = spawnSync(process.execPath, [join(APP, "entry/doctor.ts"), "doctor", "--json"], { encoding: "utf8", env: { ...process.env, [WORKSPACE_ENV]: ws } });
    const { detail } = JSON.parse(run.stdout).findings.find((f: { check: string }) => f.check === "catalog");
    const [first, ...sources] = detail.replace("catalog.json is older than ", "").split(", ");
    assert.equal(first, "inventory.csv");
    assert.deepEqual(sources.filter((name: string) => !existsSync(join(APP, name))), []);

    const kit = readFileSync(join(APP, "kit/index.ts"), "utf8");
    const asked = new Set([...buildFiles()].flatMap((name) => [...readFileSync(join(APP, "engine/src/catalog", name), "utf8").matchAll(/kit\(\)\.parts\.(\w+)/g)].map((m) => m[1])));
    const answers = [...asked].map((field) => {
      const value = new RegExp(`\\b${field}: (\\w+)`).exec(kit)![1];
      return `kit/${new RegExp(`^import \\{[^}]*\\b${value}\\b[^}]*\\} from "\\./([^"]+)";$`, "m").exec(kit)![1]}`;
    });
    assert.ok(answers.includes("kit/parts/friction.ts"), answers.join(", "));
    const decide = ["engine/src/catalog/", "engine/src/dsl/compat.ts", "engine/src/knowledge/load.ts", "kit/joints/table.ts", "kit/knowledge/facts/", "kit/knowledge/sources.json", "kit/knowledge/trials.json", ...answers];
    assert.deepEqual(sources.toSorted(), [...new Set(decide)].sort());
  } finally {
    rmSync(ws, { recursive: true, force: true });
  }
});

test("the catalog finding counts the inventory parts whose status limits design, without failing", withApp(async ({ ws, probes }) => {
  writeFileSync(join(ws, "catalog/catalog.json"), catalogOf([part("a", "inventory", "derived"), part("b", "inventory", "derived"), part("c", "inventory", "unusable", []), part("d", "shared", "failed"), part("e", "inventory", "complete")]));
  const finding = (await diagnose(probes)).find((f) => f.check === "catalog")!;
  assert.equal(finding.status, "ok");
  assert.match(finding.detail, /; inventory parts 2 derived, 1 unusable \(derived, failed, unusable cannot be used in a design\)$/);
}));

test("the catalog is wrong when the workspace pins another catalog snapshot than the one it was built from", withApp(async ({ ws, probes }) => {
  assert.equal(byCheck(await diagnose(probes)).catalog, "ok", "no pin");
  writeFileSync(join(ws, "settings.json"), JSON.stringify({ language: "en", catalogSnapshot: "4" }));
  const finding = (await diagnose(probes)).find((f) => f.check === "catalog")!;
  assert.equal(finding.status, "wrong");
  assert.match(finding.detail, /built from catalog snapshot 3, and settings.json pins catalogSnapshot 4/);
  writeFileSync(join(ws, "settings.json"), JSON.stringify({ language: "en", catalogSnapshot: "3" }));
  assert.equal(byCheck(await diagnose(probes)).catalog, "ok");
}));

test("a workspace's settings.json that the commands refuse is a wrong setting named with its file, and fix touches nothing", withApp(async ({ ws, probes }) => {
  const file = join(ws, "settings.json");
  unlinkSync(join(ws, "node_modules/brickineer"));
  for (const [text, message] of [
    ['{"langauge":"de"}', `${file}: langauge is not a setting of this file; it takes `],
    ['{"language":"fr"}', `${file}: language must be one of de, en, not "fr"`],
    ['{"catalogSnapshot":3}', `${file}: catalogSnapshot must be a string`],
    ['{"language":"en",}', `${file} is not valid JSON`],
  ]) {
    writeFileSync(file, text);
    const findings = await diagnose(probes);
    const { status, detail } = findings.find((f) => f.check === "settings")!;
    assert.deepEqual([status, detail.slice(0, message.length)], ["wrong", message]);
    assert.ok(!passes(findings) && byCheck(findings).workspace === undefined);
    assert.deepEqual(await fix(findings, probes, never), { fixed: [], notes: [] });
  }
}));

test("the installed app's doctor names a workspace option that is no full path", () => {
  const run = spawnSync(process.execPath, [join(import.meta.dirname, "../entry/doctor.ts"), "doctor", "--json"], { encoding: "utf8", env: { ...process.env, [WORKSPACE_ENV]: "lego" } });
  const { detail, fix: how } = JSON.parse(run.stdout).findings.find((f: { check: string }) => f.check === "settings");
  assert.match(detail, /^the plugin's workspace option .* must be a full path, such as .*, not lego$/);
  assert.equal(how, "correct what the message names");
});

test("a workspace that is missing, empty or full of other files is reported with a fix that works", withApp(async ({ app, ws, probes }) => {
  const workspaceOf = (findings: Awaited<ReturnType<typeof diagnose>>) => findings.find((f) => f.check === "workspace")!;
  const none = workspaceOf(await diagnose({ ...probes, workspace: () => null }));
  assert.deepEqual([none.status, none.fix], ["missing", "brickineer init <dir> creates one, or set workspace there to an existing one"]);
  rmSync(join(ws, "brickineer.json"));
  const findings = await diagnose(probes);
  const { status, detail, fix: how } = workspaceOf(findings);
  assert.deepEqual([status, detail, how], ["wrong", `${ws} holds other files and no brickineer.json`, "choose a new or empty folder, or an existing workspace, in /plugin > brickineer > Configure options, then start a new session"]);
  assert.equal(byCheck(findings).catalog, undefined);
  assert.equal(workspaceOf(await diagnose({ ...probes, local: app })).fix, "run brickineer init <another dir>");
  rmSync(ws, { recursive: true });
  for (const make of [() => {}, () => mkdirP(ws)]) {
    make();
    const { status, fix: how } = workspaceOf(await diagnose(probes));
    assert.deepEqual([status, how], ["missing", "brickineer init creates it"]);
  }
}));

const never: FixActions = { run: () => assert.fail("nothing runs"), bricknet: async () => assert.fail("not needed"), catalogBuild: async () => assert.fail("not needed") };

test("fix fetches BrickNet, builds the catalog and says what the build warned of", withApp(async ({ local, ws, probes }) => {
  const data = appData(local);
  rmSync(join(local, "data"), { recursive: true });
  const warning = "the LDraw file s/32324s01.dat was not fetched: library.ldraw.org answered HTTP 503; parts set aside: 32324";
  const done: string[] = [];
  const actions: FixActions = {
    ...never,
    bricknet: async () => {
      done.push("bricknet");
      mkdirP(dirname(data.bricknet));
      writeFileSync(data.bricknet, "{}");
    },
    catalogBuild: async (w) => {
      done.push(`catalog ${w.dir}`);
      storeGeometry(3, GEOMETRY, data.geometry);
      return [warning];
    },
  };
  const result = await doctor({ fix: true }, probes, actions);
  assert.deepEqual(done, ["bricknet", `catalog ${ws}`]);
  assert.deepEqual([result.fixed, result.notes, result.ok], [[`downloaded ${data.bricknet}`, `built ${join(ws, "catalog/catalog.json")}`], [warning], true]);
}));

test("what a catalog build warned of is printed as a note, never as fixed", withApp(async ({ ws, probes }) => {
  rmSync(join(ws, "catalog/catalog.json"));
  const lines: string[] = [];
  const log = console.log;
  console.log = (text: string) => void lines.push(...text.split("\n"));
  try {
    await doctorCommand({ fix: true, json: false, quiet: false }, probes, { ...never, catalogBuild: async () => ["a file was not fetched"] });
  } finally {
    console.log = log;
  }
  assert.deepEqual(lines.slice(0, 2), [`fixed   built ${join(ws, "catalog/catalog.json")}`, "note    a file was not fetched"]);
}));

test("a family is not told of the parts BrickNet disagrees with, and of every other warning", { skip: NO_GEOMETRY || NO_BRICKNET }, () => {
  const { catalog, warnings } = buildCatalog(inventoryRows(FIXTURE_WORKSPACE), fixtureSnapshot(), storedSources(1));
  assert.ok(warnings.some((w) => w.startsWith("4019: complete but BrickNet disagrees: ")), "the build warns of none");
  const others = ["the LDraw file 4019.dat was not fetched: HTTP 503", "4019 stands without its stroke: its LDraw file x.dat is not in LDraw"];
  assert.deepEqual(familyWarnings(catalog, [...others, ...warnings]), others);
});

test("the catalog is wrong when its geometry file or one of its single files is missing, and fix builds it", withApp(async ({ local, ws, probes }) => {
  const { geometry } = appData(local);
  const { extra, absent } = storeOf(3, geometry);
  const line = (file: string): string => `1 16 0 0 0 1 0 0 0 1 0 0 0 1 ${file}\r\n`;
  // Part 32324 is no part of the snapshot; LDraw has its file and its subpart, and has no lost.dat.
  const single = join(extra, "parts/32324.dat");
  const subpart = join(extra, "parts/s/32324s01.dat");
  mkdirP(dirname(subpart));
  const store = (): void => {
    storeGeometry(3, GEOMETRY, geometry);
    writeFileSync(single, `0 Technic Brick\r\n${line("s\\32324s01.dat")}${line("lost.dat")}`);
    writeFileSync(subpart, "0 ~Technic Brick\r\n");
    writeFileSync(absent, JSON.stringify(["p/lost.dat", "parts/lost.dat"]));
  };
  store();
  const catalog = join(ws, "catalog/catalog.json");
  writeFileSync(catalog, catalogOf([part("3647", "inventory", "complete"), part("32324", "inventory", "unverified", ["32324"])]));
  const found = async () => {
    const { status, detail, fix } = (await diagnose(probes)).find((f) => f.check === "catalog")!;
    return status === "ok" ? status : [status, detail, fix];
  };
  const wrong = (files: string) => ["wrong", `the LDraw files of catalog snapshot 3 are not on this computer: ${files}`, "brickineer catalog build"];
  assert.equal(await found(), "ok", "a file LDraw does not have is not missed");
  rmSync(absent);
  assert.deepEqual(await found(), wrong("p/lost.dat"));
  rmSync(subpart);
  assert.deepEqual(await found(), wrong("parts/s/32324s01.dat and 1 more"));
  rmSync(single);
  assert.deepEqual(await found(), wrong("parts/32324.dat"));
  rmSync(geometryPath(3, geometry));
  assert.deepEqual(await found(), wrong(geometryPath(3, geometry)));

  let builds = 0;
  const actions: FixActions = {
    ...never,
    catalogBuild: async () => {
      builds += 1;
      store();
      return [];
    },
  };
  const fixed = await doctor({ fix: true }, probes, actions);
  assert.deepEqual([fixed.fixed, fixed.ok, builds], [[`built ${catalog}`], true, 1]);
  assert.deepEqual([(await doctor({ fix: true }, probes, actions)).fixed, builds], [[], 1], "a second fix does nothing");
  writeFileSync(catalog, JSON.stringify({ parts: [] }));
  assert.deepEqual(await found(), ["wrong", "catalog.json names no catalog snapshot", "brickineer catalog build"]);
}));

// What doctor --quiet prints, and its exit code.
async function quietly(probes: Probes, options: { fix: boolean } = { fix: false }, actions = never): Promise<[number, string[]]> {
  const lines: string[] = [];
  const log = console.log;
  console.log = (text: string) => void lines.push(text);
  try {
    return [await doctorCommand({ ...options, json: false, quiet: true }, probes, actions), lines];
  } finally {
    console.log = log;
  }
}

test("--quiet only looks whether the geometry file and Chromium's program are there: it starts no browser and reads no LDraw file", withApp(async ({ local, probes }) => {
  const { geometry } = appData(local);
  const looking: Probes = { ...probes, chromium: async () => assert.fail("a browser was started") };
  writeFileSync(geometryPath(3, geometry), "junk");
  assert.deepEqual(await quietly(looking), [0, []], "the file is not opened");
  const incomplete = (checks: string): [number, string[]] => [1, [`Brickineer setup is incomplete: ${checks}. Ask Claude to set up Brickineer, or run \`brickineer doctor\` for details.`]];
  assert.deepEqual(await quietly({ ...looking, chromiumFile: () => "no /x/chrome-headless-shell" }), incomplete("chromium"));
  rmSync(geometryPath(3, geometry));
  assert.deepEqual(await quietly(looking), incomplete("catalog"));
}));

test("the full doctor and --fix start the browser and read the LDraw files, --quiet or not", withApp(async ({ local, probes }) => {
  const { geometry } = appData(local);
  let launches = 0;
  const full: Probes = { ...probes, chromium: async () => { launches += 1; return null; }, chromiumFile: () => assert.fail("only looked") };
  writeFileSync(geometryPath(3, geometry), "junk");
  assert.equal(byCheck((await doctor({ fix: false }, full, never)).findings).catalog, "wrong");
  assert.equal(launches, 1);
  const builds: string[] = [];
  const catalogBuild: FixActions["catalogBuild"] = async () => {
    builds.push("catalog");
    storeGeometry(3, GEOMETRY, geometry);
    return [];
  };
  assert.deepEqual(await quietly(full, { fix: true }, { ...never, catalogBuild }), [0, []]);
  assert.deepEqual([builds, launches], [["catalog"], 3]);
}));

test("the program --quiet looks for is the one a launch starts", () => {
  const browsers = mkdtempSync(join(tmpdir(), "doctor-"));
  const run = (expression: string): string => {
    const { stdout, stderr } = spawnSync(process.execPath, ["--input-type=module", "-e", `console.log(${expression});`], { cwd: join(import.meta.dirname, ".."), encoding: "utf8", env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: browsers } });
    assert.equal(stderr, "");
    return stdout.trim();
  };
  try {
    const looked = '(await import("./engine/src/doctor.ts")).defaultProbes(".", []).chromiumFile()';
    const started = run('await (await import("./engine/src/render/browser.ts")).launch().catch((e) => /Executable doesn\'t exist at (\\S+)/.exec(e.message)[1])');
    assert.ok(started.startsWith(browsers), started);
    assert.equal(run(looked), `no ${started}`);
    writeFileSync(join(mkdirP(dirname(started)), basename(started)), "");
    assert.equal(run(looked), "null");
  } finally {
    rmSync(browsers, { recursive: true, force: true });
  }
});

test("the catalog is wrong when its geometry file is damaged, and fix builds it", withApp(async ({ local, ws, probes }) => {
  const { geometry } = appData(local);
  writeFileSync(geometryPath(3, geometry), "junk");
  const { status, detail, fix: how } = (await diagnose(probes)).find((f) => f.check === "catalog")!;
  assert.deepEqual([status, detail, how], ["wrong", "the geometry file of catalog snapshot 3: incorrect header check", "brickineer catalog build"]);
  const catalogBuild: FixActions["catalogBuild"] = async () => {
    storeGeometry(3, GEOMETRY, geometry);
    return [];
  };
  const result = await doctor({ fix: true }, probes, { ...never, catalogBuild });
  assert.deepEqual([result.fixed, result.ok], [[`built ${join(ws, "catalog/catalog.json")}`], true]);
}));

test("a missing or wrong link to the app is reported, and fix links it without building the catalog", withApp(async ({ app, ws, probes }) => {
  const link = join(ws, "node_modules/brickineer");
  unlinkSync(link);
  assert.equal(byCheck(await diagnose(probes))["workspace-link"], "missing");
  symlinkSync(join(app, "node_modules"), link, "dir");
  assert.equal(byCheck(await diagnose(probes))["workspace-link"], "wrong");
  const result = await doctor({ fix: true }, probes, never);
  assert.equal(realpathSync(link), realpathSync(app));
  assert.deepEqual([result.fixed, result.ok], [[`linked ${link} to ${app}`], true]);
  unlinkSync(link);
  mkdirP(link);
  assert.equal(byCheck(await diagnose(probes))["workspace-link"], "wrong");
  await assert.rejects(fix(await diagnose(probes), probes, never), /is a folder, not a link/);
}));

test("while the npm packages are missing, the browser's finding says in plain words that it needs them first", withApp(async ({ app, probes }) => {
  const raw = "Cannot find package 'playwright-core' imported from /x/engine/src/render/browser.ts";
  const browser = async (p: Probes) => (await diagnose({ ...p, chromium: async () => raw })).find((f) => f.check === "chromium")!;
  assert.equal((await browser(probes)).detail, raw);
  rmSync(join(app, "node_modules/three"), { recursive: true });
  const { status, detail, fix: how } = await browser(probes);
  assert.deepEqual([status, detail], ["missing", "the browser needs the npm packages first"]);
  assert.match(how!, /^brickineer doctor --fix installs it; /);
}));

test("fix installs the npm packages without scripts, in the plugin without development ones, then the headless Chromium alone, into the app", withApp(async ({ app, probes }) => {
  rmSync(join(app, "node_modules/three"), { recursive: true });
  const runs: string[][] = [];
  const actions: FixActions = { ...never, run: (command, args) => void runs.push([command, ...args]) };
  const own = { ...probes, chromium: async () => "browserType.launch: Executable doesn't exist at /x" };
  const { fixed } = await fix(await diagnose(own), own, actions);
  assert.deepEqual(runs, [["npm", "ci", "--omit=dev", "--ignore-scripts", "--no-update-notifier", "--prefix", app], [process.execPath, join(app, "node_modules/playwright-core/cli.js"), "install", "--only-shell", "chromium"]]);
  assert.equal(fixed.length, 2);
}));

test("in a checkout a missing development package is missed, and fix installs those too", withApp(async ({ app, probes }) => {
  assert.equal(byCheck(await diagnose(probes)).node_modules, "ok");
  const checkout = { ...probes, local: app };
  const findings = await diagnose(checkout);
  const { status, detail, fix: how } = findings.find((f) => f.check === "node_modules")!;
  assert.deepEqual([status, detail, how], ["missing", "1 locked packages absent or in another version: typescript", `brickineer doctor --fix runs npm ci --ignore-scripts --no-update-notifier in ${app}`]);
  const runs: string[][] = [];
  await fix(findings.filter((f) => f.check === "node_modules"), checkout, { ...never, run: (command, args) => void runs.push([command, ...args]) });
  assert.deepEqual(runs, [["npm", "ci", "--ignore-scripts", "--no-update-notifier", "--prefix", app]]);
}));

test("a checkout whose packages are not linked is told so, and the fix links them", withApp(async ({ app, probes }) => {
  const lock = { packages: { "": { workspaces: ["engine"] }, engine: { name: "@brickineer/engine", version: "0.1.0" }, "node_modules/@brickineer/engine": { resolved: "engine", link: true } } };
  writeFileSync(join(app, "package-lock.json"), JSON.stringify(lock));
  writeFileSync(join(mkdirP(join(app, "engine")), "package.json"), "{}");
  const modules = async () => (await diagnose(probes)).find((f) => f.check === "node_modules")!;
  const { status, detail } = await modules();
  assert.deepEqual([status, detail], ["missing", "1 locked packages absent or in another version: @brickineer/engine"]);
  const run = (command: string): void => {
    assert.equal(command, "npm");
    symlinkSync("../../engine", join(mkdirP(join(app, "node_modules/@brickineer")), "engine"), "dir");
  };
  const result = await doctor({ fix: true }, probes, { ...never, run });
  assert.deepEqual([result.fixed, result.ok], [[`installed the npm packages into ${join(app, "node_modules")}`], true]);
  assert.equal((await modules()).status, "ok");
}));

test("a doctor that fails says why in one line and exits 1", () => {
  const root = mkdtempSync(join(tmpdir(), "doctor-fails-"));
  try {
    for (const name of ["engine", "entry", "kit", "package.json", "package-lock.json"]) cpSync(join(APP, name), join(root, "app", name), { recursive: true });
    writeFileSync(join(mkdirP(join(root, "bin")), "npm"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    const run = (...args: string[]): string => {
      const { status, stdout, stderr } = spawnSync(process.execPath, [join(root, "app/entry/doctor.ts"), "doctor", ...args], { encoding: "utf8", env: { ...process.env, PATH: `${join(root, "bin")}:${process.env.PATH}`, CLAUDE_PLUGIN_DATA: join(root, "data") } });
      assert.deepEqual([status, stdout], [1, ""], args.join(" "));
      return stderr;
    };
    assert.equal(run("--fix"), "npm ci failed\n");
    assert.match(run("--nope"), /^Unknown option '--nope'.*\n$/);
    assert.match(run("extra"), /^Unexpected argument 'extra'.*\n$/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const NO_PACKAGES = "data:text/javascript,import{registerHooks}from'node:module';registerHooks({resolve(s,c,n){if(!s.startsWith('.')&&!s.startsWith('node:')&&!s.startsWith('file:'))throw new Error('npm package '+s);return n(s,c)}})";

test("the doctor runs from bin/brickineer without loading any npm package", () => {
  const run = spawnSync(process.execPath, ["--import", NO_PACKAGES, join(import.meta.dirname, "../entry/doctor.ts"), "doctor", "--json"], { encoding: "utf8" });
  assert.doesNotMatch(run.stderr, /npm package (?!playwright-core)/);
  assert.ok(Array.isArray(JSON.parse(run.stdout).findings));
});

test("doctor --help prints the doctor's form alone, without loading any npm package or the kit", () => {
  const noKit = NO_PACKAGES.replace("return n(s,c)", "const r=n(s,c);if(r.url.includes('/kit/'))throw new Error('kit '+s);return r");
  const run = spawnSync(process.execPath, ["--import", noKit, join(APP, "entry/doctor.ts"), "doctor", "--help"], { encoding: "utf8" });
  assert.deepEqual([run.status, run.stdout, run.stderr], [0, "usage:\n  brickineer doctor [--fix] [--json] [--quiet]\n\nbrickineer alone prints what every command does.\n", ""]);
});

test("a failed Chromium install does not stop the library downloads", withApp(async ({ local, probes }) => {
  rmSync(appData(local).bricknet);
  const done: string[] = [];
  const actions: FixActions = {
    run: () => { throw new Error("node install failed"); },
    bricknet: async () => void done.push("bricknet"),
    catalogBuild: async () => {
      done.push("catalog");
      return [];
    },
  };
  const { notes } = await fix(await diagnose({ ...probes, chromium: async () => "Executable doesn't exist" }), probes, actions);
  assert.match(notes[0], /^could not install Chromium, continuing with the rest: node install failed$/);
  assert.deepEqual(done, ["bricknet", "catalog"]);
}));
