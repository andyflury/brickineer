// The model's assemblies as a tree. Runs in Node and the browser.
import type { ViewerData } from "./types.ts";

export interface AssemblyNode {
  parent: number | null; // the assembly it is set into, null for the main model
  title: string | null;
  own: number[]; // its instances that are in no assembly set into it
  parts: number[]; // of `own`, the body-0 instances: one per part
  steps: [number, number]; // first and last index of the steps that build it or an assembly set into it
}

type Source = Pick<ViewerData, "assemblies" | "steps" | "instances">;

// One node per assembly, in the order of data.assemblies.
export function assemblyTree(data: Source): AssemblyNode[] {
  const parent = data.assemblies.map((_, a) => data.steps.find((s) => s.placed.includes(a))!.assembly);
  const within = (a: number, ancestor: number): boolean => {
    for (let at: number | null = a; at !== null; at = parent[at]) if (at === ancestor) return true;
    return false;
  };
  return data.assemblies.map((assembly, a) => {
    const children = new Set(data.assemblies.flatMap((c, k) => (parent[k] === a ? c.parts : [])));
    const own = assembly.parts.filter((i) => !children.has(i));
    const indices = data.steps.flatMap((s, i) => (s.assembly !== null && within(s.assembly, a) ? [i] : []));
    return { parent: parent[a], title: assembly.title, own, parts: own.filter((i) => data.instances[i].of === null), steps: [indices[0], indices[indices.length - 1]] };
  });
}
