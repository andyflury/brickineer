// The folder out/order/<first model>/ that a preparation leaves and --send takes, and the copies of the models from before an order.
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { isRecord } from "../fields.ts";
import { stockLots } from "../inventory/stock.ts";
import type { ShopOrder } from "../library/contract.ts";
import { modelName, workspace } from "../paths.ts";
import { fits, hashOf } from "./orders.ts";
import type { OrderedWheel, OrderRecord } from "./orders.ts";

export interface Prepared {
  preparedAt: string; // ISO
  whole: boolean;
  models: { name: string; dir: string; files: string }[]; // files: see modelHash
  stock: string; // see stockHash
  order: ShopOrder;
  wheels?: OrderedWheel[]; // as in the record of an order
  steps?: number[];
  starts?: number[];
}

// A path in the workspace, given from its folder. Refuses one on which a symbolic link lies, so that nothing outside is sent, written or deleted.
function inside(path: string): string {
  let at = workspace().dir;
  for (const name of path.split("/")) {
    at = join(at, name);
    if (lstatSync(at, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`${at} is a symbolic link, and an order uses only folders and files of the workspace itself; remove the link, then ask again`);
  }
  return at;
}

export const preparedDir = (model: string): string => inside(`out/order/${model}`);
export const preparedFile = (model: string, name: string): string => inside(`out/order/${model}/${name}`);
const orderFile = (model: string): string => preparedFile(model, "order.json");
const claimedFile = (model: string): string => preparedFile(model, "order.sending.json"); // order.json while one command sends it

const isPrepared = (v: unknown, model: string): v is Prepared => isRecord(v) && fits("sentAt", v.preparedAt) && fits("wheels", v.wheels) && fits("steps", v.steps) && fits("starts", v.starts)
  && Array.isArray(v.models) && fits("models", v.models.map((m) => (isRecord(m) && typeof m.dir === "string" && modelName(m.dir) === m.name ? m.name : null))) && v.models[0].name === model;

// What was prepared for a model, null where nothing is.
export function readPrepared(model: string): Prepared | null {
  const file = orderFile(model);
  if (!existsSync(file)) return null;
  try {
    const prepared: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (isPrepared(prepared, model)) return prepared;
  } catch { /* told below */ }
  throw new Error(`${file} cannot be read; prepare the order anew`);
}

export const isClaimed = (model: string): boolean => existsSync(claimedFile(model));

// Takes what was prepared for a model, so that no other command sends it too. False where another has taken it.
export function claimPrepared(model: string): boolean {
  try {
    renameSync(orderFile(model), claimedFile(model));
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw e;
  }
}

// Gives back what claimPrepared took and was not ordered, unless an order was prepared anew meanwhile.
export function releasePrepared(model: string): void {
  if (isClaimed(model) && !existsSync(orderFile(model))) renameSync(claimedFile(model), orderFile(model));
}

// The hash of the files in a model's folder that say what it is built of: its code, its .mpd and an imported one's LDraw file.
export const modelHash = (dir: string): string => hashOf(JSON.stringify(readdirSync(dir).filter((f) => /\.(ts|json|mpd)$/.test(f)).sort().map((f) => [f, hashOf(readFileSync(join(dir, f)))])));

// The hash of what the family has, without the names of the parts.
export const stockHash = (): string => hashOf(JSON.stringify(stockLots().map((l) => [l.part_id, l.color_id, l.qty, l.source])));

const copyOf = (model: string): string => inside(`out/order-kept/next/${model}`); // made before a model is changed for an order

export const hasCopy = (models: string[]): boolean => models.some((m) => existsSync(copyOf(m)));

// Ends the sending of each order the record holds as open while what was prepared for it is still there, taken or not: moves the copies of its models to the folder the record names, then deletes order.json, so that a sending broken off is ended by the next command. The paths of every order are looked at before anything is moved.
export function finishSent(orders: OrderRecord[]): void {
  const all = orders.map(({ state, kept, models }) => ({
    prepared: [orderFile(models[0]), claimedFile(models[0])], open: state === "open", copies: kept === null ? [] : models.map((m) => ({ from: copyOf(m), to: inside(`${kept}/${m}`) })),
  }));
  for (const { prepared, open, copies } of all) {
    if (!open || !prepared.some((file) => existsSync(file))) continue;
    for (const { from, to } of copies) {
      if (!existsSync(from)) continue;
      rmSync(to, { recursive: true, force: true });
      mkdirSync(dirname(to), { recursive: true });
      renameSync(from, to);
    }
    for (const file of prepared) rmSync(file, { force: true });
  }
}
