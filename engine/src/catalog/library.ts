// The parts library's catalog snapshots: `catalog build` reads every library part's data from one, downloaded with its geometry file to the data folder and kept there for offline builds; `catalog propose` sends a part for review.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DATA } from "../paths.ts";
import { libraryBytes, libraryGet, libraryPostForm } from "../library/client.ts";
import type { LibraryClient } from "../library/client.ts";
import { SNAPSHOT_CONNECTOR_TYPES } from "./connectors.ts";
import { geometryPath, LDRAW_ID, parseGeometry, readGeometry, storeGeometry, writeWhole } from "./geometry-file.ts";
import { geometryUrl, PART_ID } from "../library/contract.ts";
import type { CatalogInfo, CatalogSnapshot as SnapshotJson } from "../library/contract.ts";
import { atMost, count, fail, finite, isRecord, list, matching, oneOf, optional, orNull, record } from "../fields.ts";
import type { Check } from "../fields.ts";
import type { Vec3 } from "../math.ts";
import type { Connector, ConnectorPatch, PartColours, PartData, Seen } from "./types.ts";

export const CATALOG_ROOT = join(DATA, "library/catalog");
const SUBFILE = /^[a-z0-9][a-z0-9_-]{0,63}\.dat$/i;
const REBRICKABLE_ID = /^[0-9a-z][0-9a-z.-]{0,31}$/i;
const SET_NUMBER = /^[a-z0-9]{1,20}-\d{1,3}$/; // such as "42083-1"
const MAX_TEXT = 2000; // characters
const MAX_SOURCE = 100; // characters of the name of who lists a part's colours

export type LibraryPart = Omit<SnapshotJson["parts"][number], "data"> & { data: PartData };
export type CatalogSnapshot = Omit<SnapshotJson, "parts"> & { parts: LibraryPart[] };

const words = atMost(MAX_TEXT);
const by = oneOf(["person", "agent"]);
const vec3: Check<Vec3> = (v, at) => (Array.isArray(v) && v.length === 3 ? [finite(v[0], at), finite(v[1], at), finite(v[2], at)] : fail(at, "must be three numbers"));
const connectorType = oneOf(SNAPSHOT_CONNECTOR_TYPES);

const connectors = record<ConnectorPatch>({
  remove: optional(list(record({ type: connectorType, near: vec3 }, "left out"))),
  add: optional(list(record<Omit<Connector, "source">>({
    type: connectorType, base: vec3, mid: vec3, axis: vec3, ref: vec3, length: finite, gender: oneOf(["M", "F"]),
    through: (v, at) => (typeof v === "boolean" ? v : fail(at, "must be true or false")), secs: words, group: orNull(words), body: () => undefined,
  }, "left out"))),
}, "left out");

// Pairs of a colour's code and a number of sets, each code once.
const colourCounts: Check<[code: number, sets: number][]> = (v, at) => {
  const pairs = list((c, here): [number, number] => (Array.isArray(c) && c.length === 2 && c.every((n) => Number.isInteger(n) && n >= 0) ? [c[0], c[1]] : fail(here, "must be two whole numbers, a colour's code and its sets")))(v, at);
  const codes = new Set<number>();
  for (const [i, [code]] of pairs.entries()) {
    if (codes.has(code)) fail(`${at}[${i}]`, `names the colour ${code} twice`);
    codes.add(code);
  }
  return pairs;
};

const colours: Check<PartColours> = (v, at) => {
  const source: Check<string> = (s, here) => (typeof s === "string" && s !== "" && s.length <= MAX_SOURCE ? s : fail(here, `must be text of 1 to ${MAX_SOURCE} characters`));
  const own = record<PartColours>({ source, in: colourCounts }, "left out")(v, at);
  if (own.in.length === 0) fail(`${at}.in`, "must name a colour");
  for (const [i, [, sets]] of own.in.entries()) if (sets < 1) fail(`${at}.in[${i}]`, "must count at least one set");
  return own;
};

const seen: Check<Seen> = (v, at) => {
  const own = record<Seen>({ sets: count, of: count, by: list(matching(SET_NUMBER)), joining: count, open: list(record({ type: connectorType, mid: vec3 }, "left out")), colours: optional(colourCounts) }, "left out")(v, at);
  if (own.sets > own.of) fail(`${at}.sets`, `must be at most the ${own.of} of .of`);
  for (const [i, [, sets]] of (own.colours ?? []).entries()) if (sets > own.sets) fail(`${at}.colours[${i}]`, `must count at most the ${own.sets} of .sets`);
  return own;
};

