// Stores what a full check of a model found with a fingerprint of everything it was made from, and gives it back while that is the same.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { buildSync, transformSync } from "esbuild";
import { GEOMETRY_ROOT, geometryPath, storeOf, writeWhole } from "../catalog/geometry-file.ts";
import { catalogVersion } from "../catalog/load.ts";
import { documentsRead } from "../import/import.ts";
import { stockLots } from "../inventory/stock.ts";
import { hasOrder } from "../order/orders.ts";
import { APP, mpdBeside, toolkit, workspace } from "../paths.ts";
import { loadSettings } from "../settings.ts";
import type { Report } from "./report.ts";
import { TYPES, typeFindings } from "./types.ts";

const STORED = "stored.json"; // in the model's folder of out/

export interface Found {
  reports: Report[]; // of the default build, then of every pose
  short: string; // the short report of them
}

interface Stored extends Found {
  inputs: string; // the fingerprint
  documents: Record<string, string>; // the hash of each LDraw file the model reads, by its path
}

const hashOf = (data: string | Uint8Array): string => createHash("sha256").update(data).digest("hex");

const filesIn = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir, { recursive: true, encoding: "utf8" }).sort().map((name) => join(dir, name)).filter((path) => statSync(path).isFile()) : []);

const inToolkit = (path: string): boolean => toolkit().some((dir) => path.startsWith(realpathSync(resolve(APP, dir)) + sep));

function leadsToToolkit(from: string, name: string): boolean {
  try {
    return inToolkit(realpathSync(createRequire(from).resolve(name)));
  } catch {
    return false;
  }
}

// What gives a file's code something that no fingerprint holds, such as another file, the time or chance.
const OUTSIDE = ["process", "global", "globalThis", "require", "module", "eval", "Function", "Date", "Math.random", "performance", "crypto", "fetch", "navigator", "WebSocket", "EventSource"];
const MARK = "brickineer_outside";
const MARKS = Object.fromEntries(OUTSIDE.map((name) => [name, MARK]));

// The model.ts and every file it imports, directly or through others, but for the toolkit's. Throws where one of them may read what is not in this list.
function ownFiles(file: string): string[] {
  const start = realpathSync(file);
  const from = dirname(start);
  const { metafile } = buildSync({
    entryPoints: [start], absWorkingDir: from, bundle: true, write: false, metafile: true, logLevel: "silent", format: "esm", platform: "node", packages: "external",
    tsconfigRaw: { compilerOptions: { verbatimModuleSyntax: true } }, // an import whose names are not used is loaded too
  });
  const own = Object.entries(metafile.inputs).map(([path, { imports }]) => ({ path: realpathSync(resolve(from, path)), imports })).filter(({ path }) => !inToolkit(path));
  for (const { path, imports } of own) {
    const foreign = imports.find((i) => i.external && !leadsToToolkit(path, i.path));
    if (foreign) throw new Error(`${path} imports ${foreign.path}`);
    if (path.endsWith(".json")) continue;
    const { code } = transformSync(readFileSync(path, "utf8"), { loader: "ts", format: "esm", legalComments: "none", define: MARKS });
    if (code.includes(MARK) || /\bimport\s*\(/.test(code)) throw new Error(`${path} uses import() or one of ${OUTSIDE.join(", ")}`);
  }
  return own.map(({ path }) => path);
}

// Every file a full check of a model reads and that can change what it finds, whether it is there or not. Left out are the inventory and the orders, of which inputsOf takes what they say, the LDraw files the model's code names, which `documentsRead` holds, what the types are checked by, which `typeFindings` reads anew, and the kept solids, whose names are the hash of what they are made from.
export function inputFiles(file: string, own = ownFiles(file)): string[] {
  const { catalogJson } = workspace();
  const version = catalogVersion();
  return [...new Set([
    ...own, ...[file, ...own].filter((path) => basename(path) === "model.ts").map(mpdBeside),
    catalogJson, geometryPath(version, GEOMETRY_ROOT), ...filesIn(storeOf(version, GEOMETRY_ROOT).extra),
    ...toolkit().flatMap((dir) => filesIn(resolve(APP, dir))),
  ])];
}

// The fingerprint of what a full check of a model reads, by content. Throws where there is none.
function inputsOf(file: string, own = ownFiles(file)): string {
  const hash = createHash("sha256").update(JSON.stringify([process.version, file, workspace().outDir, loadSettings().language, stockLots(), hasOrder(basename(dirname(file)))]));
  for (const path of inputFiles(file, own)) hash.update(JSON.stringify([path, existsSync(path) ? hashOf(readFileSync(path)) : null]));
  return hash.digest("hex");
}

const begun = new Map<string, { own: string[]; inputs: string }>(); // by model.ts, its own files and what its inputs were before this process first loaded it: a process loads a module and the catalog once

// Notes what a full check is about to read. Called before the model is loaded.
export function beginCheck(file: string): void {
  if (begun.has(file)) return;
  try {
    const own = ownFiles(file);
    begun.set(file, { own, inputs: inputsOf(file, own) });
  } catch { /* storeCheck says why */ }
}

// Stores what a full check found in the folder `dir`, unless something it read has changed since beginCheck or has no fingerprint, which it says.
export function storeCheck(file: string, dir: string, { reports, short }: Found, say?: (line: string) => void): void {
  try {
    const before = begun.get(file);
    const inputs = inputsOf(file, before?.own); // own files that are as they were lead to no others
    const same = documentsRead.every(({ path, text }) => readFileSync(path, "utf8") === text);
    if (inputs !== before?.inputs || !same) throw new Error("a file it reads changed meanwhile");
    const stored: Stored = { inputs, documents: Object.fromEntries(documentsRead.map(({ path, text }) => [path, hashOf(text)])), reports, short };
    writeWhole(join(dir, STORED), `${JSON.stringify(stored)}\n`);
  } catch (e) {
    say?.(`the result of this check is not stored, so the next command that needs it checks again: ${(e as Error).message.split("\n")[0]}`);
  }
}

// What the last full check stored in the folder `dir` found, when everything it was made from is the same now; null otherwise, and wherever that cannot be told.
export async function storedCheck(file: string, dir: string): Promise<Found | null> {
  try {
    const { inputs, documents, reports, short } = JSON.parse(readFileSync(join(dir, STORED), "utf8")) as Stored;
    if (inputs !== inputsOf(file) || Object.entries(documents).some(([path, hash]) => hashOf(readFileSync(path, "utf8")) !== hash)) return null;
    const types = reports[0].checks.flatMap((c) => c.findings).filter((f) => f.code === TYPES);
    return isDeepStrictEqual(types, await typeFindings(file)) ? { reports, short } : null;
  } catch {
    return null;
  }
}
