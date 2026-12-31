// Stability check: the centre of mass of the model standing on the table against the support polygon of its lowest points, as built and over the travel of what moves. Static only: no dynamics.
import { voxelsOf } from "../catalog/voxels.ts";
import type { VoxelGrid } from "../catalog/voxels.ts";
import type { StrandRecord } from "../dsl/export.ts";
import type { Connection } from "../dsl/model.ts";
import { addVec, cross, length, movePoint, mulVec, scaleVec, STILL, subVec, transpose } from "../math.ts";
import type { Mat3, RigidMove, Vec3 } from "../math.ts";
import { heaviest, massOf, weigh } from "./mass.ts";
import type { Analysis, Mechanism, Movement, State } from "./mechanism/solver.ts";
import { against, coordsOf, driverText, moved, samePlace, sidesOf, solveMotion, strungRuns } from "./mechanism/sweep.ts";
import type { Driver, Run } from "./mechanism/sweep.ts";
import { worldBox } from "./overlap.ts";
import { checkReport } from "./report.ts";
import type { CheckReport, Finding, PartRef } from "./report.ts";
import type { Placement } from "../dsl/placement.ts";
import { worldConnector } from "../dsl/seat.ts";
import { crossZ, hull, insideBy } from "../geometry/polygon.ts";
import { neighbours, reached } from "../graph.ts";
import { nameOf, oncePerView, refOf } from "./view.ts";
import type { ModelView, PartView } from "./view.ts";

export const GROUND_TOLERANCE = 1; // LDU above the lowest point that still touches the table
const MIN_TILT = 10; // degrees the model must lean before its centre of mass passes the edge; less is reported as close to tipping
const TELLS = 0.2; // LDU the centre of mass moves between two positions of a movement that are looked at
const WEAKER = 0.01; // LDU or grams by which a later pose is weaker than one looked at before it
const UPRIGHT = 0.01; // sine of the lean below which a turn is about a vertical axis
const UP: Vec3 = [0, 1, 0];

type Point = [number, number]; // world x, z

// Each part carried on a strand, with the connection that hangs it: the hung part and every part mated to it, directly or through others. Where these mates lead back to what its string starts at, the group stands with the model and hangs on nothing.
export function strandHung(view: ModelView): Map<string, Connection> {
  const next = neighbours(view.mated().map((c) => [c.a.part, c.b.part]));
  const by = new Map<string, Connection>();
  for (const c of view.connections.filter((x) => x.relation === "hung")) {
    const group = reached([c.a.part], next);
    if (!group.includes(c.b.part)) for (const id of group) if (!by.has(id)) by.set(id, c);
  }
  return by;
}

// The string that holds a hung part: of those from its connection's start, the one that ends nearest to it.
export function strandOf(view: ModelView, { a, b }: Connection): StrandRecord | undefined {
  const eye = worldConnector(view.part(a.part), view.connector(a)!).mid;
  const off = ({ points }: StrandRecord): number => length(subVec(points.at(-1)!, eye));
  return view.strands.filter(({ start }) => start?.part === b.part && start.connector === b.connector).sort((x, y) => off(x) - off(y))[0];
}

const lowests = new WeakMap<VoxelGrid, Map<string, number>>();
const feet = new WeakMap<VoxelGrid, Map<string, Point[]>>();

// What `make` gives for a grid and the numbers of `key`, made once in a run.
function once<T>(store: WeakMap<VoxelGrid, Map<string, T>>, grid: VoxelGrid, key: number[], make: () => T): T {
  let own = store.get(grid);
  if (own === undefined) store.set(grid, (own = new Map()));
  const k = key.join();
  let hit = own.get(k);
  if (hit === undefined) own.set(k, (hit = make()));
  return hit;
}

// The world's y axis, in the frame of a part.
const downIn = (rotation: Mat3): Vec3 => [rotation[3], rotation[4], rotation[5]];

// The world y of a part's lowest surface cell, where it is or at another place; LDraw's y points down.
export function lowOf(p: PartView, { rotation, position }: Placement = p): number {
  const grid = voxelsOf(p.catalog);
  return position[1] + once(lowests, grid, rotation, () => {
    let y = -Infinity;
    grid.forEachSurface((v) => (y = Math.max(y, mulVec(rotation, v)[1])), downIn(rotation), () => y);
    return y;
  });
}

