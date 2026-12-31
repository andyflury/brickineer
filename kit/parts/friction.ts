// The friction of a part's pin ends, from its LDraw title and BrickLink name. Asked only of a part with a pin end; null for one that is no pin itself and whose names say nothing of friction.
import type { Friction } from "@brickineer/engine/catalog/types.ts";

export function pinFriction(ldrawTitle: string, name: string): Friction | null {
  const text = `${name} | ${ldrawTitle}`.toLowerCase();
  if (!/\bpins?\b/.test(text)) return null;
  if (/without friction/.test(text)) return "frictionless";
  if (/friction/.test(text)) return "friction";
  return !/\bpin\b/.test(text) || /connector|liftarm|crank|pin holes?/.test(text) ? null : "frictionless";
}
