// A picture as a file: written smaller or in another form, and cut to the model it shows, by headless Chromium.
import { readFileSync, writeFileSync } from "node:fs";
import { extname } from "node:path";
import { launch } from "./browser.ts";

export const WEBP_QUALITY = 0.8;
const IMAGE_TYPES: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp" };

const imageType = (path: string): string => {
  const type = IMAGE_TYPES[extname(path).toLowerCase()];
  if (type === undefined) throw new Error(`${path} is no .png, .jpg or .webp`);
  return type;
};

// Writes the PNG, JPEG or WebP `input` as a PNG, a WebP, both of which keep its transparency, or a JPEG by `out`'s extension, at most `width` wide and `side` on its longer side, never upscaled, encoded by headless Chromium at `quality` (0 to 1), which a PNG has none of.
export async function writeImage(input: string, out: string, { width, side, quality }: { width?: number; side?: number; quality?: number }): Promise<void> {
  const [from, type] = [imageType(input), imageType(out)];
  const browser = await launch();
  try {
    const page = await browser.newPage();
    const encoded = await page.evaluate(async ({ data, from, type, width, side, quality }) => {
      const image = await createImageBitmap(await (await fetch(`data:${from};base64,${data}`)).blob());
      const scale = Math.min(1, (width ?? Infinity) / image.width, (side ?? Infinity) / Math.max(image.width, image.height));
      const canvas = new OffscreenCanvas(Math.round(image.width * scale), Math.round(image.height * scale));
      const ctx = canvas.getContext("2d", { alpha: type !== "image/jpeg" })!;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await canvas.convertToBlob({ type, quality });
      if (blob.type !== type) throw new Error(`Chromium encoded ${blob.type}, not ${type}`);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let text = "";
      for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(text);
    }, { data: readFileSync(input).toString("base64"), from, type, width, side, quality });
    writeFileSync(out, Buffer.from(encoded, "base64"));
  } finally {
    await browser.close();
  }
}

export const PICTURE_PAD = 0.02; // of the render's longer side, kept around the model
const PICTURE_WHITE = 245; // in a render without transparency, a pixel with every channel at or above this is background
const PICTURE_SOLID = 224; // in a render with transparency, a pixel with alpha at or above this is the model; fainter ones are its shadow
export const PICTURE_SHADOW = 0.04; // of the render's longer side: the distance from the model over which its shadow fades out, kept around the model instead of PICTURE_PAD

// Writes the PNG or JPEG render `input` as the PNG `png`, cut to the model's box with a margin, so the model stands on a display stage's floor: in a render with transparency the box of its solid pixels plus PICTURE_SHADOW, its shadow fading out to nothing at that distance from the model; else the box of the pixels that are not white plus PICTURE_PAD. A render with no model pixels is written whole.
export async function trimPicture(input: string, png: string): Promise<void> {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    const trimmed = await page.evaluate(async ({ data, type, margins, white, solid }) => {
      const image = await createImageBitmap(await (await fetch(`data:${type};base64,${data}`)).blob());
      const { width: w, height: h } = image;
      const ctx = new OffscreenCanvas(w, h).getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(image, 0, 0);
      const px = ctx.getImageData(0, 0, w, h).data;
      let transparent = false;
      for (let i = 3; i < px.length && !transparent; i += 4) transparent = px[i] < 255;
      let x0 = w, y0 = h, x1 = -1, y1 = -1;
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          if (transparent ? px[i + 3] < solid : px[i] >= white && px[i + 1] >= white && px[i + 2] >= white) continue;
          x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
        }
      }
      if (x1 < 0) [x0, y0, x1, y1] = [0, 0, w - 1, h - 1];
      const p = Math.round(Math.max(w, h) * (transparent ? margins.shadow : margins.pad));
      if (transparent && p > 0) {
        // Chamfer distance to the nearest solid pixel, then the shadow's alpha scaled down to 0 at p.
        const far = new Float32Array(w * h).fill(Infinity);
        for (let i = 0; i < w * h; i++) if (px[i * 4 + 3] >= solid) far[i] = 0;
        const relax = (i: number, j: number, d: number) => { if (far[j] + d < far[i]) far[i] = far[j] + d; };
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const i = y * w + x;
          if (x > 0) relax(i, i - 1, 1);
          if (y > 0) { relax(i, i - w, 1); if (x > 0) relax(i, i - w - 1, Math.SQRT2); if (x < w - 1) relax(i, i - w + 1, Math.SQRT2); }
        }
        for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
          const i = y * w + x;
          if (x < w - 1) relax(i, i + 1, 1);
          if (y < h - 1) { relax(i, i + w, 1); if (x < w - 1) relax(i, i + w + 1, Math.SQRT2); if (x > 0) relax(i, i + w - 1, Math.SQRT2); }
        }
        const faded = ctx.getImageData(0, 0, w, h);
        for (let i = 0; i < w * h; i++) faded.data[i * 4 + 3] *= Math.max(0, 1 - far[i] / p);
        ctx.putImageData(faded, 0, 0);
      }
      x0 = Math.max(0, x0 - p); y0 = Math.max(0, y0 - p); x1 = Math.min(w - 1, x1 + p); y1 = Math.min(h - 1, y1 + p);
      const cut = new OffscreenCanvas(x1 - x0 + 1, y1 - y0 + 1);
      cut.getContext("2d")!.drawImage(ctx.canvas, x0, y0, cut.width, cut.height, 0, 0, cut.width, cut.height);
      const bytes = new Uint8Array(await (await cut.convertToBlob({ type: "image/png" })).arrayBuffer());
      let text = "";
      for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(text);
    }, { data: readFileSync(input).toString("base64"), type: imageType(input), margins: { pad: PICTURE_PAD, shadow: PICTURE_SHADOW }, white: PICTURE_WHITE, solid: PICTURE_SOLID });
    writeFileSync(png, Buffer.from(trimmed, "base64"));
  } finally {
    await browser.close();
  }
}
