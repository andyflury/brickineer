// Imports an LDraw model whose parts are all in the catalog: placements and steps from the file, connections found from them.
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { colourTable } from "../catalog/ldraw.ts";
import { loadCatalog, partLibrary, placeable } from "../catalog/load.ts";
import type { CatalogPart } from "../catalog/types.ts";
import { Model } from "../dsl/model.ts";
import type { PartAt, PlacedStep, SubmodelAt } from "../dsl/model.ts";
import { kit } from "../kit.ts";
import { workspace } from "../paths.ts";
import { oneLine, writeSource } from "../source.ts";
import { loadSettings } from "../settings.ts";
import type { Language } from "../settings.ts";
import { STRINGS } from "../viewer/strings.ts";
import { mapRefs, partIndex, tallyUnmapped } from "./map.ts";
import type { MappedPart, Unmapped } from "./map.ts";
import { ImportError, parseLdraw } from "./parse.ts";
import type { LdrawDocument, LdrawModelFile, LdrawRef } from "./parse.ts";
import { gatherJointed } from "./pieces.ts";

export const MAX_BYTES = 50 * 1024 * 1024;
export const MAX_PARTS = 5000;
const INHERIT = 16; // LDraw: the colour of the referencing line
const DIRECT = 0x2000000; // LDraw: from here on a colour is written 0x2RRGGBB and stands in no table

export interface ImportOptions {
  name?: string; // of the main model; default its FILE name
  language?: Language; // of the step texts; default the settings language
  skipUnknown?: boolean; // leave out parts outside the catalog, or set aside in it, and scaled or mirrored lines, instead of failing
  stepLimit?: number; // split steps as the DSL does
}

export interface Imported {
  model: Model;
  title: string | null;
  author: string | null;
  skipped: Unmapped[]; // what was left out: parts outside the catalog, scaled and mirrored lines
  assumed: { part: string; count: number }[]; // shock absorbers whose spring the file does not name, by the part taken for them
}

const stem = (name: string): string => name.replace(/\.(ldr|mpd|dat)$/i, "");

interface FileParts {
  steps: { ref: LdrawRef; part?: MappedPart }[][]; // each step's submodel references and mapped parts, in line order
  unmapped: LdrawRef[];
}

function mapFile(file: LdrawModelFile, doc: LdrawDocument, catalog: CatalogPart[], index: Map<string, CatalogPart>): FileParts {
  const isModel = (r: LdrawRef): boolean => doc.files.has(r.file);
  const jointed = gatherJointed(file.steps.flat().filter((r) => !isModel(r)), catalog);
  const { parts, unmapped } = mapRefs(jointed.rest.filter((r) => !r.fault), catalog, index);
  const byLine = new Map([...jointed.parts, ...parts].map((p) => [p.refs[0].line, p]));
  const steps = file.steps.map((refs) => refs.flatMap((ref) => (byLine.has(ref.line) ? [{ ref, part: byLine.get(ref.line)! }] : isModel(ref) && !ref.fault ? [{ ref }] : [])));
  return { steps, unmapped: [...unmapped, ...jointed.rest.filter((r) => r.fault), ...file.steps.flat().filter((r) => isModel(r) && r.fault)] };
}

// How many parts a submodel holds, those of its own submodels included; `counted` holds the submodels counted so far, and one inside itself adds nothing.
function partsIn(name: string, doc: LdrawDocument, counted = new Map<string, number>()): number {
  const known = counted.get(name);
  if (known !== undefined) return known;
  counted.set(name, 0);
  const parts = doc.files.get(name)!.steps.flat().reduce((n, r) => n + (doc.files.has(r.file) ? partsIn(r.file, doc, counted) : 1), 0);
  counted.set(name, parts);
  return parts;
}

// The first `most` of these line numbers, as ", lines 4, 5, ..."; none for 0.
const linesShown = (lines: number[], most: number): string => (most > 0 ? `, line${lines.length > 1 ? "s" : ""} ${lines.slice(0, most).join(", ")}${lines.length > most ? ", ..." : ""}` : "");

