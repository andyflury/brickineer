// Collision check on solid voxels: core cells of two parts must not coincide, away from connections and recognised gear teeth.
import type { CatalogConnector } from "../catalog/types.ts";
import type { Placement } from "../dsl/placement.ts";
import { worldConnector } from "../dsl/seat.ts";
import { kit } from "../kit.ts";
import { dot, subVec } from "../math.ts";
import type { Vec3 } from "../math.ts";
import { levelLdu } from "../sketch/units.ts";
import { boxesTouch, isSolid, overlap, worldBox } from "./overlap.ts";
import type { Box, Overlap } from "./overlap.ts";
import { moveText, nearestMiss } from "./near.ts";
import { checkReport, placeOf } from "./report.ts";
import type { CheckReport, Finding } from "./report.ts";
import { nameOf, refOf } from "./view.ts";
import type { ModelView, PartView } from "./view.ts";

const MIN_VOLUME = 2; // LDU^3 below which an overlap is mesh noise


// Which world points of a pair of parts count: those outside the zones where the two may share space.
type Keep = (a: PartView, b: PartView) => (p: Vec3) => boolean;

// What two placed parts share outside the zones where they may, read at every voxel, or null where they do not collide. The one answer for a pose, drawn or on the way of a sweep.
export function collide(a: Pick<PartView, "catalog">, atA: Placement, b: Pick<PartView, "catalog">, atB: Placement, keep: (p: Vec3) => boolean): Overlap | null {
  const hit = overlap(a.catalog, atA, b.catalog, atB, 1, keep);
  return hit && hit.volume >= MIN_VOLUME ? hit : null;
}

export function findCollisions(view: ModelView, keep: Keep): Finding[] {
  const boxes: Box[] = view.parts.map((p) => worldBox(p.catalog, p));
  const order = view.parts.map((_, i) => i).sort((i, j) => boxes[i].min[0] - boxes[j].min[0]);
  const findings: Finding[] = [];
  for (let x = 0; x < order.length; x += 1) {
    const i = order[x];
    for (let y = x + 1; y < order.length; y += 1) {
      const j = order[y];
      if (boxes[j].min[0] > boxes[i].max[0]) break;
      if (!boxesTouch(boxes[i], boxes[j])) continue;
      const [a, b] = [view.parts[i], view.parts[j]];
      const hit = collide(a, a, b, b, keep(a, b));
      if (!hit) continue;
      const found = collisionFinding(a, b, hit.volume, hit.centroid, null);
      const over = overrun(view, a, a, b, b, hit.centroid);
      if (over) {
        const { inner, end, past } = over;
        const shorter = end.type === kit().shafts.rod ? `one at most ${(end.length - past).toFixed(1)} LDU long with its other end where it is` : "a shorter one";
        findings.push({ ...found, message: `${found.message}: ${overrunText(over, "ends")}`, fix: `Pull ${inner.id} back by ${past.toFixed(1)} LDU, or take ${shorter}.` });
        continue;
      }
      const [later, earlier] = i > j ? [a, b] : [b, a];
      const miss = nearestMiss([later], [earlier], levelLdu());
      findings.push(miss ? { ...found, fix: `${moveText(later.id, miss)} Or move one of them clear of the other.` } : found);
    }
  }
  return findings;
}

// An end of a part that goes past the bottom of a blind hole it is joined to.
export interface Overrun {
  inner: PartView;
  end: CatalogConnector;
  outer: PartView;
  hole: CatalogConnector;
  past: number; // LDU
}

// The overrun of two placed parts, null where neither goes past the bottom of a hole of the other; `at`: the place they collide at, which has to lie past that bottom.
export function overrun(view: ModelView, a: PartView, atA: Placement, b: PartView, atB: Placement, at?: Vec3): Overrun | null {
  for (const c of view.connections) {
    if (c.relation !== "mate" || !(c.a.part === a.id && c.b.part === b.id || c.a.part === b.id && c.b.part === a.id)) continue;
    const ends = [c.a, c.b].map((e) => {
      const [part, placed] = e.part === a.id ? [a, atA] : [b, atB];
      return { part, w: worldConnector(placed, view.connector(e)!) };
    });
    const [male, hole] = ends[0].w.c.gender === "M" ? ends : ends.reverse();
    const beyond = (p: Vec3): number => dot(subVec(p, hole.w.mid), hole.w.axis) - hole.w.c.length / 2;
    const past = beyond(male.w.mid) + male.w.c.length / 2;
    if (!hole.w.c.through && past > 0 && (at === undefined || beyond(at) > 0)) return { inner: male.part, end: male.w.c, outer: hole.part, hole: hole.w.c, past };
  }
  return null;
}

export const overrunText = ({ inner, outer, hole, past }: Overrun, goes: string): string => `${inner.id} ${goes} ${past.toFixed(1)} LDU past the bottom of ${hole.name} of ${outer.id}, which is ${hole.length} LDU deep`;

// A collision in the built pose, or in the motion sweep `during` a stated moment, such as "when the drive train turns 30 degrees".
export function collisionFinding(a: PartView, b: PartView, volume: number, location: Vec3, during: string | null): Finding {
  const where = placeOf(location);
  return {
    severity: "error",
    code: during === null ? "collision" : "sweep-collision",
    message: `${nameOf(a)} and ${nameOf(b)} overlap by ${volume.toFixed(1)} LDU^3 at ${where.join(" ")}${during === null ? "" : ` ${during}`}`,
    parts: [refOf(a), refOf(b)],
    fix: during === null ? "Move one part, or seat it in the other if they are meant to join." : "Give the moving part clearance through its whole turn.",
    location: where,
    volume: Math.round(volume * 10) / 10,
  };
}

// One finding for each kind of part whose drawing is not closed.
const openSolids = (view: ModelView): Finding[] => [...Map.groupBy(view.parts.filter((p) => !isSolid(p.catalog)), (p) => p.part)].map(([part, open]) => ({
  severity: "warning",
  code: "open-solid",
  message: `the drawing of ${part} is not closed, so what stands in it is not found, and it counts too light in the stability check`,
  parts: open.map(refOf),
  fix: "Look at it in a render, on its whole way.",
}));

export function checkCollision(view: ModelView, keep: Keep): CheckReport {
  return checkReport("collision", [...findCollisions(view, keep), ...openSolids(view)], { method: "solid voxels" });
}

