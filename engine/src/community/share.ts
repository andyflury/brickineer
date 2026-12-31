// `brickineer share <model>`: refuses a model whose check has an error, bakes it, screens its text for personal data and shows what the community library would get; with --send it sends exactly that, as a proposal.
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { writeWhole } from "../catalog/geometry-file.ts";
import { currentCheck, modelFile } from "../checks/run.ts";
import { modelDir, modelName, workspace } from "../paths.ts";
import { bakeModel, conceptFile } from "./bake.ts";
import { IMPORTED_SOURCE, MAX_FILE, MAX_TOTAL, MODEL_ID, parseMeta, SHARED_LICENCE } from "../library/contract.ts";
import type { SubmissionMeta } from "../library/contract.ts";
import { isBuilt } from "../feedback/issue.ts";
import { hashOf } from "../order/orders.ts";
import { modelHash } from "../order/prepared.ts";
import { screeningNote, screenModel } from "./screen.ts";
import type { PersonalData } from "./screen.ts";
import { readSource, writeSource } from "../source.ts";
import { LibraryError, libraryPostForm, libraryUrl } from "../library/client.ts";

const UPLOAD_TIMEOUT = 5 * 60_000; // ms; a submission carries up to 25 MB

// The metadata field of a submission without its share key, which is added only when it is sent.
export type ShareMetadata = Omit<SubmissionMeta, "shareKey">;

export interface ShareOptions {
  site: string; // origin of the community library
  author?: string; // display name
  description?: string;
  contact?: string; // optional, seen only by the maintainers
  note?: string; // what changed, for a new version of a model shared before
  appVersion: string;
  say: (line: string) => void; // hears of the check, and each warning
}

export interface SendOptions {
  confirmText: boolean; // the user has seen the personal data warnings and sends anyway
  fetch: typeof fetch;
  say: (line: string) => void; // hears each warning again
}

export interface ShareFile {
  path: string;
  bytes: number;
  contentType: string;
}

export interface PreparedShare {
  url: string; // where the submission would go
  payload: string; // the folder holding metadata.json and the files
  metadata: ShareMetadata;
  files: ShareFile[];
  warnings: PersonalData[];
  screening: string | null; // what no warnings mean; null where there are some
}

export interface SentShare {
  id: string;
  status: string;
  version: number;
}

// What sendShare needs to know of a payload that was shown, in share.json beside it.
interface Shown {
  site: string;
  files: ShareFile[];
  warnings: PersonalData[];
  model: string; // see sharedHash
  payload: string; // see payloadHash
}

const SHOWN = "share.json";
const METADATA = "metadata.json";
const payloadOf = (name: string): string => join(workspace().outDir, "share", name);

// The hash of what a model is shared from: the files that say what it is built of, its card and the picture on it. SOURCE.md is left out, because sending writes the share key into it.
function sharedHash(dir: string): string {
  const card = join(dir, "CONCEPT.md");
  const picture = conceptFile(dir);
  return hashOf(JSON.stringify([modelHash(dir), ...[existsSync(card) ? card : null, picture].map((f) => (f === null ? null : hashOf(readFileSync(f))))]));
}

const payloadHash = (payload: string): string => hashOf(JSON.stringify(readdirSync(payload).filter((f) => f !== SHOWN).sort().map((f) => [f, hashOf(readFileSync(join(payload, f)))])));

const TYPES: Record<string, string> = { ".html": "text/html", ".png": "image/png", ".webp": "image/webp", ".mpd": "text/plain", ".ts": "text/plain" };

