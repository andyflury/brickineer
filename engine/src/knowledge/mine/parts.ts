// What the official sets bring into the parts library: what they confirm of each part, the parts that enter and the number each enters under, and why any other stays out.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buildSnapshot, verificationSummary } from "../../catalog/build.ts";
import type { BuildResult } from "../../catalog/build.ts";
import { GEOMETRY_ROOT, storeGeometry, writeWhole } from "../../catalog/geometry-file.ts";
import type { PartSources } from "../../catalog/geometry-file.ts";
import { freshGeometry, fullSources } from "../../catalog/full-library.ts";
import type { CatalogSnapshot, ImportPart, LibraryPart } from "../../catalog/library.ts";
import type { HandMapping } from "../../catalog/mapping.ts";
import { usable } from "../../catalog/load.ts";
import { samePlace, sameConnectors } from "../../catalog/seen.ts";
import type { CatalogPart, Connector, Seen } from "../../catalog/types.ts";
import { isMatable } from "../../dsl/compat.ts";
import { ldrawId, partIndex } from "../../import/map.ts";
import { partByLdraw } from "../../inventory/sets.ts";
import type { Client } from "../../inventory/sets.ts";
import { REBRICKABLE } from "../../paths.ts";
import { PART_ID } from "../../library/contract.ts";
import { enteredParts, laidOver, MINING, newestSnapshot } from "./catalog.ts";
import { catalogueIn, coloursIn } from "./colours.ts";
import type { CatalogueFiles, ColoursFound, ColoursReport } from "./colours.ts";
import { lines } from "./mine.ts";
import type { Mined, Seats } from "./mine.ts";
import { byNumber } from "./order.ts";

const ENOUGH = 2; // sets that confirm a connector or bring a part in
export const PROOF = 9001; // version of the snapshot the library would publish, a number the library does not reach

// What is known of a part's number and names, entered by hand or answered by Rebrickable.
export interface PartName {
  ldraw?: string; // the LDraw part it is about; absent: the library's part `id`
  id?: string | null; // BrickLink number; null: asked for and not found; absent: not asked for
  name?: string | null;
  nameDe?: string;
  from: string; // where the number and the names come from
}

// A part of the sets that does not enter.
export interface OpenPart {
  ldraw: string;
  title: string;
  sets: number; // that use it
  why: string;
}

export interface PartsInput {
  latest: CatalogSnapshot; // the newest published one
  entered: ImportPart[]; // laid over it for mining
  built: BuildResult; // the miner's catalog
  mined: Pick<Mined, "seats" | "leftOut" | "of">;
  names: PartName[];
  full: PartSources;
}

export interface PartsFound {
  parts: ImportPart[]; // to import: by id those the library has or a maintainer entered, as far as sets use them or something of them is new, then the new ones by number of sets
  open: OpenPart[]; // by number of sets
  unasked: string[]; // LDraw parts whose number was not asked for
  numberless: string[]; // those asked for or looked up without a certain number, each with its title and the reason
}

const isText = (v: unknown, most = 200): v is string => typeof v === "string" && v.trim() !== "" && v.length <= most;

// The records of a file of names, checked one by one; none when it is not there.
export function namesIn(file: string): PartName[] {
  if (!existsSync(file)) return [];
  const list = JSON.parse(readFileSync(file, "utf8")) as PartName[];
  const seen = new Set<string>();
  for (const [i, n] of list.entries()) {
    const about = n.ldraw === undefined ? `part ${n.id}` : `LDraw part ${n.ldraw}`;
    const wrong = !isText(n.ldraw ?? n.id) ? "names no part" : !isText(n.from, 1000) ? "does not say where it comes from" : [n.id, n.name, n.nameDe].some((v) => v !== undefined && v !== null && !isText(v)) ? "holds a number or a name that is no text" : seen.has(about) ? "stands there twice" : null;
    if (wrong !== null) throw new Error(`${file}[${i}]: ${about} ${wrong}`);
    seen.add(about);
  }
  return list;
}

