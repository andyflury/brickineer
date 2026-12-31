// The screw of a linear actuator: a turn of its input against its housing moves its rod, and the rod turns nothing back.
import type { CatalogPart } from "@brickineer/engine/catalog/types.ts";
import { PLAIN } from "@brickineer/engine/checks/mechanism/kind.ts";
import type { Coupling, MotionKind } from "@brickineer/engine/checks/mechanism/kind.ts";
import { slideRange } from "@brickineer/engine/checks/mechanism/network.ts";
import { facesOn, lineOf } from "@brickineer/engine/checks/view.ts";
import type { PartView } from "@brickineer/engine/checks/view.ts";
import { movePoint, mulVec, scaleVec, ZERO } from "@brickineer/engine/math.ts";
import { UNTURNED } from "./worm.ts";

const FIX = "Let all actuators of the drive stand alike, and put each universal joint level with the pin its actuator swings about.";

// The faces of the input, which turn in the housing.
const inputFaces = (part: CatalogPart): string[] => (part.actuator ? facesOn(part, part.actuator.input) : []);

const isHousing = (p: PartView): boolean => p.catalog.actuator !== undefined && p.catalog.slide !== undefined;

// The rod runs out of its housing by the advance times the turns of the input against the housing.
function screwCoupling(housing: PartView, rod: PartView, input: string): Coupling {
  const { advanceLdu, derived } = housing.catalog.actuator!;
  const lead = advanceLdu / (2 * Math.PI); // LDU per radian
  const axis = mulVec(housing.rotation, housing.catalog.slide!.axis);
  return {
    ...PLAIN, kind: "screw", parts: [input, housing.id, rod.id], shafts: [input],
    thread: { turned: input, against: housing.id, of: housing.id, from: "its rod", fix: UNTURNED },
    inside: { of: housing.id, fix: FIX },
    thrust: { input, housing: housing.id, rod: rod.id, advanceLdu, slowest: derived?.slowest ?? null },
    terms: (at) => {
      const m = at(housing.id);
      const along = mulVec(m.rotation, axis);
      const centre = movePoint(m, housing.position);
      const turn = scaleVec(along, lead);
      return [{ part: rod.id, at: centre, force: along, moment: ZERO }, { part: housing.id, at: centre, force: scaleVec(along, -1), moment: turn }, { part: input, at: centre, force: ZERO, moment: scaleVec(turn, -1) }];
    },
  };
}

export const SCREW: MotionKind = {
  name: "screw",
  couplings: (view) => view.parts.filter(isHousing).flatMap((housing) => {
    const rod = view.parts.find((q) => q.record === housing.record && q !== housing);
    const faces = inputFaces(housing.catalog);
    const mate = view.mated().find((c) => [c.a, c.b].some((e) => e.part === housing.id && faces.includes(e.connector)));
    return rod && mate ? [screwCoupling(housing, rod, mate.a.part === housing.id ? mate.b.part : mate.a.part)] : [];
  }),
  joint: (view, c) => ([c.a, c.b].some((e) => inputFaces(view.part(e.part).catalog).includes(e.connector))
    ? { type: "cylindrical", range: slideRange(view, c, lineOf(view, c).axis), rangeOf: "the axle's hold in the actuator's input" }
    : null),
  // One with nothing in its input keeps its extension.
  still: (view, couplings) => {
    const driven = new Set(couplings.flatMap((c) => c.thrust?.housing ?? []));
    return view.parts.filter((h) => isHousing(h) && !driven.has(h.id)).flatMap((h) => view.parts.filter((q) => q.record === h.record).map((q): [string, string] => [h.id, q.id]));
  },
};
