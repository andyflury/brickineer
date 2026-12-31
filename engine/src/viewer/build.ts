// Generates the single-file instruction viewer of a model.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build as esbuild } from "esbuild";
import { loadModel, modelFile, posesOf } from "../checks/run.ts";
import type { ModelView } from "../checks/view.ts";
import { toModelJson } from "../dsl/export.ts";
import { finishedBuild } from "../dsl/finished.ts";
import type { Model } from "../dsl/model.ts";
import type { Vec3 } from "../math.ts";
import { bagStarts } from "../order/orders.ts";
import { APP, modelDir, modelName } from "../paths.ts";
import { isLanguage } from "../settings.ts";
import type { Language } from "../settings.ts";
import { bakeShapes, coloursOf } from "./bake.ts";
import { partCount } from "./gather.ts";
import { motionOf } from "./motion.ts";
import { bentName, partName } from "./names.ts";
import { pageHtml } from "./page.ts";
import { buildOrder } from "./steps.ts";
import type { Shape, ViewerData } from "./types.ts";

export const MAX_BYTES = 16 * 1024 * 1024;

export class PageTooBig extends Error {}

// The page's script, after the licence of every package in it.
async function bundle(): Promise<string> {
  const result = await esbuild({
    absWorkingDir: APP, metafile: true,
    entryPoints: [join(dirname(fileURLToPath(import.meta.url)), "app/main.ts")],
    bundle: true, minify: true, format: "iife", target: "es2022", platform: "browser", write: false, legalComments: "none", logLevel: "silent",
  });
  const packages = new Set(Object.keys(result.metafile.inputs).flatMap((f) => /^node_modules\/(?:@[^/]+\/)?[^/]+/.exec(f)?.[0] ?? []));
  return [...packages].map((dir) => `/*\n${readFileSync(join(APP, dir, "LICENSE"), "utf8")}*/\n`).join("") + result.outputFiles[0].text;
}

// A model module's `view` export: three finite numbers, not all zero, else null when it exports none. Anything else is refused.
export function modelView(module: { view?: unknown }, file: string): Vec3 | null {
  const v = module.view;
  if (v === undefined) return null;
  if (!Array.isArray(v) || v.length !== 3 || !v.every((n) => typeof n === "number" && Number.isFinite(n)) || v.every((n) => n === 0)) {
    throw new Error(`${file} exports a view that is no direction [x, y, z]: ${JSON.stringify(v)}`);
  }
  return [v[0], v[1], v[2]];
}

// `view` is the model's hero view, the module's `view` export (see modelView); `poses` its further builds, as motionOf takes them; `starts` the steps at which the bags of an order begin.
export async function viewerData(model: Model, language: Language, id: string, view: Vec3 | null = null, poses: ModelView[] = [], starts: number[] = []): Promise<{ data: ViewerData; geometry: Buffer }> {
  const order = buildOrder(model);
  for (const [i, step] of starts.entries()) order.steps[step].bag = i + 1;
  const { shapes, geometry } = await bakeShapes(order.shapes);
  for (const s of shapes) s.name = partName(s.id, s.name, language);
  shapes.push(...order.bent.map((b): Shape => ({ id: b.part, body: 0, name: bentName(b, language), chunks: [], lines: 0 })));
  const codes = new Set([...order.instances.map((i) => i.colour), ...order.strands.map((t) => t.colour), ...shapes.flatMap((s) => s.chunks.flatMap((c) => (c.colour === null ? [] : [c.colour])))]);
  const indexOf = new Map(order.instances.map((p, i) => [p.key, i]));
  const data: ViewerData = {
    id, name: model.name, language, colours: coloursOf(codes), shapes, instances: order.instances, assemblies: order.assemblies,
    steps: order.steps, strands: order.strands, totals: order.totals, trains: motionOf(toModelJson(model), indexOf, order.strands, poses), heroView: view,
  };
  return { data, geometry };
}

// A model by its name or folder as a page shows it: its default build, finished, with its title, its view and the language it exports, without which it is refused.
export interface Shown {
  dir: string;
  name: string; // of the folder
  model: Model;
  language: Language;
  title: string; // the one it exports, else the model's name
  view: Vec3 | null;
  poses: ModelView[]; // its further builds
}

export async function shownModel(target: string): Promise<Shown> {
  const dir = modelDir(target);
  const [name, file] = [modelName(dir), modelFile(target)];
  const module = await loadModel(file);
  if (!isLanguage(module.language)) throw new Error(`${file} exports no language "de" or "en"`);
  const model = finishedBuild(module, name);
  return { dir, name, model, language: module.language, title: module.title ?? model.name, view: modelView(module, file), poses: posesOf(module) };
}

export interface ViewerResult {
  path: string;
  bytes: number;
  steps: number;
  parts: number;
  warning: string | null; // that the bags of an order no longer fit the model
}

// The page of the model in folder `id`, titled `title` or the model's name, with a link back to the library when `home` is given, with its data and gzip geometry. A page over the size limit is an error. Only the family's own page is given `starts`.
export async function viewerPage(model: Model, language: Language, id: string, title: string | undefined, home: string | null, view: Vec3 | null = null, poses: ModelView[] = [], starts: number[] = []): Promise<{ html: string; data: ViewerData; geometry: Buffer }> {
  const { data, geometry } = await viewerData(model, language, id, view, poses, starts);
  data.name = title ?? data.name;
  const html = pageHtml(data, geometry.toString("base64"), await bundle(), home);
  const bytes = Buffer.byteLength(html);
  if (bytes > MAX_BYTES) throw new PageTooBig(`the page of ${id} is ${bytes} bytes, over the limit of ${MAX_BYTES}`);
  return { html, data, geometry };
}

// Writes the page in the language the model exports, with the bags of its latest paid order where its steps add what they added then.
export async function writeViewer(target: string, out: string): Promise<ViewerResult> {
  return writePage(await shownModel(target), out);
}

// The same of a model at hand, with a link back to the library when `home` is given.
export async function writePage({ name, model, language, title, view, poses }: Shown, out: string, home: string | null = null): Promise<ViewerResult> {
  const { starts, changed } = bagStarts(name, buildOrder(model).steps.map((s) => s.lines.reduce((n, l) => n + l.count, 0)));
  const { html, data } = await viewerPage(model, language, name, title, home, view, poses, starts);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, html);
  return { path: out, bytes: Buffer.byteLength(html), steps: data.steps.length, parts: partCount(data), warning: changed ? `${name} was changed after its bricks were ordered, so the page does not say which bag to open` : null };
}
