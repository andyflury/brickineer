// What a ready mechanism declares, and the one function that makes its call: it refuses what the declaration does not allow and places the mechanism whole or not at all.
import { kit } from "../../kit.ts";
import { Sketch } from "../sketch.ts";
import type { Look, Point, Ref } from "../sketch.ts";
import { Refusal } from "../units.ts";

export type Range =
  | { kind: "choice"; of: readonly (string | number)[] }
  | { kind: "number"; from: number; to: number; whole?: true; none?: string } // none: what null means, where null is allowed
  | { kind: "text" }
  | { kind: "point"; of: 2 | 3 }; // x and z, or x, y and z

export type Option = { range: Range; says: string } & ({ required: true } | { default: string }); // default: what stands when it is left out, as the value or in words

export interface Declaration<O extends Look, P> {
  name: string; // the id by which look-ups and cards know it
  does: string;
  options: { [K in Exclude<keyof O, keyof Look>]-?: Option };
  ports: { [K in keyof P]-?: string };
  cannot: string;
  classes: readonly string[]; // ids of the classes of the knowledge base it builds
  rests: readonly string[]; // ids of the facts of the knowledge base it relies on
  sample: O; // one valid call, with which it stands alone
}

export type Mechanism<O extends Look, P> = ((s: Sketch, options: O) => P) & { readonly declaration: Declaration<O, P> };

export const LOOK = ["color", "label"] satisfies (keyof Look)[]; // the options every mechanism has beside its own; `plain`, for the toolkit's own code, is named nowhere

const listed = (words: string[]): string => (words.length > 1 ? `${words.slice(0, -1).join(", ")} or ${words.at(-1)}` : words.join(""));
const shown = (value: unknown): string => (typeof value === "number" ? String(value) : JSON.stringify(value));

// The values of a range, in words.
export function rangeText(range: Range): string {
  switch (range.kind) {
    case "choice": return range.of.map(shown).join("|");
    case "number": return `${range.whole ? "whole " : ""}${range.from}..${range.to}${range.none === undefined ? "" : `, or null: ${range.none}`}`;
    case "text": return "text";
    case "point": return range.of === 2 ? "[x, z]" : "[x, y, z]";
  }
}

function within(range: Range, value: unknown): boolean {
  switch (range.kind) {
    case "choice": return range.of.some((v) => v === value);
    case "number": return value === null ? range.none !== undefined : value === nearest(range, value);
    case "text": return typeof value === "string";
    case "point": return Array.isArray(value) && value.length === range.of && value.every((v) => Number.isFinite(v));
  }
}

// The number of a range nearest to a value; null for a value that is no number.
function nearest({ from, to, whole }: Extract<Range, { kind: "number" }>, value: unknown): number | null {
  if (typeof value !== "number" || Number.isNaN(value)) return null;
  const near = Math.min(to, Math.max(from, value));
  return whole ? Math.round(near) : near;
}

// Refuses options the declaration does not allow.
function admit(name: string, options: [string, Option][], given: Record<string, unknown>): void {
  const there = [...options.map(([key]) => key), ...LOOK];
  const unknown = Object.keys(given).filter((key) => key !== "plain" && !there.includes(key));
  if (unknown.length > 0) throw new Refusal(`${name} has no option ${listed(unknown)}`, `It has ${there.join(", ")}.`);
  for (const [key, option] of options) {
    if (given[key] === undefined && "required" in option) throw new Refusal(`${name} needs ${key}: ${option.says}`, `Give ${key} as ${rangeText(option.range)}.`);
  }
  for (const [key, { range }] of options) {
    const value = given[key];
    if (value === undefined || within(range, value)) continue;
    const near = range.kind === "number" ? nearest(range, value) : null;
    throw new Refusal(`${key} is ${shown(value)}, and it takes ${rangeText(range)}`, near === null ? `Give ${key} as ${rangeText(range)}.` : `Give ${near}, the nearest there is.`);
  }
}

// The mechanism an agent calls. `place` draws it, its parts' labels beginning with `label`, and returns its ports; `lost` makes the ports of one that was refused.
export function mechanism<O extends Look, P extends object>(declaration: Declaration<O, P>, place: (s: Sketch, options: O, label: string) => P, lost: (point: () => Point, part: () => Ref) => P): Mechanism<O, P> {
  const { name } = declaration;
  const call = (s: Sketch, options: O): P => {
    const given = options ?? {};
    return Sketch.whole(s, name, given, (label) => {
      admit(name, Object.entries(declaration.options), given as Record<string, unknown>);
      return place(s, given, label);
    }, lost);
  };
  return Object.assign(call, { declaration });
}

// The names of the ready mechanisms that rest on a fact of the knowledge base.
export const restingOn = (fact: string): string[] => kit().mechanisms.map((m) => m.declaration).filter((d) => d.rests.includes(fact)).map((d) => d.name);
