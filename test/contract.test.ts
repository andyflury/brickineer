// What an app and the library agree on: that either side can take its module alone, and what is refused in a submission's metadata, in a list or an order for the shop and in the shop's answer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseMeta, parseShopCheck, parseShopCheckRequest, parseShopCountries, parseShopOrder, parseShopSent, parseShopStatus, partsKey, partsUrl, picturesKey, pictureUrl, SHOP_LIMITS, SHOP_PICTURES, SHOP_REASONS, SHOP_STATES } from "../engine/src/library/contract.ts";
import type { ShopCheck, ShopCheckRequest, ShopLine, ShopOrder, SubmissionMeta } from "../engine/src/library/contract.ts";
import { APP } from "../engine/src/paths.ts";

const META: SubmissionMeta = {
  id: "tractor", title: "Tractor", description: "It's a model.", language: "en", difficulty: "small", parts: 120, steps: 20, functions: ["Turns"],
  author: "The Muster family", built: false, appVersion: "0.0.0", licence: "CC BY-SA 4.0", concept: false,
  bom: [{ id: "3647", name: "Gear", count: 4 }], catalogSnapshot: 1,
};
const parsed = (over: Record<string, unknown> = {}): SubmissionMeta | string => parseMeta(JSON.stringify({ ...META, ...over }));

