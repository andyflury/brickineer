// The section on shafts of the parts card: at which distances the gears, chains and treads among some parts fit together.
import { getPart } from "@brickineer/engine/catalog/load.ts";
import type { CatalogPart } from "@brickineer/engine/catalog/types.ts";
import { findCollisions } from "@brickineer/engine/checks/collision.ts";
import { builtZones } from "@brickineer/engine/checks/mechanism/zones.ts";
import { ModelView } from "@brickineer/engine/checks/view.ts";
import { toModelJson } from "@brickineer/engine/dsl/export.ts";
import { countedOnce } from "@brickineer/engine/sketch/card.ts";
import { num } from "@brickineer/engine/sketch/facts.ts";
import { pitchOf } from "@brickineer/engine/sketch/loops.ts";
import { Sketch } from "@brickineer/engine/sketch/sketch.ts";
import { STUD } from "../parts/measures.ts";
import { crossingMesh } from "./crossing.ts";
import type { CrossingKind } from "./crossing.ts";
import { gearsOnShafts, seatsOf } from "./gear-facts.ts";
import { SPUR_TOLERANCE, spurDistance } from "./spur.ts";
import { SPUR_LIKE } from "./teeth.ts";
import type { Gear } from "./teeth.ts";
import { CHAIN, TREAD } from "./track.ts";
import { wormDistance } from "./worm.ts";

const studs = (v: number): string => num(v / STUD);

// The end of a crown gear that carries its teeth: with it towards its partner's shaft the two are clear of each other, with the other end they are not. Null when that does not tell the ends apart.
function toothedEnd(crown: Gear, partner: Gear): "+" | "-" | null {
  const [up, across] = [seatsOf(crown, partner, "crown"), seatsOf(partner, crown, "crown")].map(([seat]) => seat.from);
  const clear = (["+", "-"] as const).filter((end) => {
    const s = new Sketch("card");
    s.on(crown.part.part, [0, up, 0], end === "-" ? "+y" : "-y");
    s.on(partner.part.part, [across, 0, 0], "x");
    s.step("");
    const view = new ModelView(toModelJson(s.build()));
    return findCollisions(view, builtZones(view)).length === 0;
  });
  return clear.length === 1 ? clear[0] : null;
}

// The distances at which the gears among the parts mesh, each from the formula the gear check measures with.
export function shaftLines(parts: CatalogPart[], countOf: (p: CatalogPart) => number): string[] {
  const gears = gearsOnShafts(parts);
  const id = (g: Gear): string => g.part.part;
  // One line per gear of a list with those of the list it has a partner in, itself where there are two of it.
  const table = (list: Gear[], same: (a: Gear, b: Gear) => boolean, name: (g: Gear) => string, apart: (a: Gear, b: Gear) => string): string[] => list.flatMap((a, n) => {
    const two = countedOnce(gears.filter((g) => same(a, g)).map((g) => getPart(id(g)))).reduce((sum, p) => sum + countOf(p), 0) > 1;
    const partners = list.slice(two ? n : n + 1).map((b) => `${name(b)}: ${apart(a, b)}`);
    return partners.length > 0 ? [`  - ${name(a)} with ${partners.join(", ")}`] : [];
  });
  const byTeeth = [...new Map(gears.filter((g) => SPUR_LIKE.has(g.type)).map((g) => [g.teeth, g])).values()].sort((a, b) => a.teeth - b.teeth);
  const out: string[] = [];
  if (byTeeth.length > 0) {
    const same = (a: Gear, b: Gear): boolean => SPUR_LIKE.has(b.type) && a.teeth === b.teeth;
    out.push(`- Parallel shafts, by teeth, studs from shaft to shaft, to within ${studs(SPUR_TOLERANCE)}:`, ...table(byTeeth, same, (g) => String(g.teeth), (a, b) => studs(spurDistance(a.teeth, b.teeth))));
  }
  if (byTeeth.length > 0) for (const worms of Map.groupBy(gears.filter((g) => g.type === "worm"), (g) => g.spacedAs).values()) {
    out.push(`- Worm ${worms.map(id).join(", ")}, its shaft square to the gear's and beside it, by the gear's teeth: ${byTeeth.map((g) => `${g.teeth}: ${studs(wormDistance(worms[0], g))}`).join(", ")}. A turn of the worm moves the gear by ${worms[0].teeth} tooth`);
  }
  const seat = (g: Gear, partner: Gear, kind: CrossingKind): string => seatsOf(g, partner, kind).map(({ end, from }, _, { length }) => (length > 1 ? `${num(from)} by its ${end} end` : num(from))).join(" or ");
  const both = (a: Gear, b: Gear, kind: CrossingKind): string => `${seat(a, b, kind)} and ${seat(b, a, kind)}`;
  const bevels = gears.filter((g) => crossingMesh(g, g) === "bevel");
  if (bevels.length > 0) {
    out.push("- Bevel gears on shafts whose lines cross at a right angle, studs from the crossing to the middle of the first gear and of the second, a toothed side of each towards the crossing:");
    out.push(...table(bevels, (a, b) => id(a) === id(b), id, (a, b) => both(a, b, "bevel")));
  }
  if (byTeeth.length > 0) for (const crown of gears.filter((g) => g.type === "crown")) {
    const end = toothedEnd(crown, byTeeth[0]);
    out.push(`- Crown gear ${id(crown)}${end ? `, toothed at its ${end} end,` : ""} with a gear whose shaft line crosses its own at a right angle, by that gear's teeth, studs from the crossing to the middle of the crown and of the gear: ${byTeeth.map((g) => `${g.teeth}: ${both(crown, g, "crown")}`).join(", ")}`);
  }
  const has = (part: string): boolean => parts.some((p) => p.id === part);
  if (has(CHAIN)) out.push(`- A chain round two equal gears that take it: shafts a multiple of ${studs(pitchOf(CHAIN))} apart`);
  if (has(TREAD)) out.push(`- A tread round two equal sprockets as \`on\` puts them: shafts a multiple of ${studs(pitchOf(TREAD))} apart. Any other place or wheel closes or not, which \`tread\` says, with the turns`);
  return out.length > 0 ? ["## Shafts", ...out] : [];
}
