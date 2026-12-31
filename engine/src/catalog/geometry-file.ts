// The geometry file of a catalog snapshot, gzipped JSON: every LDraw file the snapshot's parts need, the colour table, the LDCad shadow library, the BrickLink ids in LDraw's keywords and the licence texts.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { isRecord } from "../fields.ts";
import { DATA } from "../paths.ts";
import { COLOURS, folderSource, keysOf, LDRAW_FILE, Library, normalise, refOf } from "./ldraw.ts";
import type { LdrawSource } from "./ldraw.ts";

export const GEOMETRY_ROOT = join(DATA, "library/geometry"); // holds <version>.json.gz, as the library sends it, and what storeOf names
export const LDRAW_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const MAX_UNPACKED = 256 * 1024 * 1024; // bytes
const MAX_ENTRIES = 100_000; // files of a library, keywords
export const MAX_TEXT = 5_000_000; // characters, one per byte of an LDraw file

export interface GeometryFile {
  snapshot: number;
  ldrawRelease: string; // such as "2026-10": the newest UPDATE any part file of the library names
  shadowCommit: string; // of the LDCad shadow library
  ldraw: Record<string, string>; // by key, the file's text, read and written as latin1
  shadow: Record<string, string>; // the same for the shadow library, all of it
  keywords: Record<string, string[]>; // BrickLink id in lower case to LDraw part names
  notices: Record<string, string>; // licence texts by file name
}

// What a catalog is built from beside the inventory, the snapshot and BrickNet.
export interface PartSources {
  library: Library; // the geometry file and the files fetched singly; where both have a file, the geometry file's
  known: Library; // the geometry file alone, on which the library's parts are mapped
  shadow: Library;
  keywords: Record<string, string[]>;
  ldrawRelease: string;
  shadowCommit: string;
}

const sorted = <T>(record: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(record).sort(([a], [b]) => (a < b ? -1 : 1)));

// The same content gives the same bytes, whatever the order of its records.
export function packGeometry(g: GeometryFile): Buffer {
  const { snapshot, ldrawRelease, shadowCommit } = g;
  return gzipSync(JSON.stringify({ snapshot, ldrawRelease, shadowCommit, ldraw: sorted(g.ldraw), shadow: sorted(g.shadow), keywords: sorted(g.keywords), notices: sorted(g.notices) }), { level: 9 });
}

// The geometry file of that snapshot, checked field by field: untrusted. Fields this app does not know are left out.
export function parseGeometry(bytes: Uint8Array, version: number): GeometryFile {
  const fail = (what: string): never => {
    throw new Error(`the geometry file of catalog snapshot ${version}: ${what}`);
  };
  const text = (value: unknown, where: string): string => (typeof value === "string" && value.length <= MAX_TEXT ? value : fail(`${where} must be text of at most ${MAX_TEXT} characters`));
  let json: unknown;
  try {
    json = JSON.parse(gunzipSync(bytes, { maxOutputLength: MAX_UNPACKED }).toString("utf8"));
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }
  if (!isRecord(json)) return fail("must be an object");
  const g = json;
  if (g.snapshot !== version) fail(`snapshot: must be ${version}, not ${JSON.stringify(g.snapshot)}`);
  const record = <T>(field: keyof GeometryFile, name: (key: string) => boolean, entry: (value: unknown, where: string) => T): Record<string, T> => {
    const value = g[field];
    if (!isRecord(value)) return fail(`${field}: must be an object`);
    const entries = Object.entries(value);
    if (entries.length > MAX_ENTRIES) fail(`${field}: more than ${MAX_ENTRIES} entries`);
    return Object.fromEntries(entries.map(([key, v]) => {
      const where = `${field}: ${JSON.stringify(key.slice(0, 100))}`;
      if (!name(key)) fail(`${where} is not a well-formed name`);
      return [key, entry(v, where)];
    }));
  };
  const isFile = (key: string): boolean => key === COLOURS || LDRAW_FILE.test(key);
  const isId = (id: unknown): id is string => typeof id === "string" && LDRAW_ID.test(id);
  return {
    snapshot: version,
    ldrawRelease: text(g.ldrawRelease, "ldrawRelease:"),
    shadowCommit: text(g.shadowCommit, "shadowCommit:"),
    ldraw: record("ldraw", isFile, text),
    shadow: record("shadow", isFile, text),
    keywords: record("keywords", isId, (v, where) => (Array.isArray(v) && v.every(isId) ? v : fail(`${where} must be a list of LDraw part names`))),
    notices: record("notices", () => true, text),
  };
}

