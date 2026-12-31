import { test } from "node:test";
import assert from "node:assert/strict";
import { getPart, loadCatalog } from "../../engine/src/catalog/load.ts";
import { partLimits } from "../../engine/src/checks/inventory.ts";
import { partHoles } from "../../engine/src/geometry/holes.ts";
import type { HolePoint } from "../../engine/src/geometry/holes.ts";
import { parseSegments, solveLoop } from "../../engine/src/geometry/loop.ts";
import { findPattern, findSummary, parsePattern } from "../../engine/src/geometry/pattern.ts";

const near = (a: number, b: number, eps = 0.01): void => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);
const find = (spec: string) => findPattern(parsePattern(spec), loadCatalog().values(), partLimits());
const loop = (spec: string) => solveLoop(parseSegments(spec));
const units = (h: HolePoint): number[] => h.at.map((v) => v / 20); // a hole is 20 LDU from the next
const sweep = (a: number, b: number): number => ((b - a) % 360 + 360) % 360;

test("holes of a 1 x 10 Technic brick lie on one line across z, a hole apart", () => {
  const [g, ...rest] = partHoles(getPart("2730"));
  assert.deepEqual(g.axis, [0, 0, 1]);
  assert.deepEqual(g.plane, ["x", "y"]);
  assert.deepEqual(g.holes.filter((h) => h.type === "pin-hole").map(units), [-4, -3, -2, -1, 0, 1, 2, 3, 4].map((x) => [x, 0.5]));
  assert.equal(rest.length, 0);
});

test("the 40-tooth gear has five axle holes and twelve pin holes on half-hole offsets", () => {
  const [g] = partHoles(getPart("3649"));
  const at = (type: string): string[] => g.holes.filter((h) => h.type === type).map((h) => units(h).join(","));
  assert.deepEqual(at("axle-hole").sort(), ["-1,0", "0,-1", "0,0", "0,1", "1,0"]);
  assert.deepEqual(at("pin-hole").sort(), ["-0.5,-0.5", "-0.5,-1.5", "-0.5,0.5", "-0.5,1.5", "-1.5,-0.5", "-1.5,0.5", "0.5,-0.5", "0.5,-1.5", "0.5,0.5", "0.5,1.5", "1.5,-0.5", "1.5,0.5"]);
});

test("the 4185 pulley's pin holes are off the lattice and keep their LDU", () => {
  const [g] = partHoles(getPart("4185"));
  assert.deepEqual(g.holes.find((h) => h.name === "hole5")!.at, [17.321, 10]);
});

test("four pin holes round an axle hole: the 40-tooth gear at two radii and the x187, not the pulley", () => {
  const matches = find("ring 4 holes=pin centre=axle");
  const parts = matches.map((m) => m.part);
  assert.ok(parts.includes("3649") && parts.includes("x187"));
  assert.ok(!parts.includes("4185"));
  const gear = matches.find((m) => m.part === "3649")!;
  const radii = new Set(gear.examples.filter((e) => e.origin[0] === 0 && e.origin[1] === 0).map((e) => e.radius));
  assert.deepEqual([...radii].sort(), [0.707, 1.581]);
  for (const m of matches) assert.ok(m.limit <= m.owned);
});

test("six pin holes on radius 1 round an axle hole find the 4185 pulley", () => {
  const parts = find("ring 6 r1 holes=pin centre=axle").map((m) => m.part);
  assert.ok(parts.includes("4185"));
  assert.ok(!parts.includes("3649"));
});

test("a hub pattern, two pin holes beside each side of the axle, is the 40-tooth gear", () => {
  const spec = "points 0,0:axle 1.5,0.5:pin 1.5,-0.5:pin -1.5,0.5:pin -1.5,-0.5:pin 0.5,1.5:pin -0.5,1.5:pin 0.5,-1.5:pin -0.5,-1.5:pin";
  const matches = find(spec);
  assert.deepEqual(matches.map((m) => m.part), ["3649"]);
  assert.equal(matches[0].examples[0].holes[0], "axlehole2");
  assert.deepEqual(findSummary(parsePattern(spec), matches).split("\n"), [
    `pattern "${spec}": 1 matches, 1 usable from the inventory`,
    "  3649 Technic Gear 40 Tooth: owned 7, limit 7; axis (0, 0, 1), 1 placement",
    "    axlehole2 hole0 hole1 hole10 hole11 hole2 hole6 hole5 hole9  origin (0, 0) rotated 180",
  ]);
});

test("a square of pin holes and a mirrored point set match under rotation and mirroring", () => {
  const gear = find("square 1 holes=pin").find((m) => m.part === "3649")!;
  assert.equal(gear.placements, 5);
  const bent = find("points 0,0 1,0 1,1 holes=pin").map((m) => m.part);
  assert.ok(bent.includes("3649"));
});