// A part's data from the library, checked field by field: untrusted. Keys this app does not know are left out.
export const parsePartData = record<PartData>({
  connectors: optional(connectors),
  flexible: optional(list(matching(SUBFILE))),
  discrepancies: optional(list(words)),
  review: optional(record({ outcome: oneOf(["ok", "corrected", "flagged"]), note: words, by }, "left out")),
  unverified: optional(list(words)),
  mass: optional(record({ grams: (v, at) => (finite(v, at) > 0 ? finite(v, at) : fail(at, "must be positive")), source: words }, "left out")),
  seen: optional(seen),
  colours: optional(colours),
  equivalentTo: optional(list(matching(PART_ID))),
  mapping: optional(record({ ldraw: (v, at) => (v instanceof Array && v.length === 0 ? fail(at, "must name an LDraw part") : list(matching(LDRAW_ID))(v, at)), method: words, confidence: oneOf(["high", "medium", "low", "none"]), note: words }, "left out")),
  rebrickable: optional(matching(REBRICKABLE_ID)),
}, "left out");

// A part as POST /api/admin/catalog/import takes it.
export type ImportPart = Omit<LibraryPart, "revision"> & { note?: string };

function partFields(p: unknown, where: string, i: number): Omit<LibraryPart, "revision"> {
  if (!isRecord(p)) return fail(`${where} part ${i}`, "must be an object");
  const id = matching(PART_ID)(p.id, `${where} part ${i} id`);
  if (typeof p.name !== "string" || p.name.trim() === "" || p.name.length > 200) return fail(`${where} ${id}`, "name must be 1 to 200 characters");
  const nameDe = p.nameDe ?? null;
  if (nameDe !== null && (typeof nameDe !== "string" || nameDe.length > 200)) return fail(`${where} ${id}`, "nameDe must be text or null");
  return { id, name: p.name, nameDe, by: by(p.by, `${where} ${id} by`), data: parsePartData(p.data, `${where} ${id}`) };
}

// The parts, or an error when an id is there twice.
const once = <T extends { id: string }>(parts: T[], where: string): T[] => {
  const seen = new Set<string>();
  for (const { id } of parts) {
    if (seen.has(id)) fail(where, `${id} twice`);
    seen.add(id);
  }
  return parts;
};

// The parts of a file { parts: [...] } in the shape the library imports.
export function parseImport(value: unknown, where: string): ImportPart[] {
  if (!isRecord(value) || !Array.isArray(value.parts)) return fail(where, "must hold a list of parts");
  return once(value.parts.map((p: unknown, i) => {
    const part = partFields(p, where, i);
    const { note } = p as { note?: unknown };
    return note === undefined ? part : { ...part, note: words(note, `${where} ${part.id} note`) };
  }), where);
}

// A catalog snapshot from the library, checked before anything uses or stores it: untrusted data.
export function parseCatalogSnapshot(value: unknown, version: number): CatalogSnapshot {
  const where = `catalog snapshot ${version}`;
  if (!isRecord(value) || value.version !== version || !Array.isArray(value.parts)) return fail(where, "not a snapshot of that version");
  if (typeof value.createdAt !== "string" || typeof value.licence !== "string") return fail(where, "no createdAt or licence");
  const parts = value.parts.map((p: unknown, i): LibraryPart => {
    const { id, ...fields } = partFields(p, where, i);
    const { revision } = p as { revision?: unknown };
    if (!Number.isInteger(revision) || (revision as number) < 1) fail(`${where} ${id}`, "revision must be a whole number from 1");
    return { id, revision: revision as number, ...fields };
  });
  return { version, createdAt: value.createdAt, licence: value.licence, parts: once(parts, where) };
}

const snapshotFile = (root: string, version: number): string => join(root, `${version}.json`);

// The snapshot of that version in `root`, or null when it is absent or unreadable.
export function downloadedSnapshot(version: number, root: string): CatalogSnapshot | null {
  const file = snapshotFile(root, version);
  if (!existsSync(file)) return null;
  try {
    return parseCatalogSnapshot(JSON.parse(readFileSync(file, "utf8")), version);
  } catch {
    return null;
  }
}

// The versions downloaded to `root`, newest first.
export function cachedVersions(root: string): number[] {
  if (!existsSync(root)) return [];
  return readdirSync(root).map((f) => /^([1-9]\d*)\.json$/.exec(f)).filter((m) => m !== null).map((m) => Number(m[1])).sort((a, b) => b - a);
}

// Stores a snapshot already checked by parseCatalogSnapshot in `root`.
const store = (root: string, snapshot: CatalogSnapshot): void => writeWhole(snapshotFile(root, snapshot.version), JSON.stringify(snapshot));

const reasonOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export interface SnapshotOptions {
  client: LibraryClient;
  root: string; // where catalog snapshots are kept
  geometryRoot: string; // where their geometry files are
  pin?: number; // the setting catalogSnapshot: build from this version, not the latest
}

export interface SnapshotSource {
  snapshot: CatalogSnapshot;
  downloaded: boolean;
  warning: string | null; // set when the library was out of reach and a downloaded snapshot stands in for the latest
}

// The library could not be reached or refused to send a file; `cause` says why.
class NotSent extends Error {}
const notSent = (missing: string, cause: unknown): NotSent => new NotSent(`${missing} and the parts library could not send it (${reasonOf(cause)})`, { cause });