// Whatever stores is given its folder; only reading falls back to the app's.
export const geometryPath = (version: number, root: string): string => join(root, `${version}.json.gz`);

// Where the files that a geometry file lacks are kept.
export interface GeometryStore {
  extra: string; // the folder of the LDraw files fetched singly, extra/parts/ and extra/p/, shared by all versions
  absent: string; // the version's record of the keys LDraw does not have
}
export const storeOf = (version: number, root: string): GeometryStore => ({ extra: join(root, "extra"), absent: join(root, `${version}.absent.json`) });

// The keys in a record of what LDraw does not have. An entry without the form of an LDraw file name is passed over, and a record that is missing or cannot be read holds none.
export function absentKeys(file: string): Set<string> {
  let json: unknown = null;
  try {
    json = JSON.parse(readFileSync(file, "utf8"));
  } catch { /* none */ }
  return new Set(Array.isArray(json) ? json.filter((key): key is string => typeof key === "string" && LDRAW_FILE.test(key)) : []);
}

// Writes a file under a temporary name and renames it, so that it is there whole or not at all.
export function writeWhole(file: string, content: string | Uint8Array): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, content);
  renameSync(tmp, file);
}

// Stores the bytes of a geometry file that parseGeometry has read, and returns their path.
export function storeGeometry(version: number, bytes: Uint8Array, root: string): string {
  const file = geometryPath(version, root);
  writeWhole(file, bytes);
  return file;
}

const parsed = new Map<string, GeometryFile>(); // by path

// The stored geometry file of a version, read once per process.
export function readGeometry(version: number, root = GEOMETRY_ROOT): GeometryFile {
  const file = geometryPath(version, root);
  let g = parsed.get(file);
  if (g === undefined) {
    if (!existsSync(file)) throw new Error(`the LDraw files of catalog snapshot ${version} are not on this computer; run brickineer catalog build`);
    parsed.set(file, (g = parseGeometry(readFileSync(file), version)));
  }
  return g;
}

// The sources a catalog built from that version's snapshot reads on this computer.
export const storedSources = (version: number, root = GEOMETRY_ROOT): PartSources => sourcesOf(readGeometry(version, root), storeOf(version, root).extra);

// What is not on this computer of these LDraw parts of a catalog built from that version: the path of its geometry file, or else a key of every single file that the parts and what they reference lack. A file that LDraw is recorded not to have does not count.
export function missingFiles(version: number, ldraw: string[], root = GEOMETRY_ROOT): string[] {
  const file = geometryPath(version, root);
  if (!existsSync(file)) return [file];
  const { library } = storedSources(version, root);
  const gone = absentKeys(storeOf(version, root).absent);
  const seen = new Set<string>();
  const missing: string[] = [];
  const look = (ref: string, isPart: boolean): void => {
    if (seen.has(ref)) return;
    seen.add(ref);
    const refs = library.read(ref)?.refs;
    if (refs === undefined) missing.push(...keysOf(ref, isPart).filter((key) => !gone.has(key)).slice(0, 1));
    else for (const sub of refs) look(sub.file, false);
  };
  for (const part of ldraw) look(normalise(`${part}.dat`), true);
  return missing;
}

const inMemory = (files: Record<string, string>): LdrawSource => ({ keys: () => Object.keys(files), text: (key) => files[key] });

// The libraries of a geometry file and of the files fetched singly into the folder `extra`. A file in `extra` counts only when its name has the form of an LDraw file name and the geometry file holds none of that name in either folder.
export function sourcesOf(g: GeometryFile, extra?: string): PartSources {
  const known = new Library(inMemory(g.ldraw));
  let library = known;
  if (extra !== undefined) {
    const single = folderSource(extra);
    const added = new Set([...single.keys()].filter((key) => LDRAW_FILE.test(key) && !known.has(refOf(key))));
    library = new Library({ keys: () => [...known.keys(), ...added], text: (key) => (added.has(key) ? single.text(key) : g.ldraw[key]) });
  }
  return { library, known, shadow: new Library(inMemory(g.shadow)), keywords: g.keywords, ldrawRelease: g.ldrawRelease, shadowCommit: g.shadowCommit };
}
