// Inventory check: BOM against the inventory, with a BrickLink wanted list for shortfalls. Colours count only in a model that has a scheme and may buy. A shortfall is an error, except in a model that may buy, which lists it.
import { getPart, loadCatalog } from "../catalog/load.ts";
import { cutCm } from "../dsl/bent.ts";
import { partsIn, toModelJson } from "../dsl/export.ts";
import { neighbours, reached } from "../graph.ts";
import { kit } from "../kit.ts";
import { bricklinkXml, totals } from "../inventory/rebuild.ts";
import type { Lot, PartTotal, Source } from "../inventory/rebuild.ts";
import { stockLots } from "../inventory/stock.ts";
import { checkReport } from "./report.ts";
import type { CheckReport, Finding } from "./report.ts";
import { ModelView, refOf } from "./view.ts";
import type { CatalogPart } from "../catalog/types.ts";
import type { ModelJson, PartRecord } from "../dsl/export.ts";
import type { Model } from "../dsl/model.ts";

export const ESTIMATE_LIMIT = 0.75;
const LOW_LEAST = 3; // usable count from which a kind of part is told as running low
const LOW_SHARE = 0.75; // of the usable count, from which so much used is
const LOW_NAMED = 12; // kinds the message names
const RECOUNT_SHARE = 0.5; // of the owned count of a kind of which some is estimated, above which so much used is counted before a build

// How many of a part and its equivalents are needed in a colour, LDraw's code, or with null in any.
export interface Need {
  colour: number | null;
  count: number;
}

// What a need finds in the stock.
export interface NeedLine {
  colour: number | null;
  needed: number;
  owned: number; // in the colour; for any colour all that the needs in a colour leave
  limit: number; // the usable count of these
  left: number; // of the limit, never below 0
  shortfall: number;
  recount: boolean; // short, though the owned count, estimates in full, covers the need
  look: boolean; // short in its colour, though parts are left whose colour nobody recorded for certain
}

// One for each kind of part and each colour it is needed in.
export interface BomLine extends NeedLine {
  part: string; // of several equivalents the model has in the colour the first
  countedAs: string; // countedAs of the part
  name: string;
  source: "scan" | "estimate" | "none";
  absent: string | null; // the source by which no set has the part in the colour it is needed in
  cut?: number; // cm, of a part that is cut to length: one line for each length, never short
}

type Counts = Map<string, Pick<PartTotal, "qty" | "estimated">>;

// How many a design may use: every counted, scanned or ordered part plus ESTIMATE_LIMIT of the estimated ones.
export const usableCount = (qty: number, estimated: number): number => qty - estimated + Math.floor(estimated * ESTIMATE_LIMIT);

export interface PartLimit {
  owned: number; // the part and its equivalents
  estimate: boolean;
  limit: number; // usableCount of the family
}

// What a need leaves of a count and what it is short of: what it takes beyond the limit, and whether counting the estimated parts could cover it.
export function shortOf(needed: number, { owned, limit }: Pick<PartLimit, "owned" | "limit">): Pick<NeedLine, "left" | "shortfall" | "recount"> {
  const shortfall = Math.max(0, needed - limit);
  return { left: Math.max(0, limit - needed), shortfall, recount: shortfall > 0 && needed <= owned };
}

const families = new WeakMap<Map<string, CatalogPart>, Map<string, string[]>>(); // by catalog, then by part id

// The parts of the catalog that have equivalents, each with its family: every id that equivalentTo reaches from it, whichever of two parts names the other, in one order for all of them.
function linkFamilies(catalog: Map<string, CatalogPart>): Map<string, string[]> {
  const links = [...catalog.values()].flatMap((p) => (p.equivalentTo ?? []).map((e): [string, string] => [p.id, e]));
  const next = neighbours(links);
  const out = new Map<string, string[]>();
  for (const id of links.flat()) {
    if (out.has(id)) continue;
    const family = reached([id], next).sort();
    for (const x of family) out.set(x, family);
  }
  return out;
}

