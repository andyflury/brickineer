// Identifies the part in each photo with the public Brickognize API. Responses are untrusted: only validated fields are kept.
import { readFileSync } from "node:fs";
import { basename, extname } from "node:path";
import { isRecord } from "../fields.ts";
import { RETRY, sendAgain, sleep } from "../library/retry.ts";
import { withoutMetadata } from "../render/photo.ts";

const BRICKOGNIZE_URL = "https://api.brickognize.com/predict/parts/";
const TIMEOUT_MS = 60_000;
const TOP_K = 5;
const SURE_SCORE = 0.8; // of the best candidate, below which the user is asked which part it is

const TYPES = [".jpg", ".jpeg", ".png", ".webp"];

export interface Candidate {
  id: string; // BrickLink part number
  name: string;
  score: number;
  category: string | null;
}

export interface Box {
  left: number;
  upper: number;
  right: number;
  lower: number;
  imageWidth: number;
  imageHeight: number;
  score: number;
}

interface Found {
  unsure: boolean; // no candidate, or the best one's score is below SURE_SCORE
  box: Box;
  candidates: Candidate[];
}

export type Identification = ({ image: string } & Found) | { image: string; error: string };

const num = (v: unknown, what: string): number => {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`response ${what} is not a number`);
  return v;
};
const str = (v: unknown, what: string, max = 200): string => {
  if (typeof v !== "string" || v.length > max) throw new Error(`response ${what} is not a short string`);
  return v;
};

export function parseResponse(json: unknown): Found {
  if (!isRecord(json) || !isRecord(json.bounding_box) || !Array.isArray(json.items)) throw new Error("response lacks bounding_box or items");
  const b = json.bounding_box;
  const box: Box = {
    left: num(b.left, "box.left"), upper: num(b.upper, "box.upper"), right: num(b.right, "box.right"), lower: num(b.lower, "box.lower"),
    imageWidth: num(b.image_width, "box.image_width"), imageHeight: num(b.image_height, "box.image_height"), score: num(b.score, "box.score"),
  };
  const candidates = json.items.flatMap((item, i): Candidate[] => {
    if (!isRecord(item)) throw new Error(`response item ${i} is not an object`);
    if (item.type !== "part") return [];
    const id = str(item.id, `item ${i} id`, 40);
    if (!/^[A-Za-z0-9.-]+$/.test(id)) throw new Error(`response item ${i} id has unexpected characters`);
    return [{ id, name: str(item.name, `item ${i} name`), score: num(item.score, `item ${i} score`), category: item.category === null ? null : str(item.category, `item ${i} category`) }];
  });
  return { unsure: !candidates.some((c) => c.score >= SURE_SCORE), box, candidates };
}

// The answer for one photo, or its own error. The photo goes without its file name and without what it carries beside the picture; a request is tried again as RETRY says.
export async function identifyImage(path: string, fetcher: typeof fetch = fetch, pause = sleep): Promise<Identification> {
  const image = basename(path);
  if (!TYPES.includes(extname(path).toLowerCase())) return { image, error: `unsupported image type ${extname(path)}; use ${TYPES.join(" ")}` };
  try {
    const { data, mediaType } = withoutMetadata(readFileSync(path));
    const form = new FormData();
    form.append("query_image", new Blob([new Uint8Array(data)], { type: mediaType }), `photo.${mediaType.slice("image/".length)}`);
    const { answer, body } = await sendAgain("Brickognize", () => fetcher(`${BRICKOGNIZE_URL}?top_k_items=${TOP_K}`, { method: "POST", body: form, signal: AbortSignal.timeout(TIMEOUT_MS) }), RETRY, pause);
    if (!answer.ok) return { image, error: `Brickognize answered HTTP ${answer.status}` };
    return { image, ...parseResponse(JSON.parse(new TextDecoder().decode(body))) };
  } catch (e) {
    return { image, error: e instanceof Error ? e.message : String(e) };
  }
}

export async function identify(paths: string[], fetcher: typeof fetch = fetch, pause = sleep): Promise<Identification[]> {
  const out: Identification[] = [];
  for (const p of paths) out.push(await identifyImage(p, fetcher, pause));
  return out;
}
