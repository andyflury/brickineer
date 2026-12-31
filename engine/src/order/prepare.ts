// `brickineer order <model...> --country <code>` prepares an order in out/order/<first model>/, and `--ask` asks for single parts.
import { mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { writeWhole } from "../catalog/geometry-file.ts";
import { catalogPart } from "../catalog/load.ts";
import { tyreColour } from "../catalog/pieces.ts";
import { bomOf } from "../checks/inventory.ts";
import { modelFile } from "../checks/run.ts";
import { storedCheck } from "../checks/stored.ts";
import { screenText } from "../community/screen.ts";
import type { PersonalData } from "../community/screen.ts";
import { readsImportedSource } from "../community/share.ts";
import { kit } from "../kit.ts";
import { parseShopOrder, SHOP_LIMITS, SHOP_PICTURES } from "../library/contract.ts";
import type { ShopOrder, ShopReason } from "../library/contract.ts";
import { modelDir, modelName, workspace } from "../paths.ts";
import { isLanguage, loadSettings } from "../settings.ts";
import type { Language } from "../settings.ts";
import { combine, listedModel } from "../shortfall/page.ts";
import type { ListedModel } from "../shortfall/page.ts";
import { partName } from "../viewer/names.ts";
import { bagsOf } from "./bags.ts";
import { missingOf, piecesOf, settle, stepsOf, sumByPart, wholeOf } from "./list.ts";
import type { Lack, Piece, Settled } from "./list.ts";
import { isPaid } from "./orders.ts";
import type { OrderRecord } from "./orders.ts";
import { PICTURE_FILES } from "./pictures.ts";
import { modelHash, preparedDir, stockHash } from "./prepared.ts";
import type { Prepared } from "./prepared.ts";
import { checkLines, linkOf, requireOpen, sayChecking, ShopError } from "./shop.ts";
import type { Shop } from "./shop.ts";
import { knownOrders } from "./states.ts";
import { orderedPart, rimAndTyre } from "./wheels.ts";

export interface PrepareOptions {
  country: string;
  missing: boolean; // what the family lacks for the models, in place of one model whole
  title?: string;
  again: boolean; // a whole model that was ordered before is wanted once more
}

export interface Gap {
  part: string;
  name: string;
  colour: number;
  count: number;
  reason: ShopReason;
  stock: number | null;
  role: Piece["role"];
  pieces: { model: string; labels: string[]; steps: number[] }[]; // where they are built in, steps from 1
  otherColours: { colour: number; name: string }[];
  allColoursAsked: boolean; // false: the shop may have it in more colours than otherColours
  wheel?: { part: string; name: string }; // the wheel with its tyre whose rim or tyre this is: it is left out whole
}

export interface PreparedOrder {
  country: string;
  title: string;
  language: Language;
  lines: (ShopOrder["lines"][number] & { name: string })[];
  pieces: number;
  bags: number[]; // pieces in each, empty without bags
  currency: string;
  total: number; // in the currency's smallest unit
  gaps: Gap[];
  recoloured: { part: string; name: string; from: number; to: number; count: number }[];
  notIncluded: { part: string; name: string; count: number }[];
  checks: Record<string, Record<string, number> | string>; // by model: its errors by code, or that it was not checked as it is
  warnings: PersonalData[]; // of the title
  folder: string;
  picture: string;
  small: string;
  parts: string;
}

// A country as it is sent.
function countryOf(given: string | undefined): string {
  if (given === undefined || !/^[a-z]{2}$/i.test(given)) throw new Error("--country takes the two letters of a country, such as --country CH");
  return given.toUpperCase();
}

// Ends where an order of one of the models can still be paid, with its link.
export function refuseOpen(orders: OrderRecord[], models: string[], shop: Shop): void {
  const open = orders.find((o) => o.state === "open" && o.models.some((m) => models.includes(m)));
  if (open) throw new ShopError(`Order ${open.n} of ${open.models.join(", ")} can still be paid until ${open.expiresAt}: ${linkOf(shop, open)} For another list give it up first with brickineer order --drop ${open.n}.`);
}

function refuseSecond(orders: OrderRecord[], model: string): void {
  const before = orders.findLast((o) => o.whole && (isPaid(o) || o.state === "arrived") && o.models.includes(model));
  if (before) throw new Error(`all bricks of ${model} were ordered on ${before.sentAt.slice(0, 10)}, as order ${before.n}, which is ${before.state}; --again orders them once more`);
}

// The title an order goes out with: the one given, else those of the models.
function titleOf(listed: ListedModel[], given: string | undefined): string {
  const own = listed.map(({ module, name }) => {
    if (given === undefined && (typeof module.title !== "string" || module.title.trim() === "")) throw new Error(`${name} has no title; give one for the order with --title`);
    return module.title?.trim();
  });
  const title = given?.trim() ?? [...new Set(own)].join(", ");
  if (title === "") throw new Error("--title is empty");
  if (title.length > SHOP_LIMITS.title) throw new Error(`the title has ${title.length} characters and may have ${SHOP_LIMITS.title}; give a shorter one with --title`);
  return title;
}

// The errors of the last full check by code, or that the model was not checked as it is now.
async function checksOf({ name, file }: ListedModel): Promise<Record<string, number> | string> {
  const found = await storedCheck(file, join(workspace().outDir, name));
  if (found === null) return `not checked since it changed: run brickineer check ${name}`;
  const counts: Record<string, number> = {};
  for (const f of found.reports.flatMap((r) => r.checks.flatMap((c) => c.findings))) if (f.severity === "error") counts[f.code] = (counts[f.code] ?? 0) + 1;
  return counts;
}

function gapOf({ want, count, reason, stock, otherColours, allAsked }: Lack, language: Language): Gap {
  const roles = new Set(want.pieces.map((p) => p.role));
  return {
    part: want.part, name: nameOf(want.part, language), colour: want.colour, count, reason, stock, role: want !== want.wheel?.tyre && roles.size === 1 ? [...roles][0] : null,
    pieces: [...Map.groupBy(want.pieces, (p) => p.model)].map(([model, own]) => ({ model, labels: [...new Set(own.flatMap((p) => p.label?.replace(/#\d+$/, "") ?? []))], steps: [...new Set(own.map((p) => p.step + 1))] })),
    otherColours: otherColours.map((colour) => ({ colour, name: kit().looks.colours.colourName(colour, language) })),
    allColoursAsked: allAsked,
    ...(want.wheel ? { wheel: { part: want.wheel.part, name: nameOf(want.wheel.part, language) } } : {}),
  };
}

const nameOf = (part: string, language: Language): string => partName(part, orderedPart(part).name, language);

// The bags of a whole model: the pieces that are sent, those a line is short of missing from its last steps, cut between steps, of which it has `count`.
export function bagged(pieces: Piece[], count: number, { lines, sent }: Pick<Settled, "lines" | "sent">): { lines: ShopOrder["lines"]; sizes: number[]; steps?: number[]; starts?: number[] } {
  const perStep = (of: Piece[]): number[] => {
    const counts = Array<number>(count).fill(0);
    for (const p of of) counts[p.step] += 1;
    return counts;
  };
  const taken = new Map([...sent].map(([want, { count: taking }]) => [want, want.pieces.slice(0, taking)]));
  const sizes = perStep([...taken.values()].flat());
  const starts = bagsOf(sizes);
  if (starts.length < 2) return { lines, sizes: [] };
  const bagOf = (step: number): number => starts.findLastIndex((s) => s <= step) + 1;
  return {
    steps: perStep(pieces), starts, sizes: starts.map((s, i) => sizes.slice(s, starts[i + 1]).reduce((a, b) => a + b, 0)),
    lines: lines.map((line) => {
      const own = [...taken].filter(([want]) => want.part === line.part && sent.get(want)!.colour === line.colour).flatMap(([, p]) => p);
      return { ...line, bags: [...Map.groupBy(own, (p) => bagOf(p.step))].map(([bag, of]) => ({ bag, count: of.length })) };
    }),
  };
}

// Prepares an order: asks how the earlier ones stand, builds the models, has the list checked by the shop, cuts the bags, has the pictures drawn and writes the folder. The shop gets numbers, colours and counts and nothing else. order.json is written last, so that a folder with one is whole.
export async function prepareOrder(targets: string[], options: PrepareOptions, shop: Shop): Promise<PreparedOrder> {
  const { missing } = options;
  const country = countryOf(options.country);
  if (!missing && targets.length !== 1) throw new Error("an order of all bricks is of one model; --missing orders what several lack together");
  targets.forEach(modelFile);
  const names = targets.map((t) => modelName(modelDir(t)));
  const given = [...new Set(names)].join(" ");
  const orders = await knownOrders(shop);
  refuseOpen(orders, names, shop);
  if (!missing && !options.again) refuseSecond(orders, names[0]);
  await requireOpen(shop, country, given);

  const [stock, files] = [stockHash(), new Map(targets.map((t) => [modelName(modelDir(t)), modelHash(modelDir(t))]))];
  const listed: ListedModel[] = [];
  for (const target of targets) listed.push(await listedModel(target));
  const [first] = listed;
  if (!missing && !first.model.buy && !readsImportedSource(readFileSync(first.file, "utf8"))) throw new Error(`${first.name} takes its pieces from the stock and would change once they are ordered. Add buy: true to the options of its sketch in ${first.file}, as in new Sketch("${first.name}", { buy: true }), run node ${first.file}, then ask again`);
  const title = titleOf(listed, options.title);
  const language = isLanguage(first.module.language) ? first.module.language : loadSettings().language;

  const pieces = listed.flatMap(({ name, model }) => piecesOf(name, model));
  const { wants, left } = missing ? missingOf(combine(listed.map(({ name, model }) => ({ name, bom: bomOf(model) }))), pieces) : wholeOf(pieces);
  if (missing && wants.length + left.length === 0) throw new Error(`nothing is missing for ${given}`);
  if (wants.length === 0) throw new Error(`the shop is asked for nothing: ${left.map((l) => l.part).join(", ")} are electric parts or cut to length`);
  sayChecking(shop, wants.map((w) => w.part));
  const settled = await settle(wants, country, given, shop);
  const { lines, sizes, steps, starts } = missing ? { lines: settled.lines, sizes: [] } : bagged(pieces, stepsOf(first.model).length, settled);
  const notIncluded = sumByPart([...left, ...settled.short]);
  const order: ShopOrder = { country, title, language, lines, notIncluded };
  const read = parseShopOrder(JSON.stringify(order));
  if (typeof read === "string") throw new Error(`the order cannot be sent: ${read}`);

  const folder = preparedDir(first.name);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  await shop.draw(folder, first, lines);
  for (const [name, file] of Object.entries(PICTURE_FILES)) {
    const [{ size }, { bytes }] = [statSync(join(folder, file)), SHOP_PICTURES[name as keyof typeof PICTURE_FILES]];
    if (size > bytes) throw new Error(`${join(folder, file)} has ${size} bytes, over the shop's limit of ${bytes}`);
  }
  const prepared: Prepared = {
    preparedAt: shop.now().toISOString(), whole: !missing, order: read, ...(settled.wheels.length > 0 ? { wheels: settled.wheels } : {}), ...(steps && starts ? { steps, starts } : {}), stock,
    models: [...new Map(listed.map(({ name, dir }) => [name, { name, dir, files: files.get(name)! }])).values()],
  };
  writeWhole(join(folder, "order.json"), `${JSON.stringify(prepared, null, 1)}\n`);
  return {
    country, title, language, lines: lines.map((l) => ({ ...l, name: nameOf(l.part, language) })), pieces: lines.reduce((n, l) => n + l.count, 0), bags: sizes,
    currency: settled.check.currency, total: settled.check.total!, gaps: settled.lacks.map((l) => gapOf(l, language)),
    recoloured: [...settled.sent].flatMap(([want, { colour, count }]) => (colour === want.colour || count === 0 ? [] : [{ part: want.part, name: nameOf(want.part, language), from: want.colour, to: colour, count }])),
    notIncluded: notIncluded.map((l) => ({ ...l, name: nameOf(l.part, language) })),
    checks: Object.fromEntries(await Promise.all(listed.map(async (l) => [l.name, await checksOf(l)]))), warnings: screenText("title", title),
    folder, picture: join(folder, PICTURE_FILES.picture), small: join(folder, PICTURE_FILES.small), parts: join(folder, PICTURE_FILES.parts),
  };
}

export interface Asked {
  part: string;
  name: string;
  colour: number;
  colourName: string;
  count: number;
  available: boolean;
  reason?: ShopReason;
  stock?: number;
  wheel?: string; // the wheel with its tyre that was asked for, of its rim and of its tyre
}

// Whether the shop has single parts, given as part:colour[:count] with commas between them, colour being LDraw's code. In the order given, a wheel with its tyre as the two.
export async function askParts(given: string, countryGiven: string, shop: Shop): Promise<Asked[]> {
  const country = countryOf(countryGiven);
  const { colourFrom, colourName } = kit().looks.colours;
  const asked = given.split(",").flatMap((pair): { part: string; name: string; colour: number; count: number; wheel?: string }[] => {
    const [, part, colour, count = "1"] = /^([^:]+):(\d+)(?::(\d+))?$/.exec(pair.trim()) ?? [];
    if (part === undefined || Number(count) < 1 || Number(count) > SHOP_LIMITS.count) throw new Error(`${JSON.stringify(pair)} is no part:colour or part:colour:count, with LDraw's code of the colour and a count up to ${SHOP_LIMITS.count}`);
    const entry = catalogPart(part);
    const own = { part, name: entry.name, colour: Number(colour), count: Number(count) };
    const apart = rimAndTyre(entry);
    if (apart === null) return [own];
    return [{ ...own, part: apart.rim, name: orderedPart(apart.rim).name, wheel: part }, { ...own, part: apart.tyre, name: orderedPart(apart.tyre).name, colour: tyreColour(), wheel: part }];
  });
  if (asked.length > SHOP_LIMITS.lines) throw new Error(`${asked.length} parts are too many; the shop is asked for at most ${SHOP_LIMITS.lines} at once`);
  await requireOpen(shop, country, "<model>");
  const refused = asked.map(({ name, colour }): ShopReason | null => (kit().parts.electric(name) ? "electric" : colourFrom.code(colour) === null ? "not_in_this_colour" : null));
  const lines = asked.filter((_, i) => refused[i] === null);
  if (lines.length > 0) sayChecking(shop, lines.map((l) => l.part));
  const answers = lines.length === 0 ? [] : (await checkLines(shop, country, lines, "<model>")).lines;
  const language = loadSettings().language;
  return asked.map(({ part, name, colour, count, wheel }, i) => {
    const own = refused[i];
    const answer = own === null ? answers.shift()! : { available: false as const, reason: own };
    return { part, name: partName(part, name, language), colour, colourName: colourName(colour, language), count, available: answer.available, ...(answer.available ? {} : { reason: answer.reason, ...("stock" in answer ? { stock: answer.stock } : {}) }), ...(wheel === undefined ? {} : { wheel }) };
  });
}
