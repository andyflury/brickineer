// The inventory page of the library: one picture card per part type, grouped by category, with client-side filters.
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { catalogVersion } from "../catalog/load.ts";
import { usableCount } from "../checks/inventory.ts";
import { partPictures } from "../inventory/pictures.ts";
import type { PartPictures, PictureSource } from "../inventory/pictures.ts";
import { byName, SOURCES, totals } from "../inventory/rebuild.ts";
import type { Lot, PartTotal, Source } from "../inventory/rebuild.ts";
import { toldBy } from "../inventory/told.ts";
import { kit } from "../kit.ts";
import type { Category } from "../kit.ts";
import { workspace } from "../paths.ts";
import type { Language } from "../settings.ts";
import { partName } from "./names.ts";
import { escapeHtml, htmlPage, INDEX_CSS } from "./page.ts";
import { partPicture, pictureStyles } from "./part-picture.ts";
import { STRINGS } from "./strings.ts";

const CSS = `
#filters { display: flex; flex-direction: column; gap: 12px; padding: 18px 16px 4px; }
#q { font: 500 17px/1.2 var(--font-text); color: var(--color-ink); background: var(--color-surface); min-height: 48px; width: 100%; max-width: 480px; padding: 0 18px; border: 1.5px solid var(--color-control-line); border-radius: 999px; }
#q::placeholder { color: var(--color-ink-muted); opacity: 1; }
#q:hover { border-color: var(--color-ink); }
.chips { display: flex; flex-wrap: wrap; gap: 8px; }
.chips button { border: 1.5px solid var(--color-control-line); background: transparent; font: 700 15px/1.1 var(--font-text); }
.chips button:hover { background: var(--color-tint); }
.chips button[aria-pressed="true"] { background: var(--color-ink); border-color: var(--color-ink); color: var(--color-on-ink); }
header .total { flex-basis: 100%; margin: 0; order: 3; color: var(--color-ink-muted); }
#count { color: var(--color-ink-muted); margin: 0; }
main { padding: 8px 16px 32px; }
main h2 { font-size: 26px; margin: 22px 0 12px; }
.grid { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 150px), 1fr)); gap: 12px; }
.part { display: flex; flex-direction: column; background: var(--color-surface); border-radius: 16px; box-shadow: inset 0 0 0 1px var(--color-hairline), var(--shadow-1); overflow: hidden; padding: 8px; }
.part .ph { font: 600 22px/1.2 var(--font-display); }
.part .qty { font: 600 24px/1.2 var(--font-display); margin: 8px 4px 0; }
.part .name { font-size: 16px; line-height: 1.25; margin: 2px 4px 0; overflow-wrap: break-word; hyphens: auto; }
.part .meta { color: var(--color-ink-muted); font-size: 14px; margin: 4px 4px 4px; }
`;

// Shows the cards that match the search words, the pressed category chip and the pressed basis chip; a card matches every basis it has a lot of.
const SCRIPT = `
(() => {
  const q = document.getElementById("q");
  const count = document.getElementById("count");
  const cards = [...document.querySelectorAll(".part")];
  const sections = [...document.querySelectorAll("main section")];
  let cat = "", basis = "";
  const press = (group, value) => group.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.value === value)));
  const update = () => {
    const words = q.value.trim().toLowerCase().split(/\\s+/).filter(Boolean);
    let n = 0;
    for (const c of cards) {
      const show = (!cat || c.dataset.cat === cat) && (!basis || c.dataset.basis.split(" ").includes(basis)) && words.every((w) => c.dataset.search.includes(w));
      c.hidden = !show;
      if (show) n++;
    }
    for (const s of sections) s.hidden = !s.querySelector(".part:not([hidden])");
    count.textContent = count.dataset.template.replace("{n}", String(n));
  };
  const cats = document.getElementById("cats");
  cats.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    cat = b.dataset.value;
    press(cats, cat);
    update();
  });
  const bases = document.getElementById("bases");
  bases.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    basis = basis === b.dataset.value ? "" : b.dataset.value;
    press(bases, basis);
    update();
  });
  q.addEventListener("input", update);
  update();
})();
`;

export interface InventoryPart {
  id: string;
  name: string; // in the page language
  inventoryName: string;
  qty: number;
  sources: [Source, number][]; // quantity per lot source, in SOURCES order, non-zero only
  usable: number | null; // for a part with estimate lots
  category: Category;
}

