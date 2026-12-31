import { test } from "node:test";
import assert from "node:assert/strict";
import { toModelJson } from "../../engine/src/dsl/export.ts";
import { Model } from "../../engine/src/dsl/model.ts";
import { getPart } from "../../engine/src/catalog/load.ts";
import { CORE, EMPTY, SURFACE, voxelsOf } from "../../engine/src/catalog/voxels.ts";
import { massOf } from "../../engine/src/checks/mass.ts";
import { solveMotion } from "../../engine/src/checks/mechanism/sweep.ts";
import type { MotionReport } from "../../engine/src/checks/motion.ts";
import { runChecks } from "../../engine/src/checks/run.ts";
import type { ModelModule } from "../../engine/src/checks/run.ts";
import { lowOf } from "../../engine/src/checks/stability.ts";
import { hull, insideBy } from "../../engine/src/geometry/polygon.ts";
import type { CheckReport } from "../../engine/src/checks/report.ts";
import { ModelView } from "../../engine/src/checks/view.ts";
import { kit } from "../../engine/src/kit.ts";
import { IDENTITY, LDU_MM, mulMat, mulVec, rotationAbout } from "../../engine/src/math.ts";
import type { Vec3 } from "../../engine/src/math.ts";
import { Sketch } from "../../engine/src/sketch/sketch.ts";
import type { Ref } from "../../engine/src/sketch/sketch.ts";
import { near } from "../../test/fixtures/assert.ts";
import { buildTestBeam } from "../../test/fixtures/test-beam.ts";
import * as f from "../../test/fixtures/models.ts";
import { carriage } from "../../test/fixtures/rigs/carriage.ts";
import { crane as slewingCrane } from "../../test/fixtures/rigs/crane.ts";
import { NO_GEOMETRY } from "../../test/fixtures/workspace.ts";

const SKIP = { skip: NO_GEOMETRY };

interface Position {
  mover: string;
  position: number;
  unit: string;
}

interface Stability {
  massGrams: number;
  massFromCatalogGrams: number;
  centreOfMass: number[];
  groundY: number;
  support: number[][];
  marginLdu: number;
  minMarginLdu: number;
  hung: { id: string; grams: number; tipLoadGrams: number | null; leastTipLoadGrams: number | null; leastTipLoadAt: Position[] | null }[];
  travel: { poses: number; marginLdu: number; at: Position[] } | null;
}

const stability = (m: Model): CheckReport => runChecks(toModelJson(m), { only: "stability" }).checks[0];
const dataOf = (r: CheckReport): Stability => r.data as Stability;

test("the support polygon is the convex hull, and the margin is signed by inside", () => {
  const square = hull([[0, 0], [10, 0], [10, 10], [0, 10], [5, 5], [5, 0]]);
  assert.equal(square.length, 4);
  assert.equal(insideBy([5, 3], square), 3);
  assert.equal(insideBy([13, 5], square), -3);
  assert.ok(insideBy([5, 5], hull([[0, 0], [10, 0]])) < 0, "a line has no inside");
});

test("a plain 2 x 4 brick stands with its centre over the middle of its base", SKIP, () => {
  const s = new Sketch("brick");
  s.brick("3001", [0, 0], 0);
  const r = stability(f.built(s));
  assert.deepEqual(r.findings.map((x) => [x.severity, x.code]), [["info", "stands"]]);
  const d = dataOf(r);
  assert.ok(d.massGrams > 2 && d.massGrams < 3, `${d.massGrams} g`);
  assert.ok(Math.abs(d.marginLdu - 20) < 1.5, `margin ${d.marginLdu}`);
  assert.equal(r.errors + r.warnings, 0);
});

