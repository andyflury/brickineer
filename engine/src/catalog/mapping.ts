// Maps BrickLink part IDs to LDraw files.
import { kit } from "../kit.ts";
import { titleOf } from "./ldraw.ts";
import type { Library } from "./ldraw.ts";
import type { CatalogPart } from "./types.ts";

export interface PartMapping {
  ldraw: string[]; // one or more LDraw part ids; several means an assembly of separate parts
  method: string;
  note: string;
}

// A mapping decision the automatic steps cannot make, with why in its note.
export interface HandMapping extends PartMapping {
  confidence: "high" | "medium" | "low" | "none";
}

// The names of a library's part files, without .dat: those of parts/ itself, not of its subfolders.
export const partNames = (lib: Library): string[] => lib.keys().flatMap((key) => /^parts\/([^/]+)\.dat$/.exec(key)?.[1] ?? []);

// The LDraw parts whose !KEYWORDS lines name a BrickLink id, by that id in lower case. A file whose title begins with ~ or =, such as a moved part or an alias, is left out.
export function buildKeywordIndex(lib: Library): Record<string, string[]> {
  const index = new Map<string, string[]>();
  for (const part of partNames(lib)) {
    const lines = lib.lines(`${part}.dat`)!;
    if (/^[~=]/.test(titleOf(lines))) continue;
    for (const line of lines) {
      if (line.startsWith("1 ") || line.startsWith("3 ") || line.startsWith("4 ")) break;
      if (!line.startsWith("0 !KEYWORDS")) continue;
      for (const m of line.matchAll(/\bBrickLink\s+([A-Za-z0-9-]+)/gi)) {
        const key = m[1].toLowerCase();
        const list = index.get(key) ?? [];
        if (!list.includes(part)) list.push(part);
        index.set(key, list);
      }
    }
  }
  return Object.fromEntries(index);
}

function followMoved(lib: Library, id: string): { id: string; moved: boolean } {
  let current = id;
  let moved = false;
  for (let i = 0; i < 6; i += 1) {
    const target = lib.read(`${current}.dat`)?.isMovedTo;
    if (!target) break;
    current = target.replace(/\.dat$/i, "");
    moved = true;
  }
  return { id: current, moved };
}

const titleTokens = (s: string): Set<string> =>
  new Set(s.toLowerCase().replace(/[^a-z0-9/ ]/g, " ").split(/\s+/).filter((t) => t.length > 1 && !kit().parts.common.includes(t)));

// Share of the shorter name's tokens that appear in the other name.
export function nameAgreement(a: string, b: string): number {
  const ta = titleTokens(a);
  const tb = titleTokens(b);
  if (!ta.size || !tb.size) return 0;
  const [small, large] = ta.size <= tb.size ? [ta, tb] : [tb, ta];
  let hit = 0;
  for (const t of small) if (large.has(t)) hit += 1;
  return hit / small.size;
}

// The parts nobody has reviewed whose name and LDraw title agree in no word, so that the shape may be another part's.
export const unlikeShapes = (parts: CatalogPart[]): CatalogPart[] => parts.filter((p) => p.verification.review === null && nameAgreement(p.name, p.ldrawTitle) === 0);

export class Mapper {
  private readonly lib: Library;
  private readonly keywords: Map<string, string[]>;

  constructor(lib: Library, keywords: Record<string, string[]>) {
    this.lib = lib;
    this.keywords = new Map(Object.entries(keywords));
  }

  // `hand` is the library's mapping of the part, which replaces the automatic steps.
  map(id: string, inventoryName: string, hand?: HandMapping): PartMapping {
    if (hand) return { ldraw: hand.ldraw, method: hand.method, note: hand.note };

    const key = id.toLowerCase();
    if (this.lib.has(`${key}.dat`)) {
      const { id: resolved, moved } = followMoved(this.lib, key);
      const title = this.lib.read(`${resolved}.dat`)?.title ?? "";
      const score = nameAgreement(inventoryName, title);
      return { ldraw: [resolved], method: moved ? "direct+moved" : "direct", note: `${moved ? `Moved from ${key}. ` : ""}Name agreement ${score.toFixed(2)}` };
    }

    const named = this.keywords.get(key)?.find((part) => this.lib.has(`${part}.dat`));
    if (named !== undefined) return { ldraw: [named], method: "ldraw-keyword", note: `LDraw !KEYWORDS names BrickLink ${id}` };

    return { ldraw: [], method: "unmapped", note: "" };
  }
}
