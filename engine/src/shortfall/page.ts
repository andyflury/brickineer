// `brickineer shortfall <model...>`: the parts several models lack together, as a page that exports a BrickLink wanted list.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { catalogVersion, getPart, loadCatalog, partLibrary } from "../catalog/load.ts";
import { absentBy, bomOf, countedAs, ESTIMATE_LIMIT, linesOf, partStocks, toCut, wantedList } from "../checks/inventory.ts";
import type { BomLine, CutNeed } from "../checks/inventory.ts";
import type { ModelModule } from "../checks/run.ts";
import { isWritten, keepsNothing, loadModel, modelFile } from "../checks/run.ts";
import { finishedBuild } from "../dsl/finished.ts";
import type { Model } from "../dsl/model.ts";
import { partPictures } from "../inventory/pictures.ts";
import type { PartPictures, PictureSource } from "../inventory/pictures.ts";
import { stockLots } from "../inventory/stock.ts";
import { kit } from "../kit.ts";
import { inTable, piecesOf } from "../order/list.ts";
import type { Piece } from "../order/list.ts";
import { hasOrder } from "../order/orders.ts";
import { modelDir, modelName, workspace } from "../paths.ts";
import { drawParts } from "../render/part-picture.ts";
import type { ColouredPart } from "../render/part-picture.ts";
import { loadSettings } from "../settings.ts";
import type { Language } from "../settings.ts";
import { bentName, partName } from "../viewer/names.ts";
import { escapeHtml, htmlPage, INDEX_CSS } from "../viewer/page.ts";
import { ownPicture, partPicture, pictureStyles } from "../viewer/part-picture.ts";

export interface ShortfallLine {
  part: string;
  name: string;
  colour?: number; // LDraw's code of the colour it is wanted in, left out where any does
  needed: number; // summed over the models, a model named twice counting twice
  limit: number; // usable count: ESTIMATE_LIMIT of estimated lots
  owned: number;
  shortfall: number;
  recount: boolean; // short, though the owned count, estimates in full, covers the need
  look?: boolean; // of a part wanted in a colour: the family has more of it, in a colour nobody recorded for certain
  absent?: string | null; // of a part wanted in a colour: the source by which no set has it in that colour
  models: string[]; // the models that use the part, each once
}

export interface ShortfallResult {
  page: string;
  models: string[]; // folder names
  parts: ShortfallLine[];
  cut: CutNeed[]; // what the models need cut to length, which the wanted list does not hold
  xml: string;
  notes: string[]; // for each model that may buy, whose pieces the list is of
  warning: string | null; // of how many parts there is no picture, and why
}

const COLUMN = 88; // CSS pixels of the pictures' column
export const PICTURE_SIDE = 2 * COLUMN; // pixels of a picture in a colour, sharp on a screen of two to a CSS pixel

// Draws parts in their colours, `size` pixels square, in the order asked for; null for one that cannot be drawn, with the reason in `lost`.
export type DrawColoured = (parts: ColouredPart[], size: number, lost: string[]) => Promise<(Buffer | null)[]>;

const drawColoured: DrawColoured = async (parts, size, lost) => (await drawParts(parts, partLibrary(), { size, lost })).pictures;

export interface ShortfallOptions {
  pictures: PictureSource; // of the parts wanted in any colour
  draw?: DrawColoured; // of those wanted in one
  out?: string; // default <workspace>/out/shortfall
  language?: Language; // default the workspace's
}

export interface ListedModel {
  name: string; // of the folder
  dir: string;
  file: string; // model.ts
  module: ModelModule;
  model: Model;
}

// The default build of a model whose parts are listed to be bought. Throws an error naming the model when it does not build or has faults, or when it may buy and its .mpd, whose pieces it keeps once they are bought, is not that build.
export async function listedModel(target: string): Promise<ListedModel> {
  const [dir, file] = [modelDir(target), modelFile(target)];
  const name = modelName(dir);
  let module: ModelModule;
  try {
    module = await loadModel(file);
  } catch (e) {
    throw new Error(`${name} does not build: ${e instanceof Error ? e.message : String(e)}`);
  }
  const model = finishedBuild(module, name);
  const lost = keepsNothing(file, model);
  if (lost) throw new Error(`${name}: ${lost.message}. ${lost.fix}`);
  if (model.buy && !isWritten(file, model)) throw new Error(`${name}.mpd is missing or not what model.ts builds, and the list is of the pieces it holds: run node ${file}, then ask again`);
  return { name, dir, file, module, model };
}

