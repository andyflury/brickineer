// Local read-only HTTP server for the render page: the page script, the shared light setup, three.js, the files of an LDraw library and in-memory models.
import { createServer } from "node:http";
import type { Server } from "node:http";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { transformSync } from "esbuild";
import type { AddressInfo } from "node:net";
import type { Library } from "../catalog/ldraw.ts";
import { partLibrary } from "../catalog/load.ts";
import { APP } from "../paths.ts";

export interface RenderServer {
  origin: string;
  models: Map<string, string>; // model name to LDraw text, served at /model/<name>
  close(): Promise<void>;
}

const MIME: Record<string, string> = { ".js": "text/javascript", ".html": "text/html", ".dat": "text/plain", ".ldr": "text/plain", ".mpd": "text/plain" };

const PAGE = `<!doctype html><meta charset="utf-8">
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script>
<script type="module" src="/page.js"></script>`;

// `library`: the LDraw files models are drawn from, by default the active catalog's.
export async function startServer(library: Library = partLibrary()): Promise<RenderServer> {
  const models = new Map<string, string>();
  const threeRoot = join(APP, "node_modules/three");
  const fileUnder = (root: string, rel: string): Buffer | null => {
    if (rel.split("/").includes("..")) return null;
    try {
      return readFileSync(join(root, rel));
    } catch {
      return null;
    }
  };
  const lightModule = transformSync(readFileSync(join(APP, "engine/src/render/light.ts"), "utf8"), { loader: "ts", format: "esm" }).code;
  // Serves only the page, the light module, three.js, in-memory models and the files of the LDraw library.
  const resolve = (path: string): { body: Buffer | string; ext: string } | null => {
    const ext = /\.[a-z]+$/i.exec(path)?.[0].toLowerCase() ?? "";
    if (path === "/") return { body: PAGE, ext: ".html" };
    if (path === "/page.js") return { body: readFileSync(join(APP, "engine/src/render/page.js")), ext };
    if (path === "/light.js") return { body: lightModule, ext };
    if (path.startsWith("/three/")) {
      const body = fileUnder(threeRoot, path.slice("/three/".length));
      return body && { body, ext };
    }
    if (path.startsWith("/model/")) {
      const body = models.get(path.slice("/model/".length));
      return body === undefined ? null : { body, ext: ".mpd" };
    }
    const m = /^\/ldraw\/(?:parts\/|p\/|models\/)?(.+\.dat|LDConfig\.ldr)$/i.exec(path);
    const text = m ? library.text(m[1]) : null;
    return text === null ? null : { body: Buffer.from(text, "latin1"), ext };
  };
  // Answers under its own address alone, so a page of another site cannot read a model under a name that leads here.
  const server: Server = createServer((req, res) => {
    if (req.headers.host !== `127.0.0.1:${port}`) {
      res.writeHead(403).end();
      return;
    }
    let path: string;
    try {
      path = decodeURIComponent((req.url ?? "/").split("?")[0]);
    } catch {
      res.writeHead(400).end();
      return;
    }
    const hit = resolve(path);
    if (!hit) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "content-type": MIME[hit.ext] ?? "application/octet-stream" }).end(hit.body);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    models,
    close: () => new Promise((done) => {
      server.close(() => done());
      server.closeAllConnections();
    }),
  };
}
