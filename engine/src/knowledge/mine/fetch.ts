// Fetches the official Technic sets of LDraw's repository of official sets, for maintainers. The only code that asks library.ldraw.org for sets. What the server sends is untrusted: read as text, never executed.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ask, bytesOf, ldrawOf, NotFetched } from "../../catalog/complete.ts";
import type { LdrawIo } from "../../catalog/complete.ts";
import { writeWhole } from "../../catalog/geometry-file.ts";
import { MAX_BYTES } from "../../import/import.ts";
import { byNumber } from "./order.ts";

const SITE = "https://library.ldraw.org/";
const PAUSE_MS = 3000; // between two requests
const TIMEOUT_MS = 120_000; // of one request
const MAX_PAGE = 5_000_000; // bytes
const THEME = /^Technic\b/;
const SET = /^[a-z0-9]+-\d+$/;
const FILE = /^[\w(][\w .,()+&'-]*$/; // a model's file name without its ending
const INDEX = "index.json";

export interface IndexedFile {
  file: string; // below the folder of the index
  url: string;
  authors: string[]; // as the set's page names them
}

export interface IndexedSet {
  set: string; // such as "42083-1"
  name: string;
  year: number;
  files: IndexedFile[];
}

// What `fetchSets` leaves beside the files.
export interface SetIndex {
  sets: IndexedSet[]; // by number
  missing: string[]; // addresses that answered 404, or whose file name is none
}

interface Listed {
  id: string; // the site's own number of the set
  set: string;
  name: string;
  theme: string;
  year: number;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " " };
const plain = (html: string): string =>
  html.replace(/<[^>]*>?/g, " ").replace(/&(?:#(\d+)|(\w+));/g, (all, code?: string, name?: string) => (code ? String.fromCodePoint(Number(code)) : (ENTITIES[name!] ?? all))).replace(/\s+/g, " ").trim();

// The sets on a page of the list, of every theme.
function listed(html: string): Listed[] {
  const [, ...cut] = html.split(/wire:key="[^"]+\.table\.records\.(\d+)"/);
  return cut.flatMap((id, i): Listed[] => {
    if (i % 2 === 1) return [];
    const cells = new Map([...cut[i + 1].matchAll(/\.column\.([a-z_.]+)"([\s\S]*?)(?=wire:key=|$)/g)].map(([, name, cell]) => [name, plain(cell.slice(cell.indexOf(">") + 1))]));
    return [{ id, set: cells.get("number") ?? "", name: cells.get("name") ?? "", theme: cells.get("theme.name") ?? "", year: Number(cells.get("year")) }];
  });
}

// The models on a set's page: each has a picture, beside which its file lies, and an entry that names its author.
function modelsOf(html: string): { url: string; authors: string[] }[] {
  const entries = [...html.matchAll(/<div class="font-bold bg-gray-200 p-2">([^<]*)<\/div>\s*<div class="p-2">\s*<span[^>]*>Author:<\/span>([^<]*)</g)].map(([, name, author]) => ({ name: plain(name), author: plain(author) }));
  const all = [...new Set(entries.map((e) => e.author))];
  const pictures = html.matchAll(/wire:key="model-tile-\d+">([\s\S]*?)<img[^>]*?src="(https:\/\/library\.ldraw\.org\/media\/omr_models\/\d+\/[^"?]+)\.png/g);
  return [...pictures].map(([, name, address]) => {
    const own = entries.filter((e) => e.name === plain(name)).map((e) => e.author);
    return { url: `${plain(address)}.mpd`, authors: own.length > 0 ? [...new Set(own)] : all };
  });
}

// The index in a folder of set files, or null.
export function readIndex(dir: string): SetIndex | null {
  const file = join(dir, INDEX);
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as SetIndex) : null;
}

export interface Fetched {
  sets: number;
  files: number; // in the index
  fetched: number; // of them by this run
  missing: string[];
  stopped: string | null; // why the run ended before the last set
}

// Fetches every model file of every Technic set the repository lists into `dir`, one request at a time, and writes the index. A file that is there is not asked for. A request that fails for good ends the run, which keeps what it has and, of the sets it did not read to their end, what an earlier index says.
export async function fetchSets(io: LdrawIo, dir: string): Promise<Fetched> {
  const index: SetIndex = { sets: [], missing: [] };
  const whole = new Set<string>(); // the sets read to their end
  let asked = 0;
  let fetched = 0;
  const get = async <T>(url: string, read: (res: Response) => Promise<T>): Promise<T | null> => {
    if (asked > 0) await io.sleep(PAUSE_MS);
    asked += 1;
    const answer = await ask(url.slice(SITE.length), io, read, TIMEOUT_MS);
    if (answer === null) index.missing.push(url);
    return answer;
  };
  const page = (url: string): Promise<string | null> => get(url, async (res) => (await bytesOf(res, MAX_PAGE)).toString("utf8"));

  const run = async (): Promise<void> => {
    const found = new Map<string, Listed>(); // by the site's number
    for (let n = 1; ; n += 1) {
      const rows = listed((await page(`${SITE}omr/sets?page=${n}`)) ?? "").filter((r) => !found.has(r.id));
      if (rows.length === 0) break;
      for (const r of rows) found.set(r.id, r);
    }
    if (found.size === 0) throw new NotFetched("the list of sets names none; its pages may have changed");
    const sets = [...found.values()].filter((r) => THEME.test(r.theme) && SET.test(r.set)).sort((a, b) => byNumber(a.set, b.set));
    for (const { id, set, name, year } of sets) {
      const html = await page(`${SITE}omr/sets/${id}`);
      if (html === null) continue;
      const own: IndexedSet = { set, name, year, files: [] };
      index.sets.push(own);
      for (const { url, authors } of modelsOf(html)) {
        const model = decodeURIComponent(url.slice(url.lastIndexOf("/") + 1, -".mpd".length));
        const file = `${set}/${model}.mpd`;
        if (!FILE.test(model)) {
          index.missing.push(url);
          continue;
        }
        if (!existsSync(join(dir, file))) {
          const bytes = await get(url, (res) => ldrawOf(res, MAX_BYTES));
          if (bytes === null) continue;
          writeWhole(join(dir, file), bytes);
          fetched += 1;
        }
        own.files.push({ file, url, authors });
      }
      whole.add(set);
    }
  };
  let stopped: string | null = null;
  try {
    await run();
  } catch (e) {
    if (!(e instanceof NotFetched)) throw e;
    stopped = e.message;
    const earlier = (readIndex(dir)?.sets ?? []).filter((s) => !whole.has(s.set));
    index.sets = [...index.sets.filter((s) => !earlier.some((e) => e.set === s.set)), ...earlier];
  }
  writeWhole(join(dir, INDEX), `${JSON.stringify(index, null, 1)}\n`);
  return { sets: index.sets.length, files: index.sets.reduce((n, s) => n + s.files.length, 0), fetched, missing: index.missing, stopped };
}
