// A worm beside its wheel, the two shafts square to each other.
import type { Coupling } from "@brickineer/engine/checks/mechanism/kind.ts";
import { across, addVec, dot, movePoint, mulVec, scaleVec, subVec, unit } from "@brickineer/engine/math.ts";
import { closest } from "./crossing.ts";
import { spurDistance, SPUR_TOLERANCE } from "./spur.ts";
import { AXIS_TOLERANCE, band, FACE_OVERLAP, NEAR_MISS, ROUNDING } from "./teeth.ts";
import type { Gear, Meshed, MeshRule } from "./teeth.ts";

// How far a worm's axis runs from its wheel's, LDU.
export const wormDistance = (worm: Gear, wheel: Gear): number => spurDistance(wheel.teeth, worm.spacedAs!);

function stand(a: Gear, b: Gear, out: Meshed): void {
  const [worm, gear] = a.type === "worm" ? [a, b] : [b, a];
  const { onA, onB, gap } = closest(worm.line, gear.line);
  const expected = wormDistance(worm, gear);
  if (Math.abs(dot(subVec(gear.centre, onB), gear.line.axis)) >= FACE_OVERLAP) return;
  if (Math.abs(dot(subVec(worm.centre, onA), worm.line.axis)) > worm.bore.length / 2) return;
  if (gap > expected + NEAR_MISS || gap < AXIS_TOLERANCE) return;
  if (Math.abs(gap - expected) > SPUR_TOLERANCE + ROUNDING) {
    out.nearMisses.push({ a: worm, b: gear, distance: gap, expected, rule: `worm ${worm.part.part} spaced as a ${worm.spacedAs} tooth gear`, away: [] });
    return;
  }
  out.meshes.push({ a: worm, b: gear, kind: "worm", contact: onA, distance: gap });
}

// A turn of the worm moves its wheel's teeth by one tooth along the worm. The thread is right-handed: a worm that turns right-handed about an axis draws the teeth against it.
function wormTerms(worm: Gear, wheel: Gear): Coupling["terms"] {
  const lead = wheel.radius / wheel.teeth; // LDU per radian of the worm
  return (at) => {
    const [mw, mg] = [at(worm.part.id), at(wheel.part.id)];
    const [cw, cg] = [movePoint(mw, worm.centre), movePoint(mg, wheel.centre)];
    const x = mulVec(mw.rotation, worm.line.axis);
    const foot = addVec(cw, scaleVec(x, dot(subVec(cg, cw), x)));
    const contact = addVec(cg, scaleVec(unit(across(subVec(foot, cg), mulVec(mg.rotation, wheel.line.axis))), wheel.radius));
    const turn = scaleVec(x, -lead);
    return [{ part: wheel.part.id, at: contact, force: x, moment: turn }, { part: worm.part.id, at: contact, force: scaleVec(x, -1), moment: scaleVec(turn, -1) }];
  };
}

export const UNTURNED = "Drive the worm or the actuator's input, or take it out."; // what to do where a drive turns a thread from its far side

export const WORM: MeshRule = {
  stand,
  traits: ({ a: worm, b: wheel }) => ({ terms: wormTerms(worm, wheel), thread: { turned: worm.part.id, against: null, of: worm.part.id, from: "its worm wheel", fix: UNTURNED } }),
  zones: ({ a, b }) => [a, b].map((g) => [[g.part.id, band(g)]]),
};
