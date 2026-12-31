// Applies confirmed inventory changes to inventory.csv and processed-photos.txt, then regenerates the derived files.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { writeWhole } from "../catalog/geometry-file.ts";
import { isRecord } from "../fields.ts";
import { parseCsv } from "./csv.ts";
import { loadCatalog } from "../catalog/load.ts";
import { familyOf } from "../checks/inventory.ts";
import { isOverdue, isPaid, locked, mayHaveCome, readOrders, refuseArriving, withoutShop } from "../order/orders.ts";
import type { OrderRecord } from "../order/orders.ts";
import { basis, LOT_COLUMNS, SOURCES, parseLots, rebuildInventory, serialiseLots } from "./rebuild.ts";
import type { Lot, RebuildResult, Source } from "./rebuild.ts";

export type OnHand = Exclude<Source, "ordered">; // a row `ordered` is of an earlier purchase, and no change makes one

const ON_HAND = SOURCES.filter((s): s is OnHand => s !== "ordered");

export interface Change {
  part_id: string;
  color_id: string;
  color: string;
  name: string;
  qty: number;
  source: OnHand;
  photo?: string; // the photo the parts were counted from, recorded in processed-photos.txt
  replace?: boolean; // the count of all there are of the part in the colour, in place of every row of it, for a recount; with 0 no row is left
  notFromOrder?: boolean; // the parts did not come in the parcel of an order that has not arrived, nor are they those of a row `ordered`
}

export interface RowDiff {
  part_id: string;
  color_id: string;
  before: { qty: number; source: Source } | null;
  after: { qty: number; source: Source } | null; // null: there is none
}

export interface MergeResult {
  rows: RowDiff[];
  photos: string[]; // newly recorded photo names
  rebuild: RebuildResult;
}

const text = (v: unknown, key: string, i: number): string => {
  if (typeof v !== "string" || v.trim() === "" || /[\r\n]/.test(v)) throw new Error(`change ${i}: ${key} must be a non-empty single-line string`);
  return v.trim();
};

export function parseChanges(json: unknown): Change[] {
  if (!Array.isArray(json)) throw new Error("changes must be a JSON array");
  return json.map((c, i): Change => {
    if (!isRecord(c)) throw new Error(`change ${i}: not an object`);
    const qty = c.qty;
    if (typeof qty !== "number" || !Number.isInteger(qty) || qty < (c.replace === true ? 0 : 1)) throw new Error(`change ${i}: qty must be a whole number of at least 1, or 0 with replace`);
    const source = text(c.source, "source", i);
    if (!(ON_HAND as string[]).includes(source)) throw new Error(`change ${i}: source must be one of ${ON_HAND.join(", ")}`);
    const colorId = text(c.color_id, "color_id", i);
    if (!/^\d+$/.test(colorId)) throw new Error(`change ${i}: color_id must be a BrickLink colour number`);
    if (c.replace !== undefined && typeof c.replace !== "boolean") throw new Error(`change ${i}: replace must be a boolean`);
    if (c.notFromOrder !== undefined && typeof c.notFromOrder !== "boolean") throw new Error(`change ${i}: notFromOrder must be a boolean`);
    if (c.photo === undefined && source !== "set" && !c.replace) throw new Error(`change ${i}: photo is required unless source is set or the change has replace`);
    return {
      part_id: text(c.part_id, "part_id", i), color_id: colorId, color: text(c.color, "color", i), name: text(c.name, "name", i),
      qty, source: source as OnHand, ...(c.photo === undefined ? {} : { photo: text(c.photo, "photo", i) }), ...(c.replace ? { replace: true } : {}), ...(c.notFromOrder ? { notFromOrder: true } : {}),
    };
  });
}

// Count reliability, higher is less reliable: counted and set are exact, scan is reliable, estimate is rough.
const RANK: Record<OnHand, number> = { counted: 0, set: 0, scan: 1, estimate: 2 };

// Adds a change to a row of its part and colour, the one of its source where there are several, which keeps the less reliable count basis, and its own on a tie. Where one of the rows is `ordered` nothing is added.
function addTo(own: Lot[], { source, qty }: Change, name: string): Lot {
  const lot = own.find((l) => l.source === source) ?? own[0];
  if (lot.source === "ordered" || own.some((l) => l.source === "ordered")) throw new Error(`${name}: cannot add ${source} parts to an ordered lot; once the ordered parts have arrived, use replace with the full count on hand; parts that are not those ordered are sent with "notFromOrder": true`);
  lot.qty += qty;
  if (RANK[source] > RANK[lot.source]) lot.source = source;
  return lot;
}

