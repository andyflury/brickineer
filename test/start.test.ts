// What a test run starts with: which downloads it finds, and what it does without them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { APP } from "../engine/src/paths.ts";
import { filesUnder, within } from "./fixtures/ldraw.ts";

// Prints what an expression gives in a process that starts as a test file's does, with `env` over this one's environment.
const started = (expression: string, env: NodeJS.ProcessEnv) =>
  spawnSync(process.execPath, ["--import", "./test/fixtures/workspace.ts", "--input-type=module", "-e", `console.log(${expression});`], { cwd: APP, encoding: "utf8", env: { ...process.env, ...env } });
const DATA = '(await import("./engine/src/paths.ts")).DATA';
const NO_GEOMETRY = '(await import("./test/fixtures/workspace.ts")).NO_GEOMETRY';
const NO_CHROMIUM = '(await import("./test/fixtures/chromium.ts")).NO_CHROMIUM';

test("without the LDraw files a test is skipped with the command that gets them, and with a broken file it fails", () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-start-"));
  const ownData = { CLAUDE_PLUGIN_DATA: dir, BRICKINEER_TEST_DATA: dir };
  try {
    const none = started(NO_GEOMETRY, ownData);
    assert.equal(none.status, 0, none.stderr);
    assert.match(none.stdout, /^no LDraw files of the fixture catalog; get them with CLAUDE_PLUGIN_OPTION_WORKSPACE=\$PWD\/test\/fixtures\/workspace node bin\/brickineer\.ts catalog build --snapshot \S+\n$/);
    mkdirSync(join(dir, "data/library/geometry"), { recursive: true });
    writeFileSync(join(dir, "data/library/geometry/1.json.gz"), "broken");
    const broken = started(NO_GEOMETRY, ownData);
    assert.notEqual(broken.status, 0);
    assert.match(broken.stderr, /the geometry file of catalog snapshot 1: /);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("without Chromium a test is skipped with the command that gets it, and with one that does not start it is not", () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-start-"));
  const browsers = { PLAYWRIGHT_BROWSERS_PATH: dir };
  try {
    const none = started(NO_CHROMIUM, browsers);
    assert.deepEqual([none.status, none.stdout], [0, "no Chromium for playwright-core; get it with npx playwright-core install chromium\n"], none.stderr);
    const path = started('await (await import("playwright-core")).chromium.launch().catch((e) => /Executable doesn\'t exist at (\\S+)/.exec(e.message)[1])', browsers).stdout.trim();
    assert.ok(path.startsWith(dir), path);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    const broken = started(NO_CHROMIUM, browsers);
    assert.deepEqual([broken.status, broken.stdout], [0, "false\n"], broken.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a data folder the environment names is not the tests' own, and stays as it is", () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-start-"));
  try {
    mkdirSync(join(dir, "data/shapes"), { recursive: true });
    writeFileSync(join(dir, "data/shapes/kept.json"), "{}");
    const foreign = started(DATA, { CLAUDE_PLUGIN_DATA: dir });
    assert.equal(foreign.status, 0, foreign.stderr);
    assert.equal(within(foreign.stdout.trim(), dir), false, foreign.stdout);
    assert.deepEqual(filesUnder(dir), ["data/shapes/kept.json"]);
    assert.equal(started(DATA, {}).stdout.trim(), join(process.env.CLAUDE_PLUGIN_DATA!, "data"), "a process a test starts has the test's");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