// The snapshot of that version, from `root` or else from the library, checked and not yet stored. `asked` says in the error what names the version.
async function readSnapshot(client: LibraryClient, version: number, root: string, asked: string): Promise<SnapshotSource> {
  const have = downloadedSnapshot(version, root);
  if (have !== null) return { snapshot: have, downloaded: false, warning: null };
  let json: unknown;
  try {
    json = await libraryGet<unknown>(client, `/api/catalog/snapshots/${version}.json`);
  } catch (e) {
    throw notSent(`catalog snapshot ${version}${asked} is not downloaded in ${root}`, e);
  }
  return { snapshot: parseCatalogSnapshot(json, version), downloaded: true, warning: null };
}

// The snapshot of that version alone, without its geometry file, downloaded once and then read from `root`.
export async function downloadSnapshot(client: LibraryClient, version: number, root: string): Promise<SnapshotSource> {
  const source = await readSnapshot(client, version, root, "");
  if (source.downloaded) store(root, source.snapshot);
  return source;
}

// Whether the geometry file of a version is in `root` and passes its check. The file has to be there still, since readGeometry keeps what it has read.
function hasGeometry(version: number, root: string): boolean {
  if (!existsSync(geometryPath(version, root))) return false;
  try {
    readGeometry(version, root);
    return true;
  } catch {
    return false;
  }
}

// Downloads the geometry file of a snapshot into `root` unless a whole one is there; a download that fails its check is an error and is not stored.
export async function ensureGeometry(client: LibraryClient, version: number, root: string, asked = ""): Promise<void> {
  if (hasGeometry(version, root)) return;
  let bytes: Buffer;
  try {
    bytes = await libraryBytes(client, geometryUrl(version));
  } catch (e) {
    throw notSent(`the geometry file of catalog snapshot ${version}${asked} is not downloaded in ${root}`, e);
  }
  parseGeometry(bytes, version);
  storeGeometry(version, bytes, root);
}

// The pinned snapshot, or else the library's latest, and with it its geometry file; each downloaded once and then read from its folder. When the library cannot be reached or refuses, the newest snapshot downloaded with its geometry file stands in for the latest; a file the library sends that fails its check is an error, and neither is stored.
export async function catalogSnapshot(options: SnapshotOptions): Promise<SnapshotSource> {
  const { client, root, geometryRoot, pin } = options;
  const both = async (version: number, asked = ""): Promise<SnapshotSource> => {
    const source = await readSnapshot(client, version, root, asked);
    await ensureGeometry(client, version, geometryRoot, asked);
    if (source.downloaded) store(root, source.snapshot);
    return source;
  };
  if (pin !== undefined) {
    if (!Number.isInteger(pin) || pin < 1) throw new Error(`catalogSnapshot must be a snapshot version such as 3, not ${pin}`);
    return both(pin, ", which the setting catalogSnapshot pins,");
  }
  const standIn = (e: unknown): SnapshotSource => {
    for (const version of cachedVersions(root)) {
      const have = downloadedSnapshot(version, root);
      if (have !== null && hasGeometry(version, geometryRoot)) return { snapshot: have, downloaded: false, warning: `the parts library could not be asked for its latest catalog (${reasonOf(e)}); built from downloaded catalog snapshot ${version}` };
    }
    throw new Error(`no catalog snapshot: the parts library could not be asked for one (${reasonOf(e)}) and none is downloaded in ${root} with its geometry file in ${geometryRoot}. Run brickineer catalog build again when this computer is online`);
  };
  let latest: CatalogInfo;
  try {
    latest = await libraryGet<CatalogInfo>(client, "/api/catalog/latest");
  } catch (e) {
    return standIn(e);
  }
  if (!Number.isInteger(latest.version) || latest.version < 1) throw new Error(`the library's latest catalog version is not a version: ${JSON.stringify(latest.version)}`);
  try {
    return await both(latest.version);
  } catch (e) {
    if (e instanceof NotSent) return standIn(e.cause);
    throw e;
  }
}

export interface PartProposal {
  client: LibraryClient; // with the write key
  id: string;
  name: string;
  nameDe: string | null;
  by: "person" | "agent";
  note: string;
  data: PartData;
  render: Uint8Array; // PNG of the part with its connectors
}

// Sends a part as a proposed revision; a maintainer accepts it on /admin before it is in a snapshot.
export async function proposePart(p: PartProposal): Promise<unknown> {
  if (!p.client.key) throw new Error("libraryWriteKey is not set; put it in the app's settings.local.json");
  if (!PART_ID.test(p.id)) throw new Error(`${p.id} is not a part id the library takes`);
  if (p.note.trim() === "") throw new Error("--note must say what was found or changed");
  const form = new FormData();
  form.set("proposal", JSON.stringify({ id: p.id, name: p.name, nameDe: p.nameDe, by: p.by, note: p.note, data: parsePartData(p.data, p.id) }));
  form.set("render", new Blob([p.render as Uint8Array<ArrayBuffer>], { type: "image/png" }), `${p.id}.png`);
  return libraryPostForm(p.client, "/api/parts/proposals", form);
}
