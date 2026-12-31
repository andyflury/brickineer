// Structure check: heuristic warnings, walls of beams among them, as an info pins that hold nothing and the runs of the cables, and as an error a cable that is shut in.
import { loadCatalog, usable } from "../catalog/load.ts";
import type { CatalogConnector, CatalogPart } from "../catalog/types.ts";
import { boundsOf } from "../catalog/voxels.ts";
import { addVec, cross, dot, length, mulVec, scaleVec, subVec, unit } from "../math.ts";
import type { Vec3 } from "../math.ts";
import { cableRuns, shutInCables } from "./cables.ts";
import { countedAs, partLimits } from "./inventory.ts";
import type { MechanismJoint } from "./mechanism/network.ts";
import { readingOf, ringsIn } from "./mechanism/sweep.ts";
import { worldBox } from "./overlap.ts";
import { checkReport } from "./report.ts";
import type { CheckReport, Finding } from "./report.ts";
import { facesOn, nameOf, refOf } from "./view.ts";
import type { ModelView, PartView } from "./view.ts";
import { isBore, isShaftEnd } from "../dsl/compat.ts";
import type { Connection } from "../dsl/model.ts";
import { worldPoint } from "../dsl/placement.ts";
import { LINE_TOLERANCE, worldConnector } from "../dsl/seat.ts";
import { reached } from "../graph.ts";
import { kit } from "../kit.ts";
import { cellKey, rect, union } from "../sketch/cells.ts";
import type { Cell, Cells } from "../sketch/cells.ts";
import { holeRow } from "../sketch/orient.ts";
import { studs, unitLdu } from "../sketch/units.ts";

const MAX_NAMED = 5; // parts a message names
const PARALLEL_SINE = 0.01; // sine of the angle two directions may differ by

export const isPin = (p: PartView): boolean => kit().parts.is(p.catalog).pin;
const isRodEnd = (c: CatalogConnector): boolean => c.type === kit().shafts.rod;
const isAxle = ({ catalog: { connectors } }: PartView): boolean => connectors.some(isRodEnd) && connectors.every(isShaftEnd);
const isLoad = (p: PartView): boolean => Boolean(p.catalog.gear) || kit().parts.is(p.catalog).carried;

function connectionsByPart(view: ModelView): Map<string, Connection[]> {
  const out = new Map<string, Connection[]>(view.parts.map((p) => [p.id, []]));
  for (const c of view.mated()) {
    out.get(c.a.part)?.push(c);
    out.get(c.b.part)?.push(c);
  }
  return out;
}

const endOn = (c: Connection, id: string) => (c.a.part === id ? c.a : c.b);
const otherEnd = (c: Connection, id: string) => (c.a.part === id ? c.b : c.a);

function singlePins(view: ModelView, conns: Map<string, Connection[]>, findings: Finding[]): void {
  for (const p of view.parts) {
    if (isPin(p) || isAxle(p)) continue;
    const list = conns.get(p.id)!;
    if (list.length !== 1) continue;
    const other = view.part(otherEnd(list[0], p.id).part);
    if (!isPin(other)) continue;
    findings.push({ severity: "warning", code: "single-pin", message: `${nameOf(p)} is held by the single pin ${other.id}`, parts: [view.ref(endOn(list[0], p.id)), refOf(other)], fix: "Add a second pin, or confirm it is meant to pivot." });
  }
}

// A part whose only connection is one stud, and which is longer than a stud square to it. What stands beside the part and keeps it from turning is not looked at.
function singleStuds(view: ModelView, conns: Map<string, Connection[]>, findings: Finding[]): void {
  for (const p of view.parts) {
    const list = conns.get(p.id)!;
    if (list.length !== 1) continue;
    const [own, other] = [endOn(list[0], p.id), otherEnd(list[0], p.id)];
    const [end, partner] = [view.connector(own), view.connector(other)];
    if (!end || ![end, partner].some((c) => c?.type === "stud") || ![end, partner].some((c) => c?.type === "anti-stud")) continue;
    const { min, max } = boundsOf(p.catalog);
    const reach = Math.max(...[0, 1, 2].filter((i) => Math.abs(end.axis[i]) < PARALLEL_SINE).map((i) => max[i] - min[i]));
    if (reach < unitLdu() + LINE_TOLERANCE) continue;
    const holder = view.part(other.part);
    findings.push({ severity: "warning", code: "single-stud", message: `${nameOf(p)} is held by a single stud at ${nameOf(holder)} and can turn on it`, parts: [view.ref(own), refOf(holder)], fix: "Join it at a second stud, or confirm that it is meant to turn." });
  }
}

