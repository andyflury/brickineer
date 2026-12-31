import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { accessSync, constants, copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { APP, pluginOption } from "../../engine/src/paths.ts";
import { LANGUAGES, LOCAL_KEYS } from "../../engine/src/settings.ts";

const json = (file: string) => JSON.parse(readFileSync(join(APP, file), "utf8"));
const manifest = json(".claude-plugin/plugin.json");
const HOOK = join(APP, "hooks/session-start.sh");

test("the plugin manifest carries the package's name and version, and the marketplace lists it from the repository root", () => {
  const pkg = json("package.json");
  assert.equal(manifest.name, pkg.name);
  assert.equal(manifest.version, pkg.version);
  assert.equal(manifest.license, "MIT");
  const market = json(".claude-plugin/marketplace.json");
  assert.deepEqual(market.plugins.map((p: { name: string; source: string }) => [p.name, p.source]), [["brickineer", "./"]]);
});

test("userConfig declares the language and every key of settings.local.json, the API keys sensitive", () => {
  assert.deepEqual(Object.keys(manifest.userConfig).sort(), ["language", ...LOCAL_KEYS].sort());
  assert.deepEqual([...manifest.userConfig.language.options].sort(), [...LANGUAGES].sort());
  for (const key of LOCAL_KEYS) assert.equal(manifest.userConfig[key].sensitive === true, key.endsWith("ApiKey"), key);
});

test("the launcher and the hook are executable, and the hook passes on every option", () => {
  for (const file of ["bin/brickineer", "hooks/session-start.sh"]) accessSync(join(APP, file), constants.X_OK);
  const names = /for name in ([^;]+);/.exec(readFileSync(HOOK, "utf8"))![1].split(" ");
  assert.deepEqual(names, ["CLAUDE_PLUGIN_DATA", ...Object.keys(manifest.userConfig).map(pluginOption)]);
});

test("Claude Code starts the hook with a session, in the plugin from its folder and in a checkout from the project's", () => {
  for (const [file, variable] of [["hooks/hooks.json", "CLAUDE_PLUGIN_ROOT"], [".claude/settings.json", "CLAUDE_PROJECT_DIR"]]) {
    const hooks = json(file).hooks.SessionStart.flatMap((entry: { hooks: { type: string; command: string }[] }) => entry.hooks) as { type: string; command: string }[];
    const started = hooks.map(({ type, command }) => [type, spawnSync("sh", ["-c", `printf '%s|' ${command}`], { encoding: "utf8", env: { PATH: process.env.PATH, [variable]: "/a folder" } }).stdout]);
    assert.deepEqual(started, [["command", "/a folder/hooks/session-start.sh|"]], file);
  }
});

test("the hook writes the plugin's values to CLAUDE_ENV_FILE so a shell reads them back unchanged, and reports an incomplete setup as JSON", () => {
  const dir = mkdtempSync(join(tmpdir(), "hook-"));
  try {
    const envFile = join(dir, "env.sh");
    const tricky = "a'b \"c\" $HOME `x`";
    const env = { PATH: process.env.PATH, HOME: dir, CLAUDE_ENV_FILE: envFile, CLAUDE_PLUGIN_ROOT: APP, CLAUDE_PLUGIN_DATA: join(dir, "data"), CLAUDE_PLUGIN_OPTION_LANGUAGE: "de", CLAUDE_PLUGIN_OPTION_WORKSPACE: join(dir, "ws"), CLAUDE_PLUGIN_OPTION_OPENAIAPIKEY: tricky, CLAUDE_PLUGIN_OPTION_REBRICKABLEAPIKEY: "" };
    const run = spawnSync(HOOK, { encoding: "utf8", env });
    assert.equal(run.status, 0);
    const message = JSON.parse(run.stdout);
    assert.match(message.systemMessage, /^Brickineer setup is incomplete: chromium, bricknet, workspace\. Ask Claude to set up Brickineer, or run `brickineer doctor` for details\.$/);
    assert.equal(message.hookSpecificOutput.additionalContext, message.systemMessage);
    const read = spawnSync("sh", ["-c", `. "${envFile}"; printf '%s\\n%s\\n%s\\n%s' "$CLAUDE_PLUGIN_DATA" "$CLAUDE_PLUGIN_OPTION_LANGUAGE" "$CLAUDE_PLUGIN_OPTION_OPENAIAPIKEY" "\${CLAUDE_PLUGIN_OPTION_REBRICKABLEAPIKEY-unset}"`], { encoding: "utf8", env: { PATH: process.env.PATH } });
    assert.deepEqual(read.stdout.split("\n"), [join(dir, "data"), "de", tricky, "unset"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the file the hook writes the keys into is readable by its owner alone, whether it was there or not", () => {
  const dir = mkdtempSync(join(tmpdir(), "hook-"));
  try {
    for (const there of [false, true]) {
      const envFile = join(dir, `env-${there}.sh`);
      if (there) writeFileSync(envFile, "export KEPT=1\n", { mode: 0o644 });
      const run = spawnSync("sh", ["-c", `umask 022; exec "${HOOK}"`], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: dir, CLAUDE_ENV_FILE: envFile, CLAUDE_PLUGIN_ROOT: APP, CLAUDE_PLUGIN_DATA: join(dir, "data"), CLAUDE_PLUGIN_OPTION_OPENAIAPIKEY: "sk-test" } });
      assert.equal(run.status, 0, run.stderr);
      const text = readFileSync(envFile, "utf8");
      assert.match(text, /^export CLAUDE_PLUGIN_OPTION_OPENAIAPIKEY='sk-test'$/m);
      assert.equal(text.startsWith("export KEPT=1\n"), there);
      assert.equal((statSync(envFile).mode & 0o777).toString(8), "600", there ? "a file that was there" : "a new file");
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("no key is in the hook's file before the file is its owner's alone", () => {
  const dir = mkdtempSync(join(tmpdir(), "hook-"));
  try {
    const [bin, envFile, seen] = [join(dir, "bin"), join(dir, "env.sh"), join(dir, "seen")];
    mkdirSync(bin);
    // A chmod that keeps what the file holds when its mode is set.
    writeFileSync(join(bin, "chmod"), `#!/bin/sh\ncat "$2" >> "${seen}"\n`, { mode: 0o755 });
    const run = spawnSync(HOOK, { encoding: "utf8", env: { PATH: `${bin}:${process.env.PATH}`, HOME: dir, CLAUDE_ENV_FILE: envFile, CLAUDE_PLUGIN_ROOT: APP, CLAUDE_PLUGIN_DATA: join(dir, "data"), CLAUDE_PLUGIN_OPTION_OPENAIAPIKEY: "sk-test" } });
    assert.equal(run.status, 0, run.stderr);
    assert.match(readFileSync(envFile, "utf8"), /sk-test/);
    assert.equal(readFileSync(seen, "utf8"), "");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("without options the hook hands over the manifest's workspace, unless an init has recorded one", () => {
  const dir = mkdtempSync(join(tmpdir(), "hook-"));
  try {
    const data = join(dir, "data");
    const envFile = join(dir, "env.sh");
    const exported = (): string => {
      writeFileSync(envFile, "");
      const hook = spawnSync(HOOK, { encoding: "utf8", env: { PATH: process.env.PATH, HOME: dir, CLAUDE_ENV_FILE: envFile, CLAUDE_PLUGIN_ROOT: APP, CLAUDE_PLUGIN_DATA: data } });
      assert.match(JSON.parse(hook.stdout).systemMessage, /^Brickineer setup is incomplete: .*workspace\./);
      return spawnSync("sh", ["-c", `. "${envFile}"; printf '%s' "\${CLAUDE_PLUGIN_OPTION_WORKSPACE-unset}"`], { encoding: "utf8", env: { PATH: process.env.PATH } }).stdout;
    };
    assert.equal(manifest.userConfig.workspace.default, "~/my-brickineer", "a clone of the repository in the home folder is ~/brickineer");
    assert.equal(exported(), manifest.userConfig.workspace.default);
    mkdirSync(data, { recursive: true });
    writeFileSync(join(data, "settings.local.json"), "{}");
    assert.equal(exported(), manifest.userConfig.workspace.default);
    writeFileSync(join(data, "settings.local.json"), JSON.stringify({ workspace: join(dir, "brickineer") }));
    assert.equal(exported(), "unset");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a Node older than package.json asks for, and none at all, are said in one line by the command and by the hook", () => {
  const dir = mkdtempSync(join(tmpdir(), "hook-"));
  try {
    const bin = join(dir, "bin");
    mkdirSync(bin);
    for (const tool of ["dirname", "readlink"]) symlinkSync(spawnSync("sh", ["-c", `command -v ${tool}`], { encoding: "utf8" }).stdout.trim(), join(bin, tool));
    const env = { PATH: bin, HOME: dir };
    const said = (message: string): void => {
      const run = spawnSync(join(APP, "bin/brickineer"), ["workspace"], { encoding: "utf8", env });
      assert.deepEqual([run.status, run.stdout, run.stderr], [1, `${message}\n`, ""]);
      const hook = spawnSync(HOOK, { encoding: "utf8", env });
      assert.deepEqual([hook.status, JSON.parse(hook.stdout).systemMessage], [0, message]);
    };
    const { engines } = json("package.json");
    const needs = `Brickineer needs Node ${engines.node.replace(">=", "")} or newer`;
    const from = "Install it from nodejs.org, on Windows inside WSL.";
    said(`${needs}, which is not installed. ${from}`);
    const installed = (version: string): void => writeFileSync(join(bin, "node"), `#!/bin/sh\nif [ "$1" = --version ]; then echo ${version}; else echo "node $1"; fi\n`, { mode: 0o755 });
    for (const version of ["v18.19.1", "v23.11.0"]) {
      installed(version);
      said(`${needs}, this is ${version}. ${from}`);
    }
    for (const version of ["v24.0.0", "v100.1.0"]) {
      installed(version);
      assert.equal(spawnSync(join(APP, "bin/brickineer"), ["workspace"], { encoding: "utf8", env }).stdout, `node ${join(APP, "bin/brickineer.ts")}\n`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// An app folder with the launcher and two files for it to run, each of which prints its name.
function launcherIn(dir: string): (args: string[], env?: NodeJS.ProcessEnv) => unknown[] {
  mkdirSync(join(dir, "bin"));
  mkdirSync(join(dir, "entry"));
  copyFileSync(join(APP, "bin/brickineer"), join(dir, "bin/brickineer"));
  for (const file of ["bin/brickineer.ts", "entry/doctor.ts"]) writeFileSync(join(dir, file), `console.log("${file} runs");\n`);
  return (args, env = {}) => {
    const { status, stdout, stderr } = spawnSync(join(dir, "bin/brickineer"), args, { encoding: "utf8", env: { PATH: process.env.PATH, ...env } });
    return [status, stdout, stderr];
  };
}

test("node keeps the compiled files in the data folder of the plugin or of the checkout, and a command runs without them", () => {
  const dir = mkdtempSync(join(tmpdir(), "launcher-"));
  try {
    const run = launcherIn(dir);
    const kept = (folder: string): number => readdirSync(join(folder, "data/compile-cache"), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).length;
    const ran = [0, "entry/doctor.ts runs\n", ""];
    assert.deepEqual(run(["doctor"]), ran);
    assert.ok(kept(dir) > 0, "a checkout keeps none");
    const plugin = join(dir, "plugin");
    assert.deepEqual(run(["doctor"], { CLAUDE_PLUGIN_DATA: plugin }), ran);
    assert.ok(kept(plugin) > 0, "the plugin keeps none");
    const barred = join(dir, "barred");
    mkdirSync(barred);
    writeFileSync(join(barred, "data"), "");
    assert.deepEqual(run(["doctor"], { CLAUDE_PLUGIN_DATA: barred }), ran);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("before the packages are installed every command but doctor says so in one line", () => {
  const dir = mkdtempSync(join(tmpdir(), "launcher-"));
  try {
    const run = launcherIn(dir);
    for (const args of [[], ["workspace"], ["check", "crane"]]) assert.deepEqual(run(args), [1, "Brickineer is not set up yet, or was updated: run brickineer doctor --fix.\n", ""]);
    assert.deepEqual(run(["doctor"]), [0, "entry/doctor.ts runs\n", ""]);
    mkdirSync(join(dir, "node_modules/@brickineer"), { recursive: true });
    symlinkSync(join(APP, "engine"), join(dir, "node_modules/@brickineer/engine"), "dir");
    assert.deepEqual(run(["workspace"]), [0, "bin/brickineer.ts runs\n", ""]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("in a checkout the hook puts bin/ on PATH, so the skills run brickineer", () => {
  const dir = mkdtempSync(join(tmpdir(), "hook-"));
  try {
    const envFile = join(dir, "env.sh");
    spawnSync(HOOK, { encoding: "utf8", env: { PATH: process.env.PATH, CLAUDE_ENV_FILE: envFile, CLAUDE_PLUGIN_DATA: dir, CLAUDE_PLUGIN_OPTION_WORKSPACE: join(dir, "none") } });
    const read = spawnSync("sh", ["-c", `. "${envFile}"; command -v brickineer`], { encoding: "utf8", env: { PATH: "/usr/bin:/bin" } });
    assert.equal(read.stdout.trim(), join(APP, "bin/brickineer"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
