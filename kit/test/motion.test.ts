import { test } from "node:test";
import assert from "node:assert/strict";
import { getPart } from "../../engine/src/catalog/load.ts";
import { CORE, voxelsOf } from "../../engine/src/catalog/voxels.ts";
import { collide, findCollisions } from "../../engine/src/checks/collision.ts";
import { meshesIn } from "../motion/gears.ts";
import { RING } from "../motion/ring.ts";
import { gearsOf } from "../motion/teeth.ts";
import { checkMotion } from "../../engine/src/checks/motion.ts";
import type { MotionReport, Shaft, Train } from "../../engine/src/checks/motion.ts";
import { networkOf, SCALE } from "../../engine/src/checks/mechanism/network.ts";
import { analyse, driveOf, follow } from "../../engine/src/checks/mechanism/solver.ts";
import type { State } from "../../engine/src/checks/mechanism/solver.ts";
import { against, moved, readingOf, ringOf, samePlace, solveMotion, standing, teethIn, turnsOf } from "../../engine/src/checks/mechanism/sweep.ts";
import type { DriverMotion, Motion } from "../../engine/src/checks/mechanism/sweep.ts";
import { builtZones, zonesOf } from "../../engine/src/checks/mechanism/zones.ts";
import { overlap, STAGGERED, worldBox } from "../../engine/src/checks/overlap.ts";
import type { Finding } from "../../engine/src/checks/report.ts";
import { lowOf, tableY } from "../../engine/src/checks/stability.ts";
import { runChecks } from "../../engine/src/checks/run.ts";
import { shortReport } from "../../engine/src/checks/short.ts";
import { ModelView } from "../../engine/src/checks/view.ts";
import type { PartView } from "../../engine/src/checks/view.ts";
import { toModelJson } from "../../engine/src/dsl/export.ts";
import type { ModelJson } from "../../engine/src/dsl/export.ts";
import { Model } from "../../engine/src/dsl/model.ts";
import { worldPoint } from "../../engine/src/dsl/placement.ts";
import type { Placement } from "../../engine/src/dsl/placement.ts";
import { lookup } from "../../engine/src/lookup/lookup.ts";
import { IDENTITY, length, movePoint, mulMat, mulVec, rotationAbout, subVec, transpose } from "../../engine/src/math.ts";
import type { Mat3, Vec3 } from "../../engine/src/math.ts";
import { motor } from "../mechanisms/index.ts";
import { rect, Sketch, turned } from "../../engine/src/sketch/sketch.ts";
import * as f from "../../test/fixtures/models.ts";
import { carriage } from "../../test/fixtures/rigs/carriage.ts";
import { crane } from "../../test/fixtures/rigs/crane.ts";
import { corner } from "../../test/fixtures/rigs/corner.ts";
import { deadPoint } from "../../test/fixtures/rigs/dead-point.ts";
import { differential } from "../../test/fixtures/rigs/differential.ts";
import { driveShaft } from "../../test/fixtures/rigs/drive-shaft.ts";
import { elbowGripper } from "../../test/fixtures/rigs/elbow-gripper.ts";
import { engine } from "../../test/fixtures/rigs/engine.ts";
import { gearbox } from "../../test/fixtures/rigs/gearbox.ts";
import { hingedArms } from "../../test/fixtures/rigs/hinged-arms.ts";
import { lowArm } from "../../test/fixtures/rigs/low-arm.ts";
import { longActuator } from "../../test/fixtures/rigs/long-actuator.ts";
import { parallelogram } from "../../test/fixtures/rigs/parallelogram.ts";
import { ring3 } from "../../test/fixtures/rigs/ring3.ts";
import { sequential } from "../../test/fixtures/rigs/sequential.ts";
import { shifter } from "../../test/fixtures/rigs/shifter.ts";
import { slider } from "../../test/fixtures/rigs/slider.ts";
import { grinding, idler, road, skirt } from "../../test/fixtures/rigs/sprung-track.ts";
import { sprungAxle } from "../../test/fixtures/rigs/sprung-axle.ts";
import { steering } from "../../test/fixtures/rigs/steering.ts";
import { swingArm } from "../../test/fixtures/rigs/swing-arm.ts";
import { swingingMotor } from "../../test/fixtures/rigs/swinging-motor.ts";
import { armInTread, treadOn } from "../../test/fixtures/rigs/tread.ts";
import { smallModels } from "../../test/fixtures/small-models.ts";
import { NO_GEOMETRY } from "../../test/fixtures/workspace.ts";

const SKIP = { skip: NO_GEOMETRY };
const CLOSED = 0.01; // LDU by which a loop may miss
const STUD = 20; // LDU
const TURN = 360;
const DEGREES = 180 / Math.PI;

// A model run through the motion check, its parts found by label. `builds`: of the model, the first one first; the checked one joins them where it is not among them.
class Checked {
  readonly view: ModelView;
  readonly motion: Motion;
  readonly findings: Finding[];
  readonly report: MotionReport;
  constructor(m: Model | ModelJson | ModelView, builds: ModelView[] = []) {
    this.view = m instanceof ModelView ? m : new ModelView(m instanceof Model ? toModelJson(m) : m);
    const all = builds.includes(this.view) ? builds : [...builds, this.view];
    const { findings, data } = checkMotion(this.view, all);
    [this.findings, this.report] = [findings, data as MotionReport];
    this.motion = solveMotion(this.view, all);
  }
  part(label: string): PartView {
    const p = this.view.parts.find((x) => x.label === label);
    assert.ok(p, `no part labelled ${label}`);
    return p;
  }
  of(code: string): Finding[] {
    return this.findings.filter((x) => x.code === code);
  }
  get errors(): Finding[] {
    return this.findings.filter((x) => x.severity === "error");
  }
  get codes(): string[] {
    return this.errors.map((x) => x.code);
  }
  // The driver by its label or function, else the only one that is no spring.
  driver(name?: string): DriverMotion {
    const all = this.motion.drivers.filter((d) => (name === undefined ? d.by !== "spring" : this.view.part(d.id).label === name || this.view.part(d.id).function === name));
    assert.equal(all.length, 1, name);
    return all[0];
  }
  train(name?: string): Train {
    return this.driver(name).train!;
  }
}

const near = (value: number, wanted: number, within: number, what = ""): void => assert.ok(Math.abs(value - wanted) <= within, `${what} ${value}, not ${wanted} within ${within}`);
const messages = (list: Finding[]): string => list.map((x) => `${x.code}: ${x.message}`).join("\n");
const partsOf = (x: Finding): string[] => x.parts.map((p) => p.part);
// Where a finding says its driver stands.
const positionOf = (x: Finding): number => Number(/is at (-?[\d.]+) (?:degrees|LDU)$/.exec(x.message)![1]);
// The travel of a run from its lowest to its highest position.
const travelOf = (d: DriverMotion): [number, number] => [d.runs[0].at[0], d.runs[0].at.at(-1)!];

const checked = new Map<string, Checked>();
// A model checked once in this file.
function once(name: string, make: () => Model): Checked {
  const known = checked.get(name) ?? new Checked(make());
  checked.set(name, known);
  return known;
}

const RIGS: Record<string, () => Model> = {
  "differential": () => differential(), "differential as an adder": () => differential(true),
  "gearbox high": () => gearbox("high"), "gearbox low": () => gearbox("low"), "gearbox in neutral": () => gearbox("neutral"),
  "steering": steering, "sprung corner": () => corner(), "steered corner": () => corner("driven"), "corner without its tie link": () => corner("free"),
  "parallelogram": () => parallelogram(), "flat parallelogram": () => parallelogram(true),
  "slider": () => slider(), "slider with its crank upright": () => slider(true),
  "carriage": () => carriage(), "pushed carriage": () => carriage({ hand: true }), "carriage with a rack": () => carriage({ racks: 1 }), "carriage with two racks": () => carriage({ racks: 2 }), "carriage with a servo": () => carriage({ racks: 1, servo: true }),
  "elbow and gripper": () => elbowGripper(),
  "swinging motor": () => swingingMotor(), "swinging motor without a function": () => swingingMotor(null), "motor on a friction pin": () => swingingMotor("Arm", "2780"),
};
const rig = (name: string): Checked => once(name, RIGS[name]);

const small = async (): Promise<[string, Checked][]> => (await smallModels()).map(([name, module]) => [name, once(name, module.default)]);

// Parts at positions and turns of their own, in LDU.
const placed = (...list: [id: string, position: Vec3, rotation?: Mat3][]): ModelView =>
  new ModelView(toModelJson(Model.fromPlacements("placed", [{ text: "placed", items: list.map(([id, position, rotation = IDENTITY]) => ({ part: getPart(id), color: 71, position, rotation })) }])));

// Numbers from -1 to 1, the same in every run.
function seeded(): () => number {
  let seed = 7;
  return () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
}

test("a differential axle, a gearbox, steering and sprung corners report no error but these", SKIP, () => {
  for (const name of ["differential", "differential as an adder", "gearbox high", "gearbox low", "gearbox in neutral", "parallelogram", "flat parallelogram"]) assert.equal(messages(rig(name).errors), "", name);
  const links = rig("steering").errors;
  assert.deepEqual(links.map((x) => [x.code, ...partsOf(x).sort()]).sort(), [["11949", "3666"], ["2431", "2739b"], ["2739b", "3666"], ["2739b", "3666"]].map((pair) => ["sweep-collision", ...pair]), messages(links));
  assert.ok(links.every((x) => Math.abs(positionOf(x)) > 85), messages(links));
  for (const name of ["sprung corner", "steered corner"]) {
    const { errors } = rig(name);
    assert.deepEqual(errors.map((x) => [x.code, partsOf(x).sort()]), [["sweep-collision", ["3034", "57515"]]], `${name}: ${messages(errors)}`);
    near(positionOf(errors[0]), -6.7, 0.5, name);
  }
  const [bent, ...more] = rig("steered corner").of("joint-angle");
  assert.equal(more.length, 0);
  assert.match(bent.message, /25 degrees.*Eurobricks: LEGO Technic forum, thread 102914/);
  for (const [k, end] of travelOf(rig("steered corner").driver("servo")).entries()) near(end, k === 0 ? -63 : 63, 1.5, "joint-angle");
  assert.deepEqual(rig("sprung corner").of("joint-angle"), []);
  // Where the wheel steers by itself, a motor's run from the spring's end does not bind there.
  assert.deepEqual(rig("corner without its tie link").of("binds"), []);
});

test("no rig overlaps as it is drawn", SKIP, () => {
  for (const name of Object.keys(RIGS)) {
    const { view } = rig(name);
    assert.equal(messages(findCollisions(view, builtZones(view))), "", name);
  }
});

test("the wheel of a driven corner is not below the ground", SKIP, () => {
  for (const name of ["sprung corner", "steered corner"]) {
    const c = rig(name);
    assert.deepEqual(c.of("linkage-ground"), [], name);
    assert.ok(c.train("motor").moves.includes(c.part("wheel").id), name);
  }
});

test("a part of no loop that a motor or a hand takes below the ground is a warning, and what hangs on a string is not", SKIP, () => {
  for (const by of ["motor", "hand"] as const) {
    const c = new Checked(lowArm({ by }));
    assert.equal(messages(c.errors), "", by);
    const [low, ...more] = c.of("below-ground");
    assert.deepEqual([low.severity, low.parts.map((p) => p.id), more], ["warning", [c.part("arm").id], []], by);
    assert.match(low.message, /^\S+ \(32449\) goes 15\.0 LDU below the ground when .* is at \d+ degrees$/, by);
  }
  for (const load of [false, true]) {
    const c = new Checked(lowArm({ level: 8, load }));
    assert.deepEqual(c.of("below-ground"), [], `with a load: ${load}`);
    if (load) assert.ok(lowOf(c.part("load")) > tableY(c.view) + 1, "the load itself hangs below the ground");
  }
  // The wheels a vehicle stands on turn, so nothing of it is below the ground.
  for (const name of ["sprung corner", "steered corner"]) assert.deepEqual(rig(name).of("below-ground"), [], name);
});

test("loops close to 0.01 LDU in every sweep", SKIP, async () => {
  const all: [string, Checked][] = [...Object.keys(RIGS).map((name): [string, Checked] => [name, rig(name)]), ...await small()];
  let runs = 0;
  for (const [name, { motion, view }] of all) for (const d of motion.drivers) for (const r of d.runs) {
    runs += 1;
    assert.ok(r.miss <= CLOSED, `${name}, ${view.part(d.id).label}${r.from}: a loop misses by ${r.miss} LDU`);
  }
  assert.ok(runs > 30, String(runs));
});

test("a hand pushes a carriage from wall to wall", SKIP, () => {
  const c = rig("pushed carriage");
  assert.equal(messages(c.errors), "");
  const t = c.train();
  assert.deepEqual([t.driver, t.hand, t.function, t.unit, t.noLoadRpm], [c.part("carriage").id, true, "push", "LDU", 0]);
  // Two studs each way, 16 mm.
  for (const [k, end] of t.travel!.entries()) near(end * 0.4, k === 0 ? -16 : 16, 0.6, "mm");
  assert.ok(t.ends.every((e) => /where the hand stops/.test(e!)), String(t.ends));
});

test("a carriage nobody moves is no fault", SKIP, () => {
  const c = rig("carriage");
  assert.deepEqual(c.findings.filter((x) => x.severity !== "info").map((x) => x.message), []);
  assert.deepEqual(c.report.trains, []);
});

test("a rack on a carriage moves with its pinion, on two axles and on one", SKIP, () => {
  for (const rods of [[-1, 1], [1]]) {
    const c = new Checked(carriage({ racks: 1, rods }));
    assert.equal(messages(c.errors), "", String(rods));
    const d = c.driver();
    const [low, high] = travelOf(d);
    const { mech } = c.motion.analysis;
    const rack = mech.bodyOf(c.part("rack").id);
    const [from, to] = [d.runs[0].states[0], d.runs[0].states.at(-1)!].map((s) => s.moves[rack].shift);
    // A turn of 8 teeth moves it by 8 of 3.2 mm.
    assert.ok(high - low > 180, String(high - low));
    near((length(subVec(to, from)) * 0.4 * TURN) / (high - low), 25.6, 0.05, "mm a turn");
    assert.ok(d.train!.ends.every((e) => /the end of the rack/.test(e!)), String(d.train!.ends));
  }
});

test("a pinion runs along its row of racks to the end, however many turns that takes", SKIP, () => {
  const d = rig("carriage with two racks").driver();
  // 80 LDU of row to either side, 64 LDU a turn.
  for (const [k, end] of travelOf(d).entries()) near(end, k === 0 ? -450 : 450, 1);
  assert.ok(d.train!.ends.every((e) => /the end of the rack/.test(e!)), String(d.train!.ends));
});

// A servo's pinion of 8 teeth over the middle of rack 87761, `above` studs over its holes and `along` studs along its row. The rack slides on a tile along z.
function pinionOverRack(above: number, along = 0): Checked {
  const s = new Sketch("pinion-over-rack", { buy: true });
  s.layer(rect(24, -6, 16, 12), 6, { kind: "plate", layers: 2 });
  s.layer(rect(28, -2, 12, 4), 8, { kind: "plate", layers: 2 });
  const slide = s.brick("3069", [28, -1], 10, { turn: 90 });
  motor(s, { kind: "servo", at: [31, 5.9, 0], dir: "-x", floor: 10, function: "Steering" });
  s.on("3705", [30, 5.9, 0], "x");
  s.on("3647", [28.5, 5.9, 0], "x", { label: "pinion" });
  s.part("87761", { hole0: [28.5, 5.9 - above, along - 3], hole1: [28.5, 5.9 - above, along + 3] }, { axis: "y", up: "+y", label: "rack", guide: { by: slide, along: "z" } });
  return new Checked(f.built(s));
}

test("a pinion over a rack's teeth that is too far or too close to mesh is named, with how far it has to move", SKIP, () => {
  for (const [above, off, way] of [[1, "5.00", "far from"], [0.9, "3.00", "far from"], [0.6, "3.00", "close to"]] as const) {
    const c = pinionOverRack(above);
    const [found, ...more] = c.of("gear-distance");
    assert.ok(found && more.length === 0, `${above}: ${messages(c.findings)}`);
    assert.deepEqual([found.severity, partsOf(found)], ["error", ["3647", "87761"]]);
    assert.ok(found.message.endsWith(`stands ${off} LDU too ${way} the teeth of ${c.part("rack").id} (87761) to mesh`), found.message);
    assert.match(found.fix, new RegExp(`^Move the two ${(Number(off) / STUD).toFixed(3)} studs ${way === "far from" ? "towards" : "away from"} each other`));
    assert.ok(!c.train().moves.includes(c.part("rack").id), String(above));
  }
  for (const above of [0.67, 0.75, 0.83]) {
    const c = pinionOverRack(above);
    assert.equal(messages([...c.of("gear-distance"), ...c.of("wide-mesh")]), "", String(above));
    assert.ok(c.train().moves.includes(c.part("rack").id), String(above));
  }
  assert.equal(messages(pinionOverRack(1.1).of("gear-distance")), "", "as far off as two gears that are not meant to mesh");
  assert.equal(messages(pinionOverRack(1, 2).of("gear-distance")), "", "past the last tooth");
});

test("a slide that nothing holds on a side is named with the way it is open, and the teeth of its pinion hold one", SKIP, () => {
  // The frame's brick stands to the right of the rack. In mesh it hangs over the tile under the pinion's teeth, and out of mesh it lies on the tile.
  for (const [above, open] of [[0.75, "(-1, 0, 0) and (0, -1, 0)"], [1, "(-1, 0, 0) and (0, 1, 0)"]] as const) {
    const c = pinionOverRack(above);
    const rack = c.part("rack").id;
    assert.deepEqual(c.of("guide-open").map((x) => [x.severity, partsOf(x), x.message]), [["warning", ["87761", "3069"], `${rack} (87761) is not held across its slide towards ${open}: nothing stands within 2.5 LDU`]], String(above));
  }
  assert.deepEqual(rig("steering").of("guide-open"), []);
});

// A platform with two racks 3743 side by side, each under a pinion on one axle, which a motor turns through 8 on 24 teeth. `off`: LDU by which the pinions stand too far from the racks, or too close.
function lift(pinion: string, radius: number, off: number): Checked {
  const s = new Sketch("lift", { buy: true, stepLimit: null });
  f.pinnedMotor(s, "58120c01");
  s.on("3647", [2, 1.5, -1], "z");
  s.on("x187", [2, -0.5, -1], "z");
  s.on("3707", [2, -0.5, -2.5], "z");
  for (const z of [-3.5, -5.5]) s.on(pinion, [2, -0.5, z], "z");
  const frame = s.brick("3460", [-4, -0.5], 5);
  // A rack's teeth mesh 11.5 LDU over its underside.
  s.at([0, -0.5 - (radius + 11.5 + off) / STUD, -4], {}, () => {
    s.beam("3702", [-1, -0.9, 0.5], "+x", { label: "platform", guide: { by: frame, along: "x" } });
    s.brick("3031", [0, -2], -1);
    for (const k of [0, -2]) s.brick("3743", [0, k], 0, { label: "rack" });
  });
  return new Checked(f.built(s));
}

test("a pinion as far from its rack as in official sets drives it, with a warning where it stands wide", SKIP, () => {
  const racksMoved = (c: Checked): number => c.view.parts.filter((p) => p.part === "3743" && c.train().moves.includes(p.id)).length;
  // The lift of set 850: 8 teeth, 2.5 LDU too far.
  const wide = lift("3647", 10, 2.5);
  assert.equal(messages(wide.errors), "");
  assert.equal(racksMoved(wide), 2);
  assert.deepEqual(wide.of("wide-mesh").map((x) => [x.severity, partsOf(x), x.message]), Array(2).fill(["warning", ["3647", "3743"], "3647 (8t) and rack 3743 mesh 2.50 LDU wide: they are 12.50 LDU apart, the rule gives 10.00, so their teeth reach less deep into each other"]));
  for (const { fix } of wide.of("wide-mesh")) assert.match(fix, /^Move the two 0\.125 studs towards each other; `brickineer lookup gears 8:rack` says/);
  // Set 8416: 16 teeth, 1.56 LDU too close.
  const close = lift("4019", 20, -1.56);
  assert.equal(messages([...close.errors, ...close.of("wide-mesh")]), "");
  assert.equal(racksMoved(close), 2);
});

test("a rack is a load: what drives one moves more than its own shaft, and one that nothing drives is loose", SKIP, () => {
  const driven = pinionOverRack(0.75);
  assert.equal(messages(driven.findings.filter((x) => ["function-still", "loose", "free-spin"].includes(x.code))), "");
  const idle = pinionOverRack(1);
  assert.deepEqual(idle.of("function-still").map(partsOf), [["99498c01"]]);
  assert.deepEqual([idle.of("loose").map(partsOf), idle.of("free-spin").map(partsOf)], [[["87761"]], []]);
});

test("a carriage between bushes is locked, and so is its pinion", SKIP, () => {
  const c = new Checked(carriage({ racks: 1, collars: [-2.5, 2.5] }));
  assert.deepEqual(c.codes, ["locked"], messages(c.errors));
  assert.deepEqual([...new Set(partsOf(c.errors[0]))].sort(), ["3647", "3649", "3743"]);
  assert.deepEqual([c.train().locked, c.train().sweep], [true, null]);
  // A bush on one side leaves it the other way.
  assert.equal(messages(new Checked(carriage({ racks: 1, collars: [-2.5] })).of("locked")), "");
});