function axles(view: ModelView, conns: Map<string, Connection[]>, findings: Finding[]): void {
  const { axleSpan, axleOverhang } = kit().craft;
  for (const p of view.parts) {
    if (!isAxle(p)) continue;
    const c = p.catalog.connectors.find(isRodEnd)!;
    const w = worldConnector(p, c);
    const along = (v: number[]): number => dot(subVec(v as [number, number, number], w.mid), w.axis);
    const stations = conns.get(p.id)!.flatMap((x) => {
      const other = view.part(otherEnd(x, p.id).part);
      if (isLoad(other)) return [];
      const hole = view.connector(otherEnd(x, p.id));
      return hole ? [along(worldConnector(other, hole).mid)] : [];
    }).sort((a, b) => a - b);
    if (stations.length === 0) continue;
    let span = 0;
    for (let i = 1; i < stations.length; i += 1) span = Math.max(span, stations[i] - stations[i - 1]);
    if (span > axleSpan + 1e-6) findings.push({ severity: "warning", code: "axle-span", message: `${nameOf(p)} runs ${span.toFixed(0)} LDU between supports`, parts: [{ ...refOf(p), connector: c.name }], fix: "Add a bearing between the supports." });
    const overhang = Math.max(c.length / 2 - stations.at(-1)!, stations[0] + c.length / 2);
    if (overhang > axleOverhang + 1e-6) findings.push({ severity: "warning", code: "axle-overhang", message: `${nameOf(p)} overhangs ${overhang.toFixed(0)} LDU beyond its last support`, parts: [{ ...refOf(p), connector: c.name }], fix: "Support the free end or shorten the axle." });
  }
}

// A part that moves in itself is one part here, held where others join any of its bodies.
function cantilevers(view: ModelView, conns: Map<string, Connection[]>, findings: Finding[]): void {
  const { cantilever, cantileverFrom } = kit().craft;
  for (const bodies of Map.groupBy(view.parts, (p) => p.record).values()) {
    if (bodies.some((p) => isPin(p) || isAxle(p) || isLoad(p) || p.catalog.motor)) continue;
    const [p] = bodies;
    const held = bodies.flatMap((b) => conns.get(b.id)!.filter((c) => view.part(otherEnd(c, b.id).part).record !== p.record).flatMap((c) => {
      const k = view.connector(endOn(c, b.id));
      return k ? [worldPoint(b, k.mid)] : [];
    }));
    if (held.length === 0) continue;
    const boxes = bodies.map((b) => worldBox(b.catalog, b));
    const [low, high] = [[0, 1, 2].map((i) => Math.min(...boxes.map((b) => b.min[i]))), [0, 1, 2].map((i) => Math.max(...boxes.map((b) => b.max[i])))];
    const sizes = high.map((v, i) => v - low[i]);
    const axis = sizes.indexOf(Math.max(...sizes));
    if (sizes[axis] < cantileverFrom) continue;
    const at = held.map((v) => v[axis]);
    const beyond = Math.max(high[axis] - Math.max(...at), Math.min(...at) - low[axis]);
    if (beyond > cantilever) findings.push({ severity: "warning", code: "cantilever", message: `${nameOf(p)} reaches ${beyond.toFixed(0)} LDU beyond its outermost connection`, parts: [refOf(p)], fix: "Connect the far end." });
  }
}