// What the sets show of a part whose connectors `told` they can confirm.
function seenOf({ sets, colours, connectors }: Seats, told: Connector[], of: number): Seen {
  const uses = told.map((c) => ({ c, sets: connectors.filter((s) => samePlace(s, c)).map((s) => s.sets).sort((a, b) => a.length - b.length)[0] ?? [] }));
  const [sure, open] = [uses.filter((u) => u.sets.length >= ENOUGH), uses.filter((u) => u.sets.length < ENOUGH)];
  return { sets: sets.length, of, by: [...new Set(sure.flatMap((u) => u.sets.slice(0, ENOUGH)))].sort(byNumber), joining: told.length, open: open.map(({ c }) => ({ type: c.type, mid: c.mid })), colours };
}

export function partsOf({ latest, entered, built, mined, names, full }: PartsInput): PartsFound {
  const library = new Map(laidOver(latest, entered).parts.map((p) => [p.id, p]));
  const catalog = new Map(built.catalog.parts.map((p) => [p.id, p]));
  const drawnBy = partIndex([...catalog.values()].filter((p) => library.has(p.id)));
  const pieces = new Map(built.catalog.parts.flatMap((p) => (p.bodies ?? []).flatMap((b) => b.pieces.map((x): [string, string] => [x.file, p.id]))));
  const byLdraw = new Map(names.flatMap((n) => (n.ldraw === undefined ? [] : [[n.ldraw, n]])));
  const byId = new Map(names.flatMap((n) => (n.ldraw === undefined ? [[n.id!, n]] : [])));
  const seats = new Map(mined.seats.map((s) => [s.part, s]));
  const seenIn = (s: Seats): Seen => seenOf(s, built.seatable.get(s.part)!, mined.of);

  // The library's part a further LDraw part is another form of: the one LDraw's keywords name, or the one an alias draws, when both have the same connectors.
  const equalOf = (part: CatalogPart): CatalogPart | undefined => {
    const [id] = part.ldraw;
    const { refs } = full.library.read(`${id}.dat`)!;
    const alias = part.ldrawTitle.startsWith("=") && refs.length === 1 ? drawnBy.get(ldrawId(refs[0].file)) : undefined;
    const named = Object.entries(full.keywords).filter(([, files]) => files.includes(id)).map(([number]) => (library.has(number) ? catalog.get(number) : undefined));
    return [...named, alias].find((p) => p !== undefined && sameConnectors(p.connectors, part.connectors));
  };

  // The sets that use each part the library lacks, also one the importer leaves out because the catalog sets it aside.
  const uses = new Map(mined.seats.map((s) => [s.part, s.sets]));
  for (const part of built.catalog.parts) {
    const numbers = [part.id, ...(part.equivalentTo ?? [])];
    if (!usable(part)) uses.set(part.id, [...new Set(mined.leftOut.filter((f) => f.left.some((l) => numbers.includes(l.what))).map((f) => f.set))]);
  }
  const usedBy = (part: CatalogPart): number => uses.get(part.id)?.length ?? 0;
  const further = built.catalog.parts.filter((p) => !library.has(p.id)).sort((a, b) => usedBy(b) - usedBy(a) || (a.id < b.id ? -1 : 1));

  const taken = new Map<string, string>(); // LDraw part by the BrickLink number it has
  const forms = new Map<string, string[]>(); // further numbers of a library part
  const enters: ImportPart[] = [];
  const open: OpenPart[] = [];
  const [unasked, numberless]: [string[], string[]] = [[], []];
  const stayOut = (part: CatalogPart, why: string): void => void open.push({ ldraw: part.id, title: part.ldrawTitle, sets: usedBy(part), why });

  // Why a part stays out, or null once it is among `enters`.
  const place = (part: CatalogPart): string | null => {
    const title = part.ldrawTitle;
    if (pieces.has(part.id)) return `a piece of ${pieces.get(part.id)}`;
    if (title.startsWith("~") && !title.endsWith("(Obsolete)")) return "a piece, which LDraw draws for a jointed part or a hose";
    if (!part.connectors.some(isMatable)) return "no connector that joins";
    if (!usable(part)) return verificationSummary({ ...built.catalog, parts: [part] }).setAside[part.id];
    if (usedBy(part) < ENOUGH) return "fewer than two sets use it";
    const own = byLdraw.get(part.id);
    if (own?.id === undefined) {
      unasked.push(part.id);
      return "no certain BrickLink number: not asked for";
    }
    const { id } = own;
    if (id === null) {
      numberless.push(`${part.id} ${title}: ${own.from}`);
      return `no certain BrickLink number: ${own.from}`;
    }
    if (!PART_ID.test(id)) return `its BrickLink number ${id} is not one the library takes`;
    if (taken.has(id)) return `BrickLink's ${id}, as which LDraw's ${taken.get(id)} stands`;
    if (library.has(id)) return sameConnectors(catalog.get(id)!.connectors, part.connectors) ? `BrickLink's ${id}, which the library has in another drawing` : `BrickLink's ${id} by its number, but not by its connectors`;
    taken.set(id, part.id);
    const equal = equalOf(part);
    if (equal && id === part.id) {
      forms.set(equal.id, [...(forms.get(equal.id) ?? []), id]);
      return `a mould variant of ${equal.id}, among whose equivalents it is`;
    }
    const { ldraw } = part; // the file a moved one was moved to
    const mapping: HandMapping = { ldraw, method: "hand", confidence: "high", note: id === ldraw[0] ? "Same number in LDraw" : `LDraw's ${ldraw.join(", ")}` };
    const seen = seenIn(seats.get(part.id)!);
    enters.push({ id, name: own.name ?? title, nameDe: own.nameDe ?? null, by: "agent", note: `Used by ${seen.sets} of ${seen.of} official sets`, data: { mapping, ...(equal ? { equivalentTo: [equal.id] } : {}), seen } });
    return null;
  };
  for (const part of further) {
    const why = place(part);
    if (why !== null) stayOut(part, why);
  }
  const { catalog: trial, errors } = buildSnapshot(laidOver({ ...latest, parts: [] }, enters), full);
  if (errors.length > 0) throw new Error(`the parts that enter do not build:\n  ${errors.join("\n  ")}`);
  const { setAside } = verificationSummary(trial);
  for (const [id, why] of Object.entries(setAside)) stayOut(catalog.get(taken.get(id)!)!, why);

  const own = [...library.values()].flatMap(({ revision: _, ...p }): ImportPart[] => {
    const [seat, more, german] = [seats.get(p.id), forms.get(p.id), p.nameDe === null ? byId.get(p.id)?.nameDe : undefined];
    const hand = entered.find((e) => e.id === p.id);
    if (!hand && !seat && !more && !german) return [];
    const data = { ...p.data, ...(more ? { equivalentTo: [...(p.data.equivalentTo ?? []), ...more] } : {}), ...(seat ? { seen: seenIn(seat) } : {}) };
    return [{ ...p, ...(hand?.note ? { note: hand.note } : {}), nameDe: german ?? p.nameDe, data }];
  });
  return { parts: [...own, ...enters.filter((p) => !(p.id in setAside))], open: open.sort((a, b) => b.sets - a.sets || byNumber(a.ldraw, b.ldraw)), unasked, numberless };
}

