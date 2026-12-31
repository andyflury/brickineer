// The viewer's pages: what they hold, and what they do in a browser.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import type { Browser, CDPSession, Page } from "playwright-core";
import { Sketch } from "../engine/src/sketch/sketch.ts";
import { FIXTURE_WORKSPACE, NO_GEOMETRY } from "./fixtures/workspace.ts";
import { MAX_BYTES, shownModel, viewerData, viewerPage, writeViewer } from "../engine/src/viewer/build.ts";
import { partCount } from "../engine/src/viewer/gather.ts";
import { writeLibrary } from "../engine/src/viewer/library.ts";
import { STRINGS } from "../engine/src/viewer/strings.ts";
import { partName } from "../engine/src/viewer/names.ts";
import { buildOrder } from "../engine/src/viewer/steps.ts";
import type { ViewerData } from "../engine/src/viewer/types.ts";
import { buildRollingChassis } from "./fixtures/workspace/models/rolling-chassis/model.ts";
import { built, strung } from "./fixtures/models.ts";
import { air } from "./fixtures/rigs/air.ts";
import { belt, hose } from "./fixtures/rigs/belt.ts";
import { carriage } from "./fixtures/rigs/carriage.ts";
import { NO_CHROMIUM } from "./fixtures/chromium.ts";
import { writeOrders } from "../engine/src/order/orders.ts";
import { inWorkspace, record, writeModel } from "./fixtures/shop.ts";
import { pixelStats, sizeOf } from "./fixtures/drawn.ts";
import { png } from "./fixtures/pictures.ts";
import { NO_PICTURES } from "./fixtures/part-pictures.ts";
import { getPart } from "../engine/src/catalog/load.ts";
import { CHROME_ARGS } from "../engine/src/render/browser.ts";
import { bakeModel, bomOf } from "../engine/src/community/bake.ts";
import { trimPicture } from "../engine/src/render/picture-file.ts";
import { bytesOf } from "../engine/src/render/render.ts";

const PARTS = 78;

let ordered: ReturnType<typeof buildOrder> | undefined;
// The build order of the rolling chassis, made for the first test that asks.
const chassisOrder = (): ReturnType<typeof buildOrder> => (ordered ??= buildOrder(buildRollingChassis()));

const needsLibrary = { skip: NO_GEOMETRY, timeout: 240000 };
const needsBrowser = { skip: NO_GEOMETRY || NO_CHROMIUM, timeout: 240000 };

let dir = "";
let url = "";
let file = "";
let launched: Promise<Browser> | undefined;
// The browser of this file, launched for the first test that asks.
const browser = (): Promise<Browser> => (launched ??= chromium.launch({ args: CHROME_ARGS }));

interface Opened {
  page: Page;
  requests: string[];
  errors: string[];
  close(): Promise<void>;
}

// A viewer's page in a new context, whose localStorage is empty, once it is ready; `address`: by default the rolling chassis'; `init` runs in the page before its own script.
async function open(address = url, { viewport = { width: 1024, height: 768 }, hasTouch = false, init }: { viewport?: { width: number; height: number }; hasTouch?: boolean; init?: () => void } = {}): Promise<Opened> {
  const context = await (await browser()).newContext({ viewport, hasTouch });
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  const requests: string[] = [];
  const errors: string[] = [];
  page.on("request", (r) => requests.push(r.url()));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(address);
  await ready(page);
  return { page, requests, errors, close: () => context.close() };
}

const ready = async (page: Page): Promise<void> => void (await page.waitForSelector("body[data-ready=true]", { timeout: 60000 }));

// Writes a page into this file's folder. Returns its address.
function written(name: string, html: string): string {
  const path = join(dir, `${name}.html`);
  writeFileSync(path, html);
  return pathToFileURL(path).href;
}

let plainPage: Promise<Opened> | undefined;
// The page of the rolling chassis on a tablet, opened once for the tests that go through its tabs and keep nothing in it.
const plain = (): Promise<Opened> => (plainPage ??= open());

const counter = (page: Page): Promise<string> => page.locator("#counter").innerText();

async function flick(cdp: CDPSession, fromX: number, toX: number, y: number): Promise<void> {
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: fromX, y }] });
  for (let i = 1; i <= 4; i += 1) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: fromX + ((toX - fromX) * i) / 4, y }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

before(async () => {
  if (needsLibrary.skip) return;
  dir = mkdtempSync(join(tmpdir(), "brickineer-viewer-"));
  file = join(dir, "viewer.html");
  await writeViewer("rolling-chassis", file);
  url = pathToFileURL(file).href;
});

after(async () => {
  if (needsLibrary.skip) return;
  await (await launched)?.close();
  rmSync(dir, { recursive: true, force: true });
});

