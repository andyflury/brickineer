// A part that is bent to run between two others, such as a belt or a hose: a designer states it as a string of that part, so it is a part of the model that stands nowhere by itself.
import { kit } from "../kit.ts";
import { LDU_MM, length, subVec } from "../math.ts";
import type { Vec3 } from "../math.ts";
import type { End } from "./model.ts";

export interface Bent {
  part: string; // BrickLink number
  ends: [from: End, to: End];
  closed?: true; // it runs round both and back
  crossed?: true; // of a closed one: its two runs cross between them
  own?: true; // of a model with a scheme: wanted in this colour
}

// Whether a string is one of a part.
export const isBent = <T extends Partial<Bent>>(s: T): s is T & Bent => s.part !== undefined;

// What a string of a part has beyond any other; nothing of one the builders supply.
export const bentOf = (s: Partial<Bent>): Partial<Bent> =>
  (isBent(s) ? { part: s.part, ends: s.ends, ...(s.closed ? { closed: s.closed } : {}), ...(s.crossed ? { crossed: s.crossed } : {}), ...(s.own ? { own: s.own } : {}) } : {});

// The length of a part that is cut from a longer one, cm, rounded up; null for one that is not.
export function cutCm({ part, points }: Pick<Bent, "part"> & { points: Vec3[] }): number | null {
  if (!kit().parts.flexible[part].cut) return null;
  return Math.ceil(points.slice(1).reduce((sum, p, i) => sum + length(subVec(p, points[i])), 0) * (LDU_MM / 10));
}
