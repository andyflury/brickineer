// Headless renders of LDraw models and part connector sheets, through three.js in Chromium with software WebGL.
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { Browser, Page } from "playwright-core";
import { normalise } from "../catalog/ldraw.ts";
import type { Library } from "../catalog/ldraw.ts";
import { drawnIn } from "../catalog/pieces.ts";
import type { CatalogConnector, CatalogPart } from "../catalog/types.ts";
import type { Vec3 } from "../math.ts";
import { partLibrary, usable } from "../catalog/load.ts";
import { seenWords } from "../catalog/seen.ts";
import { bareOf, buildModel } from "../checks/run.ts";
import { VIEW_NAMES } from "../choices.ts";
import { partLdrawText, toMpd } from "../dsl/ldraw-output.ts";
import { CHROME_ARGS, launch } from "./browser.ts";
import { withoutCables } from "./cables.ts";
import { startServer } from "./server.ts";
import type { RenderServer } from "./server.ts";
import { asksNothing, columnsOf, pictureName, picturesOf, shotsOf, towardsCamera } from "./shots.ts";
import type { Shot, ShotBuild, ShotRequest } from "./shots.ts";

const SHEET_VIEWS = ["iso", "iso-back", "iso-low", "front", "right", "bottom"];
const CELL = 520; // pixels of a view among several
const WHOLE = 900; // pixels of a view alone
const CAMERA = { fov: 35, width: 1500, height: 1000, fill: 0.94 }; // of --camera: degrees from top to bottom, pixels, and the model's share of the side it reaches first

interface PageApi {
  renderViews(args: { url: string; views: string[]; size: number; directions: Record<string, Vec3>; edges: boolean }): Promise<Record<string, string>>;
  renderShots(args: { urls: string[]; shots: Shot[]; cell: number; columns: number }): Promise<string>;
  renderCamera(args: { url: string; towards: Vec3; fov: number; width: number; height: number; fill: number }): Promise<string>;
  renderSheet(args: { url: string; title: string; connectors: CatalogConnector[]; views: string[]; cols: number; cell: number }): Promise<string>;
  renderPart(args: { url: string; size: number; fill: number; ground: string; quality: number }): Promise<string>;
  sheetOf(args: { pictures: (string | null)[]; cell: number; cols: number; rows: number; ground: string; quality: number }): Promise<string>;
}
export type RenderWindow = typeof globalThis & PageApi & { pageReady?: boolean };

export interface Session {
  browser: Browser;
  server: RenderServer;
  page: Page;
}

// A page of the browser with the render script ready.
async function renderPage(browser: Browser, server: RenderServer): Promise<Page> {
  const page = await browser.newPage();
  page.setDefaultTimeout(120000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await page.goto(`${server.origin}/`);
    await page.waitForFunction(() => (globalThis as RenderWindow).pageReady === true, undefined, { timeout: 60000 });
  } catch {
    throw new Error(`render page failed to start: ${errors.join("; ") || "timeout"}`);
  }
  return page;
}

// A server and a browser with one page, which draws from `library`, by default the active catalog's; the caller shuts them.
export async function open(library?: Library): Promise<Session> {
  const server = await startServer(library);
  let browser: Browser | undefined;
  try {
    browser = await launch(CHROME_ARGS);
    return { browser, server, page: await renderPage(browser, server) };
  } catch (e) {
    await browser?.close();
    await server.close();
    throw e;
  }
}

// Replaces the page by a new one, which frees the memory of all it has loaded.
export async function renewPage(s: Session): Promise<void> {
  await s.page.close();
  s.page = await renderPage(s.browser, s.server);
}

export async function shut(s: Session): Promise<void> {
  await s.browser.close();
  await s.server.close();
}

// The bytes of a base64 data URL.
export const bytesOf = (dataUrl: string): Buffer => Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64");

