// A model written by position: every part at a point of a stud frame, its connections found by code, its faults collected.
import { writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { missingFiles } from "../catalog/geometry-file.ts";
import { catalogVersion, getPart, loadCatalog, PartRefused, usable } from "../catalog/load.ts";
import type { CatalogConnector, CatalogPart, ConnectorType } from "../catalog/types.ts";
import { neededIn, partLimits } from "../checks/inventory.ts";
import { bentOf } from "../dsl/bent.ts";
import type { Bent } from "../dsl/bent.ts";
import { isShaftEnd, matesOf } from "../dsl/compat.ts";
import { finished } from "../dsl/finished.ts";
import { better, seatsOf, Standing } from "../dsl/fit.ts";
import type { Joins } from "../dsl/fit.ts";
import { toMpd } from "../dsl/ldraw-output.ts";
import { MirrorError, mirrorPart } from "../dsl/mirror.ts";
import { ConnectionError, connectorOf, Model, partFor, STEP_LIMIT } from "../dsl/model.ts";
import type { Chosen, End, Fault, Named, PartAt, PartOptions, PlacedStep, Strand, SubmodelAt } from "../dsl/model.ts";
import { compose, worldPoint } from "../dsl/placement.ts";
import type { Placement } from "../dsl/placement.ts";
import { worldConnector } from "../dsl/seat.ts";
import type { WorldConnector } from "../dsl/seat.ts";
import { loopSummary, parseSegments, solveLoop } from "../geometry/loop.ts";
import { sameTransform } from "../import/map.ts";
import { ImportError } from "../import/parse.ts";
import { kit, roles } from "../kit.ts";
import type { FlexibleEnd } from "../kit.ts";
import { addVec, cross, dot, frameOf, IDENTITY, length, mulMat, mulVec, polar, scaleVec, subVec, transpose, unit } from "../math.ts";
import type { Mat3, Vec3 } from "../math.ts";
import { hasOrder } from "../order/orders.ts";
import { lineOutside, modelBeingBuilt, mpdBeside } from "../paths.ts";
import { highOf, layCourses, showStock, Stock } from "./bond.ts";
import type { Course, Kind, Laid, Solid } from "./bond.ts";
import { cellKey, showCells, union } from "./cells.ts";
import type { Cell, Cells } from "./cells.ts";
import { colourOf, schemeOf } from "./colour.ts";
import type { Painted, Role, Scheme } from "./colour.ts";
import { chainLinks, notRound, treadLinks } from "./loops.ts";
import { coreOf, FRONT, holeRow, onStuds, orientations, plusEnd, UP } from "./orient.ts";
import type { Core, Wish } from "./orient.ts";
import { flip, frameAt, heading, levelLdu, Refusal, rotationOf, show, showDir, toLdu, toStuds, unitLdu } from "./units.ts";
import type { AxisName, Dir, Point, Turn } from "./units.ts";
import { writtenParts } from "./written.ts";
import type { Written } from "./written.ts";

export { minus, rect, rim, union } from "./cells.ts";
export type { Cell, Cells } from "./cells.ts";
export { turned } from "./units.ts";
export type { Dir, Point } from "./units.ts";

const FIT = 0.5; // LDU a connector may lie off the point it is given
const ALONG = 0.9999; // cosine from which two directions of a part are one line
const ASKEW = 0.1; // off 0, 1 and -1: a part with a larger entry in its turn lies askew

export interface Look {
  color?: number | Role; // LDraw colour, or the part's role in the scheme
  plain?: number; // for the toolkit's own code: the LDraw colour in a model without a scheme, where `color` says nothing
  label?: string; // the part's name in reports
}

// For the toolkit's own code: a step's text that names a colour, and the one without it for a model with a scheme.
export interface StepText {
  plain: string;
  schemed: string;
}

export interface States {
  stop?: boolean; // an end stop: a joint past a slip clutch turns until it meets the part
  function?: string; // on a motor, or on a part a hand turns or pushes: what it drives, in the model's language
  works?: { as: string; on: Ref; free: Dir }; // does to `on` what no geometry shows, in a role of the kit's kinds of motion; free: by the role, the direction from which `on` is seen to go on counter-clockwise past it, or the one in which something presses it on `on`
}

export interface PartSpec extends Look, States {
  axis?: Dir; // of a beam's holes, or of the first connector named
  up?: Dir; // where the part's stud side faces
  front?: Dir; // where the part's own +z faces, such as a motor's output
  extension?: number; // of a sliding part, LDU
  bend?: [number, number]; // of a universal joint, degrees
  angle?: number; // of a turntable's toothed half, degrees, counter-clockwise seen from its side
  guide?: { by: Ref; along: Dir }; // slides along a direction between smooth faces of `by` and of what is fixed to it
}

export type TreadWheel = Point | [id: string, at: Point]; // a bare point is the kit's sprocket

export interface TreadLaid {
  links: number; // of the whole loop, 0 for one that is refused
  slack: number; // studs the links are together longer than the way round the wheels
  turns: number[]; // degrees each sprocket is turned from how `on` puts it to hold its bars, about the letter of the tread's axis: the rear one, the front one, then those of `round`; 0 for a wheel without notches
}

export interface SketchOptions {
  title?: string; // the submodel's name a child reads
  stepLimit?: number | null; // parts above which a step is split; null keeps every step whole
  scheme?: Scheme; // the colours of a model with a body, given to the sketch that is built, for every sketch in it
  buy?: boolean; // parts beyond the stock may be bought: the parent's choice for the model, given to the sketch that is built, which then keeps the pieces of the .mpd beside its model.ts
}

interface Origin {
  label: string;
  line: number | undefined;
  cover?: true; // drawn inside cover()
}

// The colour an entry was given.
interface Paint {
  said: Look["color"];
  plain: number; // without a word and without a scheme
  strand: boolean; // of a chain, a tread or a string, which has `plain` with a scheme too
}

interface Item extends Origin {
  kind: "part";
  part: CatalogPart; // at its extension, bend and angle
  paint: Paint;
  states: Omit<States, "works">;
  turns: Placement[]; // every placement that meets what was asked, the default first; one once the part keeps its turn
  asked: Placement[]; // all of them, also then
  frame: Mat3; // the turn of the frame it is drawn in
  says?: [word: string, own: Vec3]; // what its call first says of its way round, and the part's own direction that speaks of; none where the author has no say or every way round is as good
  cross: CatalogConnector | null; // its axle or cross hole while nothing says how the cross lies
  joined?: PlacedSpot[]; // of a pin of a join: the parts it holds
  hung?: { connector: string; from: StringItem; grams?: number };
  guide?: { by: PlacedSpot; along: Vec3 }; // along: in the sketch, unit
  works?: { as: string; on: PlacedSpot; free: Vec3 }; // free: in the sketch, unit
  beams?: Lay[]; // of a strut: every beam that reaches, the shortest first, of which build() takes one
  span?: number; // of a strut: holes from its one end to the other
}

// A part at every placement that meets what was asked of it.
interface Lay {
  part: CatalogPart;
  turns: Placement[];
  row: Vec3; // the part's own direction along its holes
}

interface SubItem extends Origin {
  kind: "sub";
  sketch: Sketch;
  at: Placement;
  mirrored: boolean; // across x, before it is placed
}

interface LayerItem extends Origin {
  kind: "layer";
  courses: Course[];
  paint: Paint;
  states: Pick<States, "stop">;
}

interface ChainItem extends Origin {
  kind: "chain";
  gears: [PlacedSpot, PlacedSpot];
  links: number | undefined;
  paint: Paint;
}

interface StringEnd {
  spot: PlacedSpot;
  connector: string; // its name in the model, on the image of a mirrored part
}

interface StringItem extends Origin {
  kind: "string";
  points: Vec3[];
  start: StringEnd | null;
  to: PlacedSpot | null; // the part its far end is tied to or last runs over
  bent: { part: string; ends: [StringEnd, StringEnd]; closed: boolean; crossed: boolean } | null; // of a string of a part, which has neither start nor to
  paint: Paint;
}

type Entry = Item | SubItem | LayerItem | ChainItem | StringItem;

// A part as a sketch sees it: its own, or one of a submodel, through the submodels on the way to it from the outermost in.
interface Spot {
  sketch: Sketch;
  label: string;
  item: Item | null; // null for a part that could not be placed
  subs: SubItem[];
}

type PlacedSpot = Spot & { item: Item };

// The part whose missing place a lost point comes from.
const lostPoints = new WeakMap<object, string>();

function lostPoint(label: string): Point {
  const p: Point = [NaN, NaN, NaN];
  lostPoints.set(p, label);
  return p;
}

const dependsOn = (label: string): Refusal => new Refusal(`it depends on ${label}, which could not be placed`, `Fix the fault of ${label} first.`);

// A placed part.
export class Ref {
  readonly spot: Spot; // for the sketch
  readonly #point: (n: number | string, along: number) => Point;
  constructor(spot: Spot, point: (n: number | string, along: number) => Point) {
    this.spot = spot;
    this.#point = point;
  }
  // The middle of hole n of the part's hole row, or of a connector by name, moved `along` its axis towards the axis's + end; a point of the frame that is being drawn in.
  hole(n: number | string, along = 0): Point {
    return this.#point(n, along);
  }
}

// A placed submodel.
export class SubRef {
  readonly #at: (p: Point) => Point;
  readonly #of: (ref: Ref) => Ref;
  constructor(at: (p: Point) => Point, of: (ref: Ref) => Ref) {
    this.#at = at;
    this.#of = of;
  }
  // A point of the submodel, in the frame that is being drawn in.
  at(p: Point): Point {
    return this.#at(p);
  }
  // A part of the submodel, as the sketch it is placed in sees it. Its holes keep the names they have in the submodel, mirrored or not.
  of(ref: Ref): Ref {
    return this.#of(ref);
  }
}

// A string, for what hangs on it.
export class StringRef {
  readonly label: string;
  readonly item: StringItem | null; // null for a string that could not be placed
  constructor(label: string, item: StringItem | null) {
    this.label = label;
    this.item = item;
  }
}

// The first thing an entry names by its Ref or its string that is a cover.
function coverUnder(e: Entry): string | null {
  if (e.kind === "part" && e.hung?.from.cover) return e.hung.from.label;
  const spots = e.kind === "part" ? [e.guide?.by, e.works?.on, e.hung?.from.start?.spot, ...(e.joined ?? [])] : e.kind === "chain" ? e.gears : e.kind === "string" ? [e.start?.spot, e.to, ...(e.bent?.ends.map((x) => x.spot) ?? [])] : [];
  return spots.find((s) => s && (s.item.cover || s.subs.some((sub) => sub.cover)))?.label ?? null;
}

// What a cover took of a part of the frame whose way round was still open: the place of one connector, or of all with null. It was taken at the first of the part's turns.
interface Taken extends Origin {
  spot: PlacedSpot;
  connector: string | null;
  as?: Facing; // what else was taken of the connector
}

// What a call reads of a connector beside its place: the line of its axis, or the way its axis points.
type Facing = "line" | "way";

// Whether a direction of a part's own lies on one line at two of the part's turns, or points one way.
function facesAlike(own: Vec3, a: Placement, b: Placement, as: Facing): boolean {
  const [v, w] = [mulVec(a.rotation, own), mulVec(b.rotation, own)];
  return length(as === "line" ? cross(v, w) : subVec(v, w)) < 1e-6;
}

// What the sketches of one build share.
interface Yard {
  covers: boolean; // whether what cover() drew is in the build
  times: Map<Sketch, number>; // how often each sketch stands in the model
  names: Map<Sketch, string>; // of their models, each once
  written: Map<string, Written[][]>; // what a layer keeps its pieces from, by those names
  laid: Map<Course, Laid>; // the layers, of a whole model those of its frame from the start
  kept: { part: CatalogPart; n: number; colour: number | null }[]; // the pieces the layers keep
  anew: boolean; // whether a layer was laid from the stock
  stock: Stock; // for the layers
  colourOf: (paint: Paint) => number | null; // that an entry's parts are taken from the stock in, null for any
  buy: boolean; // the choice of the sketch that is built, which holds for every sketch in it
  scheme: Scheme | null; // likewise
  models: Map<Sketch, Model>;
  index: Map<Item | SubItem, number>; // place among the parts, or the submodels, of its model
  faults: Fault[];
}

// A mirror across y or z is one across x and this half turn, so a submodel has one mirror image.
const HALF: Record<AxisName, Mat3> = { x: IDENTITY, y: [-1, 0, 0, 0, -1, 0, 0, 0, 1], z: [-1, 0, 0, 0, 1, 0, 0, 0, -1] };
const acrossX = ([x, y, z]: Vec3): Vec3 => [0 - x, y, z];

const AXIS_NAMES: AxisName[] = ["x", "y", "z"];
const AS_POINT = "Three numbers are a point, not a vector: for a direction give the first point plus the vector, a whole number of holes long.";
const TOO_LONG = "Lay two beams end to end and a third beside them, with four pins.";

// The line of the model that called the sketch.
const callerLine = (): number | undefined => lineOutside(new Error().stack, "engine/src/sketch", ...kit().quotes.map((dir) => join(kit().folder, dir)));

// What a sketch refuses, as a refusal: its own, a connector a part does not have, a mirror image no part gives and a part, an extension or a bend the catalog does not allow. Any other error is no fault of the model and is thrown on.
function refusal(e: unknown): Refusal {
  if (e instanceof Refusal) return e;
  if (e instanceof ConnectionError || e instanceof MirrorError || e instanceof PartRefused) return new Refusal(e.message, "Take part numbers and connector names from the catalog.");
  throw e;
}

const paintOf = ({ color, plain }: Look, strand = false): Paint => ({ said: color, plain: plain ?? kit().looks.defaults[strand ? "strand" : "part"], strand });

// The colour of a part of an entry, or of a string without one. Where what is said of it is refused, it has the colour it has without a word.
function painted({ said, plain, strand }: Paint, part: CatalogPart | null, scheme: Scheme | null): { as: Painted; refused: Refusal | null } {
  const own = strand ? null : part;
  try {
    return { as: colourOf(own, said, scheme, plain), refused: null };
  } catch (e) {
    return { as: colourOf(own, undefined, scheme, plain), refused: refusal(e) };
  }
}

// One fault for those of one line that say the same, which `more` says of the others.
const oncePerLine = (faults: Fault[], more: (n: number) => string): Fault[] =>
  [...Map.groupBy(faults, (f) => `${f.line} ${f.message}`).values()].map(([first, ...others]) => (others.length === 0 ? first : { ...first, message: first.message + more(others.length) }));

const direction = (d: Dir | undefined): Vec3 | undefined => (d === undefined ? undefined : heading(d).dir);

// The catalog part at its extension, bend and angle.
function resolve(id: string, spec: Pick<PartSpec, "extension" | "bend" | "angle">): CatalogPart {
  if (Object.hasOwn(kit().parts.flexible, id)) throw new Refusal(`${id} is bent to run between others and has no place of its own`, "State it with `string` and `of`.");
  const options: PartOptions = { extension: spec.extension, bend: spec.bend };
  if (spec.angle === undefined) return partFor(id, options);
  if (getPart(id).joint?.kind !== "turntable") throw new Refusal(`${id} takes no angle, only a turntable does`, "Turn it by its points, by up or front, or in a frame with at().");
  if (!Number.isFinite(spec.angle)) throw new Refusal("its angle is no number", "Give the angle in degrees.");
  return partFor(id, { ...options, bend: [0, 0 - spec.angle] });
}

// Points near `to` at a whole distance from `from`, moved by half studs square to `axis`, as advice.
function wholeNear(from: Point, to: Point, axis: Vec3): string {
  const free = [0, 1, 2].sort((a, b) => Math.abs(axis[a]) - Math.abs(axis[b])).slice(0, 2);
  const found: { p: Point; d: number; moved: number }[] = [];
  for (let a = -6; a <= 6; a += 1) for (let b = -6; b <= 6; b += 1) {
    const p: Point = [...to];
    p[free[0]] += a / 2;
    p[free[1]] += b / 2;
    const d = length(subVec(p, from));
    if (d > 0.5 && Math.abs(d - Math.round(d)) * unitLdu() <= FIT) found.push({ p, d: Math.round(d), moved: Math.hypot(a, b) });
  }
  const best = found.sort((x, y) => x.moved - y.moved).slice(0, 3).map((f) => `${show(f.p)} at ${f.d}`);
  return best.length > 0 ? `The nearest points a whole number of holes away: ${best.join(", ")}.` : "Move an end until the distance is a whole number of holes.";
}

const QUARTERS = orientations({}); // every turn of a part that lies square

// The directions, as the author writes them, along which a connector's axis can lie while the part meets an aim: every main direction, without its sign where both ways do, or the only one of an axis along the aim. None where the axis can lie along no main direction and in more than one other.
function axesFor(aim: NonNullable<Wish["aim"]>, own: Vec3): string[] {
  const meets = (d: Dir): boolean => orientations({ aim, axis: { own, to: heading(d) } }).length > 0;
  const main = AXIS_NAMES.flatMap((a) => {
    const signed = [`+${a}`, `-${a}`].filter((d) => meets(d as Dir));
    return signed.length === 2 ? [`"${a}"`] : signed.map((d) => `"${d}"`);
  });
  const along = dot(unit(aim.from), own);
  return main.length === 0 && Math.abs(along) > ALONG ? [showDir(scaleVec(unit(aim.to), Math.sign(along)))] : main;
}

// Why two connectors of a part cannot be put at two points: they lie on one diagonal of it and the points on the mirrored one, so every turn that meets the wish lays it askew in the frame, while two others of its connectors would lie square there. Null when that is not so.
function askewOn(part: CatalogPart, names: [string, string], wish: Wish & { aim: { from: Vec3; to: Vec3 } }): Refusal | null {
  const { aim: { from, to }, axis } = wish;
  const askew = (turn: Mat3): boolean => turn.some((v) => Math.abs(v - Math.round(v)) > ASKEW);
  const turns = orientations(wish);
  if (!turns.every(askew)) return null;
  const sizes = (v: Vec3): number[] => v.map(Math.abs).sort((a, b) => a - b);
  const wanted = sizes(to);
  const alike = (v: Vec3): boolean => sizes(v).every((s, i) => Math.abs(s - wanted[i]) <= FIT);
  if (!alike(from)) return null; // the points lie on no diagonal such as the connectors'
  const [a, b] = names.map((n) => connectorOf(part, n).type);
  for (const c of part.connectors) for (const d of part.connectors) {
    const other = subVec(d.mid, c.mid);
    if (c.type !== a || d.type !== b || !alike(other)) continue;
    if (orientations({ ...wish, aim: { from: other, to }, axis: axis && { own: c.axis, to: axis.to } }).every(askew)) continue;
    const trace = Math.max(...turns.flatMap((t) => QUARTERS.map((q) => t.reduce((sum, v, i) => sum + v * q[i], 0)))); // of the smallest turn between the two
    const degrees = (Math.acos((trace - 1) / 2) * 180) / Math.PI;
    return new Refusal(`${names.join(" and ")} lay it ${degrees.toFixed(1)} degrees askew: both points are met, along its other diagonal`, `Give ${c.name} and ${d.name} for these points, which lay it square, or draw it in a frame turned with at() if it is meant to stand so.`);
  }
  return null;
}

export class Sketch {
  readonly name: string;
  readonly #options: SketchOptions;
  readonly #steps: { text: string | StepText; entries: Entry[] }[] = [];
  #open: Entry[] = []; // placed since the last step
  readonly #faults: Fault[] = [];
  readonly #labels = new Map<string, number>(); // how often each was given
  readonly #lost: string[] = []; // the labels of what could not be placed
  #frame: Placement = { rotation: IDENTITY, position: [0, 0, 0] }; // that is being drawn in
  #covering = false; // while cover() draws
  readonly #taken: Taken[] = [];
  readonly #fixed: { item: Item; turns: Placement[]; cross: CatalogConnector | null }[] = []; // each part a call had keep its turn, with what was open of it before

  #dropped: string[] | null = null; // the labels of what a frame without a place holds, while it is drawn

  // Throws without a workspace and its catalog, which every part comes from.
  constructor(name: string, options: SketchOptions = {}) {
    loadCatalog();
    this.name = name;
    this.#options = options;
  }

  // A part on studs, the lowest corner of its cells at `cell` and its underside `level` plates above y 0, turned by quarter turns.
  brick(id: string, cell: Cell, level: number, spec: Look & States & { turn?: number } = {}): Ref {
    return this.#placeOne(id, spec, [cell?.[0], cell?.[1], level], (o) => {
      const part = resolve(id, {});
      const { turn = 0 } = spec;
      if (turn % 90 !== 0) throw new Refusal(`${turn} is no quarter turn`, "Draw it in a frame with at() to turn it by another angle.");
      const at = onStuds(part, rotationOf({ turn }), cell, level);
      if (at === null) throw new Refusal(`${id} has no underside that takes studs`, "Place it with on, beam or part.");
      return this.#put(o, part, spec, [compose(this.#frame, at)]);
    });
  }

  // A beam with hole `hole` of its hole row at a point, the row running to another point, which three numbers always are, or in a direction such as "+x".
  beam(id: string, at: Point, towards: Point | Dir, spec: PartSpec & { hole?: number } = {}): Ref {
    return this.#placeOne(id, spec, [at, typeof towards === "string" ? 0 : towards], (o) => {
      const { part, turns, row } = this.#lay(id, at, towards, spec);
      return this.#put(o, part, spec, turns, null, { says: ["direction", row] });
    });
  }

  // The shortest beam with holes at both points that is in stock beside everything else the model names, as build() finds it; in a model that may buy, the shortest there is once none in stock is left.
  strut(from: Point, to: Point, spec: Look & States & { axis?: Dir; up?: Dir; brick?: boolean } = {}): Ref {
    return this.#placeOne("strut", spec, [from, to], (o) => {
      const far = length(subVec(to, from));
      const holes = Math.round(far);
      if (holes < 1 || Math.abs(far - holes) * unitLdu() > FIT) throw new Refusal(`${show(to)} is ${far.toFixed(3)} holes from ${show(from)}, no whole number`, wholeNear(from, to, heading(spec.axis ?? "z").dir));
      const all = [...loadCatalog().values()].filter((p) => usable(p) && kit().parts.is(p).strut === (spec.brick ? "brick" : "bar"))
        .map((part) => ({ part, holes: holeRow(part).length })).sort((a, b) => a.holes - b.holes);
      const beams = all.filter((b) => b.holes > holes).map((b) => this.#lay(b.part.id, from, to, spec));
      if (beams.length === 0) {
        const limitOf = partLimits();
        throw new Refusal(`no beam with ${holes + 1} holes is in stock, the longest has ${all.findLast((b) => limitOf(b.part).limit > 0)?.holes ?? 0}`, TOO_LONG);
      }
      return this.#put(o, beams[0].part, spec, beams[0].turns, null, { beams, span: holes });
    });
  }

  // A part that turns on its middle line, such as a pin, an axle, a gear, a bush or a wheel, with its middle at a point.
  on(id: string, at: Point, axis: Dir, spec: PartSpec = {}): Ref {
    return this.#placeOne(id, spec, [at], (o) => {
      const part = resolve(id, spec);
      const core = coreOf(resolve(id, { extension: spec.extension })); // a bent joint turns on its near half's line
      if (!core) throw new Refusal(`${id} has no pin, axle or bore`, "Place it with brick or part.");
      const crossed = core.connector.type === "axle" || core.connector.type === "axle-hole";
      const turns = this.#centred(core, at, axis, spec);
      return this.#put(o, part, spec, turns, crossed && spec.up === undefined && spec.front === undefined ? core.connector : null, lopsided(part, core) ? { says: ["axis", core.axis] } : {});
    });
  }

  // Any part by one or two of its connectors, each with its middle at a point. A sliding part takes the extension two points ask for.
  part(id: string, points: Record<string, Point>, spec: PartSpec = {}): Ref {
    const given = Object.entries(points ?? {});
    return this.#placeOne(id, spec, given.map(([, p]) => p), (o) => {
      if (given.length < 1 || given.length > 2) throw new Refusal(`it has ${given.length} connector points`, "Give one or two connectors, each with its point.");
      const [[first, at], second] = given;
      const to = second && subVec(toLdu(second[1]), toLdu(at));
      const between = (p: CatalogPart): Vec3 => subVec(connectorOf(p, second[0]).mid, connectorOf(p, first).mid);
      const { slide } = getPart(id);
      let { extension } = spec;
      if (slide && extension === undefined && to) {
        // The two connectors lie at `start` retracted and move apart by `slide.axis` per LDU.
        const start = between(partFor(id, { extension: 0 }));
        const end = between(partFor(id, { extension: slide.travel }));
        if (length(subVec(end, start)) < 1) throw new Refusal(`${first} and ${second[0]} are on the same half, so they do not say how far it is extended`, `Give extension, 0 to ${slide.travel} LDU.`);
        const way = unit(subVec(end, start));
        const b = dot(start, way);
        const root = Math.sqrt(Math.max(0, b * b - dot(start, start) + dot(to, to)));
        extension = [root - b, 0 - root - b].map((e) => Math.min(slide.travel, Math.max(0, e))).find((e) => Math.abs(length(addVec(start, scaleVec(way, e))) - length(to)) <= FIT);
        if (extension === undefined) throw new Refusal(`${first} and ${second[0]} are ${(length(start) / unitLdu()).toFixed(2)} to ${(length(end) / unitLdu()).toFixed(2)} studs apart over its stroke, the points ${(length(to) / unitLdu()).toFixed(3)}`, "Move one of the points.");
      }
      const part = resolve(id, { ...spec, extension });
      const own = connectorOf(part, first);
      let aim: Wish["aim"];
      if (to) {
        const from = between(part);
        if (Math.abs(length(from) - length(to)) > FIT || length(to) < 1) throw new Refusal(`${first} and ${second[0]} are ${(length(from) / unitLdu()).toFixed(3)} studs apart on it, the points ${(length(to) / unitLdu()).toFixed(3)}`, "Move one of the points.");
        aim = { from, to };
      }
      const wish: Wish = { aim, axis: spec.axis === undefined ? undefined : { own: own.axis, to: heading(spec.axis) }, up: direction(spec.up), front: direction(spec.front) };
      const turns = this.#solve(own.mid, at, wish);
      if (turns.length === 0) {
        const fits = aim ? axesFor(aim, own.axis) : [];
        throw new Refusal(`${first} cannot point along that axis with ${second?.[0]} at its point`, fits.length > 0 ? `Give axis ${fits.join(" or ")}, or leave it out.` : `Leave axis out, or give the one ${first} has when both points are met.`);
      }
      const why = aim && askewOn(part, [first, second[0]], { ...wish, aim });
      if (why) throw why;
      return this.#put(o, part, spec, turns, null, { says: ["axis", own.axis] });
    });
  }

  // Pins through the free holes that two or three parts lying face to face share, as far apart as they allow.
  join(parts: Ref[], spec: Look & { pins?: number; free?: boolean } = {}): void {
    this.#attempt("pins", spec, [], () => undefined, (o) => {
      const spots = parts.map((r) => this.#mine(r));
      if (spots.length < 2 || spots.length > 3) throw new Refusal(`it joins ${spots.length} parts`, "Join two or three parts that lie face to face.");
      const names = spots.map((s) => s.label).join(" and ");
      const { short, long } = kit().parts.pins;
      const holes = matesOf(coreOf(getPart(short.tight))!.connector.type);
      const [first, ...others] = spots.map((s) => {
        if (!this.#covering || s.item.cover || !liesTheSame(s.item)) this.#keep(s, null);
        return seen(s, holes);
      });
      // Half a hole's length to its part's faces; a hole may end a little inside them.
      const half = (w: WorldConnector): number => (Math.ceil((w.c.length - FIT) / (unitLdu() / 2)) * unitLdu()) / 4;
      const shared: { at: Vec3; axis: Vec3; long: number }[] = [];
      let beside = Infinity;
      for (const h of first) {
        const spans = [[0 - half(h), half(h)]];
        for (const list of others) for (const w of list) {
          if (Math.abs(dot(w.axis, h.axis)) < 0.9999) continue;
          const [along, off] = polar(w.mid, h.mid, h.axis);
          if (off > FIT) beside = Math.min(beside, off);
          else spans.push([along - half(w), along + half(w)]);
        }
        spans.sort((a, b) => a[0] - b[0]);
        if (spans.length !== spots.length || spans.slice(1).some(([from], n) => Math.abs(from - spans[n][1]) > 2 * FIT)) continue;
        const [from, to] = [spans[0][0], spans.at(-1)![1]];
        // A short pin of two parts has its collar at the face between them.
        shared.push({ at: addVec(h.mid, scaleVec(h.axis, spans.length === 2 && to - from <= short.through * unitLdu() ? spans[1][0] : (from + to) / 2)), axis: h.axis, long: to - from });
      }
      if (shared.length === 0) {
        throw new Refusal(`${names} share no hole face to face`, beside < 3 * unitLdu() ? `Their nearest hole lines run ${(beside / unitLdu()).toFixed(2)} studs beside each other: move one until the holes lie on one line and the parts touch.` : "Their holes must lie on one line and the parts touch along it.");
      }
      const shafts = this.#spots().flatMap((s) => seen(s, kit().shafts.ends).filter(({ c }) => isShaftEnd(c)).map((w) => ({ w, label: s.label })));
      const taken = new Set<string>();
      const free = shared.filter((h) => {
        const by = shafts.find(({ w }) => {
          const [along, off] = polar(w.mid, h.at, h.axis);
          return Math.abs(dot(w.axis, h.axis)) > 0.999 && off < FIT && Math.abs(along) < (w.c.length + h.long) / 2 - 1;
        });
        if (by) taken.add(by.label);
        return !by;
      });
      const wanted = spec.pins ?? Math.min(2, Math.max(1, free.length));
      if (!(Number.isInteger(wanted) && wanted > 0)) throw new Refusal(`${wanted} is no number of pins`, "Give pins as a whole number, or leave it out for two.");
      if (free.length < wanted) throw new Refusal(`${names} share ${free.length} free holes, ${wanted === 1 ? "one is" : `${wanted} are`} needed${taken.size > 0 ? `: ${[...taken].join(", ")} fill the others` : ""}`, "Put one longer pin or axle through all the parts, or use beams that share more holes.");
      const middle = scaleVec(free.reduce((sum, h) => addVec(sum, h.at), [0, 0, 0] as Vec3), 1 / free.length);
      const picked: typeof free = [];
      while (picked.length < wanted) {
        const from = picked.length === 0 ? [middle] : picked.map((p) => p.at);
        // One pin goes nearest to the middle; of several the first goes farthest from it, each next one farthest from the others.
        const gap = (h: (typeof free)[number]): number => (wanted === 1 ? -1 : 1) * Math.min(...from.map((f) => length(subVec(h.at, f))));
        picked.push(free.filter((h) => !picked.includes(h)).reduce((a, b) => (gap(b) > gap(a) + 1e-6 ? b : a)));
      }
      const pins = picked.map((h): [CatalogPart, Placement[]] => {
        if (h.long > long.through * unitLdu() + FIT) throw new Refusal(`${names} are ${h.long / unitLdu()} studs thick together`, `The longest pin holds ${long.through} studs: put an axle through them.`);
        const part = getPart((h.long > short.through * unitLdu() + FIT ? long : short)[spec.free ? "free" : "tight"]);
        const core = coreOf(part)!;
        return [part, orientations({ axis: { own: core.axis, to: { dir: h.axis, signed: false } } }).map((rotation) => ({ rotation, position: subVec(h.at, mulVec(rotation, core.mid)) }))];
      });
      pins.forEach(([part, turns], n) => this.#put({ ...o, label: numbered(o.label, n, pins.length) }, part, { color: spec.color, plain: spec.plain }, turns, null, { joined: spots }));
    });
  }

  // Covers cells with bricks or plates of the stock, `layers` on top of each other, the lowest with its underside at `level`. It is laid last, around every part and every layer called before it.
  layer(cells: Cells, level: number, spec: Look & States & { kind?: Kind; layers?: number } = {}): void {
    const { kind = "brick", layers = 1 } = spec;
    this.#attempt(`${kind}s`, spec, [level, ...(Array.isArray(cells) ? cells.flat() : [undefined])], () => undefined, (o) => {
      if (!Object.hasOwn(kit().layer.high, kind)) throw new Refusal(`"${kind}" is no kind of layer`, 'Use kind "brick" or "plate".');
      if (!(Number.isInteger(layers) && layers > 0)) throw new Refusal(`${layers} is no number of layers`, "Give layers as a whole number.");
      if (cells.length === 0) throw new Refusal("it covers no cell", "Give the cells it covers.");
      if (spec.function !== undefined) throw new Refusal("it is a layer of parts, and only a single part names a function", "Leave function out.");
      if (spec.works !== undefined) throw new Refusal("it is a layer of parts, and only a single part works on another", "Leave works out, or place the part by itself.");
      const at = cells.map(([i, k]) => {
        const [x, y, z] = toStuds(worldPoint(this.#frame, toLdu([i + 0.5, (level * levelLdu()) / unitLdu(), k + 0.5])));
        return [x - 0.5, (y * unitLdu()) / levelLdu(), z - 0.5];
      });
      const whole = (v: number): boolean => Math.abs(v - Math.round(v)) < 1e-3;
      if (!this.#frame.rotation.every(whole) || this.#frame.rotation[4] < 0.5 || !at.flat().every(whole)) throw new Refusal("it does not lie on whole cells and levels of its sketch", "Lay it outside the turned frame, or in a sketch of its own that you place there.");
      const placed = union(at.map(([i, , k]): Cell => [Math.round(i), Math.round(k)]));
      const courses = Array.from({ length: layers }, (_, n): Course => ({ label: layers > 1 ? `${o.label}.${n + 1}` : o.label, kind, level: Math.round(at[0][1]) + n * highOf(kind), cells: placed }));
      this.#open.push({ kind: "layer", ...o, courses, paint: paintOf(spec), states: { stop: spec.stop } });
    });
  }

  // A closed chain of the kit's links round two gears with notches. `links` refuses a loop of another length.
  chain(a: Ref, b: Ref, spec: Look & { links?: number } = {}): void {
    this.#attempt("chain", spec, [], () => undefined, (o) => {
      this.#open.push({ kind: "chain", ...o, gears: [this.#mine(a), this.#mine(b)], links: spec.links, paint: paintOf(spec, true) });
    });
  }

  // A closed tread of the kit's links round a rear and a front sprocket and the wheels of `round`, each with its middle at a point, the first link on top of the rear one, or below it with `axis` the other way round. `links` lays the links from one number up to another only, [0, 0] none.
  tread(rear: TreadWheel, front: TreadWheel, spec: Look & { round?: TreadWheel[]; axis?: Dir; links?: [from: number, to: number] } = {}): TreadLaid {
    const given = [rear, front, ...(spec.round ?? [])].map((w): [id: string, at: Point] => (typeof w?.[0] === "string" ? (w as [string, Point]) : [kit().track.sprocket, w as Point]));
    return this.#attempt("tread", spec, given.map(([, at]) => at), () => ({ links: 0, slack: 0, turns: given.map(() => 0) }), (o) => {
      const { axis = "z" } = spec;
      const { dir, signed } = heading(axis);
      const wheels = given.map(([id, at]) => {
        const part = resolve(id, {});
        const core = coreOf(part);
        if (!core) throw notRound(part);
        return { part, ...this.#centred(core, at, axis)[0] };
      });
      const back = !signed && cross(dir, subVec(toLdu(given[1][1]), toLdu(given[0][1])))[1] > 0; // about the other way of an axis without a sign, for the first link to lie on top
      const { links, slack, turns } = treadLinks(wheels, mulVec(this.#frame.rotation, back ? scaleVec(dir, -1) : dir), (p) => this.#toFrame(p));
      const [from, to] = spec.links ?? [0, links.length];
      if (!(Number.isInteger(from) && Number.isInteger(to) && from >= 0 && from <= to && to <= links.length)) throw new Refusal(`links [${from}, ${to}] are not in its loop of ${links.length}`, `Give links [from, to] within [0, ${links.length}].`);
      const part = getPart(kit().track.link);
      links.slice(from, to).forEach((at, n) => this.#put({ ...o, label: `${o.label}[${from + n + 1}]` }, part, {}, [at], null, { paint: paintOf(spec, true) }));
      const against = back !== (typeof axis === "string" && axis.startsWith("-")); // whether the tread runs about the letter of its axis the other way round
      return { links: links.length, slack, turns: against ? turns.map((t) => 0 - t) : turns };
    });
  }

  // A string through points in order, each a point or [part, connector]. The builders supply it, so it is drawn and never counted. `to` is the part its far end is tied to or, of a string that carries a part, the last one it runs over; as [part, connector] it is the last point too. With `of` it is that part, such as a belt or a hose, bent to run from the first point to `to`, and counted like any part; `crossed` crosses the runs of one that goes round both.
  string(points: (Point | [Ref, string])[], spec: Look & { to?: Ref | [Ref, string]; of?: string; crossed?: boolean } = {}): StringRef {
    const isEnd = (p: unknown): p is [Ref, string] => Array.isArray(p) && p[0] instanceof Ref;
    const given = [...(Array.isArray(points) ? points : []), ...(isEnd(spec.to) ? [spec.to] : [])];
    const to = isEnd(spec.to) ? spec.to[0] : spec.to;
    return this.#attempt("string", spec, given.filter((p) => !isEnd(p)), (label) => new StringRef(label, null), (o) => {
      const place = (item: Pick<StringItem, "points" | "start" | "to" | "bent">): StringRef => {
        const whole: StringItem = { kind: "string", ...o, ...item, paint: paintOf(spec, true) };
        this.#open.push(whole);
        return new StringRef(o.label, whole);
      };
      if (spec.of !== undefined) {
        const [from, ...through] = Array.isArray(points) ? points : [];
        if (!from || !isEnd(from)) throw new Refusal(`${spec.of} starts at no part`, "Start it at [part, connector], the part it runs from.");
        if (spec.to === undefined) throw new Refusal(`${spec.of} ends at no part`, "Name the part it runs to as `to`, or [part, connector].");
        const own = this.#bent(spec.of, from, spec.to, through.map((p) => (isEnd(p) ? this.#find(this.#mine(p[0]), p[1]).mid : worldPoint(this.#frame, toLdu(p)))), spec.crossed === true);
        if (spec.crossed && !own.bent?.closed) throw new Refusal(`${spec.of} does not run round its two ends, and only a part that does is crossed`, "Leave crossed out.");
        return place({ start: null, to: null, ...own });
      }
      if (spec.crossed) throw new Refusal("it is a string the builders supply, and only a part that runs round two others is crossed", "Name the part as `of`, or leave crossed out.");
      if (given.length < 2) throw new Refusal(`it has ${given.length} points`, "Give the string at least two points.");
      const ends = given.map((p) => (isEnd(p) ? { spot: this.#mine(p[0]), connector: p[1] } : null));
      const at = given.map((p, n) => (ends[n] ? this.#find(ends[n].spot, ends[n].connector).mid : worldPoint(this.#frame, toLdu(p as Point))));
      return place({ points: at, start: ends[0] && { spot: ends[0].spot, connector: nameInModel(ends[0].spot, ends[0].connector) }, to: to ? this.#mine(to) : null, bent: null });
    });
  }

  // The line of a part that the kit lets a designer bend between two others, and the ends it has there. A part without its connector is taken by the only one that takes the end.
  #bent(id: string, from: [Ref, string], to: Ref | [Ref, string], through: Vec3[], crossed: boolean): Pick<StringItem, "points" | "bent"> {
    const { flexible } = kit().parts;
    if (!Object.hasOwn(flexible, id)) throw new Refusal(`${id} is no part that is bent to run between others`, `Such parts are ${Object.keys(flexible).join(", ")}; every other has a place of its own.`);
    const own = flexible[id];
    if (!own.name) getPart(id);
    const ends = [from, to].map((given): { spot: PlacedSpot; connector: string } => {
      const [ref, named] = given instanceof Ref ? [given, undefined] : given;
      const spot = this.#mine(ref);
      const { part } = spot.item;
      const fitting = part.connectors.filter((c) => own.ends(part, c)).map((c) => c.name);
      if (named !== undefined) this.#find(spot, named); // refuses a connector the part lacks
      if (fitting.length === 0 || (named !== undefined && !fitting.includes(named))) throw new Refusal(`${id} does not fit ${named === undefined ? "" : `${named} of `}${spot.label} (${part.id})`, own.takes);
      if (named === undefined && fitting.length > 1) throw new Refusal(`${spot.label} (${part.id}) takes ${id} at ${fitting.join(" and ")}`, "Name the one it runs to: [part, connector].");
      const connector = named ?? fitting[0];
      this.#find(spot, connector, "way");
      return { spot, connector };
    });
    const [a, b] = ends.map(({ spot, connector }) => ({ part: spot.item.part, connector: connectorOf(spot.item.part, connector), ...standsIn(spot) }));
    const line = own.way(a, b, { through, crossed });
    if ("wrong" in line) throw new Refusal(line.wrong, line.fix);
    const [first, second] = ends.map(({ spot, connector }): StringEnd => ({ spot, connector: nameInModel(spot, connector) }));
    return { points: line.points, bent: { part: id, ends: [first, second], closed: line.closed, crossed } };
  }

  // A part that hangs with a connector on the end of a string, upright as drawn or as axis, up and front say, turned about y. `grams` is a load beyond the parts.
  hang(id: string, connector: string, string: StringRef, spec: PartSpec & { turn?: number; grams?: number } = {}): Ref {
    return this.#placeOne(id, spec, [spec.turn ?? 0], (o) => {
      if (!string.item) throw dependsOn(string.label);
      const from = string.item;
      if (!this.#entries().includes(from)) throw new Refusal(`${from.label} is no string of this sketch`, "Draw the string in the sketch that hangs the part.");
      if (from.bent) throw new Refusal(`${from.label} is part ${from.bent.part}, on which nothing hangs`, "Hang the part on a string of its own.");
      if (!from.start) throw new Refusal(`${from.label} starts at no part`, "Start the string at [part, connector], the part that holds it.");
      if (spec.grams !== undefined && !(spec.grams > 0)) throw new Refusal(`a load of ${spec.grams} g is not above 0`, "Give grams above 0, or leave it out.");
      const part = resolve(id, spec);
      const own = connectorOf(part, connector);
      const said = spec.axis !== undefined || spec.up !== undefined || spec.front !== undefined;
      const ways = said ? orientations({ axis: spec.axis === undefined ? undefined : { own: own.axis, to: heading(spec.axis) }, up: direction(spec.up), front: direction(spec.front) }) : [IDENTITY];
      const turn = mulMat(this.#frame.rotation, rotationOf({ turn: spec.turn }));
      const turns = ways.map((r): Placement => {
        const rotation = mulMat(turn, r);
        return { rotation, position: subVec(from.points.at(-1)!, mulVec(rotation, own.mid)) };
      });
      return this.#put(o, part, spec, turns, null, { hung: { connector, from, grams: spec.grams }, says: ["axis", own.axis] });
    });
  }

  // Another sketch as a submodel, its origin at a point: mirrored first, then turned. One that may buy parts is refused in a sketch that may not.
  place(sub: Sketch, at: Point, spec: Turn & { mirror?: AxisName; label?: string } = {}): SubRef {
    const lost = (label: string): SubRef => new SubRef(() => lostPoint(label), (ref) => this.#gone(`${label}/${ref.spot.label}`));
    return this.#attempt(sub?.name ?? "submodel", spec, [at, spec.turn ?? 0, spec.rotate?.[1] ?? 0], lost, (o) => {
      if (sub.#holds(this)) throw new Refusal(`${sub.name} holds ${this.name} itself`, "A sketch cannot stand in itself.");
      if (sub.#options.buy && !this.#options.buy) throw new Refusal(`${sub.name} may buy parts and ${this.name} may not`, "Give the model's sketch buy: true, if its concept card allows a buy list, or take it off the submodel.");
      if (sub.#options.scheme) throw new Refusal(`${sub.name} states a scheme of its own`, "State the scheme on the model's sketch alone.");
      if (spec.mirror !== undefined && !Object.hasOwn(HALF, spec.mirror)) throw new Refusal(`"${spec.mirror}" is no axis to mirror across`, 'Use mirror "x", "y" or "z".');
      const item: SubItem = { kind: "sub", ...o, sketch: sub, at: compose(this.#frame, compose(frameAt(at, spec), { rotation: HALF[spec.mirror ?? "x"], position: [0, 0, 0] })), mirrored: spec.mirror !== undefined };
      this.#open.push(item);
      const pointAt = (p: Point): Point => {
        const why = this.#unusable([p]);
        return why ? lostPoint(lostPoints.get(p) ?? o.label) : this.#toFrame(worldPoint(item.at, item.mirrored ? acrossX(toLdu(p)) : toLdu(p)));
      };
      return new SubRef(pointAt, (ref) => {
        const { spot } = ref;
        const label = `${o.label}/${spot.label}`;
        if (spot.sketch === sub) return spot.item ? this.#ref({ sketch: this, label, item: spot.item, subs: [item, ...spot.subs] }) : this.#gone(label);
        this.#refuse({ label: o.label, line: callerLine() }, new Refusal(`${spot.label} is a part of ${spot.sketch.name}, not of ${sub.name}`, `Give of() a part that ${sub.name} placed.`));
        return this.#gone(label);
      });
    });
  }

  // Draws in a frame of its own, its origin at a point and turned, and returns what `draw` returns.
  at<T>(origin: Point, turn: Turn, draw: () => T): T {
    return this.#within("at", origin, [turn?.turn ?? 0, turn?.rotate?.[1] ?? 0], [turn ?? {}], draw)[0];
  }

  // Draws n times round an axis, each time `degrees` further, all the way round by default.
  polar(n: number, centre: Point, axis: Dir, draw: (k: number) => void, degrees = 360 / n): void {
    if (Number.isInteger(n) && n > 0) this.#within("polar", centre, [degrees], Array.from({ length: n }, (_, k): Turn => ({ rotate: [axis, k * degrees] })), draw);
    else this.#refuse(this.#origin("polar"), new Refusal(`${n} is no number of copies`, "Give a whole number of copies."));
  }

  // Draws covers, the body of a model with a scheme: everything placed meanwhile is one, a submodel with all it holds. Returns what `draw` returns.
  cover<T>(draw: () => T): T {
    const outer = this.#covering;
    this.#covering = true;
    try {
      return draw();
    } finally {
      this.#covering = outer;
    }
  }

  // Closes a building step: everything placed since the last one.
  step(text: string | StepText): void {
    this.#steps.push({ text, entries: this.#open });
    this.#open = [];
  }

  // The model with its struts chosen, its connections found, its layers laid and every fault in `faults`. One that may buy keeps the pieces of its .mpd: a strut the beam that lies where it asks for one, a layer the pieces that cover its cells. A model with covers is built twice, the frame alone, which is `bare`, and then the whole on that frame: its struts and layers are chosen, and its parts turned, before any cover.
  build(): Model {
    const names = new Map<Sketch, string>();
    // How often each sketch stands in the model, with what its covers place or without.
    const copies = (covers: boolean): Map<Sketch, number> => {
      const times = new Map<Sketch, number>();
      const count = (s: Sketch, n: number, image: string): void => {
        times.set(s, (times.get(s) ?? 0) + n);
        for (const e of s.#entries()) if (e.kind === "sub" && (covers || !e.cover)) count(e.sketch, n, e.mirrored ? `${image}-mirror` : image);
        if (covers) images.set(s, (images.get(s) ?? new Set()).add(image));
      };
      count(this, 1, "");
      return times;
    };
    const images = new Map<Sketch, Set<string>>(); // what the names of the files a sketch gives end in, a submodel before what holds it
    const every = copies(true);
    const files = new Set<string>(); // in lower case: LDraw takes no notice of it
    for (const [s, ends] of images) {
      const used = new Set(names.values());
      const filesOf = (name: string): string[] => [...ends].map((end) => `${name}${end}`.toLowerCase());
      let name = s.name;
      for (let k = 2; used.has(name) || used.has(`${name}-mirror`) || filesOf(name).some((f) => files.has(f)); k += 1) name = `${s.name}-${k}`;
      names.set(s, name);
      for (const f of filesOf(name)) files.add(f);
    }
    const faults: Fault[] = [];
    const modelTs = this.#options.buy ? modelBeingBuilt() : undefined;
    const mpd = modelTs === undefined ? null : mpdBeside(modelTs);
    const written = mpd === null ? new Map<string, Written[][]>() : readWritten(mpd, [...names.values()], faults);
    const buy = this.#options.buy === true;
    const given = this.#options.scheme && schemeOf(this.#options.scheme);
    if (given?.wrong) faults.push({ message: given.wrong.message, fix: given.wrong.fix });
    const labelOf = (s: Sketch, e: Origin): string => (s === this ? e.label : `${s.name}/${e.label}`);
    const [first] = [...every.keys()].flatMap((s) => s.#entries().filter((e) => e.cover).map((e) => ({ s, e })));
    if (first && !given) faults.push({ label: labelOf(first.s, first.e), line: first.e.line, message: `${first.e.label} is a cover, and the model states no scheme`, fix: "State the colours of CONCEPT.md as `scheme` on the model's sketch." });

    const scheme = given?.scheme ?? null;
    const colourIn = (paint: Paint): number | null => neededIn(painted(paint, null, scheme).as, { buy, scheme });

    // Builds the whole model, on its frame where that was built before, or without `covers` the frame alone.
    const make = (covers: boolean, frame: Yard | null): Yard & { model: Model } => {
      const times = covers ? every : copies(false);
      const named = new Stock(); // the stock without the parts the model names one by one and those the layers of its frame took
      const entries = [...times].flatMap(([s, n]) => s.#entries().filter((e) => covers || !e.cover).map((e) => ({ s, n, e })));
      const struts: { s: Sketch; n: number; e: Item; beams: Lay[]; kept: Lay | undefined }[] = [];
      for (const { s, n, e } of entries) {
        if (e.kind === "layer") for (const c of e.courses) for (const { part } of frame?.laid.get(c)?.pieces ?? []) named.take(part, n, colourIn(e.paint));
        if (e.kind !== "part") continue;
        const { beams } = e;
        if (!beams || (frame?.times.has(s) && !e.cover)) {
          named.take(e.part, n, colourIn(e.paint));
          continue;
        }
        const lying = written.get(names.get(s)!)?.flat() ?? [];
        struts.push({ s, n, e, beams, kept: beams.find(({ part, turns }) => lying.some((w) => w.part.id === part.id && turns.slice(0, e.turns.length).some((t) => sameTransform(w, t)))) });
      }
      for (const { s, n, e, beams, kept } of [...struts.filter((x) => x.kept), ...struts.filter((x) => !x.kept)]) {
        const colour = colourIn(e.paint);
        const left = kept ?? beams.find(({ part }) => named.left(part, colour) >= n);
        const { part, turns } = left ?? beams[0];
        e.part = part;
        e.turns = turns.slice(0, e.turns.length);
        named.take(part, n, colour);
        if (!left && !buy) faults.push({ label: labelOf(s, e), line: e.line, message: `no beam with ${holeRow(part).length} or more holes is left for ${n === 1 ? "it" : `its ${n} copies`}`, fix: TOO_LONG });
      }
      const lay = (): Yard & { model: Model } => {
        const yard: Yard = { covers, times, names, written, laid: new Map(frame?.laid), kept: [], anew: false, stock: new Stock(named), colourOf: colourIn, buy, scheme, models: new Map(), index: new Map(), faults: [...faults] };
        const model = this.#compile(yard, "");
        model.faults.push(...yard.faults);
        model.keeps = mpd;
        return { ...yard, model };
      };
      const made = lay();
      if (!made.anew || made.kept.length === 0) return made;
      // Layers laid anew beside kept ones are laid once more, from the stock without the kept pieces.
      for (const { part, n, colour } of made.kept) named.take(part, n, colour);
      return lay();
    };
    if (!first) return make(true, null).model;
    const frame = make(false, null);
    const { model } = make(true, frame);
    model.bare = frame.model;
    return model;
  }

  // Carries out a call of a mechanism, `look` its options: `draw`, given the label its parts' labels begin with, places all of it, or nothing when it or one of its calls is refused. The sketch then stands as before the call but for one fault, and `lost` makes what the call returns, of points and parts that say what they depend on.
  static whole<T>(s: Sketch, name: string, look: Look, draw: (label: string) => T, lost: (point: () => Point, part: () => Ref) => T): T {
    const before = { steps: s.#steps.length, open: [...s.#open], faults: s.#faults.length, taken: s.#taken.length, fixed: s.#fixed.length, lost: s.#lost.length, labels: [...s.#labels] };
    const o = s.#origin(look.label ?? name);
    const none = (): T => lost(() => lostPoint(o.label), () => s.#gone(o.label));
    if (s.#dropped) {
      s.#dropped.push(o.label);
      return none();
    }
    try {
      for (const value of Object.values(look)) {
        const why = s.#dependent(value);
        if (why) throw why;
      }
      const made = draw(o.label);
      const first = s.#faults.at(before.faults);
      if (first) throw new Refusal(`${first.label}: ${first.message}`, first.fix);
      return made;
    } catch (e) {
      const why = refusal(e);
      s.#steps.length = before.steps;
      s.#open = before.open;
      s.#faults.length = before.faults;
      s.#taken.length = before.taken;
      for (const { item, ...open } of s.#fixed.splice(before.fixed).reverse()) Object.assign(item, open);
      s.#lost.length = before.lost;
      s.#labels.clear();
      for (const [label, n] of before.labels) s.#labels.set(label, n);
      s.#refuse(o, why);
      s.#lost.push(o.label);
      return none();
    }
  }

  #entries(): Entry[] {
    return [...this.#steps.flatMap((s) => s.entries), ...this.#open];
  }

  // Every part placed so far, those of the submodels included.
  #spots(): PlacedSpot[] {
    return this.#entries().flatMap((e): PlacedSpot[] => {
      if (e.kind === "part") return [{ sketch: this, label: e.label, item: e, subs: [] }];
      return e.kind === "sub" ? e.sketch.#spots().map((s) => ({ sketch: this, label: `${e.label}/${s.label}`, item: s.item, subs: [e, ...s.subs] })) : [];
    });
  }

  #holds(other: Sketch): boolean {
    return this === other || this.#entries().some((e) => e.kind === "sub" && e.sketch.#holds(other));
  }

  // The label of a call, numbered from its second use on, and the line it was called from.
  #origin(label: string): Origin {
    const n = (this.#labels.get(label) ?? 0) + 1;
    this.#labels.set(label, n);
    return { label: n === 1 ? label : `${label}#${n}`, line: callerLine(), ...(this.#covering ? { cover: true } : {}) };
  }

  #refuse(o: Origin, { message, fix }: Refusal): void {
    this.#faults.push({ label: o.label, line: o.line, ...(this.#covering ? { cover: true } : {}), message, fix });
  }

  // The refusal of a number or a point that comes from a part that could not be placed; null for any other value.
  #dependent(value: unknown): Refusal | null {
    const from = lostPoints.get(Object(value));
    if (from !== undefined) return dependsOn(from);
    return this.#lost.length > 0 && [value].flat().some((v) => Number.isNaN(v)) ? new Refusal(`it depends on a part that could not be placed: ${[...new Set(this.#lost)].slice(-4).join(", ")}`, "Fix the fault of that part first.") : null;
  }

  // Why one of the numbers and points a call was given cannot be used.
  #unusable(given: unknown[]): Refusal | null {
    for (const g of given) {
      const list: unknown[] = Array.isArray(g) ? [g[0], g[1], g[2]] : [g];
      if (!list.every((v) => Number.isFinite(v))) return this.#dependent(g) ?? new Refusal("a coordinate is missing or no number", "Give every coordinate as a number.");
    }
    return null;
  }

  // Carries out a call. A refusal becomes a fault, and the call places nothing.
  #attempt<T>(base: string, spec: Look, given: unknown[], none: (label: string) => T, run: (o: Origin) => T): T {
    const o = this.#origin(spec.label ?? base);
    if (this.#dropped) {
      this.#dropped.push(o.label);
      return none(o.label);
    }
    try {
      const why = this.#unusable(given);
      if (why) throw why;
      return run(o);
    } catch (e) {
      this.#refuse(o, refusal(e));
      return none(o.label);
    }
  }

  #placeOne(base: string, spec: Look, given: unknown[], run: (o: Origin) => Ref): Ref {
    return this.#attempt(base, spec, given, (label) => this.#gone(label), run);
  }

  // Stands for a part that could not be placed.
  #gone(label: string): Ref {
    this.#lost.push(label);
    return this.#ref({ sketch: this, label, item: null, subs: [] });
  }

  // Draws once per turn, each time in a frame with its origin at a point. Without a place for the frames everything is drawn all the same and left out, so that one fault names it all.
  #within<T>(base: string, origin: Point, degrees: number[], turns: Turn[], draw: (k: number) => T): T[] {
    if (this.#dropped) return turns.map((_, k) => draw(k));
    const outer = this.#frame;
    const o = this.#origin(base);
    let frames: Placement[] = [];
    let lost: Refusal | null = null;
    try {
      const why = this.#unusable([origin, ...degrees]);
      if (why) throw why;
      frames = turns.map((t) => compose(outer, frameAt(origin, t)));
    } catch (e) {
      lost = refusal(e);
      this.#dropped = [];
    }
    try {
      return turns.map((_, k) => {
        this.#frame = frames[k] ?? outer;
        return draw(k);
      });
    } finally {
      this.#frame = outer;
      if (lost) {
        const names = this.#dropped!;
        this.#dropped = null;
        this.#refuse(o, new Refusal(`${lost.message}, so what is drawn in the frame is left out: ${names.slice(0, 8).join(", ")}${names.length > 8 ? ` and ${names.length - 8} more` : ""}`, lost.fix));
      }
    }
  }

  #ref(spot: Spot): Ref {
    return new Ref(spot, (n, along) => {
      if (!spot.item) return lostPoint(spot.label);
      try {
        const why = this.#unusable([along]);
        if (why) throw why;
        const w = this.#find(spot as PlacedSpot, n, along === 0 ? undefined : "line");
        const p = this.#toFrame(w.mid);
        if (along === 0) return p;
        const axis = plusEnd(mulVec(transpose(this.#frame.rotation), w.axis));
        return addVec(p, scaleVec(flip(axis), along));
      } catch (e) {
        this.#refuse({ label: spot.label, line: callerLine() }, refusal(e));
        return lostPoint(spot.label);
      }
    });
  }

  // A point of the sketch in the frame that is being drawn in.
  #toFrame(p: Vec3): Point {
    return toStuds(mulVec(transpose(this.#frame.rotation), subVec(p, this.#frame.position)));
  }

  // The part of a ref this sketch may use: placed, and its own or one of its submodels'.
  #mine(ref: Ref): PlacedSpot {
    const { spot } = ref;
    if (!spot.item) throw dependsOn(spot.label);
    if (spot.sketch !== this) throw new Refusal(`${spot.label} is a part of ${spot.sketch.name}`, `Give the part as its placed submodel sees it: the of() of what place(${spot.sketch.name}, ...) returned.`);
    return spot as PlacedSpot;
  }

  // Keeps the turn a part has, but for how its cross lies where that is still `open`.
  #fix(item: Item, open: boolean): void {
    this.#fixed.push({ item, turns: item.turns, cross: item.cross });
    item.turns = item.turns.slice(0, 1);
    if (!open) item.cross = null;
  }

  // Has a part keep its turn, since a call takes the place of one of its connectors, and what `as` says of its axis, or the place of all with null, at that turn. `open`: turning its cross changes nothing of what is taken. A cover turns no part of the frame: what it takes there is noted, and build() compares it with where the frame lays the part.
  #keep(spot: PlacedSpot, connector: string | null, as?: Facing, open = false): void {
    if (this.#covering && !spot.item.cover) this.#taken.push({ label: spot.label, line: callerLine(), cover: true, spot, connector, as });
    else this.#fix(spot.item, open);
  }

  // A connector of a part, by its name or its number in the hole row, where this sketch sees it. The part keeps its turn from then on, unless the connector lies at the same place in every turn it may still take, and its axis as `as` asks.
  #find(spot: PlacedSpot, n: number | string, as?: Facing): WorldConnector {
    const { part, turns, cross: open } = spot.item;
    const c = typeof n === "number" ? holeRow(part)[n] : part.connectors.find((x) => x.name === n);
    if (!c) throw new Refusal(`${part.id} has no hole ${n}`, `Its hole row counts 0 to ${holeRow(part).length - 1}; its connectors are ${part.connectors.map((x) => x.name).join(" ")}.`);
    const own = worldPoint(turns[0], c.mid);
    const moves = turns.some((t) => length(subVec(worldPoint(t, c.mid), own)) > 1e-6);
    if (moves || (as && turns.some((t) => !facesAlike(c.axis, t, turns[0], as)))) this.#keep(spot, c.name, as, !moves && open?.name === c.name);
    return seen(spot, [c.type]).find((w) => w.c === c)!;
  }

  // The placements in the sketch that put a point of a part at a point of the frame, turned as wished.
  #solve(own: Vec3, to: Point, wish: Wish): Placement[] {
    return orientations(wish).map((rotation) => compose(this.#frame, { rotation, position: subVec(toLdu(to), mulVec(rotation, own)) }));
  }

  // The placements that put the middle of a part's line at a point, the line along an axis.
  #centred(core: Core, at: Point, axis: Dir, spec: Pick<PartSpec, "up" | "front"> = {}): Placement[] {
    return this.#solve(core.mid, at, { axis: { own: core.axis, to: heading(axis) }, up: direction(spec.up), front: direction(spec.front), roll: core.connector.ref });
  }

  #put(o: Origin, part: CatalogPart, spec: Look & States & Pick<PartSpec, "guide">, turns: Placement[], cross: CatalogConnector | null = null, more: Partial<Pick<Item, "joined" | "hung" | "beams" | "span" | "says" | "paint">> = {}): Ref {
    const works = spec.works && this.#worksOf(spec.works);
    const guide = spec.guide && { by: this.#mine(spec.guide.by), along: mulVec(this.#frame.rotation, heading(spec.guide.along).dir) };
    const item: Item = { kind: "part", ...o, part, paint: paintOf(spec), states: { stop: spec.stop, function: spec.function }, turns, asked: turns, frame: this.#frame.rotation, cross, ...(guide ? { guide } : {}), ...(works ? { works } : {}), ...more };
    this.#open.push(item);
    return this.#ref({ sketch: this, label: o.label, item, subs: [] });
  }

  // What a part does to another, in a role that a kind of motion of the kit has.
  #worksOf({ as, on, free }: NonNullable<States["works"]>): NonNullable<Item["works"]> {
    const known = Object.entries(roles());
    const role = known.find(([name]) => name === as)?.[1];
    if (!role) throw new Refusal(`a part does not work as "${as}"`, `There ${known.length === 1 ? "is" : "are"} ${known.map(([name, { does }]) => `"${name}", ${does}`).join("; ")}.`);
    const { dir, signed } = heading(free);
    if (!signed && role.free === "way") throw new Refusal(`"${free}" does not say which way it is pressed on ${on.spot.label}`, "Give free with its sign: the way in which it is pressed.");
    if (!signed) throw new Refusal(`"${free}" does not say which way ${on.spot.label} goes on`, "Give free with its sign: the side from which it is seen to turn on counter-clockwise.");
    return { as, on: this.#mine(on), free: mulVec(this.#frame.rotation, dir) };
  }

  // A beam with a hole of its row at a point, the row running to another point, which three numbers always are, or in a direction such as "+x".
  #lay(id: string, at: Point, towards: Point | Dir, spec: PartSpec & { hole?: number }): Lay {
    const part = resolve(id, spec);
    const row = holeRow(part);
    const n = spec.hole ?? 0;
    if (row.length < 2 || !row[n]) throw new Refusal(`${id} has a row of ${row.length} holes, no hole ${n} in a row`, row.length < 2 ? "Place it with on or part." : `Its holes count 0 to ${row.length - 1}.`);
    const way = typeof towards === "string" ? heading(towards) : { dir: subVec(toLdu(towards), toLdu(at)), signed: true };
    const reach = length(way.dir);
    if (typeof towards !== "string" && reach < 1) throw new Refusal("both its points are the same", "Give the point the beam runs to.");
    const from = subVec(row[n === row.length - 1 ? 0 : row.length - 1].mid, row[n].mid); // from the last hole the row runs back
    const own = row[n].axis;
    const along = spec.axis ?? (Math.abs(way.dir[2]) > 0.7 * reach ? "x" : "z");
    const axis = heading(along);
    const up = direction(spec.up ?? (part.connectors.some((c) => c.type === "stud") ? "+y" : undefined));
    const turns = [way.dir, ...(way.signed ? [] : [scaleVec(way.dir, -1)])].flatMap((to) => this.#solve(row[n].mid, at, { aim: { from, to }, axis: { own, to: axis }, up, front: direction(spec.front) }));
    if (turns.length === 0) {
      const square = AXIS_NAMES.find((a) => Math.abs(dot(heading(a).dir, unit(way.dir))) < 0.001);
      const axes = `an axis square to the row${square ? `, such as "${square}"` : ""}.`;
      const holes = typeof along === "string" ? `"${along}"` : showDir(axis.dir);
      if (typeof towards === "string") throw new Refusal(`its row runs along "${towards}", not square to its holes along ${holes}`, `Give ${axes}`);
      throw new Refusal(`its row runs from ${show(at)} to the point ${show(towards)}, not square to its holes along ${holes}`, `${AS_POINT} Else give ${axes}`);
    }
    if (typeof towards !== "string") {
      const holes = row.map((c) => dot(subVec(c.mid, row[n].mid), unit(from)));
      if (reach < Math.max(...holes) && !holes.some((h) => Math.abs(h - reach) <= FIT)) throw new Refusal(`the point ${show(towards)} is ${(reach / unitLdu()).toFixed(3)} holes from ${show(at)}, between two holes`, `${AS_POINT} ${wholeNear(at, towards, axis.dir)}`);
    }
    return { part, turns, row: unit(from) };
  }

  // The turn every part takes: of several, the one that joins it to the most, parts beside standing ones first. Parts whose cross still turns come last, those on a line with a standing cross before the others.
  #settle(items: Item[], around: Iterable<Solid>): Map<Item, Placement> {
    const out = new Map<Item, Placement>();
    const standing = new Standing();
    let count = 0;
    for (const s of around) standing.add(seatsOf(count++, s.part, s));
    const set = (i: Item, at: Placement): void => {
      out.set(i, at);
      standing.add(seatsOf(count++, i.part, at));
    };
    const best = (i: Item, turns: Placement[]): { at: Placement; joins: Joins } =>
      turns.map((at) => ({ at, joins: standing.joins(i.part, at) })).reduce((a, b) => (better(b.joins, a.joins) ? b : a));
    // Sets the parts that join a standing one best in one way, over and over; when none does, one that lies the same in all its turns, then the first that joins as well in two, then the first as it is.
    const settle = (waiting: Item[]): void => {
      while (waiting.length > 0) {
        const tied: Item[] = [];
        const later = waiting.filter((i) => {
          const { at, joins } = best(i, i.turns);
          if (joins.count === 0) return true;
          if (rivalOf(i.part, at, i.turns, standing)) return tied.push(i) > 0;
          set(i, at);
          return false;
        });
        if (later.length === waiting.length) {
          const next = later.find(liesTheSame) ?? tied[0] ?? later[0];
          set(next, best(next, next.turns).at);
          later.splice(later.indexOf(next), 1);
        }
        waiting = later;
      }
    };
    for (const i of items) if (i.turns.length === 1 && !i.cross) set(i, i.turns[0]);
    settle(items.filter((i) => i.turns.length > 1 && !i.cross));
    let crossed = items.filter((i) => i.cross);
    while (crossed.length > 0) {
      const later = crossed.filter((i) => {
        const turns = i.turns.flatMap((t) => crossedWith(i, t, standing));
        if (turns.length > 0) set(i, best(i, [...i.turns, ...turns]).at);
        return turns.length === 0;
      });
      if (later.length === crossed.length) {
        const next = later.find((i) => standing.joins(i.part, i.turns[0]).count > 0) ?? later[0];
        set(next, best(next, next.turns).at);
        later.splice(later.indexOf(next), 1);
      }
      crossed = later;
    }
    return out;
  }

  // Notes the parts whose call leaves another way round open that would join them as well as the one they took, once for those of one line.
  #noteOpen(yard: Yard, path: string, items: [Item, Placement][], others: (Placement & { part: CatalogPart })[]): void {
    const standing = new Standing();
    [...items.map(([i, p]) => ({ part: i.part, ...p })), ...others].forEach((s, n) => standing.add(seatsOf(n, s.part, s)));
    const notes = items.flatMap(([i, p], n): Fault[] => {
      if (!i.says) return [];
      const other = rivalOf(i.part, p, [...i.asked, ...i.asked.flatMap((t) => crossedWith(i, t, standing))], standing, n);
      if (!other) return [];
      const words: [string, Vec3][] = [i.says, ["up", UP], ["front", FRONT]];
      const [word, now, then] = words.map(([w, v]) => [w, ...[p, other].map((t) => showDir(mulVec(transpose(i.frame), mulVec(t.rotation, v))))]).find(([, a, b]) => a !== b)!;
      return [{ label: path + i.label, line: i.line, message: `${i.part.id} would join as well another way round, its ${word} ${then} and not ${now}`, fix: `Give ${word} ${now}, as it lies now, or ${then}.`, note: true }];
    });
    yard.faults.push(...oncePerLine(notes, (n) => `, and so would ${n} more of this line`));
  }

  // Lays the layers around the solids, those that are laid already staying as they are. Cells a layer leaves out for another part become a note, cells the stock does not cover a fault.
  #layLayers(yard: Yard, layers: LayerItem[], solids: Solid[], path: string): Map<Course, Laid> {
    if (layers.length === 0) return new Map();
    const say = (l: LayerItem, message: string, fix: string, note?: true): void => {
      yard.faults.push({ label: path + l.label, line: l.line, message, fix, ...(note ? { note } : {}) });
    };
    const courses = layers.flatMap((l) => l.courses);
    const open = courses.filter((c) => !yard.laid.has(c));
    const standing = courses.flatMap((c) => (yard.laid.get(c)?.pieces ?? []).map((p): Solid => ({ label: c.label, ...p })));
    const colours = new Map(layers.flatMap((l) => l.courses.map((c) => [c, yard.colourOf(l.paint)] as const)));
    let fresh: Map<Course, Laid>;
    try {
      fresh = open.length === 0 ? new Map() : layCourses(open, [...solids, ...standing], yard.stock, colours, yard.times.get(this)!, yard.buy, yard.written.get(yard.names.get(this)!) ?? []);
    } catch (e) {
      if (hasShapes()) throw e;
      say(layers[0], `no layer of ${this.name} is laid: the part shapes are not on this computer`, "Run brickineer doctor, which says what is missing.");
      return new Map();
    }
    for (const [course, own] of fresh) {
      yard.laid.set(course, own);
      if (!own.kept) yard.anew = true;
      else yard.kept.push(...own.pieces.map(({ part }) => ({ part, n: yard.times.get(this)!, colour: colours.get(course)! })));
    }
    const laid = new Map(courses.map((c) => [c, yard.laid.get(c)!]));
    for (const l of layers) {
      const cellsWhere = (of: (c: Course, laid: Laid) => Cells): { count: number; text: string } => {
        const levels = l.courses.map((c) => ({ level: c.level, cells: of(c, laid.get(c)!) })).filter((c) => c.cells.length > 0);
        return { count: levels.reduce((n, c) => n + c.cells.length, 0), text: levels.map((c) => `level ${c.level}: ${showCells(c.cells)}`).join("; ") };
      };
      const filled = cellsWhere((c, { filled: by }) => c.cells.filter((x) => by.has(cellKey(...x))));
      if (filled.count > 0) {
        const by = [...new Set(l.courses.flatMap((c) => [...laid.get(c)!.filled.values()]))];
        say(l, `it leaves out ${filled.count} cells that ${by.slice(0, 4).join(", ")}${by.length > 4 ? ` and ${by.length - 4} more` : ""} fill: ${filled.text}`, "Nothing to do where they are meant to stand in the layer.", true);
      }
      const bare = cellsWhere((_, { open: cells }) => cells);
      const { kind } = l.courses[0];
      if (bare.count > 0) say(l, `${bare.count} of its cells stay open for want of ${kind}s: ${bare.text}`, `Left of the ${kind}s: ${showStock(kind, yard.stock, yard.colourOf(l.paint)) || "none"}. Make the layer smaller, a wall two studs thick where only wide pieces are left, or use the other kind.`);
    }
    return laid;
  }

  // The sketch as a model, built once however often it is placed, without its covers in a build of the frame alone. `path` goes before the labels of its faults.
  #compile(yard: Yard, path: string): Model {
    const made = yard.models.get(this);
    if (made) return made;
    const fault = (o: Origin, { message, fix }: Refusal): void => {
      yard.faults.push({ label: path + o.label, line: o.line, message, fix });
    };
    const isIn = (e: { cover?: true }): boolean => yard.covers || !e.cover;
    yard.faults.push(...this.#faults.filter(isIn).map((f) => ({ ...f, label: path + f.label })));
    // The entries of a step that are in the build and stand without what is not.
    const standing = (entries: Entry[]): Entry[] => entries.filter(isIn).filter((e) => {
      const on = yard.covers ? null : coverUnder(e);
      if (on !== null) fault(e, new Refusal(`it depends on ${on}, which is a cover`, "Hold it by a part of the frame, or draw it inside the cover too."));
      return on === null;
    });
    const steps = this.#steps.filter((s) => s.entries.length === 0 || s.entries.some(isIn)).map((s) => ({ text: s.text, entries: standing(s.entries) }));
    const open = this.#open.filter(isIn);
    if (open.length > 0) {
      fault(open[0], new Refusal(`${open.length} placements of ${this.name} come after its last step`, "End the sketch with step(text)."));
      steps.push({ text: "", entries: standing(open) });
    }
    const entries = steps.flatMap((s) => s.entries);

    const subs = new Map<SubItem, SubmodelAt>();
    const inner = new Map<string, Solid & Named>(); // the parts of the submodels, by their key in this model
    for (const e of entries) {
      if (e.kind !== "sub") continue;
      let model = e.sketch.#compile(yard, `${e.sketch.name}/`);
      try {
        if (e.mirrored) model = model.mirrored("x");
      } catch (err) {
        fault(e, new Refusal(`${e.sketch.name} cannot be mirrored: ${refusal(err).message}`, "Draw the mirrored side as a sketch of its own."));
        continue;
      }
      yard.index.set(e, subs.size);
      for (const p of model.flat()) inner.set(`${model.name}@${subs.size}/${p.key}`, { label: `${e.label}/${p.label ?? p.key}`, part: p.part, cover: e.cover ?? p.cover, ...compose(e.at, p) });
      subs.set(e, { model, placement: e.at, label: e.label, line: e.line, cover: e.cover });
    }
    // The key of a part in this model; null while it has none, or for a part of a submodel that is left out.
    const keyOf = (s: PlacedSpot): string | null => {
      let [key, model]: [string, Model | null] = ["", null];
      for (const sub of s.subs) {
        const n = yard.index.get(sub);
        const next: Model | undefined = model === null ? subs.get(sub)?.model : model.instances[n!]?.model;
        if (n === undefined || !next) return null;
        key += `${next.name}@${n}/`;
        model = next;
      }
      const n = yard.index.get(s.item);
      return n === undefined ? null : `${key}p${n}`;
    };

    const parts = entries.filter((e) => e.kind === "part");
    const covers = parts.filter((i) => i.cover);
    const solidsOf = (settled: Map<Item, Placement>): Solid[] => [...settled].map(([i, p]) => ({ label: i.label, part: i.part, ...p }));
    // The frame takes its turns as it stands without a cover.
    const at = this.#settle(parts.filter((i) => !i.cover), [...inner.values()].filter((s) => !s.cover));
    const solids: Solid[] = [...inner.values(), ...solidsOf(at)];
    if (covers.length > 0) {
      const over = this.#settle(covers, solids);
      for (const [i, p] of over) at.set(i, p);
      solids.push(...solidsOf(over));
    }
    if (yard.covers) for (const { spot: { item, subs: through }, connector, as, ...o } of this.#taken) {
      const sub = through.at(-1);
      const stands = sub ? yard.models.get(sub.sketch)?.parts[yard.index.get(item) ?? -1] : at.get(item);
      if (!stands) continue;
      const { part, turns: [turn] } = item;
      const own = connector === null ? null : connectorOf(part, connector);
      if (own ? length(subVec(worldPoint(turn, own.mid), worldPoint(stands, own.mid))) < FIT && (!as || facesAlike(own.axis, turn, stands, as)) : liesTheSame({ part, turns: [turn, stands] })) continue;
      fault(o, new Refusal(connector === null ? "a cover is joined to it where the frame does not lay it" : `a cover takes its ${connector} where the frame does not lay it`, "Its way round is open: give this part of the frame its axis, up or front, or give the cover its place in numbers."));
    }
    const chains = new Map<ChainItem, Placement[]>();
    for (const e of entries) {
      if (e.kind !== "chain") continue;
      try {
        const [a, b] = e.gears.map((s) => {
          const own = at.get(s.item);
          const gear = s.subs.length === 0 ? own && { part: s.item.part, ...own } : inner.get(keyOf(s) ?? "");
          if (!gear) throw dependsOn(s.label);
          return gear;
        });
        chains.set(e, chainLinks(a, b, e.links));
        solids.push(...chains.get(e)!.map((p) => ({ label: e.label, part: getPart(kit().chain.link), ...p })));
      } catch (err) {
        fault(e, refusal(err));
      }
    }
    const laid = this.#layLayers(yard, entries.filter((e) => e.kind === "layer"), solids, path);
    this.#noteOpen(yard, path, parts.map((i) => [i, at.get(i)!]), [...inner.values(), ...[...chains.values()].flat().map((p) => ({ part: getPart(kit().chain.link), ...p })), ...[...laid.values()].flatMap((l) => l.pieces)]);

    const unpainted: Fault[] = [];
    // What is refused is a fault.
    const paint = (e: Origin & { paint: Paint }, part: CatalogPart | null): Painted => {
      const { as, refused } = painted(e.paint, part, yard.scheme);
      if (refused) unpainted.push({ label: path + e.label, line: e.line, message: refused.message, fix: refused.fix });
      return as;
    };
    let count = 0;
    const endAt = (end: StringEnd | null): End | null => {
      const key = end && keyOf(end.spot);
      return key ? { part: key, connector: end!.connector } : null;
    };
    const endOf = ({ start }: StringItem): End | null => endAt(start);
    // What a string of a part has beyond the others; null where a part it runs to is missing, which is a fault.
    const bentIn = (e: StringItem, own: true | undefined): Partial<Bent> | null => {
      if (!e.bent) return {};
      const { part, ends, closed, crossed } = e.bent;
      const [from, to] = ends.map(endAt);
      if (!from || !to) {
        fault(e, dependsOn(ends[from ? 1 : 0].spot.label));
        return null;
      }
      return bentOf({ part, ends: [from, to], ...(closed ? { closed } : {}), ...(crossed ? { crossed } : {}), ...(own ? { own } : {}) });
    };
    // How a part was chosen, told in a model with a scheme.
    const chosen = (as: Chosen): Pick<PartAt, "chosen"> => (yard.scheme ? { chosen: as } : {});
    const partsOf = (e: Origin & { paint: Paint; states?: Pick<States, "stop"> }, label: string, list: (Placement & { part: CatalogPart })[]): PartAt[] => {
      count += list.length;
      return list.map((p, n) => ({ ...p, ...paint(e, p.part), ...e.states, label: `${label}[${n + 1}]`, line: e.line, cover: e.cover }));
    };
    const placed = steps.map((s): PlacedStep => ({
      text: typeof s.text === "string" ? s.text : s.text[yard.scheme ? "schemed" : "plain"],
      items: s.entries.flatMap((e): (PartAt | SubmodelAt)[] => {
        if (e.kind === "sub") return subs.has(e) ? [subs.get(e)!] : [];
        if (e.kind === "chain") return partsOf(e, e.label, (chains.get(e) ?? []).map((p) => ({ ...p, part: getPart(kit().chain.link) })));
        if (e.kind === "layer") return e.courses.flatMap((c) => partsOf(e, c.label, laid.get(c)?.pieces ?? []).map((p) => ({ ...p, ...chosen("layer") })));
        if (e.kind === "string") return [];
        const from = e.hung && endOf(e.hung.from);
        if (from === null) {
          fault(e, dependsOn(e.hung!.from.start!.spot.label));
          return [];
        }
        const by = e.guide && keyOf(e.guide.by);
        if (by === null) {
          fault(e, dependsOn(e.guide!.by.label));
          return [];
        }
        const on = e.works && keyOf(e.works.on);
        if (on === null) {
          fault(e, dependsOn(e.works!.on.label));
          return [];
        }
        const own = (v: Vec3): Vec3 => mulVec(transpose(at.get(e)!.rotation), v); // a direction of the sketch in the part's coordinates
        yard.index.set(e, count);
        count += 1;
        const guide = by === undefined ? {} : { guide: { by, slide: own(e.guide!.along) } };
        const works = on === undefined ? {} : { works: { as: e.works!.as, on, free: own(e.works!.free) } };
        const strut = e.span === undefined ? {} : chosen([holeRow(e.part)[0].name, holeRow(e.part)[e.span].name]);
        return [{ ...at.get(e)!, part: e.part, ...paint(e, e.part), ...e.states, ...strut, label: e.label, line: e.line, cover: e.cover, ...(from ? { hung: { connector: e.hung!.connector, from, grams: e.hung!.grams } } : {}), ...guide, ...works }];
      }),
      strands: s.entries.filter((e) => e.kind === "string").flatMap((e): Strand[] => {
        const { color, own } = paint(e, null);
        const bent = bentIn(e, own);
        return bent ? [{ points: e.points, color, start: endOf(e), to: e.to && keyOf(e.to), ...bent, ...(e.cover ? { cover: true as const } : {}), label: e.label }] : [];
      }),
    }));
    yard.faults.push(...oncePerLine(unpainted, (n) => ` (and ${n} more of this line)`));
    const { title, stepLimit = STEP_LIMIT, buy, scheme } = this.#options;
    const model = Model.fromPlacements(yard.names.get(this)!, placed, { ...(title === undefined ? {} : { title }), ...(stepLimit === null ? {} : { stepLimit }), ...(buy ? { buy } : {}), ...(scheme && yard.scheme ? { scheme: yard.scheme } : {}) });
    yard.models.set(this, model);
    return model;
  }
}

// What a model's .mpd holds for the layers and struts of its sketches. A file that cannot be read is a fault.
function readWritten(mpd: string, names: string[], faults: Fault[]): Map<string, Written[][]> {
  const chosen = [...loadCatalog().values()].filter((p) => {
    const { piece, strut } = kit().parts.is(p);
    return usable(p) && (piece ?? strut) !== null;
  });
  try {
    return writtenParts(mpd, names, chosen);
  } catch (e) {
    if (!(e instanceof ImportError)) throw e;
    faults.push({ message: `${basename(mpd)}, whose pieces the model keeps, cannot be read: ${e.message}`, fix: hasOrder(basename(dirname(mpd))) ? "Restore the file: the parts of an order are the pieces it holds." : "Restore the file, or, before parts are ordered, delete it to choose every piece anew." });
    return new Map();
  }
}

const numbered = (label: string, n: number, of: number): string => (of > 1 ? `${label}[${n + 1}]` : label);

// Where the sketch that sees a part has a point and a direction of the part's own, at the first of its turns.
function standsIn({ item, subs }: PlacedSpot): Pick<FlexibleEnd, "point" | "way"> {
  const [turn] = item.turns;
  const outwards = subs.toReversed();
  return {
    point: (own) => outwards.reduce((v, { at, mirrored }) => worldPoint(at, mirrored ? acrossX(v) : v), worldPoint(turn, own)),
    way: (own) => outwards.reduce((v, { at, mirrored }) => mulVec(at.rotation, mirrored ? acrossX(v) : v), mulVec(turn.rotation, own)),
  };
}

// The connectors of some types of a part where the sketch that sees it has them, at the first of its turns.
function seen(spot: PlacedSpot, types: readonly ConnectorType[]): WorldConnector[] {
  const { point, way } = standsIn(spot);
  return spot.item.part.connectors.filter((c) => types.includes(c.type)).map((c) => ({ c, base: point(c.base), mid: point(c.mid), axis: way(c.axis), ref: way(c.ref) }));
}

// The name a connector of a part has on the part's image in the mirrored submodels it is seen through.
function nameInModel(spot: PlacedSpot, connector: string): string {
  let [part, name] = [spot.item.part, connector];
  for (const { mirrored } of [...spot.subs].reverse()) if (mirrored) {
    const image = mirrorPart(part);
    [part, name] = [image.part, image.connector(name)];
  }
  return name;
}

// Whether every file that the catalog's usable parts are drawn from is on this computer.
function hasShapes(): boolean {
  return missingFiles(catalogVersion(), [...loadCatalog().values()].filter(usable).flatMap((p) => p.ldraw)).length === 0;
}

// Whether a part's connectors lie to one side of its middle line, not on it or round it as those of a pin, a gear or a wheel.
function lopsided(part: CatalogPart, { axis, mid }: Core): boolean {
  const sum = part.connectors.reduce((v, c) => addVec(v, subVec(c.mid, mid)), [0, 0, 0] as Vec3);
  return length(cross(sum, axis)) > FIT * part.connectors.length;
}

// Whether every turn a part may still take puts its connectors, but for a gear's notches, at the same points.
function liesTheSame({ part, turns }: Pick<Item, "part" | "turns">): boolean {
  const connectors = part.connectors.filter((c) => c.type !== "notch");
  const [first, ...others] = turns.map((t) => connectors.map((c) => ({ type: c.type, at: worldPoint(t, c.mid) })));
  return others.every((turn) => turn.every((p) => first.some((q) => q.type === p.type && length(subVec(p.at, q.at)) < FIT)));
}

// The first of the turns that puts a part's connectors elsewhere than `at` and joins it to the standing parts, but for the one numbered `but`, no worse.
function rivalOf(part: CatalogPart, at: Placement, turns: Placement[], standing: Standing, but?: number): Placement | undefined {
  const joins = standing.joins(part, at, but);
  return turns.find((t) => !liesTheSame({ part, turns: [at, t] }) && !better(joins, standing.joins(part, t, but)));
}

// The placements of a part whose cross still turns, at one of its turns, with the cross along each cross on its line.
function crossedWith(item: Item, at: Placement, standing: Standing): Placement[] {
  const { cross: own } = item;
  if (!own) return [];
  const w = worldConnector(at, own);
  return standing.crosses(w).map((ref) => {
    const rotation = mulMat(frameOf(w.axis, ref), transpose(frameOf(own.axis, own.ref)));
    return { rotation, position: subVec(w.mid, mulVec(rotation, own.mid)) };
  });
}

// Writes the model as <folder>/<folder's name>.mpd beside the model.ts at `url`. A model with faults is not written.
export function saveMpd(model: Model, url: string): void {
  const file = mpdBeside(fileURLToPath(url));
  writeFileSync(file, toMpd(finished(model, basename(dirname(file)))));
  console.log(file);
}

// The corners, in studs, and the headings, in degrees, of a closed loop of beams in one plane, one list per solution. The segments are those `parseSegments` reads, such as "3 4 5" or "12@0 5@90 13". A loop that does not close is an error.
export function loop(segments: string): { corners: [number, number][][]; headings: number[][] } {
  const result = solveLoop(parseSegments(segments));
  if (!result.closes || result.solutions.length === 0) throw new Error(loopSummary(result));
  return { corners: result.solutions.map((s) => s.corners.map((c) => c.at)), headings: result.solutions.map((s) => s.headings) };
}
