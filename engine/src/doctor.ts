// Checks the setup the app needs and, with fix, installs the npm packages and Chromium, downloads the BrickNet file into data/ and builds the workspace's catalog, which downloads its own LDraw files. Downloads are data: they are read, never executed. Imports no npm package, so it runs before they are installed.
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync, unlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";
import { BRICKNET_FILE } from "./catalog/bricknet.ts";
import { geometryPath, missingFiles } from "./catalog/geometry-file.ts";
import { SET_ASIDE } from "./catalog/types.ts";
import type { Catalog, CatalogPart, VerificationStatus } from "./catalog/types.ts";
import { anotherFolder, APP_LOCAL_SETTINGS, configuredWorkspace, LOCAL, optionHint, readJsonObject, WORKSPACE_MARKER, workspacePaths } from "./paths.ts";
import type { WorkspacePaths } from "./paths.ts";
import { loadSettings, RETIRED_KEYS, workspaceSettings } from "./settings.ts";

// The npm command that installs the locked packages, in a checkout the development ones too, without npm's notice of a newer npm.
const npmCi = (plugin: boolean): string[] => ["npm", "ci", ...(plugin ? ["--omit=dev"] : []), "--ignore-scripts", "--no-update-notifier"];
const playwrightCli = (app: string): string => join(app, "node_modules/playwright-core/cli.js");

export type Status = "ok" | "missing" | "wrong";

export interface Finding {
  check: string;
  status: Status;
  mandatory: boolean;
  detail: string;
  fix?: string; // what the user runs, or what --fix does
}

export interface Probes {
  app: string; // the app root, whose node_modules/ and package-lock.json are checked
  sources: [name: string, path: string][]; // the app's files, or folders of them, whose change makes a built catalog stale
  local: string; // the folder holding data/: the plugin's data folder, or the app
  node: string; // process.version
  workspace: () => string | null; // the configured workspace folder
  settings: () => Record<string, unknown>; // the merged settings, without the workspace's
  chromium: () => Promise<string | null>; // null when a browser launches, else the error
  chromiumFile: () => string | null; // null when the program a launch starts is there, else what is missing
}

const inPlugin = ({ app, local }: Probes): boolean => local !== app;

const OPTIONAL_KEYS: [key: string, feature: string][] = [
  ["openaiApiKey", "concept pictures (`brickineer concept`)"],
  ["rebrickableApiKey", "inventory from set numbers (`brickineer inventory sets`)"],
];

// The BrickNet file, and the folder of the geometry files, under <local>/data/.
export const appData = (local: string) => ({
  bricknet: join(local, "data/bricknet", basename(BRICKNET_FILE)),
  geometry: join(local, "data/library/geometry"),
});

const filesOf = (path: string): string[] => (existsSync(path) && statSync(path).isDirectory() ? readdirSync(path).map((name) => join(path, name)) : [path]);
const mtime = (file: string): number | null => (existsSync(file) ? statSync(file).mtimeMs : null);

interface LockedPackage {
  name: string;
  version: string | undefined; // undefined for a link to one of the app's own packages
}

// The packages package-lock.json installs at the top of node_modules, optional ones left out, and development ones too unless `dev`.
export function lockedPackages(app: string, dev: boolean): LockedPackage[] {
  const lock = readJsonObject(join(app, "package-lock.json"));
  const packages = typeof lock.packages === "object" && lock.packages !== null ? (lock.packages as Record<string, { version?: string; optional?: boolean; dev?: boolean }>) : {};
  return Object.entries(packages)
    .filter(([path, info]) => path.startsWith("node_modules/") && !path.slice("node_modules/".length).includes("node_modules/") && info.optional !== true && (dev || info.dev !== true))
    .map(([path, { version }]) => ({ name: path.slice("node_modules/".length), version }));
}

// Whether a package is in node_modules, in the lock's version where that names one. One whose package.json cannot be read is not.
function isInstalled(app: string, { name, version }: LockedPackage): boolean {
  try {
    const installed = JSON.parse(readFileSync(join(app, "node_modules", name, "package.json"), "utf8")) as { version?: string };
    return version === undefined || installed.version === version;
  } catch {
    return false;
  }
}

