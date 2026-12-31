// The one category of a part, by its English name, and what each category is called. Reads no file, so the site bundles it.
import type { Language } from "@brickineer/engine/settings.ts";

export const CATEGORIES = ["beams", "axles", "pins", "gears", "steering", "wheels", "motors", "pneumatics", "panels", "bricks", "plates", "other"] as const; // the order of every surface
export type Category = (typeof CATEGORIES)[number];
export const FACE_GRID = { cols: 6, rows: 2 }; // of the strip with one small picture per category, in the order of CATEGORIES

const RULES: [Category, RegExp, except?: RegExp][] = [ // the first that matches decides
  ["other", /^large figure|^minifigure|^animal|^plant|^flag|^wave|^propeller|^jet engine|rotor|^technic disc|^technic seat|bucket/i],
  ["motors", /power functions|powered up|^pf |battery box|\bmotor,|mini-motor|pullback motor|polarity switch/i],
  ["pneumatics", /^pneumatic|^hose|^technic linear actuator/i],
  ["wheels", /^wheel|^tyre|tread|chain link/i],
  ["gears", /^(technic )?plate special .*gear|pulley|belt wheel/i],
  ["steering", /steering|wishbone|shock absorber|universal joint|\bcv\b|ball joint|brake disc|^technic link/i, /gear rack|beam|gear \d/i],
  ["beams", /^technic (beam|liftarm|connector beam|block|arm)\b|girder/i],
  ["gears", /gear|differential|turntable|driving ring|change-over|^clutch|engine|knob|\bcam\b|\bworm\b|reel/i],
  ["panels", /^(technic )?panel|^technic slope/i],
  ["plates", /^plate|^wedge plate|^tile|^bracket|^hinge (plate|tile)|^technic plate|^dish/i],
  ["bricks", /^brick|^technic brick|^slope|^cone|^cylinder|^dome|^barrel|^hinge (brick|cylinder)/i],
  ["axles", /^technic (axle \d|bush)/i, /connector|with pin|axle pin/i],
  ["pins", /^technic .*(pin|connector|toggle|axle|ball)|^wire clip/i],
];

// A part's one category, by its English name.
export const categoryOf = (name: string): Category => RULES.find(([, is, except]) => is.test(name) && !except?.test(name))?.[0] ?? "other";

// Whether a part is a motor or another electric one, by its English name.
export const isElectric = (name: string): boolean => categoryOf(name) === "motors";

export const CATEGORY_NAMES: Record<Language, Record<Category, string>> = {
  en: {
    beams: "Beams",
    axles: "Axles and bushes",
    pins: "Pins and connectors",
    gears: "Gears and drive",
    steering: "Steering and suspension",
    wheels: "Wheels, tyres and tracks",
    motors: "Motors and electrics",
    pneumatics: "Pneumatics and hoses",
    panels: "Panels and fairings",
    bricks: "Bricks and slopes",
    plates: "Plates and tiles",
    other: "Other parts",
  },
  de: {
    beams: "Balken",
    axles: "Achsen und Buchsen",
    pins: "Pins und Verbinder",
    gears: "Zahnräder und Antrieb",
    steering: "Lenkung und Federung",
    wheels: "Räder, Reifen und Raupen",
    motors: "Motoren und Elektrik",
    pneumatics: "Pneumatik und Schläuche",
    panels: "Paneele und Verkleidungen",
    bricks: "Steine und Schrägsteine",
    plates: "Platten und Fliesen",
    other: "Weitere Teile",
  },
};
