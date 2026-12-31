// A wheel with its tyre is one part of a model and two of an order: the rim and the tyre, which the shop sells singly.
import { catalogPart, loadCatalog, partLibrary } from "../catalog/load.ts";
import type { CatalogPart } from "../catalog/types.ts";
import { ldrawId, partIndex } from "../import/map.ts";
import { kit } from "../kit.ts";

const PLACED = 16; // LDraw's colour for that of the placed part

// The rim and the tyre a part is made of, by its LDraw files; null for every other part. It is one where it is drawn of two files and nothing else, one with the title of a tyre and the other in the part's own colour, whether the catalog names both or one that refers to them.
export function rimAndTyre({ ldraw, ldrawTitle }: CatalogPart): { rim: string; tyre: string } | null {
  const { isTyre } = kit().parts.tyre;
  if (!isTyre(ldrawTitle)) return null;
  const library = partLibrary();
  const drawn = ldraw.length === 1 ? library.read(`${ldraw[0]}.dat`)?.drawn ?? [] : ldraw.map((id) => ({ file: `${id.toLowerCase()}.dat`, colour: PLACED }));
  const files = drawn.flatMap((d) => ("file" in d ? [{ ...d, tyre: isTyre(library.read(d.file)?.title ?? "") }] : []));
  const [rim, tyre] = [files.find((f) => !f.tyre), files.find((f) => f.tyre)];
  if (drawn.length !== 2 || rim?.colour !== PLACED || tyre === undefined) return null;
  const index = partIndex(loadCatalog().values());
  const numberOf = (file: string): string => index.get(ldrawId(file))?.id ?? ldrawId(file);
  return { rim: numberOf(rim.file), tyre: numberOf(tyre.file) };
}

// The entry of a part of an order. A rim or a tyre the catalog lacks has the title of its LDraw file as its name.
export function orderedPart(id: string): CatalogPart {
  const title = loadCatalog().has(id) ? undefined : partLibrary().read(`${id}.dat`)?.title;
  if (title === undefined) return catalogPart(id);
  const name = title.replace(/\s+/g, " ");
  return { id, name, source: "shared", ldraw: [id], ldrawTitle: title, mapping: { method: "LDraw file", note: "" }, connectors: [], verification: { status: "unverified", rule: null, review: null, bricknet: { result: "absent", discrepancies: [] }, discrepancies: [] } };
}
