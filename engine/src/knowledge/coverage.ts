// The coverage table: how much the knowledge base holds about each class, and which ready mechanisms build it.
import { kit } from "../kit.ts";
import { restingOn } from "../sketch/mechanisms/define.ts";
import { knowledge, known } from "./load.ts";
import { provenBy, statusOf } from "./status.ts";
import type { Status } from "./types.ts";

export interface CoverageRow {
  class: string; // id in classes.json
  facts: Record<Status, number>;
  notMeasured: number; // those of the facts that have a unit and no number
  sets: number; // the official sets its mined facts name, each once
  mechanisms: { name: string; proven: ReturnType<typeof provenBy> }[];
  open: boolean; // neither a mined fact nor a ready mechanism
}

// One row for each class, in the order of classes.json.
export function coverage(from = knowledge()): CoverageRow[] {
  return from.classes.map(({ id }) => {
    const facts = from.facts.filter((f) => f.class === id);
    const statuses = facts.map((f) => statusOf(f, from.trials, restingOn));
    const count = (status: Status): number => statuses.filter((s) => s === status).length;
    const seen = facts.flatMap((f) => f.evidence.flatMap((e) => e.seen ?? []));
    const mechanisms = kit().mechanisms.map((m) => m.declaration).filter((d) => d.classes.includes(id)).map(({ name }) => ({ name, proven: provenBy(name, from.trials) }));
    return {
      class: id,
      facts: { untested: count("untested"), confirmed: count("confirmed"), failed: count("failed") },
      notMeasured: facts.filter((f) => f.unit !== null && known(f.id, from) === null).length,
      sets: new Set(seen.flatMap((s) => s.sets)).size,
      mechanisms,
      open: seen.length === 0 && mechanisms.length === 0,
    };
  });
}
