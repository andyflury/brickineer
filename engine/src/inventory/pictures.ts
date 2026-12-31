// Part pictures from the library: the facts of a catalog snapshot and its sheets of small pictures, each downloaded once and then read from its folder.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { writeWhole } from "../catalog/geometry-file.ts";
import { fail, list, matching, optional, record } from "../fields.ts";
import type { Check } from "../fields.ts";
import { libraryBytes, libraryGet } from "../library/client.ts";
import type { LibraryClient } from "../library/client.ts";
import { PART_ID, partsUrl, pictureUrl } from "../library/contract.ts";
import type { PartSheets } from "../library/contract.ts";
import { DATA } from "../paths.ts";

export const PART_SHEETS = join(DATA, "library/parts"); // the commands' folder
const MAX_BYTES = 5 * 1024 * 1024; // of the facts, and of a sheet
const MOST_CELLS = 100; // in a row or a column of a sheet

// Where pictures come from, and the folder that keeps them.
export interface PictureSource {
  client: LibraryClient;
  dir: string;
}

export interface PartPictures {
  sheets: string[]; // the kept files that hold a wanted part
  cells: Map<string, { sheet: number; column: number; row: number }>; // by part id; sheet is an index of sheets
  cols: number;
  rows: number;
  warning: string | null;
}

const whole = (least: number, most: number): Check<number> => (v, at) => (Number.isInteger(v) && (v as number) >= least && (v as number) <= most ? (v as number) : fail(at, `must be a whole number from ${least} to ${most}`));
const span: Check<[offset: number, length: number]> = (v, at) => (Array.isArray(v) && v.length === 2 ? [whole(0, Number.MAX_SAFE_INTEGER)(v[0], at), whole(1, MAX_BYTES)(v[1], at)] : fail(at, "must be an offset and a length"));
const partSheets = record<PartSheets>({
  version: whole(1, Number.MAX_SAFE_INTEGER),
  sheets: record({ cols: whole(1, MOST_CELLS), rows: whole(1, MOST_CELLS), at: list(span) }, "left out"),
  parts: list(record({ id: matching(PART_ID), picture: optional(span) }, "left out")),
}, "left out");

// The facts of that snapshot, checked before anything uses or stores them: untrusted data.
function parseSheets(value: unknown, version: number): PartSheets {
  const where = `the facts of catalog snapshot ${version}`;
  const facts = partSheets(value, where);
  if (facts.version !== version) fail(where, `are those of snapshot ${facts.version}`);
  const { cols, rows, at } = facts.sheets;
  if (at.length * cols * rows < facts.parts.length) fail(where, `${at.length} sheets do not hold ${facts.parts.length} parts`);
  return facts;
}

async function factsOf(client: LibraryClient, version: number, file: string): Promise<PartSheets> {
  if (existsSync(file)) {
    try {
      return parseSheets(JSON.parse(readFileSync(file, "utf8")), version);
    } catch { /* a damaged file is downloaded again */ }
  }
  const value = await libraryGet<unknown>(client, partsUrl(version));
  const json = JSON.stringify(value);
  if (Buffer.byteLength(json) > MAX_BYTES) fail(partsUrl(version), `larger than ${MAX_BYTES} bytes`);
  const facts = parseSheets(value, version);
  writeWhole(file, json);
  return facts;
}

const isSheet = (bytes: Buffer, length: number): boolean => bytes.length === length && bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP";

// Downloads the sheet at that place into `file` unless it is there whole.
async function ensureSheet(client: LibraryClient, version: number, at: [offset: number, length: number], file: string): Promise<void> {
  if (existsSync(file) && isSheet(readFileSync(file), at[1])) return;
  const url = pictureUrl(version, at);
  const bytes = await libraryBytes(client, url);
  if (!isSheet(bytes, at[1])) fail(url, `not a WebP of ${at[1]} bytes`);
  writeWhole(file, bytes);
}

const reasonOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

// The cells that show these parts, of the snapshot's sheets that hold one of them. A part the library has no picture of has no cell; nor has one whose sheet, or whose facts, cannot be had, and `warning` says of how many and why.
export async function partPictures(ids: string[], { client, version, dir }: PictureSource & { version: number }): Promise<PartPictures> {
  const factsFile = join(dir, `${version}.json`);
  const found: PartPictures = { sheets: [], cells: new Map(), cols: 1, rows: 1, warning: null };
  const wanted = new Set(ids);
  if (wanted.size === 0) return found;
  const lacking = (parts: number, e: unknown): string => `no pictures for ${parts} parts: ${reasonOf(e)}`;
  let facts: PartSheets;
  try {
    facts = await factsOf(client, version, factsFile);
  } catch (e) {
    return { ...found, warning: lacking(wanted.size, e) };
  }
  const { cols, rows, at } = facts.sheets;
  const shown = facts.parts.flatMap(({ id, picture }, cell) => (wanted.has(id) && picture !== undefined ? [{ id, cell }] : []));
  const sheets = await Promise.all([...Map.groupBy(shown, ({ cell }) => Math.floor(cell / (cols * rows)))].map(async ([n, parts]) => {
    const file = join(dir, `${version}-${at[n][0]}.webp`);
    try {
      await ensureSheet(client, version, at[n], file);
      return { parts, file, error: null };
    } catch (error) {
      return { parts, file, error };
    }
  }));
  for (const { parts, file } of sheets.filter((s) => s.error === null)) {
    const sheet = found.sheets.push(file) - 1;
    for (const { id, cell } of parts) found.cells.set(id, { sheet, column: cell % cols, row: Math.floor(cell / cols) % rows });
  }
  const lost = sheets.filter((s) => s.error !== null);
  return { ...found, cols, rows, warning: lost.length === 0 ? null : lacking(lost.reduce((n, s) => n + s.parts.length, 0), lost[0].error) };
}