function modulesCheck(app: string, plugin: boolean): Finding {
  if (!existsSync(join(app, "package-lock.json"))) return { check: "node_modules", status: "wrong", mandatory: true, detail: "no package-lock.json in the app", fix: "restore package-lock.json from git" };
  const absent = lockedPackages(app, !plugin).filter((p) => !isInstalled(app, p)).map((p) => p.name);
  if (absent.length === 0) return { check: "node_modules", status: "ok", mandatory: true, detail: "every locked package installed in its version" };
  return { check: "node_modules", status: "missing", mandatory: true, detail: `${absent.length} locked packages absent or in another version: ${absent.slice(0, 5).join(", ")}${absent.length > 5 ? ", ..." : ""}`, fix: `brickineer doctor --fix runs ${npmCi(plugin).join(" ")} in ${app}` };
}

const appLink = (dir: string): string => join(dir, "node_modules/brickineer");
const lstatOrNull = (path: string) => {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
};

// The workspace's node_modules/brickineer, through which models import `brickineer/...`: a symlink to this app.
export function linkCheck(dir: string, app: string): Finding {
  const link = appLink(dir);
  const entry = lstatOrNull(link);
  const fix = `brickineer doctor --fix links it to ${app}`;
  if (entry === null) return { check: "workspace-link", status: "missing", mandatory: true, detail: `no ${link}`, fix };
  let target: string | null = null;
  try {
    target = realpathSync(link);
  } catch {
    target = null;
  }
  if (target === realpathSync(app)) return { check: "workspace-link", status: "ok", mandatory: true, detail: `${link} -> ${app}` };
  if (!entry.isSymbolicLink()) return { check: "workspace-link", status: "wrong", mandatory: true, detail: `${link} is a folder, not a link to the app`, fix: `remove ${link}, then run brickineer doctor --fix` };
  return { check: "workspace-link", status: "wrong", mandatory: true, detail: `${link} points to ${target ?? "nothing"}, not to ${app}`, fix };
}

// Links the workspace's node_modules/brickineer, which must be absent, to the app, so models import the toolkit as `brickineer/...`.
export function linkApp(dir: string, app: string): void {
  const link = appLink(dir);
  mkdirSync(dirname(link), { recursive: true });
  symlinkSync(app, link, "dir");
}

const REPORTED: VerificationStatus[] = ["unverified", ...SET_ASIDE];

// How many inventory parts of the catalog carry a status that limits design, for information; empty when there are none.
function partStatuses(parts: CatalogPart[]): string {
  const counts = REPORTED.map((s) => [s, parts.filter((p) => p.source === "inventory" && p.verification?.status === s).length] as const).filter(([, n]) => n > 0);
  return counts.length === 0 ? "" : `; inventory parts ${counts.map(([s, n]) => `${n} ${s}`).join(", ")} (${SET_ASIDE.join(", ")} cannot be used in a design)`;
}

// The library snapshot version catalog.json was built from and its parts; null and none when it is unreadable.
function builtCatalog(file: string): { version: number | null; parts: CatalogPart[] } {
  try {
    const { snapshot, parts } = JSON.parse(readFileSync(file, "utf8")) as Partial<Catalog>;
    return { version: typeof snapshot?.version === "number" ? snapshot.version : null, parts: parts ?? [] };
  } catch {
    return { version: null, parts: [] };
  }
}

// Why the readers of the catalog cannot draw its parts on this computer, or null when they can. `geometry` is the folder of the geometry files. With `glance` it only looks whether the snapshot's geometry file is there.
function undrawable({ version, parts }: ReturnType<typeof builtCatalog>, geometry: string, glance: boolean): string | null {
  if (version === null) return "catalog.json names no catalog snapshot";
  let missing: string[];
  try {
    missing = glance ? [geometryPath(version, geometry)].filter((file) => !existsSync(file)) : missingFiles(version, parts.flatMap((p) => p.ldraw), geometry);
  } catch (e) {
    return e instanceof Error ? e.message : String(e); // the geometry file is damaged
  }
  const [first, ...more] = missing;
  return first === undefined ? null : `the LDraw files of catalog snapshot ${version} are not on this computer: ${first}${more.length > 0 ? ` and ${more.length} more` : ""}`;
}