// The surface cells of a placed grid at world y `from` or below, as x and z from its position: of the cells at one x the outermost two, which are all a hull can need.
const footOf = (grid: VoxelGrid, { rotation, position }: Placement, from: number): Point[] => once(feet, grid, [...rotation, position[1], from], () => {
  const ends = new Map<number, Point>(); // the least and the greatest z by x
  grid.forEachSurface((v) => {
    const [x, y, z] = mulVec(rotation, v);
    if (y + position[1] < from) return;
    const [low, high] = ends.get(x) ?? [z, z];
    ends.set(x, [Math.min(low, z), Math.max(high, z)]);
  }, downIn(rotation), () => from - position[1]);
  return [...ends].flatMap(([x, zs]) => zs.map((z): Point => [x, z]));
});

// Of these parts the lowest one and all within GROUND_TOLERANCE of it, each with its lowest point.
export function lowestParts(parts: PartView[]): { part: PartView; low: number }[] {
  const boxed = parts.map((part) => ({ part, box: worldBox(part.catalog, part).max[1] })).sort((a, b) => b.box - a.box);
  let ground = -Infinity;
  const near: { part: PartView; low: number }[] = [];
  for (const { part, box } of boxed) {
    if (box < ground - GROUND_TOLERANCE) break; // a part reaches no lower than its box
    near.push({ part, low: lowOf(part) });
    ground = Math.max(ground, near.at(-1)!.low);
  }
  return near.filter((n) => n.low >= ground - GROUND_TOLERANCE);
}

// The outer world points of each standing part within GROUND_TOLERANCE of the lowest one.
const contacts = oncePerView((view): { ground: number; points: Point[]; parts: PartView[] } => {
  const hung = strandHung(view);
  const lowest = lowestParts(view.parts.filter((p) => !hung.has(p.id)));
  const ground = Math.max(...lowest.map((n) => n.low));
  const from = ground - GROUND_TOLERANCE;
  const parts = lowest.map((n) => n.part);
  const points = parts.flatMap((p) => footOf(voxelsOf(p.catalog), p, from).map(([x, z]): Point => [x + p.position[0], z + p.position[2]]));
  return { ground, points, parts };
});

// The parts that touch the table: the standing parts within GROUND_TOLERANCE of the lowest point.
export const tableParts = (view: ModelView): PartView[] => contacts(view).parts;

// The world y of the table, that of the lowest point.
export const tableY = (view: ModelView): number => contacts(view).ground;

// The fraction t along c -> l where the segment leaves a convex counter-clockwise polygon that contains c, or null if l is inside.
function exitFraction(c: Point, l: Point, polygon: Point[]): number | null {
  if (insideBy(l, polygon) >= 0) return null;
  let t = 1;
  for (let i = 0; i < polygon.length; i += 1) {
    const [a, b] = [polygon[i], polygon[(i + 1) % polygon.length]];
    const [sc, sl] = [crossZ(a, b, c), crossZ(a, b, l)];
    if (sl < 0 && sc > 0) t = Math.min(t, sc / (sc - sl));
  }
  return t;
}

const round = (v: number, places = 1): number => Math.round(v * 10 ** places) / 10 ** places;

// The load at a point that brings a centre of mass over the polygon's edge: 0 where it lies outside already, null where no load there does.
function tipLoad(centre: Point, grams: number, at: Point, polygon: Point[]): number | null {
  if (insideBy(centre, polygon) <= 0) return 0;
  const t = exitFraction(centre, at, polygon);
  return t === null ? null : (grams * t) / (1 - t);
}

// A mass that one body carries.
interface Load {
  grams: number;
  at: Vec3; // its centre as built
  body: number | null; // null: it stays where it is drawn
  below: Vec3 | null; // of what hangs on a string: the middle of the part the string last runs over, or starts at where it names none; it keeps its distance from there and turns with that part's heading alone
}

// A movement the model stands through.
interface Mover {
  id: string; // the driver, or the largest part that a string holds
  text: string;
  unit: Driver["unit"];
  coords: number[]; // that change in it
  poses: { at: number; state: State }[]; // but for the built one
}

interface Pose {
  mover: string;
  position: number; // from the built pose
  unit: Driver["unit"];
}

