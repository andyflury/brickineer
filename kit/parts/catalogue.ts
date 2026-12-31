// The order, the pictures and the figures of the parts catalogue.
import type { KitParts } from "@brickineer/engine/kit.ts";
import { FACE_GRID } from "./category.ts";
import type { Category } from "./category.ts";

const LEAD: Record<Category, RegExp> = { // the plain parts of a category, listed first
  beams: /^Beam (Thick )?1 x \d+( Thick)?$/, axles: /^Axle/, pins: /^(Axle )?Pin\b(?! Connector)/, gears: /^Gear \d/, steering: /^Steering/, wheels: /^Wheel/,
  motors: /motor/i, pneumatics: /^Pneumatic/, panels: /^Panel/, bricks: /^Brick (Technic )?\d/, plates: /^Plate \d/, other: /^$/,
};
const plain = (name: string): string => name.replace(/\s*\[[^\]]*\]/g, "").replace(/^Technic /, "").replace(/^Liftarm/, "Beam").replace(/(\d)L\b/g, "$1").trim();
const sortKey = (p: string): string => p.replace(/^Beam (Thick|Thin) (.*)$/, "Beam $2 $1").replace(/^(Beam .*?) ?Thick/, "$1"); // beams by length, thick or thin

const FACES: Record<Category, string> = { // the part that stands for its category
  beams: "32524", axles: "3713", pins: "2780", gears: "3649", steering: "11950", wheels: "56145c01",
  motors: "99499c01", pneumatics: "47224c01", panels: "87080", bricks: "3001", plates: "3020", other: "92842",
};

const PART_COLOURS: Record<Category, number> = { // LDraw's numbers
  beams: 14, axles: 0, pins: 1, gears: 71, steering: 3, wheels: 72, motors: 71, pneumatics: 71, panels: 25, bricks: 4, plates: 2, other: 19,
};
const UNPRINTED: Record<string, string> = { "98138pb087": "98138", "98138pb169": "98138" }; // the LDraw file drawn in place of a part printed with a car maker's mark

export const CATALOGUE: KitParts["catalogue"] = {
  late: (category, name) => (LEAD[category as Category].test(plain(name)) ? 0 : 1),
  key: (name) => sortKey(plain(name)),
  face: FACES, faceGrid: FACE_GRID, colour: PART_COLOURS, unprinted: UNPRINTED,
  figures: (category) => ({ length: category === "axles", gear: category === "gears", bar: category !== "wheels" }),
};