// An entry of the list of what an import cannot place, as "99999 (2x)" or "71533k03, scaled (12x)"; with `lines`, that many of its line numbers follow the count.
export function unmappedLabel(u: Unmapped, lines = 0): string {
  const shown = linesShown(u.lines, lines);
  return `${u.ldraw}${u.fault ? `, ${u.fault}` : ""}${u.holds === undefined ? "" : `, a submodel of ${u.holds} parts`} (${u.count}x${shown})`;
}

// Builds the model of a parsed document. Fails on parts outside the catalog or set aside in it, and on scaled or mirrored lines, unless they are skipped.
export function importDocument(doc: LdrawDocument, options: ImportOptions = {}): Imported {
  const catalog = [...loadCatalog().values()].filter(placeable);
  const index = partIndex(catalog);
  const language = options.language ?? loadSettings().language;
  const stepText = (n: number): string => `${STRINGS[language].counter(0)[0]}${n}`;

  const mapped = new Map<string, FileParts>();
  const reachable = (name: string, path: string[]): void => {
    if (path.includes(name)) throw new ImportError(`submodel ${name} contains itself: ${[...path, name].join(" > ")}`);
    if (mapped.has(name)) return;
    const file = doc.files.get(name)!;
    mapped.set(name, mapFile(file, doc, catalog, index));
    for (const r of file.steps.flat()) if (!r.fault && doc.files.has(r.file)) reachable(r.file, [...path, name]);
  };
  reachable(doc.main, []);
  const unknown = tallyUnmapped([...mapped.values()].flatMap((f) => f.unmapped), (file) => (doc.files.has(file) ? partsIn(file, doc) : null));
  if (unknown.length > 0 && !options.skipUnknown) {
    const list = unknown.map((u) => unmappedLabel(u, 10));
    throw new ImportError(`${unknown.length} LDraw reference(s) are not in the catalog, or are scaled or mirrored: ${list.join("; ")}. Import with --skip-unknown to leave them out.`);
  }

  const inheriting = new Map<string, boolean>();
  const inherits = (name: string): boolean => {
    const hit = inheriting.get(name);
    if (hit !== undefined) return hit;
    const own = doc.files.get(name)!.steps.flat().some((r) => !r.fault && r.color === INHERIT && (!doc.files.has(r.file) || inherits(r.file)));
    inheriting.set(name, own);
    return own;
  };
  const models = new Map<string, { model: Model; count: number }>();
  const names = new Set<string>();
  const build = (name: string, colour: number, root: boolean): { model: Model; count: number } => {
    const key = inherits(name) ? `${name}|${colour}` : name;
    const hit = models.get(key);
    if (hit) return hit;
    const modelName = uniqueName(root ? (options.name ?? stem(name)) : stem(name));
    let count = 0;
    const steps: PlacedStep[] = mapped.get(name)!.steps.map((items, i) => ({
      text: stepText(i + 1),
      items: items.map(({ ref, part }): PartAt | SubmodelAt => {
        const { rotation, position, color } = part?.at ?? ref;
        const resolved = color === INHERIT ? colour : color;
        if (part) {
          count += 1;
          return { part: part.part, rotation, position, color: resolved };
        }
        const sub = build(ref.file, resolved, false);
        count += Math.max(1, sub.count); // a submodel without parts counts as one, so no file nests past the limit
        return { model: sub.model, placement: { rotation, position } };
      }),
    }));
    if (count > MAX_PARTS) throw new ImportError(`the model has over ${MAX_PARTS} parts`);
    const model = Model.fromPlacements(modelName, steps, { stepLimit: options.stepLimit });
    const built = { model, count };
    models.set(key, built);
    return built;
  };
  const uniqueName = (base: string): string => {
    let n = base;
    for (let k = 2; names.has(n); k += 1) n = `${base}-${k}`;
    names.add(n);
    return n;
  };
  const main = doc.files.get(doc.main)!;
  const { model } = build(doc.main, kit().looks.defaults.part, true);
  const assumed = new Map<string, number>();
  for (const { part } of [...mapped.values()].flatMap((f) => f.steps.flat())) if (part?.assumed) assumed.set(part.part.id, (assumed.get(part.part.id) ?? 0) + 1);
  return { model, title: main.title, author: main.author, skipped: options.skipUnknown ? unknown : [], assumed: [...assumed].map(([part, count]) => ({ part, count })) };
}

