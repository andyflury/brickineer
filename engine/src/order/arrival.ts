// `brickineer order --arrived <n>`: the parts of a paid order go into inventory.csv.
import { readFileSync } from "node:fs";
import { writeWhole } from "../catalog/geometry-file.ts";
import { refuseLoss } from "../inventory/merge.ts";
import { parseLots, rebuildInventory, serialiseLots } from "../inventory/rebuild.ts";
import type { Lot } from "../inventory/rebuild.ts";
import { editedMeanwhile, lotsOf } from "../inventory/stock.ts";
import { workspace } from "../paths.ts";
import { changeOrder, hashOf, isPaid, locked, orderOf, readOrders, refuseArriving, stockLines } from "./orders.ts";
import type { OrderRecord } from "./orders.ts";

export interface Arrival {
  n: number;
  title: string;
  state: "arrived";
  parts: number;
  says: string;
}

// The lots with those of an order added, each to the `counted` row of its part and colour or else as a row of its own.
function withArrived(lots: Lot[], arrived: Lot[]): Lot[] {
  const out = lots.map((l) => ({ ...l }));
  for (const lot of arrived) {
    const row = out.find((l) => l.part_id === lot.part_id && l.color_id === lot.color_id && l.source === lot.source);
    if (row) row.qty += lot.qty;
    else out.push(lot);
  }
  return out;
}

// Puts the parts of order `n` into inventory.csv, once: the order first notes the hash of that file without them and with them, and a run after a break goes on where that hash says it stopped. An inventory.csv that is neither is left alone.
export const recordArrival = (n: number): Arrival => locked(workspace().inventoryDir, () => {
  const ws = workspace();
  const orders = readOrders();
  const order = orderOf(orders, n);
  const change = (over: Partial<OrderRecord>): OrderRecord => changeOrder((all) => ({ ...orderOf(all, n), ...over }));
  const done = (says: string): Arrival => ({ n, title: order.title, state: "arrived", parts: order.lines.reduce((sum, l) => sum + l.count, 0), says });
  if (order.state === "arrived") return done("this order was recorded as arrived before, and nothing was changed");
  if (!isPaid(order)) throw new Error(`order ${n} is ${order.state}, so none of its parts can have arrived${order.state === "open" ? "; brickineer order asks the shop whether it is paid meanwhile" : ""}`);
  refuseArriving(orders, n);
  const text = readFileSync(ws.inventoryLotsCsv, "utf8");
  const now = hashOf(text);
  if (now !== order.arriving?.after) {
    if (order.arriving !== undefined && now !== order.arriving.before) throw new Error(editedMeanwhile(n, ws.inventoryLotsCsv));
    refuseLoss(text);
    const next = serialiseLots(withArrived(parseLots(text), lotsOf(stockLines(order), "counted", ws.catalogJson)));
    change({ arriving: { before: now, after: hashOf(next) } });
    writeWhole(ws.inventoryLotsCsv, next);
  }
  rebuildInventory(ws.inventoryDir);
  change({ state: "arrived", arriving: undefined });
  return done("the parts are in inventory.csv; run brickineer catalog build next");
});
