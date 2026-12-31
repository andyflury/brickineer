// A model folder's SOURCE.md: where an imported or fetched model came from, and the share key of a shared one. Every field is optional; values are one line.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface Source {
  file?: string; // the imported LDraw file's name
  author?: string; // the original author
  sourceUrl?: string; // where the model came from
  licence?: string; // the licence the source gives
  remixOf?: string; // id of the community library model it was fetched from
  appVersion?: string; // the app version the fetched model was written for
  leftOut?: string; // what an import left out: parts the catalog lacks, scaled and mirrored lines
  assumed?: string; // the parts an import took for shock absorbers whose spring the file does not name
  shareKey?: string; // the secret `brickineer share` sends so the library files the next share as a new version
}

const FIELDS = ["file", "author", "sourceUrl", "licence", "remixOf", "appVersion", "leftOut", "assumed", "shareKey"] as const;

// The text on one line: control characters and everything else that ends a line become a space.
export const oneLine = (s: string, max = 300): string => s.replace(/[\u{0}-\u{1f}\u{7f}\u{85}\u{2028}\u{2029}]+/gu, " ").trim().slice(0, max);

export function writeSource(dir: string, source: Source): void {
  const lines = FIELDS.map((k) => [k, oneLine(source[k] ?? "", k === "leftOut" ? Infinity : undefined)]).filter(([, value]) => value !== "").map(([k, value]) => `- ${k}: ${value}`);
  writeFileSync(join(dir, "SOURCE.md"), `# Source\n\n${lines.join("\n")}\n`);
}

// The fields of the folder's SOURCE.md, or null when it has none.
export function readSource(dir: string): Source | null {
  const file = join(dir, "SOURCE.md");
  if (!existsSync(file)) return null;
  const out: Source = {};
  for (const m of readFileSync(file, "utf8").matchAll(/^- (\w+): (.+)$/gm)) if ((FIELDS as readonly string[]).includes(m[1])) out[m[1] as (typeof FIELDS)[number]] = m[2].trim();
  return out;
}
