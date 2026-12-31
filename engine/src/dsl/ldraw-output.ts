// LDraw text output.
import { piecesOf } from "../catalog/pieces.ts";
import type { CatalogPart } from "../catalog/types.ts";
import { kit } from "../kit.ts";
import { addVec, IDENTITY, mulMat, mulVec } from "../math.ts";
import type { Mat3, Vec3 } from "../math.ts";
import { oneLine } from "../source.ts";
import type { Instance, Model, Placed, Step, Strand } from "./model.ts";

const fixed = (n: number, places: number): string => {
  const v = Number(n.toFixed(places));
  return String(v === 0 ? 0 : v);
};

// One line per piece of the part, at the placement composed with the piece's transform; a piece of colour 16 takes `color`.
export function pieceLines(part: CatalogPart, color: number | string, rotation: Mat3, position: Vec3): string[] {
  return piecesOf(part).map((piece) => {
    const r = mulMat(rotation, piece.rotation).map((v) => fixed(v, 6)).join(" ");
    const t = addVec(mulVec(rotation, piece.position), position).map((v) => fixed(v, 4)).join(" ");
    return `1 ${piece.colour === 16 ? color : piece.colour} ${t} ${r} ${piece.file}.dat`;
  });
}

// A shock absorber at rest is the one line of its mapped file, which reads back as the part; any other part with bodies is one line per piece.
function partLines(p: Placed): string[] {
  const { joint, slide } = p.part;
  const atRest = joint?.kind === "spring" && slide?.at === slide?.travel;
  return pieceLines(atRest ? { ...p.part, bodies: undefined } : p.part, p.color, p.rotation, p.position);
}

function instanceLine(i: Instance): string {
  const r = i.placement.rotation.map((v) => fixed(v, 6)).join(" ");
  const t = i.placement.position.map((v) => fixed(v, 4)).join(" ");
  return `1 16 ${t} ${r} ${i.model.name}.ldr`;
}

// One type 2 line per segment, so LDraw viewers draw the strand and no reader counts it as a part.
function strandLines(t: Strand): string[] {
  const at = (v: Vec3): string => v.map((x) => fixed(x, 4)).join(" ");
  return t.points.slice(1).map((q, i) => `2 ${t.color} ${at(t.points[i])} ${at(q)}`);
}

function stepLines(step: Step): string[] {
  return [`0 // ${oneLine(step.text, Infinity)}`, ...step.parts.flatMap(partLines), ...step.instances.map(instanceLine), ...step.strands.flatMap(strandLines), "0 STEP"];
}

function fileLines(model: Model): string[] {
  const file = `${model.name}.ldr`;
  return [
    `0 FILE ${file}`, `0 ${model.name}`, `0 Name: ${file}`, "0 Author: Brickineer", "0 !LDRAW_ORG Unofficial_Model", "",
    ...model.steps.flatMap(stepLines), "0 NOFILE",
  ];
}

// The main model, then one subfile per distinct submodel.
export function toMpd(model: Model): string {
  const seen = new Map<string, Model>();
  const visit = (m: Model): void => {
    const other = seen.get(m.name);
    if (other && other !== m) throw new Error(`two different submodels are named ${m.name}`);
    if (other) return;
    seen.set(m.name, m);
    m.instances.forEach((i) => visit(i.model));
  };
  visit(model);
  return `${[...seen.values()].flatMap(fileLines).join("\n")}\n`;
}

// A part placed at the origin with the identity rotation, in an LDraw colour, by default that of a part nothing is said of.
export function partLdrawText(part: CatalogPart, colour = kit().looks.defaults.part): string {
  const lines = pieceLines(part, colour, IDENTITY, [0, 0, 0]);
  return `0 ${part.id}\n0 Name: ${part.id}.ldr\n0 !LDRAW_ORG Unofficial_Model\n${lines.join("\n")}\n`;
}