test("pattern and segment specs reject bad input with the expected form", () => {
  assert.throws(() => parsePattern("ring 4 1.5"), /r<holes>/);
  assert.throws(() => parsePattern("hexagon 2"), /square, rect, ring or points/);
  assert.throws(() => parsePattern("points 0,0 holes=bolt"), /pin, axle or any/);
  assert.throws(() => parseSegments("regular 8"), /regular takes/);
  for (const size of ["0", "-5", "r0", "r-3"]) assert.throws(() => parseSegments(`regular 8 ${size}`), new RegExp(`^Error: segments: a ring's length or radius is positive, got "${size}"$`));
  assert.throws(() => parseSegments("3 4 0"), /a beam length is positive/);
  assert.throws(() => parseSegments("3 4 x"), /^Error: segments: a beam length must be a number, got "x"$/);
  assert.throws(() => parseSegments("3 4 5 at=1"), /^Error: segments: at= is x,y in holes, got "1"$/);
  assert.throws(() => parseSegments("3 4 5 holes=pin"), /^Error: segments: unknown option holes=$/);
  assert.throws(() => parsePattern("square 2 tol=wide"), /^Error: pattern: tol= must be a number, got "wide"$/);
  assert.throws(() => parsePattern("square 2 at=1,1"), /^Error: pattern: unknown option at=$/);
  assert.deepEqual(parsePattern("square 2 center=axle"), { ...parsePattern("square 2 centre=axle"), spec: "square 2 center=axle" });
});

test("a square of fixed headings closes with right angles", () => {
  const r = loop("5@0 5@90 5@180 5@270");
  assert.equal(r.closes, true);
  assert.equal(r.residual, 0);
  assert.deepEqual(r.solutions[0].corners.map((c) => c.at), [[0, 0], [5, 0], [5, 5], [0, 5]]);
  assert.ok(r.solutions[0].corners.every((c) => c.angle === 90));
});

test("a 3-4-5 triangle closes with a right angle; four free beams flex", () => {
  const r = loop("3 4 5");
  assert.equal(r.closes, true);
  assert.equal(r.gauge, true);
  assert.equal(r.solutions.length, 2);
  assert.deepEqual(r.solutions[0].corners.map((c) => c.angle), [53.13, 90, 36.87]);
  const flex = loop("5 5 5 5");
  assert.equal(flex.freedom, 1);
  assert.equal(flex.solutions.length, 0);
  const short = loop("1 1 5");
  assert.equal(short.closes, false);
  near(short.residual, 60);
});

test("one free beam between two given headings takes the heading that closes the loop, and one too long misses by the rest", () => {
  const fits = loop("12@0 5@90 13");
  assert.deepEqual([fits.closes, fits.residual, fits.freedom, fits.solutions.map((s) => s.headings)], [true, 0, 0, [[0, 90, -157.38]]]);
  const long = loop("12@0 5@90 14");
  assert.deepEqual([long.closes, long.residual], [false, 20]);
});

test("a regular octagon closes for any spacing and takes the whole spacing nearest a radius", () => {
  const r = loop("regular 8 10");
  assert.equal(r.closes, true);
  assert.ok(r.solutions[0].corners.every((c) => c.angle === 135 && Math.abs(c.r - 261.31) < 0.01));
  for (const [radius, spacing] of [[13.066, 10], [13.6, 10], [14, 11], [0.1, 1]]) assert.deepEqual(loop(`regular 8 r${radius}`).solutions, loop(`regular 8 ${spacing}`).solutions, `radius ${radius}`);
  const explicit = loop([0, 45, 90, 135, 180, 225, 270, 315].map((h) => `10@${h}`).join(" "));
  assert.equal(explicit.closes, true);
});

test("spokes of 14 holes from the 40-tooth gear's pin holes end 77.3 and 102.7 degrees apart", () => {
  const [g] = partHoles(getPart("3649"));
  const hole = (name: string): number[] => units(g.holes.find((h) => h.name === name)!);
  // Up spoke from hole11 along -v, right spoke from hole2 along +u, down spoke from hole0 along +v; rim beams of 9 and 12 between tips.
  const [ux, uy] = hole("hole11");
  const [rx, ry] = hole("hole2");
  const [dx, dy] = hole("hole0");
  const upRight = loop(`14@-90 9 9 14@180 ${ux - rx},${uy - ry} at=${ux},${uy} centre=0,0`);
  const rightDown = loop(`14@0 12 12 14@-90 ${rx - dx},${ry - dy} at=${rx},${ry} centre=0,0`);
  assert.equal(upRight.closes, true);
  assert.equal(rightDown.closes, true);
  const [, up, , right] = upRight.solutions[1].corners;
  const [, right2, , down] = rightDown.solutions[1].corners;
  near(up.r, 271.66);
  near(sweep(up.theta, right.theta), 77.32);
  near(sweep(right2.theta, down.theta), 102.68);
  near(upRight.solutions[1].corners[2].r, 272.13);
  near(rightDown.solutions[1].corners[2].r, 281.96);
});
