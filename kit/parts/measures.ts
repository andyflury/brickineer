// The measures of the stud grid, of a brick, a plate and their studs, the steps between the places a shaft can have on the grid, and what the plastic weighs.
import type { Grid, Layer } from "@brickineer/engine/kit.ts";

export const STUD = 20; // LDU
export const LEVEL = 8; // LDU, one plate
export const DENSITY = 1.05e-3; // g/mm^3, ABS

export const LAYER: Layer = { high: { brick: 3, plate: 1 }, stud: { high: 4, room: 6.6, core: 5.9 } };

export const GRID: Grid = {
  unit: STUD, level: LEVEL,
  rows: {
    bricks: { across: 1, up: LEVEL / STUD, says: "in Technic bricks" },
    plates: { across: 1, up: 1, says: "upright in plates with holes" },
    beams: { across: 0.5, up: 0.5, says: "in beams" },
  },
};
