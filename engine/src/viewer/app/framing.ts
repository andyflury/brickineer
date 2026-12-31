// The camera that frames a model, as pure functions. Display coordinates, Y up.
import { Box3, Matrix4, Vector3 } from "three";
import type { Instance, ViewerData } from "../types.ts";
import type { DecodedShape } from "./decode.ts";

export const FOV = 28; // vertical, degrees
export const HERO_VIEW = new Vector3(1, 0.8, 1); // towards the camera
export const STILL_ASPECT = 4 / 3;
export const STILL_SIZE: [number, number] = [1600, 1200];
const MIN_RADIUS = 20; // LDU
const MARGIN = 1.08;
const CORNER_MARGIN = 0.95; // share of the half frame the farthest corner reaches
const CENTRING = 4; // rounds of centring the corners' projection

// An instance's placement in LDraw coordinates.
export const instanceMatrix = (p: Instance): Matrix4 => {
  const r = p.rotation;
  const t = p.position;
  return new Matrix4().set(r[0], r[1], r[2], t[0], r[3], r[4], r[5], t[1], r[6], r[7], r[8], t[2], 0, 0, 0, 1);
};

// LDraw has Y and Z opposite to display coordinates.
const FLIP = new Matrix4().makeRotationX(Math.PI);

// The box of instances and strands as built, in display coordinates.
export function modelBox(data: Pick<ViewerData, "instances" | "strands">, shapes: DecodedShape[], instances: number[], strands: number[] = []): Box3 {
  const box = new Box3();
  const part = new Box3();
  for (const i of instances) {
    part.copy(shapes[data.instances[i].shape].box).applyMatrix4(new Matrix4().multiplyMatrices(FLIP, instanceMatrix(data.instances[i])));
    box.union(part);
  }
  for (const s of strands) for (const p of data.strands[s].points) box.expandByPoint(new Vector3(...p).applyMatrix4(FLIP));
  return box;
}

export interface Framing {
  position: Vector3;
  target: Vector3;
  near: number;
  far: number;
  distance: number;
}

// How a box is fitted: "sphere" keeps its bounding sphere in view from any direction, for a camera the user orbits; "corners" fits its eight corners as seen from the view, centred, for a fixed camera.
export type Fit = "sphere" | "corners";

// The camera that shows the whole box from `view` at a width/height aspect, through a vertical field of view of `fovY` degrees.
export function framing(box: Box3, view: Vector3, aspect: number, fit: Fit = "sphere", fovY = FOV): Framing {
  const target = box.getCenter(new Vector3());
  const back = view.clone().normalize();
  const tanY = Math.tan((fovY * Math.PI) / 360);
  if (fit === "sphere") {
    const radius = Math.max(box.getSize(new Vector3()).length() / 2, MIN_RADIUS);
    const distance = (radius * MARGIN) / Math.sin(Math.atan(Math.min(tanY, tanY * aspect)));
    return { position: target.clone().addScaledVector(back, distance), target, near: distance / 50, far: distance * 10, distance };
  }
  const { right, up } = viewBasis(back);
  const corners = boxCorners(box);
  const limits = [tanY * aspect * CORNER_MARGIN, tanY * CORNER_MARGIN];
  // Centres the corners' projected extent, fitting again from there, a few times over.
  let distance = fittedDistance(corners, target, back, limits);
  for (let k = 0; k < CENTRING; k += 1) {
    const eye = target.clone().addScaledVector(back, distance);
    const across = (axis: Vector3, limit: number): number => {
      const seen = corners.map((c) => {
        const r = c.clone().sub(eye);
        return r.dot(axis) / (-r.dot(back) * limit);
      });
      return ((Math.max(...seen) + Math.min(...seen)) / 2) * limit * distance;
    };
    target.addScaledVector(right, across(right, limits[0])).addScaledVector(up, across(up, limits[1]));
    distance = fittedDistance(corners, target, back, limits);
  }
  return aimed(corners, target, back, distance);
}

// The camera's right and up for a view direction `back`, towards the camera.
function viewBasis(back: Vector3): { right: Vector3; up: Vector3 } {
  const right = new Vector3(0, 1, 0).cross(back);
  if (right.lengthSq() < 1e-12) right.set(1, 0, 0);
  right.normalize();
  return { right, up: back.clone().cross(right) };
}

