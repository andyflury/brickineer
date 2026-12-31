// Known-geometry assertions, independent of LDCad: rules on part names, and single parts by number.
import type { Assertion } from "@brickineer/engine/kit.ts";
import type { Connector, ConnectorType } from "@brickineer/engine/catalog/connectors.ts";
import { dot, length, polar } from "@brickineer/engine/math.ts";
import type { Vec3 } from "@brickineer/engine/math.ts";

const of = (list: Connector[], ...types: ConnectorType[]): Connector[] => types.flatMap((type) => list.filter((c) => c.type === type));
const near = (a: number, b: number, tol = 0.05): boolean => Math.abs(a - b) <= tol;
const parallel = (a: Vec3, b: Vec3): boolean => Math.abs(dot(a, b)) > 0.999;
// The connector's axis line passes through the part origin.
const onCentreLine = (c: Connector): boolean => polar([0, 0, 0], c.mid, c.axis)[1] < 0.5;

function expectCount(failures: string[], label: string, actual: number, expected: number): void {
  if (actual !== expected) failures.push(`${label}: expected ${expected}, got ${actual}`);
}

// Sorted coordinate values along the connector line must step by pitch.
function expectPitch(failures: string[], label: string, list: Connector[], pitch: number): void {
  const axes = [0, 1, 2].map((i) => new Set(list.map((c) => c.mid[i])).size);
  const axis = axes.indexOf(Math.max(...axes));
  const values = list.map((c) => c.mid[axis]).sort((a, b) => a - b);
  for (let i = 1; i < values.length; i += 1) {
    if (!near(values[i] - values[i - 1], pitch)) failures.push(`${label}: pitch ${values[i] - values[i - 1]} at index ${i}, expected ${pitch}`);
  }
}

function studGrid(failures: string[], list: Connector[], w: number, l: number, label: string): void {
  const found = new Set(list.map((c) => `${c.mid[0]},${c.mid[2]}`));
  const expectedA = new Set<string>();
  const expectedB = new Set<string>();
  for (let i = 0; i < w; i += 1) {
    for (let j = 0; j < l; j += 1) {
      const u = (i - (w - 1) / 2) * 20;
      const v = (j - (l - 1) / 2) * 20;
      expectedA.add(`${u},${v}`);
      expectedB.add(`${v},${u}`);
    }
  }
  const missingA = [...expectedA].filter((k) => !found.has(k)).length;
  const missingB = [...expectedB].filter((k) => !found.has(k)).length;
  if (Math.min(missingA, missingB) > 0) failures.push(`${label}: ${Math.min(missingA, missingB)} of ${w * l} grid positions missing`);
}

// Pin with a central collar: two separately addressable ends whose lengths sum to the shank.
function twoEndedPin(failures: string[], list: Connector[], lengths: [number, number]): void {
  const pins = of(list, "pin").sort((a, b) => a.length - b.length);
  expectCount(failures, "pin end", pins.length, 2);
  if (pins.length === 2 && !(near(pins[0].length, lengths[0], 1.5) && near(pins[1].length, lengths[1], 1.5))) failures.push(`pin end lengths ${pins[0].length}, ${pins[1].length}; expected ${lengths.join(", ")}`);
}

