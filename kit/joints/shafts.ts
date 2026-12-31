// The ends of axles and pins, and the holes they go through.
import type { Shafts } from "@brickineer/engine/kit.ts";

export const SHAFTS: Shafts = {
  rod: "axle",
  ends: ["axle", "axle-hole", "pin", "pin-hole"],
  plain: ["axle", "pin", "bar-hole"], // a pin is hollow
  collar: 8, // of a pin
};