test("what a part weighs, its centre and how low it reaches are what a count over its cells gives", SKIP, () => {
  for (const id of ["3001", "3647", "32316", "57518"]) {
    const [p] = new ModelView(toModelJson(Model.fromPlacements("one", [{ text: "one", items: [{ part: getPart(id), color: 71, rotation: IDENTITY, position: [0, 0, 0] }] }]))).parts;
    const { cells, origin, nx, ny, nz, h } = voxelsOf(p.catalog);
    let weight = 0;
    const sum: Vec3 = [0, 0, 0];
    const surface: Vec3[] = [];
    for (let k = 0, c = 0; k < nz; k += 1) for (let j = 0; j < ny; j += 1) for (let i = 0; i < nx; i += 1, c += 1) {
      if (cells[c] === EMPTY) continue;
      const own = cells[c] === CORE ? 1 : 0.5;
      const at = [i, j, k].map((n, axis) => origin[axis] + (n + 0.5) * h) as Vec3;
      weight += own;
      at.forEach((v, axis) => (sum[axis] += own * v));
      if (cells[c] === SURFACE) surface.push(at);
    }
    const { grams, centre } = massOf(p.catalog);
    near(grams, weight * (h * LDU_MM) ** 3 * kit().parts.density, 1e-9, id);
    centre.forEach((v, axis) => near(v, sum[axis] / weight, 1e-9, `${id}, axis ${axis}`));
    for (const rotation of [IDENTITY, rotationAbout([1, 0, 0], 90), rotationAbout([0, 0, 1], 37), mulMat(rotationAbout([0, 1, 0], 25), rotationAbout([1, 0, 0], -110))]) {
      near(lowOf(p, { rotation, position: [0, 7, 0] }), 7 + surface.reduce((low, v) => Math.max(low, mulVec(rotation, v)[1]), -Infinity), 1e-9, `${id} turned ${rotation}`);
    }
  }
});

test("a battery box counts with its catalog mass, cells included", SKIP, () => {
  const m = Model.fromPlacements("box", [{ text: "Batteriekasten", items: [{ part: getPart("58119c01"), color: 71, rotation: IDENTITY, position: [0, 0, 0] }] }]);
  assert.equal(dataOf(stability(m)).massFromCatalogGrams, 188);
});

// A 2 x 4 brick on the table and a 1 x 8 Technic brick on it, its left end `at` studs along.
function boomOnBase(s: Sketch, at: number): Ref {
  s.brick("3001", [0, 0], 0);
  return s.brick("3702", [at, 1], 3);
}

// A 1 x 8 Technic brick on a 2 x 4 brick, reaching `at` studs beyond it, with a 1 x 2 plate on its far end or not.
function overhang(at: number, plate: boolean): Model {
  const s = new Sketch("overhang");
  boomOnBase(s, at);
  if (plate) s.brick("3023", [at + 6, 1], 6);
  return f.built(s, "Balken");
}

test("a model whose centre of mass lies beyond its base tips, an error", SKIP, () => {
  const r = stability(overhang(2, false));
  assert.deepEqual(r.findings.map((x) => [x.severity, x.code]), [["error", "tips"]]);
  assert.ok(dataOf(r).marginLdu < 0);
});

test("a margin under a 10 degree lean is a warning, more is info", SKIP, () => {
  const stands = stability(overhang(1, false));
  const close = stability(overhang(1, true));
  assert.deepEqual(stands.findings.map((x) => [x.severity, x.code]), [["info", "stands"]]);
  assert.deepEqual(close.findings.map((x) => [x.severity, x.code]), [["warning", "tip-margin"]]);
  const d = dataOf(close);
  assert.ok(d.marginLdu > 0 && d.marginLdu < d.minMarginLdu, `margin ${d.marginLdu} of ${d.minMarginLdu}`);
});

// A 1 x 8 Technic brick on a 2 x 4 brick, overhanging 3 studs, with a 1 x 2 Technic brick hung 5 LDU below its last hole and an optional declared load.
function crane(grams?: number): Model {
  const s = new Sketch("crane");
  const boom = boomOnBase(s, 0);
  s.step("Ausleger");
  const [x, y, z] = boom.hole(6);
  s.hang("3700", "hole0", s.string([[boom, "hole6"], [x, y - 0.25, z]]), { grams });
  return f.built(s, "Last");
}

