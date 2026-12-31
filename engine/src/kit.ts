// The kit: everything specific to the building system the engine works with, handed in when the app starts. The engine declares here what it asks of one and imports none.
import type { Connector, ConnectorType } from "./catalog/connectors.ts";
import type { GearInfo, ToothMeasures } from "./catalog/gears.ts";
import type { LoadLimit } from "./catalog/limits.ts";
import type { CatalogConnector, CatalogPart, Friction, PartLogic } from "./catalog/types.ts";
import type { Library } from "./catalog/ldraw.ts";
import type { MotionKind, Role } from "./checks/mechanism/kind.ts";
import type { Network } from "./checks/mechanism/network.ts";
import type { ModelView } from "./checks/view.ts";
import type { JointRule } from "./dsl/compat.ts";
import type { LdrawDocument } from "./import/parse.ts";
import type { Instance, Looks, Scene, SeenPart, Shares } from "./knowledge/mine/shapes.ts";
import type { KnowledgeFact } from "./knowledge/types.ts";
import type { Vec3 } from "./math.ts";
import type { Language } from "./settings.ts";
import type { Mechanism } from "./sketch/mechanisms/define.ts";

export interface Kit {
  folder: string; // absolute; knowledge/ and parts/drawings/ are read under it
  quotes: readonly string[]; // its folders whose lines a report never names as the model's
  parts: KitParts;
  looks: KitLooks;
  mechanisms: readonly Mechanism<any, any>[]; // the ready ones, in the order in which they are listed
  mining: KitMining;
  lookups: KitLookups;
  grid: Grid;
  craft: Craft;
  track: Track;
  chain: ChainPart;
  spring: Spring;
  layer: Layer;
  shafts: Shafts;
  joints: readonly JointRule[]; // the kinds of connection, one for each pair of types; two ends of no pair do not mate
  motion: readonly MotionKind[]; // the kinds of motion; their order is that of couplings, findings and facts
}

// The unit of a sketch and the plate, its smallest level, LDU, and the steps between the places a shaft can have on each way of building, in units, by its name: `says` is what a look-up calls it.
export interface Grid {
  unit: number;
  level: number;
  rows: Record<string, { across: number; up: number; says: string }>;
}

// Limits of good structure, lengths in LDU.
export interface Craft {
  axleSpan: number; // between two supports of an axle that stand next to each other, at most
  axleOverhang: number; // of an axle beyond its last support, at most
  cantilever: number; // of a part beyond its outermost connection, at most
  cantileverFrom: number; // the length from which on a part is assessed for it
  motorSpread: number; // between the outermost mounting points of a motor, at least
  shared: number; // holes that beams side by side have beside each other, at least
  wallWidth: number; // beams side by side that make a wall
  wallBeams: number; // the most beams in walls that an official set has
  wallThick: number; // of a beam in a wall, along its holes
}

// What the call `tread` lays. The pitch of a link and the teeth of a sprocket are the parts' own.
export interface Track {
  link: string;
  sprocket: string; // of a wheel given as a bare point
  ends: { bar: string; clip: string }; // of a link: its bar lies in a notch or on the clip of the link before it
}

// What the call `chain` lays.
export interface ChainPart {
  link: string;
  ends: { onGear: string; onLink: string; clips: [string, string] }; // the bar that lies in a gear's notch, the one that lies on the second clip of the link before it, and the clips
}

// Which types of end belong to what lies on one line: rods, pins and the holes they go through.
export interface Shafts {
  rod: ConnectorType; // of a rod, on which others sit and turn
  ends: readonly ConnectorType[]; // of every shaft and of every hole for one, which alone stand in a hole row; of two on one line the first here is the main one
  plain: readonly ConnectorType[]; // of a part that does nothing but turn in its holes
  collar: number; // LDU, the radius of the widest shoulder one has: so far round a hole, and one more, the two joined there may share room
}

export interface Spring {
  eye: number; // LDU round the middle of an end of a sprung part that its other half may enter
}

// What the call `layer` lays.
export interface Layer {
  high: Record<"brick" | "plate", number>; // of a piece, in levels
  stud: { high: number; room: number; core: number }; // LDU: how far one stands up, how far round its middle the piece on it leaves room, and how far round it the stud itself fills
}

export type Category = string; // of a part; the kit has the list

// What the connectors of a part whose geometry is known were checked for.
export interface Assertion {
  rule: string;
  failures: string[];
  weak: boolean; // true when the rule covers only part of the connector set
}

// What tells a part: BrickLink's number and English name.
export type Named = Pick<CatalogPart, "id" | "name">;