// Whether a model takes every part but the electric ones from an order: the stock holds no other part.
function allToOrder(): boolean {
  const catalog = loadCatalog();
  return stockLots().every((l) => l.qty === 0 || kit().parts.electric(catalog.get(l.part_id)?.name ?? l.name));
}

// The lines of a model whose parts are all to order: what does in any colour, and of which the family has none, is listed in those it is drawn in.
function inDrawnColours(bom: BomLine[], pieces: Piece[]): BomLine[] {
  const any = Map.groupBy(pieces.filter((p) => p.any), (p) => countedAs(getPart(p.part)));
  return bom.flatMap((line) => (line.colour !== null || line.cut !== undefined || line.owned > 0 ? [line] : [...Map.groupBy(any.get(line.countedAs)!, (p) => inTable(p.colour))]
    .map(([colour, own]) => ({ ...line, colour, needed: own.length, shortfall: own.length, absent: absentBy(getPart(line.part), colour) }))));
}

async function modelBom(target: string): Promise<{ name: string; title: string; bom: BomLine[]; notes: string[] }> {
  const { name, file, module, model } = await listedModel(target);
  const bom = bomOf(model);
  return { name, title: typeof module.title === "string" ? module.title : name, bom: allToOrder() ? inDrawnColours(bom, piecesOf(name, model)) : bom, notes: model.buy && !hasOrder(name) ? [`The list is of the pieces ${name}.mpd holds. Before any part of it is ordered, make it from pieces chosen anew: delete that file, run node ${file} and ask again. Once parts are ordered, never delete it.`] : [] };
}

// Combines the BOMs: needed is summed per part and its equivalents and per colour, and the sums share the stock as those of one model do. Only lines with a shortfall, by part id and colour.
export function combine(boms: { name: string; bom: BomLine[] }[]): (BomLine & { models: string[] })[] {
  const all = boms.flatMap(({ name, bom }) => bom.filter((line) => line.cut === undefined).map((line) => ({ name, line })));
  const stockOf = partStocks();
  return [...Map.groupBy(all, ({ line }) => line.countedAs).values()].flatMap((kind) => {
    const sums = [...Map.groupBy(kind, ({ line }) => line.colour)].sort(([a], [b]) => (a ?? Infinity) - (b ?? Infinity));
    const lines = linesOf(sums.map(([colour, of]) => ({ colour, count: of.reduce((n, { line }) => n + line.needed, 0) })), stockOf(getPart(kind[0].line.part)));
    return sums.map(([, of], n) => ({ ...of[0].line, ...lines[n], models: [...new Set(of.map(({ name }) => name))] }));
  }).filter((l) => l.shortfall > 0).sort((a, b) => a.part.localeCompare(b.part));
}