// The ids of a part and its equivalents.
export function familyOf(part: CatalogPart): string[] {
  const catalog = loadCatalog();
  if (!families.has(catalog)) families.set(catalog, linkFamilies(catalog));
  return families.get(catalog)!.get(part.id) ?? [part.id];
}

// The id that stands for a part and its equivalents, which are counted together against one limit.
export const countedAs = (part: CatalogPart): string => familyOf(part)[0];

export function partLimit(part: CatalogPart, counts: Counts = totals(stockLots())): PartLimit {
  const family = familyOf(part);
  const count = family.reduce((n, x) => n + (counts.get(x)?.qty ?? 0), 0);
  const rough = family.reduce((n, x) => n + (counts.get(x)?.estimated ?? 0), 0);
  return { owned: count, estimate: rough > 0, limit: usableCount(count, rough) };
}

// Usage limits of every part in the inventory, read once.
export function partLimits(): (part: CatalogPart) => PartLimit {
  const counts = totals(stockLots());
  return (part) => partLimit(part, counts);
}

// The usage limit of a part and its equivalents, and that of their lots in each colour, by LDraw's code, null for the colours the table lacks. The old greys are the new ones.
export interface PartStock extends PartLimit {
  colours: Map<number | null, PartLimit & { photo: number }>; // photo: how many are of lots from photos, whose colour stands for others too
}

const TRUE_COLOUR: readonly Source[] = ["set", "ordered"]; // the sources whose lots are of the colour they carry

// The stock of every part in the inventory, read once.
export function partStocks(lots: Lot[] = stockLots()): (part: CatalogPart) => PartStock {
  const counts = totals(lots);
  const byColour = [...Map.groupBy(lots, (l) => kit().looks.colours.lotColour(l.color_id)?.code ?? null)]
    .map(([colour, own]) => ({ colour, counts: totals(own), photos: totals(own.filter((l) => !TRUE_COLOUR.includes(l.source))) }));
  return (part) => ({
    ...partLimit(part, counts),
    colours: new Map(byColour.map((c) => [c.colour, { ...partLimit(part, c.counts), photo: partLimit(part, c.photos).owned }])),
  });
}

// The colour a part of a model is needed in, null where any does: colours count in a model that has a scheme and may buy, there for a part wanted in its own.
export const neededIn = ({ color, own }: Pick<PartRecord, "color" | "own">, { buy, scheme }: { buy?: boolean; scheme?: ModelJson["scheme"] | null }): number | null => (buy && scheme && own ? color : null);

// Shares the stock of a part among its needs, at most one for each colour and one for any: a need in a colour takes from the lots of that colour, the one for any from what all lots have left after these.
export function linesOf(needs: Need[], stock: PartStock): NeedLine[] {
  const taken = new Map(needs.filter((n) => n.colour !== null).map(({ colour, count }) => [colour, Math.min(count, stock.colours.get(colour)?.limit ?? 0)]));
  const inColour = [...taken.values()].reduce((a, b) => a + b, 0);
  const rest = { owned: stock.owned - inColour, limit: stock.limit - inColour };
  const spare = rest.limit > (needs.find((n) => n.colour === null)?.count ?? 0);
  return needs.map(({ colour, count }) => {
    const { owned, limit } = colour === null ? rest : stock.colours.get(colour) ?? { owned: 0, limit: 0 };
    const short = shortOf(count, { owned, limit });
    const uncertain = [...stock.colours].some(([c, lots]) => c !== colour && Math.min(lots.photo, lots.owned - (taken.get(c) ?? 0)) > 0);
    return { colour, needed: count, owned, limit, ...short, look: colour !== null && short.shortfall > 0 && spare && uncertain };
  });
}

// The lines of a BOM with a shortfall, the largest first, how many parts they lack together and of how many kinds.
export function toBuy(bom: BomLine[]): { parts: number; kinds: number; lines: BomLine[] } {
  const lines = bom.filter((l) => l.shortfall > 0).sort((a, b) => b.shortfall - a.shortfall);
  return { parts: lines.reduce((n, l) => n + l.shortfall, 0), kinds: new Set(lines.map((l) => l.countedAs)).size, lines };
}

