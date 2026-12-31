// Tells a finished model from one with faults, the parts a sketch could not place or cover.
import type { Fault, Model } from "./model.ts";

// A fault as text: its label and line in model.ts and what went wrong.
export const faultText = ({ label, line, message }: Fault): string => `${label === undefined ? "" : `${label}${line === undefined ? "" : ` (line ${line})`}: `}${message}`;

// The model, refused by `name` with every fault it has. A note is no fault.
export function finished(model: Model, name: string): Model {
  const faults = model.faults.filter((f) => !f.note);
  if (faults.length > 0) throw new Error(`${name} is not finished, it has ${faults.length} fault${faults.length === 1 ? "" : "s"}:\n${faults.map((f) => `  ${faultText(f)}`).join("\n")}`);
  return model;
}

// The default build of a model.ts, finished, for every command that counts, shows, orders or publishes a finished model; check, compare, render, lookup holes and lookup mechanism --model take one with faults.
export function finishedBuild(module: { default: () => Model }, name: string): Model {
  let model: Model;
  try {
    model = module.default();
  } catch (e) {
    throw new Error(`${name} does not build: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
  }
  return finished(model, name);
}
