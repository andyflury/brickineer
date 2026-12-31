// The record of a family's orders at the Brickineer shop, inventory/orders.json of its workspace. An order's code stands in this file alone and in no message.
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { writeWhole } from "../catalog/geometry-file.ts";
import { isRecord } from "../fields.ts";
import { PART_ID, SHOP_CODE, SHOP_STATES } from "../library/contract.ts";
import type { ShopLine } from "../library/contract.ts";
import { workspace } from "../paths.ts";

export const ORDER_STATES = [...SHOP_STATES, "arrived"] as const; // a state only moves to a later one
export type OrderState = (typeof ORDER_STATES)[number];

// Wheels with their tyres, which a model and the catalog know as one part and the lines hold as two.
export interface OrderedWheel extends ShopLine {
  pieces: Pick<ShopLine, "part" | "colour">[]; // the rim and the tyre, each once a wheel
}

export interface OrderRecord {
  n: number; // in this file, from 1
  code: string; // the end of the link
  models: string[]; // folder names, the first one names the prepared folder
  whole: boolean; // every part of one model, not the missing ones alone
  title: string;
  country: string;
  sentAt: string; // ISO
  expiresAt: string; // ISO, of the link
  unpaidAt?: string; // ISO, when the shop last said that it is open
  lines: ShopLine[];
  wheels?: OrderedWheel[]; // of the lines, those that make a wheel with its tyre
  steps?: number[]; // of a whole model with bags: the pieces each step adds
  starts?: number[]; // the index of the step at which each bag begins
  kept: string | null; // keptFor(n), the folder with the models as they were before the order, or null without one
  state: OrderState;
  arriving?: { before: string; after: string }; // while an arrival is written: the hash of inventory.csv without the parts and with them
}

export const hashOf = (data: string | Uint8Array): string => createHash("sha256").update(data).digest("hex");

const isText = (v: unknown): v is string => typeof v === "string" && v !== "";
const isDate = (v: unknown): boolean => isText(v) && !Number.isNaN(Date.parse(v));
const isCount = (v: unknown): boolean => Number.isSafeInteger(v) && (v as number) >= 0;
const isHash = (v: unknown): boolean => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);
const listOf = (v: unknown, is: (x: unknown) => boolean): boolean => Array.isArray(v) && v.every(is);

const isKind = (v: unknown): v is Record<string, unknown> => isRecord(v) && typeof v.part === "string" && PART_ID.test(v.part) && isCount(v.colour);
const isLine = (v: unknown): v is Record<string, unknown> => isKind(v) && isCount(v.count);

// Where the models of order `n` from before it are kept, relative to the workspace.
export const keptFor = (n: number): string => `out/order-kept/${n}`;

const FIELDS: Record<keyof OrderRecord, (v: unknown, order: Record<string, unknown>) => boolean> = {
  n: (v) => isCount(v) && v !== 0,
  code: (v) => typeof v === "string" && SHOP_CODE.test(v),
  models: (v) => listOf(v, (m) => isText(m) && !/[\\/]/.test(m) && m !== "." && m !== "..") && (v as unknown[]).length > 0,
  whole: (v) => typeof v === "boolean",
  title: isText,
  country: isText,
  sentAt: isDate,
  expiresAt: isDate,
  unpaidAt: (v) => v === undefined || isDate(v),
  lines: (v) => listOf(v, isLine),
  wheels: (v) => v === undefined || listOf(v, (w) => isLine(w) && listOf(w.pieces, isKind)),
  steps: (v) => v === undefined || listOf(v, isCount),
  starts: (v) => v === undefined || listOf(v, isCount),
  kept: (v, { n }) => v === null || v === keptFor(n as number),
  state: (v) => ORDER_STATES.some((s) => s === v),
  arriving: (v) => v === undefined || (isRecord(v) && isHash(v.before) && isHash(v.after)),
};

// Whether a value is what an order has in one of its fields.
export const fits = (field: Exclude<keyof OrderRecord, "kept">, v: unknown): boolean => FIELDS[field](v, {});

// The orders of a workspace, none without the file. One that cannot be read is refused with its path and the field, never with what stands there.
export function readOrders(file: string = workspace().ordersJson): OrderRecord[] {
  if (!existsSync(file)) return [];
  let orders: unknown;
  try {
    orders = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    if (e instanceof SyntaxError) throw new Error(`${file} is not valid JSON`);
    throw e;
  }
  if (!Array.isArray(orders)) throw new Error(`${file} is not a JSON array`);
  for (const [i, order] of orders.entries()) {
    const wrong = isRecord(order) ? Object.entries(FIELDS).find(([field, is]) => !is(order[field], order))?.[0] : "it";
    if (wrong !== undefined) throw new Error(`${file}: ${wrong} of entry ${i + 1} is not what an order has there`);
  }
  if (new Set(orders.map((o: OrderRecord) => o.n)).size !== orders.length) throw new Error(`${file} has two orders of one number`);
  return orders as OrderRecord[];
}

