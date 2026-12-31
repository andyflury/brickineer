import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadModel } from "../engine/src/checks/run.ts";
import { activateHint, APP, APP_LOCAL_SETTINGS, configuredWorkspace, modelDir, WORKSPACE_ENV, workspace, workspacePaths } from "../engine/src/paths.ts";
import { initWorkspace } from "../engine/src/workspace.ts";
import { FIXTURE_WORKSPACE, NO_GEOMETRY } from "./fixtures/workspace.ts";

const CLI = fileURLToPath(new URL("../bin/brickineer.ts", import.meta.url));

test("init lays out an empty workspace, links the app and records it in settings.local.json", async () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-ws-"));
  try {
    const target = join(dir, "family");
    const local = join(dir, "settings.local.json");
    writeFileSync(local, JSON.stringify({ openaiApiKey: "k" }));
    const result = initWorkspace(target, { language: "en", localSettings: local });
    assert.deepEqual(result, { workspace: target, partTypes: 0 });
    const ws = workspacePaths(target);
    assert.deepEqual(JSON.parse(readFileSync(ws.marker, "utf8")), { workspace: 1 });
    assert.deepEqual(JSON.parse(readFileSync(ws.settingsJson, "utf8")), { language: "en" });
    assert.equal(readFileSync(ws.inventoryLotsCsv, "utf8"), "part_id,color_id,color,name,qty,source\n");
    for (const f of ["inventory-by-part.csv", "inventory-bricklink.xml", "inventory-for-claude.md", "README.md"]) assert.ok(existsSync(join(ws.inventoryDir, f)), f);
    for (const f of [".git", ".gitignore", "package.json", "tsconfig.json", "wiki/index.md", "wiki/builders.md", "wiki/log.md", "models", "retros"]) assert.ok(existsSync(join(target, f)), f);
    assert.match(readFileSync(join(target, ".gitignore"), "utf8"), /^out\/$/m);
    assert.equal(realpathSync(join(target, "node_modules/brickineer")), realpathSync(APP));
    assert.deepEqual(JSON.parse(readFileSync(local, "utf8")), { openaiApiKey: "k", workspace: target });
    assert.equal((statSync(local).mode & 0o777).toString(8), "600", "others may read the keys");  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("init on a workspace changes nothing, says so and how to make it the active one where it is not, and a folder with other files is refused with what to do", () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-ws-"));
  try {
    const target = join(dir, "family");
    const local = join(dir, "settings.local.json");
    initWorkspace(target, { language: "en", localSettings: local });
    const files = () => ["", "inventory", "models", "wiki", "catalog"].flatMap((folder) => readdirSync(join(target, folder)).map((name) => join(folder, name)));
    const [before, settings] = [files(), readFileSync(local, "utf8")];
    const again = initWorkspace(target, { language: "de", localSettings: local });
    const unchanged = `${target} is already a Brickineer workspace; nothing was changed`;
    assert.deepEqual(again, { workspace: target, unchanged: `${unchanged}. It is not the active one; to use it, set workspace to ${target} in /plugin > brickineer > Configure options, then start a new session` });
    assert.equal(activateHint(target, false), `set workspace to ${target} in ${APP_LOCAL_SETTINGS}`);
    assert.deepEqual([files(), readFileSync(local, "utf8"), readFileSync(join(target, "settings.json"), "utf8")], [before, settings, '{\n  "language": "en"\n}\n']);
    const run = spawnSync(process.execPath, [CLI, "init"], { encoding: "utf8", env: { ...process.env, [WORKSPACE_ENV]: target } });
    assert.deepEqual([run.status, run.stderr, JSON.parse(run.stdout)], [0, "", { workspace: target, unchanged }]);
    const other = join(dir, "other");
    mkdirSync(other);
    writeFileSync(join(other, "notes.txt"), "");
    assert.throws(() => initWorkspace(other, { language: "en", localSettings: local }), (e: Error) => e.message === `${other} exists and is not empty; choose a new or empty folder, or an existing workspace, in /plugin > brickineer > Configure options, then start a new session`);
    assert.deepEqual(readdirSync(other), ["notes.txt"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a workspace setting is an absolute path or starts with ~, and any other is refused by its name and creates nothing", () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-ws-"));
  const old = process.env[WORKSPACE_ENV];
  try {
    for (const [value, folder] of [["/x/lego", "/x/lego"], ["~/lego", join(homedir(), "lego")], ["~", homedir()], ["/x/../lego/", "/lego"]]) {
      process.env[WORKSPACE_ENV] = value;
      assert.equal(configuredWorkspace(), folder, value);
    }
    for (const value of ["C:\\Users\\me\\brickineer", "lego", "./lego", "test/fixtures/workspace", "~me/lego"]) {
      process.env[WORKSPACE_ENV] = value;
      assert.throws(configuredWorkspace, (e: Error) => e.message === `the plugin's workspace option (/plugin > brickineer > Configure options) must be a full path, such as ~/my-brickineer or /mnt/c/Users/me/my-brickineer, not ${value}`, value);
    }
    const run = (args: string[], env: NodeJS.ProcessEnv) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", cwd: dir, env: { ...process.env, CLAUDE_PLUGIN_DATA: dir, ...env } });
    const init = run(["init"], { [WORKSPACE_ENV]: "lego" });
    assert.equal(init.status, 1);
    assert.match(init.stderr, /^the plugin's workspace option .* not lego\n$/);
    const file = join(dir, "settings.local.json");
    writeFileSync(file, JSON.stringify({ workspace: "lego" }));
    const shown = run(["workspace"], { [WORKSPACE_ENV]: "" });
    assert.equal(shown.status, 1);
    assert.ok(shown.stderr.startsWith(`${file}: workspace must be a full path, such as `), shown.stderr);
    assert.deepEqual(readdirSync(dir), ["settings.local.json"]);
    writeFileSync(file, JSON.stringify({ workspace: FIXTURE_WORKSPACE.dir }));
    assert.equal(JSON.parse(run(["workspace"], { [WORKSPACE_ENV]: "" }).stdout).workspace, FIXTURE_WORKSPACE.dir);
  } finally {
    process.env[WORKSPACE_ENV] = old;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a failed init leaves its empty folder empty and records no workspace, so init can run again", () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-ws-"));
  try {
    const target = join(dir, "family");
    const local = join(dir, "settings.local.json");
    mkdirSync(target);
    writeFileSync(local, "{}");
    const path = process.env.PATH;
    process.env.PATH = dir; // no git
    try {
      assert.throws(() => initWorkspace(target, { language: "en", localSettings: local }), /git init failed/);
    } finally {
      process.env.PATH = path;
    }
    assert.deepEqual(readdirSync(target), []);
    assert.deepEqual(JSON.parse(readFileSync(local, "utf8")), {});
    assert.equal(initWorkspace(target, { language: "en", localSettings: local }).workspace, target);
    assert.ok(!existsSync(workspacePaths(target).catalogJson));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a model in a new workspace imports the toolkit as brickineer/ when run directly with node", async () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-ws-"));
  try {
    const target = join(dir, "family");
    initWorkspace(target, { language: "en", localSettings: join(dir, "settings.local.json") });
    const file = join(target, "models/probe/model.ts");
    mkdirSync(join(target, "models/probe"));
    writeFileSync(file, `import { Model } from "brickineer/dsl/model.ts";\nimport type { Vec3 } from "brickineer/math.ts";\nconst at: Vec3 = [0, 0, 0];\nconsole.log(Model.fromPlacements("probe", []).name, at.length);\n`);
    const run = spawnSync(process.execPath, [file], { encoding: "utf8", cwd: target });
    assert.equal(run.stderr, "");
    assert.equal(run.stdout, "probe 3\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("each stored import path of a model leads to its place and brings the kit", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-ws-"));
  // By the path a model imports: the names it takes from there, and what it prints with them. A part a sketch places needs the kit.
  const drawn = (call: string): string => `const s = new Sketch("probe"); ${call}; s.step("Build"); console.log(s.build().parts.length > 0);`;
  const sketch = 'import { Sketch } from "brickineer/sketch/sketch.ts";';
  const models: Record<string, string> = {
    "sketch/sketch.ts": `import { Sketch } from "brickineer/sketch/sketch.ts"; ${drawn('s.brick("3001", [0, 0], 0)')}`,
    "dsl/model.ts": 'import { Model } from "brickineer/dsl/model.ts"; console.log(Model.fromPlacements("probe", []).name === "probe");',
    "import/import.ts": `import { importModel } from "brickineer/import/import.ts"; console.log(importModel(${JSON.stringify(join(APP, "test/fixtures/import/small.mpd"))}, {}).parts.length > 0);`,
    "sketch/mechanisms/index.ts": `import { motor } from "brickineer/sketch/mechanisms/index.ts"; ${sketch} ${drawn("motor(s, motor.declaration.sample)")}`,
    "modules/tracked-hull.ts": `import { hullFrames } from "brickineer/modules/tracked-hull.ts"; ${sketch} ${drawn('hullFrames(s, "en")')}`,
    "math.ts": 'import { dot } from "brickineer/math.ts"; console.log(dot([1, 0, 0], [1, 0, 0]) === 1);',
  };
  try {
    const target = join(dir, "family");
    initWorkspace(target, { language: "en", localSettings: join(dir, "settings.local.json") });
    const { exports } = JSON.parse(readFileSync(join(APP, "package.json"), "utf8")) as { exports: Record<string, string> };
    assert.deepEqual(Object.keys(exports), Object.keys(models).map((path) => `./${path}`), "a path without a model here");
    for (const [path, source] of Object.entries(models)) await t.test(path, { skip: path === "sketch/mechanisms/index.ts" && NO_GEOMETRY }, () => {
      const folder = join(target, "models", path.replaceAll(/\W/g, "-"));
      mkdirSync(folder);
      writeFileSync(join(folder, "model.ts"), source);
      const run = spawnSync(process.execPath, [join(folder, "model.ts")], { encoding: "utf8", cwd: target });
      assert.deepEqual([run.stderr, run.stdout], ["", "true\n"], path);
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a model run without a workspace says so once, whatever it places, and writes nothing", () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-ws-"));
  try {
    const file = join(dir, "model.ts");
    writeFileSync(file, `import { saveMpd, Sketch } from ${JSON.stringify(pathToFileURL(join(APP, "entry/sketch.ts")).href)};
const s = new Sketch("row");
for (let n = 0; n < 5; n += 1) s.brick("3001", [0, 0], 3 * n);
s.step("Stack");
saveMpd(s.build(), import.meta.url);
`);
    // A data folder without settings.local.json: no workspace is set, whatever this checkout's settings say.
    const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_PLUGIN_DATA: dir };
    delete env[WORKSPACE_ENV];
    const run = spawnSync(process.execPath, [file], { encoding: "utf8", env });
    assert.equal(run.status, 1);
    assert.equal(run.stderr.split(`no workspace is set in ${dir}`).length - 1, 1, run.stderr);
    assert.match(run.stderr, /run `brickineer init <dir>` to create one/);
    assert.deepEqual([run.stdout, readdirSync(dir)], ["", ["model.ts"]]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a workspace linked to another folder than this app is invalid, also when that folder is an app", () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-ws-"));
  try {
    const [target, older] = [join(dir, "family"), join(dir, "older")];
    initWorkspace(target, { language: "en", localSettings: join(dir, "settings.local.json") });
    mkdirSync(older);
    writeFileSync(join(older, "package.json"), "{}");
    const shown = () => {
      const run = spawnSync(process.execPath, [CLI, "workspace"], { encoding: "utf8", env: { ...process.env, [WORKSPACE_ENV]: target } });
      return { status: run.status, ...JSON.parse(run.stdout) };
    };
    assert.deepEqual(shown(), { status: 0, workspace: target, valid: true, app: APP });
    const link = join(target, "node_modules/brickineer");
    unlinkSync(link);
    symlinkSync(older, link, "dir");
    assert.deepEqual(shown(), { status: 1, workspace: target, valid: false, problem: `${link} points to ${realpathSync(older)}, not to ${APP}; brickineer doctor --fix links it to ${APP}`, app: APP });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a model is built with this app's toolkit alone: a workspace linked to another app, or to none, is refused with what links it", { skip: NO_GEOMETRY }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-ws-"));
  try {
    const [target, older] = [join(dir, "family"), join(dir, "older")];
    initWorkspace(target, { language: "en", localSettings: join(dir, "settings.local.json") });
    cpSync(FIXTURE_WORKSPACE.catalogJson, workspacePaths(target).catalogJson);
    const small = (folder: string): string => {
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, "model.ts"), 'import { Sketch } from "brickineer/sketch/sketch.ts";\nexport default () => {\n  const s = new Sketch("small");\n  s.brick("3001", [0, 0], 0);\n  s.step("A brick");\n  return s.build();\n};\n');
      return folder;
    };
    const model = small(join(target, "models/small"));
    const check = (what: string, workspace = target): { status: number | null; stdout: string; stderr: string } => spawnSync(process.execPath, [CLI, "check", what, "--only", "connection"], { encoding: "utf8", env: { ...process.env, [WORKSPACE_ENV]: workspace } });
    assert.match(check("small").stdout, /^small: PASSES/m);
    mkdirSync(join(older, "entry"), { recursive: true });
    writeFileSync(join(older, "package.json"), JSON.stringify({ name: "brickineer", type: "module", exports: { "./sketch/sketch.ts": "./entry/sketch.ts" } }));
    writeFileSync(join(older, "entry/sketch.ts"), 'console.log("the other toolkit ran");\n');
    const link = join(target, "node_modules/brickineer");
    unlinkSync(link);
    const fix = `run brickineer doctor --fix, which links the active workspace to ${APP}\n`;
    const none = check("small");
    assert.deepEqual([none.status, none.stdout, none.stderr], [1, "", `${join(model, "model.ts")} finds no toolkit to import: ${fix}`]);
    symlinkSync(older, link, "dir");
    const wrong = `${join(model, "model.ts")} imports the toolkit of another copy of the app, ${join(realpathSync(older), "entry/sketch.ts")}: ${fix}`;
    for (const workspace of [target, FIXTURE_WORKSPACE.dir]) {
      const other = check(model, workspace);
      assert.deepEqual([other.status, other.stdout, other.stderr], [1, "", wrong]);
    }
    await assert.rejects(loadModel(join(model, "model.ts")), { message: wrong.trimEnd() });
    // The app's own fixtures, which lie in it, and a model outside any workspace, which reaches the toolkit by its path.
    await loadModel(join(FIXTURE_WORKSPACE.modelsDir, "rolling-chassis/model.ts"));
    const outside = small(join(dir, "outside"));
    writeFileSync(join(outside, "model.ts"), readFileSync(join(outside, "model.ts"), "utf8").replace("brickineer/sketch/sketch.ts", pathToFileURL(join(APP, "entry/sketch.ts")).href));
    await loadModel(join(outside, "model.ts"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the active workspace comes from the environment and must carry the marker", () => {
  assert.equal(workspace().dir, FIXTURE_WORKSPACE.dir);
  assert.equal(modelDir("crane"), join(FIXTURE_WORKSPACE.modelsDir, "crane"));
  assert.equal(modelDir("./somewhere/crane"), join(process.cwd(), "somewhere/crane"));
  const dir = mkdtempSync(join(tmpdir(), "brickineer-ws-"));
  try {
    const run = spawnSync(process.execPath, [CLI, "workspace"], { encoding: "utf8", env: { ...process.env, [WORKSPACE_ENV]: dir } });
    assert.equal(run.status, 1);
    assert.deepEqual(JSON.parse(run.stdout), { workspace: dir, valid: false, problem: "no brickineer.json", app: APP });
    const check = spawnSync(process.execPath, [CLI, "inventory", "rebuild"], { encoding: "utf8", env: { ...process.env, [WORKSPACE_ENV]: dir } });
    assert.equal(check.status, 1);
    assert.match(check.stderr, /is not a Brickineer workspace \(no brickineer\.json\); run `brickineer init <dir>`/);
    assert.deepEqual(readdirSync(dir), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a command that needs the catalog of a workspace without one says in one line how to get it", () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-ws-"));
  try {
    const target = join(dir, "family");
    initWorkspace(target, { language: "en", localSettings: join(dir, "settings.local.json") });
    mkdirSync(join(target, "models/probe"));
    writeFileSync(join(target, "models/probe/model.ts"), `import { Sketch } from "brickineer/sketch/sketch.ts";
export default () => {
  const s = new Sketch("probe");
  s.brick("3001", [0, 0], 0);
  s.step("Build");
  return s.build();
};
`);
    const says = "the workspace has no catalog yet: run brickineer doctor --fix\n";
    for (const [args, before = ""] of [
      [["check", "probe"]], [["check", "probe", "--bare", "--only", "inventory"]], [["play", "probe"]], [["parts-card"]], [["lookup", "part", "3001"]], [["lookup", "holes", "probe", "x 0..1, y 0..1, z 0..1"]],
      [["geometry", "find", "--pattern", "square 2"]], [["render", "probe", "--out", dir]], [["shortfall", "probe"], "probe does not build: "],
    ] as [string[], string?][]) {
      const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", env: { ...process.env, [WORKSPACE_ENV]: target } });
      assert.deepEqual([status, stdout, stderr], [1, "", before + says], args.join(" "));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the workspace and a part are answered without loading an npm package", async (t) => {
  const refuse = "data:text/javascript,import{registerHooks}from'node:module';registerHooks({resolve(s,c,n){if(!/^(\\.|node:|file:|@brickineer\\/)/.test(s))throw new Error('npm package '+s);return n(s,c)}})";
  const run = (...args: string[]): string => {
    const { stdout, stderr } = spawnSync(process.execPath, ["--import", refuse, CLI, ...args], { encoding: "utf8" });
    assert.equal(stderr, "", args.join(" "));
    return stdout;
  };
  assert.equal((JSON.parse(run("workspace")) as { workspace: string }).workspace, FIXTURE_WORKSPACE.dir);
  await t.test("a part", { skip: NO_GEOMETRY }, () => assert.match(run("lookup", "part", "3647"), /^3647 /m));
});

test("a wrong call is answered with the forms of its command, an unknown command and an option of another command are refused by name", () => {
  const run = (...args: string[]): string[] => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8" });
    assert.deepEqual([status, stdout], [1, ""], args.join(" "));
    return stderr.trimEnd().split("\n");
  };
  const all = run().filter((l) => l.startsWith("  brickineer "));
  const formsOf = (words: string): string[] => all.filter((l) => l.startsWith(`  brickineer ${words} `));
  const answer = (forms: string[]): string[] => ["usage:", ...forms, "", "brickineer alone prints what every command does."];
  assert.ok(all.length > 30, String(all.length));
  for (const args of [["chekc", "crane"], ["chekc", "--onyl"], ["chekc"]]) assert.deepEqual(run(...args), ["no command chekc; brickineer without arguments lists them"], args.join(" "));
  assert.deepEqual(run("check"), answer(formsOf("check")));
  assert.deepEqual(run("check", "crane", "--only", "nothing"), answer(formsOf("check")));
  assert.deepEqual(run("catalog"), answer(formsOf("catalog")));
  assert.equal(formsOf("catalog").length, 2);
  assert.deepEqual(run("catalog", "propose"), answer(formsOf("catalog propose")));
  assert.deepEqual(run("inventory", "sets", "1-1", "--again"), answer(formsOf("inventory sets")));
  assert.deepEqual(run("workspace", "--buy", "--seed", "4", "--turn", "body"), ["workspace takes no --buy, --seed, --turn", ...answer(["  brickineer workspace"])]);
  for (const options of [["--site", "http://x.invalid"], ["--as", "x"]]) assert.deepEqual(run("library", ...options), [`library takes no ${options[0]}`, ...answer(["  brickineer library [--out <dir>]"])]);
  assert.deepEqual(run("order", "--arrived", "x"), ['"x" is no number of an order; brickineer order lists them']);
  assert.deepEqual(run("library", "fetch", "x", "--buy"), ["library fetch takes no --buy", ...answer(formsOf("library fetch"))]);
  assert.deepEqual(run("render-part", "3001", "--buy"), ["render-part 3001 takes no --buy", ...answer(formsOf("render-part"))]);
  assert.deepEqual(run("import", "x.ldr", "--name", "x", "--source", "y").slice(0, 1).map((l) => /^Unknown option '--source'/.test(l)), [true]);
});

test("--help prints the forms of any call on stdout and runs nothing, and without a command what brickineer alone prints", () => {
  const run = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8" });
  const help = (...args: string[]): string => {
    const { status, stdout, stderr } = run(...args, "--help");
    assert.deepEqual([status, stderr], [0, ""], args.join(" "));
    return stdout;
  };
  const whole = run().stderr;
  assert.equal(help(), whole);
  const all = whole.split("\n").filter((l) => l.startsWith("  brickineer "));
  const answer = (forms: string[]): string => ["usage:", ...forms, "", "brickineer alone prints what every command does.", ""].join("\n");
  for (const command of new Set(all.map((l) => l.split(" ")[3]))) {
    const forms = help(command).split("\n").filter((l) => l.startsWith("  "));
    assert.ok(forms.length > 0 && forms.every((l) => `${l} `.startsWith(`  brickineer ${command} `)), command);
  }
  assert.equal(help("catalog", "propose"), answer(all.filter((l) => l.startsWith("  brickineer catalog propose "))));
  assert.equal(help("check", "crane", "--bare"), answer(all.filter((l) => l.startsWith("  brickineer check "))));
  const dir = join(tmpdir(), `brickineer-help-${process.pid}`);
  assert.equal(help("init", dir), answer(all.filter((l) => l.startsWith("  brickineer init "))));
  assert.ok(!existsSync(dir), "init ran");
  const unknown = run("chekc", "--help");
  assert.deepEqual([unknown.status, unknown.stdout, unknown.stderr], [1, "", "no command chekc; brickineer without arguments lists them\n"]);
});