// Where a load comes to lie when the bodies have moved.
function placeOf({ at, body, below }: Load, moves: RigidMove[]): Vec3 {
  const m = moves[body!];
  if (!below) return movePoint(m, at);
  const [x, y, z] = subVec(at, below);
  const { rotation: r } = m;
  const heading = Math.atan2(r[2] - r[6], r[0] + r[8]);
  const [c, s] = [Math.cos(heading), Math.sin(heading)];
  return addVec(movePoint(m, below), [c * x + s * z, y, c * z - s * x]);
}

interface Travel {
  poses: number;
  marginLdu: number; // of the weakest pose
  at: Pose[]; // of that pose; empty for the built one
  text: string; // the same in words
  loads: { grams: number | null; at: Pose[]; text: string }[]; // the least load that tips the model, per hung part
}

// The bodies of the parts on the table, the one that holds most of them first.
const standingOn = (table: PartView[], mech: Mechanism): number[] => [...Map.groupBy(table, (p) => mech.bodyOf(p.id))].sort(([, a], [, b]) => b.length - a.length).map(([body]) => body);

// What each string holds, followed each way from the built pose until it meets a part, an end or the table.
export function heldByStrings(view: ModelView, analysis: Analysis): ReturnType<typeof strungRuns> {
  const { ground, parts } = contacts(view);
  const { mech } = analysis;
  const [base] = standingOn(parts, mech);
  const sinks = ({ bodies }: Movement, { moves }: State): boolean => view.parts.some((p) => {
    const body = mech.bodyOf(p.id);
    if (!bodies.includes(body)) return false;
    const at = moved(p, against(moves[base], moves[body]));
    return worldBox(p.catalog, at).max[1] > ground + GROUND_TOLERANCE && lowOf(p, at) > ground + GROUND_TOLERANCE;
  });
  return strungRuns(analysis, strandHung(view), sinks);
}

