// A model module with two poses: one with a floating part, one clean.
import { floating, twoPins } from "./models.ts";

export default twoPins;
export const poses = { loose: floating, again: twoPins };