test("a hung part counts at its hung position, and a declared hung load tips the model", SKIP, () => {
  const light = stability(crane());
  const heavy = stability(crane(20));
  assert.deepEqual(light.findings.map((x) => x.code), ["stands"]);
  const bare = stability(overhang(0, false));
  assert.ok(dataOf(light).centreOfMass[0] > dataOf(bare).centreOfMass[0] + 5, "the hung brick pulls the centre outwards");
  const tip = dataOf(light).hung[0].tipLoadGrams;
  assert.ok(tip !== null && tip > 0 && tip < 20, `tip load ${tip}`);
  assert.deepEqual(heavy.findings.map((x) => [x.severity, x.code]), [["error", "tips"]]);
  assert.equal(dataOf(heavy).hung[0].grams, 20);
});

test("a hung part that also runs on a rail of the frame stands with the model", SKIP, () => {
  for (const rail of [true, false]) {
    const s = new Sketch("lift", { stepLimit: null });
    for (const z of [0, 2]) s.brick("3001", [0, z], 0);
    s.brick("3709", [0, 1], 3);
    for (const level of [4, 7]) s.brick("3001", [0, 0], level);
    if (rail) s.on("3708", [1, 7.2, 2], "y");
    const top = s.brick("3702", [0, 0], 10, { turn: 90 });
    s.hang("3709", "hole0", s.string([[top, "hole1"], [1, 3, 2]]));
    const r = stability(f.built(s));
    assert.deepEqual(r.findings.map((x) => [x.severity, x.code]), [["info", "stands"]], `${rail ? "with" : "without"} the rail: ${r.findings.map((x) => x.message).join("\n")}`);
  }
});

test("a round part rests on more of itself the lower it lies, whatever another of its kind in the same turn rests on", SKIP, () => {
  const reach = (...heights: number[]): number => {
    const items = heights.map((y, i) => ({ part: getPart("3673"), color: 71, rotation: IDENTITY, position: [0, y, 40 * i] as [number, number, number] })); // pins along x, side by side
    return Math.max(...dataOf(stability(Model.fromPlacements("pins", [{ text: "Pins", items }]))).support.map(([, z]) => z)) - 40 * (heights.length - 1);
  };
  const low = reach(0, 0);
  assert.ok(low > 0);
  assert.ok(reach(0, -0.75) < low, "the last pin lies 0.75 LDU higher than the one on the table");
  assert.equal(reach(0, 0), low);
});

test("the test beam, a liftarm on its edge with a gear on one side, is close to tipping", SKIP, () => {
  assert.deepEqual(stability(buildTestBeam()).findings.map((x) => x.code), ["tip-margin"]);
});

