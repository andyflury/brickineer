// Inventory rows from LEGO set numbers, read from the Rebrickable API v3 and mapped to BrickLink numbering. Responses are untrusted: only validated fields are kept.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { writeWhole } from "../catalog/geometry-file.ts";
import { isRecord } from "../fields.ts";
import { afterFailure } from "../library/retry.ts";
import type { RetryLimits } from "../library/retry.ts";
import { locked } from "../order/orders.ts";
import { parseRecords, writeCsv } from "./csv.ts";
import { mergeInventory, refuseLoss } from "./merge.ts";
import type { Change, MergeResult } from "./merge.ts";
import { NOT_APPLICABLE, serialiseLots } from "./rebuild.ts";
import type { Lot } from "./rebuild.ts";
import { headerKey } from "../settings.ts";

const REBRICKABLE_API = "https://rebrickable.com/api/v3/lego/";
const TIMEOUT_MS = 60_000;
const RETRY: RetryLimits = { retries: 5, first: 1, most: 120 }; // a longer wait is a quota used up
const MAX_TOLD = 3; // parts of an answer that a reason names
const MAX_PAGES = 50;
const STICKERS = 58; // Rebrickable part category of sticker sheets, which are not building parts

export interface Client {
  apiKey: string;
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
}

export interface SetPart {
  rebrickable: string; // Rebrickable part number
  bricklink: string | null;
  name: string;
  colorId: string | null; // BrickLink colour number
  color: string;
  qty: number;
}

export interface SetInventory {
  set_num: string;
  name: string;
  parts: SetPart[]; // spare parts and stickers left out
  stickers: number;
}

export interface Unmapped {
  set_num: string;
  rebrickable: string;
  name: string;
  missing: ("part" | "colour")[];
}

export interface Proposal {
  sets: { set_num: string; name: string; quantity: number; pieces: number }[];
  lots: Lot[];
  unmapped: Unmapped[];
  stickers: number; // sticker sheets left out
}

const str = (v: unknown, what: string, max = 200): string => {
  if (typeof v !== "string" || v.length > max || /[\r\n]/.test(v)) throw new Error(`Rebrickable response: ${what} is not a short string`);
  return v;
};
const firstId = (v: unknown): string | null => {
  if (!Array.isArray(v) || v.length === 0) return null;
  const id = v[0];
  if (typeof id === "number" && Number.isInteger(id)) return String(id);
  if (typeof id === "string" && /^[A-Za-z0-9.-]{1,40}$/.test(id)) return id;
  return null;
};

// A set number with its variant suffix: 42100 becomes 42100-1.
export function setNumber(arg: string): string {
  const s = arg.trim();
  if (!/^[A-Za-z0-9]{1,20}(-\d{1,3})?$/.test(s)) throw new Error(`not a set number: ${JSON.stringify(arg)}`);
  return s.includes("-") ? s : `${s}-1`;
}

// Rebrickable has nothing at the address asked for; `says` is its answer.
class NotFound extends Error {
  readonly says: string;
  constructor(what: string, says: string) {
    super(`${what}: not found on Rebrickable`);
    this.says = says;
  }
}

// The status of a refusal with Rebrickable's own reason, never with the key.
async function refusalOf(res: Response, { apiKey }: Client): Promise<string> {
  const json: unknown = await res.json().catch(() => null);
  const detail = isRecord(json) && typeof json.detail === "string" ? json.detail.replaceAll(apiKey, "…").slice(0, 200) : "";
  return `HTTP ${res.status}${detail ? `: ${detail}` : ""}`;
}

function parsed(body: string, what: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    throw new Error(`${what}: Rebrickable's answer is not valid JSON`);
  }
}

