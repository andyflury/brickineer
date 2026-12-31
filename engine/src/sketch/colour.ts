// The colour of a part, from what the model says of it and the scheme the model states.
import { existsSync } from "node:fs";
import { GEOMETRY_ROOT, geometryPath } from "../catalog/geometry-file.ts";
import { colourTable } from "../catalog/ldraw.ts";
import { catalogVersion, partLibrary } from "../catalog/load.ts";
import type { CatalogPart } from "../catalog/types.ts";
import { kit } from "../kit.ts";
import type { ListedColours } from "../kit.ts";
import { Refusal } from "./units.ts";

const ROLES = ["body", "frame", "accent"] as const;
export type Role = (typeof ROLES)[number];
export type Scheme = Record<Role, number>; // LDraw's codes

export interface Painted {
  color: number;
  own?: true; // the part is wanted in this colour
}

const isRole = (said: string): said is Role => (ROLES as readonly string[]).includes(said);

// Why a scheme and a part of a model with one may not have a colour: the table lacks it, or it is an old grey, with the code of the new grey to take instead. Null where they may.
function barred(code: number): { why: string; instead?: number } | null {
  const { colourFrom, colourName } = kit().looks.colours;
  const colour = colourFrom.code(code);
  if (!colour) return { why: "is none of the table" };
  return colour.countsAs === undefined ? null : { why: `is ${colour.name.en}, which the stock counts as ${colourName(colour.countsAs)}`, instead: colour.countsAs };
}

// Whether LDraw has a colour of that code. Where its files are not on this computer, every whole number of 0 or more counts as one.
const inLdraw = (code: number): boolean => (existsSync(geometryPath(catalogVersion(), GEOMETRY_ROOT)) ? colourTable(partLibrary()).has(code) : Number.isInteger(code) && code >= 0);

const CODE = "take LDraw's code of a colour, such as those `brickineer lookup colours` names.";

// The colours a part exists in less the old greys, which a scheme and a part of a model with one may not have, or null where they are not known.
export function schemeColours(part: CatalogPart): ListedColours | null {
  const { coloursOf, colourFrom } = kit().looks.colours;
  const known = coloursOf(part);
  return known && { ...known, in: known.in.filter(([code]) => colourFrom.code(code)?.countsAs === undefined) };
}

// A part has the number or the role it is given, else, with a scheme, its usual colour or the frame's, and without one `byDefault`. No part stands for a string and for a link of a chain or a tread, which have `byDefault` with a scheme too. Refused are, without a scheme, a role and a number LDraw has no colour for and, with one, a number the kit's table of colours lacks and an old grey.
export function colourOf(part: CatalogPart | null, said: number | Role | undefined, scheme: Scheme | null, byDefault: number): Painted {
  if (typeof said === "string") {
    if (!isRole(said)) throw new Refusal(`"${said}" is no role`, `Give ${ROLES.join(", ")} or a number.`);
    if (!scheme) throw new Refusal(`it has the role ${said}, and its model states no scheme`, "State the colours of CONCEPT.md as `scheme` on the model's sketch, or give the part a number.");
    return said === "frame" ? { color: scheme.frame } : { color: scheme[said], own: true };
  }
  if (said === undefined) return { color: scheme && part ? kit().looks.colours.usualColour(part) ?? scheme.frame : byDefault };
  if (!scheme) {
    if (!inLdraw(said)) throw new Refusal(`LDraw has no colour ${said}`, `Leave the colour out or ${CODE}`);
    return { color: said };
  }
  const bar = barred(said);
  if (bar?.instead !== undefined) throw new Refusal(`colour ${said} ${bar.why}`, `Take ${bar.instead}.`);
  if (bar) throw new Refusal(`colour ${said} ${bar.why}, so no list could name it`, `Leave the colour out, give a role, or ${CODE}`);
  return { color: said, own: true };
}

// A scheme as a build takes it, the colour of a part nothing is said of for a role it lacks, and what is wrong with it.
export function schemeOf(given: Scheme): { scheme: Scheme; wrong: Refusal | null } {
  const faults = ROLES.flatMap((role) => {
    if (given[role] === undefined) return [`no ${role} colour`];
    const bar = barred(given[role]);
    return bar ? [`the ${role} colour ${given[role]}, which ${bar.why}`] : [];
  });
  const [body, frame, accent] = ROLES.map((role) => given[role] ?? kit().looks.defaults.part);
  return { scheme: { body, frame, accent }, wrong: faults.length === 0 ? null : new Refusal(`the scheme has ${faults.join(" and ")}`, "Give body, frame and accent one LDraw code each, such as those `brickineer lookup colours` names.") };
}
