// The parts card: every part a design may use, with its usable count, its size and the places of its connectors, the distances at which the gears among them mesh, and the ready mechanisms; for a model that may buy, also the commonest parts where the stock has few kinds, and an index of the others a design may use none of from the stock. And the body card: the panels for the body of a model.
import { writeFileSync } from "node:fs";
import { loadCatalog, placeable, usable } from "../catalog/load.ts";
import type { CatalogPart } from "../catalog/types.ts";
import { countedAs, familyOf, partLimits } from "../checks/inventory.ts";
import { kit } from "../kit.ts";
import { IDENTITY } from "../math.ts";
import { workspace } from "../paths.ts";
import { pieceOf } from "./bond.ts";
import type { Kind } from "./bond.ts";
import { schemeColours } from "./colour.ts";
import { apart, factsOf, factText, joining, num } from "./facts.ts";
import type { Fact } from "./facts.ts";
import { cardOf } from "./mechanisms/card.ts";
import { coreOf, holeRow, underside } from "./orient.ts";
import { smoothSide } from "./panels.ts";
import { unitLdu } from "./units.ts";

const TRAITS: Fact["name"][] = ["motor", "teeth", "trait", "slide", "actuator", "friction"]; // what the catalog knows of a part beyond its shape

const LOOKED_UP: Fact["name"][] = ["looked up", "bend"]; // told by the look-up alone; the card's line of the part names it

// The most characters of the whole card for the test inventory, and of its section on the ready mechanisms.
export const PARTS_CARD_MOST = 22_000;
export const MECHANISMS_MOST = 1_700;

// The kinds of part the card of a model that may buy describes at least, where the catalog knows as many that official sets use.
export const DESCRIBED_LEAST = 150;

// The most characters of the section on the parts to buy, for every inventory.
export const TO_BUY_MOST = 22_000;

// The most characters of the body card.
export const BODY_CARD_MOST = 22_000;

const nameOf = (p: CatalogPart): string => kit().parts.card.short(p.name);

// The parts of a list less those counted together with an earlier one.
export const countedOnce = (parts: CatalogPart[]): CatalogPart[] => parts.filter((p, n) => parts.findIndex((o) => countedAs(o) === countedAs(p)) === n);

// A part's id with how many of it a design may use, and those of the listed parts that share the count.
function counted(p: CatalogPart, limit: number, listed: CatalogPart[]): string {
  const same = familyOf(p).filter((id) => id !== p.id && listed.some((o) => o.id === id));
  return `${p.id} x${limit}${same.length > 0 ? ` (together with ${same.join(", ")})` : ""}`;
}

// Whether a part stands on studs, has a hole, a pin, an axle or a ball, or is a driving ring or the link that `chain` lays.
const joins = (p: CatalogPart): boolean => underside(p, IDENTITY).length > 0 || joining(p).length > 0 || p.ring !== undefined || p.id === kit().chain.link;

// The parts of a list that most official sets use, `most` at most, the commonest first: none that is electric or carries a print, and one of those that count as the same.
function commonest(parts: CatalogPart[], most: number): CatalogPart[] {
  const sets = (p: CatalogPart): number => p.verification.seen?.sets ?? 0;
  const known = parts.filter((p) => sets(p) > 0 && joins(p) && !kit().parts.electric(p.name) && !kit().parts.is(p).printed);
  return countedOnce(known.sort((a, b) => sets(b) - sets(a) || a.id.localeCompare(b.id))).slice(0, Math.max(0, most));
}

// The index of the parts to buy: those of a list that join and carry no print, a line per kind, which is the first word of the name, each part by its id and the rest of its name. While the section is longer than TO_BUY_MOST, the kind with the longest line keeps its ids only.
function toBuy(parts: CatalogPart[]): string {
  const named = parts.filter((p) => joins(p) && !kit().parts.is(p).printed).sort((a, b) => a.id.localeCompare(b.id)).map((p) => {
    const [, kind, rest] = /^([^ ,]+),? ?(.*)$/.exec(kit().parts.card.bare(p.name))!;
    return { kind, id: p.id, name: `${p.id} ${rest}`.trimEnd() };
  });
  const kinds = [...Map.groupBy(named, (p) => p.kind)].sort(([a], [b]) => a.localeCompare(b)).map(([kind, list]) => {
    const line = (texts: string[]): string => `- ${kind}: ${texts.join("; ")}`;
    return { text: line(list.map((p) => p.name)), ids: line(list.map((p) => p.id)) };
  });
  const section = (gives: string): string => [`## To buy: a design may use none of these from the stock. \`lookup part <id>\` gives ${gives}. Any part above may be used beyond its count too.`, ...kinds.map((k) => k.text)].join("\n");
  let out = section("shape and holes");
  for (const kind of [...kinds].sort((a, b) => b.text.length - a.text.length)) {
    if (out.length <= TO_BUY_MOST) break;
    kind.text = kind.ids;
    out = section("shape and holes, and the name where only the id stands");
  }
  return out;
}

