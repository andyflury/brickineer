import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { coreOf } from "../../engine/src/catalog/geometry.ts";
import { getPart } from "../../engine/src/catalog/load.ts";
import { addVec, cross, LDU_MM, scaleVec, unit } from "../../engine/src/math.ts";
import type { Vec3 } from "../../engine/src/math.ts";
import { APP, SHAPES } from "../../engine/src/paths.ts";
import { linesOf, partdownOf } from "../../engine/src/play/partdown.ts";
import { drawingOf, drawingsFolder } from "../../engine/src/play/shape/drawing.ts";
import { SHAPE_RULES, shapeName, shapeOf, teethOf } from "../../engine/src/play/shape/kept.ts";
import { fit, loops } from "../../engine/src/play/shape/outline.ts";
import type { Circle, Curves, Line, P2 } from "../../engine/src/play/shape/outline.ts";
import { fillsAt, LONGEST, parted } from "../../engine/src/play/shape/slabs.ts";
import type { Region, Slab } from "../../engine/src/play/shape/slabs.ts";
import { cellFor, meshOfBody, solidGrid } from "../../engine/src/play/shape/solid.ts";
import type { BodyMesh } from "../../engine/src/play/shape/solid.ts";
import { filesUnder } from "../../test/fixtures/ldraw.ts";
import { inPart, readPart } from "../../test/fixtures/partdown-reader.ts";
import type { Box, ReadPart } from "../../test/fixtures/partdown-reader.ts";
import { NO_GEOMETRY } from "../../test/fixtures/workspace.ts";

const SKIP = { skip: NO_GEOMETRY };
const RED = 4;

// The lines of a drawing as the file of a part, read back.
const read = (lines: string[]): ReadPart => readPart("drawn", new Map([["drawn.part.txt", ["partdown 2", 'part "Drawn" {', '  color "#c91a09"', ...lines, "}", ""].join("\n")]]));
const textOf = (id: string, body = 0): string => linesOf(getPart(id), body, RED).lines.join("\n");
const drawn = (id: string, body = 0): ReadPart => read(linesOf(getPart(id), body, RED).lines);

// LDraw coordinates in LDU as a design has them: mm with z up.
const place = ([x, y, z]: Vec3): Vec3 => [x * LDU_MM, z * LDU_MM, -y * LDU_MM];

// Whether a point lies in what the slabs build and cut in their order.
function solidOf(slabs: Slab[]): (p: Vec3) => boolean {
  const steps = slabs.map((s) => ({ cut: s.cut, fills: fillsAt(s) }));
  return (p) => steps.reduce((solid, s) => (solid === s.cut && s.fills(p) ? !s.cut : solid), false);
}

// The same points in a box for every run.
function points({ min, max }: { min: Vec3; max: Vec3 }, n: number): Vec3[] {
  let state = 12;
  const next = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  return Array.from({ length: n }, () => min.map((lo, i) => lo + next() * (max[i] - lo)) as Vec3);
}

// The share of the points in either solid that lie in one only.
function apart(at: Vec3[], a: (p: Vec3) => boolean, b: (p: Vec3) => boolean): number {
  const [both, one] = at.reduce(([n, m], p) => {
    const [x, y] = [a(p), b(p)];
    return [n + Number(x || y), m + Number(x !== y)];
  }, [0, 0]);
  return one / both;
}

test("a part's text reads back as its slabs", SKIP, () => {
  const same = (what: string, slabs: Slab[], text: ReadPart, box: { min: Vec3; max: Vec3 }): void => {
    const share = apart(points(box, 20_000), solidOf(slabs), (p) => inPart(text, place(p)));
    assert.ok(share <= 0.015, `${what}: ${(100 * share).toFixed(2)}% of the volume differs`);
  };
  const parts: [string, number][] = [["3795", 0], ["3941", 0], ["99773", 0], ["9244c01", 0], ["9244c01", 1], ["3647", 0], ["32278", 0], ["6589", 0]];
  for (const [id, body] of parts) same(`${id}, body ${body}`, shapeOf(getPart(id), body).slabs, drawn(id, body), meshOfBody(getPart(id), body));
  // Two half discs with their straight sides to each other: the same corners, but arcs to either side.
  const half = (at: number, ccw: boolean): Region => ({ outer: { t: "path", p: [[6, at], [-6, at]], arcs: [{ c: [0, at], r: 6, ccw }, null] }, holes: [] });
  const halves: Slab = { axis: 1, from: 0, to: 8, cut: false, regions: [half(0, false), half(4, true)], loft: null, colour: 16 };
  same("two arcs with the same ends", [halves], read(partdownOf([halves])), { min: [-6, 0, -6], max: [6, 8, 10] });
});