// One GET with the key. A 429, a server error and a connection lost before the answer is whole are tried again after the wait Retry-After names, or else a doubling one; any other refusal and a wait longer than RETRY allows are final. Errors never carry the key.
async function get(client: Client, url: string, what: string): Promise<unknown> {
  const key = headerKey("rebrickableApiKey", client.apiKey);
  for (let tried = 1; ; tried += 1) {
    let why: string;
    let body = "";
    const res = await client.fetch(url, { headers: { Authorization: `key ${key}`, Accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) }).then(async (r) => {
      if (r.ok) body = await r.text();
      return r;
    }).catch((e: unknown) => (e instanceof Error ? e : new Error(String(e))));
    if (res instanceof Error) why = `Rebrickable could not be reached (${res.message})`;
    else {
      if (res.ok) return parsed(body, what);
      const refusal = await refusalOf(res, client);
      why = `Rebrickable answered ${refusal}`;
      if (res.status === 404) throw new NotFound(what, why);
      if (res.status === 401 || res.status === 403) throw new Error(`${what}: Rebrickable refused the key (${refusal}); check rebrickableApiKey`);
    }
    const next = afterFailure(res instanceof Error ? null : res, tried, RETRY);
    if (next.wait === null) throw new Error(`${what}: ${why}${next.asked === undefined ? "" : ` It asks for a wait of ${next.asked} seconds`}`);
    await client.sleep(next.wait * 1000);
  }
}

// What Rebrickable says of the part that LDraw draws in one file.
export interface LdrawAnswer {
  id: string | null; // its first BrickLink number; null: Rebrickable gives none for certain
  name: string | null;
  says: string; // "Rebrickable", or without a number why, in Rebrickable's own numbers
}

// Asks for the part that LDraw draws in the file of that name. Only a part whose LDraw numbers name the file counts, and only when it is the one.
export async function partByLdraw(id: string, client: Client): Promise<LdrawAnswer> {
  const what = `LDraw part ${id}`;
  const none = (says: string, name: string | null = null): LdrawAnswer => ({ id: null, name, says });
  let json: unknown;
  try {
    json = await get(client, `${REBRICKABLE_API}parts/?ldraw_id=${encodeURIComponent(id)}&inc_part_details=1`, what);
  } catch (e) {
    if (e instanceof NotFound) return none(e.says);
    throw e;
  }
  if (!isRecord(json) || !Array.isArray(json.results)) throw new Error(`${what}: Rebrickable response has no results`);
  const parts = json.results.filter(isRecord).map((p) => {
    const ids = isRecord(p.external_ids) ? p.external_ids : {};
    return { number: String(p.part_num).slice(0, 40), name: p.name, bricklink: ids.BrickLink, ldraw: Array.isArray(ids.LDraw) ? ids.LDraw.map((l) => String(l).slice(0, 40)) : [] };
  });
  const listed = (some: typeof parts): string => {
    const told = some.slice(0, MAX_TOLD).map((p) => `${p.number} (LDraw ${p.ldraw.slice(0, MAX_TOLD).join(", ") || "none"})`).join(", ");
    return some.length > MAX_TOLD ? `${told} and ${some.length - MAX_TOLD} more` : told;
  };
  const drawn = parts.filter((p) => p.ldraw.some((l) => l.toLowerCase() === id));
  if (parts.length === 0) return none("Rebrickable has no part for it");
  if (drawn.length === 0) return none(`Rebrickable answered with other parts: ${listed(parts)}`);
  if (drawn.length > 1) return none(`Rebrickable has ${drawn.length} parts for it: ${listed(drawn)}`);
  const [{ number, name, bricklink }] = drawn;
  const own = typeof name === "string" && name.length <= 200 && !/[\r\n]/.test(name) ? name : null;
  const first = firstId(bricklink);
  if (first === null) return none(`Rebrickable's ${number} has ${bricklink === undefined ? "no BrickLink number" : `the BrickLink number ${JSON.stringify(bricklink).slice(0, 80)}`}`, own);
  return { id: first, name: own, says: "Rebrickable" };
}

function parsePart(json: unknown, i: number): (SetPart & { spare: boolean; sticker: boolean }) {
  if (!isRecord(json) || !isRecord(json.part) || !isRecord(json.color)) throw new Error(`Rebrickable response: result ${i} lacks part or color`);
  const { part, color } = json;
  const qty = json.quantity;
  if (typeof qty !== "number" || !Number.isInteger(qty) || qty < 1) throw new Error(`Rebrickable response: result ${i} quantity is not a whole number`);
  const partIds = isRecord(part.external_ids) ? part.external_ids.BrickLink : undefined;
  const colourIds = isRecord(color.external_ids) && isRecord(color.external_ids.BrickLink) ? color.external_ids.BrickLink : {};
  const colorId = firstId(colourIds.ext_ids);
  const descrs = colourIds.ext_descrs;
  const bricklinkName = Array.isArray(descrs) && Array.isArray(descrs[0]) && typeof descrs[0][0] === "string" ? str(descrs[0][0], `result ${i} colour name`) : null;
  return {
    rebrickable: str(part.part_num, `result ${i} part_num`, 40),
    bricklink: firstId(partIds),
    name: str(part.name, `result ${i} part name`),
    colorId: colorId !== null && /^\d+$/.test(colorId) ? colorId : null,
    color: bricklinkName ?? str(color.name, `result ${i} colour name`),
    qty,
    spare: json.is_spare === true,
    sticker: part.part_cat_id === STICKERS,
  };
}

