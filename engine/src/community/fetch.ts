// `brickineer library fetch <id>`: puts a published library model into the workspace's models/ and runs nothing of it.
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FETCHED_CODE } from "../checks/run.ts";
import { isRecord } from "../fields.ts";
import { workspace } from "../paths.ts";
import type { ModelDetail } from "../library/contract.ts";
import { ID, IMPORTED_SOURCE } from "../library/contract.ts";
import { writeSource } from "../source.ts";
import { readsImportedSource } from "./share.ts";
import { libraryBytes, LibraryError, libraryGet } from "../library/client.ts";

const NAME = /^[a-z0-9][a-z0-9_-]*$/;

export interface FetchOptions {
  site: string; // origin of the community library
  as?: string; // the model folder's name, default the id
  appVersion: string;
  fetch: typeof fetch;
}

export interface FetchResult {
  model: string; // the new model folder
  files: string[];
  remixOf: string;
  versionNote: string | null; // set when the model was written for another major or minor app version
}

// Refuses a record without the fields that are written down and read here.
function readRecord(id: string, detail: ModelDetail): ModelDetail {
  const lacks: string[] = isRecord(detail) ? (["title", "author", "licence", "appVersion"] as const).filter((k) => typeof detail[k] !== "string" || detail[k] === "") : ["it"];
  if (lacks.length === 0 && detail.concept !== null && typeof detail.concept !== "string") lacks.push("concept");
  if (lacks.length > 0) throw new Error(`the library's record of ${id} cannot be read: ${lacks.join(", ")}`);
  return detail;
}

const majorMinor = (version: string): string => version.split(".").slice(0, 2).join(".");

// Downloads model.ts through the library's counted download route and writes it as model.ts.fetched, which no command loads, with source.mpd when model.ts reads it (an imported model), the concept picture and model.json, the library's record without its version history, and writes SOURCE.md. Leaves out the author's .mpd. An existing folder is never overwritten.
export async function fetchModel(id: string, options: FetchOptions): Promise<FetchResult> {
  if (!ID.test(id)) throw new Error(`a library model id is lowercase letters, digits and -: ${id}`);
  const name = options.as ?? id;
  if (!NAME.test(name)) throw new Error(`a model name is lowercase letters, digits, - and _: ${name}`);
  const dir = join(workspace().modelsDir, name);
  if (existsSync(dir)) throw new Error(`${dir} exists; pass --as <name> to fetch the model under another name`);

  const client = { site: options.site, fetch: options.fetch };
  let detail: ModelDetail;
  try {
    detail = readRecord(id, await libraryGet<ModelDetail>(client, `/api/models/${id}`));
  } catch (e) {
    if (e instanceof LibraryError && e.status === 404) throw new Error(`${options.site} has no published model ${id}`);
    throw e;
  }
  const { versions: _, ...record } = detail;
  const code = await libraryBytes(client, `/api/models/${id}/download/model.ts`);
  const files: Record<string, Buffer> = {
    [FETCHED_CODE]: code,
    "model.json": Buffer.from(`${JSON.stringify(record, null, 1)}\n`),
  };
  if (detail.concept !== null) files["concept.webp"] = await libraryBytes(client, `/library/${id}/concept.webp`);
  if (readsImportedSource(code.toString("utf8"))) files[IMPORTED_SOURCE] = await libraryBytes(client, `/library/${id}/${IMPORTED_SOURCE}`);

  const partial = `${dir}.fetching`;
  rmSync(partial, { recursive: true, force: true });
  mkdirSync(partial, { recursive: true });
  for (const [file, bytes] of Object.entries(files)) writeFileSync(join(partial, file), bytes);
  writeSource(partial, { author: detail.author, sourceUrl: new URL(`/en/models/${id}`, options.site).href, licence: detail.licence, remixOf: id, appVersion: detail.appVersion });
  renameSync(partial, dir);

  const versionNote = majorMinor(detail.appVersion) === majorMinor(options.appVersion) ? null
    : `${id} was written for Brickineer ${detail.appVersion} and this app is ${options.appVersion}; a failing build or check may come from the version difference, not from your parts`;
  return { model: dir, files: readdirSync(dir).sort(), remixOf: id, versionNote };
}
