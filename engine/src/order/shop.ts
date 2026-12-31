// The calls to the Brickineer shop. Every answer is read by the contract before anything uses it, and every failure is one sentence that names the way on.
import { LibraryError, libraryDelete, libraryGet, libraryPost, libraryPostForm, NotJson } from "../library/client.ts";
import type { LibraryClient } from "../library/client.ts";
import { parseShopCheck, parseShopCheckRequest, parseShopCountries, parseShopSent, parseShopStatus } from "../library/contract.ts";
import type { ShopCheck, ShopLine, ShopSent, ShopStatus } from "../library/contract.ts";
import { sleep } from "../library/retry.ts";
import type { OrderRecord } from "./orders.ts";
import type { DrawOrder } from "./pictures.ts";

const LONG_MS = 5 * 60_000; // of a check and of an order, for which the shop may look every part up
const AGAIN_MS = 5000; // before a line the shop could not answer is asked for once more

export interface Shop {
  client: LibraryClient; // its site comes from settings.local.json alone, never from a workspace
  say: (line: string) => void;
  now: () => Date;
  draw: DrawOrder;
}

export class ShopError extends Error {}

const UNAVAILABLE = "The shop cannot answer at the moment; try again later.";
const UNREADABLE = "The shop's answer cannot be read; update Brickineer.";

const named = ({ part, colour }: ShopLine): string => `${part} in colour ${colour}`;

// Why nothing can be ordered to a country, null where it can. `models`: whose missing parts the family can have as a file instead.
function closedFor(countries: string[], country: string, models: string): string | null {
  const instead = `brickineer shortfall ${models} lists the missing parts to buy elsewhere.`;
  if (countries.length === 0) return `The Brickineer shop is closed at the moment. ${instead}`;
  return countries.includes(country) ? null : `The Brickineer shop does not deliver to ${country}. It delivers to ${countries.join(", ")}. ${instead}`;
}

// A failed call as a sentence.
function told(e: unknown, country: string, models: string): ShopError {
  if (e instanceof NotJson) return new ShopError(UNREADABLE);
  if (!(e instanceof LibraryError) || e.status >= 500) return new ShopError(UNAVAILABLE);
  if (e.status === 429) {
    const minutes = e.retryAfter === null ? null : Math.max(1, Math.ceil(e.retryAfter / 60));
    return new ShopError(`Too many requests; try again ${minutes === null ? "later" : `in ${minutes} minute${minutes === 1 ? "" : "s"}`}.`);
  }
  const countries = e.status === 409 ? parseShopCountries(JSON.stringify(e.body)) : "";
  const closed = typeof countries === "string" ? null : closedFor(countries, country, models);
  return new ShopError(closed ?? `The shop refused this: ${e.status}${e.detail ? ` ${e.detail}` : ""}`);
}

function readBy<T extends object>(read: (raw: string) => T | string, answer: unknown): T {
  const value = read(JSON.stringify(answer));
  if (typeof value === "string") throw new ShopError(UNREADABLE);
  return value;
}

// The countries the shop delivers to at the moment, null where the site has no shop.
async function countriesOf({ client }: Shop, country: string, models: string): Promise<string[] | null> {
  const answer = await libraryGet(client, "/api/shop").catch((e: unknown) => {
    if (e instanceof LibraryError && e.status === 404) return null;
    throw told(e, country, models);
  });
  return answer === null ? null : readBy(parseShopCountries, answer);
}

// Ends where the shop delivers nothing to the country at the moment. A site without a shop is one that is closed.
export async function requireOpen(shop: Shop, country: string, models: string): Promise<void> {
  const closed = closedFor(await countriesOf(shop, country, models) ?? [], country, models);
  if (closed !== null) throw new ShopError(closed);
}

export const sayChecking = ({ say }: Shop, parts: string[]): void => {
  const kinds = new Set(parts).size;
  say(`Checking ${kinds} kind${kinds === 1 ? "" : "s"} of parts with the shop; this can take some minutes.`);
};

