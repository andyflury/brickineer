// The HTML shell of the viewer. Everything the page needs at runtime is inlined.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Language } from "../settings.ts";
import { STRINGS } from "./strings.ts";
import type { Strings } from "./strings.ts";
import type { ViewerData } from "./types.ts";

const packaged = (path: string): Buffer => readFileSync(join(import.meta.dirname, "../../../node_modules", path));
const fontFile = (path: string): string => packaged(path).toString("base64");

// The embedded fonts of the viewer and the generated pages, after their licences: Fredoka 500 and 600 for headings, numbers, tabs and buttons; Atkinson Hyperlegible Next (variable weight) for running text, labels and part numbers.
const fontFaces = (): string => ["@fontsource/fredoka", "@fontsource-variable/atkinson-hyperlegible-next"].map((name) => `/*\n${packaged(`${name}/LICENSE`).toString("utf8")}*/\n`).join("")
  + [500, 600].map((w) => `@font-face { font-family: Fredoka; font-weight: ${w}; src: url(data:font/woff2;base64,${fontFile(`@fontsource/fredoka/files/fredoka-latin-${w}-normal.woff2`)}) format("woff2"); }`).join("")
  + `@font-face { font-family: Atkinson; font-weight: 200 800; src: url(data:font/woff2;base64,${fontFile("@fontsource-variable/atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-wght-normal.woff2")}) format("woff2"); }`;

const DARK_TOKENS = `color-scheme: dark; --color-bg: #0F1B2F; --color-bg-alt: #132139; --color-surface: #182740; --color-ink: #F4EFE7; --color-ink-muted: #B5C0D2; --color-on-ink: #0F1B2F; --color-line: #6B7FA3; --color-control-line: #7F92B5;
  --color-accent: #FF9A52; --color-accent-hover: #FFAC70; --color-on-accent: #0F1B2F; --color-edge: #050B16; --color-focus: #FFB27A; --color-chip-bg: #243A5E; --color-disabled-bg: #22324F; --color-disabled-ink: #9AA7BE; --color-shadow: #01050C; --shadow-k: 2.6;`;

// The design system's tokens, light and dark, shared by the viewer, the library, inventory and shortfall pages. The stage stays light in both themes.
const THEME_CSS = `
:root {
  color-scheme: light; --color-bg: #FBF7F1; --color-bg-alt: #F4EDE3; --color-surface: #FFFFFF; --color-ink: #16233D; --color-ink-muted: #4A5770; --color-on-ink: #FBF7F1; --color-line: #16233D; --color-control-line: #6B7790;
  --color-accent: #FF8A3D; --color-accent-hover: #FF7A22; --color-on-accent: #16233D; --color-edge: #16233D; --color-focus: #16233D; --color-chip-bg: #E3EFF7; --color-disabled-bg: #EEE7DD; --color-disabled-ink: #5F6A80; --color-shadow: #1B2742; --shadow-k: 1;
  --color-stage: #EAF6FD; --color-stage-ink: #16233D; --color-stage-line: #CDE2F0;
  --font-display: Fredoka, ui-rounded, system-ui, sans-serif; --font-text: Atkinson, system-ui, sans-serif; --font-code: ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace;
}
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { ${DARK_TOKENS} } }
:root[data-theme="dark"] { ${DARK_TOKENS} }
:root {
  --color-hairline: color-mix(in oklab, var(--color-ink) 12%, transparent);
  --color-tint: color-mix(in oklab, var(--color-ink) 5%, transparent);
  --shadow-1: 0 1px 1px color-mix(in oklab, var(--color-shadow) calc(var(--shadow-k) * 7%), transparent), 0 2px 6px -2px color-mix(in oklab, var(--color-shadow) calc(var(--shadow-k) * 9%), transparent);
  --shadow-edge: 0 3px 0 var(--color-edge), 0 10px 20px -10px color-mix(in oklab, var(--color-shadow) calc(var(--shadow-k) * 30%), transparent);
  --shadow-edge-press: 0 1px 0 var(--color-edge), 0 4px 10px -6px color-mix(in oklab, var(--color-shadow) calc(var(--shadow-k) * 26%), transparent);
}
* { box-sizing: border-box; }
`;

