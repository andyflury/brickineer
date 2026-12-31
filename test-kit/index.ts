// Slats, an invented building system for the engine's own tests, as the engine asks for a kit. It has no chain, no tread, no spring, no layer and no ready mechanism.
import type { Kit } from "@brickineer/engine/kit.ts";
import { colours } from "./colours.ts";
import { JOINTS } from "./joints.ts";
import { BAND, BANDS, BLOWS, COGS, FINGERS, HOOKS, OVALS } from "./motion.ts";
import { BEHAVIOUR, is, ROUND, THICK, UNIT } from "./parts.ts";

const NONE = "none"; // where the engine asks for the number of a part Slats lacks
const NEVER = /(?!)/;

const unread = (): never => {
  throw new Error("Slats has no sets to read");
};

export const testKit: Kit = {
  folder: import.meta.dirname,
  quotes: [],
  parts: {
    behaviour: BEHAVIOUR, flexible: { band: BAND }, exempt: new Set(), gear: () => null, teeth: { pitch: 1.5, high: 2, faced: new Set() }, friction: () => null, assert: () => null,
    category: (name) => (name.startsWith("Slat") ? "slats" : "others"), categories: ["slats", "others"], categoryNames: { en: { slats: "Slats", others: "Others" }, de: { slats: "Latten", others: "Andere" } },
    catalogue: { late: () => 0, key: (name) => name, face: { slats: "slat5", others: "plug" }, faceGrid: { cols: 2, rows: 1 }, colour: { slats: 301, others: 302 }, unprinted: {}, figures: () => ({ length: false, gear: false, bar: false }) },
    electric: () => false, tyre: { isTyre: () => false, alone: () => false, colour: 301 }, named: () => null,
    is, common: [], limit: () => null, strength: { actuatorN: 0, slipNcm: 0, grip: 0.5 }, density: 0.7e-3,
    pins: { short: { tight: "plug", free: NONE, through: 1 }, long: { tight: "plug", free: NONE, through: 1 } }, slipGear: NONE,
    cable: { ribbon: NONE, coil: NEVER, plug: NEVER, plugUnder: NEVER, socket: NONE }, bricklink: {},
    card: { short: (name) => name, bare: (name) => name, told: () => false, sections: [] },
  },
  looks: { colours, frame: (idea) => idea, families: { notable: NEVER, frame: [], body: [] }, panel: () => null, defaults: { part: 301, strand: 303 }, brick: { size: [50, 10, 5], prop: {} } },
  mechanisms: [],
  mining: { motion: [], sceneOf: unread, instancesOf: unread, factsOf: unread, seenParts: unread, sharesOf: unread, panelsHeld: unread, panelPairs: unread, looksOf: unread },
  lookups: { questions: {}, shaftLines: () => [], recipe: () => [], stated: NEVER },
  grid: { unit: UNIT, level: UNIT, rows: { slats: { across: 1, up: 1, says: "in slats" } } },
  craft: { axleSpan: 3 * UNIT, axleOverhang: 2 * UNIT, cantilever: 3 * UNIT, cantileverFrom: 2 * UNIT, motorSpread: UNIT, shared: 2, wallWidth: 3, wallBeams: 5, wallThick: THICK },
  track: { link: NONE, sprocket: NONE, ends: { bar: NONE, clip: NONE } },
  chain: { link: NONE, ends: { onGear: NONE, onLink: NONE, clips: [NONE, NONE] } },
  spring: { eye: 0 },
  layer: { high: { brick: 1, plate: 1 }, stud: { high: 0, room: 0, core: 0 } },
  shafts: { rod: "bar", ends: ["bar", "socket", "pin", "bar-hole"], plain: ["bar", "pin"], collar: ROUND },
  joints: JOINTS,
  motion: [COGS, OVALS, BANDS, BLOWS, FINGERS, HOOKS],
};
