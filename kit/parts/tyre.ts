// A tyre, by LDraw's title.
import type { KitParts } from "@brickineer/engine/kit.ts";

export const TYRE: KitParts["tyre"] = {
  isTyre: (title) => /\bTyre\b/.test(title),
  alone: (title) => /^(?!.*\b(?:with|w|and)\b.*\bTyre\b).*\bTyre\b/.test(title), // "Wheel Rim 18 x 37 with ... Tyre" is a wheel
  colour: 256,
};