// Writes the whole record. Only changeOrder calls it, and the tests.
export const writeOrders = (orders: OrderRecord[], file: string = workspace().ordersJson): void => writeWhole(file, `${JSON.stringify(orders, null, 1)}\n`);

const STALE_MS = 30_000; // the age from which a lock is one of a command that was broken off
const AGAIN_MS = 20;
let held: string | null = null; // the lock this process has

// Runs `work`, which may wait for nothing, while no other command writes the orders or the parts of the inventory folder `dir`.
export function locked<T>(dir: string, work: () => T): T {
  const lock = join(dir, "orders.lock");
  if (held === lock) return work();
  for (;;) {
    try {
      writeFileSync(lock, "", { flag: "wx" });
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      const made = lstatSync(lock, { throwIfNoEntry: false })?.mtimeMs;
      if (made !== undefined && Math.abs(Date.now() - made) > STALE_MS) rmSync(lock, { force: true });
      else Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, AGAIN_MS);
    }
  }
  held = lock;
  try {
    return work();
  } finally {
    held = null;
    rmSync(lock, { force: true });
  }
}

// Writes one order, and is the only way to: `change` gets the orders as the file holds them now and gives back one of them changed, or a new one, and no other order is touched. An order whose state would go back stays as it is. Gives the order as it stands in the file.
export const changeOrder = (change: (orders: OrderRecord[]) => OrderRecord): OrderRecord => locked(workspace().inventoryDir, () => {
  const orders = readOrders();
  const next = change(readOrders());
  const before = orders.find((o) => o.n === next.n);
  if (before !== undefined && ORDER_STATES.indexOf(next.state) < ORDER_STATES.indexOf(before.state)) return before;
  writeOrders(before === undefined ? [...orders, next] : orders.map((o) => (o === before ? next : o)));
  return next;
});

export function orderOf(orders: OrderRecord[], n: number): OrderRecord {
  const order = orders.find((o) => o.n === n);
  if (!order) throw new Error(`there is no order ${n}; brickineer order lists them`);
  return order;
}

// Whether the parts of an order count as stock while they are not in inventory.csv.
export const isPaid = ({ state }: Pick<OrderRecord, "state">): boolean => state === "paid" || state === "shipped";

const DAY_MS = 24 * 60 * 60_000; // less than a parcel takes from the payment on

// What an order brings into the stock: its lines, with each wheel in place of its rim and its tyre.
export const stockLines = ({ lines, wheels = [] }: Pick<OrderRecord, "lines" | "wheels">): ShopLine[] => [
  ...lines.map((l) => ({ ...l, count: l.count - wheels.reduce((n, w) => n + (w.pieces.some((p) => p.part === l.part && p.colour === l.colour) ? w.count : 0), 0) })).filter((l) => l.count > 0),
  ...wheels.map(({ part, colour, count }) => ({ part, colour, count })),
];

// Whether the parcel of an order may have come: it is paid, or it was open when the shop was last asked and that is more than a day ago.
export const mayHaveCome = (order: OrderRecord, now: Date): boolean => isPaid(order) || (order.state === "open" && now.getTime() - Date.parse(order.unpaidAt ?? order.sentAt) > DAY_MS);

// Whether the family may say how an open order ended when the shop cannot: its link ended more than a day ago.
export const isOverdue = ({ state, expiresAt }: OrderRecord, now: Date): boolean => state === "open" && now.getTime() - Date.parse(expiresAt) > DAY_MS;

// What is known of such an order and how the family says what became of it.
export const withoutShop = ({ n, expiresAt }: OrderRecord): string => `Order ${n} was open when the shop last told, and its link ended on ${expiresAt}. If the shop still cannot be asked, the family decides: brickineer order --arrived ${n} --without-shop where it was paid and its parcel has come, brickineer order --drop ${n} --without-shop where it was never paid.`;

// Whether a model has an order that may still be paid, or was.
export const hasOrder = (model: string): boolean => readOrders().some((o) => o.state !== "closed" && o.models.includes(model));

// Refuses while the arrival of an order is half written, but for order `own`, naming the command that ends it.
export function refuseArriving(orders: OrderRecord[], own?: number): void {
  const half = orders.find((o) => o.arriving !== undefined && o.n !== own);
  if (half) throw new Error(`the arrival of order ${half.n} is not finished: run brickineer order --arrived ${half.n}, then this again`);
}

// The steps at which the bags of a model begin: those of its latest whole order that is paid and has bags. `changed`: its steps do not add the pieces they added then, and it has no bags. `sizes`: the pieces each step adds now.
export function bagStarts(model: string, sizes: number[]): { starts: number[]; changed: boolean } {
  const order = readOrders().findLast((o) => o.whole && o.starts !== undefined && (isPaid(o) || o.state === "arrived") && o.models.includes(model));
  if (order === undefined) return { starts: [], changed: false };
  const same = order.steps?.length === sizes.length && order.steps.every((n, i) => n === sizes[i]);
  return same ? { starts: order.starts!, changed: false } : { starts: [], changed: true };
}