export const wantedList = (lines: BomLine[]): string => bricklinkXml(lines.filter((l) => l.shortfall > 0).map((l) => ({ part_id: l.part, color_id: l.colour === null ? undefined : kit().looks.colours.colourFrom.code(l.colour)?.bricklink, qty: l.shortfall })));

// The parts cut to length, which the family cuts from what it has: a line for each length.
const cutLines = (cuts: { part: string; cm: number }[]): BomLine[] => [...Map.groupBy(cuts, ({ part, cm }) => `${part} ${cm}`).values()].map((same) => {
  const [{ part, cm }] = same;
  const name = `${kit().parts.flexible[part].name?.en ?? getPart(part).name}, ${cm} cm`;
  return { part, countedAs: part, name, colour: null, needed: same.length, owned: 0, limit: 0, left: 0, shortfall: 0, recount: false, look: false, source: "none", absent: null, cut: cm };
});

// A kind of part that is cut to length, over all its pieces.
export interface CutNeed {
  part: string;
  cm: number; // of all pieces together
  pieces: number;
}

// What the lines of one or more BOMs need cut to length, each kind once.
export const toCut = (bom: BomLine[]): CutNeed[] => [...Map.groupBy(bom.filter((l) => l.cut !== undefined), (l) => l.part)].map(([part, lines]) => ({
  part, cm: lines.reduce((n, l) => n + l.cut! * l.needed, 0), pieces: lines.reduce((n, l) => n + l.needed, 0),
}));

// The source by which no set has a part in a colour, null where one does or where that is not known.
export function absentBy(part: CatalogPart, colour: number): string | null {
  const { coloursOf, existsIn } = kit().looks.colours;
  return existsIn(part, colour) === false ? coloursOf(part)!.source : null;
}

type Kind = Pick<BomLine, "part" | "needed" | "limit" | "left" | "shortfall">; // in all colours together

// The kinds of part of which the model leaves little, the scarcest first and of equals the most used.
function lowFindings(kinds: Kind[]): Finding[] {
  const low = kinds.filter((l) => l.shortfall === 0 && l.limit >= LOW_LEAST && l.needed >= LOW_SHARE * l.limit).sort((a, b) => a.left - b.left || b.needed - a.needed);
  if (low.length === 0) return [];
  const named = low.slice(0, LOW_NAMED).map((l) => `${l.part} ${l.left} of ${l.limit}`).join(", ");
  return [{ severity: "info", code: "stock-low", message: `little is left of ${low.length} kind${low.length === 1 ? "" : "s"} of part: ${named}${low.length > LOW_NAMED ? ` and ${low.length - LOW_NAMED} more` : ""}`, parts: [], fix: "Plan further parts from kinds of which more are left." }];
}

// The kinds of part of which the model takes so much of an estimated count that they are counted before it is built, by part id.
function recountFindings(kinds: (Kind & Pick<PartLimit, "owned" | "estimate">)[]): Finding[] {
  const rough = kinds.filter((l) => l.estimate && l.needed > RECOUNT_SHARE * l.owned).sort((a, b) => a.part.localeCompare(b.part));
  if (rough.length === 0) return [];
  return [{ severity: "info", code: "count-first", message: `${rough.length} kind${rough.length === 1 ? "" : "s"} of part to count before the build, because the model uses more than ${100 * RECOUNT_SHARE}% of an estimated count: ${rough.map((l) => `${l.part} ${l.needed} of ${l.owned}`).join(", ")}`, parts: [], fix: "Count them and record what there is with the scan-inventory skill." }];
}

type Needed = Pick<PartRecord, "id" | "part" | "color" | "own">; // a part placed or bent between others

export interface InventoryData {
  bom: BomLine[];
  buy: boolean; // the model may use parts beyond the stock
  partCount: number;
  wantedList?: string | null; // the file the list to buy was written to, null for none; there once the outputs are written
}

