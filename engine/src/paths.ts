// App, local and workspace locations. Third-party data under data/ is read as text and never executed.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { kit } from "./kit.ts";

export const APP = join(dirname(fileURLToPath(import.meta.url)), "../..");
// The plugin's persistent data folder when installed as a Claude Code plugin, else the app. It holds settings.local.json and data/.
export const LOCAL = process.env.CLAUDE_PLUGIN_DATA || APP;
export const DATA = join(LOCAL, "data");
export const SOLIDS = join(DATA, "solids"); // the solids of the parts, which the checks make; may be deleted at any time
export const SHAPES = join(DATA, "shapes"); // the shapes of the parts for the playable copy; may be deleted at any time
export const PICTURES = join(DATA, "pictures"); // the drawn pictures of the parts; may be deleted at any time
// The whole LDraw library and the LDCad shadow library, which only a maintainer's commands read.
export const FULL_LDRAW = join(DATA, "ldraw-complete/x/ldraw");
export const FULL_SHADOW = join(DATA, "ldcad-shadow/repo");
// Rebrickable's public catalogue files, which only a maintainer's commands read.
export const REBRICKABLE = join(DATA, "rebrickable");
export const APP_LOCAL_SETTINGS = join(LOCAL, "settings.local.json");
export const WORKSPACE_MARKER = "brickineer.json";
// The environment variable through which a plugin option reaches the CLI, e.g. CLAUDE_PLUGIN_OPTION_OPENAIAPIKEY.
export const pluginOption = (key: string): string => `CLAUDE_PLUGIN_OPTION_${key.toUpperCase()}`;
// Where a missing plugin option is set: the plugin's options, which reach a session when it starts, or in a checkout the app's settings.local.json.
export const optionHint = (key: string, plugin = LOCAL !== APP): string => (plugin ? `set ${key} in /plugin > brickineer > Configure options, then start a new session; if it was set since this session started, the new session is all it needs` : `add ${key} to ${APP_LOCAL_SETTINGS}`);
// What to do about a workspace folder that holds other files.
export const anotherFolder = (plugin = LOCAL !== APP): string => (plugin ? "choose a new or empty folder, or an existing workspace, in /plugin > brickineer > Configure options, then start a new session" : "run brickineer init <another dir>");
// How an existing workspace folder becomes the active one.
export const activateHint = (dir: string, plugin = LOCAL !== APP): string => `set workspace to ${dir} in ${plugin ? "/plugin > brickineer > Configure options, then start a new session" : APP_LOCAL_SETTINGS}`;
export const WORKSPACE_ENV = pluginOption("workspace"); // overrides settings.local.json `workspace`

export interface WorkspacePaths {
  dir: string;
  marker: string;
  settingsJson: string;
  inventoryDir: string;
  inventoryLotsCsv: string;
  inventoryByPartCsv: string;
  ordersJson: string; // there from the first order on
  catalogJson: string;
  partsCard: string;
  bodyCard: string;
  modelsDir: string;
  wikiDir: string;
  retrosDir: string;
  outDir: string;
}

export function workspacePaths(dir: string): WorkspacePaths {
  const inventoryDir = join(dir, "inventory");
  return {
    dir,
    marker: join(dir, WORKSPACE_MARKER),
    settingsJson: join(dir, "settings.json"),
    inventoryDir,
    inventoryLotsCsv: join(inventoryDir, "inventory.csv"),
    inventoryByPartCsv: join(inventoryDir, "inventory-by-part.csv"),
    ordersJson: join(inventoryDir, "orders.json"),
    catalogJson: join(dir, "catalog/catalog.json"),
    partsCard: join(dir, "catalog/parts-card.md"),
    bodyCard: join(dir, "catalog/body-card.md"),
    modelsDir: join(dir, "models"),
    wikiDir: join(dir, "wiki"),
    retrosDir: join(dir, "retros"),
    outDir: join(dir, "out"),
  };
}

// The folders of the toolkit's own code, as opposed to a model's.
export const toolkit = (): string[] => ["engine/src", "entry", kit().folder];

// The frames of a stack trace that lie in a file, each with the file's URL, its line and whether that file is in one of the folders `dirs`, which are absolute or the app's. A file of the kit's test/ is in none: it stands where a model does.
function framesOf(stack: string | undefined, dirs: string[]): { url: string; line: number; inside: boolean }[] {
  const [tests, ...folders] = [join(kit().folder, "test"), ...dirs].map((dir) => `${pathToFileURL(resolve(APP, dir)).href}/`);
  return [...(stack ?? "").matchAll(/(file:\/\/\S+):(\d+):\d+\)?$/gm)].map((m) => ({ url: m[1], line: Number(m[2]), inside: !m[1].startsWith(tests) && folders.some((folder) => m[1].startsWith(folder)) }));
}