const DIFFERS: Record<string, number> = { 32278: 3.7, 3795: 3.2, 3701: 4.0, 3705: 1.7, 3713: 12.8, 3941: 8.5, 99773: 7.8, 3647: 16.1, 6259: 12, 6222: 12.6 }; // percent of the part's volume that is missing or too much

// What is missing from a solid and too much in it, in percent of the volume of the body's mesh.
function differs(mesh: BodyMesh, fills: (p: Vec3) => boolean): number {
  const { cell, origin, size, cells } = solidGrid(mesh, cellFor(mesh));
  let [solid, wrong] = [0, 0];
  for (const p of points(mesh, 40_000)) {
    const at = p.map((x, i) => Math.floor((x - origin[i]) / cell));
    const filled = cells[at[0] + size[0] * (at[1] + size[1] * at[2])] === 1;
    const middle = at.map((k, i) => origin[i] + (k + 0.5) * cell) as Vec3;
    if (filled) solid += 1;
    if (filled !== fills(middle)) wrong += 1;
  }
  return (100 * wrong) / solid;
}

test("a shape fills its part", SKIP, () => {
  for (const [id, percent] of Object.entries(DIFFERS)) {
    const share = differs(meshOfBody(getPart(id), 0), solidOf(shapeOf(getPart(id), 0).slabs));
    assert.ok(share <= percent + 1, `${id}: ${share.toFixed(1)}% is missing or too much, not ${percent}%`);
  }
});