export interface RenderOptions {
  outDir: string;
  size: number; // pixels
  views: string[];
  directions?: Record<string, Vec3>; // further views by name: the direction from the model towards the camera, display coordinates (Y up)
  edges?: boolean; // the dark lines along a part's edges, default true
}

const stem = (file: string): string => basename(file).replace(/\.[^.]+$/, "");

export const modelUrl = (name: string): string => `/model/${encodeURIComponent(name)}`;

// Draws in the session `given`, which stays open, else in one of its own, from `library` as `open` takes it.
export async function within<T>(given: Session | undefined, draw: (s: Session) => Promise<T>, library?: Library): Promise<T> {
  const s = given ?? await open(library);
  try {
    return await draw(s);
  } finally {
    if (given === undefined) await shut(s);
  }
}

// Renders one .mpd from each view, a picture each, in `session` where one is open. Returns the written paths.
export async function renderModel(mpdPath: string, { outDir, size, views, directions = {}, edges = true }: RenderOptions, session?: Session): Promise<string[]> {
  mkdirSync(outDir, { recursive: true });
  const name = stem(mpdPath);
  return within(session, async (s) => {
    s.server.models.set(`${name}.mpd`, readFileSync(mpdPath, "latin1"));
    const images = await s.page.evaluate((args) => (globalThis as RenderWindow).renderViews(args), { url: modelUrl(`${name}.mpd`), views, size, directions, edges });
    return Object.entries(images).map(([view, data]) => {
      const path = join(outDir, `${name}-${view}.png`);
      writeFileSync(path, bytesOf(data));
      return path;
    });
  });
}

const MAX_NAMES = 10;

const fileName = (name: string): string => normalise(name).replace(/\s+/g, " ");

// A model file's text with every tyre in the colour of tyres, and without the type 1 lines, its submodels' included, that name what is neither in it nor on this computer: LDrawLoader draws nothing of a model with one. Says once on stderr which names these are. They are names of a family's model: no other computer is ever asked for them.
export function drawable(text: string, file: string): string {
  const own = new Set([...text.matchAll(/^[ \t]*0[ \t]+FILE[ \t]+(.+)$/gim)].map((m) => fileName(m[1])));
  const missing = new Set<string>();
  const kept = text.split("\n").flatMap((line) => {
    const t = line.trim().split(/\s+/);
    if (t[0] !== "1" || t.length < 15) return [line];
    const name = fileName(t.slice(14).join(" "));
    if (own.has(name)) return [line];
    const part = partLibrary().read(name);
    if (part !== null) return [line.replace(/^(\s*1\s+)(\S+)/, (_, head: string, colour: string) => `${head}${drawnIn(part.title, colour)}`)];
    missing.add(name);
    return [];
  });
  if (missing.size === 0) return kept.join("\n");
  const names = `${[...missing].slice(0, MAX_NAMES).join(", ")}${missing.size > MAX_NAMES ? ` and ${missing.size - MAX_NAMES} more` : ""}`;
  console.error(`${file} names ${names}, which ${missing.size === 1 ? "is" : "are"} neither in it nor on this computer; ${missing.size === 1 ? "it is" : "they are"} left out of the picture`);
  return kept.join("\n");
}

// The builds to draw of a model file, or of a model by its name or folder as it builds now, with the text of each. A model file is drawn from itself and the LDraw files on this computer alone.
async function drawnOf(target: string, request: ShotRequest): Promise<{ name: string; builds: ShotBuild[]; texts: string[] }> {
  if (!/\.(?:mpd|ldr)$/i.test(target)) {
    const { name, builds: whole } = await buildModel(target, request.poses ?? [], asksNothing(request));
    const builds = request.bare ? whole.map(({ pose, model }) => ({ pose, model: bareOf(model) })) : whole;
    return { name, builds, texts: builds.map((b) => toMpd(b.model)) };
  }
  if (request.poses?.length) throw new Error("a model file has no poses: render the model by its name");
  if (request.bare) throw new Error("a model file does not say what its covers are: render the model by its name");
  return { name: stem(target), builds: [{ pose: null, model: null }], texts: [drawable(readFileSync(target, "utf8"), basename(target))] };
}

