// The one reader of the kit's knowledge/. Every file is checked field by field; a refusal names the file, the id and the field.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { count, fail, finite, list, matching, oneOf, optional, orNull, record, text } from "../fields.ts";
import type { Check } from "../fields.ts";
import { kit } from "../kit.ts";
import type { Language } from "../settings.ts";
import { BASES, KINDS, UNITS } from "./types.ts";
import type { Amount, Evidence, KnowledgeFact, MechanismClass, MinedSet, Source, Text, Trial } from "./types.ts";

export interface Knowledge {
  classes: MechanismClass[];
  facts: KnowledgeFact[];
  sources: Source[];
  sets: MinedSet[];
  trials: Trial[];
}

export interface Known {
  low: number;
  high: number;
  unit: string;
  bases: string[]; // of the values the span is made of
}

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const german: Check<string> = (v, at) => (text(v, at).includes("ß") ? fail(at, "ß is written ss") : text(v, at));
const id = matching(ID, "must be an id in kebab-case");
const amount: Check<Amount> = (v, at) => (Array.isArray(v) && v.length === 2 ? [finite(v[0], at), finite(v[1], at)] : typeof v === "number" ? finite(v, at) : fail(at, "must be a number, or two in a list"));

const words = record<Text>({ en: text, de: optional(german) });

const mechanismClass = record<MechanismClass>({ id, group: text, name: words, does: words, verbs: optional(list(text)), parts: list(text) });

const evidence = record<Evidence>({
  source: text,
  at: optional(text),
  basis: oneOf(BASES),
  value: optional(amount),
  seen: optional(record<NonNullable<Evidence["seen"]>>({ hits: count, of: count, sets: list(text), exceptions: list(record<{ value: string; sets: string[] }>({ value: text, sets: list(text) })) })),
});

const knowledgeFact = record<KnowledgeFact>({ id, class: orNull(text), parts: list(text), kind: oneOf(KINDS), text: words, unit: orNull(oneOf(UNITS)), evidence: list(evidence) });

const source = record<Source>({ id, title: text, titleDe: optional(german), url: orNull(matching(/^https?:\/\/\S+$/, "must be a web address")), licence: orNull(record<NonNullable<Source["licence"]>>({ name: text, at: text })), read: oneOf(["by script", "by hand"]), take: text });

const minedSet = record<MinedSet>({ set: id, name: text, year: count, files: list(record<MinedSet["files"][number]>({ url: text, authors: list(text), licence: text })) });

const date: Check<string> = (v, at) => {
  const day = matching(/^\d{4}-\d{2}-\d{2}$/, "must be a date such as 2026-12-23")(v, at);
  return new Date(`${day}T00:00Z`).toJSON()?.startsWith(day) ? day : fail(at, `${day} is not a day there is`);
};

const trial = record<Trial>({
  id,
  date,
  what: oneOf(["reading", "build"]),
  subject: text,
  outcome: oneOf(["held", "failed"]),
  mechanisms: list(text),
  facts: list(text),
  readings: list(record<Trial["readings"][number]>({ fact: text, value: amount })),
  report: text,
});

type Row<T> = [at: string, value: T]; // a record, and the file and id a refusal names

function read(dir: string): Knowledge {
  const holder = new Map<string, string>(); // id → the file that holds it
  function rows<T>(name: string, key: "id" | "set", check: Check<T>): Row<T>[] {
    const file = join(dir, name);
    return list((v) => v)(JSON.parse(readFileSync(file, "utf8")), file).map((v, i): Row<T> => {
      const named = (v as Record<string, unknown> | null)?.[key];
      const at = `${file} ${typeof named === "string" ? named : `[${i}]`}`;
      const value = check(v, at);
      const first = holder.get(named as string);
      if (first !== undefined) fail(`${at}.${key}`, `${first} holds this id already`);
      holder.set(named as string, file);
      return [at, value];
    });
  }
  // What only the miner writes is absent until it has run.
  const mined = <T>(name: string, key: "id" | "set", check: Check<T>): Row<T>[] => (existsSync(join(dir, name)) ? rows(name, key, check) : []);

  const classes = rows("classes.json", "id", mechanismClass);
  const sources = rows("sources.json", "id", source);
  const sets = mined("mined-sets.json", "set", minedSet);
  const byHand = readdirSync(join(dir, "facts")).filter((f) => f.endsWith(".json")).sort();
  const facts = [...byHand.flatMap((f) => rows(join("facts", f), "id", knowledgeFact)), ...mined("mined.json", "id", knowledgeFact)];
  const trials = rows("trials.json", "id", trial);

  const classIds = new Set(classes.map(([, c]) => c.id));
  const sourceIds = new Set(sources.map(([, s]) => s.id));
  const setIds = new Set(sets.map(([, s]) => s.set));
  const factsById = new Map(facts.map(([, f]) => [f.id, f]));
  const exists = (ids: { has(id: string): boolean }, wanted: string[], what: string, at: string): void => {
    for (const w of wanted) if (!ids.has(w)) fail(at, `there is no ${what} ${w}`);
  };

  for (const [at, f] of facts) {
    if (f.class !== null) exists(classIds, [f.class], "class", `${at}.class`);
    if (f.unit === null && f.evidence.length === 0) fail(`${at}.evidence`, "a sentence without a number names a source");
    for (const [language, words] of Object.entries(f.text)) if (f.unit === null && words.includes("{value}")) fail(`${at}.text.${language}`, "{value} in a fact without a unit");
    for (const [i, e] of f.evidence.entries()) {
      const here = `${at}.evidence[${i}]`;
      exists(sourceIds, [e.source], "source", `${here}.source`);
      if (e.at === undefined && e.basis !== "sets") fail(`${here}.at`, "no place in the source is named");
      if (e.value !== undefined && f.unit === null) fail(`${here}.value`, "a value in a fact without a unit");
      if ((e.basis === "sets") !== (e.seen !== undefined)) fail(`${here}.seen`, "belongs to the basis sets, and only to it");
      if (e.seen === undefined) continue;
      exists(setIds, e.seen.sets, "mined set", `${here}.seen.sets`);
      if (new Set(e.seen.sets).size < 2) fail(`${here}.seen.sets`, "names fewer than two sets");
      if (e.seen.hits > e.seen.of) fail(`${here}.seen.hits`, `${e.seen.hits} of ${e.seen.of}`);
      for (const [j, x] of e.seen.exceptions.entries()) exists(setIds, x.sets, "mined set", `${here}.seen.exceptions[${j}].sets`);
    }
  }
  for (const [at, t] of trials) {
    exists(factsById, t.facts, "fact", `${at}.facts`);
    for (const [i, r] of t.readings.entries()) {
      exists(factsById, [r.fact], "fact", `${at}.readings[${i}].fact`);
      if (factsById.get(r.fact)?.unit === null) fail(`${at}.readings[${i}].value`, `the fact ${r.fact} has no unit`);
    }
  }
  const values = <T>(of: Row<T>[]): T[] => of.map(([, value]) => value);
  return { classes: values(classes), facts: values(facts), sources: values(sources), sets: values(sets), trials: values(trials) };
}

