// The picture of a part on a page: a cell of a sheet of pictures, shown as a background, or one of its own, and the part's number where there is none.
import type { PartPictures } from "../inventory/pictures.ts";
import { escapeHtml } from "./page.ts";

// The styles of the pictures, given the address of each of `sheets`: a URL relative to the page, or a data URI.
export const pictureStyles = ({ cols, rows }: PartPictures, addresses: string[]): string => `
.pic, .ph { width: 100%; aspect-ratio: 1; border-radius: 10px; background: var(--color-stage) no-repeat; }
.pic { display: block; background-size: ${cols}00% ${rows}00%; print-color-adjust: exact; }
.ph { display: flex; align-items: center; justify-content: center; padding: 6px; color: var(--color-stage-ink); overflow-wrap: anywhere; text-align: center; }
${addresses.map((address, i) => `.sheet-${i} { background-image: url("${address}"); }`).join("\n")}
`;

// Where cell i of n lies along a background n cells long, in percent.
const along = (i: number, n: number): number => (n === 1 ? 0 : (100 * i) / (n - 1));

const placeholder = (id: string): string => `<div class="ph">${escapeHtml(id)}</div>`;

// A WebP of its own, in the page.
export const ownPicture = (id: string, webp: Buffer | null): string => (webp === null ? placeholder(id) : `<img class="pic" src="data:image/webp;base64,${webp.toString("base64")}" alt="">`);

export function partPicture(id: string, { cells, cols, rows }: PartPictures): string {
  const cell = cells.get(id);
  if (cell === undefined) return placeholder(id);
  return `<span class="pic sheet-${cell.sheet}" style="background-position: ${along(cell.column, cols)}% ${along(cell.row, rows)}%"></span>`;
}
