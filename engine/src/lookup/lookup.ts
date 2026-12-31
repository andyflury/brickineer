// `brickineer lookup`: answers one question about parts, colours, ready mechanisms, the free holes of a model or what the knowledge base covers, in text.
import { catalogPart, getPart, PartRefused } from "../catalog/load.ts";
import { seenWords } from "../catalog/seen.ts";
import { familyOf, partLimits } from "../checks/inventory.ts";
import { kit } from "../kit.ts";
import { factsOf, factText, standing } from "../sketch/facts.ts";
import type { Fact } from "../sketch/facts.ts";
import { colourWords, lookupColours } from "./colours.ts";
import { lookupHoles } from "./holes.ts";
import { factLines, lookupCoverage } from "./knowledge.ts";
import { lookupMechanism } from "./mechanism.ts";

export const MAX_ANSWER = 2000; // characters
const MAX_NAMED = 100; // parts the last line names, which then fits by itself

const LEADS: Partial<Record<Fact["name"], string>> = { cells: "cells along x by along z: ", along: "from its - end to its + end: " };

// The lines about one part of several, which the last line of an answer names when they do not all fit.
interface Section {
  of: string;
  lines: string[];
}

type Answer = (string | Section)[] | null; // lines and sections

// The facts of parts, owned or not and also of those design refuses, each a section with the recipe for what is built round it, and after them what the knowledge base says about the parts; null for no part.
function lookupPart(ids: string[]): Answer {
  if (ids.length === 0) return null;
  const limit = partLimits();
  // How many a design may use, or why it may use none.
  const allowed = (id: string): string => {
    const part = catalogPart(id);
    try {
      getPart(id);
    } catch (e) {
      if (e instanceof PartRefused) return e.message;
      throw e;
    }
    const others = familyOf(part).filter((other) => other !== id);
    return `${id} ${part.name}: a design may use ${limit(part).limit} of the stock${others.length > 0 ? `, together with ${others.join(", ")}` : ""}`;
  };
  return [
    "Places in studs, x right, y up, z to the front: a part on studs as `brick` puts it at cell [0, 0] and level 0, any other in its own frame.",
    ...ids.map((id): Section => ({ of: id, lines: [
      [allowed(id), seenWords(catalogPart(id)) ?? [], colourWords(catalogPart(id)) ?? []].flat().join("; "),
      ...factsOf(catalogPart(id)).map((f) => `- ${LEADS[f.name] ?? ""}${factText(f)}`),
      ...kit().motion.flatMap((k) => k.says?.(catalogPart(id), standing(catalogPart(id))) ?? []).map((text) => `- ${text}`),
      ...kit().lookups.recipe(catalogPart(id)),
    ] })),
    ...factLines(ids),
  ];
}

export interface LookupOptions {
  model?: string; // whose parts are taken off what is left, for a mechanism
}

const withoutModel = (answer: (words: string[]) => Answer | Promise<Answer>) => (words: string[], model: string | undefined): Answer | Promise<Answer> => (model === undefined ? answer(words) : null);

interface Question {
  form: string;
  answer: (words: string[], model: string | undefined) => Answer | Promise<Answer>; // lines, or null for words and a model that are no such question
  whole?: true; // its answer is never cut
}

const QUESTIONS: Record<string, Question> = {
  part: { form: "part <id...>", answer: withoutModel(lookupPart) },
  colours: { form: "colours", answer: withoutModel(lookupColours) },
  mechanism: { form: "mechanism [<name> ['<options as JSON>' [--model <model>]]]", answer: lookupMechanism },
  holes: { form: 'holes <model> "x <a>..<b>, y <c>..<d>, z <e>..<f>"', answer: withoutModel((words) => lookupHoles(words, MAX_ANSWER)) },
  coverage: { form: "coverage", answer: withoutModel(lookupCoverage), whole: true },
};

// The questions there are: those of the kit, then the engine's own.
const questions = (): Record<string, Question> => ({ ...Object.fromEntries(Object.entries(kit().lookups.questions).map(([word, { form, answer }]) => [word, { form, answer: withoutModel(answer) }])), ...QUESTIONS });

// The answer to a question, at most MAX_ANSWER characters unless it is `whole`; the lines that do not fit are counted in the last one, which names the parts to ask for again. Any other question is refused with the forms there are.
export async function lookup(words: string[], { model }: LookupOptions = {}): Promise<string> {
  const [question = "", ...rest] = words;
  const all = questions();
  const asked = Object.hasOwn(all, question) ? all[question] : null;
  const answer = await asked?.answer(rest, model) ?? null;
  if (answer === null) throw new Error(`lookup answers these questions:\n${Object.values(all).map((q) => `  brickineer lookup ${q.form}`).join("\n")}`);
  const several = answer.filter((a) => typeof a !== "string").length > 1;
  const lines = answer.flatMap((a): { text: string; of?: string }[] => (typeof a === "string" ? [{ text: a }] : a.lines.map((text) => ({ text, of: several ? a.of : undefined }))));
  const text = lines.map((l) => l.text).join("\n");
  if (asked?.whole || text.length <= MAX_ANSWER) return text;
  // What is kept when so many lines are, with the last line.
  const cut = (kept: number): string => {
    const left = lines.slice(kept);
    const parts = [...new Set(left.flatMap(({ of }) => of ?? []))];
    const again = parts.length === 0 ? "ask for less at once" : `ask again for ${parts.slice(0, MAX_NAMED).join(", ")}${parts.length > MAX_NAMED ? ` and ${parts.length - MAX_NAMED} more` : ""}`;
    return [...lines.slice(0, kept).map((l) => l.text), `${left.length} more lines do not fit; ${again}`].join("\n");
  };
  let kept = 0;
  while (cut(kept + 1).length <= MAX_ANSWER) kept += 1;
  return cut(kept);
}