// Asks Rebrickable for the numbers of these LDraw parts, one after the other, and writes each answer into `file` before the next question. A part without a certain number is written down with the reason, and the next one is asked for.
export async function askNumbers(ldraw: string[], client: Client, file: string): Promise<PartName[]> {
  const names = namesIn(file);
  for (const id of ldraw) {
    const { says, ...answer } = await partByLdraw(id, client);
    const own = names.find((n) => n.ldraw === id);
    const found = { ldraw: id, ...own, ...answer, from: [own?.from, says].filter(Boolean).join("; ") };
    if (own) names[names.indexOf(own)] = found;
    else names.push(found);
    writeWhole(file, `${lines(names)}\n`);
  }
  return names;
}

// The German names that a part `latest` lacks shares with another part of the snapshot, each with its parts.
export function sharedGerman(snapshot: CatalogSnapshot, latest: CatalogSnapshot): string[] {
  const known = new Set(latest.parts.map((p) => p.id));
  const alike = [...Map.groupBy(snapshot.parts, (p) => p.nameDe)].filter(([name, own]) => name !== null && own.length > 1 && own.some((p) => !known.has(p.id)));
  return alike.map(([name, own]) => `${name}: ${own.map((p) => p.id).join(", ")}`);
}

export interface PartsReport {
  toImport: number;
  added: number; // of them new
  open: number;
  unasked: number; // LDraw parts --numbers would ask for
  numberless: string[]; // as in PartsFound
  withoutGerman: number; // parts of the snapshot without a German name
  sharedGerman: string[]; // as the function says: names to change before the import
  parts: number; // of the snapshot
  verification: Record<string, number>;
  setAside: string[]; // parts of the snapshot
  differs: string[]; // as in GeometryReport; with any, no geometry file is kept
  colours: ColoursReport;
}

