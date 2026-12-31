// The lines of an order: from the pieces of a model or from what models lack, and what becomes of those the shop has not.
import { getPart } from "../catalog/load.ts";
import { tyreColour } from "../catalog/pieces.ts";
import { countedAs, neededIn } from "../checks/inventory.ts";
import type { BomLine } from "../checks/inventory.ts";
import { isBent } from "../dsl/bent.ts";
import type { Model } from "../dsl/model.ts";
import { kit } from "../kit.ts";
import { SHOP_LIMITS } from "../library/contract.ts";
import type { ShopCheck, ShopLine, ShopReason } from "../library/contract.ts";
import type { OrderedWheel } from "./orders.ts";
import { checkLines, ShopError } from "./shop.ts";
import type { Shop } from "./shop.ts";
import { orderedPart, rimAndTyre } from "./wheels.ts";

// A piece of a model, in the order of building.
export interface Piece {
  model: string;
  part: string;
  colour: number; // LDraw's code, as drawn
  step: number; // from 0, as the viewer counts them
  label: string | null;
  role: "body" | "accent" | null;
  any: boolean; // needed in no colour of its own
}

// What each step adds, those of a submodel before the step that places it: the steps as the viewer has them.
export const stepsOf = (model: Model): { part: string; color: number; own?: boolean; label?: string }[][] => model.steps.flatMap((s) => [
  ...s.instances.flatMap((i) => stepsOf(i.model)),
  [...s.parts.map((p) => ({ part: p.part.id, color: p.color, own: p.own, label: p.label })), ...s.strands.filter(isBent)],
]);

export function piecesOf(name: string, model: Model): Piece[] {
  const { scheme, buy } = model;
  return stepsOf(model).flatMap((own, step) => own.map(({ part, color, own: chosen, label }) => ({
    model: name, part, colour: color, step, label: label ?? null,
    role: !scheme || !chosen ? null : color === scheme.body ? "body" : color === scheme.accent ? "accent" : null,
    any: neededIn({ color, ...(chosen ? { own: true as const } : {}) }, { buy, scheme }) === null,
  })));
}

// One part in one colour that is wanted.
export interface Want {
  part: string;
  colour: number; // LDraw's code, the new grey for an old one
  any: boolean; // another colour does as well
  pieces: Piece[]; // the first `count` of them where the shop has fewer
  count: number;
  wheel?: Wheel; // the one this is the rim or the tyre of
}

// A wheel with its tyre that is wanted. No order holds one of the two without the other.
export interface Wheel {
  part: string;
  rim: Want;
  tyre: Want;
}

export interface Wanted {
  wants: Want[];
  left: { part: string; count: number }[]; // what no shop is asked for: electric parts, and pieces cut to length
}

// A colour as the stock counts it: an old grey is the new one.
export const inTable = (colour: number): number => kit().looks.colours.colourFrom.code(colour)?.countsAs ?? colour;
const keyOf = ({ part, colour }: Pick<Want, "part" | "colour">): string => `${part}:${colour}`;
const isElectric = (part: string): boolean => kit().parts.electric(getPart(part).name);

// What the shop sells of a want: for a wheel with its tyre the two apart, for any other part itself.
function sold(want: Want): Want[] {
  const pair = rimAndTyre(getPart(want.part));
  if (pair === null) return [want];
  const [rim, tyre]: Want[] = [{ ...want, part: pair.rim }, { ...want, part: pair.tyre, colour: tyreColour(), any: false }];
  rim.wheel = tyre.wheel = { part: want.part, rim, tyre };
  return [rim, tyre];
}

function split(all: Want[]): Wanted {
  const isLeft = ({ part }: Want): boolean => kit().parts.flexible[part]?.cut === true || isElectric(part);
  const wants = all.filter((w) => !isLeft(w)).flatMap(sold);
  if (new Set(wants.map(keyOf)).size > SHOP_LIMITS.lines) throw new Error(`the list has ${new Set(wants.map(keyOf)).size} parts by colour, and the shop takes at most ${SHOP_LIMITS.lines} in one order`);
  return { wants, left: sumByPart(all.filter(isLeft)) };
}