test("the page is one self-contained file under the size limit", needsLibrary, () => {
  assert.ok(statSync(file).size <= MAX_BYTES);
  const html = readFileSync(file, "utf8");
  assert.match(html, /<title>Fahrgestell mit Motor<\/title>/);
  assert.doesNotMatch(html, /<script[^>]+src=/);
  assert.doesNotMatch(html, /<link[^>]+href=/);
});

test("a page over the size limit is refused before it is written", needsLibrary, () => inWorkspace([], async (ws) => {
  await writeModel(ws, "cart", { title: "x".repeat(MAX_BYTES), language: "en" });
  const page = join(ws.dir, "cart.html");
  writeFileSync(page, "the last good page");
  await assert.rejects(writeViewer("cart", page), new RegExp(`^Error: the page of cart is \\d+ bytes, over the limit of ${MAX_BYTES}$`));
  assert.equal(readFileSync(page, "utf8"), "the last good page");
}));

test("the page carries the licences of the code and the fonts in it", needsLibrary, () => {
  const html = readFileSync(file, "utf8");
  const script = html.slice(html.lastIndexOf("<script>"));
  assert.match(script, /three\.js authors[^]+Permission is hereby granted/);
  const style = html.slice(html.indexOf("<style>"), html.indexOf("</style>"));
  for (const project of ["Fredoka", "Atkinson Hyperlegible Next"]) assert.match(style, new RegExp(`The ${project} Project Authors`));
  assert.equal(style.match(/SIL OPEN FONT LICENSE Version 1\.1/g)?.length, 2);
});

test("the page makes two WebGL contexts, one for the view and one for all small pictures", needsBrowser, async () => {
  const v = await open(url, { init: () => {
    const made = new Set<HTMLCanvasElement>();
    const own = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, ...args: unknown[]) => RenderingContext | null;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: unknown[]) {
      if (String(args[0]).startsWith("webgl")) made.add(this);
      return own.apply(this, args);
    } as typeof HTMLCanvasElement.prototype.getContext;
    Object.assign(window, { contexts: () => made.size });
  } });
  assert.equal(await v.page.evaluate(() => (window as unknown as { contexts: () => number }).contexts()), 2);
  await v.close();
});

test("where its scripts do not run the page says to open it in a browser, and nothing of loading", needsBrowser, async () => {
  const html = { de: readFileSync(file, "utf8"), en: (await viewerPage(carriage({ hand: true }), "en", "carriage", undefined, null)).html };
  assert.deepEqual([STRINGS.en.openInBrowser, STRINGS.de.openInBrowser], ["Open this file in a browser.", "Öffne diese Datei in einem Browser."]);
  const context = await (await browser()).newContext();
  const page = await context.newPage();
  for (const language of ["de", "en"] as const) {
    const address = `http://${language}.test`;
    await page.route(`${address}/**`, (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/outer") return route.fulfill({ contentType: "text/html", body: '<iframe sandbox="" src="/framed" width="800" height="600"></iframe>' });
      return route.fulfill({ contentType: "text/html", body: html[language], headers: path === "/forbidden" ? { "content-security-policy": "script-src 'self'" } : {} });
    });
    for (const path of ["/outer", "/forbidden"]) {
      await page.goto(address + path);
      const shown = path === "/outer" ? page.frameLocator("iframe") : page;
      assert.equal(await shown.getByText(STRINGS[language].openInBrowser, { exact: true }).isVisible(), true, address + path);
      assert.equal(await shown.getByText(STRINGS[language].loading, { exact: true }).isVisible(), false, address + path);
      assert.equal(await shown.locator("body[data-ready]").count(), 0, address + path);
    }
  }
  await context.close();
});

test("once the page is ready it says neither that it loads nor to open it in a browser", needsBrowser, async () => {
  const { page } = await plain();
  for (const text of [STRINGS.de.loading, STRINGS.de.openInBrowser]) {
    assert.equal(await page.getByText(text, { exact: true }).count(), 1);
    assert.equal(await page.getByText(text, { exact: true }).isVisible(), false, text);
  }
});

test("while it starts the page says that it loads, and a start that fails shows its error alone", needsBrowser, async () => {
  const context = await (await browser()).newContext();
  const page = await context.newPage();
  const html = readFileSync(file, "utf8");
  await page.goto(written("starting", html.slice(0, html.lastIndexOf("<script>"))));
  assert.equal(await page.locator("#loading").innerText(), "Wird geladen …");
  await page.addInitScript(() => { HTMLCanvasElement.prototype.getContext = () => { throw new Error("no view"); }; });
  await page.goto(url);
  await page.waitForFunction(() => document.getElementById("loading")!.textContent!.startsWith("Fehler: "));
  assert.equal(await page.locator("#loading").isVisible(), true);
  assert.match(await page.locator("#loading").innerText(), /^Fehler: [^\n]+$/);
  for (const text of [STRINGS.de.loading, STRINGS.de.openInBrowser]) assert.equal(await page.getByText(text).count(), 0, text);
  await context.close();
});