// Page chrome of the library, inventory and shortfall pages: a surface header with a title and pill links and buttons, on the warm ground.
export const INDEX_CSS = `
html { background: var(--color-bg); }
body { margin: 0; background: var(--color-bg); color: var(--color-ink); font: 400 17px/1.45 var(--font-text); -webkit-tap-highlight-color: transparent; }
header { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; min-height: 68px; padding: 12px 16px; background: var(--color-surface); box-shadow: 0 1px 0 var(--color-hairline); }
h1 { font: 600 28px/1.15 var(--font-display); margin: 0; flex: 1; min-width: 0; }
h2 { font-family: var(--font-display); font-weight: 600; }
a.link, button { display: inline-flex; align-items: center; justify-content: center; min-height: 44px; min-width: 44px; padding: 0 18px; border: 2px solid var(--color-ink); border-radius: 999px; background: var(--color-surface); color: var(--color-ink); font: 600 17px/1.15 var(--font-display); text-decoration: none; cursor: pointer; touch-action: manipulation; transition: background-color 0.15s; }
a.link:hover, button:hover { background: color-mix(in oklab, var(--color-ink) 6%, var(--color-surface)); }
:focus-visible { outline: 3px solid var(--color-focus); outline-offset: 3px; }
[hidden] { display: none !important; }
@media (prefers-reduced-motion: reduce) {
  a.link, button { transition: none; }
}
`;

// The axle mark before a kicker: a disc with a cross cut through it.
const AXLE = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 20'%3E%3Cpath fill-rule='evenodd' d='M10 0a10 10 0 1 1 0 20a10 10 0 1 1 0-20zM8.2 3.8h3.6v4.4h4.4v3.6h-4.4v4.4H8.2v-4.4H3.8V8.2h4.4z'/%3E%3C/svg%3E")`;

