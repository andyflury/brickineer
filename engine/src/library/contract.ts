// What an app and the library agree on: ids, the limits and the form of what is sent, and the form of the answers. Imports nothing at run time, so either side can take this file alone.

// Lowercase letters, digits and -, starting with a letter or digit.
export const ID = /^[a-z0-9][a-z0-9-]*$/;

// A shared model's id as it is sent.
export const MODEL_ID = /^[a-z0-9][a-z0-9-]{2,47}$/;
const VERSION = /^\d+\.\d+\.\d+$/;
export const SHARED_LICENCE = "CC BY-SA 4.0"; // of the models families share
const SHARE_KEY = /^[A-Za-z0-9_-]{22,64}$/;
const MAX_VERSION_NOTE = 500; // characters

// A part's id.
export const PART_ID = /^[a-z0-9][a-z0-9_-]{0,47}$/;

export const MAX_FILE = 10 * 1024 * 1024; // bytes per file
export const MAX_TOTAL = 25 * 1024 * 1024; // bytes of all files together

// The LDraw file an imported model's model.ts reads, which travels beside it.
export const IMPORTED_SOURCE = "source.mpd";

// Whether `v` is text of 1 to `max` characters that the database can hold: none of them U+0000.
export const text = (v: unknown, max: number): v is string => typeof v === "string" && v.trim() !== "" && v.length <= max && !v.includes("\0");

export interface Translation {
  language: string;
  id: string;
}

// The id without its language suffix, which every translation of a model shares.
export const familyOf = (id: string): string => id.replace(/-(de|en)$/, "");

export interface BomLine {
  id: string; // BrickLink ID
  name: string; // in the model's language
  count: number; // all colours together
}

export interface ModelSummary {
  id: string;
  title: string;
  description: string;
  language: string;
  difficulty: string;
  parts: number;
  steps: number;
  functions: string[];
  author: string;
  status: "published" | "showcase";
  built: boolean;
  appVersion: string;
  licence: string;
  createdAt: string;
  updatedAt: string;
  downloads: number;
  picture: string;
  viewer: string;
  mpd: string;
  source: string;
  concept: string | null;
  translations: Translation[]; // the same model in other languages
  example: boolean; // a maintainers' example baked into the site, whose viewer is same-origin; a submission's viewer runs sandboxed
}

export interface ModelLink {
  id: string;
  title: string;
}

export interface VersionInfo {
  version: number;
  createdAt: string;
  note: string | null;
  appVersion: string;
}

export interface ModelDetail extends ModelSummary {
  bom: BomLine[];
  version: number; // the current version
  versions: VersionInfo[]; // the accepted versions, newest first, at least one
  remixOf: ModelLink | null; // the public model this one adapts
  remixes: ModelLink[]; // public models that adapt this one, oldest first
}

// A model's library entry as baked from its folder: its model.json without status and translations.
export interface LibraryEntry {
  id: string;
  title: string;
  description: string;
  language: "de" | "en";
  difficulty: "small" | "medium" | "large";
  parts: number;
  steps: number;
  functions: string[];
  author: string;
  built: boolean;
  appVersion: string;
  licence: string;
  concept: boolean;
  bom: BomLine[];
  catalogSnapshot: number | null; // the library's catalog snapshot the model was checked against
}

// The metadata of a submission: its library entry plus provenance and contact.
export interface SubmissionMeta extends LibraryEntry {
  contact?: string; // never public
  sourceUrl?: string; // where an imported model came from
  remixOf?: string; // the library model this one was fetched from
  shareKey?: string; // the submitter's secret for this model; stored only as its SHA-256
  versionNote?: string; // what changed since the previous version
}

const count = (v: unknown, max: number): v is number => Number.isInteger(v) && (v as number) > 0 && (v as number) <= max;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

// The JSON object in `raw`, or what is wrong with it; `name` is what the sentence calls it.
function jsonObject(raw: string, name: string): Record<string, unknown> | string {
  try {
    const value: unknown = JSON.parse(raw);
    return isObject(value) ? value : `${name} must be a JSON object`;
  } catch {
    return `${name} is not JSON`;
  }
}

