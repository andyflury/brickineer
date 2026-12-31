// The parts drawn by hand, in the kit's parts/drawings/: `<part>.txt` for a part's first body and `<part>-<body>.txt` for any other.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { kit } from "../../kit.ts";

export const drawingsFolder = (): string => join(kit().folder, "parts/drawings");

// The lines between a part's head and its frames, in the part's axes with the body where the catalog holds it, mm with z up. A piece without a colour line has the colour the part is placed in. Null for a body nobody has drawn.
export function drawingOf(part: string, body: number): string[] | null {
  const file = join(drawingsFolder(), `${part}${body === 0 ? "" : `-${body}`}.txt`);
  return existsSync(file) ? readFileSync(file, "utf8").trimEnd().split("\n") : null;
}
