// Gets the LDraw files that a snapshot's geometry file lacks from library.ldraw.org, one by one, and keeps them in a folder beside the geometry files. The only code that asks for a part's file by its name there. What the server sends is untrusted: read as text, never executed.
import { join } from "node:path";
import { absentKeys, MAX_TEXT, writeWhole } from "./geometry-file.ts";
import type { GeometryStore, PartSources } from "./geometry-file.ts";
import { keysOf, Library, normalise, refOf } from "./ldraw.ts";
import type { LdrawFile } from "./ldraw.ts";
import { afterFailure, sleep } from "../library/retry.ts";
import type { RetryLimits } from "../library/retry.ts";

const HOST = "library.ldraw.org";
const RETRY: RetryLimits = { retries: 2, first: 2, most: 120, limited: 60 }; // of one file
const TIMEOUT_MS = 30_000; // of one request
const PROGRESS = 25; // files between two lines of progress

export interface LdrawIo {
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
}

export const ldrawIo = (): LdrawIo => ({ fetch, sleep });

export interface Completion {
  sources: PartSources; // those given, with the fetched files in their `library`
  fetched: string[]; // keys
  absent: string[]; // refs that answered 404, now or before, or have no LDraw file name
  failed: { file: string; why: string } | null; // the ref and the reason that ended the fetching
}

// The files a part outside a snapshot may be in LDraw, in the order they count: that of its own number, and when LDraw has none, that of the first part its number names in the keywords.
export function candidates(id: string, sources: PartSources): string[] {
  const key = id.toLowerCase();
  const named = Object.hasOwn(sources.keywords, key) ? sources.keywords[key].slice(0, 1) : [];
  return [key, ...named].map((name) => normalise(`${name}.dat`));
}

const reasonOf = (e: unknown): string => (e instanceof Error ? `${e.message}${e.cause instanceof Error ? `: ${e.cause.message}` : ""}` : String(e));

// Why `ask` did not get a file.
export class NotFetched extends Error {}

