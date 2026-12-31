// library.ldraw.org in memory, and what a test does with a folder of downloads.
import assert from "node:assert/strict";
import { existsSync, readdirSync, realpathSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { APP, DATA } from "../../engine/src/paths.ts";

const OFFICIAL = "https://library.ldraw.org/library/official/";

// A file `text` gives answers 200 as plain text, any other address 404 with a web page. `first` holds the answers to the first requests of an address, in order. `asked` lists each request as it was sent, without the part every address shares.
export function ldrawServer(text: (key: string) => string | null, first: Record<string, (() => Response)[]> = {}): { fetch: typeof fetch; asked: string[] } {
  const asked: string[] = [];
  const answer = (status: number, type: string, body: string): Response => new Response(new Uint8Array(Buffer.from(body, "latin1")), { status, headers: { "content-type": type, "x-ratelimit-limit": "60" } });
  const fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    assert.ok(url.startsWith(OFFICIAL), `asked for ${url}`);
    const key = url.slice(OFFICIAL.length);
    asked.push(key);
    const next = first[key]?.shift();
    if (next !== undefined) return next();
    const found = text(key);
    return found === null ? answer(404, "text/html; charset=UTF-8", "<!DOCTYPE html><title>Not Found</title>") : answer(200, "text/plain; charset=UTF-8", found);
  }) as typeof globalThis.fetch;
  return { fetch, asked };
}

const real = (path: string): string => (existsSync(path) ? realpathSync(path) : join(real(dirname(path)), basename(path)));
// Whether a path, there or not yet, is the folder or lies in it, links followed.
export const within = (path: string, folder: string): boolean => !/^\.\.(?:\/|$)/.test(relative(real(folder), real(path)));

// The folder a test stores in, refused before anything is written when it is the app's data folder or lies in it. A test passes every folder it stores downloads in through here.
export function ownFolder(dir: string): string {
  for (const data of [DATA, join(APP, "data")]) assert.ok(!within(dir, data), `${dir} is in the app's data folder ${data}`);
  return dir;
}

// Every file under a folder, by its path from there, sorted.
export const filesUnder = (dir: string): string[] =>
  existsSync(dir) ? readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => !e.isDirectory()).map((e) => relative(dir, join(e.parentPath, e.name))).sort() : [];
