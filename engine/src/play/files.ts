// The text files of a model's playable copy, as a 3D Builds page holds them: one for each kind of part, one for each body, one that joins the bodies, and the design's settings. Partdown in mm with z up; a part's file has the axes of its LDraw part. Files name parts, bodies and joints p<n>, b<n> and j<n> alone.
import { getPart } from "../catalog/load.ts";
import type { CatalogPart } from "../catalog/types.ts";
import { heaviest, massOf } from "../checks/mass.ts";
import { tableY } from "../checks/stability.ts";
import { bodyId } from "../checks/view.ts";
import type { ModelView, PartView } from "../checks/view.ts";
import type { Placement } from "../dsl/placement.ts";
import { cross, IDENTITY, LDU_MM, mulVec, scaleVec, subVec, transpose, unit } from "../math.ts";
import type { Vec3 } from "../math.ts";
import type { Language } from "../settings.ts";
import { oneLine, readSource } from "../source.ts";
import { partName } from "../viewer/names.ts";
import { bodyPlacement } from "../viewer/steps.ts";
import { STRINGS } from "../viewer/strings.ts";
import { wayUp } from "./mechanism.ts";
import type { PlayJoint, PlayMechanism } from "./mechanism.ts";
import { hexOf, linesOf, num } from "./partdown.ts";

export const MOST_CHARACTERS = 400_000; // of the files of one call together: what an agent on Sonnet can read before it sends them

// Refuses a file of a model's copy that is too long for a call of its own.
export function refuseTooLong(model: string, file: string, text: string): void {
  if (text.length > MOST_CHARACTERS) throw new Error(`${file} in the copy of ${model} has ${text.length} characters, and at most ${MOST_CHARACTERS} can be read before it is sent`);
}

const PART_DATA = "Part data: LDraw.org Parts Library, CC BY 4.0, and LDCad Shadow Library, CC BY-SA 4.0";

// Whom a copy of the model in a folder names, a line each: the part libraries, and the author of a model whose SOURCE.md has one.
export function credits(dir: string): string[] {
  const { author, licence } = readSource(dir) ?? {};
  return author ? [PART_DATA, `Model: ${[author, licence].filter(Boolean).join(", ")}`] : [PART_DATA];
}

export interface DesignMeta {
  title: string; // the model's
  language: Language;
  credits: string[]; // the lines of `credits`
  at: string; // when the design was first made, ISO 8601
}

// A frame in world coordinates: its origin and two of its axes.
interface Frame {
  origin: Vec3;
  z: Vec3;
  x: Vec3;
}

// The file that draws a kind of part in a colour, with the frames it needs beside its seat.
interface Kind {
  part: CatalogPart;
  body: number;
  own: CatalogPart; // that body alone
  colour: number;
  title: string;
  frames: string[];
}

interface Precision {
  lengths: number; // decimals
  directions: number;
}

const ROUGH: Precision = { lengths: 2, directions: 4 }; // of a part on its body
const FINE: Precision = { lengths: 6, directions: 6 }; // of a joint, because a loop has to close
const MASS_PLACES = 3; // of a mass in g and of its centre in mm
const RATE_PLACES = 6;
const SEAT = "  frame seat = place(origin: [0, 0, 0], z: [0, 0, 1], x: [1, 0, 0])";

// A point or a direction in LDraw's axes, whose y points down, in the page's.
export const pageAxes = ([x, y, z]: Vec3): Vec3 => [x, z, -y];
const triple = (v: Vec3, places: number): string => `[${pageAxes(v).map((x) => num(x, places)).join(", ")}]`;
export const mm = (v: Vec3): Vec3 => scaleVec(v, LDU_MM);
// A text in quotes: one line, without the characters that would end or escape it.
export const quoted = (text: string): string => `"${oneLine(text).replace(/["\\]/g, "'")}"`;

// A frame as something that stands at a placement sees it.
function placeText({ rotation, position }: Placement, { origin, z, x }: Frame, { lengths, directions }: Precision): string {
  const [o, up, side] = [subVec(origin, position), z, x].map((v) => mulVec(transpose(rotation), v));
  return `place(origin: ${triple(mm(o), lengths)}, z: ${triple(up, directions)}, x: ${triple(side, directions)})`;
}