// The card of the active workspace, as Markdown; `buy` adds the parts to buy: the commonest, described like those of the stock until DESCRIBED_LEAST kinds are, and the index of the others.
export function partsCard(buy: boolean): string {
  const { chain, track, parts: { card } } = kit();
  const limitOf = partLimits();
  const may = [...loadCatalog().values()].filter(usable);
  const stock = may.filter((p) => limitOf(p).limit > 0);
  const common = buy ? commonest(may.filter((p) => !stock.some((o) => countedAs(o) === countedAs(p))), DESCRIBED_LEAST - countedOnce(stock).length) : [];
  const all = may.filter((p) => stock.includes(p) || common.includes(p));
  let left = all;
  const facts = new Map(all.map((p) => [p, factsOf(p)]));
  const has = (p: CatalogPart, name: Fact["name"]): boolean => facts.get(p)!.some((f) => f.name === name);
  const say = (p: CatalogPart, ...names: Fact["name"][]): string[] => facts.get(p)!.filter((f) => names.includes(f.name)).map(factText);
  const take = (test: (p: CatalogPart) => boolean): CatalogPart[] => {
    const taken = left.filter(test);
    left = left.filter((p) => !taken.includes(p));
    return taken;
  };
  const count = (p: CatalogPart): string => (common.includes(p) ? p.id : counted(p, limitOf(p).limit, stock));
  const out: string[] = [];
  const section = (title: string, lines: string[], inline = false): void => {
    if (lines.length > 0) out.push("", `## ${title}`, ...(inline ? [lines.join(" | ")] : lines.map((l) => `- ${l}`)));
  };
  // Name, traits, places and room of a part of any shape.
  const full = (p: CatalogPart, lead = ""): string => [`${count(p)} ${nameOf(p)}${lead}`, ...say(p, ...TRAITS, "connectors", "box"), ...(LOOKED_UP.some((name) => has(p, name)) ? ["lookup part"] : [])].join(" | ");

  const plain = (kind: Kind): void => {
    const list = take((p) => pieceOf(kind, p) !== null).map((p) => pieceOf(kind, p)!).sort((a, b) => a.long * a.wide - b.long * b.wide);
    const once = countedOnce(list.map((r) => r.part));
    const covers = (of: typeof list): number => of.filter((r) => once.includes(r.part)).reduce((n, { part, long, wide }) => n + limitOf(part).limit * long * wide, 0);
    const reach = covers(list) > 0 ? `. Together they cover ${covers(list)} cells, those one stud wide ${covers(list.filter((r) => r.wide === 1))}, which is all a wall one stud thick can use` : "";
    section(`${kind === "brick" ? "Bricks" : "Plates"}: \`layer\`, \`brick\`. Id, count, cells along x by along z${reach}`, list.map(({ part }) => `${count(part)} ${say(part, "cells")}`), true);
  };
  plain("brick");
  plain("plate");
  const holes = (p: CatalogPart): number => holeRow(p).length;
  const straight = (p: CatalogPart): boolean => holes(p) > 1 && holes(p) === joining(p).length;
  const evenRow = (p: CatalogPart): boolean => straight(p) && Math.abs(apart(holeRow(p)[0], holeRow(p)[1]) - 1) < 0.01;
  const rowLine = (p: CatalogPart): string => {
    const crossed = holeRow(p).flatMap((c, n) => (c.type === "axle-hole" ? [n] : []));
    const thick = holeRow(p)[0].length / unitLdu();
    return `${count(p)} ${holes(p)}${crossed.length > 0 ? `, for axles ${crossed.join(" and ")}` : ""}${thick < 0.9 ? `, ${num(thick)} thick` : ""}`;
  };
  for (const { title, holds } of card.sections) {
    const list = take((p) => (has(p, "cells") || evenRow(p)) && holds(p.name)).sort((a, b) => holes(a) - holes(b));
    section(title, list.map((p) => (has(p, "cells") ? `${count(p)} ${say(p, "cells", "connectors").join(", ")}` : rowLine(p))), !list.some((p) => has(p, "cells")));
  }
  section("Pins and axles: `on`. What lies from the - end to the + end, with its length", take((p) => has(p, "along")).map((p) => `${count(p)} ${card.told(p.name) ? "" : `${nameOf(p)}: `}${say(p, "along", ...TRAITS).join(", ")}`), true);
  section("Gears and sprockets: `on`. The bore along the axis, other holes round it", take((p) => (p.gear !== undefined || p.sprocket !== undefined) && !p.joint && coreOf(p) !== null && !has(p, "cells")).map((p) => full(p)));
  section(`Links: \`chain\` lays ${chain.link}, \`tread\` lays ${track.link}`, take((p) => p.id === chain.link || p.id === track.link).map((p) => `${count(p)} ${nameOf(p)}`), true);
  section("Parts on studs: `brick`, those with holes also `part`. Cells at turn 0, from the back to the front where some are left out", take((p) => has(p, "cells")).map((p) => full(p, `, ${say(p, "cells")}`)));
  section("Bent to run between others: `string` with `of`; `lookup part` says how", take((p) => !placeable(p)).map((p) => `${count(p)} ${nameOf(p)}`), true);
  section("All others: `part`, and `on` for what turns on its middle line", take(() => true).map((p) => full(p)));
  return [
    "# Parts card",
    "",
    `Every part a design may use; x12 after its id is how many of it. ${common.length > 0 ? "One without a count is to buy, as many as the design needs, and so is every part of the index at the end. " : ""}A part that is not here cannot be used. Counts are over all colours, and no check reads a colour.`,
    "Places are in studs: x right, y up, z to the front, each the middle of a connector. A part on studs is shown as `brick` puts it at cell [0, 0] and level 0, any other in its own frame. hole0..4 (a)..(b) are evenly spaced from a to b. A box is the room it takes along x, y and z: 4 is 0..4, ±2 is -2..2.",
    "",
    ...kit().lookups.shaftLines(all, (p) => (common.includes(p) ? Infinity : limitOf(p).limit)),
    ...out,
    "",
    "## Ready mechanisms",
    "Import from `brickineer/sketch/mechanisms/index.ts`. `brickineer lookup mechanism <name> '<options as JSON>' --model <model>` shows room, ports and stock.",
    cardOf(kit().mechanisms),
    ...(buy ? ["", toBuy(may.filter((p) => !all.includes(p)))] : []),
    "",
  ].join("\n");
}

