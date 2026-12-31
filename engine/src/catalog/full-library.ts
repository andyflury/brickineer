// The whole LDraw library and the LDCad shadow library of a maintainer's computer, and the geometry file of a catalog snapshot made from them.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { APP, FULL_LDRAW, FULL_SHADOW } from "../paths.ts";
import { buildSnapshot, posesOf } from "./build.ts";
import { packGeometry, parseGeometry, sourcesOf } from "./geometry-file.ts";
import type { GeometryFile, PartSources } from "./geometry-file.ts";
import { COLOURS, folderSource, Library, refOf } from "./ldraw.ts";
import type { CatalogSnapshot } from "./library.ts";
import { buildKeywordIndex, Mapper, partNames } from "./mapping.ts";
import type { Catalog } from "./types.ts";

const NOTICES: [folder: string, file: string][] = [[FULL_LDRAW, "CAreadme.txt"], [FULL_LDRAW, "CAlicense.txt"], [FULL_LDRAW, "CAlicense4.txt"], [FULL_SHADOW, "LICENSE.md"]];

// The newest UPDATE yyyy-nn that a part file's !LDRAW_ORG line names.
function newestUpdate(library: Library): string {
  let newest = "";
  for (const part of partNames(library)) {
    const update = /\bUPDATE (\d{4}-\d{2})\b/.exec(library.lines(`${part}.dat`)!.find((l) => l.startsWith("0 !LDRAW_ORG")) ?? "")?.[1];
    if (update !== undefined && update > newest) newest = update;
  }
  if (newest === "") throw new Error(`no part file in ${FULL_LDRAW} names an LDraw update`);
  return newest;
}

// Refuses a maintainer's command on a computer without the whole libraries.
export function requireFullLibrary(command: string): void {
  for (const [path, what] of [[FULL_LDRAW, "the whole LDraw library"], [FULL_SHADOW, "the LDCad shadow library"]]) {
    if (!existsSync(path)) throw new Error(`${what} is missing at ${path}; ${command} needs it, see "The whole LDraw library" in ${join(APP, "docs/MAINTAINING.md")}`);
  }
}

let full: PartSources | undefined;

// The whole LDraw library and shadow library of a maintainer's computer, read once per process.
export const fullSources = (): PartSources => (full ??= readFull());

function readFull(): PartSources {
  const library = new Library(folderSource(FULL_LDRAW));
  return {
    library,
    known: library,
    shadow: new Library(folderSource(FULL_SHADOW)),
    keywords: buildKeywordIndex(library),
    ldrawRelease: newestUpdate(library),
    shadowCommit: execFileSync("git", ["--git-dir", join(FULL_SHADOW, ".git"), "rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  };
}

// The geometry file of a snapshot: the files its parts map to, the file of each part's own number where there is one, both poses of each one's slide joint, and every file these reference.
export function makeGeometry(snapshot: CatalogSnapshot, full: PartSources): GeometryFile {
  const ldraw: Record<string, string> = {};
  const add = (ref: string, user: string): void => {
    const key = full.library.find(ref);
    if (key === null) throw new Error(`the LDraw library lacks ${ref}, which ${user} needs`);
    if (key in ldraw) return;
    ldraw[key] = full.library.text(ref)!;
    for (const sub of full.library.read(ref)!.refs) add(sub.file, key);
  };
  const mapper = new Mapper(full.known, full.keywords);
  add(COLOURS, "every render");
  for (const { id, name, data } of snapshot.parts) {
    for (const file of mapper.map(id, name, data.mapping).ldraw) add(`${file}.dat`, `part ${id}`);
    if (full.library.has(`${id}.dat`)) add(`${id}.dat`, `part ${id}`);
    for (const pose of posesOf([id])) add(`${pose}.dat`, `the slide of part ${id}`);
  }
  return {
    snapshot: snapshot.version,
    ldrawRelease: full.ldrawRelease,
    shadowCommit: full.shadowCommit,
    ldraw,
    shadow: Object.fromEntries(full.shadow.keys().map((key) => [key, full.shadow.text(refOf(key))!])),
    keywords: full.keywords,
    notices: Object.fromEntries(NOTICES.map(([folder, file]) => [file, readFileSync(join(folder, file), "utf8")])),
  };
}

// What a geometry file made in this run holds.
export interface GeometryReport {
  bytes: number;
  ldrawFiles: number; // with the colour table
  shadowFiles: number;
  ldrawRelease: string;
  shadowCommit: string;
  differs: string[]; // parts whose catalog entry built from the file is not the one built from the whole libraries; with any, the file is not to be used
}

// The catalog of a snapshot, which has to build without an error.
export function catalogOf(snapshot: CatalogSnapshot, sources: PartSources): Catalog {
  const { catalog, errors } = buildSnapshot(snapshot, sources);
  if (errors.length > 0) throw new Error(`catalog snapshot ${snapshot.version} does not build:\n  ${errors.join("\n  ")}`);
  return catalog;
}

// The geometry file of a snapshot from the whole libraries, the catalog built from it, and how that compares with the one built from the whole libraries.
export function freshGeometry(snapshot: CatalogSnapshot, full: PartSources): { bytes: Buffer; sources: PartSources; catalog: Catalog; report: GeometryReport } {
  const bytes = packGeometry(makeGeometry(snapshot, full));
  const g = parseGeometry(bytes, snapshot.version);
  const sources = sourcesOf(g);
  const catalog = catalogOf(snapshot, sources);
  const whole = new Map(catalogOf(snapshot, full).parts.map((p) => [p.id, JSON.stringify(p)]));
  const differs = catalog.parts.filter((p) => JSON.stringify(p) !== whole.get(p.id)).map((p) => p.id);
  return { bytes, sources, catalog, report: { bytes: bytes.length, ldrawFiles: Object.keys(g.ldraw).length, shadowFiles: Object.keys(g.shadow).length, ldrawRelease: g.ldrawRelease, shadowCommit: g.shadowCommit, differs } };
}