// Every result of a list, following `next` across pages. A `next` outside the API is refused, so the key goes nowhere else.
async function results(client: Client, first: string, what: string): Promise<unknown[]> {
  const all: unknown[] = [];
  let url: string | null = first;
  for (let page = 0; url !== null; page += 1) {
    if (page === MAX_PAGES) throw new Error(`${what}: more than ${MAX_PAGES} pages`);
    const json = await get(client, url, what);
    if (!isRecord(json) || !Array.isArray(json.results)) throw new Error(`${what}: Rebrickable response lacks results`);
    all.push(...json.results);
    if (json.next === null || json.next === undefined) url = null;
    else if (typeof json.next === "string" && json.next.startsWith(REBRICKABLE_API)) url = json.next;
    else throw new Error(`${what}: Rebrickable response has an unexpected next page`);
  }
  return all;
}

// The set's name and its parts.
export async function fetchSet(client: Client, setNum: string): Promise<SetInventory> {
  const base = `${REBRICKABLE_API}sets/${encodeURIComponent(setNum)}/`;
  const info = await get(client, base, `set ${setNum}`);
  if (!isRecord(info)) throw new Error(`set ${setNum}: Rebrickable response is not an object`);
  const name = str(info.name, `set ${setNum} name`);
  const parts: SetPart[] = [];
  let stickers = 0;
  for (const [i, r] of (await results(client, `${base}parts/?page_size=1000&inc_part_details=1&inc_color_details=1`, `set ${setNum} parts`)).entries()) {
    const { spare, sticker, ...kept } = parsePart(r, i);
    if (spare) continue;
    if (sticker) stickers += kept.qty;
    else parts.push(kept);
  }
  return { set_num: setNum, name, parts, stickers };
}

// Lots with source `set` for every set times its quantity, one per BrickLink part and colour, in first-seen order.
export function propose(sets: { inventory: SetInventory; quantity: number }[]): Proposal {
  const lots = new Map<string, Lot>();
  const unmapped = new Map<string, Unmapped>();
  for (const { inventory, quantity } of sets) {
    for (const p of inventory.parts) {
      const partId = p.bricklink ?? p.rebrickable;
      const colorId = p.colorId ?? NOT_APPLICABLE;
      const missing: Unmapped["missing"] = [...(p.bricklink === null ? ["part" as const] : []), ...(p.colorId === null ? ["colour" as const] : [])];
      if (missing.length > 0) unmapped.set(`${inventory.set_num}:${p.rebrickable}:${p.color}`, { set_num: inventory.set_num, rebrickable: p.rebrickable, name: `${p.name} (${p.color})`, missing });
      const key = `${partId}\t${colorId}`;
      const lot = lots.get(key) ?? { part_id: partId, color_id: colorId, color: p.color, name: p.name, qty: 0, source: "set" as const };
      lot.qty += p.qty * quantity;
      lots.set(key, lot);
    }
  }
  return {
    sets: sets.map(({ inventory, quantity }) => ({ set_num: inventory.set_num, name: inventory.name, quantity, pieces: inventory.parts.reduce((n, p) => n + p.qty, 0) * quantity })),
    lots: [...lots.values()],
    unmapped: [...unmapped.values()],
    stickers: sets.reduce((n, s) => n + s.inventory.stickers * s.quantity, 0),
  };
}

// Set numbers with how often each is given, in first-given order.
export function countSets(args: string[]): { set_num: string; quantity: number }[] {
  const counts = new Map<string, number>();
  for (const a of args) {
    const n = setNumber(a);
    counts.set(n, (counts.get(n) ?? 0) + 1);
  }
  return [...counts].map(([set_num, quantity]) => ({ set_num, quantity }));
}

const SETS_COLUMNS = ["set_num", "name", "quantity", "added"] as const;

type SetRow = Record<string, string>;

