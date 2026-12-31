// Tooth count and type of a gear, from its LDraw title.
import type { GearInfo } from "@brickineer/engine/catalog/gears.ts";

const PRINT = / with .*\b(?:pattern|stickers?)\b.*/; // what a title says of a print or a sticker on the part

// Returns null when the title states no gear; one that is printed or stuck on the part is none.
export function gearFromTitle(title: string): GearInfo | null {
  const t = title.toLowerCase().replace(PRINT, "");
  if (!/\b(gear|worm)\b/.test(t)) return null;
  const teeth = /(\d+)\s+tooth/.exec(t);
  const n = teeth ? Number(teeth[1]) : null;
  if (/worm/.test(t)) return { teeth: 1, type: "worm" };
  if (/rack/.test(t)) return { teeth: null, type: "rack" };
  if (/crown/.test(t)) return { teeth: n, type: "crown" };
  if (/double bevel/.test(t)) return { teeth: n, type: "double-bevel" };
  if (/bevel/.test(t)) return { teeth: n, type: "bevel" };
  if (/tooth clutch/.test(t)) return { teeth: n, type: "clutch" };
  return { teeth: n, type: "spur" };
}
