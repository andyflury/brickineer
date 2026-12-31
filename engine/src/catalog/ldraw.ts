// LDraw file access. Reads text only; nothing under data/ is ever executed.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";

import type { Mat3, Vec3 } from "../math.ts";

export interface SubfileRef {
  pos: Vec3;
  mat: Mat3;
  file: string;
  colour: number;
}

export interface Face {
  corners: number[]; // nine numbers of a triangle, twelve of a quad
  colour: number;
}

export interface LdrawFile {
  title: string;
  isMovedTo: string | null;
  drawn: (SubfileRef | Face)[]; // its lines of types 1, 3 and 4, in the file's order
  refs: SubfileRef[]; // those of type 1
}

// A ref with slashes for backslashes and in lower case, the form in which refs are compared.
export function normalise(ref: string): string {
  return ref.trim().replace(/\\/g, "/").toLowerCase();
}

// A key names a file with its folder, in lower case: "parts/3648b.dat", "parts/s/3648bs01.dat", "p/stud.dat", "p/48/4-4edge.dat" or COLOURS. A ref is what an LDraw line says: "3648b.dat", "s\3648bs01.dat", "48/4-4edge.dat".
export const LDRAW_FILE = /^(?:parts|p)\/(?:(?:s|8|48)\/)?[a-z0-9][a-z0-9_-]{0,63}\.dat$/; // the form of every key but COLOURS
export const COLOURS = "ldconfig.ldr"; // the colour table

// The normalised ref of a key.
export const refOf = (key: string): string => key.replace(/^(?:parts|p)\//, "");

// The keys under which LDraw may hold the file of a normalised ref, in the order they are asked for; `isPart` says that it is a part's own file. The only place where a name becomes a key, and with it an address and a path: one without the form of an LDraw file name has none.
export function keysOf(ref: string, isPart: boolean): string[] {
  const folders = isPart || ref.startsWith("s/") ? ["parts"] : /^(?:8|48)\//.test(ref) ? ["p"] : ["p", "parts"];
  return folders.map((folder) => `${folder}/${ref}`).filter((key) => LDRAW_FILE.test(key));
}

export interface LdrawSource {
  keys(): Iterable<string>;
  text(key: string): string; // read as latin1; asked for the source's own keys only
}

// The .dat files under a folder's parts/ and p/ and its LDConfig.ldr, each read when it is asked for.
export function folderSource(root: string): LdrawSource {
  const paths = new Map<string, string>();
  const walk = (dir: string, prefix: string): void => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(join(dir, entry.name), `${prefix}${entry.name.toLowerCase()}/`);
      else if (entry.name.toLowerCase().endsWith(".dat")) paths.set(`${prefix}${entry.name.toLowerCase()}`, join(dir, entry.name));
    }
  };
  walk(join(root, "parts"), "parts/");
  walk(join(root, "p"), "p/");
  const colours = join(root, "LDConfig.ldr");
  if (existsSync(colours)) paths.set(COLOURS, colours);
  return { keys: () => paths.keys(), text: (key) => readFileSync(paths.get(key)!, "latin1") };
}

export const titleOf = (lines: string[]): string => (lines[0] ?? "").replace(/^0\s*/, "").trim();

export class Library {
  private readonly source: LdrawSource;
  private readonly index = new Map<string, string>(); // by ref; a name in both folders is the one in p/
  private readonly files = new Map<string, LdrawFile>(); // by key

  constructor(source: LdrawSource) {
    this.source = source;
    for (const key of [...source.keys()].sort()) if (!this.index.has(refOf(key))) this.index.set(refOf(key), key); // "p/" sorts before "parts/"
  }

  // The key of every file `find` can answer, sorted.
  keys(): string[] {
    return [...this.index.values()];
  }

  find(ref: string): string | null {
    return this.index.get(normalise(ref)) ?? null;
  }

  has(ref: string): boolean {
    return this.find(ref) !== null;
  }

  text(ref: string): string | null {
    const key = this.find(ref);
    return key === null ? null : this.source.text(key);
  }

  lines(ref: string): string[] | null {
    const key = this.find(ref);
    return key === null ? null : this.source.text(key).split(/\r?\n/);
  }

  // A file as parsed, once: every call gets the same object, which no caller may change.
  read(ref: string): LdrawFile | null {
    const key = this.find(ref);
    if (key === null) return null;
    const known = this.files.get(key);
    if (known) return known;
    const lines = this.lines(ref)!;
    const title = titleOf(lines);
    const moved = /^~Moved to\s+(\S+)/i.exec(title);
    const drawn: LdrawFile["drawn"] = [];
    for (const line of lines) {
      const t = line.trim().split(/\s+/);
      const colour = Number(t[1]);
      if (t[0] === "3" && t.length >= 11) drawn.push({ corners: t.slice(2, 11).map(Number), colour });
      else if (t[0] === "4" && t.length >= 14) drawn.push({ corners: t.slice(2, 14).map(Number), colour });
      else if (t[0] === "1" && t.length >= 15) {
        const n = t.slice(2, 14).map(Number);
        drawn.push({ pos: [n[0], n[1], n[2]], mat: n.slice(3) as Mat3, file: normalise(t.slice(14).join(" ")), colour });
      }
    }
    const file = { title, isMovedTo: moved ? moved[1] : null, drawn, refs: drawn.filter((d) => "file" in d) };
    this.files.set(key, file);
    return file;
  }
}

interface ColourValue { // both "#RRGGBB"
  value: string;
  edge: string;
}

const tables = new WeakMap<Library, ReadonlyMap<number, ColourValue>>();

// The library's colour table by code, read once.
export function colourTable(library: Library): ReadonlyMap<number, ColourValue> {
  let table = tables.get(library);
  if (table === undefined) {
    const lines = (library.text(COLOURS) ?? "").matchAll(/CODE\s+(\d+)\s+VALUE\s+(#[0-9A-Fa-f]{6})\s+EDGE\s+(#[0-9A-Fa-f]{6})/g);
    tables.set(library, (table = new Map([...lines].map(([, code, value, edge]) => [Number(code), { value, edge }]))));
  }
  return table;
}

// What the library's colour table says of a colour; a code it lacks is an error.
export function colourValue(library: Library, code: number): ColourValue {
  const colour = colourTable(library).get(code);
  if (!colour) throw new Error(`colour ${code} is not in LDConfig.ldr`);
  return colour;
}

// True when the file and every file it references exist, so the part renders with no holes in the tree.
export function geometryComplete(lib: Library, ref: string, seen = new Set<string>()): { ok: boolean; missing: string[] } {
  const key = normalise(ref);
  if (seen.has(key)) return { ok: true, missing: [] };
  seen.add(key);
  const file = lib.read(key);
  if (!file) return { ok: false, missing: [key] };
  const missing: string[] = [];
  for (const child of file.refs) missing.push(...geometryComplete(lib, child.file, seen).missing);
  return { ok: missing.length === 0, missing };
}