export const documentsRead: { path: string; text: string }[] = []; // by this process, in the order of reading

export function readDocument(path: string): LdrawDocument {
  if (statSync(path).size > MAX_BYTES) throw new ImportError(`${path} is over ${MAX_BYTES / 1024 / 1024} MB`);
  const text = readFileSync(path, "utf8");
  documentsRead.push({ path: resolve(path), text });
  return parseLdraw(text, basename(path));
}

export const readImport = (path: string, options: ImportOptions = {}): Imported => importDocument(readDocument(path), options);

// The model of an LDraw file, for an imported model's model.ts.
export function importModel(file: URL | string, options: ImportOptions = {}): Model {
  return readImport(file instanceof URL ? fileURLToPath(file) : file, options).model;
}

// Refuses a model with a part in a colour that LDraw's colour table lacks, naming each such colour and the lines that give it.
function refuseColours(doc: LdrawDocument, model: Model): void {
  const table = colourTable(partLibrary());
  const unknown = [...new Set(model.flat().map((p) => p.color))].filter((code) => !table.has(code));
  if (unknown.length === 0) return;
  const refs = [...doc.files.values()].flatMap((f) => f.steps.flat());
  const list = unknown.map((code) => {
    const lines = refs.filter((r) => r.color === code).map((r) => r.line);
    return `${code >= DIRECT ? `0x${code.toString(16).toUpperCase()}` : code} (${lines.length}x${linesShown(lines, 10)})`;
  });
  throw new ImportError(`${unknown.length} colour(s) are not in LDraw's colour table: ${list.join("; ")}. Give these lines a colour of LDConfig.ldr in the file and import it again.`);
}

export interface ImportSource {
  name: string; // model folder name
  skipUnknown?: boolean;
  sourceUrl?: string;
  licence?: string;
}

// Writes models/<name>/ with source.mpd, model.ts and SOURCE.md in the active workspace. Fails before writing anything if the file does not import or has a colour LDraw's table lacks.
export function writeImport(file: string, source: ImportSource): { dir: string; imported: Imported } {
  if (!/^[a-z0-9_-]+$/.test(source.name)) throw new ImportError(`model name must be lowercase letters, digits, - or _: ${source.name}`);
  const dir = join(workspace().modelsDir, source.name);
  if (existsSync(dir)) throw new ImportError(`${dir} exists already`);
  const language = loadSettings().language;
  const doc = readDocument(file);
  const imported = importDocument(doc, { name: source.name, language, skipUnknown: source.skipUnknown });
  refuseColours(doc, imported.model);
  const title = oneLine(imported.title ?? "") || source.name;
  mkdirSync(dir, { recursive: true });
  copyFileSync(file, join(dir, "source.mpd"));
  const options = `{ name: ${JSON.stringify(source.name)}, language${source.skipUnknown ? ", skipUnknown: true" : ""} }`;
  writeFileSync(join(dir, "model.ts"), [
    "// Imported from an LDraw file, see SOURCE.md: parts, placements and steps come from source.mpd, connections are inferred.",
    'import { importModel } from "brickineer/import/import.ts";',
    "",
    `export const language = ${JSON.stringify(language)};`,
    `export const title = ${JSON.stringify(title)};`,
    "export const functions: string[] = [];",
    "",
    `export default () => importModel(new URL("./source.mpd", import.meta.url), ${options});`,
    "",
  ].join("\n"));
  writeSource(dir, {
    file: basename(file), author: imported.author ?? undefined, sourceUrl: source.sourceUrl, licence: source.licence,
    leftOut: imported.skipped.length > 0 ? imported.skipped.map((u) => unmappedLabel(u)).join("; ") : undefined,
    assumed: imported.assumed.length > 0 ? imported.assumed.map((a) => `${a.part} (${a.count}x)`).join("; ") : undefined,
  });
  return { dir, imported };
}
