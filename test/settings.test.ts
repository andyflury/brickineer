import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { requestImage } from "../engine/src/concept/image.ts";
import { partByLdraw } from "../engine/src/inventory/sets.ts";
import { libraryGet } from "../engine/src/library/client.ts";
import { APP } from "../engine/src/paths.ts";
import { loadSettings } from "../engine/src/settings.ts";
import { FIXTURE_WORKSPACE } from "./fixtures/workspace.ts";

test("the settings load with the fixture workspace", () => {
  assert.ok(["de", "en"].includes(loadSettings(FIXTURE_WORKSPACE.dir).language));
});

test("the workspace's settings.json overrides the default language, settings.local.json adds the secrets, and a bad language fails", () => {
  const dir = mkdtempSync(join(tmpdir(), "settings-"));
  const local = join(dir, "local");
  const ws = join(dir, "ws");
  mkdirSync(local);
  mkdirSync(ws);
  try {
    assert.deepEqual(loadSettings(null, local, {}), { language: "en" });
    assert.deepEqual(loadSettings(ws, local, {}), { language: "en" });
    writeFileSync(join(ws, "settings.json"), JSON.stringify({ language: "de", rebrickablePartList: "42" }));
    assert.deepEqual(loadSettings(ws, local, {}), { language: "de", rebrickablePartList: "42" });
    writeFileSync(join(local, "settings.local.json"), JSON.stringify({ workspace: ws, openaiApiKey: "k" }));
    assert.deepEqual(loadSettings(ws, local, {}), { language: "de", rebrickablePartList: "42", workspace: ws, openaiApiKey: "k" });
    writeFileSync(join(ws, "settings.json"), JSON.stringify({ language: "fr" }));
    assert.throws(() => loadSettings(ws, local, {}), (e: Error) => e.message === `${join(ws, "settings.json")}: language must be one of de, en, not "fr"`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the default language is English as the plugin's option is, and a workspace keeps its own", () => {
  const dir = mkdtempSync(join(tmpdir(), "settings-"));
  try {
    const manifest = JSON.parse(readFileSync(join(APP, ".claude-plugin/plugin.json"), "utf8"));
    assert.equal(loadSettings(null, dir, {}).language, "en");
    assert.equal(manifest.userConfig.language.default, "en");
    writeFileSync(join(dir, "settings.json"), JSON.stringify({ language: "de" }));
    for (const env of [{}, { CLAUDE_PLUGIN_OPTION_LANGUAGE: "en" }]) assert.equal(loadSettings(dir, dir, env).language, "de");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a key in the wrong settings file is an error naming that file", () => {
  const dir = mkdtempSync(join(tmpdir(), "settings-"));
  const local = join(dir, "local");
  const ws = join(dir, "ws");
  mkdirSync(local);
  mkdirSync(ws);
  try {
    writeFileSync(join(ws, "settings.json"), JSON.stringify({ brickowlApiKey: "secret" }));
    assert.throws(() => loadSettings(ws, local, {}), (e: Error) => e.message.startsWith(`${join(ws, "settings.json")}: brickowlApiKey is not a setting of this file`));
    writeFileSync(join(ws, "settings.json"), "{}");
    writeFileSync(join(local, "settings.local.json"), JSON.stringify({ libraryArtifact: "https://example.com" }));
    assert.throws(() => loadSettings(ws, local, {}), (e: Error) => e.message.startsWith(`${join(local, "settings.local.json")}: libraryArtifact is not a setting of this file`));
    writeFileSync(join(local, "settings.local.json"), JSON.stringify({ workspace: 1 }));
    assert.throws(() => loadSettings(ws, local, {}), /workspace must be a string/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a settings file that is not JSON is an error with its path and the place, never with what it holds", () => {
  const dir = mkdtempSync(join(tmpdir(), "settings-"));
  try {
    const file = join(dir, "settings.local.json");
    for (const [text, message] of [
      ['{\n  "openaiApiKey": sk-FAKE-1234567890\n}', `${file} is not valid JSON`],
      ['{"workspace": "/x",\n}', `${file} is not valid JSON: line 2 column 1`],
    ]) {
      writeFileSync(file, text);
      assert.throws(() => loadSettings(null, dir, {}), (e: Error) => {
        assert.deepEqual([e.message, e.cause], [message, undefined]);
        assert.doesNotMatch(e.stack!, /sk-|FAKE/);
        return true;
      });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("libraryWriteKey is read from settings.local.json alone, never from a plugin option or a workspace's settings.json", () => {
  const dir = mkdtempSync(join(tmpdir(), "settings-"));
  const local = join(dir, "local");
  const ws = join(dir, "ws");
  mkdirSync(local);
  mkdirSync(ws);
  try {
    writeFileSync(join(local, "settings.local.json"), JSON.stringify({ libraryWriteKey: "file" }));
    assert.equal(loadSettings(null, local, { CLAUDE_PLUGIN_OPTION_LIBRARYWRITEKEY: "option" }).libraryWriteKey, "file");
    writeFileSync(join(local, "settings.local.json"), "{}");
    assert.equal(loadSettings(null, local, { CLAUDE_PLUGIN_OPTION_LIBRARYWRITEKEY: "option" }).libraryWriteKey, undefined);
    writeFileSync(join(ws, "settings.json"), JSON.stringify({ libraryWriteKey: "workspace" }));
    assert.throws(() => loadSettings(ws, local, {}), (e: Error) => e.message.startsWith(`${join(ws, "settings.json")}: libraryWriteKey is not a setting of this file`));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("plugin options override the files that hold the same keys: language the default, workspace and keys settings.local.json", () => {
  const dir = mkdtempSync(join(tmpdir(), "settings-"));
  const local = join(dir, "local");
  const ws = join(dir, "ws");
  for (const d of [local, ws]) mkdirSync(d);
  try {
    writeFileSync(join(local, "settings.local.json"), JSON.stringify({ workspace: "/from/file", openaiApiKey: "file", rebrickableApiKey: "file" }));
    const env = { CLAUDE_PLUGIN_OPTION_LANGUAGE: "de", CLAUDE_PLUGIN_OPTION_WORKSPACE: ws, CLAUDE_PLUGIN_OPTION_OPENAIAPIKEY: "option", CLAUDE_PLUGIN_OPTION_REBRICKABLEAPIKEY: "" };
    assert.deepEqual(loadSettings(null, local, env), { language: "de", workspace: ws, openaiApiKey: "option", rebrickableApiKey: "file" });
    writeFileSync(join(ws, "settings.json"), JSON.stringify({ language: "en" }));
    assert.equal(loadSettings(ws, local, env).language, "en");
    assert.throws(() => loadSettings(null, local, { CLAUDE_PLUGIN_OPTION_LANGUAGE: "fr" }), /language must be one of de, en/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a key nothing reads any more is accepted in settings.local.json and is in no settings, and an unknown one is refused", () => {
  const dir = mkdtempSync(join(tmpdir(), "settings-"));
  try {
    const load = (local: Record<string, unknown>) => {
      writeFileSync(join(dir, "settings.local.json"), JSON.stringify(local));
      return loadSettings(null, dir, { CLAUDE_PLUGIN_OPTION_BRICKOWLAPIKEY: "option" });
    };
    assert.deepEqual(load({ brickowlApiKey: "file", openaiApiKey: "file" }), { language: "en", openaiApiKey: "file" });
    assert.throws(() => load({ brickowlApiKey: "file", brickowlKey: "FAKE" }), (e: Error) => /: brickowlKey is not a setting of this file; it takes workspace, rebrickableApiKey, openaiApiKey, /.test(e.message) && !e.message.includes("FAKE"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a key that no header can carry is refused by its name, and nothing is sent or tried again", async () => {
  let [sent, waits] = [0, 0];
  // As the real one, it takes no header with a line break or a character beyond Latin-1, and its error shows the value.
  const fetch = (async (_: unknown, init?: RequestInit) => {
    new Headers(init?.headers);
    sent += 1;
    return Response.json({});
  }) as typeof globalThis.fetch;
  const sleep = async (): Promise<void> => void (waits += 1);
  const uses: Record<string, (key: string) => unknown> = {
    rebrickableApiKey: (key) => partByLdraw("3001", { apiKey: key, fetch, sleep }),
    libraryWriteKey: (key) => libraryGet({ site: "http://library.test", fetch, key: { setting: "libraryWriteKey", value: key } }, "/api/catalog/latest"),
    openaiApiKey: async (key) => {
      const answer = await requestImage("a crane", [], key, fetch);
      if (!answer.ok) throw new Error(answer.message);
    },
  };
  for (const [name, use] of Object.entries(uses)) for (const key of ["FAKE\nSECOND", "FAKE SECOND", "FAKE–SECOND", "FAKESECOND\n"]) {
    await assert.rejects(async () => use(key), (e: Error) => (e.message.startsWith(`${name} holds `) && !/FAKE|SECOND/.test(e.message)) || assert.fail(`${name}: ${e.message}`), name);
  }
  assert.deepEqual([sent, waits], [0, 0]);
});