function workspaceChecks(dir: string | null, probes: Probes, geometry: string, glance: boolean): { findings: Finding[]; ws: WorkspacePaths | null } {
  if (dir === null) return { ws: null, findings: [{ check: "workspace", status: "missing", mandatory: true, detail: `no workspace is set in ${APP_LOCAL_SETTINGS}`, fix: "brickineer init <dir> creates one, or set workspace there to an existing one" }] };
  const { app, sources } = probes;
  const ws = workspacePaths(dir);
  if (!existsSync(ws.marker)) {
    const occupied = existsSync(dir) && filesOf(dir).length > 0;
    return { ws: null, findings: [occupied
      ? { check: "workspace", status: "wrong", mandatory: true, detail: `${dir} holds other files and no ${WORKSPACE_MARKER}`, fix: anotherFolder(inPlugin(probes)) }
      : { check: "workspace", status: "missing", mandatory: true, detail: `${dir} has no ${WORKSPACE_MARKER}`, fix: "brickineer init creates it" }] };
  }
  const findings: Finding[] = [{ check: "workspace", status: "ok", mandatory: true, detail: dir }, linkCheck(dir, app)];
  const catalog = mtime(ws.catalogJson);
  // What the catalog is built from besides the library's downloads.
  const newer = [["inventory.csv", ws.inventoryLotsCsv], ...sources].filter(([, path]) => filesOf(path).some((file) => {
    const t = mtime(file);
    return catalog !== null && t !== null && catalog < t;
  })).map(([name]) => name);
  const pin = workspaceSettings(dir).catalogSnapshot;
  const built = builtCatalog(ws.catalogJson);
  if (catalog === null) findings.push({ check: "catalog", status: "missing", mandatory: true, detail: `no ${ws.catalogJson}`, fix: "brickineer catalog build" });
  else if (pin !== undefined && String(built.version) !== pin) findings.push({ check: "catalog", status: "wrong", mandatory: true, detail: `catalog.json is built from catalog snapshot ${built.version ?? "unknown"}, and settings.json pins catalogSnapshot ${pin}`, fix: "brickineer catalog build" });
  else if (newer.length > 0) findings.push({ check: "catalog", status: "wrong", mandatory: true, detail: `catalog.json is older than ${newer.join(", ")}`, fix: "brickineer catalog build" });
  else {
    const lacks = undrawable(built, geometry, glance);
    if (lacks !== null) findings.push({ check: "catalog", status: "wrong", mandatory: true, detail: lacks, fix: "brickineer catalog build" });
    else findings.push({ check: "catalog", status: "ok", mandatory: true, detail: `newer than inventory.csv and the files of the app it is built from${partStatuses(built.parts)}` });
  }
  return { ws, findings };
}

