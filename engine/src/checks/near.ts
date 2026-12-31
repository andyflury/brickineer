// The smallest move that would seat a part: how far a connector stands from one it fits.
import type { CatalogConnector } from "../catalog/types.ts";
import { matesOf, ruleOf } from "../dsl/compat.ts";
import { AXIS_DEGREES, joined, measure, worldConnector } from "../dsl/seat.ts";
import type { WorldConnector } from "../dsl/seat.ts";
import { addVec, dot, length, scaleVec, subVec } from "../math.ts";
import type { Vec3 } from "../math.ts";
import { studsText } from "./report.ts";
import { nameOf } from "./view.ts";
import type { PartView } from "./view.ts";

export const REACH = 50; // LDU, the longest move worth naming

export interface Miss {
  part: PartView; // of the side that moves
  connector: string;
  other: PartView;
  otherConnector: string;
  move: Vec3; // LDU
}

const movedBy = (w: WorldConnector, v: Vec3): WorldConnector => ({ ...w, base: addVec(w.base, v), mid: addVec(w.mid, v) });

// The move that puts an end into a hole up to its shoulder.
const homeMove = (end: WorldConnector, hole: WorldConnector): Vec3 => subVec(subVec(hole.mid, scaleVec(end.axis, hole.c.length / 2)), end.base);

// The move of `a` that joins it to `b`, or null when the two do not fit or are not parallel: its middle or its base onto that of `b` where the rule of the pair measures them by these; any other onto the line of `b`, and, where that does not join them, also along it, an end with a shoulder up to that and any other until the shorter one is in over its whole length.
export function seatingMove(a: WorldConnector, b: WorldConnector): Vec3 | null {
  const rule = ruleOf(a.c, b.c);
  if (!rule) return null;
  if (rule.seat === "middle") return subVec(b.mid, a.mid);
  const { degrees, overlap } = measure(a, b);
  if (degrees > AXIS_DEGREES) return null;
  if (rule.seat === "base") return subVec(b.base, a.base);
  const delta = subVec(b.mid, a.mid);
  const along = dot(delta, b.axis);
  const across = subVec(delta, scaleVec(b.axis, along));
  if (joined(movedBy(a, across), b)) return across;
  const whole = rule.collar !== undefined ? (a.c.gender === "M" ? homeMove(a, b) : scaleVec(homeMove(b, a), -1))
    : addVec(across, scaleVec(b.axis, Math.sign(along) * (Math.min(a.c.length, b.c.length) - overlap)));
  return joined(movedBy(a, whole), b) ? whole : null;
}

interface PartEnd {
  part: PartView;
  c: CatalogConnector;
  w: WorldConnector;
}

const endsOf = (parts: PartView[]): PartEnd[] => parts.flatMap((part) => part.catalog.connectors.filter((c) => matesOf(c.type).length > 0).map((c) => ({ part, c, w: worldConnector(part, c) })));

// The smallest move, shorter than `reach`, that joins a connector of `parts` to one of `others`. Null when there is none, or when two of them are joined as they stand.
export function nearestMiss(parts: PartView[], others: PartView[], reach = REACH): Miss | null {
  const targets = endsOf(others);
  let best: Miss | null = null;
  let least = reach;
  for (const a of endsOf(parts)) {
    for (const b of targets) {
      const span = least + (a.c.length + b.c.length) / 2;
      const [p, q] = [a.w.mid, b.w.mid];
      if (Math.abs(p[0] - q[0]) > span || Math.abs(p[1] - q[1]) > span || Math.abs(p[2] - q[2]) > span) continue;
      if (joined(a.w, b.w)) return null;
      const move = seatingMove(a.w, b.w);
      if (!move || length(move) > least - 1e-6) continue;
      least = length(move);
      best = { part: a.part, connector: a.c.name, other: b.part, otherConnector: b.c.name, move };
    }
  }
  return best;
}

// The move as an instruction; `what` moves, with everything joined to it.
export const moveText = (what: string, m: Miss): string =>
  `Move ${what} by ${studsText(m.move)} studs: that seats ${m.connector} of ${nameOf(m.part)} in ${m.otherConnector} of ${nameOf(m.other)}.`;