// Renders what is asked for of a model into one picture, or into several of twelve views when it is more; with a camera into one of its own, without the coiled cables; in `session` where one is open. Returns the written paths.
export async function renderTarget(target: string, { outDir, ...request }: ShotRequest & { outDir: string }, session?: Session): Promise<string[]> {
  const towards = towardsCamera(request);
  const unknown = request.views?.filter((v) => !VIEW_NAMES.includes(v)) ?? [];
  if (unknown.length > 0) throw new Error(`no view ${unknown.join(", ")}; the views are ${VIEW_NAMES.join(", ")}`);
  if (request.distance !== undefined && !request.focus?.length) throw new Error("--distance needs --focus");
  const drawn = await drawnOf(target, request);
  const texts = towards ? drawn.texts.map((t) => withoutCables(t, partLibrary())) : drawn.texts;
  const shots = towards ? [] : shotsOf(request, drawn.builds);
  const file = pictureName(drawn.name, request);
  mkdirSync(outDir, { recursive: true });
  return within(session, async (s) => {
    // A name of its own for each text: the page keeps what it has built by its address.
    const urls = texts.map((text) => {
      const name = `${randomUUID()}.mpd`;
      s.server.models.set(name, text);
      return modelUrl(name);
    });
    const paths: string[] = [];
    if (towards) {
      const path = join(outDir, `${file}.png`);
      writeFileSync(path, bytesOf(await s.page.evaluate((args) => (globalThis as RenderWindow).renderCamera(args), { url: urls[0], towards, ...CAMERA })));
      paths.push(path);
    }
    for (const [k, cells] of picturesOf(shots).entries()) {
      const one = shots.length === 1;
      const data = await s.page.evaluate((args) => (globalThis as RenderWindow).renderShots(args), {
        urls, shots: one ? cells.map((c) => ({ ...c, title: "" })) : cells, cell: one ? WHOLE : CELL, columns: columnsOf(cells.length),
      });
      const path = join(outDir, `${file}${k > 0 ? `-${k + 1}` : ""}.png`);
      writeFileSync(path, bytesOf(data));
      paths.push(path);
    }
    return paths;
  });
}

export interface SheetOptions {
  outDir: string;
  cell?: number; // pixels per view, default 460
}

// "<id> (<LDraw>) <name>", then the status of a part design refuses, who reviewed it and how official sets use it.
export function sheetTitle(part: CatalogPart): string {
  const { status, review } = part.verification;
  const tags = [usable(part) ? null : status, review ? `${review.outcome} by ${review.by}` : null, seenWords(part)].filter((t) => t !== null);
  return `${part.id} (${part.ldraw.join("+")}) ${part.name}${tags.length > 0 ? ` [${tags.join(", ")}]` : ""}`;
}

// Writes the reviewer's sheet of each part, <id>.png: six views of its ghosted mesh with every connector drawn in. Returns the written paths.
export async function renderSheets(parts: CatalogPart[], options: SheetOptions): Promise<string[]> {
  mkdirSync(options.outDir, { recursive: true });
  const s = await open();
  try {
    const paths: string[] = [];
    for (const part of parts) {
      const name = `${part.id}.ldr`;
      s.server.models.set(name, partLdrawText(part));
      const data = await s.page.evaluate((args) => (globalThis as RenderWindow).renderSheet(args), {
        url: modelUrl(name), title: sheetTitle(part), connectors: part.connectors, views: SHEET_VIEWS, cols: 3, cell: options.cell ?? 460,
      });
      const path = join(options.outDir, `${part.id}.png`);
      writeFileSync(path, bytesOf(data));
      paths.push(path);
    }
    return paths;
  } finally {
    await shut(s);
  }
}
