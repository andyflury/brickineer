// What the family has: the rows of inventory.csv and the parts of every order that is paid and has not arrived. Every surface asks here; only a merge and an arrival, which write inventory.csv, read it themselves.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { kit } from "../kit.ts";
import type { ShopLine } from "../library/contract.ts";
import { hashOf, isPaid, readOrders, stockLines } from "../order/orders.ts";
import { workspace, workspacePaths } from "../paths.ts";
import type { WorkspacePaths } from "../paths.ts";
import { NOT_APPLICABLE, parseLots } from "./rebuild.ts";
import type { Lot, Source } from "./rebuild.ts";
import { toldBy } from "./told.ts";

export type StockFiles = Pick<WorkspacePaths, "inventoryLotsCsv" | "ordersJson" | "catalogJson">;

// The files of an inventory folder and of the workspace round it.
export const stockFiles = (inventoryDir: string): StockFiles => ({
  inventoryLotsCsv: join(inventoryDir, "inventory.csv"), ordersJson: join(inventoryDir, "orders.json"), catalogJson: workspacePaths(dirname(inventoryDir)).catalogJson,
});

// The lines of an order as lots, with the catalog's names and the kit's colours.
export function lotsOf(lines: ShopLine[], source: Source, catalogJson: string): Lot[] {
  if (lines.length === 0) return [];
  const { colourFrom, colourName } = kit().looks.colours;
  const told = toldBy(catalogJson);
  return lines.map(({ part, colour, count }) => ({ part_id: part, color_id: colourFrom.code(colour)?.bricklink ?? NOT_APPLICABLE, color: colourName(colour), name: told(part, part), qty: count, source }));
}

export const editedMeanwhile = (n: number, file: string): string => `${file} was changed while the arrival of order ${n} was half recorded, so nobody can tell whether its parts are in it. Undo that change, run brickineer order --arrived ${n}, then make the change again`;

// The lots of the stock. The parts of an order whose arrival is half written count once: as ordered while inventory.csv lacks them, else as its rows. Where that cannot be told, this fails.
export function stockLots(ws: StockFiles = workspace()): Lot[] {
  const text = readFileSync(ws.inventoryLotsCsv, "utf8");
  const ordered = readOrders(ws.ordersJson).filter(isPaid).filter(({ n, arriving }) => {
    if (arriving === undefined) return true;
    const now = hashOf(text);
    if (now !== arriving.after && now !== arriving.before) throw new Error(editedMeanwhile(n, ws.inventoryLotsCsv));
    return now === arriving.before;
  });
  return [...parseLots(text), ...lotsOf(ordered.flatMap(stockLines), "ordered", ws.catalogJson)];
}