test("steps through every step from file:// with no errors and no network", needsBrowser, async () => {
  const order = chassisOrder();
  const v = await plain();
  assert.equal(await v.page.locator("#tab-gather").getAttribute("aria-selected"), "true");
  assert.equal(await v.page.locator("#prev").isDisabled(), true);
  await v.page.click("#next");
  let total = 0;
  for (let i = 0; i < order.steps.length; i += 1) {
    const s = order.steps[i];
    assert.equal(await counter(v.page), `Schritt ${i + 1} von ${order.steps.length}`);
    const state = await v.page.evaluate(() => window.viewerState!);
    assert.equal(state.visible, s.earlier.length + s.current.length);
    const shown = await v.page.locator("#parts .row").evaluateAll((rows) => rows.map((r) => Number((r as HTMLElement).dataset.count)));
    assert.equal(shown.length, s.lines.length + s.placed.length);
    total += shown.slice(s.placed.length).reduce((n, c) => n + c, 0);
    if (i < order.steps.length - 1) await v.page.click("#next");
  }
  assert.equal(total, PARTS);
  assert.equal(await v.page.locator("#next").innerText(), "Fertig!");
  await v.page.click("#next");
  assert.equal(await v.page.locator("#tab-done").getAttribute("aria-selected"), "true");
  assert.equal(await v.page.locator("#done-text").innerText(), `${PARTS} Teile in ${order.steps.length} Schritten verbaut.`);
  assert.deepEqual(v.errors, []);
  assert.deepEqual(v.requests.filter((r) => r !== url && !r.startsWith("data:")), []);
});

test("the pick list starts the page, keeps its ticks in localStorage and resets them", needsBrowser, async () => {
  const order = chassisOrder();
  const { page, close } = await open();
  assert.equal(await page.locator("#gather").isVisible(), true);
  const counts = await page.locator(".pick").evaluateAll((rows) => rows.map((r) => Number((r as HTMLElement).dataset.count)));
  assert.equal(counts.reduce((n, c) => n + c, 0), PARTS);
  assert.equal(await page.locator(".group").count(), 4);
  await page.locator(".pick").nth(0).click();
  await page.locator(".pick").nth(1).click();
  await page.locator(".pick").nth(1).click();
  const pressed = (): Promise<string[]> => page.locator(".pick").evaluateAll((rows) => rows.map((r) => r.getAttribute("aria-pressed")!));
  const ticked = (await pressed()).flatMap((p, i) => (p === "true" ? [i] : []));
  assert.deepEqual(ticked, [0]);
  assert.match(await page.locator(".group .tally").first().innerText(), /^1 von \d+$/);
  await page.reload();
  await ready(page);
  assert.equal(await page.locator("#gather").isVisible(), true);
  assert.deepEqual((await pressed()).flatMap((p, i) => (p === "true" ? [i] : [])), [0]);
  await page.click("#gather-reset");
  assert.equal(await page.locator("#gather-reset").innerText(), "Wirklich alle löschen?");
  assert.deepEqual((await pressed()).flatMap((p, i) => (p === "true" ? [i] : [])), [0]);
  await page.click("#gather-reset");
  assert.equal(await page.locator("#gather-reset").innerText(), "Häkchen löschen");
  assert.ok((await pressed()).every((p) => p === "false"));
  await page.reload();
  await ready(page);
  assert.ok((await pressed()).every((p) => p === "false"));
  await page.click("#next");
  assert.equal(await counter(page), `Schritt 1 von ${order.steps.length}`);
  await page.click("#prev");
  assert.equal(await page.locator("#tab-gather").getAttribute("aria-selected"), "true");
  await close();
});

test("remembers the step in localStorage under the model's folder name, and returns to it from the pick list", needsBrowser, async () => {
  const order = chassisOrder();
  const { page, close } = await open();
  await page.click("#next");
  await page.click("#next");
  await page.click("#next");
  await page.reload();
  await ready(page);
  assert.equal(await page.locator("#tab-build").getAttribute("aria-selected"), "true");
  assert.equal(await counter(page), `Schritt 3 von ${order.steps.length}`);
  assert.equal(await page.evaluate(() => localStorage.getItem("lego-viewer:rolling-chassis")), "2");
  await page.click("#tab-gather");
  await page.click("#next");
  assert.equal(await counter(page), `Schritt 3 von ${order.steps.length}`);
  await close();
});