// A change with notFromOrder leaves a row `ordered` as it is and goes to a row beside it; one with replace takes the place of every row.
export function applyChanges(lots: Lot[], changes: Change[]): { lots: Lot[]; rows: RowDiff[] } {
  let out = lots.map((l) => ({ ...l }));
  const rows: RowDiff[] = [];
  for (const c of changes) {
    const after = c.qty === 0 ? null : { qty: c.qty, source: c.source };
    const own = out.filter((l) => l.part_id === c.part_id && l.color_id === c.color_id && (c.replace || !c.notFromOrder || l.source !== "ordered"));
    if (own.length === 0) {
      if (after !== null) out.push({ part_id: c.part_id, color_id: c.color_id, color: c.color, name: c.name, ...after });
      rows.push({ part_id: c.part_id, color_id: c.color_id, before: null, after });
      continue;
    }
    if (!c.replace) {
      const before = own.map((l) => ({ ...l }));
      const lot = addTo(own, c, `${c.part_id}/${c.color_id}`);
      const { qty, source } = before[own.indexOf(lot)];
      rows.push({ part_id: c.part_id, color_id: c.color_id, before: { qty, source }, after: { qty: lot.qty, source: lot.source } });
      continue;
    }
    const before = { qty: own.reduce((n, l) => n + l.qty, 0), source: basis(new Set(own.map((l) => l.source))) };
    const first = after === null ? null : Object.assign(own[0], after);
    out = out.filter((l) => l === first || !own.includes(l));
    rows.push({ part_id: c.part_id, color_id: c.color_id, before, after });
  }
  return { lots: out, rows };
}

// Refuses a file, the inventory unless another is named, with a column or a value that a write of `columns` alone would not keep. A column without a name counts only when a row has a value in it.
export function refuseLoss(text: string, { file, columns }: { file: string; columns: readonly string[] } = { file: "inventory.csv", columns: LOT_COLUMNS }): void {
  const [header = [], ...rows] = parseCsv(text, file);
  const keep = `keep it in another file, ${file} holds ${columns.join(", ")}`;
  const lost = header.filter((name, i) => !columns.includes(name) && (name !== "" || rows.some((r) => (r[i] ?? "") !== "")));
  if (lost.length > 0) throw new Error(`${file}: a merge would lose the column ${lost.map((name) => JSON.stringify(name)).join(", ")}; ${keep}`);
  for (const [i, row] of rows.entries()) {
    const beyond = row.slice(header.length).find((value) => value !== "");
    if (beyond !== undefined) throw new Error(`${file} row ${i + 2}: a merge would lose ${JSON.stringify(beyond)}, which stands beyond the last column; ${keep}`);
  }
}

// Refuses changes that add from a photo counted before; one with replace passes.
function refuseCounted(changes: Change[], counted: Set<string>): void {
  const again = [...new Set(changes.flatMap((c) => (c.photo !== undefined && !c.replace && counted.has(c.photo) ? [c.photo] : [])))];
  if (again.length === 0) return;
  throw new Error(`nothing was merged: ${again.join(", ")} ${again.length > 1 ? "were" : "was"} counted before, as processed-photos.txt says. To correct a count, send the part's new total with "replace": true; another photo of the same name needs a name of its own`);
}

// Refuses changes to a part, in any colour, that lies itself or as an equivalent in an order whose parcel may have come and is not recorded; one with notFromOrder passes.
function refuseOrdered(changes: Change[], orders: OrderRecord[], now: Date): void {
  const lines = orders.filter((o) => mayHaveCome(o, now)).flatMap((order) => [...order.lines, ...(order.wheels ?? [])].map(({ part }) => ({ order, part })));
  if (lines.length === 0) return;
  const catalog = loadCatalog();
  const same = (part: string, id: string): boolean => part === id || [[part, id], [id, part]].some(([a, b]) => catalog.has(a) && familyOf(catalog.get(a)!).includes(b));
  for (const { part_id, notFromOrder } of changes) {
    const found = notFromOrder ? undefined : lines.find((l) => same(l.part, part_id));
    if (found === undefined) continue;
    const { order, part } = found;
    const { n, state } = order;
    const stands = isPaid(order)
      ? `which is ${state} and counts as stock already. When its parcel has come, run brickineer order --arrived ${n} first, and send what was counted otherwise with "replace": true.`
      : `which may be paid by now. Run brickineer order first, which asks the shop, then this again.${isOverdue(order, now) ? ` ${withoutShop(order)}` : ""}`;
    throw new Error(`nothing was merged: ${part_id} is ${part === part_id ? "" : `counted together with ${part}, which is `}in order ${n}, ${stands} Parts that did not come in it are sent with "notFromOrder": true`);
  }
}

// Reads and writes inventory.csv and processed-photos.txt in <dir>, then rebuilds the generated files. The photos are written after the parts, never before, and `record`, which writes down what else the parts came from, runs after both and before the rebuild.
export const mergeInventory = (dir: string, changes: Change[], now = new Date(), record?: () => void): MergeResult => locked(dir, () => {
  const csv = join(dir, "inventory.csv");
  const orders = readOrders(join(dir, "orders.json"));
  refuseArriving(orders);
  refuseOrdered(changes, orders, now);
  const inventory = readFileSync(csv, "utf8");
  const photosFile = join(dir, "processed-photos.txt");
  const known = existsSync(photosFile) ? readFileSync(photosFile, "utf8") : "";
  const seen = new Set(known.split(/\r?\n/).filter(Boolean));
  refuseCounted(changes, seen);
  const { lots, rows } = applyChanges(parseLots(inventory), changes);
  refuseLoss(inventory);
  const photos = [...new Set(changes.flatMap((c) => (c.photo === undefined ? [] : [c.photo])))].filter((p) => !seen.has(p));
  writeWhole(csv, serialiseLots(lots));
  if (photos.length > 0) writeFileSync(photosFile, `${known}${known === "" || known.endsWith("\n") ? "" : "\n"}${photos.map((p) => `${p}\n`).join("")}`);
  record?.();
  return { rows, photos, rebuild: rebuildInventory(dir) };
});