// The rows of sets.csv, none when there is no such file. One that lacks a column, holds more than recordSets writes back or has a quantity that is no whole number is refused by name.
function setRows(path: string): SetRow[] {
  if (!existsSync(path)) return [];
  const [text, needs] = [readFileSync(path, "utf8"), { file: basename(path), columns: SETS_COLUMNS }];
  const rows = parseRecords(text, needs);
  refuseLoss(text, needs);
  for (const [i, { quantity }] of rows.entries()) if (!/^\d+$/.test(quantity.trim())) throw new Error(`${needs.file} row ${i + 2}: quantity ${JSON.stringify(quantity)} is not a whole number`);
  return rows;
}

// Writes sets.csv from its rows and the sets merged: a known set's quantity grows, a new set gets a row dated `added`.
function recordSets(file: string, rows: SetRow[], sets: Proposal["sets"], added: string): void {
  for (const s of sets) {
    const row = rows.find((r) => r.set_num === s.set_num);
    if (row) row.quantity = String(Number(row.quantity) + s.quantity);
    else rows.push({ set_num: s.set_num, name: s.name, quantity: String(s.quantity), added });
  }
  writeWhole(file, writeCsv([[...SETS_COLUMNS], ...rows.map((r) => SETS_COLUMNS.map((k) => r[k]))]));
}

type RecordedSet = Proposal["sets"][number] & { before: number }; // before: how many of the set sets.csv holds, before a merge

// The sets of a proposal with how many of each the rows of sets.csv hold.
const withRecorded = (sets: Proposal["sets"], rows: SetRow[]): RecordedSet[] => sets.map((s) => ({ ...s, before: rows.filter((r) => r.set_num === s.set_num).reduce((n, r) => n + Number(r.quantity), 0) }));

// Refuses sets that sets.csv holds already.
function refuseRecorded(sets: RecordedSet[]): void {
  const held = sets.filter((s) => s.before > 0);
  if (held.length === 0) return;
  throw new Error(`nothing was merged: sets.csv holds ${held.map((s) => `${s.set_num} ${s.name} (${s.before} ${s.before === 1 ? "copy" : "copies"})`).join(", ")} already. If the family owns another copy of ${held.length > 1 ? "each" : "it"}, run this with --again`);
}

export interface SetsResult {
  sets: RecordedSet[];
  partTypes: number;
  pieces: number;
  unmapped: Unmapped[];
  stickers: number;
  proposal: string; // the CSV written
  merged?: MergeResult;
}

export interface SetsOptions {
  client: Client;
  inventoryDir: string;
  outDir: string; // the proposal goes to <outDir>/inventory/
  merge: boolean;
  again?: boolean; // merges a set that sets.csv holds already, as another copy
  now?: Date;
}

// Fetches every set, writes the proposal CSV, and with `merge` merges it into the inventory and records the sets. Without `again` one set that sets.csv holds already refuses the whole merge.
export async function importSets(args: string[], options: SetsOptions): Promise<SetsResult> {
  const wanted = countSets(args);
  if (wanted.length === 0) throw new Error("no set numbers given");
  const fetched = [];
  for (const w of wanted) fetched.push({ inventory: await fetchSet(options.client, w.set_num), quantity: w.quantity });
  const proposal = propose(fetched);
  const now = options.now ?? new Date();
  const dir = join(options.outDir, "inventory");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `sets-${now.toISOString().slice(0, 19).replaceAll(":", "-")}.csv`);
  writeFileSync(file, serialiseLots(proposal.lots));
  const setsFile = join(options.inventoryDir, "sets.csv");
  const result = {
    partTypes: new Set(proposal.lots.map((l) => l.part_id)).size, pieces: proposal.lots.reduce((n, l) => n + l.qty, 0),
    unmapped: proposal.unmapped, stickers: proposal.stickers, proposal: file,
  };
  if (!options.merge) return { sets: withRecorded(proposal.sets, setRows(setsFile)), ...result };
  const changes: Change[] = proposal.lots.map((l) => ({ ...l, source: "set", notFromOrder: true }));
  return locked(options.inventoryDir, () => {
    const known = setRows(setsFile); // read before the merge, so that a refusal of either file leaves both as they were
    const sets = withRecorded(proposal.sets, known);
    if (!options.again) refuseRecorded(sets);
    const merged = mergeInventory(options.inventoryDir, changes, now, () => recordSets(setsFile, known, proposal.sets, now.toISOString().slice(0, 10)));
    return { sets, ...result, merged };
  });
}
