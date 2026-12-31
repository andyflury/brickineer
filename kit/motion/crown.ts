// A crown gear with a spur gear whose shaft line crosses its own.
import { seated } from "./crossing.ts";
import { band, TOOTH_BAND } from "./teeth.ts";
import type { MeshRule } from "./teeth.ts";

const CROWN_RING = 6; // LDU either side of a crown gear's pitch radius

export const CROWN: MeshRule = {
  stand: (a, b, out) => seated(a, b, "crown", out),
  zones: ({ a, b }) => {
    const [crown, spur] = a.type === "crown" ? [a, b] : [b, a];
    return [[[spur.part.id, band(spur)], [crown.part.id, band(crown, TOOTH_BAND, CROWN_RING)]]];
  },
};
