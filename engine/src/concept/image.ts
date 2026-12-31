// Concept pictures from OpenAI's Images API: a framed prompt, optionally an image to edit, PNG files under models/<name>/concept/.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import type { Lot } from "../inventory/rebuild.ts";
import { toldBy } from "../inventory/told.ts";
import { kit } from "../kit.ts";
import { afterFailure, RETRY, sleep } from "../library/retry.ts";
import { workspace } from "../paths.ts";
import { withoutMetadata } from "../render/photo.ts";
import { headerKey } from "../settings.ts";

export const IMAGE_MODEL = "gpt-image-2.5-sunburst-2026-09-08";
export const IMAGE_SIZE = "1536x1024";
const MAX_COUNT = 2;
const EDITS_URL = "https://api.openai.com/v1/images/edits";
const GENERATIONS_URL = "https://api.openai.com/v1/images/generations";
const TIMEOUT_MS = 600_000;
const QUOTA_CODES: ReadonlySet<string> = new Set(["insufficient_quota", "credit_balance_exhausted", "organization_spend_limit_exceeded", "project_spend_limit_exceeded"]);
const MEDIA_TYPES: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };

// Lots with `told`, the name that says what the part is, by the active workspace's catalog.
function named(lots: Lot[]): (Lot & { told: string })[] {
  const told = toldBy(workspace().catalogJson);
  return lots.map((l) => ({ ...l, told: told(l.part_id, l.name) }));
}

// One line per notable part type (motors, battery boxes, receiver, wheels, treads, turntable) by the inventory's name, quantities summed over colors.
export function notableParts(lots: Lot[]): string[] {
  const { notable } = kit().looks.families;
  const counts = new Map<string, number>();
  for (const { name, told, qty } of named(lots)) {
    if (!notable.test(told)) continue;
    counts.set(name, (counts.get(name) ?? 0) + qty);
  }
  return [...counts].map(([name, n]) => `${n}x ${name}`);
}

// The kit's part families with no part in the inventory, in their order, for a model with a body also those only its covers need; none for a model that may buy.
export function lackingFamilies(lots: Lot[], buy: boolean, body: boolean): string[] {
  if (buy) return [];
  const { frame, body: covers } = kit().looks.families;
  const owned = named(lots).filter((l) => l.qty > 0);
  return [...frame, ...(body ? covers : [])].filter(([, is, by = "name"]) => !owned.some((l) => is.test(by === "name" ? l.told : l.color))).map(([family]) => family);
}

export type ImageErrorClass = "safety_block" | "quota" | "rate_limit" | "refused" | "transport" | "empty_result";
export type ImageResult = { ok: true; data: Buffer } | { ok: false; class: ImageErrorClass; message: string };
export interface SourceImage { data: Buffer; mediaType: string }

interface OpenAIBody { data?: { b64_json?: unknown }[]; error?: { code?: unknown; message?: unknown } }
const stringOf = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