// The bytes of an answer. It stops reading one that is longer than `most`.
export async function bytesOf(res: Response, most: number): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    size += chunk.length;
    if (size > most) throw new NotFetched(`${HOST} sent more than ${most} bytes`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// The bytes of an answer that is an LDraw file.
export async function ldrawOf(res: Response, most: number): Promise<Buffer> {
  const bytes = await bytesOf(res, most);
  if (bytes[0] !== 0x30) throw new NotFetched(`${HOST} sent something that is not an LDraw file`); // "0"
  return bytes;
}

// The text of an LDraw file, as latin1.
const textOf = async (res: Response): Promise<string> => (await ldrawOf(res, MAX_TEXT)).toString("latin1");

// What `read` takes from the answer of one address of the site, or null when the site has nothing there. A 429, a 5xx and a lost connection are tried again; every other failure is final.
export async function ask<T>(path: string, io: LdrawIo, read: (res: Response) => Promise<T>, timeoutMs = TIMEOUT_MS): Promise<T | null> {
  for (let tried = 1; ; tried += 1) {
    let why: string;
    let answer: Response | null = null;
    try {
      const res = await io.fetch(`https://${HOST}/${path}`, { signal: AbortSignal.timeout(timeoutMs) });
      if (res.status === 200) return await read(res);
      await res.body?.cancel();
      if (res.status === 404) return null;
      answer = res;
      why = `${HOST} answered HTTP ${res.status}`;
    } catch (e) {
      if (e instanceof NotFetched) throw e;
      why = `${HOST} could not be reached (${reasonOf(e)})`;
    }
    const next = afterFailure(answer, tried, RETRY);
    if (next.wait === null) throw new NotFetched(next.asked === undefined ? why : `${why} and asks for a wait of ${next.asked} seconds`);
    console.error(`${why}; trying again in ${next.wait} seconds`);
    await io.sleep(next.wait * 1000);
  }
}

// Completes the library with every file that the parts and what they reference lack. `parts` are the numbers and LDraw names of catalog entries, never a name from a family's model; they are looked for as `candidates` says, among the parts alone, and the references are read from LDraw's own files. Each file is stored as it arrives; after a failure nothing more is asked for. What answers 404 is recorded at the end, and a recorded key is not asked for.
export async function completeLibrary(sources: PartSources, parts: string[], io: LdrawIo, store: GeometryStore): Promise<Completion> {
  const texts = new Map<string, string>(); // by key, the fetched files
  const files = new Map<string, LdrawFile>(); // by ref, the same
  const gone = absentKeys(store.absent);
  const recorded = gone.size;
  const absent = new Set<string>();
  let failed: Completion["failed"] = null;

  // How many of the parts have a file to ask for.
  const lacking = (): number => {
    const settled = new Map<string, boolean>();
    const open = (ref: string, isPart: boolean): boolean => keysOf(ref, isPart).some((key) => !gone.has(key));
    const isSettled = (ref: string): boolean => {
      const known = settled.get(ref);
      if (known !== undefined) return known;
      settled.set(ref, true); // until it is known, so that a loop of references ends
      const refs = sources.library.read(ref)?.refs;
      const result = refs === undefined ? !open(ref, false) : refs.every((r) => isSettled(r.file));
      settled.set(ref, result);
      return result;
    };
    return new Set(parts.filter((id) => {
      const first = candidates(id, sources).find((ref) => sources.library.has(ref) || open(ref, true));
      return first !== undefined && !(sources.library.has(first) && isSettled(first));
    })).size;
  };

  let started = false;
  const obtain = async (ref: string, isPart: boolean): Promise<LdrawFile | null> => {
    const here = sources.library.read(ref) ?? files.get(ref);
    if (here) return here;
    for (const key of keysOf(ref, isPart)) {
      if (gone.has(key)) continue;
      if (failed !== null) return null;
      if (!started) console.error(`Fetching LDraw files of ${lacking()} parts from ${HOST}`);
      started = true;
      let text: string | null;
      try {
        text = await ask(`library/official/${key}`, io, textOf);
      } catch (e) {
        if (!(e instanceof NotFetched)) throw e;
        failed = { file: ref, why: e.message };
        return null;
      }
      if (text === null) {
        gone.add(key);
        continue;
      }
      writeWhole(join(store.extra, key), Buffer.from(text, "latin1"));
      texts.set(key, text);
      const file = new Library({ keys: () => [key], text: () => text }).read(ref)!;
      files.set(ref, file);
      if (texts.size % PROGRESS === 0) console.error(`${texts.size} LDraw files fetched`);
      return file;
    }
    absent.add(ref);
    return null;
  };

  const followed = new Set<string>();
  // Gets a part's file and everything it references; false when the file itself is not to be had.
  const follow = async (root: string): Promise<boolean> => {
    const first = await obtain(root, true);
    if (first === null) return false;
    const open = [first];
    followed.add(root);
    for (let file = open.pop(); file !== undefined; file = open.pop()) {
      for (const { file: ref } of file.refs) {
        if (followed.has(ref)) continue;
        followed.add(ref);
        const sub = await obtain(ref, false);
        if (sub !== null) open.push(sub);
      }
    }
    return true;
  };
  for (const id of parts) for (const ref of candidates(id, sources)) if (await follow(ref)) break;
  if (gone.size > recorded) writeWhole(store.absent, `${JSON.stringify([...gone].sort(), null, 1)}\n`);

  const { library } = sources;
  const completed = texts.size === 0 ? library : new Library({ keys: () => [...library.keys(), ...texts.keys()], text: (key) => texts.get(key) ?? library.text(refOf(key))! });
  return { sources: { ...sources, library: completed }, fetched: [...texts.keys()], absent: [...absent], failed };
}
