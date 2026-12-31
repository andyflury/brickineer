// The BrickLink ids of the motors a model's bom may hold: the parts whose behaviour carries motor data, and the motors the catalog has no measured figures for.
import { OVERRIDES } from "./behaviour.ts";

// Motors without motor data in behaviour.ts.
const UNMEASURED_MOTORS = ["12787c01", "21980", "54675c02", "71427c01", "bb0959c01", "bb0960c01"];

export const MOTOR_IDS: readonly string[] = [...new Set([...Object.entries(OVERRIDES).filter(([, o]) => o.motor !== undefined).map(([id]) => id), ...UNMEASURED_MOTORS])].sort();