const CSS = `
html, body { margin: 0; height: 100%; overflow: hidden; }
body { background: var(--color-bg); color: var(--color-ink); font: 500 18px/1.3 var(--font-display); -webkit-tap-highlight-color: transparent; }
button { font: 600 17px/1.15 var(--font-display); color: var(--color-ink); min-height: 44px; min-width: 44px; border: 2px solid var(--color-ink); border-radius: 999px; background: var(--color-surface); padding: 0 18px; cursor: pointer; touch-action: manipulation; transition: background-color 0.15s, transform 0.12s, box-shadow 0.12s; }
button:hover:not(:disabled) { background: color-mix(in oklab, var(--color-ink) 6%, var(--color-surface)); }
button:active:not(:disabled) { transform: scale(0.97); }
button:disabled { background: var(--color-disabled-bg); border-color: transparent; color: var(--color-disabled-ink); cursor: default; }
button:focus-visible, a:focus-visible { outline: 3px solid var(--color-focus); outline-offset: 3px; }
#app { height: 100%; display: flex; flex-direction: column; width: 100%; }
header { display: flex; align-items: center; gap: 16px; min-height: 68px; padding: 8px 16px; background: var(--color-surface); box-shadow: 0 1px 0 var(--color-hairline); position: relative; z-index: 1; }
h1 { font-size: 22px; font-weight: 600; margin: 0; flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
nav { display: flex; gap: 2px; padding: 4px; border-radius: 999px; background: var(--color-bg-alt); box-shadow: inset 0 0 0 1px var(--color-hairline); }
nav button { border: 0; background: transparent; color: var(--color-ink-muted); padding: 0 16px; min-height: 44px; }
nav button:hover:not(:disabled) { background: var(--color-tint); color: var(--color-ink); }
nav button[aria-selected="true"], nav button[aria-selected="true"]:hover { background: var(--color-ink); color: var(--color-on-ink); box-shadow: var(--shadow-1); }
#progress { height: 6px; background: var(--color-hairline); flex: none; }
#progress div { height: 100%; width: 0; background: var(--color-accent); border-radius: 0 3px 3px 0; transition: width 0.25s; }
#work { flex: 1; min-height: 0; display: grid; grid-template: minmax(0, 1fr) minmax(0, 1fr) / minmax(0, 1fr); }
#stage { position: relative; min-height: 0; min-width: 0; background: var(--color-stage); overflow: hidden; }
#stage canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; touch-action: none; }
#tools { position: absolute; top: 12px; right: 12px; display: flex; gap: 8px; }
#tools button { display: inline-flex; align-items: center; gap: 6px; font-size: 16px; color: var(--color-stage-ink); background: #FFFFFF; border: 0; box-shadow: inset 0 0 0 1px var(--color-stage-line), 0 4px 12px -4px rgb(16 33 61 / 0.25); }
#tools button, #tools button:hover:not(:disabled), #tools button:active:not(:disabled) { background: #FFFFFF; transform: none; transition: none; }
#tools svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }
#tools button:disabled { background: rgb(255 255 255 / 0.6); color: #5F6A80; }
#side { min-height: 0; overflow-y: auto; padding: 18px 16px; touch-action: pan-y; background: var(--color-surface); box-shadow: inset 1px 0 0 var(--color-hairline); }
#counter { font-size: 18px; font-weight: 600; color: var(--color-ink-muted); line-height: 1; }
#counter b { font-size: 63px; font-weight: 600; letter-spacing: -0.02em; color: var(--color-ink); margin: 0 4px; }
#context { display: flex; align-items: center; gap: 6px; color: var(--color-ink-muted); font: 700 13px/1.3 var(--font-text); margin-top: 10px; }
#context::before { content: ""; width: 12px; height: 12px; flex: none; background: var(--color-accent); -webkit-mask: ${AXLE} center / contain no-repeat; mask: ${AXLE} center / contain no-repeat; }
#context:empty { display: none; }
#bag { width: fit-content; margin: 12px 0 0; padding: 6px 16px; border-radius: 999px; background: var(--color-accent); color: var(--color-on-accent); font-size: 22px; font-weight: 600; }
#text { font-size: 22px; font-weight: 500; line-height: 1.3; margin: 10px 0 16px; max-width: 30ch; }
.rows { list-style: none; margin: 0; padding: 0; }
#parts { display: grid; grid-template-columns: repeat(auto-fill, minmax(145px, 1fr)); gap: 8px; padding: 8px; background: var(--color-bg); border-radius: 16px; box-shadow: inset 0 0 0 1px var(--color-hairline); }
#parts .row { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 2px 6px; align-items: baseline; padding: 0 2px 4px; }
#parts .row img { grid-column: 1 / -1; width: 100%; height: 76px; object-fit: contain; background: var(--color-stage); border-radius: 10px; margin-bottom: 4px; }
#parts .count { font-size: 22px; }
#parts .name { font-size: 15px; line-height: 1.2; }
.row { display: flex; align-items: center; gap: 12px; }
.row img { width: 64px; height: 64px; flex: none; object-fit: contain; background: var(--color-stage); border-radius: 10px; }
.count { font-size: 24px; font-weight: 600; flex: none; }
.name { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.pid { display: block; color: var(--color-ink-muted); font: 400 12px/1.3 var(--font-code); }
#footer { display: flex; align-items: stretch; gap: 12px; padding: 12px 16px; background: var(--color-surface); box-shadow: 0 -1px 0 var(--color-hairline); }
#footer button { flex: 1; min-height: 60px; font-size: 22px; }
#next { flex: 2; background: var(--color-accent); border-color: var(--color-on-accent); color: var(--color-on-accent); box-shadow: var(--shadow-edge); }
#next:hover:not(:disabled) { background: var(--color-accent-hover); }
#next:active:not(:disabled) { transform: translateY(2px); box-shadow: var(--shadow-edge-press); }
#next:disabled { box-shadow: none; }
#list, #gather { grid-area: 1 / 1 / -1 / -1; overflow-y: auto; padding: 20px 16px; touch-action: pan-y; background: var(--color-bg); }
#list h2, .gather-head h2 { font-size: 26px; font-weight: 600; margin: 0 0 14px; }
#list .rows, #gather .rows { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 280px), 1fr)); background: var(--color-surface); border-radius: 16px; box-shadow: inset 0 0 0 1px var(--color-hairline), var(--shadow-1); overflow: hidden; }
#list .row, #gather .row { padding: 8px 14px; box-shadow: inset 0 -1px 0 var(--color-hairline); }
.gather-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; margin-bottom: 4px; }
.gather-head h2 { margin: 0; flex: 1; }
.hint { color: var(--color-ink-muted); font: 400 17px/1.45 var(--font-text); margin: 0 0 16px; }
.group { margin-bottom: 22px; }
.group h3 { display: flex; align-items: center; gap: 12px; font-size: 22px; font-weight: 600; margin: 0 0 10px; }
.group h3 img { width: 56px; height: 56px; flex: none; object-fit: contain; background: var(--color-stage); border-radius: 10px; }
.group h3 .label { flex: 1; min-width: 0; }
.tally { font: 700 15px/1.3 var(--font-text); color: var(--color-ink-muted); flex: none; }
.group[data-done="true"] .tally { color: var(--color-ink); }
.group[data-done="true"] .tally::before { content: "✓ "; }
.pick { width: 100%; min-height: 64px; text-align: left; border: 0; border-radius: 0; background: transparent; font: inherit; font-weight: 500; }
.pick:hover:not(:disabled) { background: var(--color-tint); }
.pick:active:not(:disabled) { transform: none; }
.pick .tick { width: 36px; height: 36px; flex: none; border: 2.4px solid var(--color-ink); border-radius: 8px; display: flex; align-items: center; justify-content: center; font-size: 22px; font-weight: 600; color: var(--color-on-ink); background: var(--color-surface); }
.pick[aria-pressed="true"] .tick { background: var(--color-ink); }
.pick[aria-pressed="true"] .tick::after { content: "✓"; }
.pick[aria-pressed="true"] img, .pick[aria-pressed="true"] .count, .pick[aria-pressed="true"] .name { opacity: 0.45; }
#gather-reset { margin-top: 4px; }
#credit { margin: 16px 0 0; color: var(--color-ink-muted); font: 400 13px/1.4 var(--font-text); overflow-wrap: anywhere; }
a.home { display: inline-flex; align-items: center; min-height: 44px; padding: 0 18px; border: 2px solid var(--color-ink); border-radius: 999px; background: var(--color-surface); color: var(--color-ink); text-decoration: none; font: 600 17px/1.15 var(--font-display); }
a.home:hover { background: color-mix(in oklab, var(--color-ink) 6%, var(--color-surface)); }
#done-side a.home { margin-top: 18px; }
.controls { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; }
.controls button { border: 1.5px solid var(--color-control-line); }
.controls button[aria-pressed="true"] { background: var(--color-ink); border-color: var(--color-ink); color: var(--color-on-ink); }
#ratios { font-size: 20px; text-wrap: balance; }
#ratios .row { padding: 10px 0; box-shadow: inset 0 -1px 0 var(--color-hairline); }
#done-side h2 { font-size: 44px; font-weight: 600; margin: 0 0 8px; }
#done-side p { font-size: 20px; margin: 0; }
#loading { position: fixed; inset: 0; display: flex; align-items: center; justify-content: center; background: var(--color-bg); color: var(--color-ink); font-size: 26px; font-weight: 600; }
#loading .no-scripts { padding: 16px; text-align: center; }
:root[data-scripts] #loading .no-scripts, :root:not([data-scripts]) #loading .starting { display: none; }
[hidden] { display: none !important; }
@media (min-width: 700px) and (orientation: landscape) {
  #work { grid-template: minmax(0, 1fr) / minmax(0, 1fr) 360px; }
}
@media (max-width: 480px) {
  header { min-height: 60px; padding: 8px; }
  h1 { display: none; }
  nav { flex: 1; min-width: 0; }
  nav button { flex: 1 1 0; min-width: 0; padding: 0 1px; font-size: 14px; }
  #counter b { font-size: 44px; }
  #text { font-size: 20px; }
  #footer { padding: 10px 12px; }
  #footer button { font-size: 20px; }
  #work { grid-template-rows: minmax(0, 1.15fr) minmax(0, 1fr); }
}
@media (prefers-reduced-motion: reduce) {
  #progress div { transition: none; }
  button, button:active:not(:disabled), #next:active:not(:disabled) { transition: none; transform: none; }
}
`;

