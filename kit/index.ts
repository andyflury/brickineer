// The kit of LEGO Technic, as the engine asks for it.
import type { Kit } from "@brickineer/engine/kit.ts";
import { CRAFT } from "./craft/limits.ts";
import { SHAFTS } from "./joints/shafts.ts";
import { JOINTS } from "./joints/table.ts";
import { factsOf } from "./knowledge/recognise/parameters.ts";
import { instancesOf } from "./knowledge/recognise/classes.ts";
import { MINED, sceneOf } from "./knowledge/recognise/shafts.ts";
import { STATED } from "./knowledge/stated.ts";
import { BRICK } from "./looks/brick.ts";
import * as colours from "./looks/colours.ts";
import { panelName } from "./looks/panels.ts";
import { FRAME, PICTURE_FAMILIES } from "./looks/picture.ts";
import { looksOf, panelPairs, panelsHeld, seenParts, sharesOf } from "./looks/shares.ts";
import { MECHANISMS } from "./mechanisms/index.ts";
import { shaftLines } from "./motion/gear-card.ts";
import { MOTION } from "./motion/index.ts";
import { lookupGears } from "./motion/offsets.ts";
import { SPRING } from "./motion/spring.ts";
import { TEETH } from "./motion/teeth.ts";
import { CHAIN_PART, TRACK } from "./motion/track.ts";
import { EVIDENCE_EXEMPT, OVERRIDES } from "./parts/behaviour.ts";
import { BRICKLINK_NUMBERS } from "./parts/bricklink.ts";
import { CABLE } from "./parts/cable.ts";
import { CARD, COMMON } from "./parts/card.ts";
import { CATALOGUE } from "./parts/catalogue.ts";
import { CATEGORIES, CATEGORY_NAMES, categoryOf, isElectric } from "./parts/category.ts";
import { FLEXIBLE } from "./parts/flexible.ts";
import { pinFriction } from "./parts/friction.ts";
import { gearFromTitle } from "./parts/gear-title.ts";
import { is } from "./parts/is.ts";
import { assertPart } from "./parts/known-geometry.ts";
import { limitOf, STRENGTH } from "./parts/limits.ts";
import { DENSITY, GRID, LAYER } from "./parts/measures.ts";
import { named } from "./parts/names.ts";
import { PINS, SLIP_GEAR } from "./parts/pins.ts";
import { TYRE } from "./parts/tyre.ts";
import { gearboxLines } from "./recipes/rotary-shifter.ts";

export const kit: Kit = {
  folder: import.meta.dirname,
  quotes: ["mechanisms"],
  parts: {
    behaviour: OVERRIDES, flexible: FLEXIBLE, exempt: EVIDENCE_EXEMPT, gear: gearFromTitle, teeth: TEETH, friction: pinFriction, assert: assertPart,
    category: categoryOf, categories: CATEGORIES, categoryNames: CATEGORY_NAMES, catalogue: CATALOGUE, electric: isElectric, tyre: TYRE, named,
    is, common: COMMON, limit: limitOf, strength: STRENGTH, density: DENSITY, pins: PINS, slipGear: SLIP_GEAR, cable: CABLE, bricklink: BRICKLINK_NUMBERS, card: CARD,
  },
  looks: { colours, frame: FRAME, families: PICTURE_FAMILIES, panel: panelName, defaults: colours.DEFAULTS, brick: BRICK },
  mechanisms: MECHANISMS,
  mining: { motion: MINED, sceneOf, instancesOf, factsOf, seenParts, sharesOf, panelsHeld, panelPairs, looksOf },
  lookups: { questions: { gears: { form: "gears <teeth>:<teeth> [<studs apart>], or gears <teeth>:rack", answer: lookupGears } }, shaftLines, recipe: gearboxLines, stated: STATED },
  grid: GRID,
  craft: CRAFT,
  track: TRACK,
  chain: CHAIN_PART,
  spring: SPRING,
  layer: LAYER,
  shafts: SHAFTS,
  joints: JOINTS,
  motion: MOTION,
};