function oneSidedMotors(view: ModelView, conns: Map<string, Connection[]>, findings: Finding[]): void {
  const { motorSpread } = kit().craft;
  for (const p of view.parts) {
    if (!p.catalog.motor) continue;
    const outputs = facesOn(p.catalog, p.catalog.motor.output);
    const points = conns.get(p.id)!.map((c) => endOn(c, p.id)).filter((e) => !outputs.includes(e.connector)).flatMap((e) => {
      const k = view.connector(e);
      return k ? [k.mid] : [];
    });
    const spread = [0, 1, 2].map((i) => (points.length ? Math.max(...points.map((v) => v[i])) - Math.min(...points.map((v) => v[i])) : 0));
    if (Math.max(...spread) < motorSpread) findings.push({ severity: "warning", code: "motor-mount", message: `motor ${nameOf(p)} is mounted within ${Math.max(...spread).toFixed(0)} LDU, so it is held on one side only`, parts: [refOf(p)], fix: `Mount it at two places at least ${studs(motorSpread)} studs apart.` });
  }
}

// Where a joint bears along its axis: the middle of its hole. A joint's point can be anywhere on a long shaft.
function bearingOf(view: ModelView, j: MechanismJoint): Vec3 {
  const hole = [j.connection.a, j.connection.b].find((e) => view.connector(e)?.gender === "F");
  return hole ? worldConnector(view.part(hole.part), view.connector(hole)!).mid : j.point;
}

function oneSidedGears(view: ModelView, findings: Finding[]): void {
  const { joints, body } = readingOf(view).analysis.net; // where what nothing lets move is one body
  for (const g of ringsIn(view)) {
    if (g.part.catalog.gear?.turnsOn) continue; // a ring bears on the cylinder it turns on, which spans its tooth band
    const own = body(g.part.id);
    const stations = joints.filter((j) => body(j.a) !== body(j.b) && [j.a, j.b].some((p) => body(p) === own)).map((j) => dot(subVec(bearingOf(view, j), g.centre), g.line.axis));
    if (stations.length === 0) continue;
    const sides = new Set(stations.map(Math.sign).filter((s) => s !== 0));
    if (sides.size < 2 && !stations.includes(0)) findings.push({ severity: "warning", code: "gear-mount", message: `gear ${g.part.id} (${g.part.part}) has bearings on one side only`, parts: [{ id: g.part.id, part: g.part.part, connector: g.bore.name }], fix: "Add a bearing on the other side of the gear." });
  }
}

function loosePins(view: ModelView, conns: Map<string, Connection[]>, findings: Finding[]): void {
  const loose = view.parts.filter((p) => isPin(p) && new Set(conns.get(p.id)!.map((c) => view.part(otherEnd(c, p.id).part).record)).size === 1);
  if (loose.length === 0) return;
  findings.push({
    severity: "info",
    code: "loose-pin",
    message: `${loose.length} pin(s) sit in one part only: ${loose.slice(0, MAX_NAMED).map(nameOf).join(", ")}${loose.length > MAX_NAMED ? ` and ${loose.length - MAX_NAMED} more pin(s)` : ""}`,
    parts: loose.map(refOf),
    fix: "Pin a second part on, or leave it if it holds nothing on purpose.",
  });
}

// The middles of a straight beam's holes in their order, and the axis of its longest row of parallel holes: of all of them but in a beam with alternating ones. Null for a beam of another thickness than the kit's walls have and for any other part.
function straightBeam(part: CatalogPart): { holes: Vec3[]; axis: Vec3 } | null {
  if (!kit().parts.is(part).bar || part.connectors.some(isShaftEnd)) return null;
  const step = unitLdu();
  const row = holeRow(part);
  if (row.length < 2) return null;
  const along = unit(subVec(row.at(-1)!.mid, row[0].mid));
  const holes = part.connectors.filter(isBore).sort((a, b) => dot(subVec(a.mid, b.mid), along));
  const fits = holes.every((c, n) => Math.abs(c.length - kit().craft.wallThick) < LINE_TOLERANCE && Math.abs(dot(c.axis, along)) < PARALLEL_SINE && length(subVec(c.mid, addVec(holes[0].mid, scaleVec(along, n * step)))) < LINE_TOLERANCE);
  return fits ? { holes: holes.map((c) => c.mid), axis: row[0].axis } : null;
}

