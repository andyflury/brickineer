// What the look-up says of a sequential gearbox round its rotary shifter, as official sets build it: where its shafts, rings and gears stand, how the shifter is turned in each gear, and a worked example with its reductions.
import { getPart, loadCatalog, usable } from "@brickineer/engine/catalog/load.ts";
import type { CatalogPart } from "@brickineer/engine/catalog/types.ts";
import { worldPoint } from "@brickineer/engine/dsl/placement.ts";
import { fact, known } from "@brickineer/engine/knowledge/load.ts";
import { dot } from "@brickineer/engine/math.ts";
import { num } from "@brickineer/engine/sketch/facts.ts";
import { Sketch, turned } from "@brickineer/engine/sketch/sketch.ts";
import { toStuds } from "@brickineer/engine/sketch/units.ts";
import type { Point } from "@brickineer/engine/sketch/units.ts";
import { catalogGears } from "../motion/gear-facts.ts";
import { ENGAGED, partnersOf } from "../motion/ring.ts";
import { spurDistance } from "../motion/spur.ts";
import { ROUNDING, SPUR_LIKE } from "../motion/teeth.ts";
import type { Gear } from "../motion/teeth.ts";
import { STUD } from "../parts/measures.ts";

const SHIFTER = "35188";
const RING = "18947";

// The teeth of the worked example: of the clutch gears on the + and the - side of each ring, of the gear fixed on each ring shaft and the one it drives on the output shaft, and of the gears of a servo and of the shift shaft.
const EXAMPLE = { clutch: [20, 16], onA: [20, 16], onB: [24, 24], servo: [24, 16] } as const;

const place = ([x, y]: Point): string => `(${num(x)}, ${num(y)})`;
const listed = (list: string[], word: "and" | "or"): string => list.join(", ").replace(/, ([^,]*)$/, ` ${word} $1`);
const apart = (teethA: number, teethB: number): number => spurDistance(teethA, teethB) / STUD;

// Where the ring on each of some shafts round the shifter stands in a gear, studs along them from the shifter's middle: in the plane of the tip that points to it.
function ringsIn(gear: number, quarter: number, shafts: Point[]): number[] {
  const s = new Sketch("shifter");
  s.at([0, 0, 0], { rotate: ["z", -quarter * gear] }, () => s.part(SHIFTER, { axlehole0: [0, 0, 0] }, { axis: "-z", up: "+y" }));
  s.step("");
  const [shifter] = s.build().parts;
  const tips = shifter.part.catch!.tips.map((tip) => toStuds(worldPoint(shifter, tip)));
  return shafts.map((shaft) => Number(num(tips.reduce((a, b) => (dot(b, shaft) > dot(a, shaft) ? b : a))[2])));
}

// The clutch gears with dogs on both faces that turn free on an axle and that the ring, slid so many studs towards one `beside` studs from the joiner's middle, turns; by teeth.
function clutchGears(slide: number, beside: number): Gear[] {
  const dogs = Math.max(...getPart(RING).ring!.dogs.map((d) => d.face[2]));
  return catalogGears().filter(({ bore, part }) => {
    const cavities = part.catalog.clutch?.dogs ?? [];
    return bore.type === "pin-hole" && cavities.length === 2 && cavities.every(({ face, depth }) => {
      const inside = (slide - beside) * STUD + dogs + Math.abs(face[2]);
      return inside >= ENGAGED && inside <= depth;
    });
  }).sort((a, b) => a.teeth - b.teeth);
}

