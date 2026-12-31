// A played Brickineer shop: a fetch that reads every request by the contract's own parsers, and a workspace with models that order from it.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { linkApp } from "../../engine/src/doctor.ts";
import { toMpd } from "../../engine/src/dsl/ldraw-output.ts";
import type { Model } from "../../engine/src/dsl/model.ts";
import { rebuildInventory } from "../../engine/src/inventory/rebuild.ts";
import { parseShopCheckRequest, parseShopOrder } from "../../engine/src/library/contract.ts";
import type { ShopCheckLine, ShopLine, ShopOrder, ShopStatus } from "../../engine/src/library/contract.ts";
import type { OrderRecord } from "../../engine/src/order/orders.ts";
import { PICTURE_FILES } from "../../engine/src/order/pictures.ts";
import type { Shop } from "../../engine/src/order/shop.ts";
import { APP, WORKSPACE_ENV, workspacePaths } from "../../engine/src/paths.ts";
import type { WorkspacePaths } from "../../engine/src/paths.ts";
import { copyWorkspace, NO_STOCK } from "./workspace.ts";

export const SITE = "https://shop.test";
export const NOW = "2026-12-29T10:00:00.000Z";
export const LATER = "2026-12-30T10:00:00.000Z"; // when a link of an order from NOW ends
export const codeOf = (n: number): string => String(n).padStart(43, "a");
export const PRICE = 10; // of a piece

export interface Call { method: string; path: string; body: string }

export interface Played {
  shop: Shop;
  calls: Call[];
  said: string[];
  waits: number[]; // ms
  sent: { order: ShopOrder; fields: string[]; bytes: Record<string, string> }[];
  orders: Map<string, ShopStatus>; // by code
  countries: string[];
  stock: (line: ShopLine, check: number) => ShopCheckLine; // what line is there, by the number of the check from 1
  answer: ((call: Call) => Response | undefined) | null; // in place of the shop's own
  clock: string;
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response => new Response(JSON.stringify(body), { status, headers });
export const THERE: ShopCheckLine = { available: true };

export function playShop(): Played {
  let checks = 0;
  const p: Played = {
    calls: [], said: [], waits: [], sent: [], orders: new Map(), countries: ["CH", "DE"], stock: () => THERE, answer: null, clock: NOW,
    shop: {
      client: { site: SITE, sleep: async (ms) => void p.waits.push(ms), fetch: async (input, init) => {
        const request = new Request(input as string, init);
        const { pathname: path, origin } = new URL(request.url);
        assert.equal(origin, SITE);
        const form = path === "/api/shop/orders" ? await request.clone().formData() : null;
        const call = { method: request.method, path, body: form ? String(form.get("order")) : await request.text() };
        p.calls.push(call);
        const own = p.answer?.(call);
        if (own) return own;
        if (path === "/api/shop") return json({ countries: p.countries });
        if (path === "/api/shop/check") {
          const asked = parseShopCheckRequest(call.body);
          assert.ok(typeof asked !== "string", String(asked));
          checks += 1;
          const lines = asked.lines.map((l) => p.stock(l, checks));
          if (!lines.every((l) => l.available)) return json({ currency: "CHF", lines });
          return json({ currency: "CHF", lines: asked.lines.map((l) => ({ available: true, price: l.count * PRICE })), total: asked.lines.reduce((n, l) => n + l.count * PRICE, 500) });
        }
        if (form) {
          const order = parseShopOrder(call.body);
          assert.ok(typeof order !== "string", String(order));
          const files = await Promise.all([...form].flatMap(([name, f]) => (typeof f === "string" ? [] : [f.text().then((text) => [name, `${f.type} ${text}`] as const)])));
          p.sent.push({ order, fields: [...form.keys()], bytes: Object.fromEntries(files) });
          const code = codeOf(100 + p.sent.length);
          p.orders.set(code, { state: "open", expiresAt: LATER });
          return json({ link: `${SITE}/shop/order/${code}`, expiresAt: LATER }, 201);
        }
        const status = p.orders.get(path.split("/")[4]);
        if (!status) return json({ error: "no such order" }, 404);
        if (request.method === "DELETE") {
          if (status.state === "paid" || status.state === "shipped") return json({ error: "this order is paid" }, 409);
          status.state = "closed";
        }
        return json(status);
      } },
      say: (line) => p.said.push(line), now: () => new Date(p.clock),
      draw: async (dir) => { for (const [name, file] of Object.entries(PICTURE_FILES)) writeFileSync(join(dir, file), `drawn ${name}`); },
    },
  };
  return p;
}

// Runs with a workspace of its own, active meanwhile, with the fixture's catalog, changed by `catalog`, and an inventory of `rows`.
export async function inWorkspace(rows: string[], does: (ws: WorkspacePaths) => Promise<void> | void, catalog: (parts: Record<string, unknown>[]) => void = () => {}): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "brickineer-order-"));
  const [ws, before] = [workspacePaths(root), process.env[WORKSPACE_ENV]];
  try {
    copyWorkspace(root, NO_STOCK);
    linkApp(root, APP);
    const held = JSON.parse(readFileSync(ws.catalogJson, "utf8")) as { parts: Record<string, unknown>[] };
    catalog(held.parts);
    writeFileSync(ws.catalogJson, JSON.stringify(held));
    mkdirSync(ws.inventoryDir);
    writeFileSync(ws.inventoryLotsCsv, ["part_id,color_id,color,name,qty,source", ...rows, ""].join("\n"));
    process.env[WORKSPACE_ENV] = root;
    rebuildInventory(ws.inventoryDir);
    await does(ws);
  } finally {
    process.env[WORKSPACE_ENV] = before;
    rmSync(root, { recursive: true, force: true });
  }
}

