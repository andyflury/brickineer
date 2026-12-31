// What the look-up says of colours: those a part exists in, and for a body those of the stock and of the panels.
import { loadCatalog, usable } from "../catalog/load.ts";
import type { CatalogPart } from "../catalog/types.ts";
import { countedAs, partLimit } from "../checks/inventory.ts";
import { totals } from "../inventory/rebuild.ts";
import { stockLots } from "../inventory/stock.ts";
import { kit } from "../kit.ts";
import type { Colour } from "../kit.ts";
import { schemeColours } from "../sketch/colour.ts";

const NAMED = 3; // colours of a part that are named
const PANELS_NAMED = 24; // colours of the panels that are named

const moreColours = (n: number): string => (n > 0 ? ` and ${n} more colour${n === 1 ? "" : "s"}` : "");

// The colours a part exists in by its source, else those sets show it in, or null where the catalog does not say.
export function colourWords(part: CatalogPart): string | null {
  const { coloursOf, colourName } = kit().looks.colours;
  const known = coloursOf(part);
  if (known === null) return null;
  const more = known.in.length - NAMED;
  const first = known.in.slice(0, NAMED);
  if (known.source === null) return `sets show it in ${first.map(([code, sets]) => `${colourName(code)} ${sets}`).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
  return `by ${known.source} it exists in ${first.map(([code, sets], n) => `${colourName(code)} (${sets}${n > 0 ? "" : sets === 1 ? " set" : " sets"})`).join(", ")}${moreColours(more)}`;
}

interface Stocked {
  name: string;
  colour: Colour | null; // null: the table lacks it
  count: number; // of the parts a design may use
}

// The beams, panels, bricks and plates a design may use, by the colour of their lots, the most first.
function stocked(): Stocked[] {
  const { lotColour, STRUCTURE } = kit().looks.colours;
  const catalog = loadCatalog();
  const lots = stockLots().filter((l) => {
    const part = catalog.get(l.part_id);
    return part !== undefined && usable(part) && STRUCTURE.includes(kit().parts.category(part.name));
  });
  return [...Map.groupBy(lots, (l) => lotColour(l.color_id)?.name.en ?? l.color.toLowerCase())].map(([name, own]) => {
    const counts = totals(own);
    const families = new Map([...counts.keys()].map((id) => [countedAs(catalog.get(id)!), catalog.get(id)!]));
    return { name, colour: lotColour(own[0].color_id), count: [...families.values()].reduce((n, part) => n + partLimit(part, counts).limit, 0) };
  }).filter((s) => s.count > 0).sort((a, b) => b.count - a.count || (a.name < b.name ? -1 : 1));
}

// By whom, how many panels exist in each colour of the table that a scheme may name, the most first, and of how many no source lists the colours.
function panelLine(): string {
  const { COLOURS } = kit().looks.colours;
  const panels = [...loadCatalog().values()].filter((p) => usable(p) && kit().looks.panel(p.name) !== null);
  const known = panels.flatMap((p) => schemeColours(p) ?? []);
  const by = [...new Set(known.flatMap((c) => c.source ?? [])), ...(known.some((c) => c.source === null) ? ["official sets"] : [])].join(" or ");
  const found = COLOURS.map(({ code, name }) => ({ code, name: name.en, count: known.filter((c) => c.in.some(([own]) => own === code)).length })).filter((c) => c.count > 0).sort((a, b) => b.count - a.count);
  if (found.length === 0) return "The catalog does not say in which colours a panel exists.";
  const named = found.slice(0, PANELS_NAMED).map((c, n) => `${c.count}${n > 0 ? "" : c.count === 1 ? " exists" : " exist"} in ${c.name} (${c.code})`);
  const unlisted = panels.length - known.filter((c) => c.source !== null).length;
  return `By ${by}, of ${panels.length} panels ${named.join(", ")}${moreColours(found.length - PANELS_NAMED)}.${unlisted > 0 ? ` Of ${unlisted} of them no source lists the colours.` : ""}`;
}

// The colour a body of owned parts takes, the best-stocked one the kit allows it; the stock by colour; and the panels by colour.
export function lookupColours(words: string[]): string[] | null {
  if (words.length > 0) return null;
  const { bodyColour } = kit().looks.colours;
  const stock = stocked();
  const body = stock.find(({ colour }) => colour !== null && bodyColour(colour));
  const none = stock.length === 0 ? "none, the stock has no such parts" : "none, the stock has such parts in no colour of a scheme but black and grey";
  return [
    `a body of owned parts: ${body ? `${body.name} (${body.colour!.code})` : none}`,
    `Beams, panels, bricks and plates a design may use, by the colour of their lots: ${stock.map((s) => `${s.name} ${s.count}`).join(", ") || "none"}. A lot from a photo has one representative colour, so its parts may be of others.`,
    panelLine(),
  ];
}
