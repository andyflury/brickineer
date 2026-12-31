// Vector and rotation maths. Mat3 is row-major, as in LDraw type 1 lines.
export type Vec3 = [number, number, number];
export type Mat3 = [number, number, number, number, number, number, number, number, number];

export const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export const ZERO: Vec3 = [0, 0, 0];

export const LDU_MM = 0.4;

export const PARALLEL = 0.999; // cosine between two directions above which they count as one line

export const MAIN_DIRECTIONS: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [-1, 0, 0], [0, -1, 0], [0, 0, -1]];

export const mulMat = (a: Mat3, b: Mat3): Mat3 => [
  a[0] * b[0] + a[1] * b[3] + a[2] * b[6], a[0] * b[1] + a[1] * b[4] + a[2] * b[7], a[0] * b[2] + a[1] * b[5] + a[2] * b[8],
  a[3] * b[0] + a[4] * b[3] + a[5] * b[6], a[3] * b[1] + a[4] * b[4] + a[5] * b[7], a[3] * b[2] + a[4] * b[5] + a[5] * b[8],
  a[6] * b[0] + a[7] * b[3] + a[8] * b[6], a[6] * b[1] + a[7] * b[4] + a[8] * b[7], a[6] * b[2] + a[7] * b[5] + a[8] * b[8],
];
export const mulVec = (m: Mat3, v: Vec3): Vec3 => [
  m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
  m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
  m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
];
export const addVec = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const subVec = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scaleVec = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const length = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
export const unit = (a: Vec3): Vec3 => scaleVec(a, 1 / length(a));
export const transpose = (m: Mat3): Mat3 => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
export const det = (m: Mat3): number =>
  m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);

// The exact rotation of a matrix written with few decimals: its columns made perpendicular in order and divided by their length. An exact rotation comes back unchanged.
export function orthonormal(m: Mat3): Mat3 {
  const over = (v: Vec3): Vec3 => {
    const n = length(v);
    return [v[0] / n, v[1] / n, v[2] / n];
  };
  const x = over([m[0], m[3], m[6]]);
  const second: Vec3 = [m[1], m[4], m[7]];
  const y = over(subVec(second, scaleVec(x, dot(second, x))));
  const z = cross(x, y);
  return [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]].map((v) => v + 0) as Mat3; // + 0 turns -0 into 0
}

// Rodrigues rotation around a unit axis, right-handed in LDraw coordinates.
export function rotationAbout(axis: Vec3, degrees: number): Mat3 {
  const a = (degrees * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const t = 1 - c;
  const [x, y, z] = axis;
  return [
    t * x * x + c, t * x * y - s * z, t * x * z + s * y,
    t * x * y + s * z, t * y * y + c, t * y * z - s * x,
    t * x * z - s * y, t * y * z + s * x, t * z * z + c,
  ];
}

export interface RigidMove {
  rotation: Mat3;
  shift: Vec3; // moved point = rotation * point + shift
}

export const STILL: RigidMove = { rotation: IDENTITY, shift: [0, 0, 0] };
export const movePoint = (m: RigidMove, p: Vec3): Vec3 => addVec(mulVec(m.rotation, p), m.shift);

// A point moved `d` along an axis.
export const pointAlong = (p: Vec3, d: number, axis: Vec3): Vec3 => [p[0] + axis[0] * d, p[1] + axis[1] * d, p[2] + axis[2] * d];

// What of a vector is square to a unit axis.
export const across = (v: Vec3, axis: Vec3): Vec3 => subVec(v, scaleVec(axis, dot(v, axis)));

// How far a point stands along a unit axis from a point on it, and how far off it.
export function polar(p: Vec3, at: Vec3, axis: Vec3): [along: number, off: number] {
  const d = subVec(p, at);
  const along = dot(d, axis);
  return [along, length(subVec(d, scaleVec(axis, along)))];
}

// Two unit vectors square to an axis and to each other.
export function square(axis: Vec3): [Vec3, Vec3] {
  const e = unit(cross(axis, Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
  return [e, cross(axis, e)];
}

// The axis of a rotation times the sine of its angle.
export const sineAxis = (r: Mat3): Vec3 => [(r[7] - r[5]) / 2, (r[2] - r[6]) / 2, (r[3] - r[1]) / 2];

// Right-handed orthonormal frame with columns (ref, axis, ref x axis). Ref is made perpendicular to axis.
export function frameOf(axis: Vec3, ref: Vec3): Mat3 {
  const y = unit(axis);
  const x = unit(subVec(ref, scaleVec(y, dot(ref, y))));
  const z = cross(x, y);
  return [x[0], y[0], z[0], x[1], y[1], z[1], x[2], y[2], z[2]];
}

// x folded back and forth between low and high: x itself within them, mirrored at each end beyond.
export function bounce(x: number, low: number, high: number): number {
  const period = 2 * (high - low);
  const t = (((x - low) % period) + period) % period;
  return low + (t <= period / 2 ? t : period - t);
}