const TEXT = {
  de: {
    title: "Fehlende Teile",
    models: (m: string) => `Für ${m}`,
    rule: (share: number) => `Der Bedarf ist über alle diese Modelle zusammengezählt; von einer geschätzten Anzahl gelten ${share} % als vorhanden. Die Mengen passt ihr bei BrickLink oder BrickOwl an.`,
    all: { title: "Teile zum Bestellen", rule: "Das sind alle Teile, die ihr bestellen müsst, denn außer elektrischen Teilen ist euer Bestand leer. Die Farben sind die des Modells; in einer anderen Farbe passen die Teile genauso. Der Bedarf ist über alle diese Modelle zusammengezählt. Die Mengen passt ihr bei BrickLink oder BrickOwl an." },
    none: "Es fehlt nichts: ihr habt alle Teile für diese Modelle.",
    needed: "gebraucht", usable: "nutzbar", owned: "vorhanden", missing: "fehlen", forModels: "für",
    recount: "Zählt zuerst nach: Geschätzt habt ihr genug.",
    look: "Schaut zuerst nach: Ihr habt dieses Teil, und die Farbe hat niemand erfasst.",
    absent: (source: string) => `Laut ${source} kommt es in keinem Set in dieser Farbe vor.`,
    export: "Wunschliste exportieren",
    cut: "Schneidet das von dem ab, was ihr habt; der Bestand zählt es nicht:",
    pieces: (n: number) => `in ${n} ${n === 1 ? "Stück" : "Stücken"}`,
  },
  en: {
    title: "Missing parts",
    models: (m: string) => `For ${m}`,
    rule: (share: number) => `Needs are summed over all these models, and ${share} % of an estimated count is usable. Adjust the quantities at BrickLink or BrickOwl.`,
    all: { title: "Parts to order", rule: "These are all the parts to order, because apart from electric parts your inventory is empty. The colours are those of the model; in another colour the parts fit just as well. Needs are summed over all these models. Adjust the quantities at BrickLink or BrickOwl." },
    none: "Nothing is missing: you have every part for these models.",
    needed: "needed", usable: "usable", owned: "owned", missing: "missing", forModels: "for",
    recount: "Count first: by estimate you have enough.",
    look: "Look for it first: you have this part, and nobody has recorded in which colour.",
    absent: (source: string) => `By ${source} no set has it in this colour.`,
    export: "Export wanted list",
    cut: "Cut these from what you have; the stock does not count them:",
    pieces: (n: number) => `in ${n} ${n === 1 ? "piece" : "pieces"}`,
  },
} as const;

const CSS = `
main { padding: 18px 16px 32px; max-width: 900px; }
.intro { color: var(--color-ink-muted); margin: 0 0 14px; }
ul.parts { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 12px; }
.part { display: grid; grid-template-columns: ${COLUMN}px minmax(0, 1fr); gap: 10px 14px; align-items: center; background: var(--color-surface); border-radius: 16px; box-shadow: inset 0 0 0 1px var(--color-hairline), var(--shadow-1); padding: 12px; }
.part .ph { font-weight: 700; font-size: 14px; }
.part h2 { font-size: 19px; line-height: 1.2; margin: 0; overflow-wrap: anywhere; }
.part .id { color: var(--color-ink-muted); font: 400 14px/1.3 var(--font-code); }
.part .meta { color: var(--color-ink-muted); font-size: 15px; margin: 4px 0 0; }
.part .missing, .part .recount { font-weight: 700; margin: 4px 0 0; }
.cutting { margin: 24px 0 4px; }
.cut { font-weight: 700; }
a.export { display: inline-flex; align-items: center; margin-top: 18px; min-height: 52px; padding: 0 24px; border-radius: 14px; font-weight: 700; text-decoration: none; background: var(--color-accent); color: var(--color-on-accent); box-shadow: var(--shadow-edge); }
a.export:hover { background: var(--color-accent-hover); }
a.export:active { transform: translateY(2px); box-shadow: var(--shadow-edge-press); }
@media (prefers-reduced-motion: reduce) {
  a.export:active { transform: none; }
}
`;

// The pictures of the lines wanted in a colour, each drawn in it, and of how many there is none, with the first reason.
async function colouredPictures(lines: ShortfallLine[], draw: DrawColoured): Promise<{ drawn: Map<ShortfallLine, Buffer | null>; warning: string | null }> {
  const wanted = lines.flatMap((line) => (line.colour === undefined ? [] : [{ line, part: getPart(line.part), colour: line.colour }]));
  const lost: string[] = [];
  let pictures: (Buffer | null)[] = [];
  if (wanted.length > 0) try {
    pictures = await draw(wanted.map(({ part, colour }) => ({ part, colour })), PICTURE_SIDE, lost);
  } catch (e) {
    lost.push(e instanceof Error ? e.message : String(e));
  }
  const drawn = new Map(wanted.map(({ line }, i) => [line, pictures[i] ?? null]));
  const without = [...drawn.values()].filter((p) => p === null).length;
  return { drawn, warning: without === 0 ? null : `no pictures in their colour for ${without} parts: ${lost[0]}` };
}

