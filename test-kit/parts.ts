// The six parts of Slats, as a catalog holds them, and what the kit says of each by its number. Lengths are in LDU.
import { nameConnectors, semantics } from "@brickineer/engine/catalog/build.ts";
import type { CatalogPart, Connector, ConnectorType, PartLogic } from "@brickineer/engine/catalog/types.ts";
import type { Named, PartIs } from "@brickineer/engine/kit.ts";

export const UNIT = 25; // between two holes of a slat
export const THICK = UNIT / 2; // of a slat and a cog

const HOLE = 5; // radius of every hole
export const ROUND = 4.5; // radius of the rod and the plug

// An end along z, its middle at x and z. A blind hole has its bottom towards +z.
const end = (type: ConnectorType, x: number, z: number, length: number, through = true): Connector => {
  const male = type === "bar" || type === "pin";
  return { type, base: [x, 0, z - length / 2], mid: [x, 0, z], axis: [0, 0, 1], ref: [1, 0, 0], length, gender: male ? "M" : "F", through, secs: `R ${male ? ROUND : HOLE} ${length}`, group: null, source: "test-kit" };
};

const PARTS: Record<string, { name: string; ends: Connector[] }> = {
  slat5: { name: "Slat with 5 holes", ends: [-2, -1, 0, 1, 2].map((n) => end("bar-hole", n * UNIT, 0, THICK)) },
  rod4: { name: "Round rod 4", ends: [end("bar", 0, 0, 4 * UNIT)] },
  plug: { name: "Plug", ends: [end("pin", 0, 0, UNIT)] },
  cog12: { name: "Cog with 12 teeth", ends: [end("socket", 0, 0, THICK)] },
  cog30: { name: "Cog with 30 teeth", ends: [end("socket", 0, 0, THICK)] },
  oval: { name: "Oval wheel", ends: [end("socket", 0, 0, THICK)] },
  turner: { name: "Turner", ends: [end("socket", 0, UNIT / 2, UNIT, false), ...[-1, 1].map((n) => end("bar-hole", n * UNIT, THICK / 2, THICK, false))] }, // a slat on its face, held by two plugs, has the output in its middle hole
};

export const BEHAVIOUR: Record<string, PartLogic> = {
  cog12: { gear: { teeth: 12, type: "spur" } },
  cog30: { gear: { teeth: 30, type: "spur" } },
  turner: { motor: { output: "socket0" } },
};

const NOTHING: PartIs = { wheel: false, pulley: false, sleeve: false, joiner: false, carried: false, shaft: false, source: false, pin: false, bar: false, sheet: null, piece: null, strut: null, printed: false };
const IS: Record<string, Partial<PartIs>> = { slat5: { bar: true, strut: "bar" }, rod4: { shaft: true }, plug: { shaft: true, pin: true } };

// By the number alone: no name says what a part is.
export const is = ({ id }: Named): PartIs => ({ ...NOTHING, ...IS[id] });

// The entries of the catalog, the turner's figures from the knowledge of the registered kit.
export const catalogParts = (): CatalogPart[] => Object.entries(PARTS).map(([id, { name, ends }]) => ({
  id, name, source: "inventory", ldraw: [id], ldrawTitle: name, mapping: { method: "direct", note: "" },
  ...(id === "plug" ? { pinFriction: "friction" as const } : {}), ...(BEHAVIOUR[id]?.gear ? { gear: BEHAVIOUR[id].gear } : {}), ...semantics(id, BEHAVIOUR[id] ?? {}, null),
  connectors: nameConnectors(ends),
  verification: { status: "complete", rule: null, review: null, bricknet: { result: "absent", discrepancies: [] }, discrepancies: [] },
}));
