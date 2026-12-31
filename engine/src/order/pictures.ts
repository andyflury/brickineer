// The three pictures of an order, whose forms and limits SHOP_PICTURES holds.
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { partLibrary } from "../catalog/load.ts";
import { SHOP_PICTURES } from "../library/contract.ts";
import type { ShopLine } from "../library/contract.ts";
import { drawParts, partSheets } from "../render/part-picture.ts";
import { trimPicture, writeImage } from "../render/picture-file.ts";
import { within } from "../render/render.ts";
import type { ListedModel } from "../shortfall/page.ts";
import { modelView } from "../viewer/build.ts";
import { renderPicture } from "../viewer/library.ts";
import { orderedPart } from "./wheels.ts";

export const PICTURE_FILES = { picture: "picture.webp", small: "small.png", parts: "parts.webp" } as const; // by the name each has in the form
const QUALITIES = [0.8, 0.6]; // of the large picture, the next one where the file is over its limit
const SIDES = [SHOP_PICTURES.small.side, 400, 320]; // pixels of the small one, likewise

// Draws the files of PICTURE_FILES into `dir`: the model twice, and a sheet with one cell for each line, in their order.
export type DrawOrder = (dir: string, model: ListedModel, lines: ShopLine[]) => Promise<void>;

// The model large, and small without its edge lines, each cut to the model; and the parts in the colours of their lines, a part without an LDraw file as an empty cell. A picture that is over its limit even in its last form is left as it is.
export const drawOrder: DrawOrder = (dir, { name, file, module, model }, lines) => within(undefined, async (session) => {
  const view = modelView(module, file);
  const tmp = mkdtempSync(join(tmpdir(), "brickineer-order-"));
  try {
    const drawn = async (edges: boolean): Promise<string> => {
      const png = join(tmp, `${edges}.png`);
      await renderPicture(model, name, png, view, edges, session);
      await trimPicture(png, png);
      return png;
    };
    const [picture, small] = [join(dir, PICTURE_FILES.picture), join(dir, PICTURE_FILES.small)];
    const [edged, plain] = [await drawn(true), await drawn(false)];
    for (const quality of QUALITIES) {
      await writeImage(edged, picture, { side: SHOP_PICTURES.picture.side, quality });
      if (statSync(picture).size <= SHOP_PICTURES.picture.bytes) break;
    }
    for (const side of SIDES) {
      await writeImage(plain, small, { side });
      if (statSync(small).size <= SHOP_PICTURES.small.bytes) break;
    }
    const { pictures } = await drawParts(lines.map(({ part, colour }) => ({ part: orderedPart(part), colour })), partLibrary(), { given: session });
    const { cell, columns } = SHOP_PICTURES.parts;
    const [sheet] = await partSheets([{ pictures, cell, cols: columns, rows: Math.ceil(lines.length / columns) }], session);
    writeFileSync(join(dir, PICTURE_FILES.parts), sheet);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