test("in a pose a servo's travel is counted from the first build", SKIP, () => {
  const { view: first } = rig("carriage with a servo");
  assert.deepEqual(travelOf(rig("carriage with a servo").driver()).map(Math.round), [-90, 90]);
  // 90 degrees are 6.4 mm, two teeth of 0.4 studs.
  for (const [at, travel] of [[0.4, [-45, 135]], [-0.8, [-180, 0]]] as const) {
    const c = new Checked(carriage({ racks: 1, servo: true, at }), [first]);
    assert.equal(messages(c.errors), "", String(at));
    const [low, high] = travelOf(c.driver());
    assert.ok([[low, high], [-high, -low]].some((r) => r.every((v, i) => Math.abs(v - travel[i]) <= 1)), `${at}: ${low} ${high}`);
    assert.deepEqual(c.of("servo-range"), []);
  }
  const other = new ModelView(toModelJson(carriage({ racks: 1, servo: true, at: -0.4 })));
  const far = new Checked(carriage({ racks: 1, servo: true, at: 1.6 }), [first, other]);
  assert.match(messages(far.of("servo-range")), /would stand -?180 degrees from its middle/);
  // Without the build on the other side the servo reaches both, its middle half way between them.
  const between = new Checked(carriage({ racks: 1, servo: true, at: 1.6 }), [first]);
  assert.deepEqual(between.of("servo-range"), []);
  assert.deepEqual(travelOf(between.driver()).map((v) => Math.abs(Math.round(v))).sort(), [0, 180]);
});

test("a posed arm tells how far its servo has turned, geared or not", SKIP, () => {
  // An arm on a servo's own axle, or behind 8:24 with an axle connector on the servo's axle, whose turn the drawing leaves open; and a post beside it.
  const servo = (degrees: number, post: number, geared: boolean): ModelView => {
    const s = new Sketch("servo arm", { stepLimit: null });
    s.on("99498c01", [0, 0, -1.5], "z", { up: "+y", front: "+z", function: "Arm" });
    for (const y of [1, -1]) s.on("2780", [0, y, 0], "z");
    s.beam("32525", [0, 7, 0.5], "-y", { axis: "z" });
    s.on("3705", [0, 0, 1], "z");
    const y = geared ? 2 : 0;
    if (geared) {
      s.on("3647", [0, 0, 1.5], "z");
      s.on("6538c", [0, 0, 3], "z");
      s.on("3705", [0, y, 1.5], "z");
      s.on("x187", [0, y, 1.5], "z");
    }
    s.at([0, y, 2.5], { rotate: ["z", degrees] }, () => s.beam("6632", [0, 0, 0], "+x", { axis: "z", label: "arm" }));
    s.on("3705", [2 * Math.cos(post / DEGREES), y + 2 * Math.sin(post / DEGREES), 2.5], "z", { label: "post" });
    return new ModelView(toModelJson(f.built(s)));
  };
  const posed = (degrees: number, post: number, geared: boolean, ...others: number[]): Checked => new Checked(servo(degrees, post, geared), [0, ...others].map((x) => servo(x, post, geared)));
  for (const [degrees, low, high] of [[10, -120, 60], [20, -150, 30], [-20, -30, 150]]) {
    const c = posed(degrees, 100, true);
    assert.equal(messages([...c.errors, ...c.of("servo-range")]), "", String(degrees));
    for (const [k, end] of travelOf(c.driver()).entries()) near(end, [low, high][k], 1, String(degrees));
  }
  const direct = posed(60, 125, false);
  assert.equal(messages([...direct.errors, ...direct.of("servo-range")]), "");
  for (const [k, end] of travelOf(direct.driver()).entries()) near(Math.abs(end), k === 0 ? 30 : 150, 1);
  assert.match(messages(posed(120, 200, false, -90).of("servo-range")), /would stand -?120 degrees from its middle/);
});

// A crank of 2 studs, turned by the servo through 8 and 24 teeth, pushes a rod through a brick's hole, in which it slides.
function servoRod(degrees: number): Model {
  const s = new Sketch("servo and rod", { stepLimit: null });
  for (const y of [1.5, -0.5]) s.beam("3703", [-9, y, 0], "+x");
  for (const level of [0, 1]) s.brick("3460", [-4, -0.5], level);
  s.on("99498c01", [-6, -0.5, -2], "z", { up: "+x", front: "+z", function: "Push", label: "servo" });
  for (const x of [-7, -5]) s.on("2780", [x, -0.5, -0.5], "z");
  s.on("3706", [-6, -0.5, 1], "z");
  s.on("3647", [-6, -0.5, 1], "z");
  s.on("3706", [-6, 1.5, 1.5], "z");
  s.on("x187", [-6, 1.5, 1], "z");
  const tip: [number, number] = [-6 + 2 * Math.cos((90 + degrees) / DEGREES), 1.5 + 2 * Math.sin((90 + degrees) / DEGREES)];
  const far = tip[0] + Math.sqrt(36 - (tip[1] - 2.7) ** 2);
  s.beam("6632", [-6, 1.5, 2.25], [...tip, 2.25], { axis: "z" });
  s.on("4519", [...tip, 3.5], "z");
  s.beam("32524", [...tip, 4.5], [far, 2.7, 4.5], { axis: "z" });
  s.on("3673", [far, 2.7, 5], "z");
  s.part("32034", { hole0: [far, 2.7, 5.5] }, { axis: "z", front: "+x" });
  s.on("3707", [far + 4.5, 2.7, 5.5], "x");
  s.beam("3702", [5.5, 2.7, 0.5], "+z", { axis: "x" });
  return f.built(s);
}

// Where a link of `link` studs from one joint meets a bar of `bar` studs that swings about another, on its left as seen from the first.
function linked([x, y]: [number, number], link: number, [px, py]: [number, number], bar: number): [number, number] {
  const [dx, dy] = [px - x, py - y];
  const d = Math.hypot(dx, dy);
  const m = (link ** 2 - bar ** 2 + d ** 2) / (2 * d);
  const h = Math.sqrt(link ** 2 - m ** 2);
  return [x + (m * dx - h * dy) / d, y + (m * dy + h * dx) / d];
}

test("a servo behind a link is read by what turns in one ratio with it, not by what moves fastest", SKIP, () => {
  // A horn of 3 studs, or a gear with the link's axle one stud off its middle, swings a lever through a link of 6; a post beside the horn.
  const lever = (gear: boolean) => (degrees: number): Model => {
    const s = new Sketch("servo and lever", { stepLimit: null });
    s.on("99498c01", [0, 0, -1.5], "z", { up: "+y", front: "+z", function: "Lever", label: "servo" });
    for (const y of [1, -1]) s.on("2780", [0, y, 0], "z");
    s.beam("32525", [0, 5, 0.5], "-y", { axis: "z" });
    for (const y of [-2, -3]) s.beam("32525", [-1, y, 1.5], "+x", { axis: "z" });
    for (const y of [-2, -3, -4]) s.on("2780", [0, y, 1], "z");
    s.on("3706", [0, 0, 1.5], "z");
    const [radius, bar, x] = gear ? [1, 3, 6] : [3, 2, 4];
    const horn: [number, number] = [radius * Math.cos((90 + degrees) / DEGREES), radius * Math.sin((90 + degrees) / DEGREES)];
    if (gear) s.at([0, 0, 2.5], { rotate: ["z", degrees] }, () => s.on("3649", [0, 0, 0], "z", { up: "+y" }));
    else s.beam("32449", [0, 0, 2.75], [...horn, 2.75], { axis: "z" });
    s.on("4519", [...horn, 3.5], "z");
    const tip = linked(horn, 6, [x, -2], bar);
    s.beam("32524", [...horn, 3.5], [...tip, 3.5], { axis: "z" });
    s.on("4519", [...tip, 3.5], "z");
    s.beam(gear ? "32449" : "6632", [x, -2, 2.75], [...tip, 2.75], { axis: "z" });
    s.on("3706", [x, -2, 1.5], "z");
    if (!gear) s.on("3705", [2.5 * Math.cos(205 / DEGREES), 2.5 * Math.sin(205 / DEGREES), 2.75], "z", { label: "post" });
    return f.built(s);
  };
  for (const [name, make, poses, ratio] of [["lever", lever(false), [-40, -20, 20, 40], 1], ["gear", lever(true), [-60, -20, 40], 1], ["rod", servoRod, [-30, 30], -3]] as const) {
    const first = new ModelView(toModelJson(make(0)));
    for (const degrees of poses) {
      const c = new Checked(make(degrees), [first]);
      for (const [k, end] of travelOf(c.driver("servo")).entries()) near(end, (k === 0 ? -90 : 90) + ratio * degrees, 0.5, `${name} at ${degrees}`);
      assert.deepEqual(c.of("servo-range"), []);
      if (name === "lever") assert.deepEqual(hitsOn(c, "post"), [], String(degrees));
    }
  }
});

test("a servo's horn tells its turn whichever way round the sketch lays it", SKIP, () => {
  // A liftarm drawn from the servo's axle to its tip, its flat side given without a sign; a post opposite the horn at 45 degrees.
  const horn = (degrees: number): Model => {
    const s = new Sketch("servo horn", { stepLimit: null });
    s.on("99498c01", [0, 0, -1.5], "z", { up: "+y", front: "+z", function: "Push", label: "servo" });
    for (const y of [1, -1]) s.on("2780", [0, y, 0], "z");
    s.beam("32524", [0, 3, 0.5], "-y", { axis: "z" });
    s.on("3705", [0, 0, 1], "z");
    s.beam("6632", [0, 0, 2.25], [2 * Math.cos(degrees / DEGREES), 2 * Math.sin(degrees / DEGREES), 2.25], { axis: "z" });
    s.on("3705", [-1.7, -1.7, 2.25], "z");
    return f.built(s);
  };
  const first = new ModelView(toModelJson(horn(0)));
  for (let degrees = -90; degrees <= 90; degrees += 5) {
    const view = new ModelView(toModelJson(horn(degrees)));
    near(solveMotion(view, [first, view]).drivers[0].turned, -degrees, 1, `posed at ${degrees}`);
  }
  const c = new Checked(horn(45), [first]);
  assert.deepEqual([...c.of("servo-range"), ...c.of("sweep-collision")], [], messages(c.findings));
});

// An arm that a servo turns through two gears of so many teeth, its own first, in quarter turns clockwise from the front; -2 is a half turn drawn the other way.
function servoArm(quarters: -2 | 0 | 1 | 2 | 3, [own, other]: [16 | 24, 16]): Model {
  const s = new Sketch("servo-arm", { buy: true, stepLimit: null });
  const [shaft, y, servo] = [6, 2.7, 6 - (own + other) / 16];
  s.layer(rect(0, -7, 12, 17), 0, { kind: "plate", layers: 2 });
  for (const z of [3, 9]) {
    s.layer(rect(5, z, 6, 1), 2);
    s.brick("3894", [5, z], 5);
  }
  s.layer(rect(1, -6, 1, 4), 2);
  for (const z of [-6, -4]) s.brick("32000", [1, z], 5, { turn: 90 });
  for (const z of [-5.5, -3.5]) s.on("2780", [2, y, z], "x");
  s.part("99498c01", { axlehole0: [servo, y, 0.5] }, { axis: "z", up: "+y", front: "+z", function: "Shift" });
  s.at([servo, y, 0], { rotate: ["z", (90 * quarters * other) / own] }, () => {
    s.on("4519", [0, 0, 1.5], "z");
    s.on(own === 24 ? "x187" : "4019", [0, 0, 2.5], "z");
  });
  s.at([shaft, y, 0], { rotate: ["z", -90 * quarters] }, () => {
    s.on("3737", [0, 0, 7], "z");
    s.on("4019", [0, 0, 2.5], "z");
    s.beam("6632", [0, 0, 11.5], "+y", { axis: "z" });
  });
  return f.built(s);
}

// The builds of a model with a servo, the default one first, each checked beside the others and without an error.
function servoBuilds(models: Model[]): Checked[] {
  const views = models.map((m) => new ModelView(toModelJson(m)));
  return views.map((view) => {
    const c = new Checked(view, views);
    assert.equal(messages(c.errors), "");
    return c;
  });
}

test("a servo that cannot reach every build is a warning, and one that can is none, wherever its default build stands", SKIP, () => {
  // How many builds have the warning.
  const out = (servo: [16 | 24, 16], ...quarters: (-2 | 0 | 1 | 2 | 3)[]): number => servoBuilds(quarters.map((q) => servoArm(q, servo))).filter((c) => c.of("servo-range").length > 0).length;
  assert.equal(out([16, 16], 0, 1, 2, 3), 1, "270 degrees");
  assert.equal(out([24, 16], 1, 0, 2, 3), 0, "180 degrees, the default build 30 off their middle");
  assert.equal(out([16, 16], 0, 1, 2), 0, "180 degrees, the default build at one end");
  assert.equal(out([16, 16], 0, 1, -2), 0, "the same, the other end drawn a full turn on");
});

test("a servo that stands off its middle in the first build is told how far and which way, once for all builds", SKIP, () => {
  const told = (builds: Checked[]): string[][] => builds.map((c) => c.of("servo-middle").map((x) => `${x.severity} ${/has to stand .* to reach the others$/.exec(x.message)?.[0]} ${x.fix}`));
  const said = (servo: [16 | 24, 16], ...quarters: (0 | 1 | 2 | 3)[]): string[][] => told(servoBuilds(quarters.map((q) => servoArm(q, servo))));
  const at = (degrees: number, way: string): string => `info has to stand ${degrees} degrees off the middle of its travel in this build, turned ${way} from the front, to reach the others Turn its output there before its shaft goes in, and say so in the text of that step.`;
  // Each quarter turn of the arm turns the servo ccw, 60 degrees through 24 and 16 teeth.
  assert.deepEqual(said([24, 16], 0, 1, 2, 3), [[at(90, "cw")], [], [], []]);
  assert.deepEqual(said([24, 16], 1, 0, 3), [[at(60, "ccw")], [], []], "builds 3 and 0 lie 120 and 180 degrees on, and a turn of the arm is 240");
  assert.deepEqual(said([16, 16], 1, 0, 2), [[], [], []], "the middle one as the first build");
  assert.deepEqual(said([16, 16], 0, 1, 2, 3), [[], [], [], []], "out of reach");
  assert.deepEqual(said([24, 16], 0), [[]], "one build");
  // The same through the rotary shifter of a gearbox, which looks the same after each full turn.
  assert.deepEqual(told(servoBuilds(([1, 0, 3] as const).map((gear) => sequential(gear, { servo: [24, 16] })))), [[at(60, "ccw")], [], []]);
});

test("a servo posed beyond its travel is swept through all of it", SKIP, () => {
  const { view: first } = rig("carriage with a servo");
  // 16 LDU of the rack are 90 degrees, which the third build takes the other way.
  const posed = (degrees: number): ModelView => new ModelView(toModelJson(carriage({ racks: 1, servo: true, at: (degrees / 90) * (16 / STUD) })));
  const c = new Checked(posed(108), [first, posed(-90)]);
  assert.equal(c.of("servo-range").length, 1);
  const ends = travelOf(c.driver()).map(Math.abs).sort((a, b) => a - b);
  near(ends[0], 0, 1);
  near(ends[1], 198, 1);
});

