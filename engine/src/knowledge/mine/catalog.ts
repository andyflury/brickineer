// The catalog the miner reads official set files with: the latest snapshot, the part data entered for mining, and every further LDraw part the files name.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { buildCatalog, serialiseCatalog } from "../../catalog/build.ts";
import type { BuildResult, Row } from "../../catalog/build.ts";
import { fullSources, requireFullLibrary } from "../../catalog/full-library.ts";
import { CATALOG_ROOT, cachedVersions, downloadedSnapshot, parseImport } from "../../catalog/library.ts";
import type { CatalogSnapshot, ImportPart } from "../../catalog/library.ts";
import type { Library } from "../../catalog/ldraw.ts";
import type { CatalogPart } from "../../catalog/types.ts";
import { ldrawId, partIndex } from "../../import/map.ts";
import { ImportError } from "../../import/parse.ts";
import { IDENTITY } from "../../math.ts";
import { readDocument } from "../../import/import.ts";
import { DATA, workspacePaths } from "../../paths.ts";

export const MINING = join(DATA, "knowledge"); // what the miner reads beside the sets and writes
const ENTRIES = join(MINING, "entries.json"); // part data entered for mining and not published yet
const ON_PART = /^(.*\d[a-z]?)[pd][a-z0-9]{2,4}$/; // LDraw's number of a print or a sticker on a part

// The newest snapshot downloaded to `root`.
export function newestSnapshot(root = CATALOG_ROOT): CatalogSnapshot {
  const [version] = cachedVersions(root);
  const snapshot = version === undefined ? null : downloadedSnapshot(version, root);
  if (snapshot === null) throw new Error(`no catalog snapshot is downloaded in ${root}; run brickineer catalog build`);
  return snapshot;
}

// The parts of a file in the shape the library imports, none when it is not there.
export const enteredParts = (entries = ENTRIES): ImportPart[] => (existsSync(entries) ? parseImport(JSON.parse(readFileSync(entries, "utf8")), entries) : []);

// A snapshot as the library would publish it once it had stored these parts, by id as it publishes them.
export function laidOver(snapshot: CatalogSnapshot, parts: ImportPart[]): CatalogSnapshot {
  const all = new Map(snapshot.parts.map((p) => [p.id, p]));
  for (const { note: _, ...p } of parts) all.set(p.id, { ...p, revision: (all.get(p.id)?.revision ?? 0) + 1 });
  return { ...snapshot, parts: [...all.values()].sort((a, b) => (a.id < b.id ? -1 : 1)) };
}

// The newest snapshot downloaded to `root` with the parts of `entries` laid over it.
export const miningSnapshot = (root = CATALOG_ROOT, entries = ENTRIES): CatalogSnapshot => laidOver(newestSnapshot(root), enteredParts(entries));

// The number of the part a print or a sticker is on, or the number itself.
function baseOf(id: string, library: Library): string {
  for (let base = ON_PART.exec(id)?.[1]; base !== undefined; base = ON_PART.exec(base)?.[1]) if (library.has(`${base}.dat`)) return base;
  return id;
}

// The catalog parts with a cable by the LDraw number of the part without it, which set files draw.
function cabled(parts: CatalogPart[], library: Library): Map<string, string> {
  return new Map(parts.flatMap((p): [string, string][] => {
    if (!p.flexible || p.ldraw.length !== 1) return [];
    const [rest, ...more] = library.read(`${p.ldraw[0]}.dat`)!.refs.filter((r) => !p.flexible!.includes(r.file));
    return rest && more.length === 0 && rest.pos.every((v) => v === 0) && rest.mat.every((v, i) => v === IDENTITY[i]) ? [[ldrawId(rest.file), p.id]] : [];
  }));
}

// Writes the workspace `dir` with its catalog: of `snapshot` and of every LDraw part the files name and no part of it is drawn by. A print counts as the part it is on, a motor drawn without its cable as the motor, and a part whose holes are only derived may be used: this catalog alone says so.
export function miningCatalog(files: string[], dir: string, snapshot = miningSnapshot()): BuildResult {
  requireFullLibrary("knowledge mine");
  const ws = workspacePaths(dir);
  const sources = fullSources();
  const build = (owned: Row[]): CatalogPart[] => {
    built = buildCatalog(owned, snapshot, sources);
    if (built.errors.length > 0) throw new Error(`the miner's catalog does not build:\n  ${built.errors.join("\n  ")}`);
    return built.catalog.parts;
  };
  let built: BuildResult;
  mkdirSync(dirname(ws.catalogJson), { recursive: true });
  writeFileSync(ws.marker, "{}\n");

  const own = build([]);
  const known = partIndex(own);
  const bare = cabled(own, sources.library);
  const stand = new Map<string, string>(); // the part a number stands for
  const wanted = new Set<string>();
  for (const id of namedIn(files)) {
    if (known.has(id)) continue;
    const base = bare.get(id) ?? baseOf(id, sources.library);
    if (base !== id) stand.set(id, base);
    if (!known.has(base) && sources.library.has(`${base}.dat`)) wanted.add(base);
  }
  const parts = build([...wanted].sort().map((id) => ({ id, name: sources.library.read(`${id}.dat`)!.title, source: "inventory" })));
  const index = partIndex(parts);
  for (const [id, base] of [...stand].sort()) {
    const part = index.get(base);
    if (part) part.equivalentTo = [...(part.equivalentTo ?? []), id];
  }
  for (const { verification } of parts) if (verification.status === "derived") verification.status = "unverified";
  writeFileSync(ws.catalogJson, serialiseCatalog(built!.catalog));
  return built!;
}

// The LDraw numbers of the parts that open sections of the files place; a file that cannot be read names none.
function namedIn(files: string[]): Set<string> {
  const out = new Set<string>();
  for (const file of files) {
    try {
      const doc = readDocument(file);
      for (const f of doc.files.values()) if (!f.closed) for (const r of f.steps.flat()) if (!doc.files.has(r.file)) out.add(ldrawId(r.file));
    } catch (e) {
      if (!(e instanceof ImportError)) throw e;
    }
  }
  return out;
}