function familyRule(id: string, name: string, c: Connector[]): Assertion | null {
  const failures: string[] = [];
  const done = (rule: string, weak = false): Assertion => ({ rule, failures, weak });
  const gridded = /^(Brick|Plate) (\d+) x (\d+)$/.exec(name);
  if (gridded) {
    const w = Number(gridded[2]);
    const l = Number(gridded[3]);
    expectCount(failures, "stud", of(c, "stud").length, w * l);
    studGrid(failures, of(c, "stud"), w, l, "stud");
    expectCount(failures, "anti-stud", of(c, "anti-stud").length, w * l);
    studGrid(failures, of(c, "anti-stud"), w, l, "anti-stud");
    return done(`${gridded[1].toLowerCase()} grid ${w}x${l}`);
  }
  const axle = /^Technic Axle (\d+)L$/.exec(name);
  if (axle) {
    const a = of(c, "axle");
    expectCount(failures, "axle", a.length, 1);
    if (a[0] && !near(a[0].length, Number(axle[1]) * 20)) failures.push(`axle length ${a[0].length}, expected ${Number(axle[1]) * 20}`);
    return done(`axle ${axle[1]}L`);
  }
  const tbrick = /^Technic Brick 1 x (\d+) with Holes?$/.exec(name);
  if (tbrick) {
    const n = Number(tbrick[1]);
    const holes = of(c, "pin-hole");
    expectCount(failures, "stud", of(c, "stud").length, n);
    expectCount(failures, "pin-hole", holes.length, Math.max(1, n - 1));
    expectPitch(failures, "pin-hole", holes, 20);
    expectPitch(failures, "stud", of(c, "stud"), 20);
    for (const h of holes) {
      if (!near(h.length, 20)) failures.push(`hole length ${h.length}`);
      if (!near(Math.abs(h.mid[1]), 10)) failures.push(`hole height ${h.mid[1]}, expected 10`);
    }
    // Holes sit between studs on even-spaced bricks: a hole is 10 LDU from its nearest stud.
    const studs = of(c, "stud");
    if (n >= 2) {
      for (const h of holes) {
        const nearest = Math.min(...studs.map((s) => Math.abs(s.mid[0] - h.mid[0]) + Math.abs(s.mid[2] - h.mid[2])));
        if (!near(nearest, 10)) failures.push(`hole offset from nearest stud ${nearest}, expected 10`);
      }
    }
    return done(`technic brick 1x${n}`);
  }
  const liftarm = /^Technic Liftarm Thick 1 x (\d+)$/.exec(name);
  if (liftarm) {
    const n = Number(liftarm[1]);
    const holes = of(c, "pin-hole");
    expectCount(failures, "pin-hole", holes.length, n);
    expectPitch(failures, "pin-hole", holes, 20);
    for (const h of holes) if (!near(h.length, 20)) failures.push(`hole length ${h.length}`);
    return done(`liftarm 1x${n}`);
  }
  const tplate = /^Technic Plate 2 x (\d+) with (\d+) Holes$/.exec(name);
  if (tplate) {
    const n = Number(tplate[1]);
    expectCount(failures, "stud", of(c, "stud").length, 2 * n);
    expectCount(failures, "pin-hole", of(c, "pin-hole").length, Number(tplate[2]));
    expectPitch(failures, "pin-hole", of(c, "pin-hole"), 20);
    return done(`technic plate 2x${n}`);
  }
  if (/^Technic Gear \d+ Tooth/.test(name) && !/Crown/.test(name)) {
    if (/ with (Clutch|Pin Hole|Peghole)\b/.test(name)) {
      expectCount(failures, "centre pin-hole", of(c, "pin-hole").filter(onCentreLine).length, 1);
      return done("gear with round centre bore", true);
    }
    const centre = of(c, "axle-hole").filter(onCentreLine);
    expectCount(failures, "centre axle hole", centre.length, 1);
    if (id === "3649" || id === "x187") return done("gear with centre axle hole and extra holes");
    if (["3647", "4019", "6589", "32198", "32269"].includes(id)) {
      expectCount(failures, "holes", of(c, "axle-hole").length + of(c, "pin-hole").length, 1);
      return done("gear with centre axle hole only");
    }
    return done("gear centre axle hole only", true);
  }
  return null;
}

const HOLES: ConnectorType[] = ["pin-hole", "axle-hole"];

// What the connectors of one part are held to: how many there are of some types, those `where` holds alone, and what else `more` checks.
interface Single {
  rule: string;
  weak?: true;
  counts?: [label: string, expected: number, types: ConnectorType[], where?: (c: Connector) => boolean][];
  more?(c: Connector[], failures: string[]): void;
}