let own: Knowledge | undefined;

export const knowledgeFolder = (): string => join(kit().folder, "knowledge");

// The kit's knowledge, read and checked once per process, or that of the folder `dir`.
export function knowledge(dir?: string): Knowledge {
  return dir === undefined ? (own ??= read(knowledgeFolder())) : read(dir);
}

export function fact(id: string, from = knowledge()): KnowledgeFact {
  return from.facts.find((f) => f.id === id) ?? fail("knowledge", `${id} is not a fact`);
}

// What gives a fact its number: the trials' readings of it, or without one its evidence with a value.
function valuesOf(f: KnowledgeFact, trials: Trial[]): { basis: string; value: Amount; from: Trial | Evidence }[] {
  const readings = trials.flatMap((t) => t.readings.filter((r) => r.fact === f.id).map((r) => ({ basis: "measured", value: r.value, from: t })));
  return readings.length > 0 ? readings : f.evidence.flatMap((e) => (e.value === undefined ? [] : [{ basis: e.basis, value: e.value, from: e }]));
}

// The span of a fact's values; null without any.
function span(f: KnowledgeFact, trials: Trial[]): Known | null {
  const used = valuesOf(f, trials);
  if (f.unit === null || used.length === 0) return null;
  const ends = used.flatMap((x) => x.value);
  return { low: Math.min(...ends), high: Math.max(...ends), unit: f.unit, bases: [...new Set(used.map((x) => x.basis))] };
}

// A fact's number, or null when nobody has measured it.
export function known(id: string, from = knowledge()): Known | null {
  return span(fact(id, from), from.trials);
}

// The same for an id made from a part's number: null as well where the base has no such fact.
export function knownIfAny(id: string, from = knowledge()): Known | null {
  return from.facts.some((f) => f.id === id) ? known(id, from) : null;
}

// Where one end of a fact's number comes from: the title of the source with the place in it, or the reading's date and report. Fails for a fact without a number.
export function sourceOf(id: string, end: "low" | "high", from = knowledge()): string {
  const f = fact(id, from);
  const number = span(f, from.trials) ?? fail("knowledge", `${id} has no number`);
  const { from: origin } = valuesOf(f, from.trials).find(({ value }) => [value].flat().includes(number[end]))!;
  if ("report" in origin) return `read on a real part, ${origin.date}, ${origin.report}`;
  const { title } = from.sources.find((s) => s.id === origin.source)!;
  return origin.at === undefined ? title : `${title}, ${origin.at}`;
}

// The words of a unit after one and after any other number, where they are not the unit's own name.
const UNIT_WORDS: Record<Language, Record<string, [one: string, more: string]>> = {
  en: { studs: ["stud", "studs"], degrees: ["degree", "degrees"], turns: ["turn", "turns"], links: ["link", "links"], grip: ["", ""], share: ["", ""] },
  de: { studs: ["Noppe", "Noppen"], degrees: ["Grad", "Grad"], rpm: ["U/min", "U/min"], turns: ["Umdrehung", "Umdrehungen"], links: ["Glied", "Glieder"], grip: ["", ""], share: ["", ""] },
};

// A number with its unit, or that it is not measured.
export function inWords(k: Known | null, language: Language): string {
  const de = language === "de";
  if (k === null) return de ? "nicht gemessen" : "not measured";
  const number = (n: number): string => (de ? String(n).replace(".", ",") : String(n));
  const [one, more] = UNIT_WORDS[language][k.unit] ?? [k.unit, k.unit];
  const numbers = k.low === k.high ? number(k.low) : `${number(k.low)} ${de ? "bis" : "to"} ${number(k.high)}`;
  return `${numbers} ${k.low === 1 && k.high === 1 ? one : more}`.trimEnd();
}

// A fact's text in that language with its number and unit, or that it is not measured. Fails when the text has no such language.
export function sentence(f: KnowledgeFact, language: Language, trials = knowledge().trials): string {
  const words = f.text[language] ?? fail("knowledge", `${f.id} has no text in ${language}`);
  return words.replaceAll("{value}", () => inWords(span(f, trials), language));
}
