// What a refused request to the site tells, how often one is sent, and how long a connection may take.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { libraryBytes, libraryDelete, LibraryError, libraryGet, libraryHas, libraryPost, libraryPostForm, NotJson } from "../engine/src/library/client.ts";
import type { LibraryClient } from "../engine/src/library/client.ts";
import { APP, WORKSPACE_ENV } from "../engine/src/paths.ts";
import { FIXTURE_WORKSPACE } from "./fixtures/workspace.ts";

const answering = (answers: (Response | Error)[]): { client: LibraryClient; urls: string[] } => {
  const urls: string[] = [];
  return { urls, client: { site: "https://site.test", sleep: async () => {}, fetch: async (input) => {
    urls.push(String(input));
    const next = answers.shift()!;
    if (next instanceof Error) throw next;
    return next;
  } } };
};
const failing = (run: Promise<unknown>): Promise<LibraryError> => run.then(() => assert.fail("not refused"), (e: LibraryError) => e);

test("a refusal holds the JSON the site sent and the seconds to wait, each null where there is none", async () => {
  const body = { error: "too many", more: [1] };
  for (const [answer, holds, after, detail] of [
    [new Response(JSON.stringify(body), { status: 409, headers: { "retry-after": "90" } }), body, 90, "too many"],
    [new Response("<h1>gone</h1>", { status: 410 }), null, null, "<h1>gone</h1>"],
    [new Response("[1]", { status: 400, headers: { "retry-after": "Wed, 21 Oct 2026 07:28:00 GMT" } }), [1], null, "[1]"],
  ] as const) {
    const e = await failing(libraryPost(answering([answer]).client, "/api/x", {}));
    assert.ok(e instanceof LibraryError);
    assert.deepEqual([e.body, e.retryAfter, e.detail], [holds, after, detail]);
  }
});

test("a POST, a form and a DELETE are sent once, after a lost connection as after a 503", async () => {
  for (const send of [(c: LibraryClient) => libraryPost(c, "/x", {}), (c: LibraryClient) => libraryPostForm(c, "/x", new FormData()), (c: LibraryClient) => libraryDelete(c, "/x")]) {
    for (const [answer, error] of [[() => new TypeError("fetch failed"), TypeError], [() => new Response("", { status: 503 }), LibraryError]] as const) {
      const { client, urls } = answering([answer(), answer(), answer()]);
      await assert.rejects(send(client), error);
      assert.equal(urls.length, 1);
    }
  }
});

test("library requests time out, report a non-JSON answer and the library's own error", async () => {
  const hanging = ((_: unknown, init?: RequestInit) => new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)))) as typeof fetch;
  await assert.rejects(libraryGet({ site: "https://site.test", fetch: hanging, sleep: async () => {}, timeoutMs: 50 }, "/api/catalog/latest"), /timeout|aborted/i);
  const html = (async () => new Response("<html>gateway</html>", { status: 200 })) as typeof fetch;
  await assert.rejects(libraryGet({ site: "https://site.test", fetch: html }, "/api/catalog/latest"), /\/api\/catalog\/latest: the answer is not JSON/);
  const refused = (async () => new Response(JSON.stringify({ error: "no snapshot" }), { status: 404 })) as typeof fetch;
  await assert.rejects(libraryGet({ site: "https://site.test", fetch: refused }, "/api/catalog/latest"), (e: unknown) => e instanceof LibraryError && e.status === 404 && e.detail === "no snapshot");
  const bytes = await libraryBytes({ site: "https://site.test", fetch: (async () => new Response(new Uint8Array([1, 2, 3]))) as typeof fetch }, "/library/x/picture.png");
  assert.deepEqual([...bytes], [1, 2, 3]);
  const head = (status: number) => (async (_: unknown, init?: RequestInit) => {
    assert.equal(init?.method, "HEAD");
    return new Response(null, { status });
  }) as typeof fetch;
  assert.deepEqual([await libraryHas({ site: "https://site.test", fetch: head(200) }, "/x"), await libraryHas({ site: "https://site.test", fetch: head(404) }, "/x")], [true, false]);
  for (const status of [403, 429, 500]) await assert.rejects(libraryHas({ site: "https://site.test", fetch: head(status), sleep: async () => {} }, "/x"), (e: unknown) => e instanceof LibraryError && e.status === status);
});

