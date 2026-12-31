// Pictures of parts, each in the colour asked for, drawn once and kept on this computer, and the sheets of small ones.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { writeWhole } from "../catalog/geometry-file.ts";
import { COLOURS, Library } from "../catalog/ldraw.ts";
import { partLibrary } from "../catalog/load.ts";
import type { CatalogPart } from "../catalog/types.ts";
import { partLdrawText } from "../dsl/ldraw-output.ts";
import { kit } from "../kit.ts";
import { PICTURES } from "../paths.ts";
import { bytesOf, modelUrl, open, renewPage, shut, within } from "./render.ts";
import type { RenderWindow, Session } from "./render.ts";

export const PICTURE = { size: 1280, fill: 0.88, ground: "#EAF6FD", quality: 0.84 }; // pixels; the part's longer side as a share of the picture's; the pages' --color-stage; of the WebP
export const PICTURE_RULES = 1; // part of every kept picture's name: raised with each change of the light, the view, the frame, the size, the quality or the ground
const SHEET_QUALITY = 0.8;
const PARTS_PER_PAGE = 80; // a page keeps in memory all it has loaded
const DRAWN_PER_LINE = 50; // of the progress on stderr

export interface ColouredPart {
  part: CatalogPart;
  colour: number; // LDraw's code
}

// What is drawn of a part, as LDraw text: its pieces in a colour; a piece with a colour of its own keeps it.
export function pictureText({ part, colour }: ColouredPart): string {
  const plain = kit().parts.catalogue.unprinted[part.id];
  return partLdrawText(plain === undefined ? part : { ...part, id: plain, ldraw: [plain], bodies: undefined }, colour);
}

// The name a picture is kept under: the SHA-256 of the rules, its LDraw text, the colour table and the text of every LDraw file it is drawn from. A file the library lacks is an error.
export function pictureKey(rules: number, text: string, library: Library): string {
  const hash = createHash("sha256").update(JSON.stringify([rules, text, library.text(COLOURS)]));
  const seen = new Set<string>();
  const add = (ref: string): void => {
    const key = library.find(ref);
    if (key === null) throw new Error(`the LDraw library lacks ${ref}`);
    if (seen.has(key)) return;
    seen.add(key);
    hash.update(JSON.stringify([key, library.text(ref)]));
    for (const sub of library.read(ref)!.refs) add(sub.file);
  };
  for (const [, file] of text.matchAll(/^1 .* (\S+)$/gm)) add(file);
  return hash.digest("hex");
}

async function draw(s: Session, id: string, text: string, size: number): Promise<Buffer> {
  const name = `${id}.ldr`;
  s.server.models.set(name, text);
  return bytesOf(await s.page.evaluate((args) => (globalThis as RenderWindow).renderPart(args), { url: modelUrl(name), ...PICTURE, size }));
}

export interface Drawing {
  root?: string; // the folder that keeps the pictures
  size?: number; // pixels of a side
  given?: Session; // one of that library that is open, whose page is renewed
  lost?: string[]; // takes why each part without a picture has none
}

// The pictures of parts in their colours, in the order asked for, null for a part without a shape. One kept in `root` is read, any other is drawn from `library` and kept, by its key and, in another size than PICTURE's, that size; `drawn` counts these, and stderr says how many after every 50. A part that cannot be drawn is an error that names it, and null where `lost` is given.
export async function drawParts(parts: ColouredPart[], library: Library, { root = PICTURES, size = PICTURE.size, given, lost }: Drawing = {}): Promise<{ pictures: (Buffer | null)[]; drawn: number }> {
  const pictures: (Buffer | null)[] = [];
  let drawn = 0;
  let session = given;
  let opening: Promise<Session> | undefined; // asked once, also where it fails
  try {
    for (const { part, colour } of parts) {
      if (part.ldraw.length === 0) {
        lost?.push(`the catalog names no LDraw file for part ${part.id}`);
        pictures.push(null);
        continue;
      }
      try {
        const text = pictureText({ part, colour });
        const file = join(root, `${pictureKey(PICTURE_RULES, text, library)}${size === PICTURE.size ? "" : `-${size}`}.webp`);
        if (!existsSync(file)) {
          if (session === undefined) session = await (opening ??= open(library));
          else if (drawn % PARTS_PER_PAGE === 0) await renewPage(session);
          writeWhole(file, await draw(session, part.id, text, size));
          drawn += 1;
          if (drawn % DRAWN_PER_LINE === 0) console.error(`${drawn} parts drawn`);
        }
        pictures.push(readFileSync(file));
      } catch (e) {
        const error = new Error(`part ${part.id} cannot be drawn: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
        if (lost === undefined) throw error;
        lost.push(error.message);
        pictures.push(null);
      }
    }
  } finally {
    if (session !== undefined && given === undefined) await shut(session);
  }
  return { pictures, drawn };
}

// Small pictures in one: cell i, counted row by row, holds `pictures[i]` scaled down; null leaves it empty.
export interface Sheet {
  pictures: (Buffer | null)[]; // WebP
  cell: number; // pixels
  cols: number;
  rows: number;
}

const NO_FILES = new Library({ keys: () => [COLOURS], text: () => "" }); // the render page starts with a colour table; a sheet draws no LDraw file

// One WebP per sheet, laid in `session` where one is open. Needs no workspace and no LDraw files.
export function partSheets(sheets: Sheet[], session?: Session): Promise<Buffer[]> {
  return within(session, async (s) => {
    const drawn: Buffer[] = [];
    for (const { pictures, ...grid } of sheets) {
      const urls = pictures.map((p) => (p === null ? null : `data:image/webp;base64,${p.toString("base64")}`));
      drawn.push(bytesOf(await s.page.evaluate((args) => (globalThis as RenderWindow).sheetOf(args), { ...grid, pictures: urls, ground: PICTURE.ground, quality: SHEET_QUALITY })));
    }
    return drawn;
  }, NO_FILES);
}

// Writes the picture of each part of the active catalog, in the colour of its category, as <id>.webp. Returns the written paths.
export async function writePictures(parts: CatalogPart[], outDir: string): Promise<string[]> {
  const bare = parts.find((p) => p.ldraw.length === 0);
  if (bare) throw new Error(`part ${bare.id} has no picture: the catalog names no LDraw file for it`);
  const { category, catalogue } = kit().parts;
  const { pictures } = await drawParts(parts.map((part) => ({ part, colour: catalogue.colour[category(part.name)] })), partLibrary());
  mkdirSync(outDir, { recursive: true });
  return parts.map(({ id }, i) => {
    const path = join(outDir, `${id}.webp`);
    writeFileSync(path, pictures[i]!);
    return path;
  });
}