// A straight beam where it stands in the model.
interface Beam {
  part: PartView;
  holes: Vec3[];
  along: Vec3; // from its first hole to its last
  axis: Vec3; // of its holes
}

// A point seen from a beam's first hole, in studs: beside the beam, along it and along its holes.
function seenFrom({ holes: [first], along, axis }: Beam, point: Vec3): Vec3 {
  const d = scaleVec(subVec(point, first), 1 / unitLdu());
  return [dot(d, cross(axis, along)), dot(d, along), dot(d, axis)];
}

// Whether two beams lie side by side: in one layer, on lines a stud apart, with as many holes as the kit asks beside each other or all of the shorter beam.
function sideBySide(a: Beam, b: Beam): boolean {
  const near = seenFrom(a, b.holes[0]);
  if (Math.abs(Math.round(near[0])) !== 1 || length(cross(a.axis, b.axis)) > PARALLEL_SINE) return false;
  const far = seenFrom(a, b.holes.at(-1)!);
  if ([near, far].some(([beside, along, up]) => [beside - Math.round(near[0]), along - Math.round(along), up].some((off) => Math.abs(off) * unitLdu() > LINE_TOLERANCE))) return false;
  const [low, high] = [near[1], far[1]].map(Math.round).sort((x, y) => x - y);
  return Math.min(high, a.holes.length - 1) - Math.max(low, 0) + 1 >= Math.min(kit().craft.shared, a.holes.length, b.holes.length);
}

export interface Wall {
  beams: PartView[];
  cells: Cells; // its holes, by the line they lie on and their place along it
}

// The walls of a model: straight beams side by side in one layer, however the layer lies, as many lines wide as the kit asks at least.
export function wallsOf(view: ModelView): Wall[] {
  const left = new Set(view.parts.flatMap((part): Beam[] => {
    const own = straightBeam(part.catalog);
    const holes = own?.holes.map((h) => worldPoint(part, h));
    return own && holes ? [{ part, holes, along: unit(subVec(holes.at(-1)!, holes[0])), axis: mulVec(part.rotation, own.axis) }] : [];
  }));
  const out: Wall[] = [];
  for (const first of left) {
    const beams = reached([first], (a) => [...left].filter((b) => sideBySide(a, b)));
    for (const b of beams) left.delete(b);
    const cells = union(beams.flatMap((b) => b.holes.map((h): Cell => {
      const [beside, along] = seenFrom(first, h);
      return [Math.round(beside), Math.round(along)];
    })));
    if (new Set(cells.map(([line]) => line)).size >= kit().craft.wallWidth) out.push({ beams: beams.map((b) => b.part), cells });
  }
  return out;
}

// What a wall can be covered with: the flat panels and the straight beams a design may use, the largest first, of beams of one length those with the most round holes that face one way.
interface Covers {
  panels: { part: CatalogPart; wide: number; long: number }[];
  beams: { part: CatalogPart; holes: number }[];
}

function coversOf(): Covers {
  const parts = [...loadCatalog().values()].filter(usable).sort((a, b) => a.id.localeCompare(b.id));
  const round = (p: CatalogPart): number => holeRow(p).filter((c) => c.type === "pin-hole").length;
  return {
    panels: parts.flatMap((part) => {
      const { sheet } = kit().parts.is(part);
      return sheet ? [{ part, ...sheet }] : [];
    }).sort((a, b) => b.wide * b.long - a.wide * a.long),
    beams: parts.flatMap((part) => {
      const holes = straightBeam(part)?.holes.length;
      return holes ? [{ part, holes }] : [];
    }).sort((a, b) => b.holes - a.holes || round(b.part) - round(a.part)),
  };
}

