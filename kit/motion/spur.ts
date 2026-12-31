// Two gears side by side on parallel shafts.
import type { Finding } from "@brickineer/engine/checks/report.ts";
import { addVec, dot, length, scaleVec, subVec, unit } from "@brickineer/engine/math.ts";
import { unitLdu } from "@brickineer/engine/sketch/units.ts";
import { AXIS_TOLERANCE, band, FACE_OVERLAP, gearRef, NEAR_MISS, pitchRadius, ROUNDING, SPUR_LIKE } from "./teeth.ts";
import type { Gear, Mesh, Meshed, MeshRule } from "./teeth.ts";

export const SPUR_TOLERANCE = 1; // LDU; uncertain, set from the rule's lattice distances, not from a physical mesh
const SPUR_WIDE = 1.6; // LDU beyond the rule up to which two parallel gears still mesh, with a warning; the widest mesh in official set files, not tested on bricks

// Axle distance at which two parallel spur gears mesh, LDU: (z1 + z2) / 16 studs.
export const spurDistance = (z1: number, z2: number): number => pitchRadius(z1 + z2);

// How teeth mesh that stand `over` LDU further apart than the rule, less when negative: "even" to within `line` either way, "wide" up to `wide` beyond it; null: not at all.
export const fitOf = (over: number, line: number, wide: number): "even" | "wide" | null =>
  Math.abs(over) <= line + ROUNDING ? "even" : over > 0 && over <= wide + ROUNDING ? "wide" : null;

function stand(a: Gear, b: Gear, out: Meshed): void {
  if (!SPUR_LIKE.has(a.type) || !SPUR_LIKE.has(b.type)) return;
  const delta = subVec(b.centre, a.centre);
  const axial = dot(delta, a.line.axis);
  if (Math.abs(axial) >= FACE_OVERLAP) return;
  const distance = length(subVec(delta, scaleVec(a.line.axis, axial)));
  const expected = spurDistance(a.teeth, b.teeth);
  if (distance < AXIS_TOLERANCE || distance > expected + NEAR_MISS) return;
  const over = distance - expected;
  const fit = fitOf(over, SPUR_TOLERANCE, SPUR_WIDE);
  if (fit === null) {
    out.nearMisses.push({ a, b, distance, expected, rule: "(z1 + z2) / 16 studs", away: [] });
    return;
  }
  const contact = addVec(a.centre, scaleVec(unit(subVec(delta, scaleVec(a.line.axis, axial))), a.radius));
  out.meshes.push({ a, b, kind: "spur", contact, distance, signKnown: true, ...(fit === "wide" ? { wide: over } : {}) });
}

export const SPUR: MeshRule = {
  stand,
  zones: ({ a, b }) => [a, b].map((g) => [[g.part.id, band(g)]]),
};

// Two that mesh `wide` LDU further apart than the rule.
export function wideFinding({ a, b, distance, contact }: Mesh, wide: number): Finding {
  const rule = distance - wide;
  return {
    severity: "warning", code: "wide-mesh",
    message: `${a.part.part} (${a.teeth}t) and ${b.part.part} (${b.teeth}t) mesh ${wide.toFixed(2)} LDU wide: they are ${(rule + wide).toFixed(2)} LDU apart, the rule gives ${rule.toFixed(2)}, so their teeth reach less deep into each other`,
    parts: [gearRef(a), gearRef(b)], fix: `Change the spacing to ${(rule / unitLdu()).toFixed(3)} studs.`, location: contact,
  };
}