// Every part moved by up to `by` LDU along each axis and turned by up to as many fortieths of a radian about each.
function shaken(json: ModelJson, by: number, next: () => number): ModelJson {
  const out = structuredClone(json);
  for (const p of out.parts) {
    p.position = p.position.map((v) => v + next() * by) as Vec3;
    for (const axis of [[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vec3[]) p.rotation = mulMat(rotationAbout(axis, ((next() * by) / 40) * (180 / Math.PI)), p.rotation);
  }
  return out;
}

test("a drawing that is off is neither locked nor bound", SKIP, async () => {
  for (const [name, { view: { json }, motion: exact }] of (await small()).filter(([name]) => name !== "tracked-vehicle")) {
    const lasts = ({ drivers }: Motion): number[] => drivers.map((d) => d.runs[0].at.at(-1)! - d.runs[0].at[0]);
    const next = seeded();
    for (const by of [0.05, 0.05, 0.05, 0.1, 0.1, 0.1]) {
      const c = new Checked(shaken(json, by, next));
      assert.equal(messages(c.errors), "", `${name} shaken by ${by}`);
      assert.ok(c.report.trains.length > 0 && c.report.trains.every((t) => t.sweep !== null), name);
      for (const [k, last] of lasts(c.motion).entries()) assert.ok(last < 2 * lasts(exact)[k], `${name} shaken by ${by}: a sweep of ${last} for ${lasts(exact)[k]}`);
      assert.deepEqual(c.of("function-still"), [], `${name} shaken by ${by}`);
    }
  }
});

test("cranks and a rod drawn so far off that they would bind are checked with play, and said so", SKIP, () => {
  const { json } = new ModelView(toModelJson(coupledRods(null)));
  const next = seeded();
  const seen = Array.from({ length: 6 }, (_, k) => new Checked(shaken(json, k < 3 ? 0.05 : 0.1, next)));
  for (const c of seen) {
    assert.equal(messages(c.errors), "");
    assert.equal(c.of("drawn-off").filter((x) => x.severity === "warning").length, Number(c.motion.drawnOff !== null));
  }
  assert.ok(seen.some((c) => c.motion.drawnOff !== null), "no drawing needed room");
});

// A thin liftarm with a gear fixed in each of its cross holes, the two in mesh.
function fixedGears(more: (s: Sketch) => void = () => {}): Model {
  const s = new Sketch("fixed", { stepLimit: null });
  const arm = s.beam("6632", [0, 0, 0], "-z", { axis: "y" });
  f.shaft(s, arm.hole("axlehole0"), "3647");
  f.shaft(s, arm.hole("axlehole1"), "x187");
  more(s);
  return f.built(s);
}

test("gears locked in an exact drawing are an error, and a joint that is out elsewhere excuses nothing", SKIP, () => {
  assert.deepEqual(new Checked(fixedGears()).codes, ["locked"]);
  const json = toModelJson(fixedGears((s) => {
    s.on("3673", [10, 0.5, 0], "y", { label: "hinge" });
    s.beam("32316", [10, 0, 0], "+x", { axis: "y" });
  }));
  json.parts.find((p) => p.label === "hinge")!.position[0] += 0.06;
  const c = new Checked(json);
  assert.deepEqual(c.codes, ["locked"], messages(c.errors));
  assert.match(c.errors[0].message, /\(3647\).*\(x187\)|\(x187\).*\(3647\)/);
  assert.deepEqual(c.of("drawn-off"), []);
});

test("a joint drawn out excuses slight overlaps of what it alone joins, and is named with them", SKIP, () => {
  // A half bush on a motor's shaft, on a plate whose four studs round it leave no room for its flange.
  const bushed = (more: (s: Sketch) => void = () => {}): ModelJson => {
    const s = new Sketch("bush between studs", { stepLimit: null });
    s.beam("3703", [-7, 0, 0], "+x");
    for (const x of [-1, 1]) s.on("2780", [x, 0, -0.5], "z");
    s.on("99499c01", [0, 0, -1], "z", { up: "+y", front: "+z", function: "Turn" });
    s.on("3706", [0, 0, 1], "z", { label: "shaft" });
    for (const x of [-2, 2]) s.on("2780", [x, 0, 0.5], "z");
    s.part("32001", { hole0: [-2, 0, 0.8], hole4: [2, 0, 0.8] }, { axis: "z", up: "+z" });
    s.on("4265c", [0, 0, 1.15], "z", { label: "bush" });
    more(s);
    return toModelJson(f.built(s));
  };
  const met = (c: Checked): string[] => c.of("sweep-collision").flatMap((x) => x.parts.map((p) => p.part));
  const exact = new Checked(bushed());
  assert.deepEqual([met(exact), exact.of("drawn-off")], [["32001", "4265c"], []], messages(exact.findings));

  const elsewhere = bushed((s) => {
    s.on("3673", [6, 0, 0.5], "z", { label: "hinge" });
    s.beam("32316", [6, 0, 1], "+x", { axis: "z" });
  });
  elsewhere.parts.find((p) => p.label === "hinge")!.position[0] += 0.06;
  const strict = new Checked(elsewhere);
  assert.deepEqual([met(strict), strict.of("drawn-off")], [["32001", "4265c"], []], "a joint that is out elsewhere excuses nothing");

  const here = bushed();
  for (const p of here.parts) if (p.label === "shaft" || p.label === "bush") p.position[0] += 0.06;
  const loose = new Checked(here);
  const [named, ...others] = loose.of("drawn-off");
  assert.deepEqual([met(loose), named?.severity, others], [[], "info", []], messages(loose.findings));
  assert.ok(named.parts.some((p) => p.id === loose.part("shaft").id), named.message);
  assert.match(named.message, /drawn 0\.06 LDU out of one another, and for that 1 slight overlap .* at most \d\.\d LDU\^3, of .*\((?:4265c|32001)\)/);
});

test("a slow arm behind a heavier gear comes round to the post it hits", SKIP, () => {
  const c = new Checked(f.threeGearTrain((s) => {
    for (const z of [2, 3]) s.on("3713", [-3, -0.5, z], "z");
    s.beam("32449", [1, -0.5, 2.25], "-y", { axis: "z", label: "arm" });
    s.on("3705", [4, -0.5, 1.5], "z", { label: "post" });
    s.on("3713", [4, -0.5, 2.25], "z", { label: "bush" });
  }));
  const [arm, post, bush] = ["arm", "post", "bush"].map((l) => c.part(l).id);
  assert.deepEqual(c.errors.map((x) => [x.code, ...x.parts.map((p) => p.id).filter((id) => id !== arm)]).sort(), [["sweep-collision", bush], ["sweep-collision", post]].sort(), messages(c.errors));
  for (const x of c.errors) near(positionOf(x), 1287, 5, x.message);
  const [low, high] = travelOf(c.driver());
  near(low, 0, 1e-9);
  near(high, 5 * TURN, 0.01);
});

// Arms that one motor turns past several slip clutches, each clutch labelled. row: the first arm between stops, the second behind a clutch with a stop further on, the third behind a plain gear with a post further still. after: the first clutch turns the shaft from which another one turns an arm between stops, and a plain gear an arm with a post. beside: two clutches turn one arm between stops together.
function severalClutches(kind: "row" | "after" | "beside"): Checked {
  const s = new Sketch(kind, { stepLimit: null });
  for (const y of [1.5, -0.5]) s.beam("3703", [-7, y, 0], "+x");
  for (const level of [0, 1]) s.brick("3460", [-4, -0.5], level);
  for (const x of [-4, -2]) s.on("2780", [x, 1.5, -0.5], "z");
  s.on("58121c01", [-3, 1.5, -1], "z", { up: "+y", front: "+z", function: "Arm", label: "motor" });
  s.on("3706", [-3, 1.5, 1], "z");
  s.on("3647", [-3, 1.5, 1], "z");
  s.on("76019", [-3, -0.5, 1], "z", { label: "first" });
  const stop = (x: number, y: number, z: number, marked: boolean, label: string): void => {
    s.on("3705", [x, y, z], "z", { label });
    if (marked) s.on("3713", [x, y, z], "z", { stop: true });
  };
  if (kind === "after") {
    s.on("3706", [-3, -0.5, 2], "z");
    for (const [z, x, gear, arm, label] of [[2, -1, "76019", 5.75, "second"], [3, -5, "x187", 6.25, "gear"]] as const) {
      s.on("3647", [-3, -0.5, z], "z");
      s.on("3707", [x, -0.5, 2.5], "z");
      s.on(gear, [x, -0.5, z], "z", { label });
      s.beam("6632", [x, -0.5, arm], "-y", { axis: "z" });
    }
    stop(1, -0.5, 5.75, true, "stop");
    stop(-2, 1.5, 5.75, true, "stop");
    stop(-5, 1.5, 6.5, false, "post");
    return new Checked(f.built(s));
  }
  s.on("3705", [-3, -0.5, 1.5], "z");
  s.beam("6632", [-3, -0.5, 2.75], "-y", { axis: "z" });
  for (const x of [-5, -1]) stop(x, -0.5, 3, true, "stop");
  s.on("3647", [-3, 1.5, 2], "z");
  if (kind === "beside") {
    s.on("76019", [-3, -0.5, 2], "z", { label: "second" });
    return new Checked(f.built(s));
  }
  s.on("3647", [-3, 1.5, 3], "z");
  for (const [z, x, gear, arm, label] of [[3, -1, "76019", 4.25, "second"], [2, -6, "3649", 5.25, "gear"]] as const) {
    s.on("3707", [x, 1.5, 2.5], "z");
    s.on(gear, [x, 1.5, z], "z", { label });
    s.beam("6632", [x, 1.5, arm], "+y", { axis: "z" });
  }
  stop(-1, -0.5, 6, false, "far");
  s.on("3713", [-1, -0.5, 4.5], "z", { stop: true });
  stop(-6, -0.5, 6.5, false, "post");
  return new Checked(f.built(s));
}

// A row of shafts three studs apart, each turned by the one before it through 8 and 40 teeth, with an arm on the last. `post`: degrees at which an axle stands in its way. `held`: two pins hold the motor to the frame.
function slowTrain(stages: number, post: number | null, held = true): ModelView {
  const s = new Sketch("slow train", { stepLimit: null });
  s.beam("3703", [-1, 0, 0], "+x");
  if (stages > 4) {
    s.beam("3703", [15, 0, 0], "+x");
    s.beam("32525", [9, 0, -1], "+x", { axis: "z" });
    for (const x of [10, 13, 16, 18]) s.on("2780", [x, 0, -0.5], "z");
  }
  if (held) for (const x of [-1, 1]) s.on("2780", [x, 0, -0.5], "z");
  s.on("99499c01", [0, 0, -1], "z", { up: "+y", front: "+z", label: "motor", function: "Turn" });
  for (let k = 0; k <= stages; k += 1) {
    const [part, z] = k === stages ? ["3708", stages - 0.5] : k >= 4 ? ["3707", 3.5] : ["3706", k === 0 ? 1.5 : 2.5];
    s.on(part, [3 * k, 0, z], "z");
    if (k > 0) s.on("3649", [3 * k, 0, k], "z");
    if (k < stages) s.on("3647", [3 * k, 0, k + 1], "z");
  }
  const z = stages + 1.25;
  s.beam("32449", [3 * stages, 0, z], "+x", { axis: "z", label: "arm" });
  if (post !== null) s.on("3705", [3 * stages + 3 * Math.cos(post / DEGREES), 3 * Math.sin(post / DEGREES), z], "z", { label: "post" });
  return new ModelView(toModelJson(f.built(s)));
}

// Two equal cranks and their coupling rod, the first on a motor; the second turns an arm through 8 and 24 teeth.
function coupledRods(post: number | null): Model {
  const s = new Sketch("coupling rods", { stepLimit: null });
  const tip = (z: number, y: number): Vec3 => [1, y, z];
  s.beam("32525", [0, 0, 5], "-z", { axis: "y" });
  for (const z of [4, 2]) s.on("2780", [0, -0.5, z], "y");
  s.on("99499c01", [0, -1, 3], "y", { up: "+z", front: "+y", label: "motor", function: "Turn" });
  s.on("4519", [0, 0, 3], "y");
  s.on("3705", [0, -0.5, -3], "y");
  for (const z of [3, -3]) {
    s.part("60483", { axlehole0: [0, 1, z], hole0: tip(z, 1) }, { axis: "y" });
    s.on("3673", tip(z, 1.5), "y");
  }
  s.beam("32524", tip(3, 2), "-z", { axis: "y" });
  s.on("3647", [0, -1, -3], "y");
  s.on("3706", [0, -2.5, -5], "y");
  s.on("x187", [0, -1, -5], "y", { label: "last gear" });
  s.beam("32449", [0, -4.5, -5], "+x", { axis: "y", label: "arm" });
  if (post !== null) s.on("3705", [3 * Math.cos(post / DEGREES), -4.5, -5 + 3 * Math.sin(post / DEGREES)], "y", { label: "post" });
  return f.built(s);
}

// Two cranks of 2 studs on axles one stud apart with a link of 2 between them: both go round, the second unevenly, and it turns an arm through 8 and 24 teeth.
function dragLink(): Model {
  const s = new Sketch("drag link", { stepLimit: null });
  for (const z of [0, 4.5]) s.beam("32278", [-7, 0, z], "+x", { axis: "z" });
  for (const x of [-6, 7]) s.on("3708", [x, 0, 2.5], "z");
  for (const x of [-1, 1]) s.on("2780", [x, 0, -0.5], "z");
  s.on("99499c01", [0, 0, -1], "z", { up: "+y", front: "+z", label: "motor", function: "Turn" });
  s.on("3705", [0, 0, -0.5], "z");
  const near: [number, number] = [0, 2];
  const far = linked(near, 2, [1, 0], 2);
  s.beam("6632", [0, 0, 1.25], [...near, 1.25], { axis: "z" });
  s.on("32062", [...near, 1.5], "z");
  s.beam("32523", [...near, 2], [...far, 2], { axis: "z" });
  s.on("32062", [...far, 2.5], "z");
  s.beam("6632", [1, 0, 2.75], [...far, 2.75], { axis: "z", label: "second crank" });
  s.on("3706", [1, 0, 5.5], "z");
  s.on("3647", [1, 0, 6], "z");
  s.on("3706", [3, 0, 6.5], "z");
  s.on("x187", [3, 0, 6], "z", { label: "last gear" });
  s.beam("32449", [3, 0, 7.25], "+x", { axis: "z", label: "arm" });
  return f.built(s);
}

const hitsOn = (c: Checked, label: string): number[] => c.of("sweep-collision").filter((x) => x.parts.some((p) => p.id === c.part(label).id)).map(positionOf);

test("a very slow shaft and a shaft behind coupling rods come round", SKIP, () => {
  const slow = new Checked(slowTrain(5, 90));
  near(slow.train().shafts.at(-1)!.ratio, 5 ** 5, 0.01);
  for (const [k, end] of travelOf(slow.driver()).entries()) near(end, k * 5 ** 5 * TURN, 1);
  assert.equal(hitsOn(slow, "post").length, 1, messages(slow.findings));
  assert.equal(slow.train().travel, null);
  for (const [post, at] of [[90, 774], [180, 503]]) {
    const c = new Checked(coupledRods(post));
    assert.deepEqual(c.train().shafts.map((x) => [Math.round(x.ratio * 1e4) / 1e4, x.terminal]), [[1, false], [1, false], [3, true]]);
    for (const [k, end] of travelOf(c.driver()).entries()) near(end, k * 3 * TURN, 0.1);
    const [hit, ...more] = hitsOn(c, "post");
    assert.deepEqual(more, []);
    near(hit, at, 5, `post at ${post}`);
  }
  const uneven = new Checked(dragLink());
  assert.deepEqual([...uneven.of("binds"), ...uneven.of("unswept"), ...uneven.of("locked")], [], messages(uneven.findings));
  for (const [k, end] of travelOf(uneven.driver()).entries()) near(end, k * 3 * TURN, 0.1);
});

test("a fast arm before a worm meets a post wherever that stands", SKIP, () => {
  // The worm of 24:1 is turned through its own axle, on which the arm sits. Seven posts 45 degrees apart stand round it at once, from another 9 degrees on in each model.
  const missed = [0, 1, 2, 3, 4].flatMap((k) => {
    const posts = Array.from({ length: 7 }, (_, n) => 25 + 9 * k + 45 * n);
    const s = new Sketch("worm", { stepLimit: null });
    s.brick("3701", [-2, 0], 0);
    for (const level of [3, 4]) s.brick("3020", [1, -2], level, { turn: 90 });
    s.brick("3701", [1, -2], 5, { turn: 90 });
    s.on("3706", [0, 0.7, 0.5], "z");
    s.on("32905", [0, 0.7, -1], "z");
    s.beam("32449", [0, 0.7, 2.75], "+x", { axis: "z", function: "Turn", label: "arm" });
    s.on("3705", [1, 2.7, -1], "x");
    s.on("x187", [0, 2.7, -1], "x");
    for (const post of posts) s.on("3705", [3 * Math.cos(post / DEGREES), 0.7 + 3 * Math.sin(post / DEGREES), 2.75], "z", { label: `post at ${post}` });
    const c = new Checked(f.built(s));
    return posts.filter((post) => hitsOn(c, `post at ${post}`).length === 0);
  });
  assert.deepEqual(missed, []);
});

// A carriage with a rack, pushed by a motor's crank through a rod, and its pinion on the frame. `upright`: the crank is drawn across the rod, else at its dead centre. `sign`: a second shaft that the motor turns at 5:3.
function crankAndRack({ upright = false, sign = false, hand = false }: { upright?: boolean; sign?: boolean; hand?: boolean }): Checked {
  const back = upright ? 7 - Math.sqrt(35) : 0;
  const m = carriage({ racks: 1, at: back, more: (s) => {
    s.brick("3700", [-2, 0], 9, { turn: 90 });
    s.on("3673", [-2, 4.3, 1], "x");
    const [y, z] = upright ? [5.3, 8] : [4.3, 7];
    s.beam("32524", [-2.5, 4.3, 1], [-2.5, y, z - back], { axis: "x", label: "rod" });
    s.at([0, 0, -back], {}, () => {
      s.on("3673", [-2, y, z], "x");
      s.part("60483", { axlehole0: [-1.5, 4.3, 8], hole0: [-1.5, y, z] }, { axis: "x", label: "motor crank" });
      s.on("3705", [0, 4.3, 8], "x");
      s.brick("3034", [0, 4], 8, { turn: 90 });
      s.brick("3894", [0, 6], 9, { turn: 90 });
      for (const at of [7, 9]) s.on("2780", [1, 4.3, at], "x");
      s.on("99499c01", [1.5, 4.3, 8], "x", { front: "-x", up: "+y", label: "motor", function: "Wipe" });
      if (sign) {
        s.on("32270", [-0.5, 4.3, 8], "x");
        s.on("4519", [0, 4.3, 10], "x");
        s.on("32269", [-0.5, 4.3, 10], "x");
      }
    });
  } });
  const json = toModelJson(m);
  const crank = json.parts.find((p) => p.part === "3649")!;
  if (!hand) delete crank.function;
  return new Checked(json);
}

test("a crank drawn at its dead centre is not locked, and a second shaft does not hide that it comes back", SKIP, () => {
  for (const [sign, turn] of [[false, 360], [true, 600]] as const) for (const upright of [false, true]) {
    const c = crankAndRack({ upright, sign });
    assert.deepEqual([...c.of("locked"), ...c.of("unswept"), ...c.of("binds")], [], messages(c.errors));
    for (const [k, end] of travelOf(c.driver("motor")).entries()) near(end, k * turn, 0.01);
  }
  const c = crankAndRack({ hand: true });
  assert.deepEqual([c.of("locked"), c.driver("motor").fault], [[], null]);
  assert.equal(c.motion.drivers.find((d) => d.by === "hand")!.runs[0].from, " from just past its dead centre");
});

test("a hand cannot push a crank over its dead centre", SKIP, () => {
  for (const upright of [true, false]) for (const sign of [false, true]) {
    const c = crankAndRack({ upright, sign, hand: true });
    const [motor, hand] = (["motor", "hand"] as const).map((by) => c.motion.drivers.find((d) => d.by === by)!);
    const { mech } = c.motion.analysis;
    const pinion = mech.coords.findIndex((x) => x.joint.hands.length > 0 && x.kind === "turn");
    // The pinion turns to and fro as far as the motor takes it, and is back with its rack after every turn of the crank.
    const turned = motor.runs[0].states.map((s) => (s.q[pinion] / SCALE) * DEGREES);
    const [low, high] = [Math.min(...turned), Math.max(...turned)];
    near(high - low, 225, 0.5);
    if (!sign) near(turned.at(-1)!, 0, 0.1);
    // Its teeth may slip 0.5 LDU before the way ends, 2.8 degrees of this pinion at either end.
    near(travelOf(hand)[1] - travelOf(hand)[0], high - low + 2.8, 2.9, `${upright} ${sign}`);
    assert.deepEqual([c.of("binds"), c.of("unswept"), hand.fault], [[], [], null]);
    assert.ok(hand.train!.ends.every((e) => e !== null), JSON.stringify(hand.train!.ends));
  }
});

test("a pose drawn at the dead point of a linkage goes back on the side on which the first build stands", SKIP, () => {
  const elbow = (v: ModelView, at: Placement): Vec3 => worldPoint(at, v.parts.find((p) => p.label === "rocker")!.catalog.connectors.find((x) => x.name === "hole5")!.mid);
  for (const side of [1, -1] as const) {
    const first = new ModelView(toModelJson(deadPoint(60, side)));
    const c = new Checked(deadPoint(90, side), [first]);
    const { at, states } = c.driver().runs[0];
    const back = at.reduce((x, y, k) => (Math.abs(y + 30) < Math.abs(at[x] + 30) ? k : x), 0);
    near(at[back], -30, 3);
    const rocker = c.part("rocker");
    const stands = elbow(c.view, moved(rocker, states[back].moves[c.motion.analysis.mech.bodyOf(rocker.id)]));
    // On the other side of the line it would be 7 studs away.
    near(length(subVec(stands, elbow(first, first.parts.find((p) => p.label === "rocker")!))) / STUD, 0, 0.5, `side ${side}`);
  }
});

test("a pose of a model with a tread is checked like its default build, and takes nothing from where the links lie", SKIP, () => {
  const drawn = (turn: number, axis: "z" | "-z" = "z"): ModelView => new ModelView(toModelJson(deadPoint(turn, 1, (s) => treadOn(s, 1, 7, { side: -1, axis }))));
  const first = drawn(60);
  const [alone, again] = [new Checked(first), new Checked(drawn(60), [first])];
  assert.deepEqual([again.findings, again.train().travel, again.train().moves], [alone.findings, alone.train().travel, alone.train().moves]);
  // Drawn at the dead point it goes the same way back whether its tread is laid as in the first build or with each link at another place.
  const [, same, turned] = [first, drawn(90), drawn(90, "-z")].map((v) => new Checked(v, [first]).driver().runs[0]);
  assert.deepEqual([turned.at, turned.states.map((s) => s.moves)], [same.at, same.states.map((s) => s.moves)]);
});

test("a hand stops where its linkage ends, and a motor binds there", SKIP, () => {
  // The rocker of a crank-rocker, which cannot take its crank round.
  const rocker = (hand: boolean): Checked => {
    const s = new Sketch("driven rocker", { stepLimit: null });
    for (const y of [-0.5, 1.5]) s.beam("3703", [-7, y, 0], "+x");
    for (const level of [0, 1]) s.brick("3460", [-4, -0.5], level);
    if (!hand) {
      for (const x of [-6, -4]) s.on("2780", [x, -0.5, 0.5], "z");
      s.on("58121c01", [-5, -0.5, 1], "z", { up: "-y", front: "-z", function: "Rock", label: "drive" });
    }
    s.on("3706", [-5, -0.5, -1], "z");
    s.beam("32449", [-5, -0.5, -2], "+y", { axis: "z", ...(hand ? { function: "Rock", label: "drive" } : {}) });
    s.on("4519", [-5, 2.5, -2.5], "z");
    s.beam("32524", [-5, 2.5, -3], "+x");
    s.on("3673", [1, 2.5, -2.5], "z");
    s.part("60483", { axlehole0: [1, 1.5, -2], hole0: [1, 2.5, -2] }, { axis: "z" });
    s.on("3705", [1, 1.5, -1], "z");
    s.on("3713", [1, 1.5, 0.75], "z");
    return new Checked(f.built(s));
  };
  for (const hand of [false, true]) {
    const c = rocker(hand);
    assert.equal(c.of("binds").length, hand ? 0 : 1, messages(c.findings));
    const { travel } = c.train("drive");
    assert.ok(travel && travel[1] - travel[0] > 30 && travel[1] - travel[0] < 50, JSON.stringify(travel));
  }
});

test("motors geared together keep the ratio of their teeth", SKIP, () => {
  // Motors in a ring around one gear, each with 8 teeth.
  const s = new Sketch("two motors on one gear", { stepLimit: null });
  s.beam("3703", [-7, 0, 0], "+x");
  for (const x of [-3, -1, 5, 3]) s.on("2780", [x, 0, -0.5], "z");
  for (const x of [-2, 4]) {
    s.on("99499c01", [x, 0, -1], "z", { up: "+y", front: "+z", function: `Turn ${x}` });
    s.on("3706", [x, 0, 1], "z");
    s.on("3647", [x, 0, 1], "z");
  }
  s.on("3706", [1, 0, 1], "z");
  s.on("3649", [1, 0, 1], "z");
  s.beam("6632", [1, 0, 2.25], "+x", { axis: "z" });
  const c = new Checked(f.built(s));
  for (const t of c.report.trains) {
    assert.deepEqual(t.shafts.map((x) => Math.round(x.ratio)), [1, 5, 1]);
    for (const x of t.shafts) near(x.ratio / Math.round(x.ratio), 1, 1e-4);
  }
  for (const d of c.motion.drivers) near(travelOf(d)[1], 5 * TURN, 1);
});

test("a motor on one free pin, or on its axle alone, is a loose drive", SKIP, () => {
  // A motor hung on a frame by one pin turns a shaft in the frame through two gears of 16 teeth.
  const hinged = (pin: string, bracket = false): Checked => {
    const s = new Sketch("hinged motor", { stepLimit: null });
    s.beam("32525", [-5, 1, 0], "+x", { axis: "z" });
    s.beam("32525", [2, 1, 1], "-y", { axis: "z" });
    s.on("2780", [2, 1, 0.5], "z");
    s.beam("32524", [3, 1, 1], "-y", { axis: "z" });
    s.on("2780", [3, 1, 0.5], "z");
    s.on(pin, [0, 1, -0.5], "z", { label: "pin" });
    if (bracket) {
      s.beam("32523", [-1, 0, 0], "+x", { axis: "z" });
      for (const x of [-1, 1]) s.on("2780", [x, 0, -0.5], "z");
      s.beam("32524", [4, 1, 1], "-y", { axis: "z" });
      s.on("2780", [4, 1, 0.5], "z");
    }
    s.on("99499c01", [0, 0, -1], "z", { up: "+y", front: "+z", function: "Turn", label: "motor" });
    s.on("3706", [0, 0, 1], "z");
    s.on("4019", [0, 0, 2], "z");
    s.on("3706", [2, 0, 1.5], "z");
    s.on("4019", [2, 0, 2], "z");
    s.beam("6632", [2, 0, 3.25], "+x", { axis: "z" });
    return new Checked(f.built(s));
  };
  for (const bracket of [false, true]) {
    const loose = hinged("3673", bracket);
    const [x, ...more] = loose.of("loose-drive");
    assert.deepEqual([more, loose.of("loose")], [[], []]);
    assert.deepEqual(x.parts.map((p) => p.id), [loose.part("motor").id, loose.part("pin").id], messages([x]));
  }
  assert.deepEqual([hinged("2780").of("loose-drive"), hinged("2780").of("loose")], [[], []]);
  const alone = new Checked(slowTrain(2, null, false));
  assert.deepEqual([alone.of("loose-drive").length, alone.of("loose")], [1, []], messages(alone.findings));
  assert.deepEqual(alone.of("loose-drive")[0].parts.map((p) => p.part), ["99499c01", "3706"], messages(alone.findings));
  assert.deepEqual(new Checked(slowTrain(2, null)).of("loose-drive"), []);

  // A motor pinned to its frame, on whose shaft an arm turns freely that bears the driven shaft: the arm is loose.
  const arm = new Sketch("free arm", { stepLimit: null });
  arm.beam("3703", [-7, 0, 0], "+x");
  for (const x of [-1, 1]) arm.on("2780", [x, 0, -0.5], "z");
  arm.on("58121c01", [0, 0, -1], "z", { up: "-y", front: "+z", function: "Drive" });
  arm.on("3707", [0, 0, 2.5], "z", { label: "shaft" });
  arm.on("3647", [0, 0, 1], "z");
  arm.beam("32524", [0, 0, 2], "+y", { axis: "z", label: "arm" });
  arm.on("3706", [0, 3, 2.5], "z");
  arm.on("3649", [0, 3, 1], "z");
  arm.on("56145c01", [0, 3, 4.5], "z");
  const free = new Checked(f.built(arm));
  assert.deepEqual([free.of("loose-drive").map((l) => l.parts.slice(1).map((p) => p.id)), free.of("loose")], [[[free.part("arm").id, free.part("shaft").id]], []], messages(free.findings));

  // A beam that swings on the arm of a motor is loose itself, and the motor in its frame is not.
  const s = new Sketch("loose beam", { stepLimit: null });
  s.on("58121c01", [0, 0, -0.5], "z", { up: "+y", front: "+z", function: "Turn" });
  for (const y of [1, 2]) s.on("2780", [0, y, 0], "z");
  s.beam("32525", [0, 1, 0.5], "+y", { axis: "z" });
  s.on("3705", [0, 0, 1], "z");
  s.part("60483", { axlehole0: [0, 0, 2], hole0: [1, 0, 2] }, { axis: "z" });
  s.on("3673", [1, 0, 2.5], "z");
  s.beam("32523", [1, 0, 3], "+y", { axis: "z", label: "swings" });
  const held = new Checked(f.built(s));
  assert.deepEqual([held.of("loose-drive"), held.of("loose").map((l) => l.parts[0].id)], [[], [held.part("swings").id]], messages(held.findings));
});

test("a hand on one side of a differential holds it while the motor turns the other", SKIP, () => {
  const json = toModelJson(differential());
  json.parts.find((p) => p.label === "left wheel")!.function = "By hand";
  const c = new Checked(json);
  const [t, d] = [c.train("motor"), c.driver("motor")];
  const inTrain = (label: string): boolean => t.shafts.some((s) => s.parts.includes(c.part(label).id));
  assert.deepEqual([inTrain("left wheel"), inTrain("right wheel")], [false, true]);
  assert.ok(travelOf(d)[1] <= 2 * TURN, JSON.stringify(travelOf(d)));
});

test("two gears that turn their shaft in opposite directions are a warning in every pose", SKIP, () => {
  // One pair of gears on the way to the high gear, two on the way to the low one.
  for (const name of ["gearbox high", "gearbox in neutral", "gearbox low"]) {
    const c = rig(name);
    const [ring, high, low, motor] = ["ring", "high gear", "low gear", "motor"].map((l) => c.part(l).id);
    const joiner = c.view.parts.find((p) => p.part === "6538b")!.id;
    const [warned, ...more] = c.of("opposite-gears");
    assert.deepEqual([warned?.severity, more], ["warning", []], name);
    assert.equal(warned.message, `the two gears that driving ring ${ring} (6539) locks turn the shaft of ${joiner} (6538b) in opposite directions: while motor ${motor} (99499c01) runs one way, ${low} (6542b) turns it one way and ${high} (6542b) the other`);
    assert.deepEqual(warned.parts.map((p) => p.id), [ring, low, high]);
  }
  // One pair on the way to either.
  for (const slide of [10, 0, -10]) assert.deepEqual(new Checked(ring3(slide)).of("opposite-gears"), [], String(slide));
});

test("a differential whose two sides are geared to one shaft turns as one", SKIP, () => {
  const c = new Checked(differential(false, "turning"));
  assert.deepEqual(c.errors, [], messages(c.errors));
  // 20 teeth on the 28 of the case, and all behind it at its speed.
  const { shafts } = c.train("motor");
  for (const label of ["case", "planet", "left", "right", "tie"]) near(shafts.find((s) => s.parts.includes(c.part(label).id))!.ratio, 1.4, 1e-3, label);

  // With that shaft held nothing turns.
  const held = new Checked(differential(false, "held"));
  assert.deepEqual([held.codes, partsOf(held.of("locked")[0])], [["locked"], ["62821b", "32269", "99499c01"]], messages(held.errors));
});

test("a servo whose linkage binds inside its travel is an error", SKIP, () => {
  const servo = new Checked(f.bindingLinkage({ motor: "99498c01" }));
  assert.deepEqual(servo.codes.sort(), ["binds", "linkage-ground"], messages(servo.errors));
  assert.match(servo.of("linkage-ground")[0].message, /\(32524\) goes 2\d\.\d LDU below the ground/);
  const [low, high] = travelOf(servo.driver());
  near(low, -59, 2);
  near(high, 90, 2);
  assert.match(servo.of("binds")[0].message, /moves only from -\d+ to 90 degrees: the joint of .* binds/);
  const turning = new Checked(f.bindingLinkage());
  assert.deepEqual(turning.codes.filter((x) => x === "binds" || x === "linkage-ground").sort(), ["binds", "linkage-ground"]);
  const way = turning.train().travel!;
  near(way[0], -59, 2);
  assert.ok(way[1] > 90, String(way[1]));
});

test("a servo that brings its linkage to a dead point is a warning, and a linkage that is guided past its own or stays clear of it is none", SKIP, () => {
  // Link and rocker, 7 studs together, lie on one line where the crank stands at a right angle to the way it is drawn.
  const [dead, ...others] = new Checked(f.bindingLinkage({ motor: "99498c01" })).of("dead-point");
  assert.equal(others.length, 0);
  assert.equal(dead.severity, "warning");
  assert.match(dead.message, /^motor .*99498c01.* brings its linkage to a dead point at 90 degrees, where p\d+ \(32524\) turns on /);
  for (const name of ["parallelogram", "flat parallelogram", "slider", "slider with its crank upright", "steering"]) assert.deepEqual(rig(name).of("dead-point"), [], name);
});

test("a shock absorber whose eye a level arm moves along its own line is followed through its whole travel, past a universal joint that is straight as drawn too", SKIP, () => {
  // How far in each shock absorber is, of its 15 LDU, when its wheel first meets the lid.
  const meets = (turned: number): number[] => {
    const c = new Checked(swingArm(turned));
    const springs = c.motion.drivers.filter((d) => d.by === "spring");
    assert.deepEqual(springs.map((d) => c.view.part(d.id).label).sort(), ["shock absorber", "shock absorber#2"], `turned ${turned}`);
    assert.deepEqual([...new Set(c.codes)], ["sweep-collision"], messages(c.errors));
    return springs.map((d) => {
      const [low, high] = d.joint.range!;
      near(travelOf(d)[0], low, 0.01);
      near(travelOf(d)[1], high, 0.01);
      const wheels = c.of("sweep-collision").filter((x) => x.message.includes(`when shock absorber ${d.id} `));
      assert.ok(wheels.length > 0 && wheels.every((x) => partsOf(x).includes("86652c01")), messages(wheels));
      return Math.max(...wheels.map(positionOf)) - low;
    });
  };
  const [level, ...rest] = [0, 0.5, -0.5].map(meets);
  for (const other of rest) other.forEach((v, i) => near(v, level[i], 0.2));
});

test("a shock absorber whose arms push a drive shaft through its joints is followed through its whole travel", SKIP, () => {
  const c = new Checked(driveShaft());
  assert.equal(messages([...c.errors, ...c.of("spring-short")]), "");
  const d = c.driver("shock absorber");
  const [low, high] = d.joint.range!;
  near(travelOf(d)[0], low, 0.01);
  near(travelOf(d)[1], high, 0.01);
  // No free movement of the analysis moves the shock absorber.
  assert.ok(c.motion.analysis.movements.every((m) => Math.abs(m.motion[d.drive!.coord]) < 1e-6));
});

test("a shock absorber that is followed through a part of its travel or none of it is named with how far", SKIP, () => {
  const frame = (name: string, draw: (s: Sketch) => void): Checked => {
    const s = new Sketch(name, { stepLimit: null });
    s.beam("3703", [-7, 0, 0], "+x");
    draw(s);
    return new Checked(f.built(s));
  };
  // Both eyes on the frame.
  const still = frame("held shock absorber", (s) => {
    for (const x of [-3, 2]) s.on("3673", [x, 0, 0.5], "z");
    s.part("731c05", { hole0: [-3, 0, 1], hole1: [2, 0, 1] }, { axis: "z" });
  });
  const [none, ...more] = still.of("spring-short");
  assert.deepEqual([none.severity, partsOf(none), more], ["warning", ["731c05"], []]);
  assert.match(none.message, /^shock absorber p\d+ \(731c05\) was followed through none of its -5\.0 to 10\.0 LDU, /);

  // An arm of 1 stud that points at the other eye, 6 studs from its pin, before the shock absorber is all the way in.
  const arm = frame("short arm", (s) => {
    const tip: [number, number] = turned([-3, 0, 0], [-4, 0, 0], "z", 40).slice(0, 2) as [number, number];
    s.on("3673", [-4, 0, 0.5], "z");
    s.beam("43857", [-4, 0, 1], [...tip, 1], { axis: "z" });
    s.on("3673", [...tip, 1.5], "z");
    s.on("3706", [2, 0, 1], "z");
    s.part("731c05", { hole0: [2, 0, 2], hole1: [...tip, 2] }, { axis: "z" });
  });
  const [cut, ...others] = arm.of("spring-short");
  assert.deepEqual([cut.severity, others], ["warning", []]);
  // 5.5 LDU bring the arm in line with it, and 0.5 more count as bound.
  assert.match(cut.message, /^shock absorber p\d+ \(731c05\) was followed only from -6\.0 to 4\.5 LDU of its -10\.5 to 4\.5 LDU, so what it moves beyond is not checked: the joint of .* binds$/);

  for (const name of ["sprung corner", "steered corner"]) assert.deepEqual(rig(name).of("spring-short"), [], name);
});

test("a motor that moves nothing is told so in a model on springs too", SKIP, () => {
  const c = new Checked(hingedArms());
  assert.equal(c.driver("motor").runs.length, 5, "followed at rest and with either shock absorber at either end");
  assert.deepEqual(c.of("function-still").map((x) => [x.severity, partsOf(x)]), [["warning", ["99499c01"]]]);
  assert.deepEqual(c.train("motor").moves, [c.part("motor shaft").id]);
});

test("a motor that would stretch a shock absorber binds", SKIP, () => {
  // A crank of two studs on a shock absorber whose other eye stands: 15 LDU of travel for a stroke of 80, which passes its long end both ways.
  const crank = (hand: boolean): Checked => {
    const s = new Sketch("crank on a shock absorber", { stepLimit: null });
    s.beam("3703", [-7, -0.5, 0], "+x");
    if (!hand) {
      for (const x of [-1, 1]) s.on("2780", [x, -0.5, -0.5], "z");
      s.on("58121c01", [0, -0.5, -1], "z", { up: "-y", front: "+z", label: "drive", function: "Pump" });
    }
    s.on("3705", [0, -0.5, 0.5], "z");
    const tip: [number, number] = [2 * 0.8125, -0.5 + 2 * Math.sqrt(1 - 0.8125 ** 2)];
    s.beam("6632", [0, -0.5, 1.75], [...tip, 1.75], { axis: "z", ...(hand ? { label: "drive", function: "Pump" } : {}) });
    s.on("4519", [...tip, 2.75], "z");
    s.on("3706", [7, -0.5, 1.5], "z");
    s.part("731c05", { hole0: [...tip, 3], hole1: [7, -0.5, 3] }, { axis: "z", label: "shock" });
    return new Checked(f.built(s));
  };
  const motor = crank(false);
  const [bound, ...more] = motor.of("binds");
  assert.deepEqual(more, []);
  assert.match(bound.message, /the shock absorber p\d+ \(731c05\) is at the end of its travel/);
  assert.deepEqual([bound.parts.some((p) => p.id === motor.part("shock").id), motor.of("drawn-off")], [true, []]);
  const hand = crank(true);
  assert.deepEqual([hand.of("binds"), hand.of("unswept")], [[], []]);
  for (const c of [motor, hand]) {
    const d = c.driver("drive");
    const { mech, net } = c.motion.analysis;
    const spring = net.joints.find((j) => j.spring)!;
    const stands = d.runs[0].states.map((x) => standing(mech, x, spring));
    assert.ok(stands.every((v) => v > spring.range![0] && v < spring.range![1] + 0.01), `${Math.min(...stands)} ${Math.max(...stands)}`);
    near(travelOf(d)[0], 0, 0.1);
    near(travelOf(d)[1], 71, 2);
  }
  // A hand that works a sprung wheel feels the spring at both ends of its travel.
  const json = toModelJson(corner());
  json.parts.find((p) => p.label === "upper arm")!.function = "Suspension";
  const wheel = new Checked(json);
  assert.deepEqual([wheel.of("binds"), wheel.of("unswept"), wheel.driver("Suspension").runs[0].ends.map((e) => e!.kind)], [[], [], ["range", "range"]]);
});

test("a screw's stroke is swept from end to end and swings its arm", SKIP, () => {
  const { m, actuator, arm } = f.actuatorArm({ drive: "58121c01" });
  const c = once("arm", () => m);
  assert.deepEqual([c.errors, c.of("unmodelled")], [[], []]);
  const d = c.driver();
  const [low, high] = travelOf(d);
  near(low, -4516, 20);
  near(high, 5205, 20);
  assert.ok(d.train!.ends.every((e) => /the actuator's stroke/.test(e!)), String(d.train!.ends));
  assert.deepEqual(d.train!.actuators.map((a) => a.part), [actuator.key]);
  for (const [k, end] of d.train!.actuators[0].stroke.entries()) near(end, 100 * k, 0.01, "extension");
  assert.ok(d.train!.moves.includes(arm.key), d.train!.moves.join(" "));
});

test("the long actuator pushes its rod through 8 studs and raises its arm", SKIP, () => {
  for (const extension of [0, 4]) {
    const c = new Checked(longActuator(extension));
    assert.deepEqual(c.codes, [], messages(c.errors));
    const [{ actuators, moved, travel }] = c.report.trains;
    assert.deepEqual(actuators.map((a) => a.part), [c.part("actuator").id]);
    for (const [k, end] of actuators[0].stroke.entries()) near(end, 160 * k, 0.1, "extension");
    // Its travel is that by the fewest turns the range of its screw allows, its speed has both ends.
    near(travel![1] - travel![0], 42.9 * TURN, 2);
    for (const [seconds, turns] of [[actuators[0].secondsPerStroke, 42.9], [actuators[0].slowest!.secondsPerStroke, 53.1]]) near(seconds, (turns * 60) / 390, 1e-6);
    assert.ok(moved.some((m) => m.how === "swings" && c.view.part(m.part).label === "arm"), JSON.stringify(moved));
  }
});

test("an axle that a travel pushes past the bottom of its hole is a collision that says how far", SKIP, () => {
  const { m, joint } = f.actuatorArm({ drive: "58121c01", long: true });
  const c = new Checked(m);
  assert.deepEqual(findCollisions(c.view, builtZones(c.view)), [], "as built");
  assert.deepEqual(c.codes, ["sweep-collision"], messages(c.errors));
  const [pushed] = c.errors;
  const [, id, past] = /when motor \S+ \(58121c01\) is at -[\d.]+ degrees: (\S+) goes up to ([\d.]+) LDU past the bottom of axlehole0 of \S+, which is 20 LDU deep$/.exec(pushed.message) ?? [];
  assert.equal(c.view.part(id).part, "4519", pushed.message);
  assert.deepEqual(pushed.parts.map((p) => p.id).sort(), [id, joint!.key].sort());
  near(Number(past), 9.3, 0.3);
  assert.equal(pushed.fix, `Draw ${id} ${past} LDU less deep, or take one that much shorter, as long as it holds where the travel pulls it out.`);
  assert.doesNotMatch(messages(c.of("fit-slips")), /past/);
});

test("a driver that uses up its positions is an error, not a full turn", SKIP, () => {
  // A trolley's pinion on the first of twelve racks in a row: 960 LDU of rack, a position at most every 15 degrees.
  const s = new Sketch("long-rack", { stepLimit: null });
  s.layer(rect(0, -1, 48, 3), -2, { kind: "plate", layers: 2 });
  const [first] = Array.from({ length: 12 }, (_, k) => s.brick("3743", [4 * k, 0], 0));
  s.on("3705", [2, 1.1, 1], "z");
  s.on("3647", [2, 1.1, 0.5], "z", { label: "pinion" });
  s.part("32523", { hole1: [2, 1.1, 1.5] }, { axis: "z", front: "+x", guide: { by: first, along: "+x" }, label: "trolley" });
  s.on("3649", [2, 1.1, 2.5], "z", { function: "Travel", label: "crank" });
  const c = new Checked(f.built(s));
  assert.deepEqual(c.codes, ["unswept"], messages(c.errors));
  assert.match(c.errors[0].message, /without reaching an end or a full turn/);
  const [low, high] = travelOf(c.driver());
  near(Math.max(-low, high), 239 * 15, 1);
  assert.notEqual(c.train().travel, null);
});

test("a crank on a motor's own shaft is a drive of its own", SKIP, () => {
  const json = toModelJson(f.threeGearTrain((s) => s.beam("6632", [-3, 1.5, 2.25], "+y", { axis: "z", function: "By hand", label: "crank" })));
  json.parts.find((p) => p.label === "motor")!.function = "By motor";
  const c = new Checked(json);
  assert.deepEqual(c.report.trains.map((t) => [t.driver, t.hand, t.function]), [[c.part("motor").id, false, "By motor"], [c.part("crank").id, true, "By hand"]]);
  for (const name of ["motor", "crank"]) {
    const d = c.driver(name);
    near(d.runs[0].at[0], 0, 1e-9, name);
    near(d.runs[0].at.at(-1)!, 5 * TURN, 0.01, name);
    assert.deepEqual(d.runs[0].hits.map(({ a, b }) => [a.id, b.id].sort()), [[c.part("crank").id, c.part("idler").id].sort()], name);
  }
});

const ANYWHERE = (): boolean => true;

// Two real contacts of blind models: a gear, and the part beside it that its teeth cut into.
const CUTS = [
  { gear: "32270", part: "32140", rotation: [0.7008, -0.7134, 0, 0.7134, 0.7008, 0, 0, 0, 1] as Mat3, position: [20, -20, 40] as Vec3, depth: 1.19 },
  { gear: "76019", part: "3004", rotation: transpose([0, 0.668, 0.7441, 0, -0.7441, 0.668, 1, 0, 0]), position: mulVec(transpose([0, 0.668, 0.7441, 0, -0.7441, 0.668, 1, 0, 0]), [7.6281, 36.4117, 0]), depth: 0.9 },
];

test("two motors on one axle, and two cranks on one shaft, each have a drive", SKIP, () => {
  const s = new Sketch("two motors", { stepLimit: null });
  s.beam("3703", [-7, 0, 0], "+x", { label: "brick" });
  for (const x of [-1, 1]) s.on("6558", [x, 0, 0], "z");
  s.on("99499c01", [0, 0, -1], "z", { up: "+y", front: "+z", label: "one", function: "One" });
  s.on("99499c01", [0, 0, 1], "z", { up: "+y", front: "-z", label: "two", function: "Two" });
  s.on("4519", [0, 0, 0], "z", { label: "axle" });
  const c = new Checked(f.built(s));
  assert.equal(messages(c.errors), "");
  const { mech } = c.motion.analysis;
  const axle = mech.bodyOf(c.part("axle").id);
  // A quarter turn of each about its own axis: the two look at each other, so the axle turns opposite ways.
  const quarter = ["one", "two"].map((name) => {
    const [d, { runs: [{ at, states }] }] = [c.train(name), c.driver(name)];
    assert.deepEqual([d.locked, d.travel, d.shafts.map((x) => [x.ratio, x.rpm, x.direction])], [false, null, [[1, d.noLoadRpm, "same"]]], name);
    const k = at.findIndex((v) => v > 80 && v < 100);
    return mulVec(states[k].moves[axle].rotation, [1, 0, 0]);
  });
  assert.ok(length(subVec(quarter[0], mulVec(rotationAbout([1, 0, 0], 180), quarter[1]))) < 1e-6 && Math.abs(quarter[0][1]) > 0.9, JSON.stringify(quarter));

  const shaft = new Sketch("two cranks", { stepLimit: null });
  shaft.beam("3703", [-7, 0, 0], "+x");
  shaft.on("3707", [0, 0, 0], "z");
  for (const [name, z] of [["left", -2.25], ["right", 2.25]] as const) shaft.beam("6632", [0, 0, z], "+x", { axis: "z", label: name, function: name });
  const h = new Checked(f.built(shaft));
  assert.equal(messages(h.errors), "");
  for (const name of ["left", "right"]) assert.deepEqual([h.train(name).hand, h.train(name).moves.includes(h.part(name === "left" ? "right" : "left").id)], [true, true], name);
});

// An arm between two stops, two studs under its motor: behind a gear, behind a slip clutch, behind a gear beside another arm's clutch, or behind a gear that a clutch gear only passes the turn on to. `beside`: another arm on the same motor, behind this gear, with posts in its way, one below its axle where none are given: degrees round that axle from the arm, studs from it, and whether it is marked as a stop. `wheel`: one on the motor's own shaft.
function stops(kind: "gear" | "clutch" | "elsewhere" | "passed on", beside?: { gear: "x187" | "76019"; posts?: [degrees: number, reach: number, stop?: true][]; wheel?: true }): Checked {
  const s = new Sketch(kind, { stepLimit: null });
  const rows = kind === "passed on" ? [1.5, -0.5, -2.5] : [1.5, -0.5];
  for (const y of rows) s.beam("3703", [-7, y, 0], "+x");
  for (const level of kind === "passed on" ? [0, 1, -4, -5] : [0, 1]) s.brick("3460", [-4, -0.5], level);
  for (const x of [-4, -2]) s.on("2780", [x, 1.5, -0.5], "z");
  s.on("58121c01", [-3, 1.5, -1], "z", { up: "+y", front: "+z", function: "Arm", label: "motor" });
  s.on("3706", [-3, 1.5, 1], "z");
  s.on("3647", [-3, 1.5, 1], "z");
  const y = rows.at(-1)!;
  s.on("3705", [-3, -0.5, 1.5], "z");
  s.on(kind === "clutch" || kind === "passed on" ? "76019" : "x187", [-3, -0.5, 1], "z", { label: "gear" });
  if (kind === "passed on") {
    s.on("3705", [-3, y, 1.5], "z");
    s.on("3647", [-3, y, 1], "z");
  }
  s.beam("6632", [-3, y, 2.75], "-y", { axis: "z", label: "arm" });
  for (const x of [-5, -1]) {
    s.on("3705", [x, y, 1.5], "z");
    s.on("3713", [x, y, 3], "z", { stop: true });
  }
  if (kind === "elsewhere") {
    s.on("3647", [-3, 1.5, 2], "z");
    s.on("3706", [-1, 1.5, 2.5], "z");
    s.on("76019", [-1, 1.5, 2], "z", { label: "other gear" });
    s.beam("6632", [-1, 1.5, 4.25], "+y", { axis: "z", label: "other arm" });
  }
  if (beside) {
    s.on("3647", [-3, 1.5, 3], "z");
    s.on("3707", [-1, 1.5, 2.5], "z");
    s.on(beside.gear, [-1, 1.5, 3], "z", { label: "other gear" });
    s.beam("6632", [-1, 1.5, 4.25], "+y", { axis: "z", label: "other arm" });
    if (beside.wheel) s.on("4185", [-3, 1.5, 3.75], "z");
    for (const [degrees, reach, stop] of beside.posts ?? [[180, 2]]) s.on("3705", [-1 + reach * Math.sin(degrees / DEGREES), 1.5 + reach * Math.cos(degrees / DEGREES), 4.5], "z", { label: "post", ...(stop && { stop }) });
  }
  return new Checked(f.built(s));
}

test("a stop holds only what a slip clutch protects", SKIP, () => {
  const behindSlip = (c: Checked): string[] => c.train("motor").shafts.filter((x) => x.slips.length > 0).flatMap((x) => x.parts.map((id) => c.view.part(id).label!)).filter((l) => ["gear", "arm", "other gear", "other arm"].includes(l));
  for (const [kind, behind, ends] of [["gear", [], 0], ["clutch", ["gear", "arm"], 2], ["elsewhere", ["other gear", "other arm"], 0], ["passed on", ["gear"], 0]] as const) {
    const c = stops(kind);
    assert.deepEqual(behindSlip(c), behind, kind);
    assert.equal(c.of("clutch-stop").length, ends, kind);
    const hit = c.of("sweep-collision").some((x) => partsOf(x).includes("6632") && partsOf(x).includes("3713"));
    assert.equal(hit, ends === 0, `${kind}: ${messages(c.findings)}`);
    if (kind === "elsewhere") assert.deepEqual(travelOf(c.driver("motor")).map(Math.round), [0, 1080]);
  }
});

test("what a clutch does not protect is swept on when it slips", SKIP, () => {
  // Each stop, by the clutch that slips there and how far the joint past it has turned.
  const slips = (c: Checked): [string, number][] => c.of("clutch-stop").map((x) => {
    const [, clutch, degrees] = /^the joint past slip clutch (\S+) turns (-?\d+) degrees/.exec(x.message)!;
    return [c.view.part(clutch).label!, Number(degrees)];
  });
  // The other arm behind a gear, and behind a clutch of its own, which goes on turning it.
  for (const gear of ["x187", "76019"] as const) {
    const c = stops("clutch", { gear });
    const [hit, ...more] = c.of("sweep-collision").filter((x) => x.parts.some((p) => p.id === c.part("post").id));
    assert.deepEqual([hit?.parts.length, more], [2, []], `${gear}: ${messages(c.findings)}`);
    assert.deepEqual(slips(c), [["gear", -65], ["gear", 65]], gear);
    assert.ok(hit.parts.some((p) => p.id === c.part("other arm").id));
    near(Math.abs(positionOf(hit)), 676, 5, gear);
    assert.match(hit.message, /with its clutch slipping at -?\d+ degrees is at -?[\d.]+ degrees$/);
  }
  // The other arm meets its post within 5 degrees before the first arm's stop, where nothing is told yet, and goes on into it.
  const late = stops("clutch", { gear: "x187", posts: [[85, 2]] });
  assert.deepEqual([late.codes, hitsOn(late, "post").length], [["sweep-collision"], 1], messages(late.findings));
  // Behind a clutch of its own it meets a post just before its own stop and stands there while the motor goes on.
  const beforeStop = stops("clutch", { gear: "76019", posts: [[120, 2, true], [-120, 2, true], [144, 1]], wheel: true });
  assert.deepEqual([beforeStop.codes, slips(beforeStop).map(([clutch]) => clutch)], [[], ["gear", "gear", "other gear", "other gear"]], messages(beforeStop.findings));
  const both = stops("clutch", { gear: "76019", posts: [[180, 2, true]] });
  assert.deepEqual(slips(both), [["gear", -65], ["gear", 65], ["other gear", -159], ["other gear", 160]]);
  assert.deepEqual(hitsOn(both, "post"), []);
  // From stop to stop, past a clutch that turns two arms, and two clutches that hold one arm only together.
  const [row, after, beside] = (["row", "after", "beside"] as const).map(severalClutches);
  assert.deepEqual([...new Set(slips(row).map(([clutch]) => clutch))], ["first", "second"], messages(row.findings));
  assert.equal(hitsOn(row, "post").length, 1, messages(row.findings));
  assert.deepEqual([...new Set(slips(after).map(([clutch]) => clutch))], ["second"], messages(after.findings));
  assert.equal(hitsOn(after, "post").length, 1, messages(after.findings));
  assert.match(messages(beside.of("clutch-stop")), new RegExp(`past slip clutch ${beside.part("first").id}, ${beside.part("second").id} turns`));
  // Without anything else on the motor the clutch slips and nothing goes on.
  assert.equal(stops("clutch").driver("motor").runs.length, 1);
});

// A motor's 8t and the 24t gears it turns, each on an axle that two Technic bricks bear, tied by a plate at either end; the first gear stands at x -3 and each meshes with the one before it. `backwards`: the last is drawn first.
function gearRow(gears: [x: number, id: string, label: string][], more: (s: Sketch) => void, backwards = false): Checked {
  const s = new Sketch("gear row", { stepLimit: null });
  for (const z of [0, 6]) s.beam("3703", [-9, -0.5, z], "+x");
  for (const x of [-10, 5]) s.brick("3460", [x, -0.5], 0, { turn: 90 });
  s.brick("58120c01", [-4, -5.5], 0, { label: "motor" });
  s.on("3705", [-3, 1.5, 1.5], "z");
  s.on("3647", [-3, 1.5, 1], "z");
  for (const [x, id, label] of backwards ? gears.toReversed() : gears) {
    s.on("3707", [x, -0.5, 3], "z");
    s.on(id, [x, -0.5, 1], "z", { label });
  }
  more(s);
  const c = new Checked(f.built(s));
  assert.equal(messages(findCollisions(c.view, builtZones(c.view))), "", "as built");
  return c;
}

// An arm on the axle at x, with a stop 2 studs to either side.
function stoppedArm(s: Sketch, x: number): void {
  s.beam("6632", [x, -0.5, 4.25], "-y", { axis: "z" });
  for (const side of [-2, 2]) {
    s.on("3705", [x + side, -0.5, 5.75], "z");
    s.on("3713", [x + side, -0.5, 4.5], "z", { stop: true });
  }
}

test("of two slip clutches that mesh both slip, whichever is drawn first", SKIP, () => {
  // The motor's 8t, one clutch gear and a second, whose axle turns an arm between two stops.
  for (const backwards of [false, true]) {
    const c = gearRow([[-3, "76019", "first"], [0, "76019", "second"]], (s) => stoppedArm(s, 0), backwards);
    assert.deepEqual(c.errors, [], `drawn backwards: ${backwards}`);
    const stopped = c.of("clutch-stop").map((x) => x.message);
    assert.equal(stopped.length, 2);
    for (const message of stopped) assert.match(message, new RegExp(`^the joint past slip clutch ${c.part("second").id} turns -?6[45] degrees `));
  }
});

test("what the teeth of a slipping clutch gear turn is swept once round", SKIP, () => {
  // An arm on the last gear meets a post 2 studs beside it when the motor has turned 754 degrees; the first gear's clutch slips at -196 and 193. `up`: the post stands to the left of an arm that points up. `stopped`: the first gear's arm stands between two stops. Returned: where the arm meets the post, from the built pose.
  const turned = (gears: string[], { up = false, stopped = true } = {}): [Checked, number] => {
    const step = up ? -3 : 3;
    const last = -3 + step * (gears.length - 1);
    const c = gearRow(gears.map((id, n) => [-3 + step * n, id, `gear ${n}`]), (s) => {
      if (stopped) stoppedArm(s, -3);
      else s.beam("6632", [-3, -0.5, 4.25], "-y", { axis: "z" });
      s.beam("6632", [last, -0.5, 2.25], up ? "+y" : "-y", { axis: "z", label: "arm" });
      s.on("3705", [last + (up ? -2 : 2), -0.5, 1], "z", { label: "post" });
    });
    const what = `${gears.join(", ")}, up: ${up}, stopped: ${stopped}: ${messages(c.findings)}`;
    assert.equal(c.of("clutch-stop").length, stopped ? 2 : 0, what);
    assert.deepEqual([c.errors.length, hitsOn(c, "post").length, hitsOn(c, "arm").length], [1, 1, 1], what);
    const slipped = Number(/with its clutch slipping at (-?\d+) degrees/.exec(c.errors[0].message)?.[1] ?? 0);
    assert.equal(slipped !== 0, stopped, what);
    return [c, slipped + positionOf(c.errors[0])];
  };
  // Behind a clutch gear, on either side of it, behind two in a row, and behind one that nothing stops.
  for (const [gears, how] of [[["76019", "x187"], {}], [["76019", "x187"], { up: true }], [["76019", "76019"], {}], [["76019", "x187"], { stopped: false }]] as const) {
    const [c, at] = turned([...gears], how);
    near(at, 754, 15, gears.join(", "));
    assert.deepEqual(unfinished(c, c.part("motor").id), []);
  }
});

test("two parts collide from 2 LDU³ on", SKIP, () => {
  const meet = (a: string, b: string, rotation: Mat3, position: Vec3): number => {
    const [pa, pb] = placed([a, [0, 0, 0]], [b, [1000, 0, 0]]).parts;
    return collide(pa, pa, pb, { rotation, position }, ANYWHERE)?.volume ?? 0;
  };
  near(meet("2730", "3010", [0, 0.9549, 0.2969, 0, -0.2969, 0.9549, 1, 0, 0], [-119.0449, 37.7849, -30]), 19, 0.5);
  near(meet("32140", "32270", CUTS[0].rotation, CUTS[0].position), 17.9, 0.1);
  near(meet("76019", "3004", [0, 0.668, 0.7441, 0, -0.7441, 0.668, 1, 0, 0], [-7.6281, -36.4117, 0]), 18, 0.1);
  // The first of them turned back in small steps, until nothing is shared.
  const [beam, brick] = placed(["2730", [0, 0, 0]], ["3010", [1000, 0, 0]]).parts;
  const shared = Array.from({ length: 40 }, (_, n) => {
    const at: Placement = { rotation: [0, 0.9549, 0.2969, 0, -0.2969, 0.9549, 1, 0, 0], position: [-119.0449, 37.7849 + n / 20, -30] };
    const volume = overlap(beam.catalog, beam, brick.catalog, at, 1, ANYWHERE)?.volume ?? 0;
    assert.equal(collide(beam, beam, brick, at, ANYWHERE)?.volume ?? 0, volume < 2 ? 0 : volume, String(volume));
    return volume;
  });
  assert.ok(shared.some((v) => v > 0 && v < 2) && shared.some((v) => v >= 2 && v < 12), shared.join(" "));
});

const pairOf = ({ parts }: { parts: { id: string }[] }): string => parts.map((p) => p.id).sort().join("|");

// A model as it is drawn in a state of a sweep, checked for collisions: the pairs of parts, those that collide as built left out.
function collidingIn(c: Checked, { moves }: State): Set<string> {
  const pairs = (v: ModelView): string[] => findCollisions(v, builtZones(v)).map(pairOf);
  const { mech } = c.motion.analysis;
  const drawn = new ModelView(c.view.json);
  drawn.parts.forEach((p) => Object.assign(p, moved(p, moves[mech.bodyOf(p.id)])));
  const built = pairs(c.view);
  return new Set(pairs(drawn).filter((x) => !built.includes(x)));
}
// The output's thin arm of 4 comes round past the end of a worm that stands across its way: the thread reaches 4 LDU over the arm's tip and, by the parts' meshes, `cut` LDU into its face, or leaves a gap where that is negative.
function armPastWorm(cut: number): Checked {
  const json = toModelJson(f.threeGearTrain((s) => s.beam("32449", [1, -0.5, 2.25], "-y", { axis: "z", label: "arm" })));
  json.parts.push({ id: "worm", part: "4716", color: 0, rotation: rotationAbout([1, 0, 0], 90), position: [20, -75, -62.7 + cut] });
  return new Checked(json);
}

test("a worm whose thread cuts into a part that passes it collides, and one beside a gap does not", SKIP, () => {
  const c = armPastWorm(1.8);
  assert.deepEqual(c.codes, ["sweep-collision"], messages(c.errors));
  assert.match(c.errors[0].message, /^the teeth of worm \(4716\) cut 0\.8 mm into \S+ \(32449\) at .* when motor \S+ \(58120c01\) is at [\d.]+ degrees$/);
  const [{ states, at, hits }] = c.driver().runs;
  const cutting = at.filter((_, k) => collidingIn(c, states[k]).has(pairOf(c.errors[0])));
  assert.ok(cutting.length > 0 && hits[0].at <= cutting[0], `${cutting}, not from ${hits[0].at}`);
  assert.equal(messages(armPastWorm(-0.5).errors), "");
});

test("the sweep refuses a state where the collision check refuses the model drawn in it, and no other but for a gear's teeth", SKIP, () => {
  const models: Record<string, Checked> = {
    ...Object.fromEntries(["steering", "slider", "parallelogram", "carriage with a servo"].map((name) => [name, rig(name)])),
    "sprung axle": new Checked(sprungAxle(1)), "arm past a worm": armPastWorm(1.8), "arm before a worm": armPastWorm(-0.5), "arm with a bar": new Checked(f.armWithBar("rigid").m),
  };
  let met = 0;
  for (const [name, c] of Object.entries(models)) {
    const runs = c.motion.drivers.flatMap((d) => d.runs.map((r) => ({ r, refused: r.states.map((s) => collidingIn(c, s)) })));
    const hits = runs.flatMap(({ r }) => r.hits.map((h) => ({ h, pair: pairOf({ parts: [h.a, h.b] }) })));
    const drawn = new Set(runs.flatMap(({ refused }) => refused.flatMap((x) => [...x])));
    assert.deepEqual([...new Set(hits.filter(({ h, pair }) => h.contact.teeth === null || drawn.has(pair)).map((x) => x.pair))].sort(), [...drawn].sort(), name);
    met += drawn.size;
    // On the way to the position a hit names the pair is clear in every state, and from there it collides.
    for (const { r, refused } of runs) for (const h of r.hits.filter((x) => x.contact.teeth === null)) {
      const pair = pairOf({ parts: [h.a, h.b] });
      const way = r.at.map((at, k) => ({ far: at * Math.sign(h.at), hit: refused[k].has(pair) })).filter((x) => x.far >= 0).sort((x, y) => x.far - y.far);
      assert.equal(way.find((x) => x.hit), way.find((x) => x.far >= Math.abs(h.at)), `${name}: ${pair} at ${h.at}`);
    }
  }
  assert.ok(met >= 8, String(met));
});

// A real contact with the part at the origin and the gear turned further about its own axis.
function cutTurned({ gear, part, rotation, position }: (typeof CUTS)[number], degrees: number): { at: Placement; depth: number; volume: number } {
  const view = placed([part, [0, 0, 0]], [gear, [1000, 0, 0]]);
  const [own] = gearsOf(view).gears;
  const at = { rotation: mulMat(rotation, rotationAbout(own.line.axis, degrees)), position };
  return { at, depth: teethIn(ringOf(own), at, view.parts[0], view.parts[0], ANYWHERE)?.depth ?? 0, volume: overlap(own.part.catalog, at, view.parts[0].catalog, view.parts[0], 1, ANYWHERE)?.volume ?? 0 };
}

test("teeth that cut into the part beside them are a contact in every position", SKIP, () => {
  for (const cut of CUTS) {
    const turned = Array.from({ length: 9 }, (_, n) => cutTurned(cut, 3 * n));
    for (const [n, x] of turned.entries()) near(x.depth, cut.depth, 0.05, `${cut.gear} in ${cut.part}, turned by ${3 * n}`);
    assert.ok(turned.some((x) => x.volume >= 12) && turned.some((x) => x.volume < 1), JSON.stringify(turned.map((x) => x.volume)));
  }
  near(cutTurned({ gear: "3648", part: "32140", rotation: IDENTITY, position: [0, -40, 40], depth: 0.26 }, 0).depth, 0.26, 0.05);
  assert.deepEqual(rig("carriage with a rack").of("sweep-collision").filter((x) => x.parts.some((p) => p.part === "3647")), []);
  assert.deepEqual(rig("carriage with two racks").of("sweep-collision").filter((x) => x.parts.some((p) => p.part === "3647")), []);
});

test("a gear that cuts into the part beside it is one collision, by the depth of its teeth", SKIP, () => {
  // The bent beam of a real contact stands beside a gear on the motor's axle, which is drawn so that it overlaps too little to be a collision as built.
  const beside = (id: string, at: Placement): Checked => {
    const json = toModelJson(f.threeGearTrain((s) => s.on(id, [-3, 1.5, 2.5], "z", { label: "gear" })));
    const gear = json.parts.find((p) => p.label === "gear")!;
    const rotation = mulMat(gear.rotation, transpose(at.rotation));
    json.parts.push({ id: "beam", part: "32140", color: 0, rotation, position: subVec(gear.position, mulVec(rotation, at.position)) });
    return new Checked(json);
  };
  let clear = 0;
  for (let n = 0; n < 10; n += 1) {
    const { at, volume } = cutTurned(CUTS[0], 3 * n);
    if (volume >= 2) continue;
    clear += 1;
    const c = beside("32270", at);
    assert.deepEqual(c.codes, ["sweep-collision"], `${3 * n}: ${messages(c.errors)}`);
    assert.match(c.errors[0].message, /^the teeth of \S+ \(32270\) cut 0\.9 mm into beam \(32140\) at .* when motor \S+ \(58120c01\) is at [\d.]+ degrees$/);
    assert.deepEqual([partsOf(c.errors[0]), c.errors[0].volume], [["32270", "32140"], undefined]);
  }
  assert.ok(clear > 1, String(clear));
  // Teeth that reach 0.26 LDU into the solid only brush it, although drawn a little further on they share more with it than two parts may; as drawn a gap between two stands there.
  const brushing = beside("3648", { rotation: rotationAbout([0, 0, 1], 7), position: [0, -40, 40] });
  assert.equal(messages(brushing.errors), "");
  const [run] = brushing.driver().runs;
  assert.ok(run.states.some((s) => collidingIn(brushing, s).size > 0));
});

test("what is no tooth of a gear collides with the part beside it like any other solid", SKIP, () => {
  // An axle parallel to the gear's own and 12 LDU from it, its end 2 LDU into the web between the hub and the teeth.
  const json = toModelJson(f.threeGearTrain((s) => s.on("3648", [-3, 1.5, 2.5], "z", { label: "gear" })));
  const [x, y, z] = json.parts.find((p) => p.label === "gear")!.position;
  json.parts.push({ id: "rod", part: "3705", color: 0, rotation: rotationAbout([0, 1, 0], 90), position: [x + 12, y, z - 48] });
  const c = new Checked(json);
  assert.deepEqual(c.codes, ["sweep-collision"], messages(c.errors));
  assert.ok(c.errors[0].volume! >= 2 && c.errors[0].volume! < 12, c.errors[0].message);
});

test("a flat contact is seen", SKIP, () => {
  const [brick, beam] = placed(["3001", [0, 0, 0]], ["32278", [0, 12, 29], [1, 0, 0, 0, 0, -1, 0, 1, 0]]).parts;
  const shared = (stride: Parameters<typeof overlap>[4]): number => overlap(brick.catalog, brick, beam.catalog, beam, stride, ANYWHERE)?.volume ?? 0;
  near(shared(1), 51, 0.5);
  near(shared(STAGGERED), 51, 5);
  assert.equal(shared(2), 0);
  assert.ok(collide(brick, brick, beam, beam, ANYWHERE));
});

test("a joint drawn beyond its bend limit is named once, and its drive is swept all the same", SKIP, () => {
  for (const [degrees, named] of [[25, 0], [25.5, 1], [40, 1], [70, 1]] as const) {
    const c = new Checked(placed(["92909", [0, 0, 0]], ["32494", [0, 0, 30], rotationAbout([1, 0, 0], degrees)]));
    const bent = c.of("joint-angle");
    assert.equal(bent.length, named, `${degrees}: ${messages(bent)}`);
    if (named === 0) continue;
    assert.equal(bent[0].severity, "warning");
    assert.match(bent[0].message, new RegExp(`^\\S+ \\(32494\\) is drawn bent by ${degrees.toFixed(1)} degrees and bends 25 \\(Eurobricks: LEGO Technic forum, thread 102914\\)$`));
    assert.deepEqual(partsOf(bent[0]), ["32494"]);
  }
  const { m, joint } = f.actuatorArm({ drive: "58121c01" });
  const view = new ModelView(toModelJson(m));
  for (const p of view.parts) if (p.record === joint!.key) p.catalog = { ...p.catalog, bendLimit: { degrees: 20, source: "test" } };
  const c = new Checked(view);
  assert.deepEqual(c.of("joint-angle").map((x) => x.parts.map((p) => p.id)), [[joint!.key]], messages(c.of("joint-angle")));
  const [low, high] = travelOf(c.driver());
  near(low, -4516, 20);
  near(high, 5205, 20);
  assert.ok(c.train().ends.every((e) => /the actuator's stroke/.test(e!)), String(c.train().ends));
});

test("of the joints whose limit nobody has measured the one that bends furthest is an info, and one that stays nearly straight is none", SKIP, () => {
  const turned = (id: string, degrees: number): Checked => {
    const s = new Sketch("joint on a crank", { stepLimit: null });
    s.brick("3701", [-2, 0], 0);
    s.on("3706", [0, 0.7, 0.5], "z");
    s.beam("6632", [0, 0.7, 2.75], "+x", { axis: "z", function: "Turn" });
    s.part(id, { axlehole0: [0, 0.7, -1.5] }, { axis: "-z", bend: [degrees, 0], label: "joint" });
    return new Checked(f.built(s));
  };
  const said = (c: Checked): string[] => c.of("joint-angle").map((x) => `${x.severity} ${x.message.replace(/^\S+ /, "")}`);
  assert.deepEqual(said(turned("9244c01", 120)), ["info (9244c01) bends by up to 120 degrees, and nobody has measured how far it can"]);
  assert.deepEqual(said(turned("9244c01", 8)), []);
  assert.deepEqual(said(turned("62520c01", 40)), [], "its limit is measured");
  // Drawn bent by 40 degrees, and bent 12.1 further by its elbow.
  assert.deepEqual(said(rig("elbow and gripper")), ["info (9244c01) bends by up to 52 degrees, and nobody has measured how far it can"]);
});

test("a hub too deep in its bearing collides", SKIP, () => {
  for (const [z, collisions] of [[-30, 0], [-25, 1]] as const) {
    const view = placed(["23801", [0, 0, 0]], ["92909", [0, 0, z]]);
    assert.equal(findCollisions(view, builtZones(view)).length, collisions, `hub at ${z}`);
  }
});

test("hub 35189 turns in bearings 23801, 65766 and 11950 like 92909", SKIP, () => {
  for (const bearing of ["23801", "65766", "11950"]) for (const hub of ["35189", "92909"]) {
    const { joints } = networkOf(placed([bearing, [0, 0, 0]], [hub, [0, 0, -30]]), false);
    assert.deepEqual(joints.map((j) => [j.type, j.axis.map(Math.abs)]), [["revolute", [0, 0, 1]]], `${hub} in ${bearing}`);
  }
});

test("a catch with four lobes holds its ring in each quarter turn", SKIP, () => {
  const catches = (quarter: number, along: number, beside = 2 * STUD): number => {
    const { couplings } = networkOf(placed(["35188", [0, 0, 0], rotationAbout([0, 0, 1], 90 * quarter)], ["18947", [beside, 0, along]]), false);
    return couplings.filter((c) => c.kind === "catch").length;
  };
  // The lobe that points to the ring after no, one, two and three quarter turns.
  for (const [quarter, along] of [0, -10, 0, 10].entries()) {
    assert.equal(catches(quarter, along), 1, `${quarter} quarter turns, the ring at ${along}`);
    assert.equal(catches(quarter, along + 10), 0, `${quarter} quarter turns, the ring at ${along + 10}`);
    assert.equal(catches(quarter, along, 46), 0, `${quarter} quarter turns, the ring 46 LDU away, where the lobe ends outside its groove`);
  }
});

test("a catch that slides its ring does not collide with it on the way, a lobe beside the groove does as drawn", SKIP, () => {
  const drawn = (c: Checked): Finding[] => findCollisions(c.view, builtZones(c.view));
  // The four quarters of a rotary catch, each with its ring in the lobe over it.
  for (const [quarters, slide] of [[0, 0], [1, 10], [2, 0], [3, -10]] as const) {
    const c = new Checked(shifter(quarters, slide));
    assert.equal(messages([...drawn(c), ...c.errors]), "", `${quarters} quarter turns`);
    assert.equal(c.train("Shift").travel, null, "all the way round");
  }
  for (const [quarters, slide] of [[0, 10], [1, 0], [3, 10]] as const) assert.deepEqual(drawn(new Checked(shifter(quarters, slide))).map((x) => partsOf(x).sort()), [["18947", "35188"]], `${quarters} quarter turns, the ring at ${slide}`);
  // A catch with one tip, on a shaft across, takes its ring along.
  const c = new Checked(gearbox("neutral", (s) => s.beam("6632", [1, 0, 0], "-y", { axis: "x", function: "Shift" })));
  assert.equal(messages(c.errors), "");
  const ring = c.motion.analysis.mech.bodyOf(c.part("ring").id);
  assert.ok(Math.max(...c.driver("Shift").runs[0].states.map((s) => length(s.moves[ring].shift))) > 9, "the ring slides to its last detent");
});

test("a driving ring stands in a clutch gear's dogs to their depth and no deeper", SKIP, () => {
  for (const [inside, collides] of [[4, false], [11, false], [13, true]] as const) {
    const s = new Sketch("ring");
    s.on("6538b", [0, 0, 0], "z");
    s.on("32073", [0, 0, 2.5], "z");
    s.on("6542b", [0, 0, 1.5], "+z");
    s.part("6539", { cyl0: [0, 0, inside / STUD] }, { axis: "z", up: [1, -1, 0] });
    const view = new ModelView(toModelJson(f.built(s)));
    const pair = findCollisions(view, builtZones(view)).filter((x) => x.parts.every((p) => p.part === "6539" || p.part === "6542b"));
    assert.equal(pair.length > 0, collides, `${inside} LDU: ${messages(pair)}`);
  }
  // The dogs of the three-stud ring stand 2 LDU less inside than it is slid.
  for (const [slide, gear, collides] of [[10, "18946", false], [11, "18946", true], [-10, "35185", false], [-11, "35185", true]] as const) {
    const view = new ModelView(toModelJson(ring3(slide)));
    const pair = findCollisions(view, builtZones(view)).filter((x) => x.parts.every((p) => p.part === "18947" || p.part === gear));
    assert.equal(pair.length > 0, collides, `${gear}, slid by ${slide}: ${messages(pair)}`);
  }
});

// What the motor turns through a three-stud ring slid by so many LDU: the ring and the output at the ratio, or with null nothing.
function ringTurns(slide: number, ratio: number | null, gears?: number, pair?: [string, string]): void {
  const c = new Checked(ring3(slide, gears, pair));
  assert.equal(messages([...c.errors, ...c.of("sweep-collision"), ...c.of("loose-drive")]), "", `ring at ${slide}`);
  const ring = c.train().shafts.find((x) => x.parts.includes(c.part("ring").id));
  if (ratio === null) {
    assert.equal(ring, undefined, "in the middle the motor turns no ring");
    return;
  }
  near(ring!.ratio, ratio, 0.001, `ring at ${slide}`);
  const { mech, at } = c.motion.analysis;
  const [output, frame] = ["output", "frame"].map((l) => mech.bodyOf(c.part(l).id));
  near(1 / turnsOf(mech.velocity(at, c.driver().drive!.rate), output, frame), ratio, 0.001, `output with the ring at ${slide}`);
}

test("a three-stud ring turns the clutch gear it stands in and neither from the middle", SKIP, () => {
  for (const [slide, ratio] of [[10, 1], [0, null], [-10, 5 / 3]] as const) ringTurns(slide, ratio);
});

test("a clutch gear with dogs on one side alone takes the ring there, and its other side meets the ring as a solid", SKIP, () => {
  for (const [dir, turns] of [["-z", true], ["+z", false]] as const) {
    const s = new Sketch("one side", { buy: true });
    s.on("18948", [0, 0, 0], "z");
    s.on("32073", [0, 0, -2.5], "z");
    s.on("3590", [0, 0, -2.5], dir);
    s.part("18947", { cyl0: [0, 0, -0.5] }, { axis: "z", up: [1, -1, 0] });
    s.step("");
    const view = new ModelView(toModelJson(f.built(s)));
    assert.deepEqual(RING.couplings(view).map((c) => c.kind), turns ? ["dogs"] : [], dir);
    const pair = findCollisions(view, builtZones(view)).filter((x) => x.parts.every((p) => p.part === "18947" || p.part === "3590"));
    assert.equal(pair.length > 0, !turns, `${dir}: ${messages(pair)}`);
  }
});

test("a gear meshes with the teeth of a clutch gear with a long side, and beside that side it collides", SKIP, () => {
  for (const [z, meshes] of [[-5, true], [0, true], [5, true], [10, false], [20, false]] as const) {
    for (const phase of [0, 11.25, 22.5, 33.75]) {
      const items = [
        { part: getPart("3590"), color: 71, position: [0, 0, 0] as Vec3, rotation: IDENTITY },
        { part: getPart("3647"), color: 71, position: [25, 0, z] as Vec3, rotation: rotationAbout([0, 0, 1], phase) },
      ];
      const view = new ModelView(toModelJson(Model.fromPlacements("beside", [{ text: "", items }])));
      assert.deepEqual([meshesIn(view).meshes.length === 1, findCollisions(view, builtZones(view)).length === 0], [meshes, meshes], `${z} LDU along, turned ${phase}`);
    }
  }
});

test("a clutch gear with 24 teeth is turned by the ring that stands in it", SKIP, () => {
  for (const [slide, ratio] of [[10, 3], [0, null], [-10, 5 / 3]] as const) ringTurns(slide, ratio, 2, ["2471", "10928"]);
});

test("a gearbox with a driving ring can be placed from what the look-up says of its parts", SKIP, async () => {
  const numbers = async (id: string, pattern: RegExp): Promise<number[]> => {
    const answer = await lookup(["part", id]);
    const found = pattern.exec(answer);
    assert.ok(found, answer);
    return found.slice(1).map(Number);
  };
  const ringOf = (id: string): Promise<number[]> => numbers(id, /detents at (-[\d.]+), (0), ([\d.]+) from the joiner's middle; dogs on its end faces \(0,0,-[\d.]+\) and \(0,0,([\d.]+)\); groove round z at \(0,0,0\), radius ([\d.]+)\.\.([\d.]+),/);
  // The place on whole and half studs from the joiner's middle at which a gear is free of the ring in its middle detent, and at its last one turned by it and not touched by it at the bottom of the cavity.
  const placeOf = async (ring: string, gear: string): Promise<number> => {
    const [, middle, last, dogs] = await ringOf(ring);
    const [face, deep, least] = await numbers(gear, /cavity for a driving ring's dogs at its - end \(0,0,-([\d.]+)\), ([\d.]+) deep.*; they turn it from ([\d.]+) inside/);
    const inside = (detent: number, place: number): number => Number((detent + dogs - (place - face)).toFixed(4));
    const places = [0.5, 1, 1.5, 2, 2.5, 3].filter((at) => inside(middle, at) <= 0 && inside(last, at) >= least && inside(last, at) <= deep);
    assert.equal(places.length, 1, `${gear} beside ${ring}: ${places.join()}`);
    return places[0];
  };
  const gears = await placeOf("18947", "18946");
  assert.deepEqual([gears, await placeOf("18947", "35185"), await placeOf("6539", "6542b"), await placeOf("6539", "6542a")], [2, 2, 1.5, 1.5]);
  const [low, middle, high] = await ringOf("18947");
  for (const [detent, ratio] of [[high, 1], [middle, null], [low, 5 / 3]] as const) ringTurns(detent * STUD, ratio, gears);

  // The catch turns about its cross hole, 2 studs beside the ring's axis.
  const [pivot] = await numbers("6641", /x: axlehole0 \(0,0,([\d.]+)\)/);
  const [tip] = await numbers("6641", /its tip \(0,0,([\d.]+)\) rides in a driving ring's groove/);
  for (const ring of ["18947", "6539"]) {
    const [, , , , inner, outer] = await ringOf(ring);
    assert.ok(2 - (tip - pivot) >= inner && 2 - (tip - pivot) <= outer, ring);
  }
});

test("two turned parts overlap by what a count over all their cells gives", SKIP, () => {
  const next = seeded();
  const at = (reach: number): Placement => ({ rotation: ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as Vec3[]).reduce<Mat3>((r, axis) => mulMat(rotationAbout(axis, 180 * next()), r), IDENTITY), position: [reach * next(), reach * next(), reach * next()] });
  // A beam in a brick, and a beam in a frame, which leaves whole blocks of cells empty in the middle; the first of each is the smaller grid.
  for (const [small, large, reach] of [["32316", "3003", 40], ["32525", "64179", 60]] as const) {
    const [first, second] = [getPart(small), getPart(large)];
    const [ga, gb] = [voxelsOf(first), voxelsOf(second)];
    assert.ok(ga.cells.length <= gb.cells.length, `${small} is the smaller grid`);
    // Every `stride`th cell of the first in the second's solid, from the first in which their world boxes cross, or those with i + 3j + 5k divisible by 8.
    const count = (a: Placement, b: Placement, stride: number | typeof STAGGERED): number => {
      const step = stride === STAGGERED ? 1 : stride;
      const [boxA, boxB] = [worldBox(first, a), worldBox(second, b)];
      const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => mulVec(transpose(a.rotation), subVec([0, 1, 2].map((i) => ((k >> i) & 1 ? Math.min(boxA.max[i], boxB.max[i]) : Math.max(boxA.min[i], boxB.min[i]))) as Vec3, a.position)));
      const [i0, j0, k0] = [ga.nx, ga.ny, ga.nz].map((n, i) => Math.min(n - 1, Math.max(0, Math.floor((Math.min(...corners.map((c) => c[i])) - ga.origin[i]) / ga.h))));
      let cells = 0;
      for (let k = k0; k < ga.nz; k += step) for (let j = j0; j < ga.ny; j += step) for (let i = i0; i < ga.nx; i += step) {
        if ((stride === STAGGERED && (i + 3 * j + 5 * k) % 8 !== 0) || ga.cells[i + ga.nx * (j + ga.ny * k)] !== CORE) continue;
        const world = mulVec(a.rotation, [i, j, k].map((n, x) => ga.origin[x] + (n + 0.5) * ga.h) as Vec3).map((v, x) => v + a.position[x]) as Vec3;
        if (gb.at(...mulVec(transpose(b.rotation), subVec(world, b.position))) === CORE) cells += 1;
      }
      return cells * (stride === STAGGERED ? 8 * ga.h ** 3 : (ga.h * stride) ** 3);
    };
    let met = 0;
    for (let n = 0; n < 20; n += 1) {
      const [a, b] = [at(0), at(reach)];
      for (const stride of [1, 2, STAGGERED] as const) {
        const volume = overlap(first, a, second, b, stride, ANYWHERE)?.volume ?? 0;
        near(volume, count(a, b, stride), 1e-6, `${small} in ${large}, placement ${n}, stride ${stride}`);
        met += Number(volume > 0);
      }
    }
    assert.ok(met > 10, `${small} in ${large}: ${met}`);
  }
});

const ARMS = [{}, { second: "alike" }, { second: "offset" }, { second: "opposite" }, { second: "idle" }, { seat: 0.75 }, { hinged: true }, { obstacle: true }] as const;
const MODELS: Record<string, () => Model> = {
  mesh8and24: f.mesh8and24, mesh8and40: f.mesh8and40, meshTooFar: f.meshTooFar, meshTooClose: f.meshTooClose, floating: f.floating, pinInCross: f.pinInCross, realCollision: f.realCollision, overInventory: f.overInventory,
  lockedTriangle: f.lockedTriangle, threeGearTrain: () => f.threeGearTrain(), carriedGears: () => f.carriedGears().m, bindingLinkage: () => f.bindingLinkage(), "bindingLinkage, hinged": () => f.bindingLinkage({ hinged: true }), "bindingLinkage, servo": () => f.bindingLinkage({ motor: "99498c01" }),
  ...Object.fromEntries(["76019", "x187"].flatMap((gear) => [[true, true], [true, false], [false, false]].flatMap((stops) => [false, true].map((obstacle) => [`stoppedArm ${gear} ${stops} ${obstacle}`, () => f.stoppedArm(gear, stops as [boolean, boolean], obstacle)])))),
  xlGearPair: f.xlGearPair, "servoGearPair 0": () => f.servoGearPair("axlehole0"), "servoGearPair 1": () => f.servoGearPair("axlehole1"), "servoGearPair, arm at 90": () => f.servoGearPair("axlehole0", 90), "servoGearPair, arm at 180": () => f.servoGearPair("axlehole0", 180),
  "wallsOnShafts, gears": () => f.wallsOnShafts(true).m, wallsOnShafts: () => f.wallsOnShafts(false).m, winch: () => f.winch(100).m,
  ...Object.fromEntries((["down", "up", "rigid"] as const).map((hang) => [`armWithBar ${hang}`, () => f.armWithBar(hang).m])),
  twoPins: f.twoPins, truss: () => f.truss(true).m, "truss without its diagonal": () => f.truss(false).m, pinTriangle: () => f.pinTriangle().m, doubledBar: () => f.doubledBar([1, -1]).m, onePin: f.onePin, clean: f.clean, side: f.side,
  strung: () => f.strung(true), hanging: () => f.hanging(true), nestedServo: () => f.nestedServo().m,
  ...Object.fromEntries(([undefined, "58121c01", "99498c01"] as const).flatMap((drive) => ARMS.map((o) => [`actuatorArm ${drive} ${JSON.stringify(o)}`, () => f.actuatorArm({ drive, ...o }).m]))),
};

// The bodies that teeth, a chain or dogs turn and that a driver's runs neither end by a name nor take once round nor bring back.
function unfinished(c: Checked, id: string): string[] {
  const { motion: { analysis: { mech, net }, drivers }, view } = c;
  const d = drivers.find((x) => x.id === id && x.by !== "spring")!;
  const turning = net.couplings.filter((x) => x.kind !== "screw" && x.kind !== "catch" && x.kind !== "rack").flatMap((x) => x.parts.map((p) => mech.bodyOf(p)));
  const own = d.train!.shafts.map((s) => mech.bodyOf(s.body));
  const behind = d.train!.shafts.filter((s) => s.slips.length > 0).map((s) => mech.bodyOf(s.body));
  const slipped = d.runs.filter((r) => r.from.includes("clutch slipping"));
  // Where a clutch slips at a stop, what it does not protect goes round in the runs from there, or nothing but shafts is left to turn.
  const runs = slipped.length > 0 ? slipped : d.runs.slice(0, 1);
  return runs.flatMap((r) => {
    if (r.ends.every((e) => e !== null)) return r.ends.every((e) => e!.text !== "" && e!.kind !== "unswept") ? [] : [`${id}${r.from} ends in silence`];
    return [...new Set([...turning, ...(d.unit === "degrees" ? own : [])])].filter((b) => slipped.length === 0 || !behind.includes(b)).flatMap((b) => {
      const edge = mech.tree[b];
      if (!edge || mech.coords[edge.coords[0]].kind !== "turn") return [];
      const turned = Math.abs(r.states.at(-1)!.q[edge.coords[0]] - r.states[0].q[edge.coords[0]]) / SCALE * DEGREES;
      return turned > TURN - 0.1 || turned < 0.4 ? [] : [`${view.part(mech.ids[b]).id} (${view.part(mech.ids[b]).part}) turns ${turned.toFixed(1)} degrees`];
    });
  });
}

test("no motor and no hand ends unswept without an error", SKIP, async () => {
  const all: [string, Checked][] = [["five stages of 8 and 40 teeth", new Checked(slowTrain(5, null))], ["coupling rods", new Checked(coupledRods(null))], ["drag link", new Checked(dragLink())], ["a clutch and an arm beside it", stops("clutch", { gear: "x187" })], ...Object.entries(MODELS).map(([name, make]): [string, Checked] => [name, new Checked(make())]), ...Object.keys(RIGS).map((name): [string, Checked] => [name, rig(name)]), ...await small()];
  let left = 0;
  for (const [name, c] of all) {
    assert.deepEqual(c.of("unswept"), [], name);
    const named = new Set([...c.of("locked"), ...c.of("loose-drive")].flatMap((x) => x.parts.map((p) => p.id)));
    // Every motor with something on its output and every part that names a function has a train.
    const drives = c.view.parts.filter((p) => p.id === p.record && (p.catalog.motor ? c.of("motor-idle").every((x) => x.parts[0].id !== p.id) : p.function !== undefined));
    assert.deepEqual(c.report.trains.map((t) => t.driver).sort(), drives.map((p) => p.id).sort(), name);
    for (const t of c.report.trains) if (t.sweep === null) {
      left += 1;
      assert.ok(named.has(t.driver), `${name}: ${t.driver} is neither swept nor named`);
    } else assert.deepEqual(unfinished(c, t.driver), [], name);
  }
  assert.ok(left > 0, "every driver is swept");
});

test("loose parts keep still while a shaft turns through them", SKIP, () => {
  const c = new Checked(f.threeGearTrain((s) => {
    s.on("55981", [1, -0.5, 2.5], "z", { label: "loose wheel" });
    s.beam("32524", [1, -0.5, 3.4], "+y", { axis: "z", label: "loose wall" });
  }));
  const { mech } = c.motion.analysis;
  const output = mech.bodyOf(c.part("output").id);
  const { states } = c.driver().runs[0];
  assert.ok(states.length > 70);
  for (const label of ["loose wheel", "loose wall"]) {
    const loose = mech.bodyOf(c.part(label).id);
    assert.notEqual(loose, output);
    for (const s of states) assert.ok(samePlace(s.moves[loose], s.moves[mech.bodyOf(c.part("motor").id)]), label);
  }
});

test("a shock absorber's coil does not meet its own pin", SKIP, () => {
  const c = rig("sprung corner");
  const spring = c.part("shock absorber");
  const own = c.motion.drivers.flatMap((d) => d.runs).flatMap((r) => r.hits).filter(({ a, b }) => a.record === spring.id || b.record === spring.id);
  assert.deepEqual(own.map(({ a, b }) => [a.id, b.id]), []);
  // Pressed together, the coil stands in the pin at the other half's eye.
  const { mech } = c.motion.analysis;
  const pressed = c.driver("shock absorber").runs[0].states[0].moves;
  const halves = c.view.parts.filter((p) => p.record === spring.id);
  const pins = c.view.parts.filter((p) => p.part === "3673");
  const shared = (zoned: boolean): number => Math.max(...halves.flatMap((h) => pins.map((p) => {
    const [mh, mp] = [h, p].map((x) => pressed[mech.bodyOf(x.id)]);
    return overlap(h.catalog, moved(h, mh), p.catalog, moved(p, mp), 1, zoned ? zonesOf(c.view)(h, p, mh, mp) : ANYWHERE)?.volume ?? 0;
  })));
  assert.ok(shared(false) > 10, String(shared(false)));
  assert.equal(shared(true), 0);
  // Nor where the pin is drawn before the shock absorber, which is pressed together further.
  assert.equal(messages(new Checked(sprungAxle(1)).errors), "");
});

test("a wheel that can steer by itself is not called rolling", SKIP, () => {
  const { freedoms } = rig("corner without its tie link").report;
  const wheel = rig("corner without its tie link").part("wheel").id;
  assert.ok(freedoms.some((x) => x.held === "free" && x.parts.includes(wheel)));
  assert.ok(!freedoms.some((x) => x.held === "rolls"));
});

test("a part that meets the links of a tread on its way is named with each like with any other part", SKIP, () => {
  const c = new Checked(armInTread());
  const { net, mech } = c.motion.analysis;
  const [{ links }] = net.loops;
  const hits = c.of("sweep-collision");
  assert.deepEqual(c.errors, hits);
  assert.deepEqual([...new Set(hits.map((x) => Math.sign(x.location![1])))].sort(), [-1, 1], `on both runs: ${messages(hits)}`);
  for (const x of hits) {
    const [arm, link] = [c.part("arm"), links.find((l) => l.id === x.parts[1].id)];
    assert.deepEqual(x.parts, [arm, link].map((p) => ({ id: p?.id, part: p?.part })), x.message);
    assert.ok(x.message.startsWith(`${arm.id} (6632) and ${link!.id} (57518) overlap by `) && x.message.includes(` when the hand on ${arm.id} (6632) is at `), x.message);
  }
  for (const l of links) assert.equal(mech.bodyOf(l.id), mech.bodyOf(c.part("frame").id), "a link travels with the frame");
});

test("a sprung road wheel travels until its track stops it, and what else of its arm meets the track collides", SKIP, () => {
  const [plain, skirted, tilted] = [new Checked(road()), new Checked(skirt()), new Checked(grinding())];
  for (const c of [plain, skirted, tilted]) {
    const spring = c.driver("shock absorber");
    const [{ states, ends: [inwards, outwards] }] = spring.runs;
    const [low, high] = travelOf(spring);
    assert.deepEqual([spring.runs.length, inwards?.kind, outwards?.kind, c.of("spring-short")], [1, "range", "stop", []]);
    near(low, spring.joint.range![0], 0.01);
    assert.ok(high < spring.joint.range![1] - 1, String(high));
    const [wheel, link] = outwards!.parts.map((id) => c.view.part(id));
    assert.deepEqual([wheel.label, link.part], ["wheel", "57518"]);
    assert.equal(outwards!.text, `${wheel.id} (4185c01) meets ${link.id} (57518), where the track stops it`);
    // The bars run 2.427 studs below the sprockets' axles. A wheel of 1.9 studs clears the links wherever these lie from 2.07 on, and stands nearer where it touches between two of their ribs.
    const { mech } = c.motion.analysis;
    const over = 2.427 - (movePoint(states.at(-1)!.moves[mech.bodyOf(wheel.id)], wheel.position)[1] - c.part("rear").position[1]) / STUD;
    assert.ok(over > 1.9 && over <= 2.07, `the wheel's axle stands ${over} studs over the bars`);
  }
  assert.equal(messages(plain.errors), "");
  // One over the upper run from outside, one inside the loop beside the wheel, which goes on pressing into two links.
  for (const [c, label, links] of [[skirted, "skirt", 1], [tilted, "tilted beam", 2]] as const) {
    assert.deepEqual(c.errors.map((x) => [x.code, partsOf(x), x.parts[0].id]), Array(links).fill(["sweep-collision", ["60483", "57518"], c.part(label).id]), messages(c.errors));
    for (const hit of c.errors) assert.ok(positionOf(hit) > 0 && positionOf(hit) < travelOf(c.driver("shock absorber"))[1], messages([hit]));
  }
});

test("a sprung idler lets the crank turn the track and does not swing", SKIP, () => {
  const c = new Checked(idler());
  assert.equal(messages(c.errors), "");
  const { shafts, moves } = c.train("Drive");
  assert.deepEqual(shafts.map((x) => ["rear", "idler"].filter((label) => x.parts.includes(c.part(label).id))), [["rear"], ["idler"]]);
  for (const x of shafts) near(x.ratio, 1, 1e-3, x.body);
  assert.ok(!moves.includes(c.part("arm").id), "the arm stands still");
  // At rest and with the spring at either end the crank goes round, and the spring goes through its whole travel.
  assert.deepEqual(c.driver("Drive").runs.map((r) => r.ends), [[null, null], [null, null], [null, null]]);
  assert.deepEqual(c.driver("shock absorber").runs.map((r) => r.ends.map((e) => e?.kind)), [["range", "range"]]);
});

test("two unequal actuators on one drive are locked, and both are named", SKIP, () => {
  const { m, actuator, second, motor } = f.actuatorArm({ drive: "58121c01", second: "offset" });
  const c = new Checked(m);
  assert.deepEqual(c.codes, ["locked"], messages(c.errors));
  assert.deepEqual(c.errors[0].parts.map((p) => p.id), [motor!.key, actuator.key, second!.key]);
  assert.match(c.errors[0].message, /^motor \S+ \(58121c01\) cannot move: the screws of \S+ \(61927c01\) and \S+ \(61927c01\) would have to slip$/);
  assert.match(c.errors[0].fix, /stand alike.*level with the pin/);
  assert.equal(c.train().sweep, null);
});

test("what a screw slips is owed from step to step", SKIP, () => {
  // Motor degrees at which the arm misses by more than half a LDU, followed in steps of 50, and the most it missed before.
  const slips = (second: "offset" | "alike"): { at: number | null; most: number } => {
    const c = new Checked(f.actuatorArm({ drive: "58121c01", second }).m);
    const analysis = analyse(c.view, false);
    const drive = driveOf(analysis, analysis.net.joints.find((j) => j.motor)!, "motor");
    let state = analysis.mech.built();
    let most = 0;
    for (let at = 50; at <= 3000; at += 50) {
      const next = follow(analysis, drive!, state, (50 * SCALE * Math.PI) / 180);
      if (next.miss > 0.5) return { at, most };
      [state, most] = [next.state, Math.max(most, next.miss)];
    }
    return { at: null, most };
  };
  const { at } = slips("offset");
  assert.ok(at !== null && at >= 650 && at <= 800, String(at));
  const alike = slips("alike");
  assert.equal(alike.at, null);
  assert.ok(alike.most < 0.001, String(alike.most));
});

test("a drive whose parts fit together as drawn and not further on binds where a coupling would slip", SKIP, () => {
  // Two cranks of 1 and 2 on gears that turn them alike, a rod of 6 between them: their ends stand equally high above the axles, so that for a moment both pull the rod as fast. A hand or a motor turns them through 9:1.
  const cranks = (hand: boolean): Checked => {
    const s = new Sketch("geared-cranks", { stepLimit: null });
    const height = Math.sqrt(1 - 0.25 ** 2);
    const degrees = (x: number): number => (Math.atan2(height, x) * 180) / Math.PI;
    s.beam("32278", [-10, 0, 0], "+x", { axis: "z" });
    if (!hand) for (const x of [-5, -3]) s.on("2780", [x, 0, 0.5], "z");
    if (!hand) s.on("99499c01", [-4, 0, 1], "z", { up: "+y", front: "-z", function: "Turn" });
    s.on("3647", [-4, 0, -2], "z", hand ? { function: "Turn" } : {});
    s.on(hand ? "4519" : "3706", [-4, 0, -1], "z");
    for (const [gear, z] of [["x187", -2], ["3647", -1]] as const) s.on(gear, [-2, 0, z], "z");
    s.on("4519", [-2, 0, -1], "z");
    s.on("32062", [2, 0, 0.5], "z");
    s.on("x187", [2, 0, 1], "z");
    s.at([0, 0, 0], { rotate: ["z", degrees(-0.25)] }, () => {
      s.on("3705", [0, 0, 0.5], "z");
      for (const [gear, z] of [["x187", -1], ["3647", 1]] as const) s.on(gear, [0, 0, z], "z");
      s.beam("60483", [0, 0, 2], "+x", { axis: "z" });
      s.on("3673", [1, 0, 2.5], "z");
    });
    s.at([4, 0, 0], { rotate: ["z", degrees(1.75)] }, () => {
      s.on("4519", [0, 0, 1], "z");
      s.on("3647", [0, 0, 1], "z");
      s.beam("6632", [0, 0, 2.25], "+x", { axis: "z" });
      s.on("4519", [2, 0, 2.5], "z");
    });
    s.beam("32524", [-0.25, height, 3], "+x", { axis: "z", label: "rod" });
    return new Checked(f.built(s));
  };
  const [byHand, byMotor] = [true, false].map(cranks);
  assert.deepEqual([byHand.codes, byMotor.codes], [[], ["binds"]], messages(byHand.errors));
  assert.match(byMotor.errors[0].message, /^motor .* moves only from -\d+ to \d+ degrees: /);
  assert.match(byHand.train().ends[0]!, /^the spur of .* and .* would have to slip$/);
  for (const c of [byHand, byMotor]) {
    const [low, high] = travelOf(c.driver());
    assert.ok(low < -100 && low > -400 && high > 100 && high < 400, `${low} ${high}`);
  }
});

test("a gripper behind a bending elbow and its racks move without a collision", SKIP, () => {
  const c = rig("elbow and gripper");
  assert.equal(messages(c.errors), "");
  const held = c.of("fit-slips").map((x) => {
    assert.deepEqual([x.severity, c.part("rear rail").part], ["warning", x.parts[0].part]);
    return Number(/holds only ([\d.]+) of 15\.0/.exec(x.message)![1]);
  }).sort((a, b) => a - b);
  assert.equal(held.length, 2, messages(c.of("fit-slips")));
  near(held[0], 6.6, 0.3);
  near(held[1], 10.5, 0.3);
  const stops = c.of("clutch-stop").map((x) => Number(/turns (-?\d+) degrees/.exec(x.message)![1]));
  assert.equal(stops.length, 2);
  near(stops[0], -12, 1);
  near(stops[1], 42, 1);
  // The gripper rides on the forearm: its racks and jaws are no shafts of the elbow's train.
  const elbow = c.report.trains.find((t) => t.shafts.some((s) => Math.abs(s.ratio - 120) < 1e-3))!;
  assert.deepEqual(elbow.shafts.map((s) => [Math.round(s.ratio), s.terminal]), [[1, false], [3, false], [120, true]]);
});

test("a drive that can move a loose part instead of its load is one error and is not swept", SKIP, () => {
  for (const name of ["swinging motor", "swinging motor without a function"]) {
    const c = rig(name);
    assert.deepEqual(c.findings.filter((x) => x.severity !== "info").map((x) => [x.code, x.severity, x.parts.map((p) => p.id)]), [["loose-drive", "error", ["servo", "carrier", "hinge"].map((l) => c.part(l).id)]], name);
    assert.match(c.errors[0].message, /can turn without moving its load: .*\(32524\) swings about .*\(3673\) instead/);
    assert.equal(c.train().sweep, null);
  }
  const pinned = rig("motor on a friction pin");
  assert.deepEqual(pinned.of("loose-drive"), []);
  assert.ok(pinned.train().sweep !== null);
  assert.equal(messages(pinned.errors), "");
  // The arm turns about the hole in its round end, whose lowest cell stays at the height of the base.
  const { mech } = pinned.motion.analysis;
  const [arm, base] = ["arm", "base"].map((l) => pinned.part(l));
  for (const { moves } of pinned.driver().runs[0].states) near(lowOf(arm, moved(arm, against(moves[mech.bodyOf(base.id)], moves[mech.bodyOf(arm.id)]))), lowOf(base), 0.5, "the arm's lowest cell");
});

test("a stop ends a way where it first touches, read at every voxel", SKIP, () => {
  const c = rig("elbow and gripper");
  // 120 turns of the motor to one of the elbow.
  const [low, high] = travelOf(c.driver("Elbow")).map((x) => x / 120);
  near(low, -12.1, 0.1);
  near(high, 42.5, 0.1);
});

test("an axle pushed to the end of its slide holds what it needs there", SKIP, () => {
  const s = new Sketch("crank-on-a-rod", { stepLimit: null });
  s.beam("3703", [-5, 0, 0], "+x");
  for (const x of [0, 5]) {
    s.on("3706", [x, 0, 1.5], "z", x === 0 ? { function: "Turn", label: "crank" } : {});
    s.on("3649", [x, 0, 1], "z");
    s.beam("6632", [x, 0, 2.25], "+x", { axis: "z" });
    s.on("32062", [x + 2, 0, 2.75], "z");
  }
  s.beam("32524", [2, 0, 3.25], "+x", { axis: "z", label: "rod" });
  const c = new Checked(f.built(s));
  const slips = c.of("fit-slips");
  assert.deepEqual(slips.map((x) => [x.severity, x.parts[1].id]).sort(), [["error", c.part("rod").id], ["warning", c.part("rod").id]], messages(slips));
});

// A crank whose pin draws an axle to and fro through the round middle hole of hub 87082, which swings on one of its own friction pins in the frame. It lies flat, so that nothing swings below the ground.
function swingingGuide(): Checked {
  const s = new Sketch("swinging-guide", { stepLimit: null });
  s.at([0, 0, 0], { rotate: ["x", -90] }, () => {
    s.beam("32524", [0, 0, 0], "+x", { axis: "z", label: "frame" });
    s.beam("32523", [4, 0, 1], "+x", { axis: "z", label: "bearing" });
    for (const x of [4, 6]) s.on("2780", [x, 0, 0.5], "z");
    s.on("4519", [0, 0, -0.5], "z");
    s.on("3713", [0, 0, -1], "z");
    s.beam("6632", [0, 0, 0.75], "+x", { axis: "z", label: "crank", function: "Turn" });
    s.on("32062", [2, 0, 1.5], "z");
    s.part("32034", { hole0: [2, 0, 2] }, { axis: "z", front: "+x" });
    s.on("3707", [6.5, 0, 2], "x", { label: "rod" });
    s.part("87082", { hole0: [5, 0, 2] }, { axis: "x", front: "+y", label: "guide" });
  });
  return new Checked(f.built(s));
}

// Whether each joint of model.json is held by friction, by its two parts, in the order of the file.
const heldOf = ({ view: { json } }: Checked): [pair: string, friction: boolean][] =>
  json.joints.map((j) => [[json.connections[j.connection].a, json.connections[j.connection].b].map((e) => json.parts.find((p) => p.id === e.part)!.part).sort().join(" "), j.friction]);
const hubJoints = (c: Checked, hub: string): string[] => heldOf(c).filter(([pair]) => pair.split(" ").includes(hub)).map(([pair, friction]) => `${pair} ${friction ? "friction" : "free"}`).sort();

test("an axle slides through the round hole of a hub whose own pins hold by friction", SKIP, () => {
  const c = swingingGuide();
  assert.equal(messages(c.errors), "");
  assert.deepEqual([c.train().travel, c.train().ends], [null, [null, null]], "the crank goes all the way round");
  for (const label of ["rod", "guide"]) assert.ok(c.train().moves.includes(c.part(label).id), label);
  const own = c.report.joints.filter((j) => j.parts.some((e) => e.part === c.part("guide").id));
  assert.deepEqual(own.map((j) => [j.kind, j.friction]).sort(), [["cylindrical", false], ["revolute", true]], "the axle slides, the hub's pin holds");
  assert.deepEqual(hubJoints(c, "87082"), ["32523 87082 friction", "3707 87082 free"], "model.json says the same");
});

test("what turns on the round holes of hubs does not fold by the friction of their pins", SKIP, () => {
  const s = new Sketch("hung-on-hubs", { stepLimit: null });
  s.part("32140", { axlehole0: [1, 0, 0], hole2: [1, -3, 0] }, { axis: "x", label: "frame" });
  s.on("3707", [1, 0, 0], "x");
  for (const x of [0, 2]) s.part("15100", { hole0: [x, 0, 0] }, { axis: "x", front: "+z", up: "+y" });
  s.beam("32524", [-2, 1, 0], "+x", { axis: "y", label: "beam" });
  const hung = new Checked(f.built(s));
  assert.deepEqual(hung.of("can-fold"), []);
  assert.deepEqual(hung.report.joints.map((j) => j.friction), [false, false]);
  assert.deepEqual(hubJoints(hung, "15100"), ["15100 32524 friction", "15100 32524 friction", "15100 3707 free", "15100 3707 free"]);
});

test("what a tread holds on the round holes of hubs does not fold by the friction of their pins", SKIP, () => {
  const s = new Sketch("tread-on-hubs", { stepLimit: null });
  for (const z of [-2, 0]) s.part("15100", { hole0: [-6, 0, z] }, { axis: "z", front: "-x", up: "+y" });
  s.beam("32523", [-6, 1, -2], "+z", { axis: "y", label: "bearing" });
  s.on("3706", [-6, 0, 0.25], "z");
  s.beam("6632", [-6, 0, 1], "+x", { axis: "z", label: "arm" });
  s.beam("32523", [5, 0, 0], "+x", { axis: "z" });
  s.on("3705", [6, 0, 1.5], "z");
  for (const x of [-6, 6]) s.on("57519", [x, 0, 2.5], "z");
  s.tread([-6, 0, 2.5], [6, 0, 2.5], { axis: "z" });
  const c = new Checked(f.built(s));
  assert.deepEqual(c.report.freedoms.map((x) => [x.held, x.parts.includes(c.part("arm").id)]), [["friction", true]], "the tread holds the axle with its arm");
  assert.deepEqual(hubJoints(c, "15100"), ["15100 32523 friction", "15100 32523 friction", "15100 3706 free", "15100 3706 free"]);
  assert.deepEqual(c.of("can-fold"), []);
});

test("a part met beside a stop is told where the other way runs into it, whichever way is followed first", SKIP, () => {
  for (const side of [1, -1]) {
    const s = new Sketch("stop-beside-a-beam", { stepLimit: null });
    s.beam("3703", [-7, 0, 0], "+x");
    s.on("3707", [0, 0, 2], "z", { function: "Arm" });
    s.beam("6632", [0, 0, 1.75], "+y", { axis: "z", label: "arm" });
    s.beam("6632", [0, 0, 3.25], "+y", { axis: "z" });
    s.beam("32524", [-3, -1.5, 1.5], "+x", { axis: "z", label: "long" });
    s.beam("32523", [side > 0 ? 1 : -3, -1.5, 3.5], "+x", { axis: "z", stop: true });
    const c = new Checked(f.built(s));
    assert.deepEqual(c.errors.map((x) => [x.code, x.parts.map((p) => p.id).sort()]), [["sweep-collision", [c.part("arm").id, c.part("long").id].sort()]], `stop on side ${side}: ${messages(c.errors)}`);
    near(Math.abs(positionOf(c.errors[0])), 108.2, 0.5);
  }
});

test("a gearbox in neutral and a wheel that steers by itself are no loose drive", SKIP, () => {
  for (const name of ["gearbox in neutral", "corner without its tie link"]) {
    assert.deepEqual(rig(name).of("loose-drive"), [], name);
    assert.ok(rig(name).report.trains.every((t) => t.sweep !== null), name);
  }
});

test("a gearbox in neutral with four clutch gears is no loose drive", SKIP, () => {
  const c = new Checked(sequential(2, { three: true }));
  assert.equal(messages(c.errors), "");
  assert.ok(c.train("Drive").sweep !== null);
});

test("a train goes on past the driving ring, and its sweep lasts until the last shaft has come round", SKIP, () => {
  const labels = (c: Checked, s: Shaft): string[] => s.parts.map((id) => c.view.part(id).label ?? c.view.part(id).part);
  const ringed = (c: Checked): Shaft[] => c.train().shafts.filter((s) => s.parts.includes(c.part("ring").id));
  for (const [name, ratio] of [["gearbox high", 1], ["gearbox low", 40 / 24]] as const) {
    const [shaft, ...more] = ringed(rig(name));
    assert.deepEqual([more.length, shaft.terminal], [0, true], name);
    for (const part of ["6538b", "output", "output end"]) assert.ok(labels(rig(name), shaft).includes(part), `${name}: ${part} of ${labels(rig(name), shaft)}`);
    near(shaft.ratio, ratio, 1e-3, name);
  }
  assert.deepEqual(ringed(rig("gearbox in neutral")), []);

  // The joiner on the motor's own shaft, the ring in a clutch gear that drives 8:24 over a second shaft.
  const s = new Sketch("ring-on-the-motor", { stepLimit: null });
  s.beam("32524", [-2, 0, 3.5], "+x", { axis: "z" });
  for (const x of [-1, 1]) s.on("2780", [x, 0, 4], "z");
  s.on("99499c01", [0, 0, 4.5], "z", { up: "+y", front: "-z" });
  for (const z of [2.5, -2.5]) s.on("32073", [0, 0, z], "z");
  s.on("6538b", [0, 0, 0], "z");
  s.on("6542b", [0, 0, -1.5], "-z");
  s.part("6539", { cyl0: [0, 0, -0.5] }, { axis: "z", up: [1, -1, 0], label: "ring" });
  s.on("3737", [2, 0, -0.5], "z");
  s.on("94925", [2, 0, -1.5], "z");
  s.on("3647", [2, 0, -4], "z");
  s.on("3737", [4, 0, -0.5], "z");
  s.on("x187", [4, 0, -4], "z", { label: "last gear" });
  const c = new Checked(f.built(s));
  const shafts = c.train().shafts.filter((x) => x.terminal);
  assert.deepEqual(shafts.map((x) => x.parts.includes(c.part("last gear").id)), [true]);
  near(shafts[0].ratio, 3, 1e-3);
  assert.equal(ringed(c)[0], c.train().shafts[0], "the motor's own shaft");
  assert.deepEqual(travelOf(c.driver()).map(Math.round), [0, 1080]);
});

test("a frame is not loose because its gear is heavier", SKIP, () => {
  assert.equal(messages(new Checked(f.mesh8and40()).findings), "");
});

test("a rod and its link that move alike where they are drawn stay two bodies", SKIP, () => {
  // With the crank square to the rod the link hardly turns.
  for (const degrees of [-4, 0, 8]) {
    const c = new Checked(servoRod(degrees));
    assert.deepEqual([c.of("locked"), c.of("binds")], [[], []], String(degrees));
    for (const [k, end] of travelOf(c.driver("servo")).entries()) near(end, k === 0 ? -90 : 90, 0.1);
  }
});

test("a rod guided in a hole runs with its crank", SKIP, () => {
  for (const name of ["slider", "slider with its crank upright"]) {
    const c = rig(name);
    assert.equal(messages(c.errors), "", name);
    assert.deepEqual([c.train().travel, c.train().ends], [null, [null, null]], name);
    near(c.driver().runs[0].at.at(-1)!, 5 * TURN, 0.01, name);
    assert.ok(c.train().moves.includes(c.part("rod").id), name);
  }
});

// Two models in one file, the second moved aside and its ids marked.
function besideEachOther(a: ModelJson, b: ModelJson, by: Vec3): ModelJson {
  const mark = (id: string): string => `beside/${id}`;
  const own = (e: ModelJson["connections"][number]["a"]): typeof e => ({ ...e, part: mark(e.part) });
  return {
    ...a,
    parts: [...a.parts, ...b.parts.map((p) => ({ ...p, id: mark(p.id), position: p.position.map((v, i) => v + by[i]) as Vec3 }))],
    connections: [...a.connections, ...b.connections.map((c) => ({ ...c, a: own(c.a), b: own(c.b) }))],
  };
}

test("an engine's crank goes round and its pistons slide in their cylinders", SKIP, () => {
  const c = new Checked(engine(true));
  assert.deepEqual(c.codes, [], messages(c.errors));
  const [{ travel, moved }] = c.report.trains;
  assert.equal(travel, null, "all the way round");
  const pistons = moved.filter((m) => c.view.part(m.part).part === "2851");
  assert.deepEqual(pistons.map((m) => m.how), ["slides", "slides"]);
  for (const { by } of pistons) near(by / STUD, 1, 0.05, "studs");
});

test("a lock in one drive leaves the others as they are", SKIP, () => {
  const locked = toModelJson(fixedGears((s) => s.on("99499c01", [0, -2.5, 0], "y", { up: "+z", front: "+y", label: "third motor" })));
  const c = new Checked(besideEachOther(toModelJson(elbowGripper()), locked, [0, 600, 0]));
  assert.deepEqual(c.codes, ["locked"], messages(c.errors));
  assert.ok(c.errors[0].parts.some((p) => p.id === c.part("third motor").id), c.errors[0].message);
  assert.equal(c.train("third motor").sweep, null);
  const [low, high] = travelOf(c.driver("gripper motor"));
  near(low, -90, 0.1);
  near(high, 90, 0.1);
  assert.deepEqual(c.of("clutch-stop").length, 2);
});

// A crank turns a worm over a wheel of 24 teeth.
function wormOnWheel(worm: string): Checked {
  const s = new Sketch("worm", { stepLimit: null });
  s.brick("3701", [-2, 0], 0);
  for (const level of [3, 4]) s.brick("3020", [1, -2], level, { turn: 90 });
  s.brick("3701", [1, -2], 5, { turn: 90 });
  s.on("3706", [0, 0.7, 0.5], "z", { label: "worm axle" });
  s.on(worm, [0, 0.7, -1], "z", { label: "worm" });
  s.beam("6632", [0, 0.7, 2.75], "+x", { axis: "z", function: "Turn", label: "crank" });
  s.on("3705", [1, 2.7, -1], "x", { label: "wheel axle" });
  s.on("x187", [0, 2.7, -1], "x", { label: "wheel" });
  return new Checked(f.built(s));
}

test("a short worm's wheel turns one tooth a turn, square to the worm", SKIP, () => {
  const c = wormOnWheel("32905");
  assert.equal(messages(c.errors), "");
  const t = c.train();
  const [own, wheel] = ["crank", "wheel"].map((l) => t.shafts.find((x) => x.parts.includes(c.part(l).id))!);
  assert.deepEqual([own.direction, wheel.direction], ["same", "crossed"]);
  near(wheel.ratio, 24, 0.01);
  near(c.driver().runs[0].at.at(-1)!, 24 * TURN, 1);
});

test("the solids of a worm and its wheel stay clear through a turn of the worm", SKIP, () => {
  for (const id of ["32905", "4716"]) {
    const c = wormOnWheel(id);
    const [worm, wheel] = ["worm", "wheel"].map((l) => c.part(l));
    const { mech } = c.motion.analysis;
    const { axis } = gearsOf(c.view).gears.find((g) => g.part.id === wheel.id)!.line;
    const { at, states } = c.driver().runs[0];
    const poses = states.filter((_, i) => at[i] >= 0 && at[i] <= TURN).map(({ moves }) => ({ worm: moved(worm, moves[mech.bodyOf(worm.id)]), wheel: moves[mech.bodyOf(wheel.id)] }));
    assert.ok(poses.length > 8, `${poses.length} poses`);
    // The drawing does not say where the wheel's teeth stand, so of ten places within a tooth the clearest counts.
    const cuts = Array.from({ length: 10 }, (_, k) => Math.max(...poses.map((p) => overlap(worm.catalog, p.worm, wheel.catalog, moved({ ...wheel, rotation: mulMat(rotationAbout(axis, k * 1.5), wheel.rotation) }, p.wheel), 1, () => true)?.volume ?? 0)));
    assert.equal(Math.min(...cuts), 0, `${id}: ${cuts.join(" ")}`);
  }
});

test("the zones of the drawn pose exempt what meets at balls, hubs, eyes and teeth, and nothing else", SKIP, () => {
  const { view } = rig("steered corner");
  assert.equal(messages(findCollisions(view, builtZones(view))), "");
  assert.ok(findCollisions(view, () => ANYWHERE).length > 3, "without them the rig collides with itself");
  const crossed = new ModelView(toModelJson(f.realCollision()));
  assert.deepEqual(findCollisions(crossed, builtZones(crossed)).map(partsOf), [["32524", "32524"]]);
  // Asked for no teeth, two gears in mesh collide.
  const gears = new ModelView(toModelJson(f.meshTooClose()));
  assert.deepEqual(findCollisions(gears, builtZones(gears, { teeth: false })).map((x) => partsOf(x).sort()), [["4019", "x187"]]);
});

// A model with a function on the part with a label.
const naming = (m: Model, label: string, does = "Task"): ModelJson => {
  const json = toModelJson(m);
  json.parts.find((p) => p.label === label)!.function = does;
  return json;
};
// Every finding about what a drive moves, with its severity.
const stillness = (c: Checked): string[] => ["function-still", "motor-idle", "idle-train", "locked"].flatMap((code) => c.of(code).map((x) => `${x.severity} ${code}`));

test("a declared function with nothing on its output is an error, and one that turns only gears a warning", SKIP, () => {
  const bare = (does?: string): Checked => {
    const s = new Sketch("bare-motor");
    s.brick("3001", [0, 0], -3);
    s.brick("58120c01", [0, 0], 0, { label: "motor", function: does });
    return new Checked(f.built(s));
  };
  assert.deepEqual(stillness(bare()), ["warning motor-idle"]);
  const empty = bare("Task");
  assert.deepEqual(stillness(empty), ["error function-still"]);
  assert.match(messages(empty.errors), /motor \S+ \(58120c01\) names the function "Task" and nothing is on its output$/);

  assert.deepEqual(stillness(new Checked(f.threeGearTrain())), ["info idle-train"]);
  const geared = new Checked(naming(f.threeGearTrain(), "motor"));
  assert.deepEqual(stillness(geared), ["warning function-still"]);
  assert.match(messages(geared.of("function-still")), /motor \S+ \(58120c01\) names the function "Task" and moves nothing but its own shaft$/);
  // An axle connector and an axle in it are still the shaft, a liftarm on it is not.
  const longer = (more: (s: Sketch) => void = () => {}): Model => f.threeGearTrain((s) => {
    s.on("6538c", [1, -0.5, 3.5], "z");
    s.on("4519", [1, -0.5, 5], "z");
    more(s);
  });
  assert.deepEqual(stillness(new Checked(naming(longer(), "motor"))), ["warning function-still"]);
  assert.deepEqual(stillness(new Checked(naming(longer((s) => s.beam("6632", [1, -0.5, 5.75], "+x", { axis: "z" })), "motor"))), []);
  // A driving ring and the joiner it slides on pass the turn on as well.
  const ringed = f.threeGearTrain((s) => {
    s.on("6538c", [1, -0.5, 3.5], "z");
    s.on("4519", [1, -0.5, 5], "z");
    s.on("26287", [1, -0.5, 5.5], "z");
    s.part("18947", { cyl0: [1, -0.5, 5.5] }, { axis: "z" });
  });
  assert.deepEqual(stillness(new Checked(naming(ringed, "motor"))), ["warning function-still"]);
  // Without a function the same trains end before a load, and with a liftarm on them they do not.
  assert.deepEqual([longer(), ringed].map((m) => stillness(new Checked(m))), [["info idle-train"], ["info idle-train"]]);
  assert.deepEqual(stillness(new Checked(longer((s) => s.beam("6632", [1, -0.5, 5.75], "+x", { axis: "z" })))), []);

  // A hand: on a brick that nothing lets move, on a gear that turns another one, and on a crank with nothing behind it.
  const fixed = new Sketch("fixed-brick");
  fixed.brick("3001", [0, 0], 0, { function: "Task", label: "handle" });
  fixed.brick("3001", [0, 0], 3);
  const held = new Checked(f.built(fixed));
  assert.deepEqual(stillness(held), ["error function-still"]);
  assert.match(messages(held.errors), /^function-still: \S+ \(3001\) names the function "Task" and no joint lets a hand move it$/);
  const cranked = new Sketch("cranked", { stepLimit: null });
  const frame = cranked.beam("32524", [0, 0, 3], "-z", { axis: "y" });
  f.shaft(cranked, frame.hole(1), "3647");
  cranked.beam("6632", [0, -2, 2], "+x", { axis: "y", label: "crank" });
  assert.deepEqual(stillness(new Checked(naming(f.built(cranked), "crank"))), ["warning function-still"]);

  // A lock is said once.
  const locked = new Checked(naming(fixedGears((s) => s.on("99499c01", [0, -2.5, 0], "y", { up: "+z", front: "+y", label: "motor" })), "motor"));
  assert.deepEqual(stillness(locked), ["error locked"]);
});

test("a function that stands still in one build and moves its load in another has no finding", SKIP, () => {
  const [neutral, gear] = [2, 0].map((g) => new ModelView(toModelJson(sequential(g as 0 | 2, { three: true }))));
  const said = (builds: ModelView[]): string[] => stillness(new Checked(neutral, builds));
  assert.deepEqual(said([neutral]), ["warning function-still"]);
  assert.deepEqual(said([neutral, gear]), []);
  assert.deepEqual(said([gear, neutral]), []);
});

test("whether a function moves its load in another build is read there as drawn, and that build is not swept", SKIP, () => {
  const [neutral, gear] = [2, 0].map((g) => new ModelView(toModelJson(sequential(g as 0 | 2, { three: true }))));
  // Which parts are stops only a sweep asks.
  let asked = 0;
  for (const p of gear.parts) Object.defineProperty(p, "stop", { get: () => void (asked += 1) });
  assert.deepEqual([stillness(new Checked(neutral, [neutral, gear])), asked], [[], 0]);
  solveMotion(gear, [neutral, gear]);
  assert.ok(asked > 0, "the sweep asks");
  // A build in which the drive is locked says so itself, and the others do not call it still.
  const locked = new ModelView(neutral.json);
  assert.deepEqual(stillness(new Checked(neutral, [neutral, locked])), ["warning function-still"]);
  for (const _ of ["with nothing sliding", "with axles that slide"]) for (const d of readingOf(locked).drivers) d.fault = { kind: "locked", set: false };
  assert.deepEqual(stillness(new Checked(neutral, [neutral, locked])), []);
});

test("a hand crank drives a train", SKIP, () => {
  const c = rig("carriage with a rack");
  const t = c.train();
  assert.deepEqual([t.driver, t.hand, t.function, t.noLoadRpm], [c.part("crank").id, true, "slide", 0]);
  assert.deepEqual(t.shafts.map((s) => [s.ratio, s.rpm === 0, s.parts.includes(c.part("pinion").id)]), [[1, true, true]]);
  assert.deepEqual(stillness(c), []);
  const { json } = c.view;
  const [low, high] = t.travel!.map(Math.round);
  assert.match(shortReport([runChecks(json, { only: "kinematics" })], [json], "report.json"), new RegExp(`hand on crank:\\d+ \\(3649\\) "slide" turned cw from the right, slides 3031:\\d+ \\(3031\\) by 4 studs, the hand turning from ${low} to ${high} degrees`));
});

test("a larger part nothing holds is a warning, unless a build drives it or a string holds it", SKIP, async () => {
  const pinned = new Checked(f.onePin());
  assert.deepEqual(pinned.of("loose").map((x) => [x.severity, partsOf(x)]), [["warning", ["32524"]]]);
  // A linkage without its motor, on smooth pins and on friction pins.
  for (const [pin, said] of [["3673", ["loose"]], ["2780", ["can-fold"]]] as const) {
    const linkage = toModelJson(f.bindingLinkage());
    const motor = linkage.parts.find((p) => p.part === "58120c01")!.id;
    linkage.parts = linkage.parts.filter((p) => p.id !== motor).map((p) => (p.part === "2780" ? { ...p, part: pin } : p));
    linkage.connections = linkage.connections.filter((x) => x.a.part !== motor && x.b.part !== motor);
    const c = new Checked(linkage);
    assert.deepEqual([...c.of("loose"), ...c.of("can-fold")].map((x) => x.code), said, pin);
    assert.match(messages(c.of(said[0])), /\(32524\) with 5 more part\(s\)/);
  }

  const strung = (tie: (s: ModelJson["strands"][number]) => void = () => {}): Checked => {
    const json = toModelJson(crane());
    json.strands.forEach(tie);
    return new Checked(new ModelView(json));
  };
  const held = strung();
  assert.equal(messages(held.of("loose")), "");
  assert.equal(held.report.freedoms.filter((x) => x.held === "string").length, 1);
  // Strings that name no part at their far end, and strings from the boom to itself, hold nothing.
  for (const c of [strung((s) => { s.to = null; }), strung((s) => { if (s.to !== null) s.start = { part: s.to!, connector: "hole0" }; })]) {
    const [boom, ...more] = c.of("loose");
    assert.equal(more.length, 0);
    assert.deepEqual(boom.parts.map((x) => x.id), [c.part("boom").id]);
  }
});

test("what hangs on a part that a motor moves is an info, as its swing is not followed, and what hangs on the frame is none", SKIP, () => {
  const c = new Checked(f.armWithBar("down").m);
  const [swing, ...others] = c.of("swing");
  assert.equal(others.length, 0);
  assert.equal(swing.severity, "info");
  assert.match(swing.message, /^1 group\(s\) hang on what a drive moves and stay level in the check, which does not follow how they swing: p\d+ \(\w+\)/);
  // Hung by its middle hole a beam is balanced.
  const even = new Checked(f.threeGearTrain((s) => {
    s.beam("6632", [1, -0.5, 1.75], "+x", { axis: "z" });
    s.on("3706", [3, -0.5, 4.6], "z");
    s.beam("32524", [3, 2.5, 4.5], "-y", { axis: "z", label: "bar" });
  }));
  const bar = even.part("bar").id;
  assert.ok(even.report.freedoms.some((x) => x.held === "hangs" && x.parts.includes(bar)));
  assert.deepEqual(even.of("swing"), []);
  const s = new Sketch("pendulum", { stepLimit: null });
  s.beam("32278", [-7, 0, 0], "+x", { axis: "z" });
  s.on("3673", [0, 0, 0.5], "z");
  s.beam("32523", [0, 0, 1], "-y", { axis: "z" });
  const still = new Checked(f.built(s));
  assert.deepEqual([still.report.freedoms.map((x) => x.held), still.of("swing")], [["hangs"], []]);
});

test("a part that hangs on a hanging part is not loose", SKIP, () => {
  // A rod between two links on the axle at the end of a turning arm.
  const hung = (way: 1 | -1): Checked => new Checked(f.threeGearTrain((s) => {
    s.beam("6632", [1, -0.5, 1.75], "+x", { axis: "z" });
    s.on("3706", [3, -0.5, 4.6], "z");
    for (const z of [4.5, 6.5]) s.beam("32523", [3, -0.5, z], way > 0 ? "+y" : "-y", { axis: "z", label: "link" });
    s.on("3705", [3, -0.5 + 2 * way, 5.5], "z");
    s.beam("32524", [3, -0.5 + 2 * way, 5.5], way > 0 ? "+y" : "-y", { axis: "z", label: "rod" });
  }));
  const down = hung(-1);
  assert.equal(messages([...down.errors, ...down.of("loose")]), "");
  const rod = down.part("rod").id;
  assert.ok(down.report.freedoms.some((x) => x.held === "hangs" && x.parts.includes(rod)));
  assert.ok(down.train().moves.includes(rod));
  // Drawn upright, nothing holds it.
  assert.ok(hung(1).of("loose").length > 0);
});

// The placements of parts at every position of a motor, against the motor.
function posesOf({ view, motion: { drivers, analysis: { mech } } }: Checked, motor: string, ...ids: string[]): Placement[][] {
  const { runs: [{ states }] } = drivers.find((d) => d.id === motor)!;
  return ids.map((id) => states.map(({ moves }) => moved(view.part(id), against(moves[mech.bodyOf(motor)], moves[mech.bodyOf(id)]))));
}

// Degrees a part turns about -z from where it was drawn, at each of its placements.
const turnedBy = (drawn: Placement, at: Placement[]): number[] => at.map((p) => {
  const r = mulMat(p.rotation, transpose(drawn.rotation));
  return (Math.atan2(r[1], r[0]) * 180) / Math.PI;
});

test("what is hinged on a four-bar's rocker moves with the rocker", SKIP, () => {
  const c = new Checked(f.bindingLinkage({ hinged: true }));
  const hinged = c.part("hinged").id;
  const [rocker, ...hung] = posesOf(c, c.train().driver, c.part("rocker").id, c.part("hinge").id, hinged);
  const seen = (p: Placement, q: Placement): number[] => {
    const { rotation, shift } = against({ rotation: p.rotation, shift: p.position }, { rotation: q.rotation, shift: q.position });
    return [...rotation.map((v) => 20 * v), ...shift];
  };
  for (const own of hung) for (const [k, p] of own.entries()) seen(rocker[k], p).forEach((v, i) => near(v, seen(rocker[0], own[0])[i], 0.02));
  assert.ok(Math.max(...turnedBy(rocker[0], rocker).map(Math.abs)) > 5, "the rocker moves");
  assert.equal(messages(c.of("sweep-collision").filter((x) => x.parts.some((p) => p.id === hinged))), "");
});