// The line of the first frame of a stack trace in a file outside the folders `dirs`.
export const lineOutside = (stack: string | undefined, ...dirs: string[]): number | undefined => framesOf(stack, dirs).find((f) => !f.inside)?.line;

// The model.ts that is being built: the outermost of the calls on the stack that lies in a file of that name outside the toolkit, whichever file calls build(): one beside it, one several models share or another model's model.ts. Undefined where none is on the stack.
export function modelBeingBuilt(): string | undefined {
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = Infinity;
  const { stack } = new Error();
  Error.stackTraceLimit = limit;
  const frame = framesOf(stack, toolkit()).findLast((f) => !f.inside && /\/model\.ts(?:\?|$)/.test(f.url));
  return frame && fileURLToPath(frame.url);
}

// Whether an error was raised in a file of the folders `dirs`, by its stack trace.
export const raisedInside = (stack: string | undefined, ...dirs: string[]): boolean => framesOf(stack, dirs)[0]?.inside ?? false;

// The app's version, from its package.json.
export const appVersion = (): string => (JSON.parse(readFileSync(join(APP, "package.json"), "utf8")) as { version: string }).version;

// The object a JSON file holds, empty when there is no such file. An error names the file, and of what the file holds nothing: it may be a key.
export function readJsonObject(file: string): Record<string, unknown> {
  if (!existsSync(file)) return {};
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    const at = /\((line \d+ column \d+)\)$/.exec(e.message);
    throw new Error(`${file} is not valid JSON${at ? `: ${at[1]}` : ""}`);
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${file} is not a JSON object`);
  return value as Record<string, unknown>;
}

// An absolute path, a path relative to the current directory, or ~/...
export const expandHome = (path: string): string => resolve(path === "~" ? homedir() : path.startsWith("~/") ? join(homedir(), path.slice(2)) : path);

// The folder that the setting `name` holds: an absolute path, ~ or ~/... Any other value is refused.
function settingFolder(name: string, value: string): string {
  if (!isAbsolute(value) && value !== "~" && !value.startsWith("~/")) throw new Error(`${name} must be a full path, such as ~/my-brickineer or /mnt/c/Users/me/my-brickineer, not ${value}`);
  return expandHome(value);
}

// The configured workspace folder, unchecked, or null when none is set.
export function configuredWorkspace(): string | null {
  const fromEnv = process.env[WORKSPACE_ENV];
  if (fromEnv) return settingFolder("the plugin's workspace option (/plugin > brickineer > Configure options)", fromEnv);
  const value = readJsonObject(APP_LOCAL_SETTINGS).workspace;
  if (value === undefined) return null;
  if (typeof value !== "string" || value === "") throw new Error(`${APP_LOCAL_SETTINGS}: workspace must be a path`);
  return settingFolder(`${APP_LOCAL_SETTINGS}: workspace`, value);
}

const INIT_HINT = "run `brickineer init <dir>` to create one";

let active: { env: string | undefined; paths: WorkspacePaths } | null = null;

// The active workspace, resolved once per value of the environment override. Fails unless it is set and carries the marker file.
export function workspace(): WorkspacePaths {
  const env = process.env[WORKSPACE_ENV];
  if (active !== null && active.env === env) return active.paths;
  const dir = configuredWorkspace();
  if (dir === null) throw new Error(`no workspace is set in ${APP_LOCAL_SETTINGS}; ${INIT_HINT}`);
  const paths = workspacePaths(dir);
  if (!existsSync(paths.marker)) throw new Error(`${dir} is not a Brickineer workspace (no ${WORKSPACE_MARKER}); ${INIT_HINT}`);
  active = { env, paths };
  return paths;
}

// A model argument: a folder path (containing a slash or starting with a dot) or a model name in the workspace's models/.
export function modelDir(target: string): string {
  if (target.includes("/") || target.startsWith(".") || isAbsolute(target)) return resolve(target);
  return join(workspace().modelsDir, target);
}

// The .mpd that a model.ts writes: <folder>/<folder's name>.mpd.
export const mpdBeside = (file: string): string => join(dirname(file), `${basename(dirname(file))}.mpd`);

export const modelName = (dir: string): string => dir.replace(/\/+$/, "").replace(/^.*\//, "");
