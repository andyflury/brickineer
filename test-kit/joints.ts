// Which two ends of Slats fit. A rod turns in the hole of a slat and slides through it, a plug in the same hole holds firm, and a rod sticks in a socket from a third of its depth on.
import type { JointRule } from "@brickineer/engine/dsl/compat.ts";

type End = Parameters<JointRule["deep"]>[0];

const share = (of: number) => (male: End, hole: End): number => of * Math.min(male.length, hole.length);

export const JOINTS: readonly JointRule[] = [
  { ends: ["bar", "bar-hole"], leaves: "rotary", seat: "line", deep: share(1 / 2), joined: share(1 / 4), less: "less than a quarter", slides: () => "turning", warned: true, holds: () => "free" },
  { ends: ["pin", "bar-hole"], leaves: "rigid", seat: "line", deep: (plug) => plug.length, joined: share(1 / 4), less: "less than a quarter", filled: true, warned: true, holds: () => "fit" },
  { ends: ["bar", "socket"], leaves: "rigid", seat: "line", deep: share(1 / 3), joined: share(1 / 4), less: "less than a quarter", warned: true, holds: () => "fit" },
];
