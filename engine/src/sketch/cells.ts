// Sets of stud cells, the ground a layer covers.

export type Cell = [i: number, k: number]; // the stud square from x i to i + 1 and from z k to k + 1
export type Cells = Cell[];

export const cellKey = (i: number, k: number): string => `${i},${k}`;

// The cells of a rectangle w along x and d along z whose lowest corner is i, k; `keep` leaves cells out.
export function rect(i: number, k: number, w: number, d: number, keep: (i: number, k: number) => boolean = () => true): Cells {
  const out: Cells = [];
  for (let b = k; b < k + d; b += 1) for (let a = i; a < i + w; a += 1) if (keep(a, b)) out.push([a, b]);
  return out;
}

// The rim of a rectangle, `thick` cells wide: a layer of outer walls.
export const rim = (i: number, k: number, w: number, d: number, thick = 1): Cells =>
  rect(i, k, w, d, (a, b) => a < i + thick || a >= i + w - thick || b < k + thick || b >= k + d - thick);

// The cells of the first set that are in none of the others.
export function minus(from: Cells, ...others: Cells[]): Cells {
  const out = new Set(others.flat().map(([i, k]) => cellKey(i, k)));
  return from.filter(([i, k]) => !out.has(cellKey(i, k)));
}

// The cells of every set, each once.
export const union = (...sets: Cells[]): Cells => [...new Map(sets.flat().map((c) => [cellKey(...c), c])).values()];

// Cells as text, the first few of many.
export function showCells(cells: Cells): string {
  const shown = cells.slice(0, 8).map((c) => cellKey(...c)).join(" ");
  return cells.length > 8 ? `${shown} and ${cells.length - 8} more` : shown;
}
