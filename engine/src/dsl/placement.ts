// Where a part or a submodel stands: its rotation, then its position, in LDU.
import { addVec, mulMat, mulVec } from "../math.ts";
import type { Mat3, Vec3 } from "../math.ts";

export interface Placement {
  rotation: Mat3;
  position: Vec3;
}

export function worldPoint(p: Placement, v: Vec3): Vec3 {
  return addVec(mulVec(p.rotation, v), p.position);
}

export function compose(outer: Placement, inner: Placement): Placement {
  return { rotation: mulMat(outer.rotation, inner.rotation), position: worldPoint(outer, inner.position) };
}
