// Limits of good structure, beyond which a check warns.
import type { Craft } from "@brickineer/engine/kit.ts";
import { STUD } from "../parts/measures.ts";

export const CRAFT: Craft = {
  axleSpan: 120,
  axleOverhang: 60,
  cantilever: 80,
  cantileverFrom: 60,
  motorSpread: 40,
  shared: 3,
  wallWidth: 3, // the width of the narrowest flat panel
  wallBeams: 20, // which 42055 has, counted by wallsOf
  wallThick: STUD,
};