// Fails at a point of the text in the core of a pin hole or axle hole of the body.
function holesAreOpen(id: string, body: number, text: ReadPart): void {
  for (const c of getPart(id).connectors) {
    if ((c.type !== "pin-hole" && c.type !== "axle-hole") || (c.body ?? 0) !== body) continue;
    const { radius, reach } = coreOf(c);
    const x = unit(cross(c.axis, Math.abs(c.axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
    const y = cross(c.axis, x);
    for (let along = -reach; along <= reach; along += 0.25) for (const r of [0.02, 0.5, 0.97]) for (let k = 0; k < 24; k += 1) {
      const turn = (Math.PI * (k + 0.3)) / 12; // between the planes in which slabs meet
      const p = addVec(addVec(c.mid, scaleVec(c.axis, along)), addVec(scaleVec(x, r * radius * Math.cos(turn)), scaleVec(y, r * radius * Math.sin(turn))));
      assert.ok(!inPart(text, place(p)), `${id}: ${c.name} is filled at ${p.map((v) => v.toFixed(2)).join(" ")}`);
    }
  }
}

test("every hole of a part is open", SKIP, () => {
  for (const [id, body] of [...Object.keys(DIFFERS).map((id): [string, number] => [id, 0]), ["9244c01", 0], ["9244c01", 1]] as const) holesAreOpen(id, body, drawn(id, body));
});

// Fails unless the text of one slab holds what the slab does.
function holdsSlab(id: string, slab: Slab, text: ReadPart): void {
  const [{ box: { min: [left, near, low], max: [right, far, high] } }] = text.features.values();
  const share = apart(points({ min: scaleVec([left, -high, near], 1 / LDU_MM), max: scaleVec([right, -low, far], 1 / LDU_MM) }, 20_000), solidOf([slab]), (p) => inPart(text, place(p)));
  assert.ok(share <= 0.015, `${id}: ${(100 * share).toFixed(2)}% of the volume differs`);
}

const CELL = 0.5; // LDU
const TOLERANCE = 0.66; // LDU

// What a slice draws, as the page reads it: the cells whose middle `fills` holds, fitted to the curves.
function sliced(fills: (x: number, y: number) => boolean, curves: Curves): { drawn: ReadPart; wrong: number } {
  const n = 160;
  const at = (k: number): number => (k - n / 2) * CELL;
  const cells = Uint8Array.from({ length: n * n }, (_, i) => Number(fills(at((i % n) + 0.5), at(Math.floor(i / n) + 0.5))));
  const [outer, ...more] = loops(cells, n, n).map((loop) => loop.map(([x, y]): P2 => [at(x), at(y)]));
  assert.deepEqual(more, [], "one outline");
  const drawn = read(partdownOf([{ axis: 1, from: 0, to: 8, cut: false, regions: [{ outer: fit(outer, curves, TOLERANCE, true), holes: [] }], loft: null, colour: 16 }]));
  const wrong = cells.reduce((sum, filled, i) => sum + Number((filled === 1) !== inPart(drawn, place([at((i % n) + 0.5), 4, at(Math.floor(i / n) + 0.5)]))), 0);
  return { drawn, wrong: wrong / cells.reduce((sum, x) => sum + x, 0) };
}

test("an outline that is nearly parted keeps the width of its neck", () => {
  const upright = (d: number): Line => ({ n: [1, 0], d });
  const level = (d: number): Line => ({ n: [0, 1], d });
  const round = (x: number, r: number): Circle => ({ c: [x, 0], r });
  const disc = (x: number, y: number, { c, r }: Circle): boolean => Math.hypot(x - c[0], y - c[1]) < r;
  const slices: Record<string, [(x: number, y: number) => boolean, Curves]> = {
    "two blocks and a disc between them": [(x, y) => (Math.abs(x) > 10 && Math.abs(x) < 30 && Math.abs(y) < 10) || disc(x, y, round(0, 9)) || (Math.abs(x) < 12 && y > -1 && y < 3.5), { circles: [round(0, 9)], lines: [-30, -10, 10, 30].map(upright).concat([-10, 10].map(level)) }],
    "a small disc beside a large one": [(x, y) => disc(x, y, round(0, 20)) || disc(x, y, round(27, 6)) || (x > 0 && x < 27 && Math.abs(y) < 1.5), { circles: [round(0, 20), round(27, 6)], lines: [] }],
    "a block a disc touches": [(x, y) => disc(x, y, round(0, 10)) || (x > 10 && x < 20 && Math.abs(y) < 15) || (x > 0 && x < 12 && Math.abs(y) < 0.5), { circles: [round(0, 10)], lines: [upright(10), upright(20), level(-15), level(15)] }],
  };
  for (const [what, [fills, curves]] of Object.entries(slices)) {
    const { drawn, wrong } = sliced(fills, curves);
    assert.deepEqual(drawn.touching, [], what);
    assert.ok(wrong < 0.03, `${what}: ${(100 * wrong).toFixed(1)}% of the cells differ`);
  }
});

const PINCHED = ["18948", "23443", "30602", "32069", "3676", "87618", "88930"]; // small parts with slices that are nearly parted

test("no outline touches itself", SKIP, () => {
  for (const id of PINCHED) assert.deepEqual(read(partdownOf(shapeOf(getPart(id), 0).slabs)).touching, [], id);
});

test("the reader finds an outline the page refused", () => {
  const refused = "path([-12, -4], line([-12, 4]), line([-9.6, 3.6]), line([-6.4, 3.6]), line([-4, 4]), line([-4, 0.06]), line([-3.6, 0]), arc([3.6, 0], through: [0, 3.6]), line([4, 0.06]), line([4, 4]), line([6.4, 3.6]), line([9.6, 3.6]), line([12, 4]), line([12, -4]), line([9.6, -3.6]), line([6.4, -3.6]), line([4, -4]), line([4, -0.06]), line([3.6, 0]), arc([-3.6, 0], through: [0, -3.6]), line([-4, -0.06]), line([-4, -4]), line([-6.4, -3.6]), line([-9.6, -3.6]))";
  assert.deepEqual(read([`  sketch s3 on xz(68.8) { o = ${refused} }`, "  a1 = extrude(s3, 6.04)"]).touching, ["s3"]);
});

test("a slab ends where another holds its round side", SKIP, () => {
  const half = (r: number, from: number, to: number, colour = 16): Slab => ({ axis: 1, from, to, cut: false, regions: [{ outer: { t: "path", p: [[40, 0], [-40, 0], [-r, 0], [r, 0]], arcs: [{ c: [0, 0], r: 40, ccw: true }, null, { c: [0, 0], r, ccw: false }, null] }, holes: [] }], loft: null, colour });
  const reach = (...slabs: Slab[]): number[][] => parted(slabs).map((x) => [x.from, x.to]);
  assert.deepEqual(reach(half(20, 88, 96), half(6, 88, 92)), [[92, 96], [88, 92]]);
  assert.deepEqual(reach(half(20, 88, 96), half(6, 92, 100)), [[88, 92], [92, 100]]);
  assert.deepEqual(reach(half(20, 88, 96), half(6, 80, 100)), [[80, 100]], "one held from end to end goes");
  assert.deepEqual(reach(half(20, 80, 100), half(6, 88, 92)), [[80, 100], [88, 92]], "one passed in its middle stays whole");
  assert.deepEqual(reach(half(20, 80, 100), half(6, 88, 92), half(6, 92, 100)), [[80, 88], [88, 92], [92, 100]], "until another cuts it back to there");
  assert.deepEqual(reach(half(20, 88, 96), half(6, 88, 92, 4)), [[88, 96], [88, 92]], "and so does one of another colour");
  // The two ends of the half cylinder the page could not build when they overlapped.
  const ends = shapeOf(getPart("6259"), 0).slabs.filter((x) => !x.cut && x.from >= 88).map((x) => [x.from, x.to]);
  assert.deepEqual(ends.sort((a, b) => a[0] - b[0]), [[88, 92], [92, 96]]);
});

test("no side of a loft closes between its ends", () => {
  const lofts = JSON.parse(readFileSync(join(APP, "test/fixtures/play/lofts.json"), "utf8")) as Record<string, { refused: string[]; slab: Slab }>; // the lines the page refused, and the slab they were written from
  assert.deepEqual(Object.keys(lofts), ["6589"]);
  for (const [id, { refused, slab }] of Object.entries(lofts)) {
    assert.throws(() => read(refused), /a loft of which a side closes between its ends/, id);
    const text = read(partdownOf([slab]));
    assert.deepEqual(text.touching, [], id);
    holdsSlab(id, slab, text);
  }
});

test("a shape that comes out too long is drawn more coarsely", SKIP, () => {
  const { length } = textOf("32019");
  assert.ok(length <= LONGEST, `${length} characters`);
  assert.equal(LONGEST, 12_000);
});

test("a thin, bent part is drawn", SKIP, () => {
  assert.ok(shapeOf(getPart("53451"), 0).slabs.length > 0);
});

test("a part of two colours has both", SKIP, () => {
  const part = getPart("4185c01");
  const built = shapeOf(part, 0).slabs.filter((s) => !s.cut);
  assert.deepEqual([...new Set(built.map((s) => s.colour))].sort(), [16, 256]);
  const { lines, main } = linesOf(part, 0, RED);
  const own = [...read(lines).features.values()].filter((f) => !f.cut).map((f) => f.colour);
  assert.ok(own.includes(null) && own.some((c) => c !== null), "the file's colour and one of its own");
  assert.ok(main === RED || main === 256);
});

test("a slab that adds nothing and a cut that meets nothing are left out", () => {
  const box = (at: number, half: number, from: number, to: number, cut = false): Slab => ({ axis: 1, from, to, cut, regions: [{ outer: { t: "rect", lo: [at - half, -half], hi: [at + half, half] }, holes: [] }], loft: null, colour: 16 });
  const large = box(0, 10, 0, 100);
  const hole = box(0, 2, 0, 100, true);
  const cap = box(0, 4, 0, 101);
  const lines = (slabs: Slab[]): number => partdownOf(slabs).filter((l) => / = (extrude|cut)\(/.test(l)).length;
  assert.deepEqual(partdownOf([large, box(0, 4, 20, 60), hole, box(30, 4, 0, 100, true)]), partdownOf([large, hole]));
  assert.equal(lines([large, hole]), 2);
  assert.equal(lines([large, cap, hole]), 3, "a slab that stands out by 1 LDU adds something");
});

const DRAWN: [string, number][] = [["58119c01", 0], ["58120c01", 0], ["58121c01", 0], ["58123c01", 0], ["61927c01", 0], ["61927c01", 1], ["64179", 0], ["99498c01", 0], ["99499c01", 0]];
const OFF = 0.2; // mm: how far a side of a drawing may lie from that of the mesh
const APART = 10; // percent of the volume that may be missing or too much
const SHELL: Record<string, number> = { "99499c01": 27 }; // the same for a part whose mesh is a shell with walls under 1 mm

// Fails unless the text ends where the box does on every side.
function fillsBox(what: string, text: ReadPart, { min, max }: Box): void {
  const built = [...text.features.values()].filter((f) => !f.cut);
  for (const [i, j, k] of [[0, 1, 2], [1, 2, 0], [2, 0, 1]]) for (const [side, out] of [[min, -1], [max, 1]] as const) {
    const past = Math.max(...built.map((f) => out * ((out < 0 ? f.box.min : f.box.max)[i] - side[i])));
    assert.ok(past <= OFF, `${what} stands ${past.toFixed(2)} mm out along ${"xyz"[i]}`);
    const p: Vec3 = [0, 0, 0];
    p[i] = side[i] - out * OFF;
    const steps = (a: number): number[] => Array.from({ length: Math.ceil((max[a] - min[a]) / 0.4) }, (_, n) => min[a] + 0.4 * (n + 0.5));
    const reached = steps(j).some((u) => steps(k).some((v) => {
      [p[j], p[k]] = [u, v];
      return inPart(text, p);
    }));
    assert.ok(reached, `${what} ends more than ${OFF} mm before ${side[i].toFixed(2)} along ${"xyz"[i]}`);
  }
}

// The pieces of a text that lie wholly in what is built before them, and the cuts that meet nothing of it.
function withoutEffect(text: ReadPart, { min, max }: Box): string[] {
  const features = [...text.features];
  return features.filter(([, f], n) => {
    const before: ReadPart = { ...text, features: new Map(features.slice(0, n)) };
    const lo = f.box.min.map((x, i) => Math.max(x, min[i] - OFF)) as Vec3;
    const hi = f.box.max.map((x, i) => Math.min(x, max[i] + OFF)) as Vec3;
    return !points({ min: lo, max: hi }, 100_000).some((p) => f.holds(p) && inPart(before, p) === f.cut);
  }).map(([name]) => name);
}

test("a drawing made by hand is its part", SKIP, () => {
  assert.deepEqual(readdirSync(drawingsFolder()).sort(), DRAWN.map(([id, body]) => `${id}${body ? `-${body}` : ""}.txt`).sort());
  for (const [id, body] of DRAWN) {
    const what = `${id}, body ${body}`;
    const lines = drawingOf(id, body)!;
    assert.deepEqual(linesOf(getPart(id), body, RED), { lines, main: RED }, `${what}: the drawing takes the place of the shape`);
    const { length } = lines.join("\n");
    assert.ok(length <= 3000, `${what}: ${length} characters`);
    const text = read(lines);
    assert.deepEqual(text.touching, [], `${what}: an outline touches itself`);
    const mesh = meshOfBody(getPart(id), body);
    const [a, b] = [place(mesh.min), place(mesh.max)];
    const box: Box = { min: [a[0], a[1], b[2]], max: [b[0], b[1], a[2]] };
    fillsBox(what, text, box);
    assert.deepEqual(withoutEffect(text, box), [], `${what}: without effect`);
    holesAreOpen(id, body, text);
    const share = differs(mesh, (p) => inPart(text, place(p)));
    assert.ok(share <= (SHELL[id] ?? APART), `${what}: ${share.toFixed(1)}% is missing or too much`);
  }
  assert.equal(drawingOf("3701", 0), null);
});

test("how shapes are made is recorded with its number", SKIP, () => {
  const digests = Object.fromEntries(["3701", "3647", "3941", "4185c01", "4592c02", "32019", "6222"].map((id) => [id, createHash("sha256").update(JSON.stringify(shapeOf(getPart(id), 0).slabs)).digest("hex")]));
  assert.deepEqual({ rules: SHAPE_RULES, digests }, {
    rules: 4,
    digests: {
      3701: "530f364761eb9f4bc43592818dd3dc6141e622d19c6dea83ccf358ea4dc5d2e8",
      3647: "edccda0d9ca2d2daaa6150a9e899348f5fd3d171bbe38a7a61b63fe19b6721ee",
      3941: "6153df946437277197415ebfc7f6c079374d59129cc61c9054c08c0d726f384e",
      "4185c01": "8b9ea26c6213d6b7773571a5e2536ce9b2d0d2e422814af7218d6d61d91d2dfa",
      "4592c02": "ce65624ee3b18172ceb9297bd13bd6e61a1f604a82fced2144bfdf228938cba4",
      32019: "24332202f415ab5ade737ebca886bc5d8527f76e33fdc013fc62f901e8f3a344",
      6222: "fd64fe1337b7f211e811e090e157d63a6253dd8eee11b742e2d2cd5ffef4cc85",
    },
  }, "the rules that make shapes give other slabs: raise SHAPE_RULES in engine/src/play/shape/kept.ts, so that no kept shape is read, and record its number and the new digests here");
});

test("a shape is found again, another mesh is another shape, and a damaged one is made again", SKIP, () => {
  assert.equal(SHAPES, join(process.env.CLAUDE_PLUGIN_DATA!, "data/shapes"), "the tests keep shapes in a data folder of their own");
  const part = getPart("3024");
  const mesh = meshOfBody(part, 0);
  const file = join(SHAPES, shapeName(SHAPE_RULES, mesh, null));
  let made = 0;
  const shape = (): Slab[] => shapeOf(part, 0, () => (made += 1)).slabs;
  rmSync(file, { force: true });
  const first = shape();
  const sound = readFileSync(file);
  const written = statSync(file, { bigint: true }).mtimeNs;
  const text = textOf("3024");
  assert.deepEqual(shape(), first);
  assert.equal(made, 1, "the second call makes none");
  assert.equal(statSync(file, { bigint: true }).mtimeNs, written, "and writes none");
  writeFileSync(file, deflateSync(JSON.stringify({ slabs: first.slice(0, 1) })));
  assert.deepEqual(shape(), first.slice(0, 1), "it reads the file");
  for (const [what, bytes] of Object.entries({ "an empty file": Buffer.alloc(0), "a cut file": sound.subarray(0, sound.length >> 1), "a byte changed": sound.map((b, i) => (i === sound.length >> 1 ? b ^ 1 : b)), "no JSON": deflateSync("{"), "no shape": deflateSync("{}"), "a number": deflateSync("5"), "a list": deflateSync("[]"), "a shape without slabs": deflateSync('{"slabs":[]}') })) {
    writeFileSync(file, bytes);
    made = 0;
    assert.deepEqual(shape(), first, what);
    assert.equal(made, 1, `${what}: made again`);
    assert.ok(readFileSync(file).equals(sound), `${what}: replaced`);
    assert.equal(textOf("3024"), text, what);
  }
  assert.deepEqual(filesUnder(SHAPES).filter((f) => f.includes(".tmp")), [], "no other file is left");

  const gear = meshOfBody(getPart("3647"), 0);
  const teeth = teethOf(getPart("3647"), 0)!;
  assert.deepEqual(teeth, { axis: 2, count: 8 });
  const [corner, ...corners] = gear.triangles;
  const [round, ...rounds] = gear.primitives;
  const names = [
    shapeName(SHAPE_RULES, gear, teeth),
    shapeName(SHAPE_RULES + 1, gear, teeth),
    shapeName(SHAPE_RULES, { ...gear, triangles: [corner + 0.1, ...corners] }, teeth),
    shapeName(SHAPE_RULES, { ...gear, colours: [RED, ...gear.colours.slice(1)] }, teeth),
    shapeName(SHAPE_RULES, { ...gear, primitives: [{ ...round, position: addVec(round.position, [0.1, 0, 0]) }, ...rounds] }, teeth),
    shapeName(SHAPE_RULES, gear, { ...teeth, count: 9 }),
    shapeName(SHAPE_RULES, gear, { ...teeth, axis: 1 }),
    shapeName(SHAPE_RULES, gear, null),
  ];
  assert.equal(new Set(names).size, names.length, "each has a name of its own");
  assert.equal(shapeName(SHAPE_RULES, meshOfBody(getPart("3647"), 0), { ...teeth }), names[0], "the same mesh has the same name");

  rmSync(SHAPES, { recursive: true });
  writeFileSync(SHAPES, "");
  assert.deepEqual(shape(), first, "a folder that cannot be written keeps nothing");
  rmSync(SHAPES);
});