// The eight corners of a box.
export const boxCorners = (box: Box3): Vector3[] => [0, 1, 2, 3, 4, 5, 6, 7].map((k) => new Vector3(k & 1 ? box.max.x : box.min.x, k & 2 ? box.max.y : box.min.y, k & 4 ? box.max.z : box.min.z));

// The distance along `back` from `target` at which every corner lies within the limits, the tangents of the half frame across and up.
function fittedDistance(corners: Vector3[], target: Vector3, back: Vector3, limits: number[]): number {
  const { right, up } = viewBasis(back);
  return Math.max(MIN_RADIUS, ...corners.flatMap((c) => {
    const r = c.clone().sub(target);
    return [r.dot(back) + Math.abs(r.dot(right)) / limits[0], r.dot(back) + Math.abs(r.dot(up)) / limits[1]];
  }));
}

// The framing from `distance` along `back`, aimed at `target`, its near plane before the nearest corner.
function aimed(corners: Vector3[], target: Vector3, back: Vector3, distance: number): Framing {
  const near = Math.max(1, distance - Math.max(...corners.map((c) => c.clone().sub(target).dot(back)))) / 2;
  return { position: target.clone().addScaledVector(back, distance), target, near, far: distance * 10, distance };
}

// The corners of each instance's box and the points of each strand, as built, in display coordinates.
export function modelPoints(data: Pick<ViewerData, "instances" | "strands">, shapes: DecodedShape[], instances: number[], strands: number[] = []): Vector3[] {
  const part = new Box3();
  return [
    ...instances.flatMap((i) => boxCorners(part.copy(shapes[data.instances[i].shape].box).applyMatrix4(new Matrix4().multiplyMatrices(FLIP, instanceMatrix(data.instances[i]))))),
    ...strands.flatMap((s) => data.strands[s].points.map((p) => new Vector3(...p).applyMatrix4(FLIP))),
  ];
}

// The camera aimed at `centre` from `view` at which every one of `points` lies within CORNER_MARGIN of the half frame, so whatever lies at `centre` stands in the middle of the frame.
export function centredOn(points: Vector3[], centre: Vector3, view: Vector3, aspect: number, fovY = FOV): Framing {
  const back = view.clone().normalize();
  const tanY = Math.tan((fovY * Math.PI) / 360);
  const target = centre.clone();
  return aimed(points, target, back, fittedDistance(points, target, back, [tanY * aspect * CORNER_MARGIN, tanY * CORNER_MARGIN]));
}

// Whether every one of `points` lies within the frame of a camera at `position` aimed at `target`, at a width/height aspect and a vertical field of view of `fovY` degrees.
export function inFrame(points: Vector3[], { position, target }: { position: Vector3; target: Vector3 }, aspect: number, fovY = FOV): boolean {
  const back = position.clone().sub(target).normalize();
  const { right, up } = viewBasis(back);
  const tanY = Math.tan((fovY * Math.PI) / 360);
  return points.every((p) => {
    const r = p.clone().sub(position);
    const depth = -r.dot(back);
    return depth > 0 && Math.abs(r.dot(right)) <= tanY * aspect * depth && Math.abs(r.dot(up)) <= tanY * depth;
  });
}

// The direction the finished model is shown from: the model's own view, else HERO_VIEW.
export const heroView = (data: Pick<ViewerData, "heroView">): Vector3 => (data.heroView === null ? HERO_VIEW.clone() : new Vector3(...data.heroView));

// The whole built model, strands included.
export const heroBox = (data: Pick<ViewerData, "instances" | "strands">, shapes: DecodedShape[]): Box3 => modelBox(data, shapes, data.instances.map((_, i) => i), data.strands.map((_, i) => i));

// The hero camera: the whole built model from heroView at STILL_ASPECT, its corners fitted.
export const heroCamera = (data: Pick<ViewerData, "instances" | "strands" | "heroView">, shapes: DecodedShape[]): Framing => framing(heroBox(data, shapes), heroView(data), STILL_ASPECT, "corners");

// The unit direction of an azimuth and elevation in degrees, display coordinates.
export function directionOf(azimuth: number, elevation: number): Vector3 {
  const [a, e] = [azimuth, elevation].map((d) => (d * Math.PI) / 180);
  return new Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
}