export function checkInventory(view: ModelView): CheckReport<InventoryData> {
  const stockOf = partStocks();
  const { scheme } = view.json;
  const buy = view.json.buy === true;
  const catalog = (p: Needed): CatalogPart => getPart(p.part);
  const bent = view.bent.map((s) => ({ ...s, cm: cutCm(s) }));
  const parts = [...view.json.parts, ...bent.filter((s) => s.cm === null)].sort((a, b) => a.part.localeCompare(b.part));

  const findings: Finding[] = [];
  const bom: BomLine[] = [];
  const kinds: Parameters<typeof recountFindings>[0] = [];
  const body = { needed: 0, recorded: 0 }; // parts of the body, and those of them the stock has in its colour
  const refs = (placed: Needed[]): Finding["parts"] => placed.slice(0, 5).map(refOf);
  for (const [group, placed] of Map.groupBy(parts, (p) => countedAs(catalog(p)))) {
    const { id, name } = catalog(placed[0]);
    const needed = placed.length;
    const stock = stockOf(catalog(placed[0]));
    const { owned: count, estimate, limit } = stock;
    const inColours = [...Map.groupBy(placed, (p) => neededIn(p, view.json))].sort(([a], [b]) => (a ?? Infinity) - (b ?? Infinity));
    const lines = linesOf(inColours.map(([colour, own]) => ({ colour, count: own.length })), stock);
    for (const [n, line] of lines.entries()) {
      const [colour, [first]] = inColours[n];
      const lots = colour === null ? stock : stock.colours.get(colour);
      bom.push({ part: first.part, countedAs: group, name: catalog(first).name, ...line, source: line.owned === 0 ? "none" : lots?.estimate ? "estimate" : "scan", absent: colour === null ? null : absentBy(catalog(first), colour) });
    }
    const shortfall = lines.reduce((n, l) => n + l.shortfall, 0);
    kinds.push({ part: id, needed, owned: count, estimate, limit, left: Math.max(0, limit - needed), shortfall });
    if (scheme && !buy) {
      const inBody = placed.filter((p) => p.own && p.color === scheme.body).length;
      const [{ shortfall: others }] = linesOf([{ colour: scheme.body, count: inBody }], stock);
      body.needed += inBody;
      body.recorded += inBody - others;
    }
    if (shortfall > 0 && !buy) {
      const others = [...new Set(placed.map((p) => p.part))].slice(1);
      const need = others.length === 0 ? `${id} ${name}: need ${needed}` : `${id} ${name} and its equivalent${others.length === 1 ? "" : "s"} ${others.join(", ")}: need ${needed} together`;
      const why = count === 0 ? "not in the inventory" : estimate ? `limit is ${limit} of ${count}, counting 75% of the estimated lots` : `only ${count} owned`;
      findings.push({ severity: "error", code: "shortfall", message: `${need}, ${why}; short by ${shortfall}`, parts: refs(placed), fix: count === 0 ? `Order ${shortfall} of ${id} from the wanted list, or redesign without it.` : `Use a different part for ${shortfall} of them, or order them from the wanted list.` });
    }
  }
  bom.push(...cutLines(bent.flatMap(({ part, cm }) => (cm === null ? [] : [{ part, cm }]))));
  findings.push(...lowFindings(kinds), ...recountFindings(kinds));
  if (scheme && body.needed > 0) findings.push({
    severity: "info", code: "body-colour", message: `the inventory records ${body.recorded} of the ${body.needed} body parts in ${kit().looks.colours.colourName(scheme.body)}${body.recorded < body.needed ? "; take the others in any colour" : ""}`,
    parts: [], fix: "Nothing to do: a model of owned parts takes them in the colours there are.",
  });
  for (const [id, placed] of Map.groupBy(parts, (p) => p.part)) {
    const { name, verification: { status } } = catalog(placed[0]);
    if (status !== "unverified" && status !== "partial") continue;
    findings.push({ severity: "warning", code: "part-status", message: `${id} ${name} has catalog status ${status}, so its connectors are not confirmed`, parts: refs(placed), fix: `Inspect the ${id} connector sheet before relying on it.` });
  }
  return checkReport("inventory", findings, { bom, buy, partCount: partsIn(view.json) });
}

// What a model needs, against the stock.
export const bomOf = (model: Model): BomLine[] => checkInventory(new ModelView(toModelJson(model))).data.bom;