export interface Built { steps?: [part: string, colour: number, count: number][][]; buy?: boolean; title?: string | null; language?: string; mpd?: boolean }

// Writes a model of parts that stand apart, with its .mpd.
export async function writeModel(ws: WorkspacePaths, name: string, { steps = [[["32198", 4, 5], ["3713", 0, 1]]], buy = true, title = "Kleiner Wagen", language, mpd = true }: Built = {}): Promise<string> {
  const dir = join(ws.modelsDir, name);
  mkdirSync(dir, { recursive: true });
  let x = 0;
  const lines = steps.flatMap((parts, i) => [...parts.flatMap(([part, color, count]) => Array.from({ length: count }, () => `  s.on(${JSON.stringify(part)}, [${4 * (x++)}, 0, 0], "z", { color: ${color}, label: ${JSON.stringify(`own ${part}`)} });`)), `  s.step("Step ${i + 1}");`]);
  writeFileSync(join(dir, "model.ts"), `import { Sketch } from ${JSON.stringify(pathToFileURL(join(APP, "engine/src/sketch/sketch.ts")).href)};
${title === null ? "" : `export const title = ${JSON.stringify(title)};\n`}${language === undefined ? "" : `export const language = ${JSON.stringify(language)};\n`}export default () => {
  const s = new Sketch(${JSON.stringify(name)}, { stepLimit: null${buy ? ", buy: true" : ""} });
${lines.join("\n")}
  return s.build();
};
`);
  if (mpd) writeFileSync(join(dir, `${name}.mpd`), toMpd(((await import(pathToFileURL(join(dir, "model.ts")).href)) as { default: () => Model }).default()));
  return dir;
}

export const record = (n: number, over: Partial<OrderRecord> = {}): OrderRecord => ({
  n, code: codeOf(n), models: ["cart"], whole: true, title: "Kleiner Wagen", country: "CH", sentAt: "2026-12-28T10:00:00.000Z", expiresAt: "2026-12-29T09:00:00.000Z",
  lines: [{ part: "32198", colour: 4, count: 5 }], kept: null, state: "open", ...over,
});

export const textOf = (file: string): string | null => (existsSync(file) ? readFileSync(file, "utf8") : null);