test("a crane's weakest pose is found by moving boom and slewing together", SKIP, () => {
  // Degrees of the boom above the horizontal as drawn, and there and in the weakest pose the grams on its string that tip the crane; degrees its hub has turned and of the boom in that pose, the lower for a shorter string; and the margin of its worst pose without a load.
  for (const [boom, tips, least, turned, low, margin] of [[60, 22.3, 11.9, 256.4, 15.6, 38.5], [20, 13.2, 7.7, 261.4, 10.1, 37.1]]) {
    const view = new ModelView(toModelJson(slewingCrane(boom)));
    const hub = view.parts.find((p) => p.function === "Turning")!.id;
    const r = runChecks(view.json, { only: "stability" }).checks[0];
    assert.deepEqual(r.findings.map((x) => [x.severity, x.code]), [["info", "stands"], ["info", "tip-load"]]);
    const { hung: [{ id, tipLoadGrams, leastTipLoadGrams, leastTipLoadAt }], travel } = dataOf(r);
    near(tipLoadGrams!, tips, 0.5, "grams as built");
    near(leastTipLoadGrams!, least, 0.5, "grams");
    const [slewed, swung] = leastTipLoadAt!;
    assert.deepEqual([leastTipLoadAt!.length, slewed.mover, swung.unit, view.part(swung.mover).label], [2, hub, "degrees", "boom"]);
    near(slewed.position, turned, 5, "slewed");
    near(boom + swung.position, low, 1, "boom");
    near(travel!.marginLdu, margin, 1, "margin");
    const said = r.findings[1].message;
    for (const part of [`${leastTipLoadGrams} g more on the string of ${id} (3700)`, `the hand on ${hub} (3941) is at ${slewed.position.toFixed(1)} degrees and ${swung.mover} (32525) on its string is at ${swung.position.toFixed(1)} degrees`, `as built it takes ${tipLoadGrams} g`]) assert.ok(said.includes(part), said);
  }

  // Strings that name no part at their far end leave the boom to nothing, and the load slews with the drum it is wound on.
  const alone = structuredClone(toModelJson(slewingCrane()));
  for (const s of alone.strands) s.to = null;
  const { leastTipLoadGrams, leastTipLoadAt } = dataOf(runChecks(alone, { only: "stability" }).checks[0]).hung[0];
  near(leastTipLoadGrams!, 12.7, 0.5, "slewing alone");
  assert.deepEqual(leastTipLoadAt!.map((x) => x.mover), [alone.parts.find((p) => p.function === "Turning")!.id]);
});

test("a pose of a servo has the same travel in both checks", SKIP, () => {
  // A motor lies on the carriage and reaches over its front, so that the model stands least well with the carriage furthest there.
  const posed = (at: number): ModelView => new ModelView(toModelJson(carriage({ racks: 1, servo: true, at, more: (s) => s.brick("58120c01", [-2, 1], 9) })));
  const builds = [posed(0), posed(-0.4)]; // 0.4 studs are 45 degrees of the servo
  const { json } = builds[1];
  const alone = dataOf(runChecks(json, { only: "stability", builds }).checks[0]).travel!;
  const { checks } = runChecks(json, { builds });
  assert.deepEqual(dataOf(checks.find((c) => c.check === "stability")!).travel, alone);
  const { travel } = (checks.find((c) => c.check === "kinematics")!.data as MotionReport).trains[0];
  const [{ position }, ...more] = alone.at;
  assert.equal(more.length, 0);
  near(Math.abs(position), 135, 1);
  assert.ok(travel!.some((end) => Math.abs(end - position) < 0.1), `${position} of ${travel}`);
  // As a model of its own the pose has its servo in the middle.
  near(Math.abs(dataOf(runChecks(json, { only: "stability" }).checks[0]).travel!.at[0].position), 90, 1);
});

test("a model that tips only when it moves is a warning, not an error", SKIP, () => {
  // A battery box on the end of an arm that points up; it reaches back over the motor.
  const s = new Sketch("heavy-arm");
  s.brick("3001", [-2, -6], -3);
  s.brick("58120c01", [-2, -6], 0, { label: "motor" });
  s.on("3705", [-1, 1.5, 1], "z");
  s.part("32271", { axlehole0: [-1, 1.5, 0.75], hole4: [-1, 6.5, 0.75] }, { axis: "-z" });
  for (const y of [4.5, 6.5]) s.on("2780", [-1, y, 0.25], "z");
  s.part("58119c01", { hole11: [-1, 4.5, -0.5], hole12: [-1, 6.5, -0.5] }, { axis: "-z" });
  const m = f.built(s);
  const r = stability(m);
  assert.deepEqual(r.findings.map((x) => [x.severity, x.code]), [["warning", "tip-margin"], ["warning", "tips-in-travel"]], r.findings.map((x) => x.message).join("\n"));
  const { travel, marginLdu } = dataOf(r);
  assert.ok(marginLdu > 0 && travel!.marginLdu < 0, `${marginLdu} ${travel!.marginLdu}`);
  assert.deepEqual(travel!.at.map((x) => [x.mover, x.unit]), [[f.labelled(m, "motor").key, "degrees"]]);
  assert.match(r.findings[1].message, new RegExp(`${-travel!.marginLdu} LDU outside the support polygon when motor \\S+ \\(58120c01\\) is at ${travel!.at[0].position.toFixed(1)} degrees`));
  assert.deepEqual(r.findings[1].parts.map((p) => p.part), ["58120c01"]);
});

