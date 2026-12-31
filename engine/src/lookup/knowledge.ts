// What the look-up prints from the knowledge base: the facts about parts, and the coverage table.
import { coverage } from "../knowledge/coverage.ts";
import type { CoverageRow } from "../knowledge/coverage.ts";
import { kit } from "../kit.ts";
import { knowledge, sentence } from "../knowledge/load.ts";
import { statusOf } from "../knowledge/status.ts";
import type { Evidence, KnowledgeFact } from "../knowledge/types.ts";
import { restingOn } from "../sketch/mechanisms/define.ts";

// How a source knows what it did not measure exactly; without a word for its basis it stands by its name alone.
const HOW: Partial<Record<Evidence["basis"], string>> = { rough: "roughly measured", stated: "stated", formula: "derived" };

// The sources of a fact in the fewest words, or the readings that stand in their place.
function sourcesOf(f: KnowledgeFact): string[] {
  const { sources, trials } = knowledge();
  if (trials.some((t) => t.readings.some((r) => r.fact === f.id))) return ["read on a real part"];
  const said = f.evidence.map(({ source, basis }) => {
    const { title } = sources.find((s) => s.id === source)!;
    const [name, how] = [title.split(":")[0], HOW[basis]];
    if (how === undefined) return name;
    return /\bforum\b/.test(title) ? `${how} in a forum` : `${how} by ${name}`;
  });
  return [...new Set(said)];
}

// The facts about some parts themselves, a line each with status and source: those without a class and every limit, but none that `factsOf` states. First those whose first part is among them.
export function factLines(parts: string[]): string[] {
  const { facts, trials } = knowledge();
  const { stated } = kit().lookups;
  const own = facts.filter((f) => (f.class === null || f.kind === "limit") && f.parts.some((p) => parts.includes(p)) && !stated.test(f.id));
  const [first, others] = [own.filter((f) => parts.includes(f.parts[0])), own.filter((f) => !parts.includes(f.parts[0]))];
  return [...first, ...others].map((f) => `- ${sentence(f, "en")} (${[statusOf(f, trials, restingOn), ...sourcesOf(f)].join(", ")})`);
}

function rowText({ class: id, facts, notMeasured, sets, mechanisms, open }: CoverageRow): string {
  const counts = Object.entries({ ...facts, "not measured": notMeasured }).filter(([, n]) => n > 0).map(([what, n]) => `${n} ${what}`);
  return `${id}: ${[
    ...(open ? ["open"] : []),
    `facts ${counts.join(", ") || "none"}`,
    ...(sets > 0 ? [`sets ${sets}`] : []),
    ...mechanisms.map((m) => `${m.name} ${m.proven}`),
  ].join("; ")}`;
}

// The coverage table, one line a class; null when more is asked than that.
export const lookupCoverage = (words: string[]): string[] | null => (words.length === 0 ? coverage().map(rowText) : null);