// The metadata, or what is wrong with it. A status in it is ignored: every submission starts as proposed.
export function parseMeta(raw: string): SubmissionMeta | string {
  const m = jsonObject(raw, "metadata");
  if (typeof m === "string") return m;
  if (typeof m.id !== "string" || !MODEL_ID.test(m.id)) return "id must be 3 to 48 lowercase letters, digits and -, starting with a letter or digit";
  if (`${m.id}.mpd` === IMPORTED_SOURCE) return "id source is reserved";
  if (!text(m.title, 80)) return "title must be 1 to 80 characters";
  if (!text(m.description, 1000)) return "description must be 1 to 1000 characters";
  if (m.language !== "de" && m.language !== "en") return "language must be de or en";
  if (m.difficulty !== "small" && m.difficulty !== "medium" && m.difficulty !== "large") return "difficulty must be small, medium or large";
  if (!count(m.parts, 100000) || !count(m.steps, 100000)) return "parts and steps must be positive whole numbers";
  if (!Array.isArray(m.functions) || m.functions.length > 12 || !m.functions.every((f) => text(f, 80))) return "functions must be at most 12 texts of at most 80 characters";
  if (!text(m.author, 60)) return "author must be a display name of 1 to 60 characters";
  if (typeof m.built !== "boolean" || typeof m.concept !== "boolean") return "built and concept must be true or false";
  if (typeof m.appVersion !== "string" || !VERSION.test(m.appVersion)) return "appVersion must be major.minor.patch";
  if (m.licence !== SHARED_LICENCE) return `licence must be ${SHARED_LICENCE}`;
  if (!Array.isArray(m.bom) || m.bom.length === 0 || m.bom.length > 2000) return "bom must list 1 to 2000 part lines";
  for (const l of m.bom as Record<string, unknown>[]) {
    if (typeof l !== "object" || l === null || !text(l.id, 40) || !text(l.name, 200) || !count(l.count, 100000)) return "each bom line needs id, name and a positive count";
  }
  if (m.catalogSnapshot !== undefined && m.catalogSnapshot !== null && !count(m.catalogSnapshot, 999999999)) return "catalogSnapshot must be a catalog snapshot version";
  if (m.contact !== undefined && !text(m.contact, 200)) return "contact must be at most 200 characters";
  if (m.sourceUrl !== undefined && !(text(m.sourceUrl, 500) && /^https:\/\//.test(m.sourceUrl))) return "sourceUrl must be an https URL";
  if (m.remixOf !== undefined && !(typeof m.remixOf === "string" && ID.test(m.remixOf) && m.remixOf.length <= 60)) return "remixOf must be a library model id";
  if (m.shareKey !== undefined && !(typeof m.shareKey === "string" && SHARE_KEY.test(m.shareKey))) return "shareKey must be 22 to 64 letters, digits, - and _";
  if (m.versionNote !== undefined && !text(m.versionNote, MAX_VERSION_NOTE)) return `versionNote must be 1 to ${MAX_VERSION_NOTE} characters`;
  const meta: SubmissionMeta = {
    id: m.id, title: m.title.trim(), description: m.description.trim(), language: m.language, difficulty: m.difficulty, parts: m.parts, steps: m.steps,
    functions: m.functions as string[], author: m.author.trim(), built: m.built, appVersion: m.appVersion, licence: SHARED_LICENCE, concept: m.concept,
    bom: (m.bom as BomLine[]).map(({ id, name, count: n }) => ({ id, name, count: n })),
    catalogSnapshot: typeof m.catalogSnapshot === "number" ? m.catalogSnapshot : null,
  };
  if (m.contact !== undefined) meta.contact = m.contact.trim();
  if (m.sourceUrl !== undefined) meta.sourceUrl = m.sourceUrl;
  if (m.remixOf !== undefined) meta.remixOf = m.remixOf;
  if (m.shareKey !== undefined) meta.shareKey = m.shareKey;
  if (m.versionNote !== undefined) meta.versionNote = m.versionNote.trim();
  return meta;
}

export type By = "person" | "agent";

// A published snapshot as /api/catalog/latest and /api/wiki/latest describe it.
export interface SnapshotInfo {
  version: number;
  url: string;
  createdAt: string;
}
export interface CatalogInfo extends SnapshotInfo {
  partCount: number;
}

// The JSON of a catalog snapshot, every accepted part sorted by id.
export interface CatalogSnapshot {
  version: number;
  createdAt: string;
  licence: string;
  parts: { id: string; revision: number; name: string; nameDe: string | null; by: By; data: Record<string, unknown> }[];
}

// A catalog snapshot's geometry file: the LDraw and LDCad files its parts need, gzipped JSON.
export const geometryKey = (version: number): string => `catalog/geometry/${version}.json.gz`;
export const geometryUrl = (version: number): string => `/api/${geometryKey(version)}`;

// The facts of a catalog snapshot's parts as JSON, and all their pictures as WebP one after the other, each asked for by its place in bytes. Installed apps ask for both addresses, so neither changes.
export const partsKey = (version: number): string => `catalog/parts/${version}.json`;
export const picturesKey = (version: number): string => `catalog/parts/${version}.pictures`;
export const partsUrl = (version: number): string => `/api/${partsKey(version)}`;
export const pictureUrl = (version: number, [offset, length]: readonly [number, number]): string => `/api/catalog/parts/${version}/${offset}-${length}.webp`;

// The fields of the facts that an installed app reads: the sheets of small pictures and whose picture each cell is. That of parts[i] is cell i, counted over all sheets, row by row.
export interface PartSheets {
  version: number;
  sheets: { cols: number; rows: number; at: [offset: number, length: number][] };
  parts: { id: string; picture?: [offset: number, length: number] }[]; // a part without `picture` has an empty cell
}

// The most the Brickineer shop takes in one list or order.
export const SHOP_LIMITS = {
  lines: 500,
  count: 9999, // pieces a line
  title: 80, // characters
  bags: 100,
  notIncluded: 500, // entries
  order: 256 * 1024, // bytes of an order's JSON
} as const;

// The three pictures sent with an order: `side` is the most pixels a side has, `bytes` the most a file has. `parts` is one sheet of the lines' pictures, row by row: cell i, `cell` pixels square, belongs to line i.
export const SHOP_PICTURES = {
  picture: { type: "image/webp", side: 1600, bytes: 1024 * 1024 },
  small: { type: "image/png", side: 480, bytes: 200 * 1024 },
  parts: { type: "image/webp", columns: 8, cell: 96, bytes: 1024 * 1024 },
} as const;

export interface ShopLine {
  part: string; // by PART_ID
  colour: number; // LDraw's code
  count: number;
}

// What the shop is asked before an order: whether it has these parts, and what they cost.
export interface ShopCheckRequest {
  country: string; // two capital letters
  lines: ShopLine[];
}

// Why a line is not available.
export const SHOP_REASONS = ["not_sold", "not_in_this_colour", "out_of_stock", "electric", "unknown_part", "try_again"] as const;
export type ShopReason = (typeof SHOP_REASONS)[number];

export type ShopCheckLine =
  | { available: true; price?: number } // for the whole line
  | { available: false; reason: ShopReason; stock?: number }; // `stock`, the pieces there are, with out_of_stock alone

// The answer to a ShopCheckRequest: line i answers its line i. `total` and every `price` are there where every line is available, and none of them where one is not.
export interface ShopCheck {
  currency: string; // three capital letters; prices are in its smallest unit
  lines: ShopCheckLine[];
  total?: number; // everything the parent pays
}

export interface ShopOrderLine extends ShopLine {
  bags?: { bag: number; count: number }[]; // how the line's pieces are spread over the numbered bags
}

export interface ShopOrder {
  country: string; // two capital letters
  title: string;
  language: "de" | "en";
  lines: ShopOrderLine[];
  notIncluded: { part: string; count: number }[]; // what the model needs and the order leaves out
}

export const SHOP_STATES = ["open", "paid", "shipped", "closed"] as const;
export type ShopOrderState = (typeof SHOP_STATES)[number];

// The end of an order's link, which lets whoever has it see the order.
export const SHOP_CODE = /^[A-Za-z0-9_-]{22,64}$/;

// The answer to an order that was taken.
export interface ShopSent {
  link: string;
  expiresAt: string; // ISO, when the link ends unpaid
}

// How an order stands.
export interface ShopStatus {
  state: ShopOrderState;
  expiresAt: string; // ISO
}

const COUNTRY = /^[A-Z]{2}$/;
const CURRENCY = /^[A-Z]{3}$/;
const MOMENT = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/;
const CONTROL = /\p{Cc}/u;

const whole = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const only = (o: Record<string, unknown>, fields: string[]): boolean => Object.keys(o).every((key) => fields.includes(key));

// The lines of a request, each read by `read`, or what is wrong with the first bad one.
function shopLines<L>(v: unknown, read: (line: unknown, name: string) => L | string): L[] | string {
  if (!Array.isArray(v) || v.length === 0 || v.length > SHOP_LIMITS.lines) return `lines must list 1 to ${SHOP_LIMITS.lines} lines`;
  const lines: L[] = [];
  for (const [i, value] of v.entries()) {
    const line = read(value, `line ${i + 1}`);
    if (typeof line === "string") return line;
    lines.push(line);
  }
  return lines;
}

function shopLine(v: unknown, name: string, more: string[] = []): ShopLine | string {
  if (!isObject(v)) return `${name} must be an object`;
  const fields = ["part", "colour", "count", ...more];
  if (!only(v, fields)) return `${name} may hold only ${fields.join(", ")}`;
  if (typeof v.part !== "string" || !PART_ID.test(v.part)) return `${name} needs a part id`;
  if (!whole(v.colour)) return `${name} needs an LDraw colour code, a whole number of at least 0`;
  if (!count(v.count, SHOP_LIMITS.count)) return `${name} needs a count of 1 to ${SHOP_LIMITS.count}`;
  return { part: v.part, colour: v.colour, count: v.count };
}

function shopOrderLine(v: unknown, name: string): ShopOrderLine | string {
  const line = shopLine(v, name, ["bags"]);
  if (typeof line === "string") return line;
  const { bags } = v as { bags?: unknown };
  if (bags === undefined) return line;
  if (!Array.isArray(bags)) return `${name} needs bags as a list`;
  const read: { bag: number; count: number }[] = [];
  for (const b of bags as unknown[]) {
    if (!isObject(b) || !only(b, ["bag", "count"]) || !count(b.bag, SHOP_LIMITS.bags) || !count(b.count, SHOP_LIMITS.count)) return `each bag of ${name} needs a number of 1 to ${SHOP_LIMITS.bags} and a positive count, and nothing else`;
    read.push({ bag: b.bag, count: b.count });
  }
  if (new Set(read.map((b) => b.bag)).size !== read.length) return `${name} names a bag twice`;
  if (read.reduce((sum, b) => sum + b.count, 0) !== line.count) return `the bags of ${name} must add up to its count`;
  return { ...line, bags: read };
}

// The request for a check, or what is wrong with it. A field it does not know is refused.
export function parseShopCheckRequest(raw: string): ShopCheckRequest | string {
  const r = jsonObject(raw, "the request");
  if (typeof r === "string") return r;
  if (!only(r, ["country", "lines"])) return "the request may hold only country, lines";
  if (typeof r.country !== "string" || !COUNTRY.test(r.country)) return "country must be two capital letters";
  const lines = shopLines(r.lines, (line, name) => shopLine(line, name));
  return typeof lines === "string" ? lines : { country: r.country, lines };
}

// The order, or what is wrong with it. A field it does not know is refused.
export function parseShopOrder(raw: string): ShopOrder | string {
  if (new TextEncoder().encode(raw).length > SHOP_LIMITS.order) return `the order must be at most ${SHOP_LIMITS.order / 1024} KB`;
  const o = jsonObject(raw, "the order");
  if (typeof o === "string") return o;
  if (!only(o, ["country", "title", "language", "lines", "notIncluded"])) return "the order may hold only country, title, language, lines, notIncluded";
  if (typeof o.country !== "string" || !COUNTRY.test(o.country)) return "country must be two capital letters";
  if (!text(o.title, SHOP_LIMITS.title) || CONTROL.test(o.title)) return `title must be 1 to ${SHOP_LIMITS.title} characters without control characters`;
  if (o.language !== "de" && o.language !== "en") return "language must be de or en";
  const lines = shopLines(o.lines, shopOrderLine);
  if (typeof lines === "string") return lines;
  if (new Set(lines.map((l) => `${l.part}:${l.colour}`)).size !== lines.length) return "a part in one colour must stand on one line only";
  if (lines.some((l) => (l.bags === undefined) !== (lines[0].bags === undefined))) return "every line must have bags, or none";
  const bags = new Set(lines.flatMap((l) => l.bags ?? []).map((b) => b.bag));
  if (Math.max(0, ...bags) !== bags.size) return "bags must be numbered from 1 without a gap";
  if (!Array.isArray(o.notIncluded) || o.notIncluded.length > SHOP_LIMITS.notIncluded) return `notIncluded must list at most ${SHOP_LIMITS.notIncluded} parts`;
  const notIncluded: ShopOrder["notIncluded"] = [];
  for (const n of o.notIncluded as unknown[]) {
    if (!isObject(n) || !only(n, ["part", "count"]) || typeof n.part !== "string" || !PART_ID.test(n.part) || !count(n.count, SHOP_LIMITS.count)) return `each entry of notIncluded needs a part id and a count of 1 to ${SHOP_LIMITS.count}, and nothing else`;
    notIncluded.push({ part: n.part, count: n.count });
  }
  return { country: o.country, title: o.title.trim(), language: o.language, lines, notIncluded };
}

// The shop's answer to a check of `lines`, or what is wrong with it. A field it does not know is left out.
export function parseShopCheck(raw: string, lines: readonly ShopLine[]): ShopCheck | string {
  const c = jsonObject(raw, "the check");
  if (typeof c === "string") return c;
  if (typeof c.currency !== "string" || !CURRENCY.test(c.currency)) return "currency must be three capital letters";
  if (!Array.isArray(c.lines) || c.lines.length !== lines.length) return "the check must answer each line asked for";
  const complete = c.lines.every((l) => isObject(l) && l.available === true);
  const answers: ShopCheckLine[] = [];
  for (const [i, l] of (c.lines as unknown[]).entries()) {
    const name = `line ${i + 1}`;
    if (!isObject(l) || typeof l.available !== "boolean") return `${name} must say whether it is available`;
    if (complete && !whole(l.price)) return `${name} needs a price, a whole number of at least 0`;
    if (!complete && l.price !== undefined) return `${name} has a price, though not every line is available`;
    if (l.stock !== undefined && (l.available || l.reason !== "out_of_stock" || !whole(l.stock))) return `${name} may have a stock, a whole number of at least 0, with out_of_stock alone`;
    if (l.available) {
      answers.push(complete ? { available: true, price: l.price as number } : { available: true });
      continue;
    }
    const reason = SHOP_REASONS.find((r) => r === l.reason);
    if (reason === undefined) return `${name} needs a reason, one of ${SHOP_REASONS.join(", ")}`;
    answers.push(l.stock === undefined ? { available: false, reason } : { available: false, reason, stock: l.stock as number });
  }
  if (!complete) return c.total === undefined ? { currency: c.currency, lines: answers } : "the check has a total, though not every line is available";
  return whole(c.total) ? { currency: c.currency, lines: answers, total: c.total } : "the check needs a total, a whole number of at least 0";
}

const isMoment = (v: unknown): v is string => typeof v === "string" && MOMENT.test(v) && !Number.isNaN(Date.parse(v));

// The countries the shop delivers to at the moment, none while it is closed, or what is wrong with the answer. A field it does not know is left out, here and in the two below.
export function parseShopCountries(raw: string): string[] | string {
  const c = jsonObject(raw, "the answer");
  if (typeof c === "string") return c;
  if (!Array.isArray(c.countries) || !c.countries.every((x): x is string => typeof x === "string" && COUNTRY.test(x))) return "countries must list codes of two capital letters";
  return c.countries;
}

// The link of an order that the shop at `site` took, or what is wrong with the answer. A link to anywhere but an order at that site is refused.
export function parseShopSent(raw: string, site: string): (ShopSent & { code: string }) | string {
  const s = jsonObject(raw, "the answer");
  if (typeof s === "string") return s;
  const start = `${new URL(site).origin}/shop/order/`;
  if (typeof s.link !== "string" || !s.link.startsWith(start) || !SHOP_CODE.test(s.link.slice(start.length))) return "link must lead to an order of the shop that was asked";
  if (!isMoment(s.expiresAt)) return "expiresAt must be a date with its time";
  return { link: s.link, expiresAt: s.expiresAt, code: s.link.slice(start.length) };
}

// How an order stands, or what is wrong with the answer.
export function parseShopStatus(raw: string): ShopStatus | string {
  const s = jsonObject(raw, "the answer");
  if (typeof s === "string") return s;
  const state = SHOP_STATES.find((x) => x === s.state);
  if (state === undefined) return `state must be one of ${SHOP_STATES.join(", ")}`;
  return isMoment(s.expiresAt) ? { state, expiresAt: s.expiresAt } : "expiresAt must be a date with its time";
}