// Whether the shop has these lines; where it could not answer for one of them, the list is asked for once more, and what is still without an answer is named in the error. Only numbers, colours and counts are sent.
export async function checkLines({ client }: Shop, country: string, lines: ShopLine[], models: string): Promise<ShopCheck> {
  const request = { country, lines: lines.map(({ part, colour, count }) => ({ part, colour, count })) };
  const wrong = parseShopCheckRequest(JSON.stringify(request));
  if (typeof wrong === "string") throw new Error(`the list cannot be checked: ${wrong}`);
  const once = async (): Promise<ShopCheck> => {
    const answer = await libraryPost({ ...client, timeoutMs: LONG_MS }, "/api/shop/check", request).catch((e: unknown) => {
      throw told(e, country, models);
    });
    return readBy((raw) => parseShopCheck(raw, lines), answer);
  };
  const waiting = (c: ShopCheck): ShopLine[] => c.lines.flatMap((l, i) => (!l.available && l.reason === "try_again" ? [lines[i]] : []));
  let check = await once();
  if (waiting(check).length === 0) return check;
  await (client.sleep ?? sleep)(AGAIN_MS);
  check = await once();
  const unanswered = waiting(check).map(named);
  if (unanswered.length > 0) throw new ShopError(`The shop cannot answer for ${new Intl.ListFormat("en-GB").format(unanswered)} at the moment; try again later.`);
  return check;
}

// Sends an order once. `command` is the one that sends it, for the case that the answer is lost.
export async function postOrder({ client }: Shop, form: FormData, lines: ShopLine[], country: string, models: string, command: string): Promise<ShopSent & { code: string }> {
  const answer = await libraryPostForm({ ...client, timeoutMs: LONG_MS }, "/api/shop/orders", form).catch((e: unknown) => {
    if (e instanceof LibraryError && e.status === 409) {
      const check = parseShopCheck(JSON.stringify((e.body as { check?: unknown } | null)?.check ?? null), lines);
      const lacking = typeof check === "string" ? [] : check.lines.flatMap((l, i) => (l.available ? [] : [`${named(lines[i])}: ${l.reason}${l.stock === undefined ? "" : `, ${l.stock} there`}`]));
      if (lacking.length > 0) throw new ShopError(`The shop no longer has every part of this order (${lacking.join("; ")}). Nothing was ordered; prepare the order anew.`);
    }
    if (e instanceof LibraryError || e instanceof NotJson) throw told(e, country, models);
    throw new ShopError(`The shop's answer did not arrive. ${command} may be given again: a link the shop has made meanwhile, which nobody has, ends unpaid after 24 hours.`);
  });
  return readBy((raw) => parseShopSent(raw, client.site), answer);
}

export const linkOf = ({ client }: Shop, { code }: OrderRecord): string => `${new URL(client.site).origin}/shop/order/${code}`;

const orderPath = (code: string): string => `/api/shop/orders/${code}`;
const shownAs = ({ n }: OrderRecord): string => orderPath(`order-${n}`); // in place of the code, which no message holds

// What a 404 for an order means: null, which is that the shop does not know it, where the site has a shop; without one nothing is known of the order.
async function unknownTo(shop: Shop, order: OrderRecord): Promise<null> {
  if (await countriesOf(shop, order.country, order.models.join(" ")) === null) throw new ShopError(UNAVAILABLE);
  return null;
}

// How an order stands, null where the shop does not know it.
export async function statusOf(shop: Shop, order: OrderRecord): Promise<ShopStatus | null> {
  const answer = await libraryGet(shop.client, `${orderPath(order.code)}/state`, `${shownAs(order)}/state`).catch((e: unknown) => {
    if (e instanceof LibraryError && e.status === 404) return unknownTo(shop, order);
    throw told(e, order.country, order.models.join(" "));
  });
  return answer === null ? null : readBy(parseShopStatus, answer);
}

// Gives up the link of an open order: how it stands now, null where the shop does not know it, or the shop's sentence where it is being paid or is paid.
export async function giveUp(shop: Shop, order: OrderRecord): Promise<ShopStatus | null | { refused: string }> {
  const answer = await libraryDelete(shop.client, orderPath(order.code), shownAs(order)).catch((e: unknown) => {
    if (e instanceof LibraryError && e.status === 404) return unknownTo(shop, order);
    if (e instanceof LibraryError && e.status === 409) return { refused: e.detail };
    throw told(e, order.country, order.models.join(" "));
  });
  if (answer === null || (typeof answer === "object" && "refused" in answer)) return answer as null | { refused: string };
  return readBy(parseShopStatus, answer);
}
