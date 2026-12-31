// The turns of a part that meet what its author said of it, the lines and faces of a part they are said of, and where a part on studs stands.
import type { CatalogConnector, CatalogPart } from "../catalog/types.ts";
import { isBore } from "../dsl/compat.ts";
import type { Placement } from "../dsl/placement.ts";
import { kit } from "../kit.ts";
import { addVec, cross, dot, frameOf, length, MAIN_DIRECTIONS, mulMat, mulVec, scaleVec, subVec, transpose, unit } from "../math.ts";
import type { Mat3, Vec3 } from "../math.ts";
import type { Cell } from "./cells.ts";
import { flip, levelLdu, toLdu, unitLdu } from "./units.ts";
import type { Heading } from "./units.ts";

export const UP: Vec3 = [0, -1, 0]; // the side a part's studs face
export const FRONT: Vec3 = [0, 0, -1];
const WITHIN = 0.99996; // cosine of half a degree
const LINE = 0.5; // LDU between connectors on one line

const parallel = (a: Vec3, b: Vec3): boolean => length(cross(a, b)) < 0.01;

export interface Wish {
  aim?: { from: Vec3; to: Vec3 }; // a direction in the part, and where it points
  axis?: { own: Vec3; to: Heading }; // a connector's axis, and where it points
  up?: Vec3; // where the part's stud side faces, as near as the rest allows
  front?: Vec3; // where its front, the +z of a sketch, faces, as near as the rest allows
  roll?: Vec3; // the part's direction that lies along a main direction of the frame when nothing else says how it is turned about its axis; any main direction of the part by default
}

const trace = (m: Mat3): number => m[0] + m[4] + m[8];

// Every turn of a part that meets the wish, the one nearest to the part as drawn first. The first of aim, axis, up and front that is given is met exactly, the next one that can still turn the part as near as it comes; the axis must hold to half a degree.
export function orientations(wish: Wish): Mat3[] {
  const goals: [own: Vec3, to: Vec3[]][] = [];
  if (wish.aim) goals.push([unit(wish.aim.from), [unit(wish.aim.to)]]);
  if (wish.axis) goals.push([wish.axis.own, wish.axis.to.signed ? [wish.axis.to.dir] : [wish.axis.to.dir, scaleVec(wish.axis.to.dir, -1)]]);
  if (wish.up) goals.push([UP, [wish.up]]);
  if (wish.front) goals.push([FRONT, [wish.front]]);
  const [[own, to], ...rest]: typeof goals = goals.length > 0 ? goals : [[UP, MAIN_DIRECTIONS]];
  const found: Mat3[] = [];
  for (const first of to) {
    const open = rest.find(([o, t]) => !parallel(o, own) && t.some((v) => !parallel(v, first)));
    const seconds: typeof goals = open ? [open] : (wish.roll ? [wish.roll] : MAIN_DIRECTIONS).map((o) => [o, MAIN_DIRECTIONS]);
    for (const [o, t] of seconds) for (const v of t) {
      if (!parallel(o, own) && !parallel(v, first)) found.push(mulMat(frameOf(first, v), transpose(frameOf(own, o))));
    }
  }
  let left = found;
  const { axis } = wish;
  if (axis) {
    left = left.filter((r) => {
      const c = dot(mulVec(r, unit(axis.own)), axis.to.dir);
      return (axis.to.signed ? c : Math.abs(c)) >= WITHIN;
    });
  }
  for (const [o, goal] of [[UP, wish.up], [FRONT, wish.front]] as const) {
    if (!goal) continue;
    const best = Math.max(...left.map((r) => dot(mulVec(r, o), goal)));
    left = left.filter((r) => dot(mulVec(r, o), goal) > best - 1e-6);
  }
  const out: Mat3[] = [];
  for (const r of left) if (!out.some((s) => s.every((v, i) => Math.abs(v - r[i]) < 1e-6))) out.push(r);
  return out.sort((a, b) => trace(b) - trace(a));
}

