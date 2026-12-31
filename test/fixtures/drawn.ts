// What pictures show, and the command that draws them.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after } from "node:test";
import { chromium } from "playwright-core";
import type { Page } from "playwright-core";
import type { ModelModule } from "../../engine/src/checks/run.ts";
import type { Model } from "../../engine/src/dsl/model.ts";
import type { ShopLine } from "../../engine/src/library/contract.ts";
import { drawOrder, PICTURE_FILES } from "../../engine/src/order/pictures.ts";
import { APP } from "../../engine/src/paths.ts";
import { open, shut } from "../../engine/src/render/render.ts";
import type { Session } from "../../engine/src/render/render.ts";
import { filesUnder } from "./ldraw.ts";

let decoder: Promise<Page> | undefined;
// A blank browser page in which this process decodes pictures, opened for the first that asks and closed after its tests.
export const blankPage = (): Promise<Page> => (decoder ??= chromium.launch().then((browser) => browser.newPage()));

let session: Promise<Session> | undefined;
// One open renderer for the tests of this process that draw from the fixture workspace's library, opened for the first that asks and shut after them. A test with a workspace of its own opens its own.
export const drawing = (): Promise<Session> => (session ??= open());

after(async () => {
  await (await decoder)?.context().browser()!.close();
  if (session) await shut(await session);
});

export interface PixelStats {
  blue: number; // pixels that are clearly blue
  blueRows: [first: number, last: number]; // the rows between which these lie; the first below the last where there are none
  covered: number; // share of pixels below 245 in some channel
  corners: number[][]; // RGB of the four corner pixels
  silhouette: string; // a character per pixel, row by row: "1" for one below 245 in some channel, else "0"
}

// Pixel statistics of PNGs. With `cell`, those of each square of that many pixels in them, row by row.
export async function pixelStats(pngs: Buffer[], cell?: number): Promise<PixelStats[]> {
  return (await blankPage()).evaluate(async ({ list, cell }) => (await Promise.all(list.map(async (data) => {
    const image = await createImageBitmap(await (await fetch(`data:image/png;base64,${data}`)).blob());
    const [w, h] = [cell ?? image.width, cell ?? image.height];
    const c = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
    c.drawImage(image, 0, 0);
    const squares = Array.from({ length: Math.floor(image.width / w) * Math.floor(image.height / h) }, (_, k) => [(k % Math.floor(image.width / w)) * w, Math.floor(k / Math.floor(image.width / w)) * h]);
    return squares.map(([x, y]) => {
      const px = c.getImageData(x, y, w, h).data;
      let blue = 0;
      const blueRows: [number, number] = [h, -1];
      const drawn = new Uint8Array(w * h);
      for (let i = 0; i < px.length; i += 4) {
        if (px[i + 2] > px[i] + 80 && px[i + 2] > px[i + 1] + 40) {
          blue += 1;
          blueRows[0] = Math.min(blueRows[0], Math.floor(i / 4 / w));
          blueRows[1] = Math.floor(i / 4 / w);
        }
        if (Math.min(px[i], px[i + 1], px[i + 2]) < 245) drawn[i / 4] = 1;
      }
      const corners = [0, w - 1, (h - 1) * w, h * w - 1].map((k) => [px[4 * k], px[4 * k + 1], px[4 * k + 2]]);
      return { blue, blueRows, covered: drawn.reduce((n, v) => n + v, 0) / (w * h), corners, silhouette: new TextDecoder().decode(drawn.map((v) => 48 + v)) };
    });
  }))).flat(), { list: pngs.map((b) => b.toString("base64")), cell });
}

// The share of pixels in which two silhouettes of one size differ.
export function apart(a: string, b: string): number {
  let n = 0;
  for (let k = 0; k < a.length; k += 1) if (a[k] !== b[k]) n += 1;
  return n / a.length;
}

// The width and height of a PNG.
export const sizeOf = (png: Buffer): number[] => [png.readUInt32BE(16), png.readUInt32BE(20)];

export const CELL = 520; // pixels of a view in a picture of several

// `brickineer <command> <args>` in a process of its own; `paths`: the pictures a render wrote.
export function cli(...args: string[]): { status: number | null; stderr: string; paths: string[] } {
  const run = spawnSync(process.execPath, [join(APP, "bin/brickineer.ts"), ...args], { encoding: "utf8" });
  return { status: run.status, stderr: run.stderr, paths: run.status === 0 ? (JSON.parse(run.stdout) as { paths: string[] }).paths : [] };
}

// What drawOrder leaves for a model and lines, by the name each picture has in the form.
export async function orderPictures(model: Model, lines: ShopLine[], module: Partial<ModelModule> = {}): Promise<Record<keyof typeof PICTURE_FILES, Buffer>> {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-order-"));
  try {
    await drawOrder(dir, { name: "m", dir, file: join(dir, "model.ts"), module: { default: () => model, ...module }, model }, lines);
    assert.deepEqual(filesUnder(dir).sort(), Object.values(PICTURE_FILES).sort());
    return Object.fromEntries(Object.entries(PICTURE_FILES).map(([name, file]) => [name, readFileSync(join(dir, file))])) as Record<keyof typeof PICTURE_FILES, Buffer>;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Of each picture its size and how many of its pixels are dark in every channel.
export async function darkOf(pictures: { type: string; bytes: Buffer }[]): Promise<{ width: number; height: number; dark: number }[]> {
  return (await blankPage()).evaluate((list) => Promise.all(list.map(async ({ type, data }) => {
    const image = await createImageBitmap(await (await fetch(`data:${type};base64,${data}`)).blob());
    const c = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
    c.drawImage(image, 0, 0);
    const px = c.getImageData(0, 0, image.width, image.height).data;
    let dark = 0;
    for (let i = 0; i < px.length; i += 4) if (Math.max(px[i], px[i + 1], px[i + 2]) < 70) dark += 1;
    return { width: image.width, height: image.height, dark };
  })), pictures.map(({ type, bytes }) => ({ type, data: bytes.toString("base64") })));
}
