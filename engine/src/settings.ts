// Settings from two files and the plugin's options, later layers overriding earlier ones key by key: the default language, the `language` option, the workspace's settings.json (family settings), settings.local.json (workspace path and secrets), and the `workspace` and key options.
import { join } from "node:path";
import { LOCAL, pluginOption, readJsonObject, workspace } from "./paths.ts";

export const LANGUAGES = ["de", "en"] as const;
export type Language = (typeof LANGUAGES)[number];

export interface Settings {
  language: Language; // of new models and the library page
  rebrickablePartList?: string; // the Rebrickable part list the inventory is imported into
  libraryArtifact?: string; // URL of the published library artifact
  librarySite?: string; // origin of the community library that share, library, library fetch, shortfall and catalog build use, default LIBRARY_SITE
  feedbackRepo?: string; // GitHub owner/name the feedback skill files issues in, default FEEDBACK_REPO
  catalogSnapshot?: string; // the library's catalog snapshot version catalog build uses, default the latest
  workspace?: string; // the active workspace folder
  rebrickableApiKey?: string; // Rebrickable API key; never printed
  openaiApiKey?: string; // OpenAI API key for concept pictures; never printed
  libraryWriteKey?: string; // a maintainer's key for part proposals; never printed
}

export const isLanguage = (x: unknown): x is Language => (LANGUAGES as readonly unknown[]).includes(x);

const languageError = (value: unknown): string => `language must be one of ${LANGUAGES.join(", ")}, not ${JSON.stringify(value)}`;

const DEFAULT_LANGUAGE: Language = "en"; // as the plugin option's
const WORKSPACE_KEYS = ["language", "rebrickablePartList", "libraryArtifact", "librarySite", "feedbackRepo", "catalogSnapshot"];

export const LIBRARY_SITE = "https://brickineer.com"; // the public site with its community library
export const FEEDBACK_REPO = "andyflury/brickineer";
export const LOCAL_KEYS = ["workspace", "rebrickableApiKey", "openaiApiKey"];
// Keys a family may still have in settings.local.json that nothing reads: accepted there, left out of the settings and never printed.
export const RETIRED_KEYS = ["brickowlApiKey"];
// Keys of settings.local.json alone, for the maintainers' checkouts; never a plugin option. Its librarySite is where keyed requests go.
const MAINTAINER_KEYS = ["libraryWriteKey", "librarySite"];

// The settings of one file, without the `retired` keys. Any other key it does not take, a value that is no string and an unknown language are refused with the file's name.
function read(file: string, allowed: string[], retired: string[] = []): Record<string, unknown> {
  const values = readJsonObject(file);
  for (const key of retired) delete values[key];
  for (const [key, value] of Object.entries(values)) {
    if (!allowed.includes(key)) throw new Error(`${file}: ${key} is not a setting of this file; it takes ${allowed.join(", ")}`);
    if (typeof value !== "string") throw new Error(`${file}: ${key} must be a string`);
    if (key === "language" && !isLanguage(value)) throw new Error(`${file}: ${languageError(value)}`);
  }
  return values;
}

// The settings of a workspace's own settings.json, alone.
export const workspaceSettings = (dir: string): Partial<Settings> => read(join(dir, "settings.json"), WORKSPACE_KEYS);

// The plugin options among keys that are set and not empty, from CLAUDE_PLUGIN_OPTION_<KEY>.
function options(keys: string[], env: NodeJS.ProcessEnv): Record<string, string> {
  return Object.fromEntries(keys.flatMap((key) => {
    const value = env[pluginOption(key)];
    return value ? [[key, value]] : [];
  }));
}

// The default language, merged with the workspace folder's settings when one is given, the local folder's settings.local.json and the plugin options in env.
export function loadSettings(workspaceDir: string | null = workspace().dir, localDir = LOCAL, env = process.env): Settings {
  const s = {
    language: DEFAULT_LANGUAGE,
    ...options(["language"], env),
    ...(workspaceDir === null ? {} : workspaceSettings(workspaceDir)),
    ...localSettings(localDir),
    ...options(LOCAL_KEYS, env),
  };
  if (!isLanguage(s.language)) throw new Error(`settings: ${languageError(s.language)}`);
  return s as unknown as Settings;
}

// The value of a key or secret as a request's header carries it. One with a line break, a space or a character outside printable ASCII is refused by its name, because the error of a header that cannot carry it shows the value.
export function headerKey(name: string, value: string): string {
  if (!/^[\x21-\x7e]+$/.test(value)) throw new Error(`${name} holds a line break, a space or another character no key has; enter it again`);
  return value;
}

// A key of the library with the name of its setting, which an error shows.
export interface LibraryKey {
  setting: string;
  value: string;
}

// What settings.local.json holds, alone.
const localSettings = (localDir: string): Partial<Settings> => read(join(localDir, "settings.local.json"), [...LOCAL_KEYS, ...MAINTAINER_KEYS], RETIRED_KEYS);

// The library site and the write key of a part proposal: the site from `site` (the --site flag) or settings.local.json, never a workspace's settings.json, so a shared workspace cannot redirect the key.
export function writeTarget(site: string | undefined, localDir = LOCAL): { site: string; key: LibraryKey | undefined } {
  const { librarySite, libraryWriteKey: value } = localSettings(localDir);
  return { site: site ?? librarySite ?? LIBRARY_SITE, key: value ? { setting: "libraryWriteKey", value } : undefined };
}