// The frame a part's seat is on: its LDraw origin, z against its y.
const seatOf = ({ rotation, position }: Placement): Frame => ({ origin: position, z: mulVec(rotation, [0, -1, 0]), x: mulVec(rotation, [1, 0, 0]) });
// The frame both sides of a joint have in the built pose, z along its axis.
const frameOf = ({ point, axis }: PlayJoint): Frame => ({ origin: point, z: axis, x: unit(cross(Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], axis)) });

const slides = ({ kind }: PlayJoint): boolean => kind === "prismatic";
const block = (kind: "part" | "assembly", title: string, lines: string[]): string => `${["partdown 2", `${kind} ${quoted(title)} {`, ...lines, "}"].join("\n")}\n`;

// How far a joint moves with the one it follows: the ratio of two turns or two slides, or the mm of the slide for a full turn of the other.
function followText(j: PlayJoint, { joint, per }: NonNullable<PlayJoint["follows"]>, leader: PlayJoint): string {
  if (slides(j) === slides(leader)) return `follows: ${joint}, ratio: ${num(per, RATE_PLACES)}`;
  return `follows: ${joint}, per_turn: ${num(360 * LDU_MM * (slides(j) ? per : 1 / per), RATE_PLACES)}`;
}

// The body of its catalog part that a part is, that body alone as the catalog holds it, and where that one stands: a file draws it neither slid nor bent.
export function drawnAt(p: PartView): { body: number; own: CatalogPart; at: Placement } {
  const part = getPart(p.part);
  if (!part.bodies) return { body: 0, own: part, at: p };
  const body = part.bodies.findIndex((_, k) => bodyId(p.record, part, k) === p.id);
  const own = { ...part, bodies: [part.bodies[body]], connectors: part.connectors.filter((c) => c.body === body) };
  return { body, own, at: body === 0 ? p : bodyPlacement(p, part.bodies[body], p.catalog.bodies![0]) };
}

// What the design calls the parts of each body, the main one first: its file starts with that one, its joints are on it and its points count from there. The others are numbered on from the joints of the bodies, because a part and the joint that fixes it share a number and no two joints of a design share a name.
export function namedParts(view: ModelView, { bodies, joints }: Pick<PlayMechanism, "bodies" | "joints">): { name: string; p: PartView }[][] {
  let n = joints.length;
  return bodies.map(({ parts }) => {
    const own = parts.map((id) => view.part(id));
    const main = heaviest(own);
    return [{ name: "b", p: main }, ...own.filter((p) => p !== main).map((p) => ({ name: `p${(n += 1)}`, p }))];
  });
}

// The files of a model's copy by their path in the design, the main file last. `lines` draws a part. A file too long to be read is refused, one that needs no drawing before the first part is drawn.
export function designFiles(view: ModelView, mechanism: PlayMechanism, { title, language, credits: named, at }: DesignMeta, lines: typeof linesOf = linesOf): Map<string, string> {
  const { bodies, joints, functions } = mechanism;
  const parts = namedParts(view, mechanism);
  const mains = parts.map(([main]) => main.p);
  const nameOf = (p: PartView): string => partName(p.part, p.catalog.name, language);
  const seats = mains.map((p) => drawnAt(p).at);

  const closing = joints.filter((j) => j.role === "closes");
  const up = wayUp(mechanism);
  const looped = new Set(closing.flatMap(({ a, b }) => {
    const [from, to] = [up(a), up(b)];
    return [...from.filter((j) => !to.includes(j)), ...to.filter((j) => !from.includes(j))];
  }));

  // The file of a part. The main part of a body on which a loop closes has one of its own, with a frame for each joint that closes one.
  const kinds = new Map<string, Kind>();
  const fileOf = (p: PartView, k: number): string => {
    const { body, own: drawn, at: stands } = drawnAt(p);
    const own = p === mains[k] ? closing.filter((j) => j.a === k || j.b === k) : [];
    const file = `p${p.part}${body > 0 ? `_${body}` : ""}_${p.color}${own.length > 0 ? `_b${k + 1}` : ""}`;
    if (!kinds.has(file)) kinds.set(file, { part: getPart(p.part), body, own: drawn, colour: p.color, title: nameOf(p), frames: own.map((j) => `  frame ${j.name} = ${placeText(stands, frameOf(j), FINE)}`) });
    return file;
  };

  // A drawing without a colour of its own is written once, and the files that draw the same import it: an import loses the colours of single pieces.
  const drawn = new Map<string, { file: string; text: string }>(); // by part and body
  const partText = (file: string, { part, body, own, colour, title: name, frames }: Kind): string => {
    const { lines: drawing, main } = lines(part, body, colour);
    const [key, text] = [`${part.id} ${body}`, drawing.join("\n")];
    const first = drawn.get(key);
    if (!first && !drawing.some((l) => l.startsWith("  color "))) drawn.set(key, { file, text });
    const { grams, centre } = massOf(own);
    return block("part", name, [
      '  material "ABS"', `  color "${hexOf(main)}"`, "  bought", `  mass ${num(grams, MASS_PLACES)} g`, `  com ${triple(mm(centre), MASS_PLACES)}`,
      ...(first?.text === text ? [`  body = import("${first.file}.part")`] : drawing), SEAT, ...frames,
    ]);
  };

  // The function that moves a body, or else what it is.
  const titleOf = (k: number): string => {
    const [j] = up(k);
    if (!j) return STRINGS[language].base;
    return functions.find((f) => f.joint === (j.follows?.joint ?? j.name))?.name ?? nameOf(mains[k]);
  };
  const bodyText = (own: (typeof parts)[number], k: number): string => block("assembly", titleOf(k), [
    ...own.map(({ name, p }) => `  use ${name} = part("${fileOf(p, k)}.part")`),
    ...own.slice(1).map(({ name, p }) => `  joint ${name.replace("p", "j")} = fixed(b.seat, ${name}.seat, same_way: true, offset_a: ${placeText(seats[k], seatOf(drawnAt(p).at), ROUGH)})`),
  ]);

  const jointText = (j: PlayJoint): string => {
    const [a, b] = [j.a, j.b].map((k) => `b${k + 1}.b`);
    if (j.role === "closes") return `  close ${j.name} = ${j.kind}(${a}.${j.name}, ${b}.${j.name}, same_way: true)`;
    const moves = j.kind !== "fixed" && j.kind !== "ball";
    const [per, degrees] = slides(j) ? [LDU_MM, ""] : [1, " deg"];
    const options = [
      "same_way: true",
      ...(j.limit ? [`limit: ${j.limit.map((v) => num(v * per)).join("..")}${degrees}`] : []),
      ...(moves ? [`at: 0${degrees}`] : []),
      ...(j.follows ? [followText(j, j.follows, joints.find((o) => o.name === j.follows!.joint)!)] : []),
      ...(moves && j.role === "free" && looped.has(j) ? ["free: true"] : []),
      ...[j.a, j.b].map((k, i) => `offset_${"ab"[i]}: ${placeText(seats[k], frameOf(j), FINE)}`),
    ];
    return `  joint ${j.name} = ${j.kind}(${a}.seat, ${b}.seat, ${options.join(", ")})`;
  };

  const checked = (file: string, text: string): [string, string] => {
    refuseTooLong(view.json.name, file, text);
    return [file, text];
  };
  const undrawn = [
    ...parts.map(bodyText).map((text, k) => checked(`b${k + 1}.asm.txt`, text)),
    checked("design.json", JSON.stringify({ v: 1, createdOnFiles: { v: 1, at }, title, units: "metric", couldInjure: true, suggest: [] })),
    checked("main.asm.txt", block("assembly", title, [
      ...named.map((line) => `  // ${line}`),
      ...bodies.map((_, k) => `  use b${k + 1} = assembly("b${k + 1}.asm")`),
      `  frame table = ${placeText({ rotation: IDENTITY, position: [0, tableY(view), 0] }, seatOf(seats[0]), FINE)}`,
      "  joint stand = fixed(table, b1.b.seat, same_way: true)",
      ...joints.map(jointText),
    ])),
  ];
  const drawings = [...kinds].sort(([, x], [, y]) => Number(x.frames.length > 0) - Number(y.frames.length > 0)).map(([file, kind]) => checked(`${file}.part.txt`, partText(file, kind)));
  return new Map([...drawings, ...undrawn]);
}