// The parts that cover a wall's cells and no other: each panel where it lies wholly on cells still open, then beams in rows, along the lines or across them, whichever takes fewer. `left`: how many of a part there are. Null where these leave a cell open.
function coverOf(cells: Cells, { panels, beams }: Covers, left: (part: CatalogPart) => number): CatalogPart[] | null {
  const spare = (part: CatalogPart, laid: CatalogPart[]): boolean => left(part) > laid.filter((p) => countedAs(p) === countedAs(part)).length;
  const open = new Set(cells.map((c) => cellKey(...c)));
  const flat: CatalogPart[] = [];
  for (const { part, wide, long } of panels) for (const [w, d] of [[wide, long], [long, wide]]) for (const c of cells) {
    const under = rect(...c, w, d).map((x) => cellKey(...x));
    if (!under.every((k) => open.has(k)) || !spare(part, flat)) continue;
    for (const k of under) open.delete(k);
    flat.push(part);
  }
  const ways = [[1, 0], [0, 1]].map(([i, k]): CatalogPart[] | null => {
    const isOpen = ([line, along]: Cell, n: number): boolean => open.has(cellKey(line + n * i, along + n * k));
    const rows = cells.filter((c) => isOpen(c, 0) && !isOpen(c, -1)).map((c) => {
      let n = 1;
      while (isOpen(c, n)) n += 1;
      return n;
    });
    const laid = [...flat];
    for (let row of rows) while (row > 0) {
      const next = beams.find(({ part, holes }) => holes <= row && row - holes !== 1 && spare(part, laid)); // no beam has one hole
      if (!next) return null;
      laid.push(next.part);
      row -= next.holes;
    }
    return laid;
  });
  return ways.filter((w) => w !== null).sort((a, b) => a.length - b.length)[0] ?? null;
}

// A warning for each wall that at most half as many parts would cover. A model that may not buy covers it with what the stock has left beside the parts outside the wall, a wall before it counted as covered.
export function beamWalls(view: ModelView): Finding[] {
  const walls = wallsOf(view);
  if (walls.length === 0) return [];
  const [covers, conns] = [coversOf(), connectionsByPart(view)];
  const limitOf = view.json.buy ? null : partLimits();
  const used = new Map<string, number>(); // by countedAs of a part
  const use = (parts: CatalogPart[], n: 1 | -1): void => {
    for (const p of parts) used.set(countedAs(p), (used.get(countedAs(p)) ?? 0) + n);
  };
  const left = (part: CatalogPart): number => (limitOf ? limitOf(part).limit - (used.get(countedAs(part)) ?? 0) : Infinity);
  use(view.parts.filter((p) => p.id === p.record).map((p) => p.catalog), 1);
  return walls.flatMap(({ beams, cells }): Finding[] => {
    const own = beams.map((b) => b.catalog);
    use(own, -1);
    const cover = coverOf(cells, covers, left);
    const fewer = cover !== null && cover.length * 2 <= beams.length;
    use(fewer ? cover : own, 1);
    if (!fewer) return [];
    const pins = new Set(beams.flatMap((b) => conns.get(b.id)!.map((c) => otherEnd(c, b.id).part)).filter((id) => isPin(view.part(id)))).size;
    const parts = [...Map.groupBy(cover, (p) => p.id)].map(([id, list]) => `${id} x${list.length}`).join(", ");
    return [{
      severity: "warning",
      code: "beam-wall",
      message: `${beams.length} beams side by side from ${beams[0].id} (${beams[0].part}) on make a wall that ${cover.length} part${cover.length === 1 ? "" : "s"} would cover: ${parts}; ${pins} pin${pins === 1 ? " holds" : "s hold"} it`,
      parts: beams.map(refOf),
      fix: "Use them where their holes meet what the wall is pinned to, or leave it open.",
    }];
  });
}

export function checkStructure(view: ModelView): CheckReport {
  const findings: Finding[] = [];
  const conns = connectionsByPart(view);
  singlePins(view, conns, findings);
  singleStuds(view, conns, findings);
  axles(view, conns, findings);
  cantilevers(view, conns, findings);
  oneSidedMotors(view, conns, findings);
  oneSidedGears(view, findings);
  loosePins(view, conns, findings);
  findings.push(...beamWalls(view), ...cableRuns(view), ...shutInCables(view));
  return checkReport("structure", findings, { heuristic: true });
}
