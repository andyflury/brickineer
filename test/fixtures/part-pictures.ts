// The library's part pictures in memory, and what a card of a page shows of them.
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser, Locator } from "playwright-core";
import type { PictureSource } from "../../engine/src/inventory/pictures.ts";
import type { LibraryClient } from "../../engine/src/library/client.ts";
import { partsUrl, pictureUrl } from "../../engine/src/library/contract.ts";
import type { PartSheets } from "../../engine/src/library/contract.ts";
import type { DrawColoured } from "../../engine/src/shortfall/page.ts";

const SITE = "http://library.test";

// A library that answers each address with what `answer` gives, and 404 where that is null. `asked` lists the addresses in order; nothing waits before a request is tried again.
export function libraryOf(answer: (path: string) => BodyInit | Response | null): { client: LibraryClient; asked: string[] } {
  const asked: string[] = [];
  const fetch = (async (input: string | URL | Request) => {
    const path = String(input).slice(SITE.length);
    asked.push(path);
    const found = answer(path);
    return found instanceof Response ? found : found === null ? Response.json({ error: "not found" }, { status: 404 }) : new Response(found);
  }) as typeof globalThis.fetch;
  return { client: { site: SITE, fetch, sleep: async () => {} }, asked };
}

// A library without pictures; its folder is never made, since nothing is kept.
export const NO_PICTURES: PictureSource = { client: libraryOf(() => null).client, dir: join(tmpdir(), "brickineer-no-pictures") };

// Draws no part in any colour and starts no Chromium.
export const NOT_DRAWN: DrawColoured = async (parts, _size, lost) => parts.map(() => (lost.push("nothing is drawn here"), null));

// The facts of snapshot `version` with these parts in order and these sheets, and the answers of a library that has them.
export function published(version: number, grid: { cols: number; rows: number }, sheets: Buffer[], ids: string[]): { facts: PartSheets; answer: (path: string) => BodyInit | null } {
  let end = 0;
  const at = sheets.map((sheet): [number, number] => [(end += sheet.length) - sheet.length, sheet.length]);
  const facts: PartSheets = { version, sheets: { ...grid, at }, parts: ids.map((id) => ({ id, picture: [end, 1] })) };
  const answers = new Map<string, BodyInit>([[partsUrl(version), JSON.stringify(facts)], ...sheets.map((sheet, i) => [pictureUrl(version, at[i]), new Uint8Array(sheet)] as const)]);
  return { facts, answer: (path) => answers.get(path) ?? null };
}

// A sheet as WebP whose cells of 40 px have these colours, row by row.
export async function drawSheet(browser: Browser, { cols, rows }: { cols: number; rows: number }, colours: string[]): Promise<Buffer> {
  const page = await browser.newPage();
  try {
    return Buffer.from(await page.evaluate(({ cols, rows, colours }) => {
      const canvas = Object.assign(document.createElement("canvas"), { width: 40 * cols, height: 40 * rows });
      const c = canvas.getContext("2d")!;
      for (const [i, colour] of colours.entries()) {
        c.fillStyle = colour;
        c.fillRect(40 * (i % cols), 40 * Math.floor(i / cols), 40, 40);
      }
      return canvas.toDataURL("image/webp", 1).split(",")[1];
    }, { cols, rows, colours }), "base64");
  } finally {
    await page.close();
  }
}

// The colours of an element at its middle and near its four sides, each channel rounded to 0, 128 or 255.
export async function coloursShown(element: Locator): Promise<string[]> {
  const png = (await element.screenshot()).toString("base64");
  return element.page().evaluate(async (data) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const c = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
    c.drawImage(image, 0, 0);
    const places = [[0.5, 0.5], [0.5, 0.06], [0.5, 0.94], [0.06, 0.5], [0.94, 0.5]];
    return places.map(([x, y]) => [...c.getImageData(Math.floor(x * image.width), Math.floor(y * image.height), 1, 1).data.slice(0, 3)].map((v) => Math.min(255, Math.round(v / 127.5) * 128)).join(","));
  }, png);
}