// The files of this computer that a model.ts imports or reads: a relative or absolute path, or its own folder.
function localFiles(source: string): string[] {
  return [...source.matchAll(/\b(?:from\s*|import\s*\(?\s*)["']((?:\.{1,2}\/|\/|file:)[^"']+)["']|\bnew\s+URL\s*\(\s*["'](\.{0,2}\/?[^"':]+)["']\s*,\s*import\.meta\.url|\b(import\.meta\.(?:dirname|filename))\b/g)].map((m) => m[1] ?? m[2] ?? m[3]);
}

const isImportedSource = (path: string): boolean => path.replace(/^\.\//, "") === IMPORTED_SOURCE;

// Whether a model.ts reads the source.mpd beside it, as an imported model's does.
export const readsImportedSource = (source: string): boolean => localFiles(source).some(isImportedSource);

// What the library would refuse a submission for: its metadata, or the size of its files. Null when it takes them.
function refusal(metadata: ShareMetadata, files: ShareFile[]): string | null {
  const meta = parseMeta(JSON.stringify(metadata));
  if (typeof meta === "string") return meta;
  const large = files.find((f) => f.bytes > MAX_FILE);
  if (large !== undefined) return `${large.path} is over ${MAX_FILE} bytes`;
  return files.reduce((n, f) => n + f.bytes, 0) > MAX_TOTAL ? `the files are over ${MAX_TOTAL} bytes together` : null;
}

// Makes what a model would be shared as, writes it into out/share/<model>/ with the site it is for, and sends nothing. What was prepared before is gone from the start, so a refusal leaves nothing to send.
export async function prepareShare(target: string, options: ShareOptions): Promise<PreparedShare> {
  const dir = modelDir(target);
  const name = modelName(dir);
  if (!MODEL_ID.test(name)) throw new Error(`a shared model's folder name must be 3 to 48 lowercase letters, digits and -: ${name}`);
  const payload = payloadOf(name);
  rmSync(payload, { recursive: true, force: true });
  const file = modelFile(target);
  const source = readFileSync(file, "utf8");
  const others = localFiles(source).filter((f) => !(isImportedSource(f) && existsSync(join(dir, IMPORTED_SOURCE))));
  if (others.length > 0) throw new Error(`${file} uses other files (${others.join(", ")}); only model.ts and an imported model's source.mpd are shared, so move them into it`);
  if (!options.author?.trim()) throw new Error("pass --author <display name>: the name shown on the site, for example a family name or a nickname, never a child's full name");
  const model = sharedHash(dir);

  const { reports } = await currentCheck(target, options.say);
  const errors = reports.flatMap((r) => r.checks.flatMap((c) => c.findings.filter((f) => f.severity === "error").map((f) => `${r.pose ? `${r.pose}: ` : ""}${c.check}: ${f.message}`)));
  if (errors.length > 0) throw new Error(`${name} has ${errors.length} check errors; fix them before sharing:\n  ${errors.slice(0, 10).join("\n  ")}`);

  mkdirSync(payload, { recursive: true });
  const { entry, stepText } = await bakeModel(dir, payload, { appVersion: options.appVersion, author: options.author.trim(), licence: SHARED_LICENCE, description: options.description });
  const metadata: ShareMetadata = { ...entry, built: isBuilt(workspace(), name) };
  if (options.contact?.trim()) metadata.contact = options.contact.trim();
  const provenance = readSource(dir);
  if (provenance?.sourceUrl?.startsWith("https://")) metadata.sourceUrl = provenance.sourceUrl;
  if (provenance?.remixOf !== undefined) metadata.remixOf = provenance.remixOf;
  if (options.note?.trim()) metadata.versionNote = options.note.trim();
  const imported = readsImportedSource(source);
  if (imported) copyFileSync(join(dir, IMPORTED_SOURCE), join(payload, IMPORTED_SOURCE));
  writeFileSync(join(payload, METADATA), `${JSON.stringify(metadata, null, 1)}\n`);

  const files = readdirSync(payload).filter((f) => f !== METADATA).sort().map((f): ShareFile => ({ path: f, bytes: statSync(join(payload, f)).size, contentType: TYPES[f.slice(f.lastIndexOf("."))] ?? "application/octet-stream" }));
  const refused = refusal(metadata, files);
  if (refused !== null) throw new Error(`the library would refuse ${name}: ${refused}`);
  const warnings = screenModel({
    id: name, note: metadata.versionNote ?? "", title: entry.title, description: entry.description, functions: entry.functions, stepText, source,
    importedSource: imported ? readFileSync(join(dir, IMPORTED_SOURCE), "utf8") : "", author: metadata.author,
  });
  sayWarnings(warnings, options.say);
  const url = new URL("/api/submissions", options.site).href;
  const shown: Shown = { site: options.site, files, warnings, model, payload: payloadHash(payload) };
  writeWhole(join(payload, SHOWN), `${JSON.stringify(shown, null, 1)}\n`);
  return { url, payload, metadata, files, warnings, screening: screeningNote(warnings) };
}

const sayWarnings = (warnings: PersonalData[], say: (line: string) => void): void => {
  for (const w of warnings) say(`personal data? ${w.where}: ${w.kind} "${w.text}"`);
};

// Sends what prepareShare wrote, to the site it was made for. Refused where nothing is prepared, where the model or the payload has changed since, and where a warning is not confirmed. What was prepared stays ready until the library has taken it.
export async function sendShare(target: string, options: SendOptions): Promise<SentShare> {
  const dir = modelDir(target);
  const name = modelName(dir);
  const payload = payloadOf(name);
  const anew = `show it anew with brickineer share ${name} --author <display name>`;
  if (!existsSync(join(payload, SHOWN))) throw new Error(`nothing of ${name} is prepared to be sent; ${anew}`);
  const shown = JSON.parse(readFileSync(join(payload, SHOWN), "utf8")) as Shown;
  modelFile(target);
  if (sharedHash(dir) !== shown.model) throw new Error(`${name} has changed since it was shown; ${anew}`);
  if (payloadHash(payload) !== shown.payload) throw new Error(`${payload} has changed since it was shown; ${anew}`);
  if (shown.warnings.length > 0 && !options.confirmText) {
    sayWarnings(shown.warnings, options.say);
    throw new Error(`the model's text may hold personal data (${shown.warnings.length} warnings, listed above); change it and ${anew}, or pass --confirm-text once you have checked every one`);
  }

  // The key is in SOURCE.md before anything is sent, so a share whose answer is lost can be repeated.
  const provenance = readSource(dir);
  const shareKey = provenance?.shareKey ?? randomBytes(16).toString("base64url");
  if (provenance?.shareKey === undefined) writeSource(dir, { ...provenance, shareKey });
  const form = new FormData();
  form.set("metadata", JSON.stringify({ ...JSON.parse(readFileSync(join(payload, METADATA), "utf8")) as ShareMetadata, shareKey }));
  for (const f of shown.files) form.set(f.path, new Blob([readFileSync(join(payload, f.path))], { type: f.contentType }), f.path);
  const client = { site: shown.site, fetch: options.fetch, timeoutMs: UPLOAD_TIMEOUT };
  const url = libraryUrl(client, "/api/submissions");
  let body: { id?: unknown; status?: unknown; version?: unknown };
  try {
    body = await libraryPostForm(client, "/api/submissions", form);
  } catch (e) {
    if (e instanceof LibraryError && e.status === 503) throw new Error(`the library takes no models at the moment (503 ${e.detail}). ${name} stays ready to send: run the same command again later`);
    if (e instanceof LibraryError) throw new Error(`${url} refused the submission: ${e.status} ${e.detail}`);
    throw e;
  }
  if (typeof body.id !== "string") throw new Error(`${url} answered the submission without an id`);
  rmSync(join(payload, SHOWN));
  return { id: body.id, status: typeof body.status === "string" ? body.status : "proposed", version: typeof body.version === "number" ? body.version : 1 };
}
