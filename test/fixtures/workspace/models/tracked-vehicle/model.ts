// Tracked vehicle: two identical track units half a turn apart, one M-motor each, 5:1 spur drive, removable battery box.
// 445 LDU long, 396 wide and 306 high. The hull and its positions are those of kit/modules/tracked-hull.ts: x along the tracks, y up, z across, the middle of the floor's top at the origin.
// The receiver lies on a bridge at level 20 over the box's rear end, its window to the rear and clear of the box's switch.
import { saveMpd, Sketch } from "brickineer/sketch/sketch.ts";
import { hullDrive, hullFrames, receiverDeck } from "brickineer/modules/tracked-hull.ts";
import type { Model } from "brickineer/dsl/model.ts";

export function buildTrackedVehicle(): Model {
  const s = new Sketch("tracked-vehicle", { stepLimit: null });
  hullFrames(s, language);
  hullDrive(s, language);
  receiverDeck(s, language, [-6, -2], 270, "Platte auf die Säulen legen und den Empfänger darauf stecken, Fenster nach hinten. Kabel: Empfänger auf den Batteriekasten, beide Motoren auf den Empfänger");
  return s.build();
}
export default buildTrackedVehicle;

export const language = "de";
export const title = "Raupenfahrzeug";
export const functions = ["Fährt auf Raupen", "Lenkt mit Fernbedienung"];

if (import.meta.main) saveMpd(buildTrackedVehicle(), import.meta.url);
