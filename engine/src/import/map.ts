// Maps the LDraw parts of an imported file to catalog parts.
import type { CatalogPart } from "../catalog/types.ts";
import type { Placement } from "../dsl/placement.ts";
import type { Fault, LdrawRef } from "./parse.ts";

const SAME_POSITION = 0.01; // LDU
const SAME_ROTATION = 1e-4;

export interface MappedPart {
  part: CatalogPart;
  refs: LdrawRef[]; // the lines it was read from; several for a part of several LDraw files or one drawn as its pieces
  at?: Placement & { color: number }; // the part's own frame and colour, of a part drawn as its pieces; else they are the first line's
  assumed?: true; // the file names no piece that tells the part from others of its kind
}

export interface Unmapped {
  ldraw: string;
  count: number;
  lines: number[];
  fault?: Fault; // set when the lines cannot be placed, whatever the catalog holds
  holds?: number; // parts in a submodel left out by its fault
}

// A part file's name without its folder, its ending and a set number before it, as in "42083 - 55615.dat"; a submodel's name stays whole.
export const ldrawId = (file: string): string => file.replace(/^parts\//, "").replace(/^(?:\d+(?:-\d+)? - )?(.*)\.dat$/, "$1");

// Catalog parts by LDraw id: a part drawn by that one file, else a part whose BrickLink id it is, unless LDraw's file of that number is one of the part's pieces, else a part that names it as equivalent.
export function partIndex(catalog: Iterable<CatalogPart>): Map<string, CatalogPart> {
  const parts = [...catalog].filter((p) => p.ldraw.length === 1);
  const index = new Map<string, CatalogPart>();
  const put = (id: string, p: CatalogPart): void => {
    if (!index.has(id.toLowerCase())) index.set(id.toLowerCase(), p);
  };
  for (const p of parts) put(p.ldraw[0], p);
  for (const p of parts) if (!p.bodies?.some((b) => b.pieces.some((x) => x.file.toLowerCase() === p.id.toLowerCase()))) put(p.id, p);
  for (const p of parts) for (const e of p.equivalentTo ?? []) put(e, p);
  return index;
}

export const sameTransform = (a: Placement, b: Placement): boolean =>
  a.position.every((v, i) => Math.abs(v - b.position[i]) <= SAME_POSITION) && a.rotation.every((v, i) => Math.abs(v - b.rotation[i]) <= SAME_ROTATION);

// Parts of several LDraw files, such as a wheel with its tyre, are found as one line per file at one transform; every other line maps on its own. Results keep the order of each part's first line.
export function mapRefs(refs: LdrawRef[], catalog: CatalogPart[], index: Map<string, CatalogPart>): { parts: MappedPart[]; unmapped: LdrawRef[] } {
  const used = new Set<LdrawRef>();
  const found: MappedPart[] = [];
  for (const assembly of catalog.filter((p) => p.ldraw.length > 1 && !p.bodies)) {
    const [head, ...others] = assembly.ldraw.map((id) => id.toLowerCase());
    for (const r of refs) {
      if (used.has(r) || ldrawId(r.file) !== head) continue;
      const mates = others.map((id) => refs.find((o) => !used.has(o) && o !== r && ldrawId(o.file) === id && sameTransform(o, r)));
      if (mates.some((m) => !m)) continue;
      const group = [r, ...(mates as LdrawRef[])];
      group.forEach((g) => used.add(g));
      found.push({ part: assembly, refs: group });
    }
  }
  const unmapped: LdrawRef[] = [];
  for (const r of refs) {
    if (used.has(r)) continue;
    const part = index.get(ldrawId(r.file));
    if (part) found.push({ part, refs: [r] });
    else unmapped.push(r);
  }
  return { parts: found.sort((a, b) => a.refs[0].line - b.refs[0].line), unmapped };
}

// One entry per LDraw id and fault, in line order. `holds` says how many parts a submodel holds, and null for a part.
export function tallyUnmapped(refs: LdrawRef[], holds: (file: string) => number | null = () => null): Unmapped[] {
  const by = new Map<string, Unmapped>();
  for (const r of refs) {
    const id = ldrawId(r.file);
    const key = `${id}|${r.fault ?? ""}`;
    let u = by.get(key);
    if (!u) {
      const parts = holds(r.file);
      u = { ldraw: id, count: 0, lines: [], ...(r.fault ? { fault: r.fault } : {}), ...(parts === null ? {} : { holds: parts }) };
      by.set(key, u);
    }
    u.count += 1;
    u.lines.push(r.line);
  }
  return [...by.values()].sort((a, b) => a.lines[0] - b.lines[0]);
}
