// The kinds of motion in their order, which is that of couplings, findings and facts.
import type { MotionKind } from "@brickineer/engine/checks/mechanism/kind.ts";
import { AIR } from "./air.ts";
import { BELT } from "./belt.ts";
import { CAM } from "./cam.ts";
import { CHAIN_MOTION } from "./chain.ts";
import { GEARS } from "./gears.ts";
import { RACK } from "./rack.ts";
import { RATCHET } from "./ratchet.ts";
import { RING } from "./ring.ts";
import { SCREW } from "./screw.ts";
import { STEPPER } from "./stepper.ts";

export const MOTION: readonly MotionKind[] = [GEARS, RACK, CHAIN_MOTION, SCREW, RING, CAM, STEPPER, BELT, AIR, RATCHET];