// The weakest poses over the travel of the model: each position of every motor, every hand and all that a string holds, alone and two at once where they share no joint. The poses are seen from the body that stands on the table, on the polygon of the built one. Null where nothing moves any weight.
function travelOf(view: ModelView, builds: ModelView[], hangs: { hung: Connection; at: Vec3; grams: number }[], support: Point[], table: PartView[]): Travel | null {
  const { analysis, drivers } = solveMotion(view, builds);
  const { mech } = analysis;
  const standing = standingOn(table, mech);
  const [base] = standing;
  const moving = (b: number): number | null => (mech.rootOf(b) === mech.rootOf(base) ? b : null);

  // Whether the model stands on in a pose: what it stands on keeps still against the driver's own side, or turns about a vertical axis with everything else on the table. In any other it rolls or steers.
  const stands = ({ moves }: State, stator: number): boolean => {
    const seen = against(moves[stator], moves[base]);
    return samePlace(seen, STILL) || (length(cross(mulVec(seen.rotation, UP), UP)) <= UPRIGHT && standing.every((b) => samePlace(against(moves[base], moves[b]), STILL)));
  };

  const hung = strandHung(view);
  // What carries a hung part: of one hung below another, what carries the upper one. `passed`: the connections on the way there.
  const hangsOn = ({ hung: own }: (typeof hangs)[number], passed: Connection[] = []): Pick<Load, "body" | "below"> => {
    const from = view.part(strandOf(view, own)?.to ?? own.b.part);
    const next = hung.get(from.id);
    if (next && ![own, ...passed].includes(next)) return hangsOn(hangs.find((h) => h.hung === next)!, [own, ...passed]);
    const { min, max } = worldBox(from.catalog, from);
    return { body: moving(mech.bodyOf(from.id)), below: scaleVec(addVec(min, max), 0.5) };
  };
  const ends = hangs.map((h): Load => ({ grams: h.grams, at: h.at, ...hangsOn(h) }));
  const loads = [...Map.groupBy(view.parts, (p) => hung.get(p.id) ?? mech.bodyOf(p.id))].map(([on, parts]): Load => {
    const { grams, moment } = weigh(parts);
    const { body, below } = typeof on === "number" ? { body: moving(on), below: null } : ends[hangs.findIndex((h) => h.hung === on)];
    return { grams, at: scaleVec(moment, 1 / grams), body, below };
  }).concat(ends); // the ends last
  const total = loads.reduce((sum, l) => sum + l.grams, 0);
  // Where every load stands in a pose, from above.
  const placed = ({ moves }: State): Point[] => {
    const back = transpose(moves[base].rotation);
    return loads.map((l): Point => {
      const [x, , z] = l.body === null ? l.at : mulVec(back, subVec(placeOf(l, moves), moves[base].shift));
      return [x, z];
    });
  };

  // The positions of a run that move the centre of mass, each against the last one kept, outwards from the built pose.
  const telling = ({ at, states }: Run): Mover["poses"] => [1, -1].flatMap((way) => {
    const out: Mover["poses"] = [];
    let last = placed(mech.built());
    for (let k = at.indexOf(0) + way; k >= 0 && k < at.length; k += way) {
      const here = placed(states[k]);
      if (here.reduce((sum, [x, z], i) => sum + loads[i].grams * Math.hypot(x - last[i][0], z - last[i][1]), 0) < TELLS * total) continue;
      out.push({ at: at[k], state: states[k] });
      last = here;
    }
    return out;
  });
  const moverOf = (driver: Driver, run: Run, id: string, text: string): Mover[] => {
    const { stator } = sidesOf(mech, driver);
    if (!run.states.every((s) => stands(s, stator))) return [];
    const poses = telling(run);
    return poses.length > 0 ? [{ id, text, unit: driver.unit, coords: coordsOf(mech, run), poses }] : [];
  };
  const movers = [
    ...drivers.flatMap((d) => (d.by === "spring" || d.runs.length === 0 ? [] : moverOf(d, d.runs[0], d.id, driverText(view, d)))),
    ...heldByStrings(view, analysis).flatMap(({ movement, driver, run }) => {
      const largest = heaviest(movement.bodies.flatMap((b) => mech.partsOf(b)));
      return moverOf(driver, run, largest.id, `${nameOf(largest)} on its string`);
    }),
  ];
  if (movers.length === 0) return null;

  type Step = [Mover, number];
  const least: { value: number; steps: Step[] }[] = [{ value: Infinity, steps: [] }, ...ends.map(() => ({ value: Infinity, steps: [] }))]; // the margin, then the load of each hung part
  let poses = 0;
  const look = (state: State, steps: Step[]): void => {
    poses += 1;
    const places = placed(state);
    const centre: Point = [0, 1].map((k) => places.reduce((sum, p, i) => sum + loads[i].grams * p[k], 0) / total) as Point;
    const values = [insideBy(centre, support), ...ends.map((_, i) => tipLoad(centre, total, places[loads.length - ends.length + i], support) ?? Infinity)];
    values.forEach((value, i) => { if (value < least[i].value - WEAKER) least[i] = { value, steps }; });
  };
  look(mech.built(), []);
  for (const a of movers) for (const p of a.poses) look(p.state, [[a, p.at]]);
  for (const [i, a] of movers.entries()) for (const b of movers.slice(i + 1)) {
    if (b.coords.some((c) => a.coords.includes(c))) continue;
    for (const p of a.poses) for (const q of b.poses) look(mech.combine(p.state, a.coords, q.state), [[a, p.at], [b, q.at]]);
  }
  const told = ({ steps }: { steps: Step[] }): Pick<Travel, "at" | "text"> => ({
    at: steps.map(([m, at]) => ({ mover: m.id, position: round(at), unit: m.unit })),
    text: steps.length === 0 ? "as built" : `when ${steps.map(([m, at]) => `${m.text} is at ${at.toFixed(1)} ${m.unit}`).join(" and ")}`,
  });
  const [edge, ...tipping] = least;
  return { poses, marginLdu: edge.value, ...told(edge), loads: tipping.map((l) => ({ grams: Number.isFinite(l.value) ? l.value : null, ...told(l) })) };
}

// What is read of the check's data beside the report file.
export interface StabilityData {
  massGrams: number;
}

