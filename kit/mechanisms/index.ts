// The ready mechanisms: what models of several kinds need, each a call that draws in a sketch.
import { battery } from "./battery.ts";
import type { Mechanism } from "@brickineer/engine/sketch/mechanisms/define.ts";
import { motor } from "./motor.ts";

export { battery, motor };

// All of them, in the order in which they are listed. Their options and ports are read by name.
export const MECHANISMS: readonly Mechanism<any, any>[] = [motor, battery];