// The lines of the look-up for a part; none for any but the shifter, and none where design may not use the shifter, the ring, a joiner for it or the gears of the example.
export function gearboxLines({ id: asked }: CatalogPart): string[] {
  if (asked !== SHIFTER) return [];
  const catalog = loadCatalog();
  if ([SHIFTER, RING].some((id) => !catalog.has(id) || !usable(catalog.get(id)!))) return [];
  const [across, beside, quarter, travel] = ["clutch-gear-and-driving-ring-35188-to-ring", "clutch-gear-and-driving-ring-18947-clutch-gear", "four-speed-ring-shafts", "motor-99498c01-travel"].map((id) => known(id)!.low);
  const bearing = known("clutch-gear-and-driving-ring-18947-shaft-bearing")!;
  const sets = fact("four-speed-ring-shafts").evidence.flatMap((e) => e.seen?.sets ?? []).length;

  const a: Point = [across, 0, 0];
  const b = turned(a, [0, 0, 0], "z", quarter);
  const gears = getPart(SHIFTER).catch!.tips.map((_, gear) => ringsIn(gear, quarter, [a, b]));
  const [onA, onB] = [0, 1].map((ring) => gears.map((at) => at[ring]));
  const held = (ring: number[]): string => ring.flatMap((at, gear) => (at === 0 ? [] : [gear])).join(" and ");

  const joiners = partnersOf(getPart(RING));
  const through = (id: string): boolean => getPart(id).connectors.some((c) => c.type === "axle-hole" && c.through);
  const fits = [...joiners.filter(through), ...joiners.filter((id) => !through(id)).map((id) => `${id} (no axle runs through it)`)];
  const clutches = clutchGears(Math.max(...onA), beside);
  const teeth = [...new Set(clutches.map((g) => g.teeth))];
  const fixed = new Set(catalogGears().filter((g) => SPUR_LIKE.has(g.type) && g.bore.type === "axle-hole").map((g) => g.teeth));
  // The teeth on the input shaft for each clutch gear with the shafts that far apart.
  const partners = (studs: number): [clutch: number, input: number][] => teeth.flatMap((clutch) => [...fixed].filter((n) => Math.abs(apart(n, clutch) - studs) * STUD < ROUNDING).map((n): [number, number] => [clutch, n]));
  const near = partners(across);
  if (joiners.length === 0 || !EXAMPLE.clutch.every((n) => near.some(([clutch]) => clutch === n))) return [];
  const pairs = (list: [clutch: number, input: number][]): string => list.map(([clutch, input]) => `${input} for ${clutch}`).join(", ");

  const [plus, minus] = EXAMPLE.clutch;
  const reductions = gears.map(([atA, atB]) => {
    const [at, [driving, driven]] = atA === 0 ? [atB, EXAMPLE.onB] : [atA, EXAMPLE.onA];
    const clutch = at > 0 ? plus : minus;
    return (clutch / near.find(([c]) => c === clutch)![1]) * (driven / driving);
  });
  const last = quarter * (gears.length - 1);
  const reach = 1 + Math.floor((2 * travel) / quarter);
  return [
    `A sequential gearbox as ${sets} official sets build it: a quarter turn of shifter ${SHIFTER} on the shift shaft S moves driving ring ${RING} on ring shaft A or on B. Lengths in studs; the shafts run along z, places across them as (x, y) from S.`,
    `- A at ${place(a)}, B at ${place(b)}. On each, at the height z of the shifter: joiner ${listed(fits, "or")}, on it the ring, and ${num(beside)} to either side a clutch gear that turns free: ${listed(clutches.map((g, n) => `${g.part.part} (${g.teeth}${n === 0 ? " teeth" : ""})`), "or")}.`,
    `- In a frame at S turned by ["z", -${num(quarter)} * gear]: the shift shaft, its lever, and s.part("${SHIFTER}", { axlehole0: [0, 0, z] }, { axis: "-z", up: "+y" }).`,
    `- The rings stand from z, by gear 0 to ${gears.length - 1}: A ${onA.map(num).join(", ")}; B ${onB.map(num).join(", ")}. With axis "+z" the signs change. Export each gear as a pose.`,
    `- So B holds gears ${held(onB)}, A gears ${held(onA)}. The two gears of a ring have to differ more than the two rings do, or the order jumps.`,
    `- Input shaft at ${place([a[0] + b[0], a[1] + b[1], 0])}, ${num(across)} from A and from B, a gear on it for each clutch gear, by teeth: ${pairs(near)}. With shafts ${num(across + 0.5)} apart ${pairs(partners(across + 0.5))}.`,
    `- Output shaft at ${place([b[0] + apart(...EXAMPLE.onB), b[1], 0])}: on A ${EXAMPLE.onA[0]} teeth fixed, with ${EXAMPLE.onA[1]} on it; on B ${EXAMPLE.onB[0]} with ${EXAMPLE.onB[1]}. With ${plus} at +${num(beside)} and ${minus} at -${num(beside)} on both rings the reductions are ${listed(reductions.map(num), "and")}.`,
    `- Each ring shaft bears in round holes, its nearest bearing ${num(bearing.low)} to ${num(bearing.high)} from the joiner's middle.`,
    `- ${gears.length} gears take ${num(last)} degrees of S: by hand, or by a servo geared ${EXAMPLE.servo.join(" to ")}. A servo 1 to 1 reaches ${reach}: leave out one clutch gear.`,
  ];
}
