// Makes the files a model has on its library page, from its folder: for `share` and for the library's website.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { catalogVersion } from "../catalog/load.ts";
import { loadModel, posesOf } from "../checks/run.ts";
import { finishedBuild } from "../dsl/finished.ts";
import { toMpd } from "../dsl/ldraw-output.ts";
import { familyOf, ID } from "../library/contract.ts";
import type { BomLine, LibraryEntry } from "../library/contract.ts";
import { trimPicture, WEBP_QUALITY, writeImage } from "../render/picture-file.ts";
import { modelName } from "../paths.ts";
import { isLanguage } from "../settings.ts";
import { modelView, viewerPage } from "../viewer/build.ts";
import { partCount } from "../viewer/gather.ts";
import { renderPicture } from "../viewer/library.ts";
import type { ViewerData } from "../viewer/types.ts";

export type Difficulty = "small" | "medium" | "large";

export const CONCEPT_WIDTH = 1200; // px of concept.webp

export const difficultyOf = (parts: number): Difficulty => (parts < 200 ? "small" : parts < 500 ? "medium" : "large");

// The first prose paragraph of a CONCEPT.md: headings, images, lists, tables and quotes are skipped; emphasis and links become plain text.
export function firstParagraph(markdown: string): string | null {
  for (const block of markdown.split(/\n\s*\n/)) {
    const text = block.trim();
    if (text === "" || /^(#|!\[|[-*+] |\d+\. |\||>|```)/.test(text)) continue;
    return text.replace(/\s*\n\s*/g, " ").replace(/\*\*|__|`/g, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
  }
  return null;
}

// The first Markdown image of a CONCEPT.md, relative to its folder.
export function conceptImage(markdown: string): string | null {
  const m = /!\[[^\]]*\]\(([^)\s]+)\)/.exec(markdown);
  return m ? m[1] : null;
}

// The picture that the CONCEPT.md in a model's folder shows, null where it shows none. It lies in the concept/ folder of the model, or of the one it translates; a picture from anywhere else is refused, so that nothing but a concept picture goes out with a model.
export function conceptFile(dir: string): string | null {
  const card = resolve(dir, "CONCEPT.md");
  const image = existsSync(card) ? conceptImage(readFileSync(card, "utf8")) : null;
  if (image === null) return null;
  const folders = [resolve(dir), resolve(dir, "..", familyOf(modelName(dir)))];
  const meant = folders.map((folder) => resolve(folder, image)).filter((file) => folders.some((folder) => file.startsWith(join(folder, "concept") + sep)));
  if (meant.length === 0) throw new Error(`${card} shows ${image}, which is outside the model's concept/ folder; only a picture from there goes with a model`);
  const file = meant.find((f) => existsSync(f));
  if (file === undefined) throw new Error(`${card} shows ${image}, which does not exist`);
  return file;
}

export function bomOf(data: ViewerData): BomLine[] {
  const lines = new Map<string, BomLine>();
  for (const t of data.totals) {
    const shape = data.shapes[t.shape];
    const key = `${shape.id} ${shape.name}`; // a part cut to length has a line for each length
    const line = lines.get(key) ?? { id: shape.id, name: shape.name, count: 0 };
    line.count += t.count;
    lines.set(key, line);
  }
  return [...lines.values()].sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
}

export interface BakeOptions {
  appVersion: string;
  author: string; // display name
  licence: string;
  description?: string; // replaces the model's description export and CONCEPT.md
  picture?: (data: ViewerData) => string | null; // the path of a PNG or JPEG that takes the place of the three.js render; null for none
}

export interface Baked {
  entry: LibraryEntry;
  stepText: string[]; // the viewer's step text, in order
  data: ViewerData;
  geometry: Buffer; // gzip, as bakeShapes returns it
}

// Writes viewer.html, picture.png (the picture the options give, else the three.js render, trimmed to the model), <id>.mpd, model.ts and concept.webp, when CONCEPT.md shows a picture, into `out`.
export async function bakeModel(dir: string, out: string, options: BakeOptions): Promise<Baked> {
  const id = modelName(dir);
  if (!ID.test(id)) throw new Error(`model folder name must be lowercase letters, digits and -: ${id}`);
  const file = join(dir, "model.ts");
  const module = await loadModel(file);
  if (typeof module.title !== "string") throw new Error(`${file} exports no title`);
  if (!isLanguage(module.language)) throw new Error(`${file} exports no language "de" or "en"`);
  const functions = Array.isArray(module.functions) ? module.functions.filter((f): f is string => typeof f === "string") : [];
  const picturedAs = conceptFile(dir);
  const conceptMd = join(dir, "CONCEPT.md");
  const concept = existsSync(conceptMd) ? readFileSync(conceptMd, "utf8") : "";
  const description = options.description ?? (typeof module.description === "string" ? module.description : firstParagraph(concept));
  if (!description) throw new Error(`${id}: no description; export one from model.ts, write CONCEPT.md or pass one`);

  const model = finishedBuild(module, id);
  mkdirSync(out, { recursive: true });
  const view = modelView(module, file);
  const { html, data, geometry } = await viewerPage(model, module.language, id, module.title, null, view, posesOf(module));
  writeFileSync(join(out, "viewer.html"), html);
  const given = options.picture?.(data) ?? null;
  const picture = join(out, "picture.png");
  if (given === null) await renderPicture(model, id, picture, view);
  await trimPicture(given ?? picture, picture);
  writeFileSync(join(out, `${id}.mpd`), toMpd(model));
  copyFileSync(file, join(out, "model.ts"));
  if (picturedAs !== null) await writeImage(picturedAs, join(out, "concept.webp"), { width: CONCEPT_WIDTH, quality: WEBP_QUALITY });

  const parts = partCount(data);
  const entry: LibraryEntry = {
    id, title: module.title, description, language: module.language, difficulty: difficultyOf(parts), parts, steps: data.steps.length, functions,
    author: options.author, built: false, appVersion: options.appVersion, licence: options.licence, concept: picturedAs !== null, bom: bomOf(data), catalogSnapshot: catalogVersion(),
  };
  return { entry, stepText: data.steps.map((s) => s.text), data, geometry };
}