// The part's direction that points to the + end of a line in a sketch: its right, its top or its front, whichever the line lies nearest to.
export function plusEnd(axis: Vec3): Vec3 {
  const main = flip(axis).reduce((m, v) => (Math.abs(v) > Math.abs(m) + 1e-6 ? v : m), 0);
  return main < 0 ? scaleVec(axis, -1) : axis;
}

// The longest straight row of parallel holes of a part, in the order of the catalog's names; the one hole of a part with one, none of a part without.
export function holeRow(part: CatalogPart): CatalogConnector[] {
  const holes = part.connectors.filter(isBore);
  let best = holes.slice(0, 1);
  for (const [n, a] of holes.entries()) for (const b of holes.slice(n + 1)) {
    const line = subVec(b.mid, a.mid);
    if (!parallel(a.axis, b.axis) || length(line) < 1 || parallel(unit(line), a.axis)) continue;
    const dir = unit(line);
    const row = holes.filter((c) => parallel(c.axis, a.axis) && length(cross(subVec(c.mid, a.mid), dir)) < LINE);
    if (row.length > best.length) best = row.sort((p, q) => dot(subVec(p.mid, q.mid), dir));
  }
  return best;
}

export interface Core {
  connector: CatalogConnector; // the line's main connector
  axis: Vec3; // of the line, towards its + end
  mid: Vec3; // the middle of everything on the line
}

// The line through a part's middle: its pin or axle, or the bore nearest to its origin. Null for a part without one.
export function coreOf(part: CatalogPart): Core | null {
  const { ends } = kit().shafts;
  const list = part.connectors.filter((c) => ends.includes(c.type));
  if (list.length === 0) return null;
  const off = (c: CatalogConnector): number => Math.round(length(cross(c.mid, c.axis)));
  const main = [...list].sort((a, b) => off(a) - off(b) || ends.indexOf(a.type) - ends.indexOf(b.type) || b.length - a.length)[0];
  const axis = plusEnd(main.axis);
  const row = list.filter((c) => parallel(c.axis, axis) && length(cross(subVec(c.mid, main.mid), axis)) < LINE);
  // A shaft's connectors end short of its middle and of its tips, which lie on multiples of the widest collar there is.
  const collar = Math.max(0, ...kit().joints.map((rule) => rule.collar ?? 0));
  const end = (v: number): number => (isBore(main) || collar === 0 ? v : Math.round(v / collar) * collar);
  const at = (c: CatalogConnector): number => dot(c.mid, axis);
  const middle = (end(Math.min(...row.map((c) => at(c) - c.length / 2))) + end(Math.max(...row.map((c) => at(c) + c.length / 2)))) / 2;
  return { connector: main, axis, mid: addVec(main.mid, scaleVec(axis, middle - at(main))) };
}

// The underside of a part, as the bases of its body's lowest anti-studs, turned; none for a part whose body stands on no studs. The plug on a flexible cable is not its body.
export function underside(part: CatalogPart, rotation: Mat3): Vec3[] {
  const onPlug = (c: CatalogConnector): boolean => part.flexible !== undefined && kit().parts.cable.plugUnder.test(c.source);
  const under = part.connectors.filter((c) => c.type === "anti-stud" && dot(c.axis, UP) > 0.999 && !onPlug(c)).map((c) => mulVec(rotation, c.base));
  const low = Math.max(...under.map((v) => v[1]));
  return under.filter((v) => v[1] > low - 1);
}

// Where a part on studs stands in a turn, the lowest corner of its cells at `cell` and its underside `level` levels above y 0; null for a part without an underside.
export function onStuds(part: CatalogPart, rotation: Mat3, cell: Cell, level: number): Placement | null {
  const under = underside(part, rotation);
  if (under.length === 0) return null;
  const corner: Vec3 = [Math.min(...under.map((v) => v[0])), under[0][1], Math.max(...under.map((v) => v[2]))];
  return { rotation, position: subVec(toLdu([cell[0] + 0.5, (level * levelLdu()) / unitLdu(), cell[1] + 0.5]), corner) };
}