export const sumByPart = (parts: { part: string; count: number }[]): { part: string; count: number }[] => [...Map.groupBy(parts, (p) => p.part)].map(([part, own]) => ({ part, count: own.reduce((n, p) => n + p.count, 0) }));

// Every piece of a model in the colour it is drawn in, whatever the family owns.
export const wholeOf = (pieces: Piece[]): Wanted => split([...Map.groupBy(pieces, (p) => keyOf({ part: p.part, colour: inTable(p.colour) })).values()].map((own) => ({
  part: own[0].part, colour: inTable(own[0].colour), any: false, pieces: own, count: own.length,
})));

// The colour most of the pieces are drawn in, the lower code of equals.
function mostDrawn(pieces: Piece[]): number {
  const [[colour]] = [...Map.groupBy(pieces, (p) => inTable(p.colour))].sort(([a, x], [b, y]) => y.length - x.length || a - b);
  return colour;
}

// What models lack together, by the lines of a list to buy. A part needed in any colour takes the one most of its pieces have.
export function missingOf(lines: Pick<BomLine, "part" | "countedAs" | "colour" | "shortfall">[], pieces: Piece[]): Wanted {
  const kinds = Map.groupBy(pieces, (p) => countedAs(getPart(p.part)));
  const wants = lines.map((l): Want => {
    const own = kinds.get(l.countedAs)!.filter((p) => (l.colour === null ? p.any : !p.any && p.colour === l.colour));
    return { part: l.part, colour: l.colour === null ? mostDrawn(own) : inTable(l.colour), any: l.colour === null, pieces: own, count: l.shortfall };
  });
  return split(wants.sort((a, b) => pieces.indexOf(a.pieces[0]) - pieces.indexOf(b.pieces[0])));
}

// What the shop cannot deliver of a want.
export interface Lack {
  want: Want;
  count: number;
  reason: ShopReason;
  stock: number | null; // the pieces there are, where the shop says it
  otherColours: number[]; // those in which it has as many
  allAsked: boolean; // whether it was asked for every colour the part exists in, which the catalog must name
}

export interface Settled {
  lines: ShopLine[];
  sent: Map<Want, { colour: number; count: number }>;
  lacks: Lack[];
  short: { part: string; count: number }[]; // what is not sent of the wants, a wheel with its tyre as itself
  wheels: OrderedWheel[]; // that the lines hold as rim and tyre
  check: ShopCheck; // of the lines, with their total
}

