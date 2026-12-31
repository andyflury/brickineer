// The LDraw files from which the cables of the Power Functions parts are drawn, and the group of their sockets.
import type { KitParts } from "@brickineer/engine/kit.ts";

export const CABLE: KitParts["cable"] = {
  ribbon: "u9190.dat", // its length 0 to 1 along y; the first of a cable ends where the cable leaves its part
  coil: /^u9190c\d+\.dat$/i,
  plug: /^58124c\d+\.dat$/i,
  plugUnder: /^58125[a-z]\.dat$/, // by which a connector of a plug names its source
  socket: "pfc",
};
