// Generates the model library: an index page in the settings language with each model's viewer beside it.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadModel } from "../checks/run.ts";
import type { ModelModule } from "../checks/run.ts";
import { toMpd } from "../dsl/ldraw-output.ts";
import type { Model } from "../dsl/model.ts";
import type { Vec3 } from "../math.ts";
import { workspace } from "../paths.ts";
import { open, renderModel, renewPage, shut } from "../render/render.ts";
import type { Session } from "../render/render.ts";
import { loadSettings } from "../settings.ts";
import type { Language } from "../settings.ts";
import { PageTooBig, shownModel, writePage } from "./build.ts";
import type { Shown, ViewerResult } from "./build.ts";
import type { PictureSource } from "../inventory/pictures.ts";
import { stockLots } from "../inventory/stock.ts";
import { writeInventory } from "./inventory-page.ts";
import type { InventoryPageResult } from "./inventory-page.ts";
import { escapeHtml, htmlPage, INDEX_CSS } from "./page.ts";
import { STRINGS } from "./strings.ts";

const PICTURE_SIZE = 1200; // px of the rendered finished model

// A model the library page does not show, with what is wrong with it.
export interface LeftOut {
  name: string;
  reason: string;
}

export interface LibraryEntry {
  name: string;
  title: string;
  functions: string[];
  parts: number;
  steps: number;
  page: string; // relative to the index
  picture: string; // relative to the index
}

// The finished model from its `view` (see modelView), else from the iso view; `edges` as in RenderOptions, drawn in `session` where one is open.
export async function renderPicture(model: Model, name: string, out: string, view: Vec3 | null, edges = true, session?: Session): Promise<void> {
  const tmp = mkdtempSync(join(tmpdir(), "brickineer-library-"));
  try {
    const mpd = join(tmp, `${name}.mpd`);
    writeFileSync(mpd, toMpd(model));
    const [png] = await renderModel(mpd, { outDir: tmp, size: PICTURE_SIZE, edges, ...(view === null ? { views: ["iso"] } : { views: ["hero"], directions: { hero: view } }) }, session);
    copyFileSync(png, out);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

const CSS = `
main { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr)); gap: 20px; padding: 20px 16px 32px; }
.card { display: flex; flex-direction: column; background: var(--color-surface); color: inherit; text-decoration: none; border: 2px solid var(--color-line); border-radius: 20px; box-shadow: var(--shadow-1); overflow: hidden; touch-action: manipulation; transition: transform 0.2s; }
.card:hover { transform: translateY(-2px); }
.card:focus-visible { outline-offset: 4px; }
.pic { display: block; isolation: isolate; background: var(--color-stage); border-bottom: 2px solid var(--color-line); }
.pic img { display: block; width: 100%; aspect-ratio: 3 / 2; object-fit: contain; mix-blend-mode: multiply; }
.card h2 { font-size: 26px; line-height: 1.15; margin: 14px 18px 4px; }
.meta { color: var(--color-ink-muted); margin: 0 18px; }
.functions { list-style: none; display: flex; flex-wrap: wrap; gap: 8px; margin: 12px 18px 18px; padding: 0; }
.functions li { background: var(--color-chip-bg); color: var(--color-ink); border-radius: 999px; padding: 3px 12px; font-size: 15px; font-weight: 500; }
@media (prefers-reduced-motion: reduce) {
  .card { transition: none; }
  .card:hover { transform: none; }
}
`;

export function libraryHtml(entries: LibraryEntry[], language: Language): string {
  const t = STRINGS[language];
  const cards = entries.map((e) => `
<a class="card" href="${escapeHtml(e.page)}">
  <span class="pic"><img src="${escapeHtml(e.picture)}" alt=""></span>
  <h2>${escapeHtml(e.title)}</h2>
  <p class="meta">${t.meta(e.parts, e.steps)}</p>
  <ul class="functions">${e.functions.map((f) => `<li>${escapeHtml(f)}</li>`).join("")}</ul>
</a>`).join("");
  return htmlPage(language, t.library, INDEX_CSS + CSS, `
<header><h1>${t.library}</h1><a class="link" href="inventory.html">${t.parts}</a></header>
<main>${cards}
</main>`);
}

// Writes index.html, models/<name>.html and models/<name>.png (a render of the finished model) into `out`, for every model in the workspace's models/ that exports a title, smallest first, and the inventory page. A model that does not load or build, has a fault or makes a page over the size limit is left out with its reason; any other failure stops the run. The new pages replace `out`/models once all of them are written, and the old ones stay where every model is left out.
export async function writeLibrary(out: string, pictures: PictureSource): Promise<{ index: string; models: LibraryEntry[]; leftOut: LeftOut[]; warnings: string[]; inventory: InventoryPageResult }> {
  const ws = workspace();
  const root = ws.modelsDir;
  const [stock, { language }] = [stockLots(), loadSettings(ws.dir)]; // before the models, so that a file of these that cannot be read is not taken for their fault
  const made = join(out, "models.new");
  rmSync(made, { recursive: true, force: true });
  mkdirSync(made, { recursive: true });
  const entries: LibraryEntry[] = [];
  const leftOut: LeftOut[] = [];
  const warnings: string[] = []; // of the models' pages
  let session: Session | undefined; // for all pictures, its page renewed for each model, which frees the memory of the one before
  try {
    for (const name of readdirSync(root).sort()) {
      const dir = join(root, name);
      const file = join(dir, "model.ts");
      if (!existsSync(file)) continue;
      const leave = (e: unknown): void => void leftOut.push({ name, reason: e instanceof Error ? e.message : String(e) });
      let module: ModelModule;
      let shown: Shown;
      try {
        module = await loadModel(file);
        if (typeof module.title !== "string") continue;
        shown = await shownModel(dir);
      } catch (e) {
        leave(e);
        continue;
      }
      let viewer: ViewerResult;
      try {
        viewer = await writePage(shown, join(made, `${name}.html`), "../index.html");
      } catch (e) {
        if (!(e instanceof PageTooBig)) throw e;
        leave(e);
        continue;
      }
      if (viewer.warning !== null) warnings.push(viewer.warning);
      if (session === undefined) session = await open();
      else await renewPage(session);
      await renderPicture(shown.model, name, join(made, `${name}.png`), shown.view, true, session);
      entries.push({ name, title: shown.title, functions: module.functions ?? [], parts: viewer.parts, steps: viewer.steps, page: `models/${name}.html`, picture: `models/${name}.png` });
    }
    if (entries.length === 0 && leftOut.length > 0) throw new Error(`no model can be shown, so the library stays as it was:\n${leftOut.map((m) => `${m.name}: ${m.reason}`).join("\n")}`);
    rmSync(join(out, "models"), { recursive: true, force: true });
    renameSync(made, join(out, "models"));
  } finally {
    if (session !== undefined) await shut(session);
    rmSync(made, { recursive: true, force: true });
  }
  entries.sort((a, b) => a.parts - b.parts);
  const index = join(out, "index.html");
  writeFileSync(index, libraryHtml(entries, language));
  return { index, models: entries, leftOut, warnings, inventory: await writeInventory(out, language, pictures, stock) };
}
