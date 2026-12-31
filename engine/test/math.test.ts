import { test } from "node:test";
import assert from "node:assert/strict";
import { cross, det, dot, frameOf, mulMat, mulVec, rotationAbout, transpose, unit } from "../src/math.ts";
import type { Mat3, Vec3 } from "../src/math.ts";

const close = (a: readonly number[], b: readonly number[], eps = 1e-9): void => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < eps, `${a} vs ${b}`));

test("rotationAbout is right-handed", () => {
  close(mulVec(rotationAbout([0, 0, 1], 90), [1, 0, 0]), [0, 1, 0]);
  close(mulVec(rotationAbout([1, 0, 0], 90), [0, 1, 0]), [0, 0, 1]);
});

test("rotationAbout is proper and fixes its axis", () => {
  const axis = unit([1, 2, -3]);
  const r = rotationAbout(axis, 37);
  close(mulVec(r, axis), axis);
  assert.ok(Math.abs(det(r) - 1) < 1e-9);
});

test("frameOf is right-handed and orthonormal for skewed input", () => {
  const f: Mat3 = frameOf(unit([0, -0.7071, 0.7071]), [1, 0.3, 0]);
  assert.ok(Math.abs(det(f) - 1) < 1e-9);
  close(mulMat(f, transpose(f)), [1, 0, 0, 0, 1, 0, 0, 0, 1]);
  const x: Vec3 = [f[0], f[3], f[6]];
  const y: Vec3 = [f[1], f[4], f[7]];
  const z: Vec3 = [f[2], f[5], f[8]];
  assert.ok(Math.abs(dot(x, y)) < 1e-9);
  close(cross(x, y), z);
});
