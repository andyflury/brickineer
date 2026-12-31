// The pick list: the parts each submodel needs, for gathering before building, and the part counts. Runs in the browser.
import type { PartLine, ViewerData, ViewerStep } from "./types.ts";

export interface GatherGroup {
  assembly: number | null; // null for the main model
  lines: PartLine[];
}

// One group per scope that adds parts of its own, in the order of each scope's first step. Lines keep first-use order.
export function gatherGroups(steps: ViewerStep[]): GatherGroup[] {
  const groups = new Map<number | null, Map<string, PartLine>>();
  for (const s of steps) {
    if (s.lines.length === 0) continue;
    const lines = groups.get(s.assembly) ?? new Map<string, PartLine>();
    groups.set(s.assembly, lines);
    for (const l of s.lines) {
      const k = `${l.shape}:${l.colour}`;
      const line = lines.get(k);
      if (line) line.count += l.count;
      else lines.set(k, { ...l });
    }
  }
  return [...groups].map(([assembly, lines]) => ({ assembly, lines: [...lines.values()] }));
}

// Identity of a line in the stored ticks: the part's number, name and colour, and its assembly by title and which one of that title it is, or by number without a title. Never the place of a part in a list, which changes with the model.
export function lineKey({ shapes, assemblies }: Pick<ViewerData, "shapes" | "assemblies">, { assembly }: GatherGroup, l: PartLine): string {
  const title = assembly === null ? null : assemblies[assembly].title;
  const scope = title === null ? assembly : [title, assemblies.slice(0, assembly!).filter((a) => a.title === title).length];
  return JSON.stringify([scope, shapes[l.shape].id, shapes[l.shape].name, l.colour]);
}

// The number of parts: one per part, however many bodies it is drawn as, and one per part bent between others.
export const partCount = (data: Pick<ViewerData, "instances" | "strands">): number => data.instances.filter((i) => i.of === null).length + data.strands.filter((s) => s.shape !== undefined).length;

// The instances a part line's picture shows: the line's first part and that part's further bodies; none for a part bent between others.
export function lineInstances(data: Pick<ViewerData, "instances">, line: PartLine): number[] {
  const first = data.instances.findIndex((i) => i.of === null && i.shape === line.shape && i.colour === line.colour);
  return first < 0 ? [] : [first, ...data.instances.flatMap((i, k) => (i.of === first ? [k] : []))];
}