test("a library GET and HEAD are tried three times after a 429, a 5xx or a lost connection, any other refusal once", async (t) => {
  t.mock.method(console, "error", () => {});
  const asking = (...answers: (() => Response)[]) => {
    const slept: number[] = [];
    let asked = 0;
    const fetch = (async () => answers[Math.min(asked++, answers.length - 1)]()) as typeof globalThis.fetch;
    return { client: { site: "https://site.test", fetch, sleep: async (ms: number) => void slept.push(ms / 1000) }, told: () => [asked, slept] };
  };
  const status = (code: number, headers = {}) => () => new Response(code === 200 ? "{}" : "", { status: code, headers });
  const lost = (): Response => { throw new TypeError("fetch failed"); };
  const refused = (code: number) => (e: unknown): boolean => e instanceof LibraryError && e.status === code;

  const back = asking(status(503), lost, status(200));
  assert.deepEqual([await libraryGet(back.client, "/x"), back.told()], [{}, [3, [1, 2]]]);
  const named = asking(status(429, { "retry-after": "30" }), status(200));
  assert.deepEqual([await libraryHas(named.client, "/x"), named.told()], [true, [2, [30]]]);
  for (const [answer, error, told] of [
    [status(503), refused(503), [3, [1, 2]]],
    [lost, /fetch failed/, [3, [1, 2]]],
    [status(429, { "retry-after": "31" }), refused(429), [1, []]],
    [status(403), refused(403), [1, []]],
  ] as const) {
    const { client, told: seen } = asking(answer);
    await assert.rejects(libraryBytes(client, "/x"), error);
    assert.deepEqual(seen(), told);
  }
});

test("a path that holds a secret is in no message", async (t) => {
  const printed: string[] = [];
  t.mock.method(console, "error", (line: string) => printed.push(line));
  for (const [last, type] of [[new Response("{}", { status: 404 }), LibraryError], [new Response("no json"), NotJson]] as const) {
    const { client, urls } = answering([new Response("", { status: 503 }), last]);
    const e = await failing(libraryGet(client, "/orders/secret", "/orders/order-1"));
    assert.ok(e instanceof type);
    assert.match(e.message, /order-1/);
    assert.ok(urls.every((u) => u.endsWith("/secret")));
    assert.doesNotMatch(e.message, /secret/);
  }
  assert.equal(printed.length, 2);
  assert.doesNotMatch(printed.join(), /secret/);
});

test("a command and the doctor give a connection 4 seconds by the time they fetch", () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-connect-"));
  try {
    // Loaded before the app: a fetch that prints the time a connection gets and answers 404, and a spawnSync that installs nothing.
    const fakes = join(dir, "fakes.mjs");
    writeFileSync(fakes, `import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { getDefaultAutoSelectFamilyAttemptTimeout } from "node:net";
childProcess.spawnSync = () => ({ status: 0 });
syncBuiltinESMExports();
globalThis.fetch = async (url) => {
  console.log(new URL(url).protocol, getDefaultAutoSelectFamilyAttemptTimeout());
  return new Response("", { status: 404 });
};
`);
    for (const [args, workspace] of [[["library", "fetch", "crane-of-nobody"], FIXTURE_WORKSPACE.dir], [["doctor", "--fix"], join(dir, "none")]] as const) {
      const run = spawnSync(join(APP, "bin/brickineer"), args, { encoding: "utf8", env: { ...process.env, NODE_OPTIONS: `--import=${fakes}`, CLAUDE_PLUGIN_DATA: dir, PLAYWRIGHT_BROWSERS_PATH: dir, [WORKSPACE_ENV]: workspace } });
      assert.deepEqual([run.status, run.stdout], [1, "https: 4000\n"], `${args.join(" ")}: ${run.stderr}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