test("the module imports types alone", () => {
  const source = readFileSync(join(APP, "engine/src/library/contract.ts"), "utf8");
  const loads = source.match(/^\s*(?:import|export)\b[^;]*?\bfrom\s*["'].*|^\s*import\s*["'].*|\bimport\(.*|\brequire\(.*/gm) ?? [];
  assert.deepEqual(loads.filter((line) => !/^\s*(?:import|export) type\b/.test(line)), []);
});

test("the addresses that installed apps ask for part pictures stay as they are", () => {
  assert.deepEqual([partsUrl(11), pictureUrl(11, [605998, 672622])], ["/api/catalog/parts/11.json", "/api/catalog/parts/11/605998-672622.webp"]);
  assert.deepEqual([partsKey(11), picturesKey(11)], ["catalog/parts/11.json", "catalog/parts/11.pictures"]);
});

test("metadata the library takes comes back trimmed, without a status and without fields it does not know", () => {
  assert.deepEqual(parsed(), META);
  assert.deepEqual(parsed({ title: " Tractor ", status: "showcase", other: 1 }), META);
  const more = { contact: "parent@example.com", sourceUrl: "https://example.com/a", remixOf: "crane", shareKey: "k".repeat(22), versionNote: "Stronger" };
  assert.deepEqual(parsed(more), { ...META, ...more });
  assert.deepEqual(parsed({ catalogSnapshot: undefined }), { ...META, catalogSnapshot: null });
});

test("metadata the library refuses is refused with the reason", () => {
  assert.equal(parseMeta("not json"), "metadata is not JSON");
  assert.equal(parseMeta("[]"), "metadata must be a JSON object");
  const cases: [Record<string, unknown>, RegExp][] = [
    [{ id: "A b" }, /^id must/], [{ id: "ab" }, /^id must/], [{ id: "source" }, /id source is reserved/], [{ language: "fr" }, /^language/], [{ parts: -1 }, /^parts/],
    [{ licence: "MIT" }, /^licence/], [{ bom: [] }, /^bom/], [{ sourceUrl: "http://example.com" }, /^sourceUrl/], [{ catalogSnapshot: 0 }, /^catalogSnapshot/], [{ catalogSnapshot: "3" }, /^catalogSnapshot/],
    [{ title: "x".repeat(81) }, /^title/], [{ description: "x".repeat(1001) }, /^description/], [{ author: "x".repeat(61) }, /^author/],
    [{ functions: Array.from({ length: 13 }, () => "f") }, /^functions/], [{ functions: ["x".repeat(81)] }, /^functions/], [{ contact: "x".repeat(201) }, /^contact/],
    [{ versionNote: "x".repeat(501) }, /^versionNote/], [{ remixOf: "Bad Id" }, /^remixOf/], [{ appVersion: "1.0" }, /^appVersion/], [{ built: "yes" }, /^built/],
    [{ bom: [{ id: "3647", name: "Gear", count: 0 }] }, /bom line/], [{ difficulty: "huge" }, /^difficulty/], [{ steps: 1.5 }, /steps/],
  ];
  for (const [over, message] of cases) {
    const why = parsed(over);
    assert.ok(typeof why === "string", `${JSON.stringify(over)} is taken`);
    assert.match(why, message);
  }
});

const LINES: ShopLine[] = [{ part: "3647", colour: 71, count: 4 }, { part: "32524", colour: 0, count: 2 }];
const REQUEST: ShopCheckRequest = { country: "CH", lines: LINES };
const ORDER: ShopOrder = { country: "CH", title: "Tractor", language: "en", lines: LINES, notIncluded: [{ part: "6127", count: 1 }] };
const kinds = (n: number): ShopLine[] => Array.from({ length: n }, (_, colour) => ({ part: "3647", colour, count: 1 }));
const refused = (answer: unknown, message: RegExp, what: unknown): void => {
  assert.ok(typeof answer === "string", `${JSON.stringify(what).slice(0, 200)} is taken`);
  assert.match(answer, message);
};

test("the shop's limits stay as app and shop agreed on them", () => {
  assert.deepEqual(SHOP_LIMITS, { lines: 500, count: 9999, title: 80, bags: 100, notIncluded: 500, order: 262144 });
  assert.deepEqual(SHOP_PICTURES, {
    picture: { type: "image/webp", side: 1600, bytes: 1048576 }, small: { type: "image/png", side: 480, bytes: 204800 }, parts: { type: "image/webp", columns: 8, cell: 96, bytes: 1048576 },
  });
});

test("a request for a check is taken up to its limits and refused beyond them", () => {
  const parse = (over: Record<string, unknown>): unknown => parseShopCheckRequest(JSON.stringify({ ...REQUEST, ...over }));
  const line = (over: Record<string, unknown>): Record<string, unknown> => ({ lines: [LINES[1], { ...LINES[0], ...over }] });
  assert.deepEqual(parse({}), REQUEST);
  for (const over of [{ lines: kinds(500) }, line({ count: 9999 }), line({ count: 1 }), line({ colour: 0 }), line({ part: "x".repeat(48) })]) assert.deepEqual(parse(over), { ...REQUEST, ...over });
  assert.equal(parseShopCheckRequest("not json"), "the request is not JSON");
  assert.equal(parseShopCheckRequest("[]"), "the request must be a JSON object");
  const cases: [Record<string, unknown>, RegExp][] = [
    [{ country: "ch" }, /^country/], [{ country: "CHE" }, /^country/], [{ country: undefined }, /^country/], [{ title: "Tractor" }, /^the request may hold only/],
    [{ lines: undefined }, /^lines/], [{ lines: [] }, /^lines/], [{ lines: kinds(501) }, /^lines/], [{ lines: [null] }, /^line 1 must be an object/],
    [line({ count: 10000 }), /^line 2 needs a count/], [line({ count: 0 }), /^line 2 needs a count/], [line({ count: 1.5 }), /^line 2 needs a count/], [line({ count: "4" }), /^line 2 needs a count/],
    [line({ colour: -1 }), /^line 2 needs an LDraw colour/], [line({ colour: 1.5 }), /^line 2 needs an LDraw colour/], [line({ colour: "71" }), /^line 2 needs an LDraw colour/],
    [line({ part: "A b" }), /^line 2 needs a part/], [line({ part: "x".repeat(49) }), /^line 2 needs a part/], [line({ part: 3647 }), /^line 2 needs a part/],
    [line({ name: "Gear" }), /^line 2 may hold only/], [line({ bags: [{ bag: 1, count: 4 }] }), /^line 2 may hold only/],
  ];
  for (const [over, message] of cases) refused(parse(over), message, over);
});

test("an order is taken up to its limits and refused beyond them", () => {
  const parse = (over: Record<string, unknown>): unknown => parseShopOrder(JSON.stringify({ ...ORDER, ...over }));
  const entries = (n: number): ShopOrder["notIncluded"] => Array.from({ length: n }, () => ({ part: "6127", count: 1 }));
  assert.deepEqual(parse({}), ORDER);
  assert.deepEqual(parse({ title: " Tractor " }), ORDER);
  for (const over of [{ language: "de" }, { title: "x".repeat(80) }, { lines: kinds(500) }, { notIncluded: [] }, { notIncluded: entries(500) }, { notIncluded: [{ part: "6127", count: 9999 }] }]) assert.deepEqual(parse(over), { ...ORDER, ...over });
  assert.equal(parseShopOrder("not json"), "the order is not JSON");
  assert.equal(parseShopOrder("[]"), "the order must be a JSON object");
  const cases: [Record<string, unknown>, RegExp][] = [
    [{ country: "Switzerland" }, /^country/], [{ language: "fr" }, /^language/], [{ contact: "parent@example.com" }, /^the order may hold only/],
    [{ title: "x".repeat(81) }, /^title/], [{ title: " " }, /^title/], [{ title: "Trac\ntor" }, /^title/], [{ title: "Trac\x00tor" }, /^title/], [{ title: "Trac\x85tor" }, /^title/],
    [{ lines: [] }, /^lines/], [{ lines: kinds(501) }, /^lines/], [{ lines: [{ ...LINES[0], count: 10000 }] }, /^line 1 needs a count/], [{ lines: [{ ...LINES[0], name: "Gear" }] }, /^line 1 may hold only/],
    [{ notIncluded: undefined }, /^notIncluded/], [{ notIncluded: entries(501) }, /^notIncluded/], [{ notIncluded: [{ part: "6127", count: 0 }] }, /entry of notIncluded/],
    [{ notIncluded: [{ part: "6127", count: 10000 }] }, /entry of notIncluded/], [{ notIncluded: [{ part: "A b", count: 1 }] }, /entry of notIncluded/], [{ notIncluded: [{ part: "6127", count: 1, name: "Motor" }] }, /entry of notIncluded/],
  ];
  for (const [over, message] of cases) refused(parse(over), message, over);
});

test("an order's size counts in bytes", () => {
  const json = JSON.stringify(ORDER);
  assert.deepEqual(parseShopOrder(json + " ".repeat(262144 - json.length)), ORDER);
  refused(parseShopOrder(json + " ".repeat(262145 - json.length)), /at most 256 KB/, "one byte more");
  const wide = JSON.stringify({ ...ORDER, title: "ü" });
  refused(parseShopOrder(wide + " ".repeat(262144 - wide.length)), /at most 256 KB/, "a letter of two bytes");
});

test("a part in one colour stands on one line of an order", () => {
  const twice = [LINES[0], LINES[1], { ...LINES[0], count: 1 }];
  refused(parseShopOrder(JSON.stringify({ ...ORDER, lines: twice })), /^a part in one colour/, twice);
  const lines = [LINES[0], { ...LINES[0], colour: 0 }];
  assert.deepEqual(parseShopOrder(JSON.stringify({ ...ORDER, lines })), { ...ORDER, lines });
});

test("the bags of an order hold every piece once and number from 1 without a gap", () => {
  const parse = (...bags: unknown[]): unknown => parseShopOrder(JSON.stringify({ ...ORDER, lines: LINES.map((l, i) => ({ ...l, bags: bags[i] })) }));
  const good = [[{ bag: 2, count: 3 }, { bag: 1, count: 1 }], [{ bag: 3, count: 2 }]];
  assert.deepEqual(parse(...good), { ...ORDER, lines: LINES.map((l, i) => ({ ...l, bags: good[i] })) });
  const cases: [unknown[], RegExp][] = [
    [[[{ bag: 1, count: 4 }]], /^every line must have bags/], [[undefined, [{ bag: 1, count: 2 }]], /^every line must have bags/],
    [[[{ bag: 1, count: 3 }], [{ bag: 1, count: 2 }]], /^the bags of line 1 must add up/], [[[{ bag: 1, count: 5 }], [{ bag: 1, count: 2 }]], /^the bags of line 1 must add up/], [[[], []], /^the bags of line 1 must add up/],
    [[[{ bag: 1, count: 2 }, { bag: 1, count: 2 }], [{ bag: 1, count: 2 }]], /^line 1 names a bag twice/],
    [[[{ bag: 1, count: 4 }], [{ bag: 3, count: 2 }]], /without a gap/], [[[{ bag: 2, count: 4 }], [{ bag: 2, count: 2 }]], /without a gap/],
    [[[{ bag: 0, count: 4 }], [{ bag: 1, count: 2 }]], /^each bag of line 1/], [[[{ bag: 1, count: 4 }, { bag: 2, count: 0 }], [{ bag: 1, count: 2 }]], /^each bag of line 1/],
    [[[{ bag: 1, count: 4, step: 1 }], [{ bag: 1, count: 2 }]], /^each bag of line 1/], [[1, 1], /^line 1 needs bags as a list/], [[null, null], /^line 1 needs bags as a list/],
  ];
  for (const [bags, message] of cases) refused(parse(...bags), message, bags);
  const spread = (n: number): unknown => ({ ...ORDER, lines: [{ ...LINES[0], count: n, bags: Array.from({ length: n }, (_, i) => ({ bag: i + 1, count: 1 })) }] });
  assert.deepEqual(parseShopOrder(JSON.stringify(spread(100))), spread(100));
  refused(parseShopOrder(JSON.stringify(spread(101))), /^each bag of line 1/, "101 bags");
});

test("the shop's answer is taken with prices where every line is available, and without where one is not", () => {
  const parse = (answer: unknown): unknown => parseShopCheck(JSON.stringify(answer), LINES);
  const full: ShopCheck = { currency: "CHF", lines: [{ available: true, price: 40 }, { available: true, price: 0 }], total: 940 };
  assert.deepEqual(parse(full), full);
  assert.deepEqual(parse({ ...full, note: "x", lines: full.lines.map((l) => ({ ...l, note: "x" })) }), full);
  const short = (line: unknown): unknown => ({ currency: "CHF", lines: [{ available: true }, line] });
  for (const reason of SHOP_REASONS) assert.deepEqual(parse(short({ available: false, reason })), short({ available: false, reason }));
  assert.deepEqual(parse(short({ available: false, reason: "out_of_stock", stock: 1 })), short({ available: false, reason: "out_of_stock", stock: 1 }));
  assert.equal(parseShopCheck("not json", LINES), "the check is not JSON");
  assert.equal(parseShopCheck("[]", LINES), "the check must be a JSON object");
  const gap = { available: false, reason: "not_sold" };
  const cases: [unknown, RegExp][] = [
    [{ ...full, total: undefined }, /needs a total/], [{ ...full, total: 9.4 }, /needs a total/], [{ ...full, total: -1 }, /needs a total/],
    [{ ...full, lines: [{ available: true, price: 40 }, { available: true }] }, /^line 2 needs a price/], [{ ...full, lines: [{ available: true, price: 0.4 }, { available: true, price: 0 }] }, /^line 1 needs a price/],
    [{ ...full, lines: [{ available: true }, gap] }, /has a total/], [{ currency: "CHF", lines: [{ available: true, price: 40 }, gap] }, /^line 1 has a price/], [short({ ...gap, price: 40 }), /^line 2 has a price/],
    [{ ...full, currency: "chf" }, /^currency/], [{ ...full, currency: undefined }, /^currency/],
    [{ ...full, lines: [full.lines[0]] }, /each line asked for/], [{ ...full, lines: [...full.lines, full.lines[0]] }, /each line asked for/], [{ ...full, lines: undefined }, /each line asked for/],
    [short(null), /^line 2 must say/], [short({ reason: "not_sold" }), /^line 2 must say/], [short({ available: false }), /^line 2 needs a reason/], [short({ available: false, reason: "other" }), /^line 2 needs a reason/],
    [short({ ...gap, stock: 1 }), /^line 2 may have a stock/], [short({ available: false, reason: "out_of_stock", stock: -1 }), /^line 2 may have a stock/], [{ ...full, lines: [{ available: true, price: 40, stock: 3 }, full.lines[1]] }, /^line 1 may have a stock/],
  ];
  for (const [answer, message] of cases) refused(parse(answer), message, answer);
});

test("the countries, the link and the state the shop answers are taken in their form alone", () => {
  const own = (answer: unknown): string => JSON.stringify(answer);
  assert.deepEqual(parseShopCountries(own({ countries: ["CH", "DE"], note: 1 })), ["CH", "DE"]);
  assert.deepEqual(parseShopCountries(own({ countries: [] })), []);
  for (const bad of [{}, { countries: "CH" }, { countries: ["ch"] }, { countries: ["CH", 1] }]) refused(parseShopCountries(own(bad)), /^countries must/, bad);
  const [site, code, expiresAt] = ["https://shop.test", "aB3_-".repeat(9), "2026-12-30T10:00:00.000Z"];
  const sent = { link: `${site}/shop/order/${code}`, expiresAt };
  assert.deepEqual(parseShopSent(own({ ...sent, id: 7 }), site), { ...sent, code });
  assert.deepEqual(parseShopSent(own(sent), `${site}/`), { ...sent, code });
  for (const link of [undefined, code, `http://shop.test/shop/order/${code}`, `${site}.other.test/shop/order/${code}`, `${site}@other.test/shop/order/${code}`, `${sent.link}/`, `${sent.link}?x=1`, `${site}/shop/order/short`, `${site}/order/${code}`]) refused(parseShopSent(own({ ...sent, link }), site), /^link must/, String(link));
  for (const state of SHOP_STATES) assert.deepEqual(parseShopStatus(own({ state, expiresAt, more: 1 })), { state, expiresAt });
  for (const state of [undefined, "arrived", "PAID"]) refused(parseShopStatus(own({ state, expiresAt })), /^state must/, String(state));
  for (const moment of [undefined, "2026-12-30", "tomorrow", "2026-13-40T10:00:00Z", 5]) {
    refused(parseShopSent(own({ ...sent, expiresAt: moment }), site), /^expiresAt must/, String(moment));
    refused(parseShopStatus(own({ state: "open", expiresAt: moment })), /^expiresAt must/, String(moment));
  }
  for (const read of [parseShopCountries, parseShopStatus, (raw: string) => parseShopSent(raw, site)]) for (const [raw, says] of [["no json", "the answer is not JSON"], ["[]", "the answer must be a JSON object"]]) assert.equal(read(raw), says);
});
