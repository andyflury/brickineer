// Puts a jointed part that a file draws as its pieces together again: one part in its pose for the lines of its pieces.
import { bendTurn, partAt, partBent } from "../catalog/pieces.ts";
import type { CatalogPart, Joint, Piece } from "../catalog/types.ts";
import { compose } from "../dsl/placement.ts";
import type { Placement } from "../dsl/placement.ts";
import { round } from "../geometry/holes.ts";
import { dot, IDENTITY, length, mulMat, mulVec, scaleVec, subVec, transpose } from "../math.ts";
import type { Mat3, Vec3 } from "../math.ts";
import { ldrawId } from "./map.ts";
import type { MappedPart } from "./map.ts";
import type { LdrawRef } from "./parse.ts";

const PLACE = 0.5; // LDU between a piece and its place in its body, and between the two halves of a turntable
const TURN = 1; // degrees a piece may be turned from its place in its body, and the axes of a turntable's halves from each other
const CENTRE = 1; // LDU between the centres the two yokes of a universal joint give
const TWIST = 15; // degrees between the two pins of a universal joint, from a right angle
const TIE = 0.01; // degrees: twists closer than this count alike, and the yoke named first gives the frame
const LINE = 1; // LDU between a sliding piece and the slide's line
const LINE_TURN = 3; // degrees a sliding piece may be turned
const OVERRUN = 1; // LDU a sliding piece may stand beyond either end of its travel
const INNER = 1.5; // LDU between an inner piece and its place

const HALF_ABOUT_BORE: Mat3 = [-1, 0, 0, 0, -1, 0, 0, 0, 1]; // the bores of a universal joint run along z

type Pose = { extension: number } | { bend: [number, number] };

interface Fit {
  at: Placement; // the part's own frame
  pose: Pose;
  twist: number; // degrees the pose leaves over
}

const DEGREES = 180 / Math.PI;
const inverse = (p: Placement): Placement => ({ rotation: transpose(p.rotation), position: scaleVec(mulVec(transpose(p.rotation), p.position), -1) });
const seenFrom = (outer: Placement, p: Placement): Placement => compose(inverse(outer), p);
const frameBy = (line: Placement, piece: Piece): Placement => compose(line, inverse(piece)); // where the part stands when the line is this piece of it
const turnOf = (r: Mat3): number => 2 * Math.asin(Math.min(1, Math.hypot(...r.map((v, i) => v - IDENTITY[i])) / Math.sqrt(8))) * DEGREES;
const tiltOf = (r: Mat3, axis: Vec3): number => 2 * Math.asin(Math.min(1, length(subVec(mulVec(r, axis), axis)) / 2)) * DEGREES;
const names = (r: LdrawRef, piece: Piece): boolean => ldrawId(r.file) === piece.file.toLowerCase();
const number = (id: string): string => id.toLowerCase().replace(/(?<=\d)[a-z]$/, ""); // without the letter of its version

// Either yoke may give the frame, turned half about its bore or not; the bend brings the far bore into its drawn direction.
function universal(_: CatalogPart, at: Placement, line: LdrawRef, far: Piece): Fit | null {
  const { rotation, position } = seenFrom(at, frameBy(line, far));
  if (length(position) > CENTRE) return null;
  const [x, y, z] = mulVec(rotation, [0, 0, 1]);
  const bend: [number, number] = [Math.atan2(-y, Math.hypot(x, z)) * DEGREES, Math.atan2(x, z) * DEGREES];
  const left = mulMat(transpose(bendTurn(bend)), rotation);
  const twist = Math.abs(Math.atan2(left[3], left[0])) * DEGREES;
  const half = twist > 90;
  const over = half ? 180 - twist : twist;
  if (over > TWIST) return null;
  const [a, b] = half ? [-bend[0], -bend[1]] : bend;
  return { at: half ? { ...at, rotation: mulMat(at.rotation, HALF_ABOUT_BORE) } : at, pose: { bend: [round(a), round(b)] }, twist: over };
}

function sliding(part: CatalogPart, at: Placement, line: LdrawRef, far: Piece): Fit | null {
  const { axis, travel, at: drawn } = part.slide!;
  const moved = subVec(seenFrom(at, line).position, far.position);
  const along = dot(moved, axis);
  const extension = drawn + along;
  if (length(subVec(moved, scaleVec(axis, along))) > LINE || turnOf(seenFrom(at, frameBy(line, far)).rotation) > LINE_TURN) return null;
  if (extension < -OVERRUN || extension > travel + OVERRUN) return null;
  return { at, pose: { extension: Math.min(travel, Math.max(0, round(extension))) }, twist: 0 };
}

function turntable(_: CatalogPart, at: Placement, line: LdrawRef, far: Piece): Fit | null {
  const { rotation, position } = seenFrom(at, frameBy(line, far));
  if (length(position) > PLACE || tiltOf(rotation, [0, 1, 0]) > TURN) return null;
  return { at, pose: { bend: [0, round(Math.atan2(rotation[2], rotation[0]) * DEGREES)] }, twist: 0 };
}