// The script after #loading marks the root element where scripts run; the style shows one of the two texts by that mark.
const body = (t: Strings, home: string | null): string => `
<div id="app">
  <header>
    <h1 id="title"></h1>
    <nav role="tablist">
      <button id="tab-gather" role="tab">${t.gather}</button>
      <button id="tab-build" role="tab">${t.build}</button>
      <button id="tab-list" role="tab">${t.parts}</button>
      <button id="tab-motion" role="tab" hidden>${t.motion}</button>
      <button id="tab-done" role="tab">${t.done}</button>
    </nav>
  </header>
  <div id="progress"><div id="progress-bar"></div></div>
  <div id="work">
    <div id="stage">
      <canvas id="view"></canvas>
      <div id="tools">
        <button id="replay">${t.replay}</button>
        <button id="reset"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4.5 4.5v4h4"/></svg>${t.resetView}</button>
      </div>
    </div>
    <div id="side">
      <section id="build-side">
        <div id="counter" aria-live="polite"></div>
        <div id="context"></div>
        <p id="bag" hidden></p>
        <p id="text"></p>
        <ul id="parts" class="rows"></ul>
      </section>
      <section id="done-side" hidden>
        <h2>${t.doneHeading}</h2>
        <p id="done-text"></p>${homeLink(t, home)}
      </section>
      <section id="motion-side" hidden>
        <div class="controls">
          <button id="play">${t.pause}</button>
          <button id="isolate" aria-pressed="false">${t.movingOnly}</button>
        </div>
        <div id="trains" class="controls"></div>
        <ul id="ratios" class="rows"></ul>
      </section>
    </div>
    <section id="gather" hidden>
      <div class="gather-head"><h2>${t.gatherHeading}</h2>${homeLink(t, home)}</div>
      <p class="hint">${t.gatherHint}</p>
      <div id="gather-groups"></div>
      <button id="gather-reset">${t.clearTicks}</button>
    </section>
    <section id="list" hidden>
      <h2 id="list-title"></h2>
      <ul id="all-parts" class="rows"></ul>
      <p id="credit">${t.credit}</p>
    </section>
  </div>
  <div id="footer">
    <button id="prev">${t.back}</button>
    <button id="next">${t.next}</button>
  </div>
</div>
<div id="loading"><span class="starting">${t.loading}</span><span class="no-scripts">${t.openInBrowser}</span></div>
<script>document.documentElement.dataset.scripts = "";</script>`;

export const escapeHtml = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// A page of the app, whole in one file: `css` after the fonts and the design system's tokens, and `content` in its body.
export const htmlPage = (language: Language, title: string, css: string, content: string): string => `<!doctype html>
<html lang="${language}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${escapeHtml(title)}</title>
<style>${fontFaces()}${THEME_CSS}${css}</style>
</head>
<body>${content}
</body>
</html>
`;

const homeLink = (t: Strings, home: string | null): string => (home === null ? "" : `<a class="home" href="${escapeHtml(home)}">${t.allModels}</a>`);

// `home` is the relative link back to the library, or null for a standalone page.
export function pageHtml(data: ViewerData, geometryBase64: string, script: string, home: string | null = null): string {
  if (/<\/script/i.test(script)) throw new Error("bundle contains a closing script tag");
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  return htmlPage(data.language, data.name, CSS, `${body(STRINGS[data.language], home)}
<script id="viewer-data" type="application/json">${json}</script>
<script id="viewer-geometry" type="text/plain">${geometryBase64}</script>
<script>${script}</script>`);
}