test("a load goes round with the part it hangs from", SKIP, () => {
  // A jib that a hand turns on a tower 4 studs by 2, at its end a brick on a string and below it a second one, 3 studs out along the tower's long side.
  const s = new Sketch("jib");
  for (const level of [0, 3]) s.brick("3001", [-2, -1], level);
  for (const x of [-2, 1]) s.brick("3004", [x, -1], 6, { turn: 90 });
  s.brick("3709", [-2, -1], 9);
  s.on("4519", [0, 4.3, 0], "y");
  const jib = s.part("32140", { axlehole0: [0, 5, 0], hole2: [3, 5, 0] }, { axis: "y", function: "Slew" });
  const upper = s.hang("3700", "hole0", s.string([[jib, "hole2"], [3, 3, 0]]));
  s.hang("3700", "hole0", s.string([[upper, "hole0"], [3, 1.5, 0]]));
  const m = f.built(s);
  const { massGrams, centreOfMass, support, hung } = dataOf(stability(m));
  assert.equal(hung.length, 2);
  // Over an edge the load's arm is what it stands out beyond it.
  const over = (side: 0 | 1): number => {
    const edge = Math.max(...support.map((p) => Math.abs(p[side])));
    return (massGrams * (edge - Math.hypot(centreOfMass[0], centreOfMass[2]))) / (60 - edge);
  };
  for (const { tipLoadGrams, leastTipLoadGrams, leastTipLoadAt } of hung) {
    near(tipLoadGrams! / over(0), 1, 0.1, "along the tower");
    near(leastTipLoadGrams! / over(1), 1, 0.1, "across it");
    near(Math.abs(leastTipLoadAt![0].position) % 180, 90, 15);
  }
});

test("what a string holds is looked over down to the table and no further", SKIP, () => {
  // An L of 5 and 3 studs hinged at its corner, 22 LDU above the table and in front of a plate, its long leg up and its short one pointing away from the plate; a string from behind holds it.
  const s = new Sketch("drawbridge");
  s.brick("3031", [-2, -2], 0);
  s.brick("3001", [-2, -2], 1);
  s.brick("3700", [0, 1], 1);
  s.on("3673", [1, 1.1, 2], "z");
  const arm = s.part("32526", { hole4: [1, 1.1, 2.5], hole0: [1, 5.1, 2.5] }, { axis: "z", label: "arm" });
  s.string([[-3, 5.1, 2.5], [1, 5.1, 2.5]], { to: arm });
  const m = f.built(s);
  const { travel } = dataOf(stability(m));
  assert.deepEqual(travel!.at.map((x) => [x.mover, x.unit]), [[f.labelled(m, "arm").key, "degrees"]]);
  // The end of the short leg, 40 LDU out and 10 to its rim, touches the table; it may go 1 LDU below it, and a solid stands half a LDU back.
  near(Math.abs(travel!.at[0].position), (Math.asin((22 + 1.5 - 10) / 40) * 180) / Math.PI, 1);
});

test("a rolling vehicle does not tip by its own wheels", SKIP, async () => {
  const module = (await import("../../test/fixtures/workspace/models/rolling-chassis/model.ts")) as ModelModule;
  const json = toModelJson(module.default());
  const { drivers } = solveMotion(new ModelView(json));
  assert.deepEqual(drivers.map((d) => d.runs.length), [1], "its motor is swept");
  const r = runChecks(json, { only: "stability" }).checks[0];
  assert.deepEqual(r.findings.map((x) => x.code), ["stands"]);
  assert.equal(dataOf(r).travel, null);
});