// The page, one file that shows its pictures wherever it lies; `titles` names each model by its folder name, the export link carries `xml`, and with `all` to order the page is the list of all parts, without what is owned.
function shortfallHtml(titles: Map<string, string>, parts: ShortfallLine[], cut: CutNeed[], xml: string, pictures: PartPictures, drawn: Map<ShortfallLine, Buffer | null>, language: Language, all: boolean): string {
  const t = TEXT[language];
  const heading = all ? t.all.title : t.title;
  const title = (name: string): string => titles.get(name) ?? name;
  const rows = parts.map((p) => `
<li class="part" data-part="${escapeHtml(p.part)}">
  ${p.colour === undefined ? partPicture(p.part, pictures) : ownPicture(p.part, drawn.get(p)!)}
  <div><h2>${escapeHtml(partName(p.part, p.name, language))} <span class="id">${escapeHtml(p.part)}</span></h2>
  <p class="missing">${p.shortfall}${all ? "×" : ` ${t.missing}`}${p.colour === undefined ? "" : `, in ${kit().looks.colours.colourName(p.colour, language)}`}</p>${p.recount ? `
  <p class="recount">${t.recount}</p>` : ""}${p.look ? `
  <p class="recount">${t.look}</p>` : ""}${p.absent ? `
  <p class="recount">${escapeHtml(t.absent(p.absent))}</p>` : ""}
  <p class="meta">${all ? "" : `${p.needed} ${t.needed} · ${p.limit} ${t.usable} · ${p.owned} ${t.owned} · `}${t.forModels} ${escapeHtml(p.models.map(title).join(", "))}</p></div>
</li>`).join("");
  const sheets = pictures.sheets.map((file) => `data:image/webp;base64,${readFileSync(file).toString("base64")}`);
  const body = parts.length === 0 ? `<p>${t.none}</p>` : `<p class="intro">${escapeHtml(all ? t.all.rule : t.rule(ESTIMATE_LIMIT * 100))}</p>
<ul class="parts">${rows}
</ul>
<a class="export" href="data:application/xml;base64,${Buffer.from(xml).toString("base64")}" download="wanted-list.xml">${t.export}</a>`;
  const cutting = cut.length === 0 ? "" : `
<p class="cutting">${t.cut}</p>
<ul>${cut.map((c) => `<li class="cut">${escapeHtml(`${bentName(c, language)} ${t.pieces(c.pieces)}`)}</li>`).join("")}</ul>`;
  return htmlPage(language, heading, INDEX_CSS + pictureStyles(pictures, sheets) + CSS, `
<header><h1>${heading}</h1></header>
<main>
<p class="intro">${escapeHtml(t.models([...new Set(titles.values())].join(", ")))}</p>
${body}${cutting}
</main>`);
}

// Writes <out>/index.html and <out>/wanted-list.xml for the named models.
export async function writeShortfall(targets: string[], options: ShortfallOptions): Promise<ShortfallResult> {
  const ws = workspace();
  const boms = [];
  for (const target of targets) boms.push(await modelBom(target));
  const lines = combine(boms);
  const out = options.out ?? join(ws.outDir, "shortfall");
  mkdirSync(out, { recursive: true });
  const parts = lines.map(({ part, name, colour, needed, limit, owned, shortfall, recount, look, absent, models }): ShortfallLine => ({ part, name, ...(colour === null ? {} : { colour }), needed, limit, owned, shortfall, recount, ...(colour === null ? {} : { look, absent }), models }));
  const models = boms.map((b) => b.name);
  const language = options.language ?? loadSettings(ws.dir).language;
  const titles = new Map(boms.map((b) => [b.name, b.title]));
  const cut = toCut(boms.flatMap((b) => b.bom));
  const wanted = wantedList(lines);
  const pictures = await partPictures(parts.filter((p) => p.colour === undefined).map((p) => p.part), { ...options.pictures, version: catalogVersion() });
  const { drawn, warning } = await colouredPictures(parts, options.draw ?? drawColoured);
  const page = join(out, "index.html");
  writeFileSync(page, shortfallHtml(titles, parts, cut, wanted, pictures, drawn, language, allToOrder()));
  const xml = join(out, "wanted-list.xml");
  writeFileSync(xml, wanted);
  return { page, models, parts, cut, xml, notes: [...new Set(boms.flatMap((b) => b.notes))], warning: [pictures.warning, warning].filter((w) => w !== null).join("\n") || null };
}
