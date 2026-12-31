// Requests to the community library, with a timeout, bounded retries and a key as a Bearer token when given.
import { isRecord } from "../fields.ts";
import { headerKey } from "../settings.ts";
import type { LibraryKey } from "../settings.ts";
import { RETRY, sendAgain, sleep } from "./retry.ts";

const TIMEOUT_MS = 15_000; // of one request
const DOWNLOAD_TIMEOUT_MS = 120_000; // of the download of a file

export interface LibraryClient {
  site: string; // origin of the community library
  fetch: typeof fetch;
  key?: LibraryKey; // sent as Authorization: Bearer with every request, which then follows no redirect; never printed
  sleep?: (ms: number) => Promise<void>; // before a request is tried again, default a real wait
  timeoutMs?: number; // of each request, default TIMEOUT_MS, and DOWNLOAD_TIMEOUT_MS for libraryBytes
}

// A refusal from the library: its status, its own error message, the JSON it sent and the seconds its Retry-After names, each null where there is none.
export class LibraryError extends Error {
  readonly status: number;
  readonly detail: string;
  readonly body: unknown;
  readonly retryAfter: number | null;
  constructor(url: string, status: number, detail: string, body: unknown = null, retryAfter: number | null = null) {
    super(`${url}: ${status}${detail ? ` ${detail}` : ""}`);
    this.status = status;
    this.detail = detail;
    this.body = body;
    this.retryAfter = retryAfter;
  }
}

// An answer that is not JSON.
export class NotJson extends Error {}

export const libraryUrl = (client: LibraryClient, path: string): string => new URL(path, client.site).href;

// The refusal in an answer: the library's own error message, or else the start of the text.
function refusalOf(url: string, answer: Response, sent: ArrayBuffer): LibraryError {
  const text = new TextDecoder().decode(sent);
  let body: unknown = null;
  try {
    body = JSON.parse(text);
  } catch { /* not JSON */ }
  const own = isRecord(body) && typeof body.error === "string" ? body.error : text.slice(0, 300);
  const named = answer.headers.get("retry-after") ?? "";
  return new LibraryError(url, answer.status, own, body, /^\d+$/.test(named) ? Number(named) : null);
}

// What a request is besides its path. `shown`: the path that messages name in place of one that holds a secret.
type Request = RequestInit & { shown?: string };

// The library's response to `path`, read whole within the timeout; a status other than 2xx throws a LibraryError. A GET and a HEAD are tried again as RETRY says, any other method never.
async function send(client: LibraryClient, path: string, { shown = path, ...init }: Request = {}, timeoutMs = client.timeoutMs ?? TIMEOUT_MS): Promise<{ url: string; body: ArrayBuffer }> {
  const [address, url] = [libraryUrl(client, path), libraryUrl(client, shown)];
  const headers: Record<string, string> = { accept: "application/json", ...(init.headers as Record<string, string> | undefined) };
  if (client.key) headers.authorization = `Bearer ${headerKey(client.key.setting, client.key.value)}`;
  const repeatable = init.method === undefined || init.method === "HEAD";
  const { answer, body } = await sendAgain(url, () => client.fetch(address, { ...init, headers, signal: AbortSignal.timeout(timeoutMs), redirect: client.key ? "manual" : "follow" }), repeatable ? RETRY : { ...RETRY, retries: 0 }, client.sleep ?? sleep);
  if (!answer.ok) throw refusalOf(url, answer, body);
  return { url, body };
}

async function sendJson<T>(client: LibraryClient, path: string, init: Request = {}): Promise<T> {
  const { url, body } = await send(client, path, init);
  try {
    return JSON.parse(new TextDecoder().decode(body)) as T;
  } catch {
    throw new NotJson(`${url}: the answer is not JSON`);
  }
}

export const libraryGet = <T>(client: LibraryClient, path: string, shown?: string): Promise<T> => sendJson<T>(client, path, { shown });

export const libraryDelete = <T>(client: LibraryClient, path: string, shown?: string): Promise<T> => sendJson<T>(client, path, { method: "DELETE", shown });

export const libraryBytes = async (client: LibraryClient, path: string): Promise<Buffer> => Buffer.from((await send(client, path, {}, client.timeoutMs ?? DOWNLOAD_TIMEOUT_MS)).body);

export const libraryPost = <T>(client: LibraryClient, path: string, body: unknown): Promise<T> =>
  sendJson<T>(client, path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

// Whether the library has a file at `path`: 200 is yes, 404 no, any other refusal a LibraryError.
export async function libraryHas(client: LibraryClient, path: string): Promise<boolean> {
  try {
    await send(client, path, { method: "HEAD" });
    return true;
  } catch (e) {
    if (e instanceof LibraryError && e.status === 404) return false;
    throw e;
  }
}

// Multipart form data; fetch sets its content type with the boundary.
export const libraryPostForm = <T>(client: LibraryClient, path: string, form: FormData): Promise<T> => sendJson<T>(client, path, { method: "POST", body: form });