test("works when localStorage throws", needsBrowser, async () => {
  const order = chassisOrder();
  const { page, errors, close } = await open(url, { init: () => void Object.defineProperty(window, "localStorage", { get() { throw new Error("blocked"); } }) });
  await page.locator(".pick").first().click();
  assert.equal(await page.locator(".pick").first().getAttribute("aria-pressed"), "true");
  await page.click("#next");
  await page.click("#next");
  assert.equal(await counter(page), `Schritt 2 von ${order.steps.length}`);
  await page.click("#tab-gather");
  await page.click("#next");
  assert.equal(await counter(page), `Schritt 2 von ${order.steps.length}`);
  assert.deepEqual(errors, []);
  await close();
});

test("a horizontal flick on the parts panel changes the step; a flick on the 3D view and a slow drag do not", needsBrowser, async () => {
  const v = await open(url, { viewport: { width: 390, height: 844 }, hasTouch: true });
  await v.page.click("#tab-build");
  const cdp = await v.page.context().newCDPSession(v.page);
  assert.equal(await v.page.evaluate(() => document.elementFromPoint(200, 200)?.id), "view");
  await flick(cdp, 320, 80, 200); // on the 3D view
  await v.page.waitForTimeout(100);
  assert.equal(await v.page.evaluate(() => window.viewerState!.step), 0);
  await flick(cdp, 320, 80, 600); // on the parts panel
  await v.page.waitForFunction(() => window.viewerState!.step === 1);
  await flick(cdp, 80, 320, 600);
  await v.page.waitForFunction(() => window.viewerState!.step === 0);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 300, y: 600 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 200, y: 600 }] });
  await v.page.waitForTimeout(450);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 100, y: 600 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await v.page.waitForTimeout(100);
  assert.equal(await v.page.evaluate(() => window.viewerState!.step), 0);
  assert.deepEqual(v.errors, []);
  await v.close();
});

test("no horizontal scroll and touch targets of at least 44 px in every view and size", needsBrowser, async () => {
  const sizes = [{ width: 390, height: 844 }, { width: 1024, height: 768 }, { width: 844, height: 390 }];
  const v = await open(url, { viewport: sizes[0] });
  for (const viewport of sizes) {
    await v.page.setViewportSize(viewport);
    for (const tab of ["#tab-gather", "#tab-build", "#tab-list", "#tab-motion", "#tab-done"]) {
      await v.page.click(tab);
      const fit = await v.page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth, width: window.innerWidth,
        small: [...document.querySelectorAll("button")].filter((b) => b.offsetParent !== null).map((b) => b.getBoundingClientRect()).filter((r) => r.width < 44 || r.height < 44).length,
      }));
      assert.ok(fit.scroll <= fit.width, `${tab} at ${viewport.width}: scrolls to ${fit.scroll}`);
      assert.equal(fit.small, 0, `${tab} at ${viewport.width}`);
    }
  }
  await v.close();
});

test("the parts list shows every part", needsBrowser, async () => {
  const v = await plain();
  await v.page.click("#tab-list");
  const counts = await v.page.locator("#all-parts .row").evaluateAll((rows) => rows.map((r) => Number((r as HTMLElement).dataset.count)));
  assert.equal(counts.reduce((n, c) => n + c, 0), PARTS);
  assert.equal(await v.page.locator("#list-title").innerText(), `Alle Teile: ${PARTS}`);
  const widths = await v.page.locator("#all-parts img").evaluateAll((imgs) => imgs.map((i) => (i as HTMLImageElement).naturalWidth));
  assert.ok(widths.every((w) => w > 0));
  assert.equal(await v.page.locator("#credit").isVisible(), true);
});