// What a part is.
export interface PartIs {
  wheel: boolean;
  pulley: boolean;
  sleeve: boolean; // rides on a shaft and does nothing else
  joiner: boolean; // joins shafts end to end
  carried: boolean; // sits on a shaft and holds it nowhere
  shaft: boolean; // only carries others, so a report names another part first
  source: boolean; // gives the power a receiver takes
  pin: boolean; // a pin by itself, not a part that carries one
  bar: boolean; // of walls of bars
  sheet: { wide: number; long: number } | null; // a flat panel, in units
  piece: { kind: "brick" | "plate"; wide: number; long: number } | null; // what a layer is laid of, in units
  strut: "bar" | "brick" | null; // what a strut is cut from
  printed: boolean; // carries a print
}

// An end of a part that is bent to run between two others, on one of these as the sketch sees it.
export interface FlexibleEnd {
  part: CatalogPart;
  connector: CatalogConnector;
  point(own: Vec3): Vec3; // of the part's own coordinates, in the sketch
  way(own: Vec3): Vec3; // the same of a direction
}

// A part that is bent to run between two others, such as a belt or a hose. Only a string of it places it, and it needs no connector.
export interface FlexiblePart {
  name?: Record<Language, string>; // of one that nobody draws, which needs no entry in the catalog
  cut?: true; // it is cut to length: told with its length, and never short
  ends(part: CatalogPart, connector: CatalogConnector): boolean; // whether it may run from or to it
  takes: string; // what those are, for a refusal
  way(from: FlexibleEnd, to: FlexibleEnd, by: { through: Vec3[]; crossed: boolean }): { points: Vec3[]; closed: boolean } | { wrong: string; fix: string }; // its line in the sketch, or why it has none; through: points between the two
}

export interface KitParts {
  behaviour: Record<string, PartLogic>; // what a part does, by BrickLink number
  flexible: Record<string, FlexiblePart>; // the parts bent between others, likewise
  exempt: ReadonlySet<string>; // LDraw files whose axle holes are no connectors
  gear(title: string): GearInfo | null; // by LDraw's title
  teeth: ToothMeasures;
  friction(title: string, name: string): Friction | null; // of a pin, by LDraw's title and BrickLink's name
  assert(id: string, name: string, connectors: Connector[]): Assertion | null; // null: nothing is known of its geometry
  category(name: string): Category; // by the English name
  categories: readonly Category[]; // in the order of every surface
  categoryNames: Record<Language, Record<Category, string>>;
  catalogue: { // the order and the pictures of the parts catalogue; the engine reads `colour` and `unprinted`, the website, whose code is not here, the rest and the kit's list of motors, parts/motors.ts
    late(category: Category, name: string): 0 | 1; // 0: a plain part, which stands first in its category
    key(name: string): string; // what the parts of a category are sorted by
    face: Record<Category, string>; // the part that stands for its category
    faceGrid: { cols: number; rows: number }; // of the strip with one small picture per category, in the order of `categories`
    colour: Record<Category, number>; // LDraw's code
    unprinted: Record<string, string>; // the LDraw file drawn in place of a printed part
    figures(category: Category): { length: boolean; gear: boolean; bar: boolean }; // whether an axle's length, a gear's kind and a bar for clips are told of its parts
  };
  tyre: { isTyre(title: string): boolean; alone(title: string): boolean; colour: number }; // whether an LDraw title names a tyre, alone or on its wheel, whether it is that of a tyre by itself, and LDraw's code of the colour every tyre is drawn in
  electric(name: string): boolean; // whether a part runs on current, gives it or switches it, likewise
  named(name: string, language: Language): string | null; // what a child calls a part of that English name; null: no rule covers it
  is(part: Named): PartIs; // the one answer to what a part is
  common: readonly string[]; // lower-case words that so many names hold that they tell nothing
  limit(part: CatalogPart): LoadLimit | null; // the torque a part gives way at; null for a part of a kind nobody measured
  strength: { actuatorN: number; slipNcm: number; grip: number }; // what a linear actuator pushes, where a slip clutch slips and how a tyre grips, for a part without a fact of its own
  density: number; // g/mm^3
  pins: Record<"short" | "long", { tight: string; free: string; through: number }>; // through: units of parts one holds together, at most
  slipGear: string; // the one a warning recommends
  cable: { ribbon: string; coil: RegExp; plug: RegExp; plugUnder: RegExp; socket: string }; // LDraw files of the drawn cables: the slice they are drawn from, a cable with the plug at its end, a plug, and the underside of one; socket: the LDCad group of what a plug goes into
  bricklink: Readonly<Record<string, string>>; // BrickLink's number of a part whose id is not one, by its id
  card: { // the words and the order of the parts card
    short(name: string): string;
    bare(name: string): string; // the short one without its notes in brackets
    told(name: string): boolean; // the measures of a pin or an axle say all that its name does
    sections: readonly { title: string; holds(name: string): boolean }[]; // of the parts with an even row of holes
  };
}