// Every check, mandatory ones first. No browser starts before the packages are installed: a process keeps the playwright-core it loaded first. With `glance` it starts no browser and reads no LDraw file, and only looks whether Chromium's program and the snapshot's geometry file are there. Key values are never read into a finding.
export async function diagnose(probes: Probes, glance = false): Promise<Finding[]> {
  const data = appData(probes.local);
  const plugin = inPlugin(probes);
  const modules = modulesCheck(probes.app, plugin);
  const findings: Finding[] = [{ check: "node", status: "ok", mandatory: true, detail: probes.node }, modules];
  const early = "the browser needs the npm packages first";
  const browser = glance ? probes.chromiumFile() : modules.status === "ok" ? await probes.chromium() : early;
  findings.push(browser === null
    ? { check: "chromium", status: "ok", mandatory: true, detail: glance ? "Chromium's program is there" : "playwright-core launches Chromium" }
    : { check: "chromium", status: "missing", mandatory: true, detail: modules.status === "ok" ? browser.split("\n")[0].slice(0, 200) : early, fix: `brickineer doctor --fix installs it; if it then fails to start, install its system libraries with: sudo ${process.execPath} ${playwrightCli(probes.app)} install-deps chromium` });
  findings.push(existsSync(data.bricknet)
    ? { check: "bricknet", status: "ok", mandatory: true, detail: data.bricknet }
    : { check: "bricknet", status: "missing", mandatory: true, detail: `no ${data.bricknet}`, fix: "brickineer doctor --fix downloads it" });
  let settings: Record<string, unknown> = {};
  let dir: string | null = null;
  try {
    settings = probes.settings();
    dir = probes.workspace();
    findings.push(...workspaceChecks(dir, probes, data.geometry, glance).findings);
    const file = join(probes.local, "settings.local.json");
    const kept = readJsonObject(file);
    for (const key of RETIRED_KEYS) if (Object.hasOwn(kept, key)) findings.push({ check: key, status: "ok", mandatory: false, detail: `${key} is no longer used; you can delete it from ${file}` });
  } catch (e) {
    findings.push({ check: "settings", status: "wrong", mandatory: true, detail: e instanceof Error ? e.message : String(e), fix: "correct what the message names" });
  }
  for (const [key, feature] of OPTIONAL_KEYS) {
    const set = typeof settings[key] === "string" && settings[key] !== "";
    findings.push({ check: key, status: set ? "ok" : "missing", mandatory: false, detail: set ? `set: ${feature}` : `not set${plugin ? " in this session" : ""}: ${feature} is off`, ...(set ? {} : { fix: optionHint(key, plugin) }) });
  }
  return findings;
}

export const passes = (findings: Finding[]): boolean => findings.every((f) => !f.mandatory || f.status === "ok");

export function summary(findings: Finding[]): string {
  const width = Math.max(...findings.map((f) => f.check.length));
  return findings.map((f) => {
    const line = `${f.status.padEnd(7)} ${f.check.padEnd(width)}  ${f.detail}${f.mandatory || f.status === "ok" ? "" : " (optional)"}`;
    return f.status === "ok" || f.fix === undefined ? line : `${line}\n${" ".repeat(10 + width)}fix: ${f.fix}`;
  }).join("\n");
}

export interface FixActions {
  run: (command: string, args: string[]) => void; // throws when the command fails
  bricknet: () => Promise<void>; // downloads the pinned BrickNet file
  catalogBuild: (ws: WorkspacePaths) => Promise<string[]>; // resolves the build's warnings that a family can do something about
}

// The warnings of a catalog build but for those on a part that BrickNet disagrees with, which are a catalog maintainer's.
export const familyWarnings = (catalog: Catalog, warnings: string[]): string[] => {
  const disputed = catalog.parts.filter((p) => p.verification.bricknet.result === "disagree").map((p) => `${p.id}: `);
  return warnings.filter((w) => !disputed.some((id) => w.startsWith(id)));
};