test("the motion view turns gears at the derived relative speed", needsBrowser, async () => {
  const v = await plain();
  await v.page.click("#tab-motion");
  await v.page.waitForFunction(() => Math.abs(window.viewerState!.position) > 90);
  const [motor, wheels] = await v.page.evaluate(() => {
    const [t] = (JSON.parse(document.getElementById("viewer-data")!.textContent!) as ViewerData).trains;
    return t.shafts.map((s) => t.bodies[s.body].turn!.per * window.viewerState!.position);
  });
  assert.ok(Math.abs(motor / wheels + 3) < 1e-6, `${motor} ${wheels}`);
  assert.deepEqual(await v.page.locator("#ratios li").allTextContents(), ["Motor 405 U/min, Abtrieb 135 U/min, Übersetzung 3 : 1"]);
  assert.deepEqual(await v.page.evaluate(() => window.viewerState!.rest), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  await v.page.click("#isolate");
  assert.equal(await v.page.evaluate(() => window.viewerState!.visible), 8);
  await v.page.click("#play");
  const a = await v.page.evaluate(() => window.viewerState!.position);
  await v.page.waitForTimeout(100);
  assert.equal(await v.page.evaluate(() => window.viewerState!.position), a);
  assert.deepEqual(v.errors, []);
  await v.page.click("#play");
  await v.page.click("#isolate");
  await v.page.click("#tab-list");
});

test("a paused motion view draws no frame", needsBrowser, async () => {
  const v = await plain();
  // The draw calls of ten frames, from the second frame after the call on.
  const drawn = (): Promise<number> => v.page.evaluate(async () => {
    const gl = document.querySelector<HTMLCanvasElement>("#view")!.getContext("webgl2")!;
    const frames = async (n: number): Promise<void> => { for (let i = 0; i < n; i += 1) await new Promise(requestAnimationFrame); };
    let calls = 0;
    const names = ["drawArrays", "drawElements", "drawArraysInstanced", "drawElementsInstanced"] as const;
    await frames(2);
    for (const name of names) {
      const own = gl[name] as (...args: unknown[]) => void;
      Object.defineProperty(gl, name, { configurable: true, value: (...args: unknown[]) => { calls += 1; own.apply(gl, args); } });
    }
    await frames(10);
    for (const name of names) delete (gl as Partial<WebGL2RenderingContext>)[name];
    return calls;
  });
  await v.page.click("#tab-motion");
  assert.ok((await drawn()) > 0, "it draws while it plays");
  await v.page.click("#play");
  assert.equal(await drawn(), 0);
  await v.page.click("#play");
  assert.ok((await drawn()) > 0, "and again when it goes on");
  await v.page.click("#tab-list");
});

test("a train that a hand moves is named by its function, without a motor's speeds", needsBrowser, async () => {
  assert.deepEqual([STRINGS.en.byHand, STRINGS.de.byHand], ["Turned by hand", "Von Hand gedreht"]);
  const { page: p, close } = await open(written("hand", (await viewerPage(carriage({ hand: true }), "de", "carriage", undefined, null)).html));
  await p.click("#tab-motion");
  await p.waitForFunction(() => Math.abs(window.viewerState!.position) > 10);
  assert.deepEqual(await p.locator("#ratios li").allTextContents(), ["push: Von Hand gedreht"]);
  await close();
});

test("a train that air moves is named by its function, or else by its part", needsBrowser, async () => {
  assert.deepEqual((await viewerData(air({ name: "Lift" }), "de", "air")).data.trains.map((t) => t.name), ["Lift"]);
  const { page: p, close } = await open(written("air", (await viewerPage(air({ name: undefined }), "de", "air", undefined, null)).html));
  await p.click("#tab-motion");
  await p.waitForFunction(() => Math.abs(window.viewerState!.position) > 10);
  assert.deepEqual(await p.locator("#ratios li").allTextContents(), [partName("19475c01", getPart("19475c01").name, "de")]);
  await close();
});

test("the 3D view is drawn again as it was once a lost WebGL context is back", needsBrowser, async () => {
  const v = await plain();
  await v.page.click("#tab-done");
  await v.page.waitForTimeout(100);
  const before = await v.page.locator("#view").screenshot();
  await v.page.evaluate(async () => {
    const canvas = document.querySelector<HTMLCanvasElement>("#view")!;
    const context = canvas.getContext("webgl2")!.getExtension("WEBGL_lose_context")!;
    const told = (event: string): Promise<unknown> => new Promise((done) => canvas.addEventListener(event, done, { once: true }));
    const lost = told("webglcontextlost");
    context.loseContext();
    await lost;
    await new Promise((done) => setTimeout(done)); // a context is restored only after the event that told its loss
    const back = told("webglcontextrestored");
    context.restoreContext();
    await back;
    await new Promise(requestAnimationFrame);
  });
  assert.ok((await v.page.locator("#view").screenshot()).equals(before), "the picture is the one before the loss");
});

test("the reset button restores the step camera after an orbit", needsBrowser, async () => {
  const v = await plain();
  await v.page.click("#tab-build");
  const shot = (): Promise<Buffer> => v.page.locator("#view").screenshot();
  await v.page.waitForTimeout(100);
  const home = await shot();
  await v.page.mouse.move(300, 300);
  await v.page.mouse.down();
  await v.page.mouse.move(420, 340, { steps: 4 });
  await v.page.mouse.up();
  await v.page.waitForTimeout(100);
  assert.ok(!(await shot()).equals(home), "the camera moved");
  await v.page.click("#reset");
  await v.page.waitForTimeout(100);
  assert.ok((await shot()).equals(home), "the camera is back");
});

test("the library writes an index and one page and picture per titled model", needsBrowser, async (t) => {
  const out = mkdtempSync(join(tmpdir(), "brickineer-library-"));
  try {
    const launch = t.mock.method(chromium, "launch");
    const { index, models, inventory } = await writeLibrary(out, NO_PICTURES);
    assert.equal(launch.mock.calls.length, 1, "one renderer draws every picture");
    const titled: string[] = [];
    for (const name of readdirSync(FIXTURE_WORKSPACE.modelsDir)) {
      const file = join(FIXTURE_WORKSPACE.modelsDir, name, "model.ts");
      if (existsSync(file) && typeof (await import(pathToFileURL(file).href)).title === "string") titled.push(name);
    }
    assert.deepEqual(models.map((m) => m.name).sort(), titled.sort());
    assert.ok(titled.length > 0);
    assert.ok(models.every((m, i) => i === 0 || models[i - 1].parts <= m.parts), "smallest first");
    const html = readFileSync(index, "utf8");
    for (const m of models) {
      assert.ok(html.includes(`href="${m.page}"`));
      assert.ok(statSync(join(out, m.picture)).size > 0);
      assert.match(readFileSync(join(out, m.page), "utf8"), /<a class="home" href="\.\.\/index\.html">/);
    }
    assert.equal(models.find((m) => m.name === "rolling-chassis")!.parts, PARTS);
    const context = await (await browser()).newContext({ viewport: { width: 400, height: 844 } });
    const page = await context.newPage();
    await page.goto(pathToFileURL(index).href);
    assert.equal(await page.locator(".card").count(), models.length);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    assert.ok(await page.locator(".card img").evaluateAll((imgs) => imgs.every((i) => (i as HTMLImageElement).naturalWidth > 0)));
    assert.equal(inventory.pictures, 0);
    assert.match(inventory.warning!, /^no pictures for \d+ parts: /);
    await page.click("a.link");
    assert.match(page.url(), /inventory\.html$/);
    const all = await page.locator(".part").count();
    assert.ok(all > 100 && (await page.locator(".part .ph").count()) === all);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await page.fill("#q", "3713");
    assert.equal(await page.locator(".part:visible").count(), 1);
    await page.fill("#q", "");
    await page.click("#bases button[data-value=estimate]");
    const estimated = await page.locator(".part:visible").count();
    assert.ok(estimated > 0 && estimated < all);
    assert.match(await page.locator("#count").innerText(), new RegExp(`^${estimated} `));
    await page.click("#cats button[data-value='0']");
    assert.ok((await page.locator(".part:visible").count()) < estimated);
    await context.close();
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test("the viewer draws a strand from its step on", needsBrowser, async () => {
  const { page: p, errors, close } = await open(written("strung", (await viewerPage(strung(true), "de", "strung", undefined, null)).html), { viewport: { width: 800, height: 600 } });
  // Pixels of the blue strand, which only the last step and the done view show.
  const blue = async (): Promise<number> => {
    await p.waitForTimeout(100);
    return (await pixelStats([await p.locator("#view").screenshot()]))[0].blue;
  };
  await p.click("#next");
  const seen: [number, number][] = [];
  for (let i = 0; i < 3; i += 1) {
    seen.push([await p.evaluate(() => window.viewerState!.strands), await blue()]);
    await p.click("#next");
  }
  assert.deepEqual(seen.map(([n]) => n), [1, 1, 3]);
  assert.equal(seen[0][1], 0);
  assert.equal(seen[1][1], 0);
  assert.ok(seen[2][1] > 50, `${seen[2][1]} blue pixels`);
  assert.equal(await p.evaluate(() => window.viewerState!.strands), 3);
  assert.ok((await blue()) > 50);
  assert.deepEqual(errors, []);
  await close();
});

test("a step that only adds a strand frames that strand", needsBrowser, async () => {
  const s = new Sketch("strings-only");
  const beam = s.beam("32524", [0, 0, 3], "-z", { axis: "y" });
  s.on("2780", beam.hole(0, 0.5), "y");
  s.step("Balken");
  s.string([[beam, "hole6"], [0, -20, 0]], { color: 1 });
  const m = built(s, "Schnur");
  const { page: p, errors, close } = await open(written("strings-only", (await viewerPage(m, "de", "strings-only", undefined, null)).html), { viewport: { width: 800, height: 600 } });
  await p.click("#next");
  await p.click("#next");
  assert.equal(await counter(p), "Schritt 2 von 2");
  await p.waitForTimeout(100);
  const shot = await p.locator("#view").screenshot();
  // The whole strand is in the frame, neither cut off nor tiny.
  const [{ blueRows: [top, bottom] }] = await pixelStats([shot]);
  const [, height] = sizeOf(shot);
  assert.ok(top > 0 && bottom < height - 1 && bottom - top > height / 3, JSON.stringify({ top, bottom, height }));
  assert.deepEqual(errors, []);
  await close();
});

test("a belt is drawn round both pulleys from its step on and is on the parts lists", needsBrowser, async () => {
  const m = belt({ color: 1 });
  const { html, data } = await viewerPage(m, "de", "belt", undefined, null);
  assert.deepEqual([data.steps.map((s) => s.strands), data.steps.map((s) => s.lines.map((l) => data.shapes[l.shape].id))], [[[], [0], [0]], [["3703", "3706", "4185", "6632"], ["x90"], ["6632"]]]);
  assert.equal(partCount(data), m.flat().length + 1);
  assert.equal(data.totals.reduce((n, l) => n + l.count, 0), partCount(data));
  const [{ points, start, round }] = data.strands;
  assert.deepEqual([start, round].map((i) => data.instances[i!].key), ["p2", "p5"]);
  for (const i of [start!, round!]) assert.ok(Math.min(...points.map((p) => p[0])) < data.instances[i].position[0] - 29 && Math.max(...points.map((p) => p[0])) > data.instances[i].position[0] + 29);
  // Neither pulley takes it round.
  assert.ok(data.trains.length === 1 && data.trains[0].bodies.length === 2 && data.trains[0].bodies.every((b) => b.strands.length === 0));
  assert.deepEqual(data.trains[0].reels, []);

  // On an arm that a hand swings it goes with the arm.
  const s = new Sketch("carried", { buy: true });
  s.beam("32525", [0, 0, 0], "+x", { axis: "z" });
  s.on("3705", [2, 0, 1], "z");
  s.beam("32525", [2, 0, 1], "+y", { axis: "z", label: "arm", function: "Swing" });
  const carried = [4, 7].map((y) => {
    s.on("3705", [2, y, 2], "z");
    return s.on("4185", [2, y, 2], "z");
  });
  s.string([[carried[0], "axlehole0"]], { to: carried[1], of: "x90" });
  const swung = await viewerData(built(s), "en", "carried");
  const holding = swung.data.trains[0].bodies.filter((b) => b.strands.length > 0);
  assert.deepEqual(holding.map((b) => [b.strands, b.parts.map((i) => swung.data.shapes[swung.data.instances[i].shape].id).includes("32525")]), [[[0], true]]);

  const { page: p, errors, close } = await open(written("belt", html));
  await p.click("#tab-list");
  assert.equal(await p.locator("#list-title").innerText(), `Alle Teile: ${partCount(data)}`);
  const row = p.locator("#all-parts .row", { hasText: "x90" });
  assert.match(await row.innerText(), /1×\s+Grosser Gummiring 33 mm/);
  // Its picture shows the belt itself, in its colour.
  const picture = await row.locator("img").evaluate((img) => (img as HTMLImageElement).src);
  const [{ blue }] = await pixelStats([bytesOf(picture)]);
  assert.ok(blue > 50, `${blue} blue pixels`);
  assert.deepEqual(errors, []);
  await close();
});

test("a hose is on the parts lists with its length, and goes with neither the drum nor the load of a string", needsLibrary, async () => {
  const { data } = await viewerData(hose("hose"), "de", "hose");
  const [line] = data.totals.filter((l) => data.shapes[l.shape].id === "5102");
  assert.match(data.shapes[line.shape].name, /^Luftschlauch, \d+ cm$/);
  assert.deepEqual([line.count, data.strands.map((s) => s.round)], [1, [undefined]]);
  assert.deepEqual(bomOf(data).filter((l) => l.id === "5102").map((l) => [l.name, l.count]), [[data.shapes[line.shape].name, 1]]);
});

test("a turntable counts once, and a picture given for a model, trimmed, takes the place of its render", needsBrowser, () => inWorkspace([], async (ws) => {
  const dir = await writeModel(ws, "table", { steps: [[["48452cx1", 4, 1], ["3713", 0, 2]]], language: "en" });
  const { model } = await shownModel(dir);
  const { data } = await viewerData(model, "en", "table");
  assert.equal(data.instances.length, 4, "a turntable is drawn as two");
  assert.equal(partCount(data), 3);
  assert.equal(data.totals.reduce((n, l) => n + l.count, 0), 3);
  const [given, out] = [join(ws.dir, "given.png"), join(ws.dir, "shared")];
  writeFileSync(given, png(60, 40, (x, y) => (x > 20 && x < 40 && y > 10 && y < 30 ? [200, 0, 0] : [255, 255, 255])));
  mkdirSync(out);
  const { entry } = await bakeModel(dir, out, { appVersion: "test", author: "A family", licence: "CC BY 4.0", description: "A table.", picture: () => given });
  assert.equal(entry.parts, 3);
  await trimPicture(given, join(out, "trimmed.png"));
  assert.ok(readFileSync(join(out, "picture.png")).equals(readFileSync(join(out, "trimmed.png"))), "picture.png is the given picture trimmed");
}));

test("the library leaves out a model that does not build and names it, and stops at what is no model's fault", needsBrowser, (t) => inWorkspace([], async (ws) => {
  await writeModel(ws, "cart", { title: "Cart", language: "en" });
  await writeModel(ws, "big", { title: "x".repeat(MAX_BYTES), language: "en" });
  for (const [name, code] of [["broken", "export default ("], ["silent", 'export const title = "Silent";\nexport default () => null;\n'], ["thrown", 'export const title = "Thrown";\nexport const language = "en";\nexport default () => { throw new Error("no fit"); };\n']]) {
    mkdirSync(join(ws.modelsDir, name));
    writeFileSync(join(ws.modelsDir, name, "model.ts"), code);
  }
  const out = join(ws.dir, "library");
  const { index, models, leftOut } = await writeLibrary(out, NO_PICTURES);
  assert.deepEqual(models.map((m) => m.name), ["cart"]);
  assert.deepEqual(readdirSync(join(out, "models")).sort(), ["cart.html", "cart.png"]);
  assert.equal(readFileSync(index, "utf8").match(/class="card"/g)!.length, 1);
  assert.deepEqual(leftOut.map((m) => m.name), ["big", "broken", "silent", "thrown"]);
  assert.match(leftOut[0].reason, /over the limit/);
  assert.match(leftOut[2].reason, /exports no language/);
  assert.equal(leftOut[3].reason, "thrown does not build: no fit");

  const page = readFileSync(join(out, "models/cart.html"));
  t.mock.method(chromium, "launch", () => Promise.reject(new Error("no browser")));
  await assert.rejects(writeLibrary(out, NO_PICTURES), /no browser/);
  assert.ok(readFileSync(join(out, "models/cart.html")).equals(page), "the pages stay");
}));

test("the page of a model ordered whole says at which step each bag is opened, and starts there", needsBrowser, () => inWorkspace(["32198,5,Red,Technic Gear 20 Tooth Bevel,4,scan"], async (ws) => {
  const steps: [string, number, number][][] = [[["32198", 4, 2]], [["3713", 0, 1]], [["32198", 4, 3]], [["3713", 0, 2]]];
  const bags = { steps: [2, 1, 3, 2], starts: [0, 2] };
  for (const [name, language, opens] of [["cart", "de", (n: number) => `Öffne Beutel ${n}`], ["wagon", "en", (n: number) => `Open bag ${n}`]] as const) {
    const folder = await writeModel(ws, name, { steps, language });
    writeOrders([record(1, { models: [name], state: "arrived", steps: [9], starts: [0] }), record(2, { models: [name], state: "paid", ...bags }), record(3, { models: [name], ...bags, starts: [0, 3] }), record(4, { models: [name], state: "paid", whole: false })]);
    const result = await writeViewer(name, join(ws.dir, `${name}.html`));
    assert.equal(result.warning, null);
    const { page, close } = await open(pathToFileURL(join(ws.dir, `${name}.html`)).href);
    assert.equal(await page.locator("#tab-gather").isVisible(), false);
    assert.equal(await page.locator("#prev").isDisabled(), true);
    const told: (string | null)[] = [];
    for (let i = 0; i < steps.length; i += 1) {
      assert.match(await page.locator("#counter").innerText(), new RegExp(` ${i + 1} (von|of) 4$`));
      assert.equal(await page.locator("#text").innerText(), `Step ${i + 1}`);
      told.push(await page.locator("#bag").isVisible() ? await page.locator("#bag").innerText() : null);
      if (i < steps.length - 1) await page.click("#next");
    }
    assert.deepEqual(told, [opens(1), null, opens(2), null]);
    for (let i = 1; i < steps.length; i += 1) await page.click("#prev");
    await page.keyboard.press("ArrowLeft");
    assert.match(await page.locator("#counter").innerText(), / 1 (von|of) 4$/, "nothing lies before the first step");

    await close();
    if (language === "en") continue; // what follows does not depend on the language
    const out = join(ws.dir, `shared-${name}`);
    mkdirSync(out);
    await bakeModel(folder, out, { appVersion: "test", author: "Brickineer", licence: "CC BY 4.0", description: "A cart." });
    const shared = await open(pathToFileURL(join(out, "viewer.html")).href);
    assert.equal(await shared.page.locator("#tab-gather").isVisible(), true, "a shared page has no bags");
    assert.equal(await shared.page.locator("#bag").isVisible(), false);
    await shared.close();

    writeOrders([record(2, { models: [name], state: "paid", steps: [2, 1, 2, 3], starts: [0, 2] })]);
    const changed = await writeViewer(name, join(ws.dir, `${name}-changed.html`));
    assert.match(changed.warning!, new RegExp(`^${name} was changed after its bricks were ordered`));
    const whole = await open(pathToFileURL(join(ws.dir, `${name}-changed.html`)).href);
    assert.equal(await whole.page.locator("#tab-gather").getAttribute("aria-selected"), "true");
    await whole.close();
  }
}));
