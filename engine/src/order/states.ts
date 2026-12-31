// How the family's orders stand: `brickineer order`, `brickineer order --drop <n>` and what the family says of one the shop cannot tell of.
import { rebuildInventory } from "../inventory/rebuild.ts";
import type { ShopStatus } from "../library/contract.ts";
import { workspace } from "../paths.ts";
import { changeOrder, isOverdue, orderOf, readOrders, withoutShop } from "./orders.ts";
import type { OrderRecord, OrderState } from "./orders.ts";
import { finishSent } from "./prepared.ts";
import { giveUp, linkOf, ShopError, statusOf } from "./shop.ts";
import type { Shop } from "./shop.ts";

export interface Standing {
  n: number;
  title: string;
  models: string[];
  before: OrderState;
  state: OrderState;
  kept: string | null;
  link?: string; // of an open order, and of a closed one, whose page tells its owner whether it was paid
  expiresAt?: string; // while the order is open
  error?: string; // why the shop did not tell; the state is the one from before
}

const UNKNOWN = "The shop does not know this order.";

// Records what the shop says of order `n`, null where it does not know it, and gives the order as it stands then and why the shop's word was none. One that has arrived meanwhile, or is arriving, stays as it is; an open order the shop has forgotten is closed once its link has ended.
function takeOver(n: number, status: ShopStatus | null, now: Date): { order: OrderRecord; error?: string } {
  let error: string | undefined;
  const order = changeOrder((orders) => {
    const own = orderOf(orders, n);
    if (own.arriving !== undefined || own.state === "arrived") return own;
    if (status !== null) return { ...own, ...status, ...(status.state === "open" ? { unpaidAt: now.toISOString() } : {}) };
    if (own.state === "open" && Date.parse(own.expiresAt) <= now.getTime()) return { ...own, state: "closed" };
    if (own.state !== "closed") error = UNKNOWN;
    return own;
  });
  return { order, error };
}

const standing = (shop: Shop, order: OrderRecord, before: OrderState, error?: string): Standing => ({
  n: order.n, title: order.title, models: order.models, before, state: order.state, kept: order.kept,
  ...(order.state === "open" || order.state === "closed" ? { link: linkOf(shop, order) } : {}), ...(order.state === "open" ? { expiresAt: order.expiresAt } : {}), ...(error === undefined ? {} : { error }),
});

// Asks the shop for every order that is open, paid or shipped, one after the other, records each state as it comes, and makes the generated files of the inventory anew. An order whose arrival is half written is not asked for.
export async function askOrders(shop: Shop): Promise<Standing[]> {
  const orders = readOrders();
  if (orders.length === 0) return [];
  finishSent(orders);
  const found: Standing[] = [];
  for (const asked of orders) {
    const before = asked.state;
    let order = asked;
    let error: string | undefined;
    if (order.arriving !== undefined) error = `Its arrival is not finished: run brickineer order --arrived ${order.n}.`;
    else if (before !== "closed" && before !== "arrived") {
      try {
        ({ order, error } = takeOver(asked.n, await statusOf(shop, asked), shop.now()));
      } catch (e) {
        if (!(e instanceof ShopError)) throw e;
        error = isOverdue(asked, shop.now()) ? `${e.message} ${withoutShop(asked)}` : e.message;
      }
    }
    found.push(standing(shop, order, before, error));
  }
  rebuildInventory(workspace().inventoryDir);
  return found;
}

// The same for a command that needs the stock of today: refuses where one order cannot be told, and gives the record.
export async function knownOrders(shop: Shop): Promise<OrderRecord[]> {
  const unknown = (await askOrders(shop)).find((o) => o.error !== undefined);
  if (unknown) throw new ShopError(`How order ${unknown.n} stands cannot be told, and with it what the family has. ${unknown.error}`);
  return readOrders();
}

// Takes the family's word for how an open order ended, for one whose link ended more than a day ago and of which the shop tells nothing. Where the shop does tell, its word counts.
export async function decideWithoutShop(n: number, state: "paid" | "closed", shop: Shop): Promise<void> {
  const order = orderOf(readOrders(), n);
  if (order.state !== "open") return;
  if (!isOverdue(order, shop.now())) throw new Error(`the link of order ${n} ends or ended on ${order.expiresAt}; --without-shop is for one that ended more than a day ago. brickineer order asks how it stands`);
  const status = await statusOf(shop, order).catch((e: unknown) => {
    if (e instanceof ShopError) return null;
    throw e;
  });
  if (status !== null) return void takeOver(n, status, shop.now());
  changeOrder((orders) => {
    const own = orderOf(orders, n);
    return own.state === "open" ? { ...own, state } : own;
  });
}

// Gives up the link of an open order. Where the shop refuses, because it is being paid or is paid, its sentence is told and the state asked for. `alone`: by the family's word, see decideWithoutShop.
export async function dropOrder(n: number, shop: Shop, alone = false): Promise<Standing> {
  const orders = readOrders();
  const order = orderOf(orders, n);
  if (order.state === "closed") return standing(shop, order, "closed");
  if (order.state !== "open") throw new Error(`order ${n} is ${order.state} and cannot be given up here`);
  finishSent(orders);
  let now: OrderRecord;
  let error: string | undefined;
  if (alone) {
    await decideWithoutShop(n, "closed", shop);
    now = orderOf(readOrders(), n);
    if (now.state !== "closed") error = `The order was not given up: the shop can be asked, and it is ${now.state}.`;
  } else {
    const answer = await giveUp(shop, order);
    const refused = answer !== null && "refused" in answer ? answer.refused : null;
    ({ order: now, error } = takeOver(n, refused === null ? answer as ShopStatus | null : await statusOf(shop, order), shop.now()));
    if (refused !== null) error = `The shop does not give the order up: ${refused}`;
  }
  if (now.state !== "open") rebuildInventory(workspace().inventoryDir);
  return standing(shop, now, "open", error);
}