export interface Colour {
  code: number; // LDraw's
  bricklink: string;
  name: Record<Language, string>;
  clear?: true; // transparent
  countsAs?: number; // an old grey: the code of the new grey its lots count as in the stock
}

// The colours a part is known to exist in.
export interface ListedColours {
  source: string | null; // who lists them; null: the mined official sets show them, and there may be others
  in: readonly (readonly [code: number, sets: number])[]; // the most sets first
}

// The colours the parts of the library exist in, and which of them a part does.
export interface ColourTable {
  COLOURS: readonly Colour[];
  colourFrom: { code(n: number): Colour | null; bricklink(id: string): Colour | null }; // by exactly the number given
  lotColour(bricklink: string): Colour | null; // the colour a lot of the stock counts in
  colourName(code: number, language?: Language): string;
  plainColour(code: number): number;
  coloursOf(part: CatalogPart): ListedColours | null; // null: not known
  existsIn(part: CatalogPart, colour: number): boolean | null; // null: not known
  bodyColour(colour: Colour): boolean; // whether a body of owned parts may take it
  STRUCTURE: readonly Category[];
  usualColour(part: CatalogPart): number | null;
}

// A part family and what tells it: the name that says what a part of the inventory is, or the colour of its lot.
export type PictureFamily = readonly [family: string, is: RegExp, by?: "name" | "color"];

export interface PictureFamilies {
  notable: RegExp; // the same names, of the lots a prompt lists
  frame: readonly PictureFamily[]; // those a prompt names as lacking
  body: readonly PictureFamily[]; // those only the covers of a model with a body need
}

export interface KitLooks {
  colours: ColourTable;
  frame(idea: string, notable: readonly string[], lacking: readonly string[], body: boolean): string; // the prompt of a concept picture
  families: PictureFamilies;
  panel(name: string): string | null; // what the body card calls a panel; null for any other part
  defaults: { part: number; strand: number }; // LDraw's codes, of a part and of a string nothing is said of
  brick: { size: Vec3; prop: object }; // the piece a playable copy may have beside it: the room it takes, mm, and what the page's format calls a prop
}

// What recognises mechanisms and looks in the files of official sets.
export interface KitMining {
  motion: readonly MotionKind[]; // the kinds of motion a set is read with; none may ask for the solid of a part, which a set may hold without its drawing
  sceneOf(view: ModelView, net: Network): Scene;
  instancesOf(set: string, scene: Scene): Instance[];
  factsOf(instances: Instance[]): KnowledgeFact[];
  seenParts(doc: LdrawDocument, library: Library): SeenPart[];
  sharesOf(parts: SeenPart[]): Shares;
  panelsHeld(view: ModelView): number[];
  panelPairs(view: ModelView): [fewer: number, more: number][];
  looksOf(sets: Looks[]): KnowledgeFact[];
}

export interface KitLookups {
  questions: Record<string, { form: string; answer(words: string[]): string[] | null }>; // those a look-up answers for the kinds of motion, by their first word; form: as a list of the questions names it; null for words that are no such question
  shaftLines(parts: CatalogPart[], countOf: (p: CatalogPart) => number): string[]; // the section of the parts card on how the shafts of some parts stand to each other; empty without a pair
  recipe(part: CatalogPart): string[]; // how what is built round a part is built, told after its facts; empty for a part without one, or where design may not use its parts
  stated: RegExp; // the ids of the facts whose numbers a part's own lines state
}

let registered: Kit | undefined;

// Hands the kit in, once a process.
export function useKit(given: Kit): void {
  if (registered !== undefined) throw new Error(`a kit is registered already: ${registered.folder}`);
  registered = given;
}

// The registered kit. Never asked for while a module loads: the kit's own modules import the engine's and load first.
export function kit(): Kit {
  if (registered === undefined) throw new Error("no kit is registered: start through entry/, not through engine/src/");
  return registered;
}

// What a part may be said to do to another in the kit's kinds of motion, by the role's name.
export const roles = (): Record<string, Role> => Object.assign({}, ...kit().motion.map((k) => k.roles));