const FITS: Partial<Record<Joint["kind"], typeof universal>> = { universal, slide: sliding, spring: sliding, turntable };

// The member in the pose; one at no bend is the catalog's part as drawn.
function posed(part: CatalogPart, pose: Pose): CatalogPart {
  if ("extension" in pose) return partAt(part, pose.extension);
  return pose.bend.some((v) => v !== 0) ? partBent(part, pose.bend) : part;
}

// The parts with bodies, those together whose pieces differ by the inner ones alone, by id.
function families(catalog: CatalogPart[]): CatalogPart[][] {
  const by = new Map<string, CatalogPart[]>();
  for (const part of catalog.filter((p) => p.bodies).sort((a, b) => a.id.localeCompare(b.id))) {
    const key = JSON.stringify(part.bodies!.map((b) => b.pieces.filter((p) => !p.inner).map((p) => [p.file, p.rotation, p.position])));
    by.set(key, [...(by.get(key) ?? []), part]);
  }
  return [...by.values()];
}

// The lines of one body when `line` is its piece `head`, every other piece at its place; null when one is missing. An actuator's input may be turned about its axis.
function bodyLines(part: CatalogPart, pieces: Piece[], head: Piece, line: LdrawRef, free: LdrawRef[]): LdrawRef[] | null {
  const at = frameBy(line, head);
  const lines = [line];
  for (const piece of pieces) {
    if (piece === head) continue;
    const input = inputAxis(part, piece);
    const found = free.find((r) => {
      if (lines.includes(r) || !names(r, piece) || length(subVec(r.position, compose(at, piece).position)) > PLACE) return false;
      const turned = seenFrom(at, frameBy(r, piece)).rotation;
      return (input ? tiltOf(turned, input) : turnOf(turned)) <= TURN;
    });
    if (!found) return null;
    lines.push(found);
  }
  return lines;
}

// The axis an actuator's input turns about when this piece bears it, or null.
function inputAxis(part: CatalogPart, piece: Piece): Vec3 | null {
  const input = part.connectors.find((c) => c.name === part.actuator?.input);
  return input?.source === `${piece.file}.dat` ? input.axis : null;
}

// The lines that name the part's inner pieces, scaled or not, each at its place; a spring's coil may stand anywhere its rod's travel moves it.
function innerLines(part: CatalogPart, at: Placement, free: LdrawRef[]): LdrawRef[] {
  const { axis, travel } = part.slide ?? { axis: [0, 0, 0] as Vec3, travel: 0 };
  return part.bodies!.flatMap((b) => b.pieces).filter((p) => p.inner).flatMap((piece) => free.find((r) => {
    if (number(ldrawId(r.file)) !== number(piece.file)) return false;
    const moved = subVec(mulVec(transpose(at.rotation), subVec(r.position, at.position)), piece.position);
    const along = Math.min(0, Math.max(-travel, dot(moved, axis)));
    return length(subVec(moved, scaleVec(axis, along))) <= INNER;
  }) ?? []);
}

// The jointed parts among a section's part lines, each found once per set of its pieces and in the colour of the line that gives its frame, and the lines left over. Of a family, the member whose inner piece is named is taken, else the first.
export function gatherJointed(refs: LdrawRef[], catalog: CatalogPart[]): { parts: MappedPart[]; rest: LdrawRef[] } {
  const used = new Set<LdrawRef>();
  const parts: MappedPart[] = [];
  for (const family of families(catalog)) {
    const [part] = family;
    const [fixed, moving] = part.bodies!.map((b) => b.pieces.filter((p) => !p.inner));
    const [base, far] = [fixed.find((p) => !inputAxis(part, p))!, moving[0]];
    const fitOf = FITS[part.joint!.kind]!;
    const whole = refs.filter((r) => !r.fault && !used.has(r));
    const found: { fit: Fit; lines: LdrawRef[] }[] = [];
    for (const line of whole.filter((r) => names(r, base))) {
      const own = bodyLines(part, fixed, base, line, whole);
      if (!own) continue;
      const others = whole.filter((r) => !own.includes(r));
      for (const other of others.filter((r) => names(r, far))) {
        const fit = fitOf(part, frameBy(line, base), other, far);
        const theirs = fit && bodyLines(part, moving, far, other, others);
        if (theirs) found.push({ fit, lines: [...own, ...theirs] });
      }
    }
    const rank = (f: Fit): number => Math.round(f.twist / TIE);
    for (const { fit, lines } of found.sort((a, b) => rank(a.fit) - rank(b.fit))) {
      if (lines.some((r) => used.has(r))) continue;
      const free = refs.filter((r) => !used.has(r));
      const member = family.find((p) => innerLines(p, fit.at, free).length > 0);
      const all = [...lines, ...(member ? innerLines(member, fit.at, free) : [])];
      all.forEach((r) => used.add(r));
      parts.push({
        part: posed(member ?? part, fit.pose), refs: all.sort((a, b) => a.line - b.line), at: { ...fit.at, color: lines[0].color },
        ...(family.length > 1 && !member ? { assumed: true as const } : {}),
      });
    }
  }
  return { parts, rest: refs.filter((r) => !used.has(r)) };
}