// `builds`: as solveMotion takes them.
export function checkStability(view: ModelView, builds: ModelView[] = [view]): CheckReport<StabilityData> {
  const bySource = { catalog: 0, volume: 0 };
  for (const m of view.parts.map((p) => massOf(p.catalog))) bySource[m.source] += m.grams;
  let { grams, moment } = weigh(view.parts);
  const hangs = view.connections.filter((c) => c.relation === "hung").map((c) => ({ hung: c, at: worldConnector(view.part(c.a.part), view.connector(c.a)!).mid, grams: c.grams ?? 0 }));
  for (const h of hangs) {
    grams += h.grams;
    moment = addVec(moment, scaleVec(h.at, h.grams));
  }
  const centre = scaleVec(moment, 1 / grams);
  const { ground, points, parts } = contacts(view);
  const support = hull(points);
  const over: Point = [centre[0], centre[2]];
  const edge = insideBy(over, support);
  const height = ground - centre[1];
  const tiltDegrees = edge > 0 ? (Math.atan2(edge, height) * 180) / Math.PI : 0;
  const minMargin = height * Math.tan((MIN_TILT * Math.PI) / 180);
  const travel = edge < 0 || parts.length === 0 ? null : travelOf(view, builds, hangs, support, parts);
  const rounded = (g: number | null): number | null => (g === null ? null : round(g));
  const hooks = hangs.map((h, i) => ({
    ...view.ref(h.hung.a), at: h.at.map((v) => round(v)), grams: round(h.grams), tipLoadGrams: rounded(tipLoad(over, grams, [h.at[0], h.at[2]], support)),
    leastTipLoadGrams: rounded(travel?.loads[i].grams ?? null), leastTipLoadAt: travel?.loads[i].at ?? null,
  }));

  const where: Vec3 = [round(centre[0]), round(ground), round(centre[2])];
  const refs: PartRef[] = parts.map(refOf);
  const summary = `centre of mass of ${round(grams)} g at ${round(height)} LDU above the table, ${round(Math.abs(edge))} LDU ${edge >= 0 ? "inside" : "outside"} the support polygon of ${parts.length} parts`;
  const findings: Finding[] = [
    edge < 0
      ? { severity: "error", code: "tips", message: `the model tips over: ${summary}`, parts: refs, fix: "Widen the base towards the centre of mass, add ballast on the other side, or bring heavy parts closer in.", location: where }
      : edge < minMargin
        ? { severity: "warning", code: "tip-margin", message: `the model is close to tipping: ${summary}, under the ${round(minMargin)} LDU of a ${MIN_TILT} degree lean`, parts: refs, fix: "Widen the base or move weight towards its middle.", location: where }
        : { severity: "info", code: "stands", message: `the model stands: ${summary}`, parts: [], fix: "None needed.", location: where },
  ];
  if (travel && travel.marginLdu < 0) {
    findings.push({
      severity: "warning", code: "tips-in-travel", message: `the model tips over on the way: its centre of mass lies ${round(-travel.marginLdu)} LDU outside the support polygon ${travel.text}`,
      parts: travel.at.map(({ mover }) => ({ id: mover, part: view.part(mover).part })), fix: "Widen the base, add ballast on the other side, or end the movement before it.",
    });
  }
  for (const [i, { id, part, tipLoadGrams, leastTipLoadGrams }] of hooks.entries()) if (leastTipLoadGrams !== null) {
    const { at, text } = travel!.loads[i];
    const asBuilt = at.length === 0 ? "the weakest of its positions" : `as built ${tipLoadGrams === null ? "no load there does" : `it takes ${tipLoadGrams} g`}`;
    findings.push({ severity: "info", code: "tip-load", message: `${leastTipLoadGrams} g more on the string of ${id} (${part}) tip the model ${text}; ${asBuilt}`, parts: [{ id, part }], fix: "None needed; lift less, or widen the base, if it is to carry more." });
  }
  return checkReport("stability", findings, {
    method: "static: part masses from catalog or solid voxel volume, support polygon is the convex hull of the lowest points as built; the travel is looked at one movement and two movements at a time",
    massGrams: round(grams),
    massFromCatalogGrams: round(bySource.catalog),
    massFromVolumeGrams: round(bySource.volume),
    centreOfMass: centre.map((v) => round(v)),
    groundY: round(ground),
    heightLdu: round(height),
    support: support.map((p) => p.map((v) => round(v))),
    supportParts: parts.map((p) => p.id),
    marginLdu: round(edge),
    minMarginLdu: round(minMargin),
    tiltDegrees: round(tiltDegrees),
    hung: hooks,
    travel: travel && { poses: travel.poses, marginLdu: round(travel.marginLdu), at: travel.at },
  });
}
