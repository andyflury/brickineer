// Whether a fact or a mechanism held on real bricks, from the recorded trials alone.
import type { KnowledgeFact, Status, Trial } from "./types.ts";

// The outcome of the latest trial by date, and of the last in the list among those of one day.
const latest = (trials: Trial[]): Trial["outcome"] | undefined => trials.reduce<Trial | undefined>((a, t) => (a === undefined || t.date >= a.date ? t : a), undefined)?.outcome;

// `restingOn` gives the names of the mechanisms that rest on a fact.
export function statusOf(f: KnowledgeFact, trials: Trial[], restingOn: (factId: string) => string[]): Status {
  const mechanisms = restingOn(f.id);
  const outcome = latest(trials.filter((t) => t.facts.includes(f.id) || t.readings.some((r) => r.fact === f.id) || t.mechanisms.some((m) => mechanisms.includes(m))));
  return outcome === undefined ? "untested" : outcome === "held" ? "confirmed" : "failed";
}

export function provenBy(mechanism: string, trials: Trial[]): "proven" | "unproven" {
  return latest(trials.filter((t) => t.what === "build" && t.mechanisms.includes(mechanism))) === "held" ? "proven" : "unproven";
}