// The body card of the active workspace, as Markdown: a line for each panel a design may use from the stock, or with `buy` for each it may use at all.
export function bodyCard(buy: boolean): string {
  const { panel } = kit().looks;
  const limitOf = partLimits();
  const { COLOURS, coloursOf } = kit().looks.colours;
  const panels = [...loadCatalog().values()].filter((p) => usable(p) && panel(p.name) !== null && (buy || limitOf(p).limit > 0));
  const known = panels.flatMap((p) => coloursOf(p) ?? []);
  const by = [...new Set(known.flatMap((c) => c.source ?? []))].join(" or ");
  const line = (p: CatalogPart): string => {
    const facts = factsOf(p);
    const colours = schemeColours(p);
    const say = (name: Fact["name"]): string[] => facts.filter((f) => f.name === name).map(factText);
    const { limit } = limitOf(p);
    const smooth = smoothSide(p);
    return [
      `- ${limit > 0 ? counted(p, limit, panels) : p.id} ${panel(p.name)}`,
      ...(p.mirrorOf ? [`mirror ${p.mirrorOf}`] : []),
      ...say("box"),
      ...(smooth ? [`smooth ${smooth}`] : []),
      ...say("cells"),
      ...say("connectors"),
      ...(colours ? [`${colours.source === null ? "seen in" : "in"} ${colours.in.map(([code]) => code).join(" ") || "none"}`] : []),
    ].join(" | ");
  };
  const listed = COLOURS.filter(({ code }) => known.some((c) => c.in.some(([own]) => own === code)));
  const words = (old: boolean): string[] => listed.filter((c) => (c.countsAs !== undefined) === old).map(({ code, name }) => `${code} ${name.en}`);
  const left = words(true); // the old greys, which stand on no line
  const inWords = by
    ? ` | in, the colours it exists in by ${by}, the most frequent first; seen in, those official sets show it in, where ${by} shows no set with it: it may exist in others too`
    : known.length > 0 ? " | seen in, the colours official sets show it in, the most frequent first: it may exist in others too" : "";
  const legend = [
    `${buy ? "Every panel a design may use, x2 where the stock gives two" : "The panels a design may use from the stock, x2 for two"}: name | mirror, the panel that is its mirror image | box, its room | smooth, the side to show | 1x3, the cells it covers, x by z | its holes${inWords}.`,
    "Places and sides are the panel's own, in studs: x right, y up, z to the front; `up` says where its +y goes. One with cells is shown as `brick` puts it at cell [0, 0] and level 0. hole0..4 (a)..(b) are evenly spaced. In a box 4 is 0..4, ±2 is -2..2.",
    known.length > 0
      ? `Colours are LDraw's codes: ${words(false).join(", ")}.${by ? ` By ${by} no set has a panel in a colour that its \`in\` leaves out${left.length > 0 ? `, but for ${left.join(" and ")}, which a model with a scheme may not take` : ""}.` : ""}`
      : "The catalog does not say in which colours a panel exists.",
  ];
  return [
    "# Body card",
    "",
    ...(panels.length > 0 ? legend : ["The stock has no panel. `brickineer parts-card --body --buy` lists those a model that may buy can use."]),
    "In a model that may buy, a part of the body or of the accent is wanted in its colour, so the counts of the parts card, which are over all colours, may not cover it; in one that may not, they hold in any colour.",
    `Slopes, tiles and lamps stand on the parts card${buy ? " and in its index of parts to buy" : ""}, by name.`,
    ...(panels.length > 0 ? ["", ...panels.map(line)] : []),
    "",
  ].join("\n");
}

// Each writes a card into the active workspace's catalog folder and returns its path.
export function writePartsCard(buy: boolean): string {
  const file = workspace().partsCard;
  writeFileSync(file, partsCard(buy));
  return file;
}
export function writeBodyCard(buy: boolean): string {
  const file = workspace().bodyCard;
  writeFileSync(file, bodyCard(buy));
  return file;
}
