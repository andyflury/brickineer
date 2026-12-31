// The ready mechanisms as the parts card lists them, from their declarations and the recorded trials.
import { knowledge } from "../../knowledge/load.ts";
import { provenBy } from "../../knowledge/status.ts";
import type { Trial } from "../../knowledge/types.ts";
import { rangeText } from "./define.ts";
import type { Declaration, Mechanism, Option } from "./define.ts";

const entry = ({ name, does, options, ports, cannot }: Declaration<any, any>, trials: Trial[]): string[] => [
  `- \`${name}(s, {...})\`, ${provenBy(name, trials)} on bricks: ${does}`,
  ...Object.entries<Option>(options).map(([key, option]) => `  - ${key}, ${"required" in option ? "required" : `default ${option.default}`}: ${option.says}; ${rangeText(option.range)}`),
  `  - Returns ${Object.entries(ports).map(([key, says]) => `\`${key}\`: ${says}`).join("; ")}`,
  `  - Cannot: ${cannot}`,
];

// A list of mechanisms in their order: the call of each with its options, their ranges and defaults, whether a build proved it, what it returns and what it cannot do.
export const cardOf = (mechanisms: readonly Mechanism<any, any>[], trials = knowledge().trials): string => mechanisms.flatMap((m) => entry(m.declaration, trials)).join("\n");