// Part types in the order of their categories, which follow from the active workspace's catalog, then by inventory name.
export function inventoryParts(lots: Lot[], language: Language): InventoryPart[] {
  const { categories, category } = kit().parts;
  const told = toldBy(workspace().catalogJson);
  const groups = new Map<Category, [string, PartTotal][]>(categories.map((c) => [c, []]));
  for (const entry of totals(lots)) groups.get(category(told(entry[0], entry[1].name)))!.push(entry);
  const bySource = new Map<string, Map<Source, number>>();
  for (const l of lots) {
    const m = bySource.get(l.part_id) ?? new Map<Source, number>();
    m.set(l.source, (m.get(l.source) ?? 0) + l.qty);
    bySource.set(l.part_id, m);
  }
  return [...groups].flatMap(([c, items]) => byName(items).map(([id, t]) => {
    const sources = SOURCES.filter((s) => bySource.get(id)!.has(s)).map((s): [Source, number] => [s, bySource.get(id)!.get(s)!]);
    return { id, name: partName(id, t.name, language), inventoryName: t.name, qty: t.qty, sources, usable: t.estimated > 0 ? usableCount(t.qty, t.estimated) : null, category: c };
  }));
}

// The page; `sheets` holds the address of each sheet of `pictures`.
export function inventoryHtml(parts: InventoryPart[], pictures: PartPictures, sheets: string[], language: Language): string {
  const t = STRINGS[language];
  const { categoryNames } = kit().parts;
  const categories = kit().parts.categories.filter((c) => parts.some((p) => p.category === c));
  const bases = SOURCES.filter((s) => parts.some((p) => p.sources.some(([x]) => x === s)));
  const total = parts.reduce((n, p) => n + p.qty, 0);
  const chip = (value: string, label: string, pressed: boolean): string => `<button type="button" data-value="${escapeHtml(value)}" aria-pressed="${pressed}">${escapeHtml(label)}</button>`;
  const card = (p: InventoryPart): string => {
    const search = `${p.id} ${p.name} ${p.inventoryName}`.toLowerCase();
    const counts = p.sources.length === 1 ? [t.basis[p.sources[0][0]]] : p.sources.map(([s, n]) => `${n} ${t.basis[s]}`);
    const meta = [p.id, ...counts, ...(p.usable === null ? [] : [t.usable(p.usable)])].map(escapeHtml).join(" · ");
    return `
<li class="part" data-cat="${categories.indexOf(p.category)}" data-basis="${p.sources.map(([s]) => s).join(" ")}" data-search="${escapeHtml(search)}">${partPicture(p.id, pictures)}<p class="qty">${p.qty}×</p><p class="name">${escapeHtml(p.name)}</p><p class="meta">${meta}</p></li>`;
  };
  const sections = categories.map((c, i) => `
<section data-cat="${i}"><h2>${escapeHtml(categoryNames[language][c])}</h2><ul class="grid" role="list">${parts.filter((p) => p.category === c).map(card).join("")}
</ul></section>`).join("");
  return htmlPage(language, t.inventory, INDEX_CSS + pictureStyles(pictures, sheets) + CSS, `
<header><h1>${escapeHtml(t.inventory)}</h1><a class="link" href="index.html">${escapeHtml(t.allModels)}</a><p class="total">${escapeHtml(t.inventoryMeta(total, parts.length))}</p></header>
<div id="filters">
<input id="q" type="search" placeholder="${escapeHtml(t.search)}" aria-label="${escapeHtml(t.search)}" autocomplete="off">
<div id="cats" class="chips">${chip("", t.all, true)}${categories.map((c, i) => chip(String(i), categoryNames[language][c], false)).join("")}</div>
<div id="bases" class="chips">${bases.map((b) => chip(b, t.basis[b], false)).join("")}</div>
<p id="count" aria-live="polite" data-template="${escapeHtml(t.shown("{n}", String(parts.length)))}">${escapeHtml(t.shown(String(parts.length), String(parts.length)))}</p>
</div>
<main>${sections}
</main>
<script>${SCRIPT}</script>`);
}

export interface InventoryPageResult {
  page: string;
  pictures: number; // parts with one
  missing: string[]; // the ids of those without
  warning: string | null;
}

// Writes inventory.html, the page of these lots, and the sheets of pictures, parts/<n>.webp, into `out`. Replaces `out`/parts.
export async function writeInventory(out: string, language: Language, source: PictureSource, lots: Lot[]): Promise<InventoryPageResult> {
  const parts = inventoryParts(lots, language);
  const pictures = await partPictures(parts.map((p) => p.id), { ...source, version: catalogVersion() });
  rmSync(join(out, "parts"), { recursive: true, force: true });
  mkdirSync(join(out, "parts"), { recursive: true });
  const sheets = pictures.sheets.map((file, i) => {
    const name = `parts/${i}.webp`;
    copyFileSync(file, join(out, name));
    return name;
  });
  const page = join(out, "inventory.html");
  writeFileSync(page, inventoryHtml(parts, pictures, sheets, language));
  return { page, pictures: pictures.cells.size, missing: parts.filter((p) => !pictures.cells.has(p.id)).map((p) => p.id), warning: pictures.warning };
}
