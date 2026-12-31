// Creates a workspace and reports the active one.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { linkApp, linkCheck } from "./doctor.ts";
import { LOT_COLUMNS, rebuildInventory } from "./inventory/rebuild.ts";
import { activateHint, anotherFolder, APP, APP_LOCAL_SETTINGS, configuredWorkspace, expandHome, readJsonObject, WORKSPACE_MARKER, workspacePaths } from "./paths.ts";
import type { Language } from "./settings.ts";

const INVENTORY_README = `# Inventory

\`inventory.csv\` is this family's parts inventory, the master; \`brickineer inventory rebuild\` regenerates the other files here from it. How an inventory works, its sources and how to order parts are in the app's \`inventory/README.md\`.
`;

const WIKI_INDEX = `# Family wiki

What this family's builds and builders have taught, for every session that designs, changes or builds one of its models. What is known about a part, about gears or about a ready mechanism is answered by \`brickineer lookup\`.

## Rules

- A lesson about this family's models or builders stands here, and every claim carries its status: \`untested\`, \`confirmed\` or \`failed\`. A count goes into \`inventory/inventory.csv\`.
- A lesson for any family's models goes through the \`feedback\` skill, which reports it to the app's makers.
- Build records in \`builds/\` are immutable source records.
- After every change, add one dated line to [log.md](log.md); every page is listed below and every relative link resolves.

## Pages

- [builders.md](builders.md): what the builders prefer, filled in as it is learned.
- [log.md](log.md): one dated line per change to the wiki.

### models/

No model pages yet. Each model gets \`models/<name>.md\`.

### builds/

No build records yet. Each physical build adds \`builds/<model>-<YYYY-MM-DD>.md\`, with photos in \`builds/media/\`.
`;

const BUILDERS = `# Builders

What the builders prefer, filled in as it is learned.
`;

const GITIGNORE = `out/
node_modules/
models/*/concept/*.png
`;

const PACKAGE_JSON = { type: "module", private: true };

const TSCONFIG = {
  compilerOptions: {
    target: "ES2024", lib: ["ES2024", "DOM"], module: "NodeNext", moduleResolution: "NodeNext", noEmit: true, strict: true,
    allowImportingTsExtensions: true, erasableSyntaxOnly: true, verbatimModuleSyntax: true, skipLibCheck: true,
    types: ["node"], typeRoots: ["./node_modules/brickineer/node_modules/@types"],
  },
  include: ["models"],
};

const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

export interface InitOptions {
  language: Language;
  localSettings?: string; // the settings.local.json that records the workspace, default the app's
}

export interface InitResult {
  workspace: string;
  partTypes?: number;
  unchanged?: string; // says that the folder already was a workspace, and how to make it the active one where it is not
}

// Records the workspace in settings.local.json, which only its owner may read because it can hold the keys.
function setLocalWorkspace(file: string, dir: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, json({ ...readJsonObject(file), workspace: dir }));
  chmodSync(file, 0o600);
}

// Creates the workspace layout in `target`, which must be absent or empty, and makes it the active workspace. A folder that is a workspace already is left as it is, and the active workspace too. A failed init removes what it made, leaving `target` as it found it.
export function initWorkspace(target: string, options: InitOptions): InitResult {
  const dir = expandHome(target);
  if (existsSync(workspacePaths(dir).marker)) return { workspace: dir, unchanged: `${dir} is already a Brickineer workspace; nothing was changed${dir === configuredWorkspace() ? "" : `. It is not the active one; to use it, ${activateHint(dir)}`}` };
  const existed = existsSync(dir);
  if (existed && readdirSync(dir).length > 0) throw new Error(`${dir} exists and is not empty; ${anotherFolder()}`);
  try {
    return layOut(dir, options);
  } catch (e) {
    if (existed) for (const entry of readdirSync(dir)) rmSync(join(dir, entry), { recursive: true, force: true });
    else rmSync(dir, { recursive: true, force: true });
    throw e;
  }
}

function layOut(dir: string, options: InitOptions): InitResult {
  const ws = workspacePaths(dir);
  for (const sub of [ws.inventoryDir, join(dir, "catalog"), ws.modelsDir, join(ws.wikiDir, "models"), join(ws.wikiDir, "builds"), ws.retrosDir]) mkdirSync(sub, { recursive: true });
  const git = spawnSync("git", ["init", "--quiet", dir], { encoding: "utf8" });
  if (git.status !== 0) throw new Error(`git init failed: ${git.stderr || git.error?.message}`);
  writeFileSync(ws.marker, json({ workspace: 1 }));
  writeFileSync(ws.settingsJson, json({ language: options.language }));
  writeFileSync(ws.inventoryLotsCsv, `${LOT_COLUMNS.join(",")}\n`);
  writeFileSync(join(ws.inventoryDir, "README.md"), INVENTORY_README);
  writeFileSync(join(ws.wikiDir, "index.md"), WIKI_INDEX);
  writeFileSync(join(ws.wikiDir, "builders.md"), BUILDERS);
  writeFileSync(join(ws.wikiDir, "log.md"), `# Log\n\n- ${new Date().toISOString().slice(0, 10)}: workspace created.\n`);
  writeFileSync(join(dir, ".gitignore"), GITIGNORE);
  writeFileSync(join(dir, "package.json"), json(PACKAGE_JSON));
  writeFileSync(join(dir, "tsconfig.json"), json(TSCONFIG));
  linkApp(dir, APP);
  const { partTypes } = rebuildInventory(ws.inventoryDir);
  setLocalWorkspace(options.localSettings ?? APP_LOCAL_SETTINGS, dir);
  return { workspace: dir, partTypes };
}

export interface WorkspaceStatus {
  workspace: string | null;
  valid: boolean;
  problem?: string;
}

// The configured workspace and whether it carries the marker file and the link to the app.
export function workspaceStatus(): WorkspaceStatus {
  const dir = configuredWorkspace();
  if (dir === null) return { workspace: null, valid: false, problem: `no workspace is set in ${APP_LOCAL_SETTINGS}` };
  const ws = workspacePaths(dir);
  if (!existsSync(ws.marker)) return { workspace: dir, valid: false, problem: `no ${WORKSPACE_MARKER}` };
  const link = linkCheck(dir, APP);
  return link.status === "ok" ? { workspace: dir, valid: true } : { workspace: dir, valid: false, problem: `${link.detail}; ${link.fix}` };
}
