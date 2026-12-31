// Two gears on shafts at a right angle: which can mesh, where the two lines cross and how each stands to that point.
import type { Line } from "@brickineer/engine/checks/view.ts";
import { addVec, cross, dot, length, scaleVec, subVec } from "@brickineer/engine/math.ts";
import type { Vec3 } from "@brickineer/engine/math.ts";
import { NEAR_MISS, ROUNDING, SPUR_LIKE, TEETH } from "./teeth.ts";
import type { Face, Gear, Meshed } from "./teeth.ts";

export const SEAT_TOLERANCE = 1; // LDU off a bevel or crown seat; measured on the LDraw meshes

// Closest points of two perpendicular lines.
export function closest(a: Line, b: Line): { onA: Vec3; onB: Vec3; gap: number } {
  const n = cross(a.axis, b.axis);
  const d = subVec(b.point, a.point);
  const nn = dot(n, n);
  const onA = addVec(a.point, scaleVec(a.axis, dot(cross(d, b.axis), n) / nn));
  const onB = addVec(b.point, scaleVec(b.axis, dot(cross(d, a.axis), n) / nn));
  return { onA, onB, gap: length(subVec(onB, onA)) };
}

interface Seat {
  stands: number; // LDU from the axis crossing to the gear's centre
  wants: number;
  miss: number;
  away: boolean; // the gear would be seated if its teeth looked towards the crossing
}

export type CrossingKind = "bevel" | "crown"; // of a mesh whose axes intersect

// The faces a gear can meet a partner with whose axis crosses its own: a bevel gear's are its heel pitch circles; in a crown mesh each gear meets the other in its centre plane, from either side.
export const facesOf = (g: Gear, kind: CrossingKind): Face[] => (kind === "bevel" ? g.faces : [1, -1].map((k) => ({ towards: scaleVec(g.line.axis, k), depth: 0 })));

// How far a gear's centre belongs from the crossing of its axis with its partner's, LDU, by a face that looks towards the crossing.
export const seatDistance = (face: Face, partner: Gear): number => partner.radius + face.depth;

// How a gear stands to the crossing of its axis with its partner's: by the face that looks towards the crossing, else by the one that looks away.
function seatOf(g: Gear, partner: Gear, crossing: Vec3, kind: CrossingKind): Seat {
  const seats = facesOf(g, kind).map((face): Seat => {
    const stands = dot(subVec(crossing, g.centre), face.towards);
    const ahead = stands - face.depth;
    const away = ahead < 0;
    return { stands: Math.abs(stands), wants: away ? partner.radius - face.depth : seatDistance(face, partner), miss: Math.abs(Math.abs(ahead) - partner.radius), away };
  });
  return seats.find((s) => !s.away) ?? seats[0];
}

// Notes how two gears stand to each other whose lines are to cross.
export function seated(a: Gear, b: Gear, kind: CrossingKind, out: Meshed): void {
  const { onA, onB, gap } = closest(a.line, b.line);
  const [seatA, seatB] = [seatOf(a, b, onA, kind), seatOf(b, a, onB, kind)];
  const miss = Math.max(gap, seatA.miss, seatB.miss);
  if (miss > NEAR_MISS) return;
  const away = [...(seatA.away ? [a] : []), ...(seatB.away ? [b] : [])];
  if (miss > SEAT_TOLERANCE + ROUNDING || away.length > 0) {
    const [gear, seat] = seatA.miss >= seatB.miss ? [a, seatA] : [b, seatB];
    const off = gap > seat.miss ? { distance: gap, expected: 0, crossing: null } : { distance: seat.stands, expected: seat.wants, crossing: gear };
    out.nearMisses.push({ a, b, ...off, rule: `${kind} seat from the axis crossing`, away });
    return;
  }
  const outwards = (g: Gear, crossing: Vec3): Vec3 => scaleVec(g.line.axis, Math.sign(dot(subVec(g.centre, crossing), g.line.axis)) || 1);
  const contact = addVec(addVec(onA, scaleVec(outwards(b, onB), a.radius)), scaleVec(outwards(a, onA), b.radius));
  out.meshes.push({ a, b, kind, contact, apex: onA, distance: gap, signKnown: true });
}

// How two gears at a right angle can mesh, whichever is named first; null for two that cannot.
export function crossingMesh(a: Gear, b: Gear): "worm" | CrossingKind | null {
  if (TEETH.faced.has(a.type) && TEETH.faced.has(b.type)) return "bevel";
  for (const [g, other] of [[a, b], [b, a]]) if ((g.type === "worm" || g.type === "crown") && SPUR_LIKE.has(other.type)) return g.type;
  return null;
}