// Repairs what --fix can: the npm packages, Chromium where the packages then installed do not launch it (a failed install does not stop the rest), BrickNet, the workspace's link to the app and its catalog with the LDraw files it needs. Returns what it did, and as notes what it could not do and what the catalog build warned of.
export async function fix(findings: Finding[], probes: Probes, actions: FixActions): Promise<{ fixed: string[]; notes: string[] }> {
  const data = appData(probes.local);
  const failing = new Set(findings.filter((f) => f.status !== "ok").map((f) => f.check));
  const [fixed, notes]: string[][] = [[], []];
  if (failing.has("node_modules")) {
    const [npm, ...args] = npmCi(inPlugin(probes));
    actions.run(npm, [...args, "--prefix", probes.app]);
    fixed.push(`installed the npm packages into ${join(probes.app, "node_modules")}`);
    if ((await probes.chromium()) === null) failing.delete("chromium");
  }
  if (failing.has("chromium")) {
    try {
      actions.run(process.execPath, [playwrightCli(probes.app), "install", "--only-shell", "chromium"]);
      fixed.push("installed Chromium for playwright-core");
    } catch (e) {
      notes.push(`could not install Chromium, continuing with the rest: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (failing.has("bricknet")) {
    await actions.bricknet();
    fixed.push(`downloaded ${data.bricknet}`);
  }
  const dir = failing.has("settings") ? null : probes.workspace();
  const ws = dir !== null && existsSync(join(dir, WORKSPACE_MARKER)) ? workspacePaths(dir) : null;
  if (ws !== null && failing.has("workspace-link")) {
    const link = appLink(ws.dir);
    const entry = lstatOrNull(link);
    if (entry !== null && !entry.isSymbolicLink()) throw new Error(`${link} is a folder, not a link to the app; remove it and run brickineer doctor --fix again`);
    if (entry !== null) unlinkSync(link);
    linkApp(ws.dir, probes.app);
    fixed.push(`linked ${link} to ${probes.app}`);
  }
  if (ws !== null && (failing.has("bricknet") || failing.has("catalog"))) {
    notes.push(...await actions.catalogBuild(ws));
    fixed.push(`built ${ws.catalogJson}`);
  }
  return { fixed, notes };
}

// The probes of an installation: the app at `app`, whose catalogs are built from `sources`.
export const defaultProbes = (app: string, sources: Probes["sources"]): Probes => ({
  app,
  sources,
  local: LOCAL,
  node: process.version,
  workspace: configuredWorkspace,
  settings: () => loadSettings(null) as unknown as Record<string, unknown>,
  chromium: async () => {
    try {
      const { CHROME_ARGS, launch } = await import("./render/browser.ts");
      await (await launch(CHROME_ARGS)).close();
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  },
  chromiumFile: () => {
    try {
      const { registry } = createRequire(import.meta.url)("playwright-core/lib/coreBundle") as { registry: { registry: { findExecutable: (name: string) => { executablePath: () => string | undefined } } } };
      const program = registry.registry.findExecutable("chromium-headless-shell").executablePath();
      return program !== undefined && existsSync(program) ? null : `no ${program ?? "Chromium for this system"}`;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  },
});

export const defaultActions = (catalogBuild: FixActions["catalogBuild"]): FixActions => ({
  run: (command, args) => {
    const r = spawnSync(command, args, { stdio: ["ignore", "inherit", "inherit"] });
    if (r.status !== 0) throw new Error(`${basename(command)} ${args[0]} failed${r.error ? `: ${r.error.message}` : ""}`);
  },
  bricknet: async () => {
    const { fetchBricknet } = await import("./catalog/bricknet.ts");
    await fetchBricknet(BRICKNET_FILE);
  },
  catalogBuild,
});

export interface DoctorResult {
  findings: Finding[];
  fixed: string[];
  notes: string[];
  ok: boolean;
}

// Diagnoses, fixes when asked, and diagnoses again after a fix. With `quiet` and no fix it only glances.
export async function doctor(options: { fix: boolean; quiet?: boolean }, probes: Probes, actions: FixActions): Promise<DoctorResult> {
  let findings = await diagnose(probes, options.quiet === true && !options.fix);
  const { fixed, notes } = options.fix ? await fix(findings, probes, actions) : { fixed: [], notes: [] };
  if (fixed.length > 0) findings = await diagnose(probes);
  return { findings, fixed, notes, ok: passes(findings) };
}

const QUIET_HINT = "Ask Claude to set up Brickineer, or run `brickineer doctor` for details.";

// The doctor command: a summary, JSON with --json, or with --quiet one line naming the failing mandatory checks and nothing when the setup passes. Returns the exit code.
export async function doctorCommand(options: { fix: boolean; json: boolean; quiet: boolean }, probes: Probes, actions: FixActions): Promise<number> {
  const result = await doctor(options, probes, actions);
  if (options.json) console.log(JSON.stringify(result, null, 1));
  else if (options.quiet) {
    const failing = result.findings.filter((f) => f.mandatory && f.status !== "ok").map((f) => f.check);
    if (failing.length > 0) console.log(`Brickineer setup is incomplete: ${failing.join(", ")}. ${QUIET_HINT}`);
  } else console.log([...result.fixed.map((f) => `fixed   ${f}`), ...result.notes.map((n) => `note    ${n}`), summary(result.findings)].join("\n"));
  return result.ok ? 0 : 1;
}
