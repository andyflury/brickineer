// Two bevel gears on shafts whose lines cross, a toothed face of each towards the crossing.
import type { Test } from "@brickineer/engine/checks/mechanism/kind.ts";
import { dot, polar, scaleVec, subVec } from "@brickineer/engine/math.ts";
import type { Vec3 } from "@brickineer/engine/math.ts";
import { seated } from "./crossing.ts";
import type { Gear, MeshRule } from "./teeth.ts";

const CONE_BAND = 5; // LDU either side of a bevel gear's pitch cone
const CONE_HEEL = 3; // LDU along the pitch cone beyond the heel pitch circle
const CONE_FACE = 9; // LDU along the pitch cone from the heel pitch circle towards the apex

// Within CONE_BAND of a bevel gear's pitch cone, from CONE_HEEL behind its heel pitch circle to CONE_FACE in front of it. The heel pitch circle has the gear's pitch radius and lies the partner's pitch radius from the apex.
function cone(g: Gear, partner: Gear, apex: Vec3): Test {
  const axis = scaleVec(g.line.axis, Math.sign(dot(subVec(g.centre, apex), g.line.axis)) || 1);
  const heel = Math.hypot(g.radius, partner.radius);
  return (p) => {
    const [axial, radial] = polar(p, apex, axis);
    const along = (axial * partner.radius + radial * g.radius) / heel;
    const off = (radial * partner.radius - axial * g.radius) / heel;
    return Math.abs(off) <= CONE_BAND && along >= heel - CONE_FACE && along <= heel + CONE_HEEL;
  };
}

export const BEVEL: MeshRule = {
  stand: (a, b, out) => seated(a, b, "bevel", out),
  zones: ({ a, b, apex }) => [[[a.part.id, cone(a, b, apex!)], [b.part.id, cone(b, a, apex!)]]],
};