// The JSON object of an answer, null where it is none, such as the page of a proxy.
function bodyOf(text: string): OpenAIBody | null {
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

// One image: from the edits endpoint with `images` as data URLs, or from the generations endpoint when `images` is empty (edits refuses an empty list). Every failure is returned classified, never thrown, and none holds the key. A 429 that names no quota is tried again as RETRY says, after `pause`; a 5xx, a timeout and a lost connection are not, because the picture may be paid for.
export async function requestImage(prompt: string, images: readonly SourceImage[], apiKey: string, fetchFn: typeof fetch, pause = sleep): Promise<ImageResult> {
  const request = { model: IMAGE_MODEL, prompt, size: IMAGE_SIZE, quality: "high", output_format: "png", n: 1 };
  const body = JSON.stringify(images.length === 0 ? request : {
    ...request, images: images.map(({ data, mediaType }) => ({ image_url: `data:${mediaType};base64,${data.toString("base64")}` })),
  });
  for (let tried = 1; ; tried += 1) {
    let response: Response;
    let text: string;
    try {
      response = await fetchFn(images.length === 0 ? GENERATIONS_URL : EDITS_URL, {
        method: "POST",
        headers: { authorization: `Bearer ${headerKey("openaiApiKey", apiKey)}`, "content-type": "application/json" },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      text = await response.text();
    } catch (e) {
      return { ok: false, class: "transport", message: e instanceof Error ? e.message : String(e) };
    }
    const result = resultOf(response.status, text, apiKey);
    const { wait } = !result.ok && result.class === "rate_limit" ? afterFailure(response, tried, RETRY) : { wait: null };
    if (wait === null) return result;
    console.error(`OpenAI answered HTTP ${response.status}; trying again in ${wait} s`);
    await pause(wait * 1000);
  }
}

// What an answer brings: its picture, or its failure, classified.
function resultOf(status: number, text: string, apiKey: string): ImageResult {
  const parsed = bodyOf(text);
  if (parsed === null && status >= 200 && status < 300) return { ok: false, class: "transport", message: `the image service answered ${status} without a JSON object` };
  const code = stringOf(parsed?.error?.code);
  const message = parsed === null ? "no JSON object" : (stringOf(parsed.error?.message) ?? "").replaceAll(apiKey, "…");
  if (code === "moderation_blocked") return { ok: false, class: "safety_block", message: `the image was blocked: ${message}` };
  if (code !== undefined && QUOTA_CODES.has(code)) return { ok: false, class: "quota", message: `the image service refused the call for its quota: ${code}: ${message}` };
  if (status === 429) return { ok: false, class: "rate_limit", message: `the image service is rate limited: ${message}` };
  if (status < 200 || status >= 300) {
    const refused = status >= 400 && status < 500 && status !== 408 && status !== 409;
    return { ok: false, class: refused ? "refused" : "transport", message: `the image service answered ${status}: ${message}` };
  }
  const b64 = stringOf(parsed?.data?.[0]?.b64_json);
  if (b64 === undefined) return { ok: false, class: "empty_result", message: "no image was returned" };
  return { ok: true, data: Buffer.from(b64, "base64") };
}

// The next `count` file names after the highest NN.<extension> in `existing`.
export function nextNames(existing: readonly string[], count: number, extension = "png"): string[] {
  const top = Math.max(0, ...existing.map((f) => new RegExp(`^(\\d+)\\.${extension}$`).exec(f)?.[1]).filter((n) => n !== undefined).map(Number));
  return Array.from({ length: count }, (_, i) => `${String(top + 1 + i).padStart(2, "0")}.${extension}`);
}

// The picture at `from` as an edit's source: a PNG, JPEG or WebP file.
export function sourceImage(from: string): SourceImage {
  const mediaType = MEDIA_TYPES[extname(from).toLowerCase()];
  if (mediaType === undefined) throw new Error(`--from must be a PNG, JPEG or WebP image: ${from}`);
  return { data: readFileSync(from), mediaType };
}

// Appends the line `- \`<name>\` from \`<from>\`: <prompt>` to prompts.md in `dir`, the prompt on one line.
export function logPicture(dir: string, name: string, from: string | undefined, prompt: string): void {
  const log = join(dir, "prompts.md");
  const head = existsSync(log) ? readFileSync(log, "utf8").trimEnd() : "# Prompts\n";
  const line = `- \`${name}\`${from === undefined ? "" : ` from \`${from}\``}: ${prompt.replace(/\s*\n\s*/g, " ")}`;
  writeFileSync(log, `${head}\n${line}\n`);
}

export interface ConceptRequest { dir: string; idea: string; notable: readonly string[]; lacking: readonly string[]; body: boolean; from?: string; count: number; apiKey: string; fetch: typeof fetch }
export interface ConceptResult { paths: string[]; errors: string[] }

// Writes a picture into `dir` under the next number that is free, never over a file, with its line in prompts.md. Returns its path.
function savePicture(dir: string, data: Buffer, from: string | undefined, prompt: string): string {
  for (;;) {
    const [name] = nextNames(readdirSync(dir), 1);
    const path = join(dir, name);
    try {
      writeFileSync(path, data, { flag: "wx" });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") continue;
      throw e;
    }
    logPicture(dir, name, from, prompt);
    return path;
  }
}

// Makes `count` calls in parallel and saves each picture as soon as its own call answers, numbered in the order they arrive. The folder is made before the first call. The picture at `from` goes without what it carries beside its pixels.
export async function writeConcepts({ dir, idea, notable, lacking, body, from, count, apiKey, fetch: fetchFn }: ConceptRequest): Promise<ConceptResult> {
  if (!Number.isInteger(count) || count < 1 || count > MAX_COUNT) throw new Error(`--count must be 1 to ${MAX_COUNT}`);
  const images = from === undefined ? [] : [withoutMetadata(sourceImage(from).data)];
  const prompt = kit().looks.frame(idea, notable, lacking, body);
  mkdirSync(dir, { recursive: true });
  const [paths, errors]: [string[], string[]] = [[], []];
  await Promise.all(Array.from({ length: count }, async () => {
    const r = await requestImage(prompt, images, apiKey, fetchFn);
    if (r.ok) paths.push(savePicture(dir, r.data, from, prompt));
    else errors.push(`${r.class}: ${r.message}`);
  }));
  return { paths, errors };
}