// Asks the shop for the wants in at most four calls: all of them; for each it lacks the same part in its other colours, which one that is wanted in any colour takes; what is left; and once more where that lacks a line again. A line short in stock is sent with what there is, and of a wheel with its tyre as many rims as tyres.
export async function settle(wants: Want[], country: string, models: string, shop: Shop): Promise<Settled> {
  const { colourFrom, colourName, coloursOf } = kit().looks.colours;
  const sent = new Map(wants.map((w) => [w, { colour: w.colour, count: w.count }]));
  const lacks = new Map<Want, Lack>();
  const others = new Map<Want, Pick<Lack, "otherColours" | "allAsked">>();
  const taken = (w: Want): number => (w.wheel ? Math.min(sent.get(w.wheel.rim)!.count, sent.get(w.wheel.tyre)!.count) : sent.get(w)!.count);
  // The wants by the line that asks for them, those with a colour of their own first.
  const grouped = (): { line: ShopLine; own: { want: Want; count: number }[] }[] => [...Map.groupBy(wants.filter((w) => taken(w) > 0), (w) => keyOf({ part: w.part, colour: sent.get(w)!.colour })).values()].map((own) => ({
    line: { part: own[0].part, colour: sent.get(own[0])!.colour, count: own.reduce((n, w) => n + taken(w), 0) }, own: own.toSorted((a, b) => Number(a.any) - Number(b.any)).map((want) => ({ want, count: taken(want) })),
  }));
  // Notes that the shop has `got` pieces of a want and no more.
  const lack = (want: Want, got: number, reason: ShopReason, stock: number | null): void => {
    sent.get(want)!.count = got;
    lacks.set(want, { want, count: want.count - got, reason, stock, otherColours: [], allAsked: false, ...others.get(want) });
  };
  // Checks what is wanted now and notes what is lacking of it.
  const ask = async (): Promise<{ groups: ReturnType<typeof grouped>; check: ShopCheck; short: boolean }> => {
    const groups = grouped();
    if (groups.length === 0) throw new ShopError(`The shop has none of the parts of this list: ${[...lacks.values()].map(({ want: { part, colour }, reason, otherColours: o }) => `${part} in ${colourName(colour)}, ${reason}${o.length === 0 ? "" : `, there in ${o.map((c) => colourName(c)).join(", ")}`}`).join("; ")}.`);
    const check = await checkLines(shop, country, groups.map((g) => g.line), models);
    for (const [i, answer] of check.lines.entries()) {
      if (answer.available) continue;
      let there = answer.stock ?? 0;
      for (const { want, count } of groups[i].own) {
        const got = Math.min(there, count);
        there -= got;
        if (got < count) lack(want, got, answer.reason, answer.stock ?? null);
      }
    }
    return { groups, check, short: check.lines.some((l) => !l.available) };
  };
  for (const w of wants) if (colourFrom.code(w.colour) === null) lack(w, 0, "not_in_this_colour", null);
  let last = wants.some((w) => taken(w) > 0) ? await ask() : null;

  if (lacks.size > 0) {
    const standing = new Map(grouped().map((g) => [keyOf(g.line), g.line.count]));
    const needs = [...lacks.values()].map(({ want, count }) => {
      const listed = coloursOf(orderedPart(want.part))?.in ?? [];
      const colours = [...new Set(listed.map(([code]) => inTable(code)))].filter((c) => c !== want.colour && colourFrom.code(c) !== null);
      return { want, colours, count: want.any ? want.count : count, known: listed.length > 0 };
    });
    const asked = new Map<string, ShopLine>();
    // One colour of each in turn: the lines of one call are shared evenly.
    for (let turn = 0; needs.some((n) => turn < n.colours.length); turn += 1) for (const { want: { part }, colours, count } of needs) {
      if (turn >= colours.length) continue;
      const colour = colours[turn];
      const key = keyOf({ part, colour });
      const all = Math.min(SHOP_LIMITS.count, count + (standing.get(key) ?? 0));
      if (asked.has(key) || asked.size < SHOP_LIMITS.lines) asked.set(key, { part, colour, count: Math.max(all, asked.get(key)?.count ?? 0) });
    }
    const lines = [...asked.values()];
    const check = lines.length === 0 ? [] : (await checkLines(shop, country, lines, models)).lines;
    const answers = new Map(lines.map((l, i) => [keyOf(l), check[i]]));
    for (const { want, colours, count, known } of needs) {
      const there = colours.filter((colour) => {
        const key = keyOf({ part: want.part, colour });
        const answer = answers.get(key);
        return answer !== undefined && (answer.available || (answer.stock ?? 0) >= count + (standing.get(key) ?? 0));
      });
      const told = { otherColours: there, allAsked: known && colours.every((colour) => asked.has(keyOf({ part: want.part, colour }))) };
      others.set(want, told);
      Object.assign(lacks.get(want)!, told);
      if (!want.any || there.length === 0) continue;
      sent.set(want, { colour: there[0], count: want.count });
      lacks.delete(want);
      others.set(want, { ...told, otherColours: there.slice(1) });
    }
    last = await ask();
    if (last.short && (last = await ask()).short) throw new ShopError("The shop's stock is moving, and nothing was prepared; try again later.");
  }
  const wheels = wants.flatMap((w): OrderedWheel[] => {
    if (w !== w.wheel?.rim || taken(w) === 0) return [];
    const { part, rim, tyre } = w.wheel;
    const [{ colour }, count] = [sent.get(rim)!, taken(rim)];
    return [{ part, colour, count, pieces: [{ part: rim.part, colour }, { part: tyre.part, colour: tyre.colour }] }];
  });
  return {
    lines: last!.groups.map((g) => g.line), sent: new Map(wants.map((w) => [w, { colour: sent.get(w)!.colour, count: taken(w) }])), wheels,
    short: wants.filter((w) => w !== w.wheel?.tyre && taken(w) < w.count).map((w) => ({ part: w.wheel?.part ?? w.part, count: w.count - taken(w) })), lacks: [...lacks.values()], check: last!.check,
  };
}
