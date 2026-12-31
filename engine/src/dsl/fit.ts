// What a part would join at a placement: the connectors of standing parts, looked up by place.
import type { CatalogPart } from "../catalog/types.ts";
import { dot, subVec } from "../math.ts";
import type { Vec3 } from "../math.ts";
import { jointOf, matesOf, ruleOf } from "./compat.ts";
import type { Placement } from "./placement.ts";
import { AXIS_DEGREES, axleRollFault, joined, LINE_TOLERANCE, measure, worldConnector } from "./seat.ts";
import type { WorldConnector } from "./seat.ts";

const CELL = 40; // LDU
const PAD = 1; // LDU round a connector, and
const LEAN = Math.sin((AXIS_DEGREES * Math.PI) / 180); // of its half length, by which another that counts as parallel may lie off its line at the far end

export interface Joins {
  count: number; // connectors seated in one of a standing part
  wrong: number; // of those, crosses that are no quarter turn in their hole and ends with their shoulder in it
  loose: number; // of those, ends without a shoulder that turn in their hole
  depth: number; // LDU the seated connectors share
  owners: Set<number>; // of the parts joined
}

// A connector that can mate, where its part stands.
export interface Seat extends WorldConnector {
  owner: number; // the part's
  nth: number; // among the connectors of its part
  cells: string[]; // those its box reaches into
}

// The cells of a connector's box.
function cellsOf(w: WorldConnector): string[] {
  const [lo, hi] = [[0, 0, 0], [0, 0, 0]];
  const pad = PAD + (w.c.length / 2) * LEAN;
  for (let i = 0; i < 3; i += 1) {
    const reach = (Math.abs(w.axis[i]) * w.c.length) / 2;
    lo[i] = Math.floor((Math.min(w.base[i], w.mid[i] - reach) - pad) / CELL);
    hi[i] = Math.floor((Math.max(w.base[i], w.mid[i] + reach) + pad) / CELL);
  }
  const out: string[] = [];
  for (let x = lo[0]; x <= hi[0]; x += 1) for (let y = lo[1]; y <= hi[1]; y += 1) for (let z = lo[2]; z <= hi[2]; z += 1) out.push(`${x},${y},${z}`);
  return out;
}

// The seats of a part at a placement, in the order of its connectors.
export const seatsOf = (owner: number, part: CatalogPart, at: Placement): Seat[] => part.connectors.flatMap((c, nth) => {
  if (matesOf(c.type).length === 0) return [];
  const own = worldConnector(at, c);
  return [{ ...own, owner, nth, cells: cellsOf(own) }];
});

// Whether two seated connectors cannot be put together: a cross that is no quarter turn, or an end whose shoulder lies inside the hole.
function wrong(a: WorldConnector, b: WorldConnector): boolean {
  const collar = ruleOf(a.c, b.c)?.collar;
  const [end, hole] = a.c.gender === "M" ? [a, b] : [b, a];
  if (collar !== undefined && Math.abs(dot(subVec(end.base, hole.mid), hole.axis)) < hole.c.length / 2 - collar) return true;
  return axleRollFault(a, b) !== null;
}

// The connectors of the parts that stand so far, each part under the number its caller gives it.
export class Standing {
  private readonly cells = new Map<string, Seat[]>();

  add(seats: Seat[]): void {
    for (const seat of seats) for (const k of seat.cells) {
      const list = this.cells.get(k);
      if (list) list.push(seat);
      else this.cells.set(k, [seat]);
    }
  }

  private near(cells: string[]): Seat[] {
    return [...new Set(cells.flatMap((k) => this.cells.get(k) ?? []))];
  }

  // The seats of other parts that a seat is joined to.
  joinedTo(own: Seat): Seat[] {
    return this.near(own.cells).filter((s) => s.owner !== own.owner && joined(own, s));
  }

  // What a part would join, the standing part numbered `but` left out.
  joins(part: CatalogPart, at: Placement, but = -1): Joins {
    const out: Joins = { count: 0, wrong: 0, loose: 0, depth: 0, owners: new Set() };
    for (const own of seatsOf(but, part, at)) for (const s of this.joinedTo(own)) {
      out.count += 1;
      out.owners.add(s.owner);
      out.depth += measure(own, s).overlap;
      if (wrong(own, s)) out.wrong += 1;
      if (jointOf(own.c, s.c) === "rotary" && ruleOf(own.c, s.c)!.collar === undefined) out.loose += 1;
    }
    return out;
  }

  // The cross directions of the axles and cross holes on a connector's line that share some of its length.
  crosses(own: WorldConnector): Vec3[] {
    return this.near(cellsOf(own)).filter((s) => {
      if (s.c.type !== "axle" && s.c.type !== "axle-hole") return false;
      const { degrees, lateral, overlap } = measure(own, s);
      return degrees <= AXIS_DEGREES && lateral <= LINE_TOLERANCE && overlap > 0;
    }).map((s) => s.ref);
  }
}

// Whether a part joins better one way than another: nothing wrong, then more connectors, then fewer loose ones, then deeper ones.
export function better(a: Joins, b: Joins): boolean {
  if (a.wrong !== b.wrong) return a.wrong < b.wrong;
  if (a.count !== b.count) return a.count > b.count;
  return a.loose !== b.loose ? a.loose < b.loose : a.depth > b.depth + 1e-3;
}
