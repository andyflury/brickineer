// `brickineer lookup`: answers one question about parts, colours, ready mechanisms, the free holes of a model or what the knowledge base covers, in text.
import { catalogPart, getPart, PartRefused } from "../catalog/load.ts";
import { seenWords } from "../catalog/seen.ts";
import { familyOf, partLimits } from "../checks/inventory.ts";
import { kit } from "../kit.ts";
import { factsOf, factText } from "../sketch/facts.ts";
import type { Fact } from "../sketch/facts.ts";
import { colourWords, lookupColours } from "./colours.ts";
import { lookupHoles } from "./holes.ts";
import { factLines, lookupCoverage } from "./knowledge.ts";
import { lookupMechanism } from "./mechanism.ts";

export const MAX_ANSWER = 2000; // characters
const LAST_LINE = 60; // characters kept for the line that counts what does not fit

const LEADS: Partial<Record<Fact["name"], string>> = { cells: "cells along x by along z: ", along: "from its - end to its + end: " };

// The facts of parts, owned or not and also of those design refuses, each with the recipe for what is built round it, and after them what the knowledge base says about the parts; null for no part.
function lookupPart(ids: string[]): string[] | null {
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
    ...ids.flatMap((id) => [
      [allowed(id), seenWords(catalogPart(id)) ?? [], colourWords(catalogPart(id)) ?? []].flat().join("; "),
      ...factsOf(catalogPart(id)).map((f) => `- ${LEADS[f.name] ?? ""}${factText(f)}`),
      ...kit().motion.flatMap((k) => k.says?.(catalogPart(id)) ?? []).map((text) => `- ${text}`),
      ...kit().lookups.recipe(catalogPart(id)),
    ]),
    ...factLines(ids),
  ];
}

export interface LookupOptions {
  model?: string; // whose parts are taken off what is left, for a mechanism
}

type Answer = string[] | null;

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

// The answer to a question, at most MAX_ANSWER characters unless it is `whole`; the lines that do not fit are counted in the last one. Any other question is refused with the forms there are.
export async function lookup(words: string[], { model }: LookupOptions = {}): Promise<string> {
  const [question = "", ...rest] = words;
  const all = questions();
  const asked = Object.hasOwn(all, question) ? all[question] : null;
  const lines = await asked?.answer(rest, model) ?? null;
  if (lines === null) throw new Error(`lookup answers these questions:\n${Object.values(all).map((q) => `  brickineer lookup ${q.form}`).join("\n")}`);
  const text = lines.join("\n");
  if (asked?.whole || text.length <= MAX_ANSWER) return text;
  let kept = 0;
  for (let size = LAST_LINE; size + lines[kept].length + 1 <= MAX_ANSWER; kept += 1) size += lines[kept].length + 1;
  return [...lines.slice(0, kept), `${lines.length - kept} more lines do not fit; ask for less at once`].join("\n");
}
