// What a part bears before it gives way, and what the strongest parts of a kind give, for a part nobody measured: each a fact of the knowledge base.
import type { LoadLimit } from "@brickineer/engine/catalog/limits.ts";
import type { CatalogPart, ConnectorType } from "@brickineer/engine/catalog/types.ts";
import type { KitParts } from "@brickineer/engine/kit.ts";
import { known, knownIfAny, sourceOf } from "@brickineer/engine/knowledge/load.ts";

const AXLE = /^Technic Axle \d+L?\b/;

// An axle by its name, without a hole. A pin at its end makes it another kind of part; one between two axles is a stop.
function isAxle({ name, connectors }: CatalogPart): boolean {
  const count = (...types: ConnectorType[]): number => connectors.filter((c) => types.includes(c.type)).length;
  return AXLE.test(name) && count("pin-hole", "axle-hole") === 0 && count("axle") > count("pin");
}

// The limit a fact states, by its lower end; null where nobody has measured it.
function limitBy(fact: string, gives: string): LoadLimit | null {
  const torque = knownIfAny(fact);
  return torque && { ncm: torque.low, gives, source: sourceOf(fact, "low") };
}

const jointLimit = (id: string): LoadLimit | null => limitBy(`universal-joint-${id}-torque`, "it comes apart");

// The torque a part gives way at; null for a part of a kind nobody measured.
export function limitOf(part: CatalogPart): LoadLimit | null {
  if (part.joint?.kind === "universal") {
    const { ncm, source } = jointLimit("62520c01")!;
    return jointLimit(part.id) ?? { ncm: null, gives: `not measured; 62520c01 comes apart at ${ncm}`, source };
  }
  if (isAxle(part)) return limitBy("axle-twist-torque", "an axle twists for good");
  if (!part.gear || part.gear.type === "rack" || part.differential) return null;
  if (part.gear.teeth === 8) return limitBy("gear-8-teeth-torque", "an 8 tooth gear bends or skips");
  return part.gear.teeth === 40 ? limitBy("gear-40-teeth-torque", "a 40 tooth gear gives way") : null;
}

// Read when asked for: the knowledge base is read through the registered kit.
export const STRENGTH: KitParts["strength"] = {
  get actuatorN() { return known("actuator-61927c01-force")!.low; }, // taken for every linear actuator
  get slipNcm() { return known("clutch-60c01-slip-torque")!.low; }, // taken for every 24 tooth slip clutch
  get grip() { return known("tyre-grip-plywood")!.high; },
};