const crossed = (axles: number): Single["counts"] => [["axle-hole", axles, ["axle-hole"]], ["pin-hole", 1, ["pin-hole"]]];
const pin = (rule: string, lengths: [number, number]): Single => ({ rule, more: (c, failures) => twoEndedPin(failures, c, lengths) });
const angled = (degrees: number): Single => ({ rule: `angle connector ${degrees} degrees`, counts: crossed(2), more: (c, failures) => {
  const holes = of(c, "axle-hole");
  if (holes.length !== 2) return;
  const [cosine, expected] = [dot(holes[0].axis, holes[1].axis), Math.cos((degrees * Math.PI) / 180)];
  if (!near(cosine, expected, 0.01)) failures.push(`arm angle cosine ${cosine}, expected ${expected}`);
  for (const h of holes) if (!near(length(h.mid), 20)) failures.push(`arm distance ${length(h.mid)}, expected 20`);
} });
const lShape = (n: number): Single => ({ rule: `L-shape liftarm with ${n} holes`, counts: [["holes", n, HOLES]], more: (c, failures) => {
  if (new Set(of(c, ...HOLES).map((h) => h.axis.map(Math.abs).join(","))).size !== 1) failures.push("holes do not share one axis direction");
} });

const PIN_2L = pin("pin 2L: two 1L ends either side of a collar", [18, 18]);
const PIN_3L = pin("pin 3L: 1L end and 2L end", [18, 38]);
const CLUTCH: Single = { rule: "clutch gear: one round centre bore", counts: [["centre pin-hole", 1, ["pin-hole"], onCentreLine], ["axle-hole", 0, ["axle-hole"]]] };
const SHOCK: Single = { rule: "shock absorber: two end pin holes 5.5L apart at rest", counts: [["pin-hole", 2, ["pin-hole"]]], more: (c, failures) => {
  const holes = of(c, "pin-hole");
  if (holes.length === 2 && !near(Math.abs(holes[0].mid[1] - holes[1].mid[1]), 110)) failures.push("end holes not 110 LDU apart");
} };

// By BrickLink number.
const SINGLES: Record<string, Single> = {
  "2780": PIN_2L, "3673": PIN_2L, "6558": PIN_3L, "32556": PIN_3L,
  "4274": { rule: "half pin: not asserted beyond presence", weak: true },
  "3749": { rule: "axle pin: one axle end and one pin end", counts: [["axle", 1, ["axle"]], ["pin", 1, ["pin"]]] },
  "731c05": SHOCK, "731c06": SHOCK,
  "6538c": { rule: "axle connector: two collinear 1L axle holes", counts: [["axle-hole", 2, ["axle-hole"]]], more: (c, failures) => {
    for (const h of of(c, "axle-hole")) if (!near(Math.abs(h.mid[2]) + Math.abs(h.mid[0]) + Math.abs(h.mid[1]), 10)) failures.push(`hole midpoint ${h.mid.join(" ")}`);
  } },
  "32192": angled(135), "32016": angled(157.5),
  "32034": { rule: "angle connector 180 degrees", counts: crossed(2), more: (c, failures) => {
    const holes = of(c, "axle-hole");
    if (holes.length === 2 && !parallel(holes[0].axis, holes[1].axis)) failures.push("arms not collinear");
  } },
  "32140": lShape(5), "32526": lShape(7),
  "99773": { rule: "triangle liftarm, half-thick holes", counts: [["holes", 7, HOLES]], more: (c, failures) => {
    for (const h of of(c, ...HOLES)) if (!near(h.length, 10)) failures.push(`thin hole length ${h.length}, expected 10`);
  } },
  "6632": { rule: "thin liftarm 3L", counts: [["holes", 3, HOLES]] },
  "60483": { rule: "liftarm 2L: one axle hole, one pin hole", counts: crossed(1) },
  "6542a": CLUTCH, "6542b": CLUTCH,
  "6536": { rule: "cross block: one axle hole, one pin hole", counts: crossed(1) },
};

function explicit(id: string, c: Connector[]): Assertion | null {
  if (!Object.hasOwn(SINGLES, id)) return null;
  const { rule, weak = false, counts = [], more } = SINGLES[id];
  const failures: string[] = [];
  for (const [label, expected, types, where = () => true] of counts) expectCount(failures, label, of(c, ...types).filter(where).length, expected);
  more?.(c, failures);
  return { rule, failures, weak };
}

export function assertPart(id: string, name: string, connectors: Connector[]): Assertion | null {
  return explicit(id, connectors) ?? familyRule(id, name, connectors);
}
