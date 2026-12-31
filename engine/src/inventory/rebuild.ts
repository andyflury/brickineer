// The rows of inventory.csv, and the files made from the stock: inventory-bricklink.xml, inventory-by-part.csv and inventory-for-claude.md.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { kit } from "../kit.ts";
import type { Category } from "../kit.ts";
import { parseRecords, writeCsv } from "./csv.ts";
import { stockFiles, stockLots } from "./stock.ts";
import { toldBy } from "./told.ts";

export const SOURCES = ["scan", "counted", "set", "estimate", "ordered"] as const;
export type Source = (typeof SOURCES)[number];

export interface Lot {
  part_id: string;
  color_id: string;
  color: string;
  name: string;
  qty: number;
  source: Source;
}

export const NOT_APPLICABLE = "0"; // BrickLink's number for no colour

export const LOT_COLUMNS = ["part_id", "color_id", "color", "name", "qty", "source"] as const;

// The lots of inventory.csv. One without a colour number has BrickLink's for none; a row that can stand for no part or count is refused by its number.
export function parseLots(text: string): Lot[] {
  return parseRecords(text, { file: "inventory.csv", columns: LOT_COLUMNS }).map((r, i) => {
    const qty = r.qty.trim();
    if (!/^\d+$/.test(qty)) throw new Error(`inventory.csv row ${i + 2}: qty ${JSON.stringify(r.qty)} is not a whole number`);
    if (!(SOURCES as readonly string[]).includes(r.source)) throw new Error(`inventory.csv row ${i + 2}: unknown source ${JSON.stringify(r.source)}`);
    const [part_id, color_id] = [r.part_id.trim(), r.color_id.trim() || NOT_APPLICABLE];
    if (part_id === "") throw new Error(`inventory.csv row ${i + 2}: part_id is empty`);
    if (!/^\d+$/.test(color_id)) throw new Error(`inventory.csv row ${i + 2}: color_id ${JSON.stringify(r.color_id)} is not a BrickLink colour number`);
    return { part_id, color_id, color: r.color, name: r.name, qty: Number(qty), source: r.source as Source };
  });
}

export const serialiseLots = (lots: Lot[]): string => writeCsv([[...LOT_COLUMNS], ...lots.map((l) => LOT_COLUMNS.map((k) => l[k]))]);

const escapeXml = (s: string): string => s.replaceAll("&", "&amp;").replaceAll(">", "&gt;").replaceAll("<", "&lt;");

// A BrickLink XML list of parts, each by BrickLink's number: an inventory's lots, or a wanted list, where a line without a colour takes any.
export function bricklinkXml(lots: { part_id: string; color_id?: string; qty: number }[]): string {
  const { bricklink } = kit().parts;
  const items = lots.map((l) => `  <ITEM><ITEMTYPE>P</ITEMTYPE><ITEMID>${escapeXml(bricklink[l.part_id] ?? l.part_id)}</ITEMID>${l.color_id === undefined ? "" : `<COLOR>${l.color_id}</COLOR>`}<MINQTY>${l.qty}</MINQTY></ITEM>`);
  return `${['<?xml version="1.0" encoding="UTF-8"?>', "<INVENTORY>", ...items, "</INVENTORY>"].join("\n")}\n`;
}

export interface PartTotal {
  name: string; // name of the part's first lot
  qty: number;
  estimated: number; // qty of its estimate lots
  sources: Set<Source>;
}

// Totals per part in first-lot order.
export function totals(lots: Lot[]): Map<string, PartTotal> {
  const out = new Map<string, PartTotal>();
  for (const l of lots) {
    const t = out.get(l.part_id) ?? { name: l.name, qty: 0, estimated: 0, sources: new Set<Source>() };
    t.qty += l.qty;
    if (l.source === "estimate") t.estimated += l.qty;
    t.sources.add(l.source);
    out.set(l.part_id, t);
  }
  return out;
}

// Least reliable first: estimate, ordered, scan, counted, set.
const BASIS_ORDER: readonly Source[] = ["estimate", "ordered", "scan", "counted", "set"];

// The least reliable source among a part's lots.
export const basis = (sources: Set<Source>): Source => BASIS_ORDER.find((s) => sources.has(s))!;

const byCodePoint = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
export const byName = (entries: [string, PartTotal][]): [string, PartTotal][] => [...entries].sort((a, b) => byCodePoint(a[1].name, b[1].name));

export function byPartCsv(lots: Lot[]): string {
  return writeCsv([["part_id", "name", "qty"], ...byName([...totals(lots)]).map(([id, t]) => [id, t.name, t.qty])]);
}

const MD_BASIS: Record<Source, string> = { estimate: "est", ordered: "ordered", scan: "scan", counted: "scan", set: "scan" };

// The parts under their categories, each by the name its lots give it; `told` is the name its category follows from.
export function forClaudeMd(lots: Lot[], told: ReturnType<typeof toldBy>): string {
  const { categories, categoryNames, category } = kit().parts;
  const parts = totals(lots);
  const groups = new Map<Category, [string, PartTotal][]>(categories.map((c) => [c, []]));
  for (const entry of parts) groups.get(category(told(entry[0], entry[1].name)))!.push(entry);
  const total = [...parts.values()].reduce((n, t) => n + t.qty, 0);
  const out = [
    "# LEGO parts inventory",
    "",
    `Approx. ${total} parts, ${parts.size} part types. Part numbers are BrickLink IDs. Colors are ignored (all colors combined).`,
    "",
    "Accuracy: counts are rough (photo-based). 'scan' = identified by Brickognize, counted exactly or from a set's part list, count reliable; 'est' = estimated from a pile photo, roughly +/-25-30%; 'ordered' = purchased, not yet on hand. Treat counts as approximate upper bounds and avoid designs that need more than ~75% of an estimated count.",
    "",
  ];
  for (const [c, items] of groups) {
    if (items.length === 0) continue;
    out.push(`## ${categoryNames.en[c]}`, "", "| Part | Name | Qty | Basis |", "|---|---|---|---|");
    for (const [id, t] of byName(items)) out.push(`| ${id} | ${t.name} | ${t.qty} | ${MD_BASIS[basis(t.sources)]} |`);
    out.push("");
  }
  return out.join("\n");
}

export interface RebuildResult {
  partTypes: number;
  parts: number;
  files: string[];
}

// Writes the three generated files of a workspace's inventory folder from its stock.
export function rebuildInventory(dir: string): RebuildResult {
  const from = stockFiles(dir);
  const lots = stockLots(from);
  const files: [string, string][] = [
    ["inventory-bricklink.xml", bricklinkXml(lots)],
    ["inventory-by-part.csv", byPartCsv(lots)],
    ["inventory-for-claude.md", forClaudeMd(lots, toldBy(from.catalogJson))],
  ];
  for (const [name, text] of files) writeFileSync(join(dir, name), text);
  const parts = totals(lots);
  return { partTypes: parts.size, parts: [...parts.values()].reduce((n, t) => n + t.qty, 0), files: files.map(([name]) => join(dir, name)) };
}
