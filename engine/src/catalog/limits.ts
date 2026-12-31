// What a motor can put on a shaft, and where a cable leaves a part or plugs into one.
import { kit } from "../kit.ts";
import { knownIfAny, sourceOf } from "../knowledge/load.ts";
import { addVec, mulVec, scaleVec, unit } from "../math.ts";
import type { Vec3 } from "../math.ts";
import { forEachTriangle } from "./geometry.ts";
import type { SubfileRef } from "./ldraw.ts";
import { partLibrary } from "./load.ts";
import { piecesOf } from "./pieces.ts";
import type { CatalogPart, Piece } from "./types.ts";
import { boundsOf } from "./voxels.ts";

// The torque a part gives way at.
export interface LoadLimit {
  ncm: number | null; // N·cm, the lowest its sources give; null: nobody measured this part
  gives: string; // what happens there, or for a part nobody measured the nearest one that was
  source: string;
}

const SOCKET_REACH = 8; // LDU a socket may lie outside the box of its part's solid; the plug at the end of a cable lies farther

const stallTorque = (motor: CatalogPart): string => `motor-${motor.id}-stall-torque`;

// The most a motor puts on its output when it is held fast, N·cm; null while nobody has measured it, and the catalog's stall torque is then only what it surely gives.
export function stallMost(motor: CatalogPart): number | null {
  const torque = knownIfAny(stallTorque(motor));
  return torque?.bases.includes("measured") ? torque.high : null;
}

export const stallMostSource = (motor: CatalogPart): string => sourceOf(stallTorque(motor), "high");

// The catalog's stall torque of a motor for which stallMost is null, in words.
export const sureText = (ncm: number): string => `surely gives ${ncm} N·cm, its stall torque not measured`;

// The line that draws a part's cable, and the piece of the part it stands in; null for a part without one.
function drawnCable(part: CatalogPart): { piece: Piece; cable: SubfileRef } | null {
  if (!part.flexible) return null;
  for (const piece of piecesOf(part)) {
    const cable = partLibrary().read(`${piece.file}.dat`)?.refs.find((r) => r.file === part.flexible![0]);
    if (cable) return { piece, cable };
  }
  return null;
}

// Where a part's cable leaves it, LDU in the part's frame, and the cable's free length; null for a part without one.
export function cableOf(part: CatalogPart): { exit: Vec3; cm: number | null } | null {
  const drawn = drawnCable(part);
  return drawn && { exit: addVec(mulVec(drawn.piece.rotation, drawn.cable.pos), drawn.piece.position), cm: knownIfAny(`cable-${part.id}-length`)?.low ?? null };
}

export interface Ribbon {
  start: Vec3; // LDU in the part's frame
  way: Vec3; // of length 1
  thick: number; // LDU
  wide: number;
}

// Where the ribbon of a part's cable is drawn to come out of the part's body, the way it leads there, and its section; null for a part without one. It may begin about a stud from the place `cableOf` gives.
export function ribbonOf(part: CatalogPart): Ribbon | null {
  const { ribbon } = kit().parts.cable;
  const drawn = drawnCable(part);
  const slice = drawn && partLibrary().read(drawn.cable.file)?.refs.find((r) => r.file === ribbon);
  if (!drawn || !slice) return null;
  const { piece, cable } = drawn;
  const along = mulVec(slice.mat, [0, 1, 0]);
  const reach = [0, 0];
  forEachTriangle(partLibrary(), ribbon, (...corners) => corners.slice(0, 3).forEach((c) => [0, 2].forEach((axis, i) => (reach[i] = Math.max(reach[i], Math.abs((c as Vec3)[axis]))))));
  return {
    start: addVec(mulVec(piece.rotation, addVec(mulVec(cable.mat, addVec(slice.pos, along)), cable.pos)), piece.position),
    way: unit(scaleVec(mulVec(piece.rotation, mulVec(cable.mat, along)), -1)),
    thick: 2 * Math.min(...reach), wide: 2 * Math.max(...reach),
  };
}

// The sockets for a cable's plug on a part's body, LDU in the part's frame.
export function socketsOf(part: CatalogPart): Vec3[] {
  const sockets = part.connectors.filter((c) => c.type === "generic" && c.group === kit().parts.cable.socket && c.gender === "F");
  if (sockets.length === 0) return [];
  const { min, max } = boundsOf(part);
  return sockets.filter((c) => Math.hypot(...c.mid.map((v, i) => Math.max(min[i] - v, 0, v - max[i]))) <= SOCKET_REACH).map((c) => c.mid);
}
