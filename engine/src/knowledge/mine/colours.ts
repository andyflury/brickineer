// The colours in which sets hold each part of the library, from Rebrickable's public catalogue files, which are untrusted and read as text.
import { createReadStream, existsSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { PartColours, PartData } from "../../catalog/types.ts";
import { kit } from "../../kit.ts";
import { APP, REBRICKABLE } from "../../paths.ts";

const SOURCE = "Rebrickable";
const [BRICKLINK, LDRAW] = ["BL", "LD"]; // whose number a row of the mappings gives

export interface CatalogueFiles {
  inventories: string; // of sets and minifigures
  inventoryParts: string; // what each inventory holds
  partMappings: string; // the numbers of parts elsewhere
  colours: string;
  colourMappings: string; // the numbers of colours elsewhere
}

type Known = { id: string; data: PartData };

export interface UnlistedColour {
  name: string;
  bricklink: string[];
  ldraw: number[];
  parts: number; // of the library that exist in it
}

export interface ColoursReport {
  parts: number; // that have colours
  pairs: number; // of a part and a colour
  contradicted: { id: string; colour: number; sets: number }[]; // a colour that `sets` set files show a part in and Rebrickable does not, the most first
  without: { id: string; why: string }[]; // the parts that have no colours
  unlisted: UnlistedColour[]; // colours the kit's table lacks, that of the most parts first
  rowsWithoutInventory: number; // rows of the parts of inventories whose inventory the list of inventories lacks
}

export interface ColoursFound {
  byId: Map<string, PartColours>; // of the parts that have colours
  report: ColoursReport;
}

// The catalogue files in a folder, under the names Rebrickable gives them.
export const catalogueIn = (dir: string): CatalogueFiles => ({ inventories: join(dir, "inventories.csv"), inventoryParts: join(dir, "inventory_parts.csv"), partMappings: join(dir, "part_mappings.csv"), colours: join(dir, "colors.csv"), colourMappings: join(dir, "color_mappings.csv") });

// Refuses to go on when one of the catalogue files is missing.
export function requireCatalogue(files = catalogueIn(REBRICKABLE)): void {
  const missing = Object.values(files).filter((file) => !existsSync(file));
  if (missing.length > 0) throw new Error(`knowledge mine needs Rebrickable's catalogue files, and these are missing: ${missing.join(", ")}. Download them by hand from https://rebrickable.com/downloads/, see "Mining official sets" in ${join(APP, "docs/MAINTAINING.md")}`);
}

// The rows of a file with this header, a line at a time, each as `row` reads it. Another header and a line `row` does not match are refused.
async function* rowsOf(file: string, header: string, row: RegExp): AsyncGenerator<string[]> {
  const input = createReadStream(file, "utf8");
  let n = 0;
  try {
    for await (const line of createInterface({ input, crlfDelay: Infinity })) {
      n += 1;
      const read = n === 1 ? null : row.exec(line);
      if (n === 1 ? line !== header : read === null) throw new Error(`${file}: line ${n} is not ${n === 1 ? `the header ${header}` : `a row of ${header}`}`);
      if (read !== null) yield read.slice(1);
    }
  } finally {
    input.destroy();
  }
  if (n === 0) throw new Error(`${file}: line 1 is not the header ${header}`);
}

const into = <K, V>(map: Map<K, Set<V>>, key: K, value: V): void => void map.set(key, (map.get(key) ?? new Set<V>()).add(value));

// The library's parts by the numbers of Rebrickable they count under: the one entered by hand, and each whose BrickLink number is the part's, whether the mapping says it is for export, for import or for neither. And why a part counts under none.
async function numbersOf(parts: Known[], file: string): Promise<{ counts: Map<string, Set<string>>; why: Map<string, string> }> {
  const counts = new Map<string, Set<string>>();
  const elsewhere = new Map<string, Set<string>>(parts.map((p) => [p.id, new Set()])); // the BrickLink numbers of Rebrickable's part of the same number
  const open = new Set(elsewhere.keys());
  const count = (number: string, id: string): void => {
    into(counts, number, id);
    open.delete(id);
  };
  for (const { id, data } of parts) if (data.rebrickable !== undefined) count(data.rebrickable, id);
  for await (const [number, site, id] of rowsOf(file, "part_num,ext_system,ext_id,is_export_id,is_import_id", /^([^,"]+),([A-Z]+),([^,"]+),(?:True|False),(?:True|False)$/)) {
    if (site !== BRICKLINK) continue;
    if (elsewhere.has(id)) count(number, id);
    elsewhere.get(number)?.add(id);
  }
  return { counts, why: new Map([...open].map((id) => [id, elsewhere.get(id)!.size > 0 ? `Rebrickable's ${id} is BrickLink's ${[...elsewhere.get(id)!].join(", ")}` : `Rebrickable names no part for BrickLink's ${id}`])) };
}

// Rebrickable's colours by its own ids.
async function vendorColours(files: CatalogueFiles): Promise<Map<string, Omit<UnlistedColour, "parts">>> {
  const all = new Map<string, Omit<UnlistedColour, "parts">>();
  for await (const [id, name] of rowsOf(files.colours, "id,name,rgb,is_trans,num_parts,num_sets,y1,y2", /^(-?\d+),([^,"]+),/)) all.set(id, { name, bricklink: [], ldraw: [] });
  for await (const [id, site, number] of rowsOf(files.colourMappings, "id,ext_system,ext_id,ext_descr,is_export_id,is_import_id", /^(-?\d+),([A-Z]+),(\d+),/)) {
    if (site === BRICKLINK) all.get(id)?.bricklink.push(number);
    if (site === LDRAW) all.get(id)?.ldraw.push(Number(number));
  }
  return all;
}

// The colours each of these parts exists in: those in which a set holds it in any version of its inventory, spare parts too. A minifigure is no set.
export async function coloursIn(parts: Known[], files: CatalogueFiles): Promise<ColoursFound> {
  const { colourFrom, plainColour } = kit().looks.colours;
  const { counts, why } = await numbersOf(parts, files.partMappings);
  const colours = new Map([...(await vendorColours(files))].map(([id, c]) => [id, { ...c, own: c.bricklink.map((b) => colourFrom.bricklink(b)).find((own) => own !== null) ?? null }]));
  const sets = new Map<string, string>(); // by the number of an inventory
  for await (const [id, set] of rowsOf(files.inventories, "id,version,set_num", /^(\d+),\d+,([^,"]+)$/)) sets.set(id, set);

  const found = new Map<string, Map<number, Set<string>>>(parts.map((p) => [p.id, new Map()])); // the sets by the library's part and LDraw's code
  const unlisted = new Map<string, Set<string>>(); // the library's parts by Rebrickable's colour
  let rowsWithoutInventory = 0;
  for await (const [inventory, number, colour] of rowsOf(files.inventoryParts, "inventory_id,part_num,color_id,quantity,is_spare,img_url", /^(\d+),([^,"]+),(-?\d+),\d+,(?:True|False),/)) {
    const set = sets.get(inventory);
    if (set === undefined) rowsWithoutInventory += 1;
    const ids = counts.get(number);
    if (set === undefined || set.startsWith("fig-") || ids === undefined) continue;
    const told = colours.get(colour);
    if (told === undefined) throw new Error(`${files.inventoryParts} names Rebrickable's colour ${colour}, which ${files.colours} lacks: download the catalogue files anew, all on one day`);
    for (const id of ids) {
      if (told.own === null) into(unlisted, colour, id);
      else into(found.get(id)!, told.own.code, set);
    }
  }

  const byId: ColoursFound["byId"] = new Map();
  const [contradicted, without]: [ColoursReport["contradicted"], ColoursReport["without"]] = [[], []];
  const outside = new Set([...unlisted.values()].flatMap((ids) => [...ids]));
  for (const { id, data } of parts) {
    const own = [...found.get(id)!].map(([code, held]): [number, number] => [code, held.size]).sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    if (own.length === 0) {
      without.push({ id, why: why.get(id) ?? (outside.has(id) ? "sets hold it only in colours the table lacks" : "no set holds it") });
      continue;
    }
    byId.set(id, { source: SOURCE, in: own });
    const plain = new Set(own.map(([code]) => plainColour(code)));
    for (const [colour, shown] of data.seen?.colours ?? []) if (!plain.has(colour)) contradicted.push({ id, colour, sets: shown });
  }
  return {
    byId,
    report: {
      parts: byId.size, pairs: [...byId.values()].reduce((n, c) => n + c.in.length, 0),
      contradicted: contradicted.sort((a, b) => b.sets - a.sets), without,
      unlisted: [...unlisted].map(([id, own]) => { const { name, bricklink, ldraw } = colours.get(id)!; return { name, bricklink, ldraw, parts: own.size }; }).sort((a, b) => b.parts - a.parts || (a.name < b.name ? -1 : 1)),
      rowsWithoutInventory,
    },
  };
}
