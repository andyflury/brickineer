// The bricks, plates and beams a model was last written with, read from its .mpd.
import { existsSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import type { CatalogPart } from "../catalog/types.ts";
import { placedImage } from "../dsl/mirror.ts";
import type { Placement } from "../dsl/placement.ts";
import { mapRefs, partIndex } from "../import/map.ts";
import { parseLdraw } from "../import/parse.ts";

export type Written = Placement & { part: CatalogPart };

// How many times over the file of an .mpd is the mirror image of the sketch `name`; null for the file of another sketch.
const imagesOf = (file: string, name: string): number | null =>
  (file.startsWith(name.toLowerCase()) && /^(?:-mirror)*\.ldr$/.test(file.slice(name.length)) ? (file.length - name.length - ".ldr".length) / "-mirror".length : null);

// Where an .mpd places the parts `among` which a layer or a strut chooses, by the name of a sketch's model: one list from the file of that name, or, where it has none, one from each file that is no other sketch's, since a sketch may be renamed or named by the angle of a pose. The file of a mirror image is turned back. Empty without the .mpd.
export function writtenParts(mpd: string, names: string[], among: CatalogPart[]): Map<string, Written[][]> {
  if (!existsSync(mpd)) return new Map();
  const index = partIndex(among);
  const { files } = parseLdraw(readFileSync(mpd, "utf8"), basename(mpd));
  const listOf = (file: string, images: number): Written[] =>
    mapRefs(files.get(file)!.steps.flat(), [], index).parts.map(({ part, refs: [at] }) => (images % 2 === 0 ? { ...at, part } : placedImage(part, at, "x")));
  const others = [...files.keys()].filter((f) => names.every((n) => imagesOf(f, n) === null)).map((f) => listOf(f, imagesOf(f, f.replace(/(?:-mirror)*\.ldr$/, "")) ?? 0));
  return new Map(names.map((name) => {
    const own = [...files.keys()].find((f) => imagesOf(f, name) !== null);
    return [name, own === undefined ? others : [listOf(own, imagesOf(own, name)!)]];
  }));
}
