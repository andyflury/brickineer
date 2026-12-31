// The LDraw pieces a part is drawn from, and the part moved along its slide or turned at its bend.
import { addVec, IDENTITY, mulMat, mulVec, rotationAbout, scaleVec } from "../math.ts";
import type { Mat3, Vec3 } from "../math.ts";
import { kit } from "../kit.ts";
import { PartRefused } from "./load.ts";
import type { CatalogConnector, CatalogPart, Piece } from "./types.ts";

// The colour an LDraw file of that title is drawn in where `colour` is asked for: a tyre has its own, whatever is asked. The only place that says so.
export const drawnIn = <T extends number | string>(title: string, colour: T): T | number => (kit().parts.tyre.alone(title) ? kit().parts.tyre.colour : colour);

// The colour a tyre counts and is ordered in: that it is drawn in, without its finish.
export const tyreColour = (): number => kit().looks.colours.plainColour(kit().parts.tyre.colour);

// The pieces of every body in order, or each LDraw file at identity for a part without bodies, in the placed part's colour but for a tyre.
export function piecesOf(part: CatalogPart): Piece[] {
  if (part.bodies) return part.bodies.flatMap((b) => b.pieces);
  const titles = part.ldraw.length === 1 ? [part.ldrawTitle] : part.ldrawTitle.split(" + "); // as the catalog build joins them
  return part.ldraw.map((file, i) => ({ file, colour: drawnIn(titles[i] ?? "", 16), rotation: IDENTITY, position: [0, 0, 0] }));
}

// The part with body 1's connectors and pieces moved along its slide to `extension` LDU. The only place a slide moves geometry.
export function partAt(part: CatalogPart, extension: number): CatalogPart {
  const slide = part.slide;
  if (!slide || !part.bodies) throw new PartRefused(`part ${part.id} does not slide`);
  if (!(extension >= 0 && extension <= slide.travel)) throw new PartRefused(`extension ${extension} is outside 0 to ${slide.travel} LDU`);
  const shift = scaleVec(slide.axis, extension - slide.at);
  const move = (v: Vec3): Vec3 => addVec(v, shift);
  return {
    ...part,
    connectors: part.connectors.map((c) => (c.body === 1 ? { ...c, base: move(c.base), mid: move(c.mid) } : c)),
    bodies: part.bodies.map((b, k) => (k === 1 ? { pieces: b.pieces.map((p) => ({ ...p, position: move(p.position) })) } : b)),
    slide: { ...slide, at: extension },
  };
}

// The turn a bend is: bend[0] degrees about the part's x axis, then bend[1] about its y axis.
export const bendTurn = ([x, y]: [number, number]): Mat3 => mulMat(rotationAbout([0, 1, 0], y), rotationAbout([1, 0, 0], x));

// The part with body 1's connectors and pieces turned about the part's origin, bend[0] degrees about the part's x axis, then bend[1] about its y axis: a universal joint's far yoke about the cross's centre, or a turntable's toothed half, which turns about y alone. Takes the catalog's part as drawn; the only place a bend turns geometry.
export function partBent(part: CatalogPart, bend: [number, number]): CatalogPart {
  const kind = part.joint?.kind;
  if ((kind !== "universal" && kind !== "turntable") || !part.bodies) throw new PartRefused(`part ${part.id} does not bend`);
  if (kind === "turntable" && bend[0] !== 0) throw new PartRefused(`turntable ${part.id} turns about its y axis alone: its bend is [0, degrees], got [${bend.join(", ")}]`);
  const turn = bendTurn(bend);
  const turned = (c: CatalogConnector): CatalogConnector => ({ ...c, base: mulVec(turn, c.base), mid: mulVec(turn, c.mid), axis: mulVec(turn, c.axis), ref: mulVec(turn, c.ref) });
  const turnPiece = (p: Piece): Piece => ({ ...p, rotation: mulMat(turn, p.rotation), position: mulVec(turn, p.position) });
  return {
    ...part,
    connectors: part.connectors.map((c) => (c.body === 1 ? turned(c) : c)),
    bodies: part.bodies.map((b, k) => (k === 1 ? { pieces: b.pieces.map(turnPiece) } : b)),
    bend,
  };
}