// What the command fails for after it has written its files, each as one sentence.
export function failures({ differs, colours: { unlisted } }: Pick<PartsReport, "differs" | "colours">): string[] {
  const missing = unlisted.filter((c) => c.bricklink.length > 0 && c.ldraw.length > 0);
  return [
    ...(differs.length > 0 ? [`these parts build otherwise from the geometry file than from the whole libraries: ${differs.join(", ")}`] : []),
    ...(missing.length > 0 ? [`the table of colours lacks ${missing.map((c) => `${c.name} (BrickLink ${c.bricklink.join(", ")}, LDraw ${c.ldraw.join(", ")})`).join("; ")}: enter them and run the command again`] : []),
  ];
}

export interface WriteOptions {
  client: Client | null; // Rebrickable, asked for the numbers that are missing; null: nothing is asked
  files?: CatalogueFiles; // Rebrickable's, for the colours
  latest?: CatalogSnapshot; // default the newest downloaded
  entered?: ImportPart[]; // default those of entries.json
  dir?: string;
  geometryRoot?: string;
}

// The parts to import with the colours found for them, and none where none were. A part of `library` that is not among them joins, by id, when its colours change.
function withColours(parts: ImportPart[], library: LibraryPart[], found: ColoursFound["byId"]): ImportPart[] {
  const told = (part: ImportPart): ImportPart => {
    const own = found.get(part.id);
    const { colours: _, ...data } = part.data;
    return { ...part, data: own ? { ...data, colours: own } : data };
  };
  const importing = new Map(parts.map((p) => [p.id, p]));
  const own = library.flatMap(({ revision: _, ...p }): ImportPart[] => {
    const part = told(importing.get(p.id) ?? p);
    return importing.delete(p.id) || JSON.stringify(part.data.colours) !== JSON.stringify(p.data.colours) ? [part] : [];
  });
  return [...own, ...[...importing.values()].map(told)];
}

// Writes what the library would import (parts.json), what stays out (parts-open.json) and the snapshot it would then publish into `dir`, and that snapshot's geometry file into `geometryRoot`.
export async function writeParts(mined: Mined, built: BuildResult, { client, files = catalogueIn(REBRICKABLE), latest = newestSnapshot(), entered = enteredParts(), dir = MINING, geometryRoot = GEOMETRY_ROOT }: WriteOptions): Promise<PartsReport> {
  const [full, numbers] = [fullSources(), join(dir, "numbers.json")];
  const input = { latest, entered, built, mined, full };
  let found = partsOf({ ...input, names: namesIn(numbers) });
  if (client !== null && found.unasked.length > 0) found = partsOf({ ...input, names: await askNumbers(found.unasked, client, numbers) });
  const colours = await coloursIn(laidOver(latest, found.parts).parts, files);
  const parts = withColours(found.parts, laidOver(latest, entered).parts, colours.byId);
  const snapshot = { ...laidOver(latest, parts), version: PROOF };
  writeWhole(join(dir, "parts.json"), `{"parts":${lines(parts)}}\n`);
  writeWhole(join(dir, "parts-open.json"), `${lines(found.open)}\n`);
  writeWhole(join(dir, "snapshot.json"), `${JSON.stringify(snapshot)}\n`);
  const { bytes, catalog, report: { differs } } = freshGeometry(snapshot, full);
  if (differs.length === 0) storeGeometry(PROOF, bytes, geometryRoot);
  const { verification, setAside } = verificationSummary(catalog);
  return {
    toImport: parts.length, added: snapshot.parts.length - latest.parts.length, open: found.open.length, unasked: found.unasked.length, numberless: found.numberless, withoutGerman: snapshot.parts.filter((p) => p.nameDe === null).length, sharedGerman: sharedGerman(snapshot, latest),
    parts: snapshot.parts.length, verification, setAside: Object.keys(setAside), differs, colours: colours.report,
  };
}
