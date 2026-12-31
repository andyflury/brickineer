// What the files of knowledge/ hold: mechanism classes, facts with their evidence, sources, mined sets and trials.
export const KINDS = ["rule", "range", "limit"] as const; // rule: a mechanism needs it so; range: the designer chooses inside it; limit: what a part bears or delivers
export const BASES = ["geometry", "sets", "measured", "rough", "stated", "formula"] as const; // how the source knows it
export const UNITS = ["studs", "LDU", "cm", "degrees", "N·cm", "N", "g", "rpm", "A", "s", "turns", "links", "grip", "share"] as const; // links: of a tread or a chain; grip: a friction coefficient; share: 0 to 1
export type Status = "untested" | "confirmed" | "failed";
export type Amount = number | [number, number];

export interface Text {
  en: string;
  de?: string; // in German, where there is one
}

export interface Evidence {
  source: string; // id in sources.json
  at?: string; // the place in it: a page of a site, a section, a table, a part file; required on every basis but "sets", where `seen` names the sets
  basis: (typeof BASES)[number];
  value?: Amount; // in the fact's unit
  seen?: { hits: number; of: number; sets: string[]; exceptions: { value: string; sets: string[] }[] }; // basis "sets" only: set numbers such as "42083-1"
}

export interface KnowledgeFact {
  id: string; // kebab-case, permanent, never reused
  class: string | null; // id in classes.json; null: about its parts alone
  parts: string[]; // BrickLink ids
  kind: (typeof KINDS)[number];
  text: Text; // one sentence each; "{value}" stands for the number with its unit
  unit: (typeof UNITS)[number] | null; // null: a sentence without a number
  evidence: Evidence[]; // empty: nobody has measured it
}

export interface MechanismClass {
  id: string;
  group: string;
  name: Text;
  does: Text;
  verbs?: string[]; // what it does in single words, such as reduce or hold; no code reads them
  parts: string[]; // BrickLink ids
}

export interface Source {
  id: string;
  title: string;
  titleDe?: string; // where the title is not the name of a person or a site alone
  url: string | null;
  licence: { name: string; at: string } | null; // at: where it is stated; null: none is known to us
  read: "by script" | "by hand"; // by script: code of ours reads it
  take: string; // what may be taken from it
}

export interface MinedSet {
  set: string;
  name: string;
  year: number;
  files: { url: string; authors: string[]; licence: string }[];
}

export interface Trial {
  id: string;
  date: string; // yyyy-mm-dd
  what: "reading" | "build";
  subject: string; // a model's name, or the part that was measured
  outcome: "held" | "failed"; // a build holds only when it is complete
  mechanisms: string[]; // the names of the mechanisms in it
  facts: string[];
  readings: { fact: string; value: Amount }[]; // in the fact's unit
  report: string; // "#<issue>", or how it reached the maintainer
}
