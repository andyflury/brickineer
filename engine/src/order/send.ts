// `brickineer order <model> --send`: the prepared folder goes to the shop as it is, and the order into the record.
import { existsSync, readFileSync } from "node:fs";
import { parseShopOrder, SHOP_PICTURES } from "../library/contract.ts";
import { modelDir, modelName } from "../paths.ts";
import { changeOrder, keptFor, readOrders } from "./orders.ts";
import { PICTURE_FILES } from "./pictures.ts";
import { refuseOpen } from "./prepare.ts";
import { claimPrepared, finishSent, hasCopy, isClaimed, modelHash, preparedFile, readPrepared, releasePrepared, stockHash } from "./prepared.ts";
import { postOrder } from "./shop.ts";
import type { Shop } from "./shop.ts";
import { knownOrders } from "./states.ts";

const VALID_MS = 24 * 60 * 60_000; // of a preparation

export interface SentOrder {
  n: number;
  link: string;
  expiresAt: string;
}

// Sends what was prepared for a model, once. Refused where an order of its models can still be paid, where the preparation is older than a day, and where the stock or the files of a model are others by now, and where another command is sending it. Where the shop refuses or its answer is lost the preparation stays. The record is written before anything of the folder is moved or deleted.
export async function sendOrder(target: string, shop: Shop): Promise<SentOrder> {
  const model = modelName(modelDir(target));
  const orders = await knownOrders(shop);
  const prepared = readPrepared(model);
  const models = prepared?.models.map((m) => m.name) ?? [model];
  refuseOpen(orders, models, shop);
  const anew = `prepare the order anew with brickineer order ${models.join(" ")} --country <code>${prepared?.whole === false ? " --missing" : ""}`;
  const taken = `what was prepared for ${model} is being sent by another command. Wait until that has ended; where it was broken off, ${anew}`;
  if (prepared === null && isClaimed(model)) throw new Error(taken);
  if (prepared === null) throw new Error(`nothing is prepared for ${model}; ${anew}`);
  if (stockHash() !== prepared.stock) throw new Error(`what the family has changed since the order was prepared; ${anew}`);
  if (shop.now().getTime() - Date.parse(prepared.preparedAt) > VALID_MS) throw new Error(`the order was prepared on ${prepared.preparedAt}, more than a day ago; ${anew}`);
  const other = prepared.models.find((m) => !existsSync(m.dir) || modelHash(m.dir) !== m.files);
  if (other) throw new Error(`${other.name} has changed since the order was prepared; ${anew}`);
  const raw = JSON.stringify(prepared.order);
  const order = parseShopOrder(raw);
  if (typeof order === "string") throw new Error(`the prepared order cannot be sent: ${order}; ${anew}`);

  const copied = hasCopy(models);
  const form = new FormData();
  form.set("order", raw);
  for (const [name, file] of Object.entries(PICTURE_FILES)) form.set(name, new File([readFileSync(preparedFile(model, file))], file, { type: SHOP_PICTURES[name as keyof typeof PICTURE_FILES].type }));
  if (!claimPrepared(model)) throw new Error(taken);
  const { link, expiresAt, code } = await postOrder(shop, form, order.lines, order.country, models.join(" "), `brickineer order ${model} --send`).catch((e: unknown) => {
    releasePrepared(model);
    throw e;
  });
  const { whole, wheels, steps, starts } = prepared;
  const { n } = changeOrder((all) => {
    const next = Math.max(0, ...all.map((o) => o.n)) + 1;
    return {
      n: next, code, models, whole, title: order.title, country: order.country, sentAt: shop.now().toISOString(), expiresAt,
      lines: order.lines.map(({ part, colour, count }) => ({ part, colour, count })), ...(wheels ? { wheels } : {}), ...(steps && starts ? { steps, starts } : {}), kept: copied ? keptFor(next) : null, state: "open",
    };
  });
  finishSent(readOrders());
  return { n, link, expiresAt };
}
