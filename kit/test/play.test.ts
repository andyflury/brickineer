import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { Euler, Matrix4, Quaternion, Vector3 } from "three";
import { linkApp } from "../../engine/src/doctor.ts";
import { getPart } from "../../engine/src/catalog/load.ts";
import type { CatalogConnector } from "../../engine/src/catalog/types.ts";
import { voxelsOf } from "../../engine/src/catalog/voxels.ts";
import { massOf } from "../../engine/src/checks/mass.ts";
import type { State } from "../../engine/src/checks/mechanism/solver.ts";
import { against, solveMotion } from "../../engine/src/checks/mechanism/sweep.ts";
import type { Report } from "../../engine/src/checks/report.ts";
import type { ModelModule } from "../../engine/src/checks/run.ts";
import { checkStability, heldByStrings, tableParts, tableY } from "../../engine/src/checks/stability.ts";
import { ModelView, sameLine } from "../../engine/src/checks/view.ts";
import type { PartView } from "../../engine/src/checks/view.ts";
import { toModelJson } from "../../engine/src/dsl/export.ts";
import type { PartRecord } from "../../engine/src/dsl/export.ts";
import type { Model } from "../../engine/src/dsl/model.ts";
import { worldPoint } from "../../engine/src/dsl/placement.ts";
import { LINE_TOLERANCE } from "../../engine/src/dsl/seat.ts";
import { cross, dot, IDENTITY, LDU_MM, length, movePoint, mulMat, mulVec, rotationAbout, scaleVec, STILL, subVec } from "../../engine/src/math.ts";
import type { RigidMove, Vec3 } from "../../engine/src/math.ts";
import { APP, WORKSPACE_ENV, workspacePaths } from "../../engine/src/paths.ts";
import type { WorkspacePaths } from "../../engine/src/paths.ts";
import { credits, designFiles, MOST_CHARACTERS } from "../../engine/src/play/files.ts";
import type { DesignMeta } from "../../engine/src/play/files.ts";
import { playMechanism } from "../../engine/src/play/mechanism.ts";
import type { PlayFunction, PlayJoint, PlayMechanism, PlayString } from "../../engine/src/play/mechanism.ts";
import { linesOf } from "../../engine/src/play/partdown.ts";
import { callsOf, kindOf, playCopy } from "../../engine/src/play/play.ts";
import type { PlayResult, SendList } from "../../engine/src/play/play.ts";
import { sceneTab } from "../../engine/src/play/scene.ts";
import type { Choice, LeftOut } from "../../engine/src/play/scene.ts";
import { boxOf, isClear, placedAt } from "../../engine/src/play/touch.ts";
import type { Solid } from "../../engine/src/play/touch.ts";
import { Sketch } from "../../engine/src/sketch/sketch.ts";
import { writeSource } from "../../engine/src/source.ts";
import { trainPose } from "../../engine/src/viewer/motion-pose.ts";
import { motionOf } from "../../engine/src/viewer/motion.ts";
import { partName } from "../../engine/src/viewer/names.ts";
import { buildOrder } from "../../engine/src/viewer/steps.ts";
import type { MotionTrain } from "../../engine/src/viewer/types.ts";
import { near } from "../../test/fixtures/assert.ts";
import { actuatorArm, built, lockedTriangle, motorBrick, threeGearTrain, winch } from "../../test/fixtures/models.ts";
import { coveredBy, inPart, pointAt, readAssembly, readPart } from "../../test/fixtures/partdown-reader.ts";
import type { ReadAssembly, ReadPlaced } from "../../test/fixtures/partdown-reader.ts";
import { air } from "../../test/fixtures/rigs/air.ts";
import { belt, hose } from "../../test/fixtures/rigs/belt.ts";
import { cam, camPair } from "../../test/fixtures/rigs/cam.ts";
import { carriage } from "../../test/fixtures/rigs/carriage.ts";
import { carriedGear } from "../../test/fixtures/rigs/carried-gear.ts";
import { crane } from "../../test/fixtures/rigs/crane.ts";
import { differential } from "../../test/fixtures/rigs/differential.ts";
import { elbowGripper } from "../../test/fixtures/rigs/elbow-gripper.ts";
import { winch as heldWinch, ratchet } from "../../test/fixtures/rigs/ratchet.ts";
import { parallelogram } from "../../test/fixtures/rigs/parallelogram.ts";
import { slider } from "../../test/fixtures/rigs/slider.ts";
import { wedge } from "../../test/fixtures/rigs/wedge.ts";
import { wheel as drivenWheel } from "../../test/fixtures/rigs/wheel.ts";
import { yoke } from "../../test/fixtures/rigs/yoke.ts";
import { copyWorkspace, FIXTURE_WORKSPACE, NO_GEOMETRY } from "../../test/fixtures/workspace.ts";

const SKIP = { skip: NO_GEOMETRY };
const CLOSE = 0.02; // LDU, or degrees
const HAND = 180; // degrees a second at which a hand turns a crank
const DEGREES = 180 / Math.PI;


interface Played {
  model: Model;
  view: ModelView;
  m: PlayMechanism;
}

// `functions`: a function for each of these parts, by their labels or numbers, as if a hand turned them.
function played(model: Model, functions: Record<string, string> = {}, poses: ModelView[] = []): Played {
  const json = toModelJson(model);
  for (const p of json.parts) p.function ??= functions[p.label ?? p.part];
  const view = new ModelView(json);
  return { model, view, m: playMechanism(view, "en", poses) };
}

// A model whose motor names a function.
function motored(model: Model, name: string): Model {
  (model.flat().find((p) => p.part.motor) as { function?: string }).function = name;
  return model;
}
// The rigs most tests play, each built once: a gripper behind an elbow, an arm on an actuator, a crane with two strings, and a wheel on a chain.
const RIGS = {
  gripper: () => elbowGripper(), arm: () => motored(actuatorArm({ drive: "58121c01" }).m, "Lift"), crane: () => crane(), wheel: () => drivenWheel(),
  carried: () => carriedGear(),
} satisfies Record<string, () => Model>;
type Rig = keyof typeof RIGS;
const rigs = new Map<Rig, Played>();
function rig(name: Rig): Played {
  const own = rigs.get(name) ?? played(RIGS[name]());
  rigs.set(name, own);
  return own;
}
const fixture = async (name: string): Promise<Played> => played(((await import(join(FIXTURE_WORKSPACE.modelsDir, name, "model.ts"))) as ModelModule).default());

const functionOf = ({ functions }: PlayMechanism, name: string): PlayFunction => functions.find((f) => f.name === name)!;
const jointOf = ({ joints }: PlayMechanism, name: string): PlayJoint => joints.find((j) => j.name === name)!;
// The joint each body but the root hangs on.
const hangsOn = ({ joints }: PlayMechanism, body: number): PlayJoint => joints.find((j) => j.b === body && j.role !== "closes")!;
const bodyOf = ({ bodies }: PlayMechanism, part: string): number => bodies.findIndex((b) => b.parts.includes(part));
const partsOf = ({ view }: Played, number: string): string[] => view.parts.filter((p) => p.part === number).map((p) => p.id);

// What the parent of a joint at a value sees of its child.
function movedBy({ kind, point, axis }: PlayJoint, value: number): RigidMove {
  if (kind === "prismatic") return { rotation: STILL.rotation, shift: scaleVec(axis, value) };
  const rotation = rotationAbout(axis, value);
  return { rotation, shift: subVec(point, mulVec(rotation, point)) };
}
const on = (a: RigidMove, b: RigidMove): RigidMove => ({ rotation: mulMat(a.rotation, b.rotation), shift: movePoint(a, b.shift) });

const matrixOf = ({ rotation: r, shift: s }: RigidMove): Matrix4 => new Matrix4().set(r[0], r[1], r[2], s[0], r[3], r[4], r[5], s[1], r[6], r[7], r[8], s[2], 0, 0, 0, 1);
function moveOf({ elements: e }: Matrix4): RigidMove {
  return { rotation: [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]], shift: [e[12], e[13], e[14]] };
}

// How far apart two moves of the parts at these places are, the greater of LDU and degrees.
function apart(a: RigidMove, b: RigidMove, places: Vec3[]): number {
  const [p, q] = [a, b].map((m) => new Quaternion().setFromRotationMatrix(matrixOf(m)));
  return Math.max(p.angleTo(q) * DEGREES, ...places.map((x) => length(subVec(movePoint(a, x), movePoint(b, x)))));
}

// How far a move takes the line of a joint from where another does, the greater of LDU across it and degrees; `along`: also LDU along it. A ball has a point only.
function offLine(a: RigidMove, b: RigidMove, { kind, point, axis }: PlayJoint, along = true): number {
  const [x, y] = [a, b].map((m) => mulVec(m.rotation, axis));
  const off = subVec(movePoint(b, point), movePoint(a, point));
  const lean = kind === "ball" ? 0 : Math.asin(Math.min(1, length(cross(x, y)))) * DEGREES;
  return Math.max(length(along ? off : cross(off, x)), lean);
}

const SHAFT_JOINT = "9244c01"; // a universal joint, whose two shafts do not turn alike

// How far the bodies of the page stand from the viewer's with a slider at a value, and how many were compared, whole or by a line. Of a free joint the point and the line are compared, and what hangs on it from where the viewer has it; of a shaft with half a universal joint its line, along which it slides in the actuator; of what hangs on a string nothing. `along`: the shafts that turn with a joint that hears of this slider, where the viewer has them stand still; a joint of the page follows one other in all that moves it.
function compared({ view, m }: Played, train: MotionTrain, indexOf: Map<string, number>, f: PlayFunction, value: number, position: number): { worst: number; whole: number; lines: number; along: number[] } {
  const { moved, rest } = trainPose(train, position);
  const drawn = (part: string): RigidMove => moveOf(moved.find((x) => x.parts.includes(indexOf.get(part)!))?.matrix ?? rest);
  const driven = new Map(m.functions.map((g) => [g.joint, g === f ? value : (g.also.find((x) => x.joint === f.joint)?.per ?? 0) * value]));
  const out: RigidMove[] = [];
  const count = { worst: 0, whole: 0, lines: 0, along: [] as number[] };
  for (const [k, { parts }] of m.bodies.entries()) {
    const seen = drawn(parts[0]);
    const places = parts.map((id) => view.part(id).position);
    if (k === 0) {
      out.push(STILL);
      count.worst = apart(STILL, seen, places);
      continue;
    }
    const j = hangsOn(m, k);
    const free = j.role === "free";
    if (j.follows && j.follows.joint !== f.joint && value !== 0 && driven.get(j.follows.joint) !== 0 && apart(out[j.a], seen, places) <= CLOSE) {
      out.push(seen);
      count.along.push(k);
      continue;
    }
    const own = free ? out[j.a] : on(out[j.a], movedBy(j, j.follows ? j.follows.per * driven.get(j.follows.joint)! : driven.get(j.name)!));
    out.push(free ? seen : own);
    if (j.kind === "fixed") continue;
    const shaft = parts.some((id) => view.part(id).part === SHAFT_JOINT);
    count[free || shaft ? "lines" : "whole"] += 1;
    count.worst = Math.max(count.worst, free || shaft ? offLine(own, seen, j, free) : apart(own, seen, places));
  }
  return count;
}

test("each slider moves the parts as the viewer does", SKIP, () => {
  // `lead`: LDU a part runs ahead of the even turn of its motor, or behind it, through a bent universal joint, which a slider leaves out.
  const bodies: [Rig, whole: number, lines: number, lead: number][] = [["gripper", 6, 2, 1.3], ["arm", 3, 2, 4.5], ["crane", 3, 1, 0], ["wheel", 3, 2, 0]];
  for (const [name, whole, lines, lead] of bodies) {
    const own = rig(name);
    assert.deepEqual(own.m.bodies.flatMap((b) => b.parts).sort(), own.view.parts.map((p) => p.id).sort(), `${name}: every part is in one body`);
    const order = buildOrder(own.model);
    const indexOf = new Map(order.instances.map((p, i) => [p.key, i]));
    const trains = motionOf(toModelJson(own.model), indexOf, order.strands);
    assert.ok(own.m.functions.length > 0);
    for (const f of own.m.functions) {
      const train = trains.find((t) => t.name === f.name)!;
      const [low, high] = f.range;
      const rate = f.speed / (train.hand ? HAND : train.noLoadRpm * 6); // units of the slider per degree of the driver, its sign left open
      if (train.travel) near(high - low, rate * (train.travel[1] - train.travel[0]), 0.01 * (high - low), `${name}, ${f.name}: its range`);
      const tried = [1, -1].map((way) => [0, low, high, low + (high - low) / 3, high - (high - low) / 3].map((value) => compared(own, train, indexOf, f, value, (way * value) / rate)));
      const [best] = tried.sort((a, b) => Math.max(...a.map((x) => x.worst)) - Math.max(...b.map((x) => x.worst)));
      for (const [k, x] of best.entries()) {
        assert.ok(x.worst <= CLOSE + lead, `${name}, ${f.name}, place ${k}: ${x.worst} apart`);
        assert.deepEqual([x.whole + x.along.length, x.lines], [whole, lines], `${name}, ${f.name}`);
      }
    }
  }
});

test("a loop is closed where it was cut", SKIP, () => {
  for (const [name, { view, m }] of [["arm", rig("arm")], ["slider", played(slider())], ["parallelogram", played(parallelogram())]] as const) {
    const { analysis: { mech }, drivers } = solveMotion(view);
    const cuts = m.joints.filter((j) => j.role === "closes");
    assert.deepEqual(cuts.map((j) => j.kind), ["revolute"], name);
    let states = 0;
    let widest = 0;
    for (const { moves } of drivers.flatMap((d) => d.runs.flatMap((r) => r.states))) {
      states += 1;
      for (const j of cuts) {
        const [a, b] = [j.a, j.b].map((k) => moves[mech.bodyOf(m.bodies[k].parts[0])]);
        assert.ok(offLine(a, b, j) <= CLOSE, `${name}: ${offLine(a, b, j)} apart`);
        widest = Math.max(widest, length(subVec(movePoint(a, j.point), j.point)));
      }
    }
    assert.ok(states > 70 && widest > 20, `${name}: ${states} poses, the cut moved ${widest}`);
  }
});

test("drives have these ranges, speeds and forces", SKIP, () => {
  const ROUND: [number, number] = [-720, 720];
  // range, units a second and N·m or N; mm for a slide
  const drives: Partial<Record<Rig, Record<string, [unit: "degrees" | "mm", range: [number, number], speed: number, most: number]>>> = {
    gripper: { Grip: ["degrees", [-150, 150], 1250, 0.0768], Elbow: ["degrees", [-12.1, 42.5], 19.5, 1.56] },
    arm: { Lift: ["mm", [-21.4, 18.6], 5.43, 34] },
    crane: { Turning: ["degrees", ROUND, 180, 0.5], Boom: ["degrees", [-509, 225.5], 180, 0.5], Hook: ["degrees", [-449.4, 583.9], 180, 0.5] },
    wheel: { Wheel: ["degrees", ROUND, 810, 0.33] },
  };
  for (const [name, expected] of Object.entries(drives)) {
    const { m } = rig(name as Rig);
    assert.deepEqual(m.functions.map((f) => f.name).sort(), Object.keys(expected).sort(), name);
    for (const [is, [unit, range, speed, most]] of Object.entries(expected)) {
      const f = functionOf(m, is);
      const mm = unit === "mm" ? LDU_MM : 1;
      assert.equal(f.unit, unit === "mm" ? "LDU" : unit, is);
      f.range.forEach((v, i) => near(v * mm, range[i], Math.max(0.1, 0.01 * Math.abs(range[i])), `${is}, end ${i}`));
      near(f.speed * mm, speed, 0.01 * speed, `${is}, speed`);
      near(f.most, most, 0.01 * most, `${is}, force`);
    }
  }
  assert.equal(jointOf(rig("arm").m, functionOf(rig("arm").m, "Lift").joint).kind, "prismatic");
});

test("a slip clutch of another branch takes nothing from a slider's force", SKIP, () => {
  // A motor turns an arm through a slip clutch, 3 to 1. `branch`: its axle also turns a clutch that carries nothing, 9 to 1.
  const arm = (branch: boolean): PlayMechanism => {
    const s = new Sketch("arm", { stepLimit: null });
    motorBrick(s);
    s.beam("3703", [-7, 3.5, 0], "+x");
    s.beam("32525", [-7, -0.5, -1], "+y", { axis: "z" });
    for (const y of [-0.5, 3.5]) s.on("2780", [-7, y, -0.5], "z");
    s.on("3647", [-3, 1.5, 2.1], "z");
    s.on("3705", [-3, 3.5, 1.5], "z");
    s.on("76019", [-3, 3.5, 2.1], "z");
    s.beam("6632", [-3, 3.5, 3], "+y", { axis: "z", label: "arm" });
    s.on("3713", [-3, 3.5, 1], "z");
    if (branch) {
      s.on("3705", [-3, -0.5, 1.5], "z");
      s.on("x187", [-3, -0.5, 1], "z");
      s.on("3647", [-3, -0.5, 2.1], "z");
      s.on("3705", [-1, -0.5, 1.5], "z");
      s.on("76019", [-1, -0.5, 2.1], "z", { label: "other clutch" });
    }
    const { view, m } = played(built(s));
    const [{ joint }, ...none] = m.functions;
    const turned = m.bodies[jointOf(m, joint).b].parts.map((id) => view.part(id).label);
    assert.deepEqual([turned.includes("arm"), none], [true, []], "the slider turns the arm");
    const other = view.parts.find((p) => p.label === "other clutch");
    assert.equal(solveMotion(view).drivers[0].train!.shafts.some((x) => x.parts.includes(other?.id ?? "")), branch, "the motor turns the other clutch");
    return m;
  };
  for (const branch of [false, true]) near(arm(branch).functions[0].most, 0.039, 0.0005, `the clutch's 3.9 N·cm at the arm, with another branch: ${branch}`);
});

test("a function whose part another one moves too hears of it", SKIP, () => {
  const { m } = rig("carried");
  const [spin, swing] = [functionOf(m, "Spin"), functionOf(m, "Swing")];
  assert.deepEqual([spin.also, swing.also.map((x) => x.joint)], [[], [spin.joint]]);
  near(Math.abs(swing.also[0].per), 1 / 2, 1e-3, "degrees of the arm per degree of the crank's gear, which is as large as the one the arm carries");
});

test("what hangs on a wheel hangs free", SKIP, () => {
  const { m } = rig("wheel");
  const turning = jointOf(m, functionOf(m, "Wheel").joint).b;
  assert.deepEqual(m.joints.filter((j) => j.role === "free").map((j) => [j.kind, j.a]), [["revolute", turning], ["revolute", turning]]);
  assert.ok(m.joints.every((j) => j.role !== "closes"));
});

test("what the page cannot show is named", SKIP, () => {
  const { still } = rig("wheel").m;
  assert.deepEqual(still.map((s) => s.name), ["Technic Chain Link"]);
  assert.match(still[0].why, /22 links stand still/);
});

// The movement of a crane's function as the viewer plays it.
function crankOf(own: Played, name: string): MotionTrain {
  const order = buildOrder(own.model);
  return motionOf(toModelJson(own.model), new Map(order.instances.map((p, i) => [p.key, i])), order.strands).find((t) => t.name === name)!;
}

test("a function whose loop has slides alone to cut, or that turns nothing evenly but what another one drives, stands still and leaves the others playing", SKIP, () => {
  for (const [model, name, why] of [
    [wedge(), "Push", "its linkage has no hinge the page can close"],
    [yoke(), "Pin", "every joint it moves evenly is driven by another function"],
  ] as const) {
    const { m } = played(model);
    assert.deepEqual([m.still, m.functions.map((f) => f.name)], [[{ name, why }], ["Turn"]]);
  }
});

test("a string is wound on the drum it is tied to, and names what hangs on it alone", SKIP, () => {
  const own = rig("crane");
  const { m } = own;
  const [boom, hook] = m.strings;
  const { bodies, reels: [reel] } = crankOf(own, "Hook");
  assert.equal(reel.strand, 1);
  const { per, axis } = bodies[reel.body].turn!;
  const drum = jointOf(m, functionOf(m, "Hook").joint);
  assert.equal(hook.drum!.joint, drum.name);
  near((-hook.drum!.way * hook.drum!.radius) / DEGREES, (reel.payout / per) * dot(axis, drum.axis), 1e-4, "LDU the hook goes down per degree of its drum");
  // The boom's string leaves its drum a stud above the axle, on the way to a post 4 studs beside that point and 3.5 above it.
  assert.deepEqual([boom.drum!.joint, boom.drum!.way], [functionOf(m, "Boom").joint, 1]);
  near(boom.drum!.radius, (20 * 4) / Math.hypot(4, 3.5), 0.01, "how far the boom's string runs from the axle of its drum");
  assert.deepEqual(m.strings.map((s) => [s.color, s.points.length]), [[0, 4], [4, 5]]);
  assert.deepEqual([hook.carries, boom.carries], [hook.points.at(-1)!.body, null]);
  const { kind, role, a } = hangsOn(m, hook.carries!);
  assert.deepEqual([kind, role, a], ["fixed", "free", hook.points.at(-2)!.body]);
});

test("a function on a string ends where what the string holds does", SKIP, () => {
  const own = rig("crane");
  const { view, m } = own;
  const [boom, hook] = m.strings;
  const lengthOf = (points: Vec3[]): number => points.slice(1).reduce((sum, p, i) => sum + length(subVec(p, points[i])), 0);
  // The LDU of string a slider lets out at its ends.
  const letOut = (name: string, { drum }: PlayString): number[] => functionOf(m, name).range.map((v) => (-drum!.way * drum!.radius * v) / DEGREES);

  // The boom is drawn at 60 degrees above level. Turned about its foot until the string has the length of a slider's end, it stands where the stability check finds the table and the crane's body.
  const foot = hangsOn(m, boom.points.at(-1)!.body);
  assert.equal(foot.a, jointOf(m, boom.drum!.joint).a);
  const points = boom.points.map(({ at }) => at);
  const lengthAt = (degrees: number): number => lengthOf([...points.slice(0, -1), movePoint(movedBy(foot, degrees), points.at(-1)!)]) - lengthOf(points);
  const up = lengthAt(1) < 0 ? 1 : -1; // the way about the foot that takes string in
  const levels = letOut("Boom", boom).map((out) => {
    const raised = Array.from({ length: 1740 }, (_, i) => -120 + i / 10); // degrees from where the boom is drawn, short of where it lies in line with its string
    return 60 + raised.reduce((a, b) => (Math.abs(lengthAt(up * b) - out) < Math.abs(lengthAt(up * a) - out) ? b : a));
  });
  near(levels[0], -52.2, 0.3, "the boom let down to the table");
  near(levels[1], 105.5, 0.3, "the boom raised to the post");
  const held = jointOf(m, foot.name).limit!;
  near(held[1] - held[0], levels[1] - levels[0], 0.2, "its hinge ends there too, so that nobody can pull it over backwards");

  // The hook goes from the tip down to the table, as the viewer's does.
  const [reel] = crankOf(own, "Hook").reels;
  const drawn = length(subVec(reel.to, reel.from));
  assert.deepEqual(letOut("Hook", hook).map((v) => Math.round(v + drawn)).sort((a, b) => a - b), [Math.round(reel.min), Math.round(reel.max!)].sort((a, b) => a - b));
  assert.equal(jointOf(m, functionOf(m, "Hook").joint).limit, null, "the string ends it, not its drum");
  assert.equal(view.strands.length, 2);
});

test("a drum with two strings ends with the first, and one whose string holds nothing stands still", SKIP, () => {
  // A brick on each of two strings of one axle, which let it down by so many studs before it is at the table 4 studs below the axle.
  const lowered = (...drops: number[]): Played => played(threeGearTrain((s, output) => {
    for (const level of [-6, -9, -12, -15, -18]) s.brick("3001", [-2, -1.5], level);
    drops.forEach((drop, i) => s.hang("3700", "hole0", s.string([[output, "axle0"], [2, -0.5, 1.5 + i], [2, -0.5 - drop, 1.5 + i]]), { label: `weight ${i}` }));
  }));
  const [short, long, both] = [lowered(1), lowered(3), lowered(1, 3)].map(({ m }) => m.functions[0].range);
  const [least, most] = [short, long].map(([low, high]) => [Math.min(-low, high), Math.max(-low, high)]);
  assert.ok(most[0] > least[0] && least[1] > most[1], "the higher one is up sooner and down later");
  assert.deepEqual([Math.min(-both[0], both[1]), Math.max(-both[0], both[1])].map(Math.round), [least[0], most[1]].map(Math.round));
  const tied = (): Played => played(threeGearTrain((s, output) => {
    for (const level of [-6, -9, -12]) s.brick("3001", [-2, -1.5], level);
    s.string([[output, "axle0"], [2, -0.5, 1.5], [2, -3.5, 0.5]]);
  }));
  assert.throws(tied, /Motor 1, the string it winds holds nothing that moves/);
});

test("a function plays whose shaft a belt or a hose starts on", SKIP, async () => {
  const turned = played(belt());
  assert.deepEqual(turned.m.functions.map((f) => [f.name, f.range]), [["Turn", [-720, 720]]]);
  const pulleys = ["driver", "driven"].map((label) => hangsOn(turned.m, bodyOf(turned.m, turned.view.parts.find((p) => p.label === label)!.id)));
  const [follows] = pulleys.flatMap((j) => j.follows ?? []);
  assert.deepEqual(pulleys.map((j) => j.role).sort(), ["driven", "follows"]);
  near(follows.per, 1, 1e-6, "the other pulley");
  // The belt is drawn on the brick, which bears both pulleys, and nothing winds it.
  const [{ points, drum, carries }] = turned.m.strings;
  assert.deepEqual([points.length, drum, carries], [turned.view.bent[0].points.length, null, null]);
  assert.deepEqual(new Set(points.map((p) => p.body)), new Set([bodyOf(turned.m, turned.view.parts.find((p) => p.label === "brick")!.id)]));

  // A hose from a switch to a cylinder that a hand swings follows each with the end that is on it.
  const swung = played(hose("hose"), { cylinder: "Swing" });
  assert.deepEqual([swung.m.functions.map((f) => f.name), swung.m.still.filter((s) => s.name === "Swing")], [["Swing"], []]);
  const ends = ["switch", "cylinder"].map((label) => bodyOf(swung.m, swung.view.parts.find((p) => p.label === label)!.id));
  const [{ points: line }] = swung.m.strings;
  assert.deepEqual([line[0].body, line.at(-1)!.body], ends);
  assert.notEqual(ends[0], ends[1]);
  const { text } = sceneTab(turned.model, turned.view, turned.m, { touch: [], things: [], load: null }, "en", null);
  assert.equal((JSON.parse(text) as { ropes: { path: unknown[] }[] }).ropes[0].path.length, points.length, "the page draws it");
});

test("what a string holds and nothing stops has no end at its hinge, and its string has", SKIP, () => {
  // An arm of 4 studs on an axle out of the brick, high above the table and in front of everything, its tip on a string from the drum.
  const { view, m } = played(threeGearTrain((s, output) => {
    for (let level = -6; level >= -18; level -= 3) s.brick("3001", [-2, -1.5], level);
    s.on("3706", [6, -0.5, 2.5], "z");
    const arm = s.beam("32316", [6, -0.5, 4.5], "+x", { axis: "z", label: "arm" });
    s.string([[output, "axle0"], [1, 0.5, 4.5], [10, -0.5, 4.5]], { to: arm });
  }));
  const [{ run }] = heldByStrings(view, solveMotion(view).analysis);
  assert.deepEqual(run.ends, [null, null], "it comes round");
  assert.equal(hangsOn(m, bodyOf(m, view.parts.find((p) => p.label === "arm")!.id)).limit, null);
  // The tip is 9.06 studs from where the string leaves the drum, and 1.1 at the nearest, on the other side of the axle.
  const [{ range }] = m.functions;
  const [{ drum }] = m.strings;
  const taken = range.map((v) => (drum!.way * drum!.radius * v) / DEGREES / 20).sort((a, b) => a - b); // studs of string
  near(taken[1], Math.hypot(9, 1) - (Math.hypot(5, 1) - 4), 0.05, "taken in");
  near(taken[0], Math.hypot(9, 1) - (Math.hypot(5, 1) + 4), 0.05, "let out");
});

test("a vehicle stands on its wheels", SKIP, async () => {
  const own = await fixture("rolling-chassis");
  const { view, m } = own;
  assert.ok(m.bodies[0].parts.some((id) => view.part(id).label === "floor-rear"), "its chassis is the root");
  const wheels = [...new Set(partsOf(own, "56145c01").map((id) => bodyOf(m, id)))];
  assert.equal(wheels.length, 2);
  assert.deepEqual(wheels.map((b) => [hangsOn(m, b).kind, hangsOn(m, b).a]), [["revolute", 0], ["revolute", 0]]);
  const table = tableParts(view);
  assert.ok(table.length > 0 && table.every((p) => wheels.includes(bodyOf(m, p.id))), table.map((p) => p.id).join());
});

test("a crank on a motor's shaft shares the motor's slider", SKIP, () => {
  const plain = played(threeGearTrain()).m;
  assert.equal(plain.functions.length, 1);
  const cranked = played(threeGearTrain(), { 3647: "Crank" });
  assert.deepEqual(solveMotion(cranked.view).drivers.map((d) => d.by), ["motor", "hand"]);
  assert.deepEqual(cranked.m, plain);
  near(plain.functions[0].most, 0.55, 0.01, "the motor's 11 N·cm through 5 to 1");
});

test("a pushed part slides by its travel", SKIP, () => {
  const { view, m } = played(carriage({ hand: true }));
  const [{ train }] = solveMotion(view).drivers;
  const [{ name, unit, joint, range, speed, most, also }] = m.functions;
  assert.deepEqual([m.functions.length, name, unit, jointOf(m, joint).kind, also], [1, "push", "LDU", "prismatic", []]);
  near(speed * LDU_MM, 40, 1e-3, "mm a second");
  near(most, 20, 1e-3, "N");
  assert.ok(train!.travel![1] > 20);
  range.forEach((v, i) => near(v, train!.travel![i], CLOSE, `end ${i}`));
  assert.deepEqual(jointOf(m, joint).limit, range);
});

test("a cylinder has a slider of its own, as long as its stroke", SKIP, () => {
  for (const [name, said] of [["Lift", "Lift"], [undefined, "Pneumatic Cylinder 1 x 5 with 2 Stepped Inlets [V2]"]] as const) {
    const { view, m } = played(air({ extension: 19, name }));
    const [{ name: shown, driver, unit, joint, range, speed, most, also }, ...others] = m.functions;
    const [cylinder, arm] = ["cylinder", "arm"].map((label) => view.parts.find((p) => p.label === label)!.id);
    assert.deepEqual([others, shown, driver, unit, also], [[], said, cylinder, "LDU", []]);
    const own = jointOf(m, joint);
    assert.deepEqual([own.kind, own.role, own.limit], ["prismatic", "driven", range]);
    assert.ok(m.bodies[own.a].parts.concat(m.bodies[own.b].parts).includes(cylinder), "the joint is that between its halves");
    range.forEach((v, i) => near(v, [-19, 19][i], CLOSE, `end ${i}`));
    near(speed * LDU_MM, 40, 1e-3, "mm a second");
    near(most, 20, 1e-3, "N");
    // The arm hangs on the brick and closes the loop with the rod.
    assert.deepEqual([hangsOn(m, bodyOf(m, arm)).kind, m.joints.filter((j) => j.role === "closes").length], ["revolute", 1]);
    assert.ok(m.bodies[0].parts.includes(view.parts.find((p) => p.label === "brick")!.id));
  }
  // Two that move one arm share a slider.
  for (const second of ["beside", "apart"] as const) assert.equal(played(air({ second, extension: 10 })).m.functions.length, 1, second);
});

test("a servo's slider goes as far as the check reads it from all builds of the model", SKIP, () => {
  const [first, further] = [0, 1.6].map((at) => carriage({ racks: 1, servo: true, at }));
  const rangeOf = (poses: ModelView[]): number[] => played(first, { "99498c01": "Slide" }, poses).m.functions[0].range.map((v) => Math.abs(Math.round(v))).sort((a, b) => a - b);
  // The second build stands half a turn of the servo further on.
  assert.deepEqual([rangeOf([]), rangeOf([new ModelView(toModelJson(further))])], [[90, 90], [0, 180]]);
});

test("what a cam lifts stands still in the copy, which says why, and its crank turns", SKIP, () => {
  // The bush that rolls on the rim still turns on its own pin.
  for (const [follower, name, roles, rig] of [["rod", "3706", ["driven"], cam()], ["arm", "32525", ["driven"], cam({ follower: "arm" })], ["roller", "32316", ["driven", "free"], cam({ follower: "roller" })], ["on two cams", "3706", ["driven"], camPair()]] as const) {
    const { view, m } = played(rig);
    assert.deepEqual(m.joints.map((j) => [j.kind, j.role]), roles.map((role) => ["revolute", role]), follower);
    assert.equal(m.bodies.length, 1 + roles.length, follower);
    assert.deepEqual(m.functions.map((f) => f.name), ["Turn"], follower);
    assert.deepEqual(m.still.map((s) => s.name), [partName(name, view.parts.find((p) => p.part === name)!.catalog.name, "en")]);
    assert.match(m.still[0].why, /^what moves it turns in no fixed ratio to it/);
  }
});

test("what a pawl takes along stands still in the copy, and a winch that one holds turns the way it goes alone", SKIP, () => {
  const { view, m } = played(ratchet());
  assert.deepEqual(m.functions.map((f) => [f.name, f.range]), [["Turn", [-720, 720]]]);
  assert.deepEqual(m.still.map((s) => s.name), [partName("32269", view.parts.find((p) => p.part === "32269")!.catalog.name, "en")]);
  assert.match(m.still[0].why, /^what moves it turns in no fixed ratio to it/);
  const ranges = (["+z", "-z"] as const).map((free) => played(heldWinch({ free })).m.functions[0].range.map(Math.round).sort((a, b) => Math.abs(a) - Math.abs(b)));
  assert.deepEqual(ranges.map(([end, far]) => [Math.abs(end), Math.abs(far)]), [[0, 720], [0, 720]]);
  assert.equal(ranges[0][1], -ranges[1][1]);
});

test("a model whose functions all stand still is refused", SKIP, async () => {
  await assert.rejects(fixture("tracked-vehicle"), /no function of tracked-vehicle can move in the copy: Kette 1, the track wheels turn and the tracks stand still.*; Kette 2, /);
  assert.throws(() => played(carriage()), /nothing in carriage is moved by a motor or a hand/);
});

test("a model of more bodies than a scene holds is refused with their number", SKIP, () => {
  const s = new Sketch("many", { stepLimit: null });
  for (let row = 0; row < 7; row += 1) {
    for (const level of [6 * row, 6 * row + 3]) s.brick("3703", [-8, 0], level);
    for (let x = -7; x <= 7; x += 1) {
      s.on("32062", [x, 2.4 * row + 0.7, 1], "z");
      s.on("3647", [x, 2.4 * row + 0.7, 1.5], "z", { label: `gear ${row} ${x}` });
    }
  }
  assert.throws(() => played(built(s), { "gear 0 -7": "Crank" }), /many has 106 bodies .* a scene holds 100/);
});

test("a rack follows its pinion and a differential's sides follow alike", SKIP, () => {
  const racked = played(carriage({ racks: 1 }));
  const [slide] = racked.m.functions;
  const carried = hangsOn(racked.m, bodyOf(racked.m, partsOf(racked, "3743")[0]));
  assert.deepEqual([slide.name, jointOf(racked.m, slide.joint).kind, carried.kind, carried.follows!.joint], ["slide", "revolute", "prismatic", slide.joint]);
  near(Math.abs(carried.follows!.per), (8 * 8) / 360, 1e-4, "LDU of the rack per degree of its 8 tooth pinion");

  const geared = played(differential());
  const { m, view } = geared;
  const [left, right] = ["left wheel", "right wheel"].map((l) => hangsOn(m, bodyOf(m, view.parts.find((p) => p.label === l)!.id)));
  assert.equal(m.functions.length, 1);
  assert.deepEqual([left.role, right.role, right.follows!.joint, sameLine(left, right, LINE_TOLERANCE)], ["driven", "follows", left.name, true]);
  near(right.follows!.per * dot(left.axis, right.axis), 1, 1e-3, "one side per turn of the other");
});

// The files.

const FOUR = ["gripper", "crane", "wheel", "arm"] as const;
const META: DesignMeta = { title: "Modell", language: "de", credits: ["Part data"], at: "2026-01-02T03:04:05Z" };
const FINEST = 0.001; // mm
const TOLERANCE = 0.01; // mm, or degrees

// A box for every part, which needs no shape.
const box: typeof linesOf = (_part, _body, colour) => ({ lines: ["  sketch s1 on xy { o = rect(8, 8) }", "  a1 = extrude(s1, 8)"], main: colour });

type Modelled = Pick<Played, "view" | "m">;
type Copy<Own extends Modelled = Modelled> = Own & {
  files: Map<string, string>;
  read: ReadAssembly;
};
function written<Own extends Modelled>(own: Own, lines?: typeof linesOf): Copy<Own> {
  const files = designFiles(own.view, own.m, META, lines);
  return { ...own, files, read: readAssembly("main", files) };
}
const copies = new Map<Rig, Copy<Played>>();
function copyOf(name: Rig): Copy<Played> {
  const copy = copies.get(name) ?? written(rig(name), box);
  copies.set(name, copy);
  return copy;
}

// LDraw's axes, whose y points down, as the page has them.
const upright = ([x, y, z]: Vec3): Vec3 => [x, z, -y];
const inMm = (v: Vec3): Vec3 => scaleVec(upright(v), LDU_MM);
const degreesApart = (a: Vec3, b: Vec3): number => Math.atan2(length(cross(a, b)), dot(a, b)) * DEGREES;
// A point of the model as the page has it, its table at height 0.
function onTable(v: Vec3, ground: number): Vec3 {
  return inMm([v[0], v[1] - ground, v[2]]);
}

type Seat = Pick<CatalogConnector, "mid" | "axis" | "ref">;
// A part's connector nearest to its origin, as its catalog part holds it and as the model has it; a part without one has its own axes.
function anchorOf(p: PartView): [held: Seat, stands: Seat] {
  const own: Seat = { mid: [0, 0, 0], axis: [0, 1, 0], ref: [1, 0, 0] };
  const stands = p.catalog.connectors.reduce<CatalogConnector | null>((x, c) => (x && length(x.mid) <= length(c.mid) ? x : c), null);
  return stands ? [getPart(p.part).connectors.find((c) => c.name === stands.name)!, stands] : [own, own];
}

// How far a part of the copy stands from where the model has it, the greater of mm and degrees. At its connector the four decimals of its directions add up to 1e-4 of the way there.
function astray({ at }: ReadPlaced, p: PartView, ground: number): number {
  const [held, stands] = anchorOf(p);
  const turned = (v: Vec3): Vec3 => pointAt({ ...at, origin: [0, 0, 0] }, upright(v));
  return Math.max(
    length(subVec(pointAt(at, inMm(held.mid)), onTable(worldPoint(p, stands.mid), ground))) - 1e-4 * length(inMm(held.mid)),
    degreesApart(turned(held.axis), upright(mulVec(p.rotation, stands.axis))), degreesApart(turned(held.ref), upright(mulVec(p.rotation, stands.ref))),
  );
}

// Checks that the bodies of a copy hold the parts of the model's bodies, each once and in its place, with its number, title, mass and centre of mass.
function standsAsBuilt({ view, m, read }: Copy): void {
  const ground = tableY(view);
  assert.equal(read.parts.size, view.parts.length);
  for (const [k, { parts }] of m.bodies.entries()) {
    const open = [...read.parts].filter(([path]) => path.startsWith(`b${k + 1}.`)).map(([, placed]) => placed);
    for (const p of parts.map((id) => view.part(id))) {
      const alike = open.filter(({ file, part }) => file.startsWith(`p${p.part}_`) && part.title === partName(p.part, p.catalog.name, META.language));
      const [first] = alike.map((x) => ({ x, off: astray(x, p, ground) })).sort((a, b) => a.off - b.off);
      assert.ok(first && first.off <= TOLERANCE, `body ${k + 1}, ${p.id}, ${p.part}: ${first?.off} off`);
      const { grams, centre } = massOf(p.catalog);
      const posed = p.extension !== undefined || p.bend !== undefined; // the cells its mass is counted in lie otherwise across it
      near(first.x.part.mass!, grams, posed ? 0.05 : 0.001, `the mass of ${p.id}`);
      const from = length(subVec(pointAt(first.x.at, first.x.part.centre!), onTable(worldPoint(p, centre), ground)));
      assert.ok(from <= (posed ? 0.1 : 2 * TOLERANCE), `the centre of mass of ${p.id}, ${p.part}: ${from} mm off`);
      open.splice(open.indexOf(first.x), 1);
    }
    assert.deepEqual(open, [], `body ${k + 1}`);
  }
}

test("every part of the copy stands where the model has it", SKIP, () => {
  for (const name of FOUR) standsAsBuilt(copyOf(name));
});

// Parts at places of their own, without connections, as one body.
function loose(parts: (Pick<PartRecord, "part" | "position"> & Partial<PartRecord>)[]): Modelled {
  const view = new ModelView({ name: "loose", parts: parts.map((p, i) => ({ id: `p${i}`, color: 71, rotation: IDENTITY, ...p })), connections: [], strands: [], joints: [], steps: [] });
  return { view, m: { bodies: [{ parts: view.parts.map((p) => p.id) }], joints: [], functions: [], strings: [], still: [] } };
}

test("a body that slides or bends stands where the model has it", SKIP, () => {
  const lean = rotationAbout([0.6, 0, 0.8], 35);
  const copy = written(loose([
    { part: "3001", position: [0, 0, 0] },
    { part: "61927c01", position: [100, -40, 0], extension: 0 }, { part: "61927c01", position: [-100, -40, 30], rotation: lean, extension: 62.5 },
    { part: "9244c01", position: [0, -80, 0] }, { part: "9244c01", position: [60, -80, 0], rotation: lean, bend: [20, -35] },
  ]), box);
  standsAsBuilt(copy);
  assert.deepEqual([...copy.files.keys()].filter((f) => f.endsWith(".part.txt")).sort(), ["p3001_71", "p61927c01_1_71", "p61927c01_71", "p9244c01_1_71", "p9244c01_71"].map((f) => `${f}.part.txt`), "one file however far it is out or bent");
});

test("every name a file uses is defined above it, and every file it uses is there", SKIP, () => {
  for (const [name, loops, least] of [["gripper", 0, 5], ["arm", 1, 1]] as const) {
    const { files, read } = copyOf(name); // the reader refuses a name that no line above has, and a joint that follows one that follows
    const uses = new Set([...files.values()].flatMap((text) => [...text.matchAll(/"(\w+\.(?:part|asm))"/g)].map((x) => `${x[1]}.txt`)));
    assert.deepEqual([...uses].sort(), [...files.keys()].filter((f) => f !== "main.asm.txt" && f !== "design.json").sort(), `${name}: the files used are the files there`);
    const follows = read.joints.flatMap((j) => j.follows ?? []);
    assert.ok(follows.length > least && follows.every((f) => read.joints.find((o) => o.name === f.joint)!.follows === null), name);
    const closing = read.joints.filter((j) => j.closes);
    assert.equal(closing.length, loops, name);
    for (const { name: id, sides, frames: [a, b] } of closing) {
      for (const side of sides) assert.equal([...read.parts.values()].filter((p) => p.file === read.parts.get(side)!.file).length, 1, `${side}, on which ${id} closes, has a file of its own`);
      const [gap, lean] = [length(subVec(a.origin, b.origin)), Math.max(degreesApart(a.z, b.z), degreesApart(a.x, b.x))];
      assert.ok(gap <= FINEST && lean <= TOLERANCE, `${name}, ${id}: ${gap} mm and ${lean} degrees apart`);
    }
    const all = [...files.values()].flatMap((text) => [...text.matchAll(/^ {2}(?:joint|close) (\w+)/gm)].map((x) => x[1]));
    assert.equal(new Set(all).size, all.length, `${name}: no two joints of a design share a name`);
  }
});

test("a joint of the page moves as the movements have it", SKIP, () => {
  const [arm, wheel, racked] = [copyOf("arm"), copyOf("wheel"), written(played(carriage({ racks: 1 })), box)];
  const seen = new Set<string>();
  for (const { view, m, read } of [arm, wheel, racked, copyOf("gripper")]) {
    const ground = tableY(view);
    for (const j of m.joints) {
      const is = read.joints.find((x) => x.name === j.name)!;
      const unitOf = ({ kind }: PlayJoint): number => (kind === "prismatic" ? LDU_MM : 1); // the page's of one of the model's
      assert.deepEqual([is.kind, is.closes, is.sides], [j.kind, j.role === "closes", [`b${j.a + 1}.b`, `b${j.b + 1}.b`]], j.name);
      const [{ origin, z }] = is.frames;
      assert.ok(length(subVec(origin, onTable(j.point, ground))) <= FINEST && degreesApart(z, upright(j.axis)) <= TOLERANCE, `${view.json.name}, ${j.name}: its line`);
      assert.equal(is.limit === null, j.limit === null, j.name);
      is.limit?.forEach((v, i) => near(v, j.limit![i] * unitOf(j), 0.005, `${j.name}, end ${i}`));
      assert.equal(is.follows?.joint, j.follows?.joint, j.name);
      if (!j.follows) continue;
      const leader = jointOf(m, j.follows.joint);
      seen.add(`${j.kind} after ${leader.kind}`);
      // How far it goes for 90 degrees or 9 mm of the other.
      const { ratio, perTurn } = is.follows!;
      const way = leader.kind === "prismatic" ? 9 : 90;
      const goes = ratio !== null ? way * ratio : j.kind === "prismatic" ? (way / 360) * perTurn! : (way / perTurn!) * 360;
      near(goes, (way / unitOf(leader)) * j.follows.per * unitOf(j), 1e-3 * Math.abs(goes), `${view.json.name}, ${j.name} after ${leader.name}`);
    }
  }
  assert.deepEqual([...seen].sort(), ["prismatic after revolute", "revolute after prismatic", "revolute after revolute"]);
  assert.deepEqual(arm.read.joints.filter((j) => j.free).map((j) => j.name), ["j1", "j2"], "the two hinges on the loop that nothing drives");
  assert.ok(wheel.read.joints.every((j) => !j.free), "the hinge of what hangs is on no loop");
});

test("a body has the name of the function that moves it", SKIP, () => {
  const titlesOf = ({ m, files }: Copy): string[] => m.bodies.map((_, k) => readAssembly(`b${k + 1}`, files).title);
  const [crane, wheel] = [copyOf("crane"), copyOf("wheel")];
  const titles = titlesOf(crane);
  assert.equal(titles[0], "Basis");
  for (const f of crane.m.functions) assert.equal(titles[jointOf(crane.m, f.joint).b], f.name);
  const hung = hangsOn(wheel.m, wheel.m.bodies.findIndex((b) => b.parts.some((id) => wheel.view.part(id).label === "gondola"))).b;
  const geared = jointOf(wheel.m, wheel.m.joints.find((j) => j.role === "follows")!.name).b;
  const names = titlesOf(wheel);
  assert.deepEqual([names[geared], names[hung]], ["Wheel", partName("3700", getPart("3700").name, "de")], "a shaft that turns with it has it too, and a body that hangs free is called by its heaviest part");
});

test("a second colour is the same part", SKIP, () => {
  const { files } = written(loose([
    { part: "3701", color: 4, position: [0, 0, 0] }, { part: "3701", color: 14, position: [0, -24, 0] },
    { part: "58120c01", color: 25, position: [0, -80, 0] }, { part: "58120c01", position: [0, -140, 0] },
  ]));
  const [red, yellow] = ["p3701_4", "p3701_14"].map((f) => readPart(f, files));
  assert.match(files.get("p3701_14.part.txt")!, /^ {2}body = import\("p3701_4\.part"\)$/m);
  assert.notEqual(red.colour, yellow.colour);
  let inside = 0;
  for (let x = -15.5; x < 16; x += 1) for (let y = -3.75; y < 4; y += 0.5) for (let z = -9.25; z < 2; z += 0.5) {
    const solid = inPart(red, [x, y, z]);
    inside += Number(solid);
    assert.equal(inPart(yellow, [x, y, z]), solid);
  }
  assert.ok(inside > 1000, `${inside} points in the brick`);
  // The motor's hub has a colour of its own.
  for (const f of ["p58120c01_25", "p58120c01_71"]) {
    assert.doesNotMatch(files.get(`${f}.part.txt`)!, /import/);
    assert.ok([...readPart(f, files).features.values()].some((x) => x.colour !== null), f);
  }
  // A part placed in the colour of its own hub has no line that names one.
  const hub: typeof linesOf = (_part, _body, colour) => ({ lines: [...box(getPart("3001"), 0, colour).lines, "  a2 = extrude(s1, 8, from: 8)", ...(colour === 25 ? [] : ['  color a2 "#fe8a18"'])], main: colour });
  const painted = written(loose([{ part: "3001", color: 25, position: [0, 0, 0] }, { part: "3001", color: 4, position: [0, -24, 0] }, { part: "3001", color: 14, position: [0, -48, 0] }]), hub).files;
  assert.deepEqual(["p3001_4", "p3001_14"].map((f) => readPart(f, painted).features.get("a2")?.colour), ["#fe8a18", "#fe8a18"]);
});

test("every file is text, and one too long to be read is refused", SKIP, () => {
  for (const name of FOUR) {
    const { files } = copyOf(name);
    for (const [file, text] of files) {
      assert.doesNotMatch(text, /\.stl/i, file);
      assert.doesNotMatch(text, /[A-Za-z0-9]{81}/, file);
    }
    assert.deepEqual([...files.keys()].slice(-2), ["design.json", "main.asm.txt"]);
  }
  assert.deepEqual(JSON.parse(copyOf("wheel").files.get("design.json")!), { v: 1, createdOnFiles: { v: 1, at: META.at }, title: "Modell", units: "metric", couldInjure: true, suggest: [] });
  const long = "  // ".padEnd(MOST_CHARACTERS, "word ");
  const brick = loose([{ part: "3001", position: [0, 0, 0] }]);
  assert.throws(() => designFiles(brick.view, brick.m, META, (_part, _body, colour) => ({ lines: [long], main: colour })), /p3001_\d+\.part\.txt in the copy of loose has 400\d{3} characters, and at most 400000 can be read/);
  // What needs no drawing is measured before the first one.
  const drawn: string[] = [];
  assert.throws(() => designFiles(brick.view, brick.m, { ...META, credits: [long] }, (part, body, colour) => (drawn.push(part.id), box(part, body, colour))), /main\.asm\.txt in the copy of loose has 40\d{4} characters/);
  assert.deepEqual(drawn, []);
});

test("the bodies weigh what the model weighs", SKIP, () => {
  for (const name of FOUR) {
    const { view, read } = copyOf(name);
    near([...read.parts.values()].reduce((sum, { part }) => sum + part.mass!, 0), (checkStability(view).data as { massGrams: number }).massGrams, 0.5, name);
  }
});

test("a label in a model's code does not travel", SKIP, () => {
  const WORD = "zwetschgendatschi";
  const inner = new Sketch(WORD, { stepLimit: null });
  inner.brick("3703", [-8, 0], 0, { label: WORD });
  inner.on("32062", [0, 0.7, 1], "z", { label: WORD });
  inner.on("3647", [0, 0.7, 1.5], "z", { label: WORD, function: "Drehen" });
  inner.step(WORD);
  const outer = new Sketch(WORD, { stepLimit: null });
  outer.place(inner, [0, 0, 0], { label: WORD });
  const own = played(built(outer, WORD));
  assert.ok(own.view.parts.length === 3 && own.view.parts.every((p) => p.label?.includes(WORD) && p.id.includes(WORD)), own.view.parts.map((p) => `${p.id} ${p.label}`).join());
  const { files } = written(own, box);
  assert.match(files.get("b2.asm.txt")!, /assembly "Drehen"/);
  for (const [file, text] of files) assert.ok(!file.includes(WORD) && !text.includes(WORD), file);
});

test("a title cannot end the text it stands in", SKIP, () => {
  const { view, m } = loose([{ part: "3001", position: [0, 0, 0] }]);
  const title = 'Der "Kran"\\\n}';
  const files = designFiles(view, m, { ...META, title }, box);
  assert.equal(readAssembly("main", files).title, "Der 'Kran'' }");
  assert.equal(JSON.parse(files.get("design.json")!).title, title);
});

test("the files name whom to credit", SKIP, () => {
  const LIBRARIES = "Part data: LDraw.org Parts Library, CC BY 4.0, and LDCad Shadow Library, CC BY-SA 4.0";
  const dir = mkdtempSync(join(tmpdir(), "brickineer-credits-"));
  try {
    const folder = (name: string): string => {
      mkdirSync(join(dir, name));
      return join(dir, name);
    };
    assert.deepEqual(credits(folder("own")), [LIBRARIES], "a family's own model");
    const [fetched, unlicensed, shared] = ["fetched", "unlicensed", "shared"].map(folder);
    writeSource(fetched, { author: "Kim", licence: "CC BY-SA 4.0", sourceUrl: "https://example.org" });
    writeSource(unlicensed, { author: "Kim" });
    const shareKey = "geheimnis-0123456789";
    writeSource(shared, { shareKey });
    const { view, m } = loose([{ part: "3001", position: [0, 0, 0] }]);
    for (const [from, lines] of [[fetched, [LIBRARIES, "Model: Kim, CC BY-SA 4.0"]], [unlicensed, [LIBRARIES, "Model: Kim"]], [shared, [LIBRARIES]]] as const) {
      const files = designFiles(view, m, { ...META, credits: credits(from) }, box);
      assert.deepEqual(readAssembly("main", files).notes, lines);
      assert.ok([...files.values()].every((text) => !text.includes(shareKey)));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The scene.

interface Drawn { box?: Vec3; cylinder?: [diameter: number, length: number]; ball?: number; at?: Vec3; turn?: Vec3 }
interface Prop { shapes?: Drawn[]; model?: string; grams: number | string; at: Vec3; turn?: Vec3 }
interface Slider { name: string; id: string; range: [number | string, number | string]; value: number | string; step: number | string; unit?: string; on?: string }
interface Rope { path: [string, number, number, number][]; color: string; d: number; winds?: { joint: string; d: number; way: number } }
interface Tab {
  title: string; about: string; physics: number;
  design: { at: Vec3; loose?: string[]; flexible: string[]; standIns: Record<string, Drawn[]> };
  joints: Record<string, { sound: string }>;
  props: Record<string, Prop>; ropes?: Rope[];
  camera: { from: [number, number]; at: Vec3; span: number };
  scenes: [TabScene, ...TabScene[]];
}
interface TabScene { title: string; sliders: Slider[]; electronics: { sensors?: Record<string, { joint: string }>; outputs: { motor: string; to: string; speed: string; most: string }[] } }

const NOTHING: Choice = { things: [], touch: [], load: null };

function scened({ model, view, m }: Played, choice: Partial<Choice>, look: Vec3 | null = null, language: "de" | "en" = "en"): { tab: Tab; leftOut: LeftOut[] } {
  const { text, leftOut } = sceneTab(model, view, m, { ...NOTHING, ...choice }, language, look);
  return { tab: JSON.parse(text) as Tab, leftOut };
}

// A formula of the scene with these values for its names.
function worked(formula: string, values: Record<string, number>): number {
  assert.match(formula, /^[\w.+* -]+$/);
  return new Function(...Object.keys(values), `return ${formula}`)(...Object.values(values)) as number;
}

// How far a point is outside a drawn shape, mm, the point in the axes the shape is drawn in.
function outside({ box: size, cylinder, ball, at = [0, 0, 0], turn = [0, 0, 0] }: Drawn, q: Vec3): number {
  const [a, b, c] = turn.map((v) => v / DEGREES);
  const [x, y, z] = new Vector3(...q).sub(new Vector3(...at)).applyMatrix4(new Matrix4().makeRotationFromEuler(new Euler(a, b, c, "ZYX")).invert());
  if (size) return Math.hypot(...[x, y, z].map((v, i) => Math.max(0, Math.abs(v) - size[i] / 2)));
  if (cylinder) return Math.hypot(Math.max(0, Math.hypot(x, y) - cylinder[0] / 2), Math.max(0, Math.abs(z) - cylinder[1] / 2));
  return Math.max(0, Math.hypot(x, y, z) - ball! / 2);
}
// The same of a thing on the table, the point in the page's axes.
function offThing({ shapes, at, turn = [0, 0, 0] }: Prop, q: Vec3): number {
  const back = rotationAbout([0, 0, 1], -turn[2]);
  return Math.min(...shapes!.map((s) => outside(s, mulVec(back, subVec(q, at)))));
}

const least = (values: number[]): number => values.reduce((a, b) => Math.min(a, b), Infinity);

// Some cells of the surface of a part, one of so many, in its own axes.
function skin(p: PartView, every = 61): Vec3[] {
  const out: Vec3[] = [];
  let n = 0;
  voxelsOf(p.catalog).forEachSurface((v) => { if ((n += 1) % every === 0) out.push(v); });
  return out;
}

// The parts of these ids as points of the page in a state of the solved bodies, seen from the body that stands on the table.
function posed({ view, m }: Modelled, ids: string[], every?: number): (s: State) => { id: string; at: Vec3 }[] {
  const { mech } = solveMotion(view).analysis;
  const ground = tableY(view);
  const base = mech.bodyOf(m.bodies[0].parts[0]);
  const points = ids.map((id) => ({ id, body: mech.bodyOf(id), own: skin(view.part(id), every).map((v) => worldPoint(view.part(id), v)) }));
  return ({ moves }) => points.flatMap(({ id, body, own }) => {
    const seen = against(moves[base], moves[body]);
    return own.map((q) => ({ id, at: onTable(movePoint(seen, q), ground) }));
  });
}

const labelled = ({ view }: Modelled, starts: string): string[] => view.parts.filter((p) => p.label?.startsWith(starts)).map((p) => p.id);
const runOf = ({ view }: Modelled, name: string): { at: number[]; states: State[] } => solveMotion(view).drivers.find((d) => d.train?.function === name)!.runs[0];
const azimuth = ([x, y]: Vec3): number => Math.atan2(y, x) * DEGREES;

test("a slider at its end asks for the end the check found", SKIP, () => {
  for (const name of ["gripper", "arm", "crane", "carried"] as const) {
    const own = copyOf(name);
    const { m, read } = own;
    const { tab } = scened(own, {});
    const [{ sliders, electronics: { sensors, outputs } }] = tab.scenes;
    assert.deepEqual(sliders.map((s) => s.name), m.functions.map((f) => f.name));
    assert.deepEqual(Object.keys(tab.joints), m.functions.map((f) => f.joint));
    for (const [k, { id, name: is, range, value, step, unit }] of sliders.entries()) {
      const f = m.functions[k];
      const { motor, to, speed, most } = outputs[k];
      const mm = f.unit === "LDU" ? LDU_MM : 1;
      assert.deepEqual([motor, value, step, unit], [f.joint, 0, 1, is === "Lift" ? "mm" : "°"]);
      const heard = Object.fromEntries(Object.keys(sensors ?? {}).map((s) => [s, 0]));
      for (const i of [0, 1]) {
        const asks = worked(to, { ...heard, [id]: range[i] as number });
        const off = (asks - f.range[i] * mm) * (i === 0 ? 1 : -1);
        assert.ok(off > -1e-6 && off < 1, `${is} asks for ${asks} at its end ${i}, the check found ${f.range[i] * mm}`);
        const { limit } = read.joints.find((j) => j.name === motor)!;
        assert.ok(limit === null || (limit[0] <= asks && asks <= limit[1]), `${is} asks for ${asks}, its joint takes ${limit}`);
      }
      assert.match(speed, is === "Lift" ? /^5\.43 mm\/s$/ : /^[\d.]+ deg\/s$/);
      near(parseFloat(speed), f.speed * mm, 0.005, is);
      assert.match(most, is === "Lift" ? /^34 N$/ : /^[\d.]+ N·m$/);
      near(parseFloat(most), f.most, 0.0005, is);
    }
  }
  // A short slider moves by tenths.
  const pushed = played(carriage({ hand: true, collars: [-3.5, 3.5] }));
  const [push] = scened(pushed, {}).tab.scenes[0].sliders;
  const ends = pushed.m.functions[0].range.map((v) => v * LDU_MM);
  assert.equal(push.step, 0.1);
  push.range.forEach((v, i) => assert.ok((ends[i] - (v as number)) * (i === 0 ? -1 : 1) > -1e-6 && Math.abs(ends[i] - (v as number)) < 0.1, `${v}, not ${ends[i]}`));

  // Wherever the crank stands, the arm it takes along is asked to where the check has it.
  const own = copyOf("carried");
  const { mech } = solveMotion(own.view).analysis;
  const [swing, spin] = ["Swing", "Spin"].map((is) => jointOf(own.m, functionOf(own.m, is).joint));
  const { sliders, electronics: { sensors, outputs } } = scened(own, {}).tab.scenes[0];
  const [sense] = Object.entries(sensors!);
  assert.deepEqual([Object.keys(sensors!).length, sense[1].joint], [1, spin.name]);
  const k = sliders.findIndex((s) => s.name === "Swing");
  let turned = 0;
  for (const { moves } of runOf(own, "Spin").states) {
    const [arm, crank] = [swing, spin].map(({ a, b, axis }): number => {
      const { rotation: r } = against(moves[mech.bodyOf(own.m.bodies[a].parts[0])], moves[mech.bodyOf(own.m.bodies[b].parts[0])]);
      return Math.atan2(dot([r[7] - r[5], r[2] - r[6], r[3] - r[1]], axis), r[0] + r[4] + r[8] - 1) * DEGREES;
    });
    const off = worked(outputs[k].to, { [sliders[k].id]: 0, [sense[0]]: crank }) - arm;
    near(off - 180 * Math.round(off / 180), 0, 0.01, `the arm's place with the crank at ${crank}`); // half the crank's angle, which is known to a whole turn
    turned = Math.max(turned, Math.abs(arm));
  }
  assert.ok(turned > 45, String(turned));
});

test("a string is wound as far as the viewer winds it", SKIP, () => {
  const own = copyOf("crane");
  const { m, view, read } = own;
  const [boom, hook] = scened(own, {}).tab.ropes!;
  const { bodies, reels: [reel] } = crankOf(own, "Hook");
  const { per, axis } = bodies[reel.body].turn!;
  const drum = jointOf(m, functionOf(m, "Hook").joint);
  const viewers = (reel.payout / per) * dot(axis, drum.axis) * LDU_MM; // mm of string the viewer lets out per degree of the drum
  near((-hook.winds!.way * hook.winds!.d) / 2 / DEGREES, viewers, 0.01 * Math.abs(viewers), "mm of the hook's string per degree");
  assert.deepEqual([hook.winds!.joint, boom.winds!.joint, boom.winds!.way], [drum.name, functionOf(m, "Boom").joint, 1]);
  near(boom.winds!.d, 2 * m.strings[0].drum!.radius * LDU_MM, 0.01, "the boom's drum");
  assert.deepEqual([hook, boom].map((r) => [r.d, r.color]), [[0.8, "#b40000"], [0.8, "#1b2a34"]]);

  const ground = tableY(view);
  for (const [k, rope] of [boom, hook].entries()) {
    const placed = rope.path.map(([body, ...at]) => pointAt(read.parts.get(`${body}.b`)!.at, at));
    const { point, axis: line } = jointOf(m, rope.winds!.joint);
    assert.ok(length(cross(subVec(placed[0], onTable(point, ground)), upright(line))) <= 0.02, "the first point is on the drum's axis");
    const { points } = m.strings[k];
    const off = points.filter(({ body }) => body !== jointOf(m, rope.winds!.joint).b);
    assert.equal(placed.length, off.length + 1);
    off.forEach(({ at }, i) => assert.ok(length(subVec(placed[i + 1], onTable(at, ground))) <= 0.02, `string ${k}, point ${i + 1}`));
  }
  const arm = `b${bodyOf(m, view.parts.find((p) => p.label === "boom")!.id) + 1}`;
  assert.deepEqual([boom, hook].map((r) => r.path.slice(1).map(([body]) => body)), [["b2", arm], [arm, arm, `b${m.strings[1].carries! + 1}`]]);
  assert.equal(scened(copyOf("wheel"), {}).tab.ropes, undefined);
});

test("what hangs on a string comes off its place in one piece", SKIP, () => {
  const pieces: Record<string, number[]> = {}; // of each rig, the parts of each piece that comes off
  for (const name of FOUR) {
    const own = copyOf(name);
    const { m, files, read } = own;
    const { design: { loose = [] }, ropes = [] } = scened(own, name === "crane" ? { load: "weight" } : {}).tab;
    const hung = m.strings.flatMap(({ carries }) => (carries === null ? [] : [`b${carries + 1}`]));
    const freed = loose.flatMap((l) => coveredBy(l, read));
    assert.equal(freed.length, hung.length, `${name}: one part comes off for each body that hangs, not ${freed.join(", ")}`);
    pieces[name] = hung.map((body, i) => {
      const { parts, joints } = readAssembly(body, files);
      const [main, ...others] = [...parts.keys()].map((path) => `${body}.${path}`);
      assert.equal(freed[i], main);
      assert.deepEqual(joints.map(({ kind, sides }) => [kind, ...sides.map((path) => `${body}.${path}`)]), others.map((path) => ["fixed", main, path]), "every other part of the body is fixed to the one that comes off");
      const held = ropes.flatMap(({ path }) => path.filter(([b]) => b === body)).map(([b]) => coveredBy(b, read)[0]);
      assert.deepEqual(held, [main, main], "the string and the one to the weight both hold the part that comes off");
      return parts.size;
    });
  }
  assert.deepEqual(pieces, { gripper: [], crane: [1], wheel: [], arm: [] });
});

// The part of the model that stands where a part of the copy does.
function partAtPath({ view, read }: Copy, path: string, ground = tableY(view)): PartView {
  const placed = read.parts.get(path)!;
  return view.parts.filter((p) => placed.file.startsWith(`p${p.part}_`)).map((p) => ({ p, off: astray(placed, p, ground) })).sort((a, b) => a.off - b.off)[0].p;
}

test("only what stands on the table touches, unless the skill names more", SKIP, () => {
  const touching = (own: Copy<Played>, choice: Partial<Choice>): string[] => {
    const { design: { standIns, flexible } } = scened(own, choice).tab;
    assert.deepEqual(Object.keys(standIns).sort(), [...own.read.parts.keys()].sort(), "every part is named, so none touches by its own shape");
    assert.deepEqual(flexible, own.m.bodies.map((_, k) => `b${k + 1}`));
    return Object.keys(standIns).filter((path) => standIns[path].length > 0).map((path) => partAtPath(own, path).id).sort();
  };
  const feet = ({ view }: Copy): string[] => tableParts(view).map((p) => p.id);
  for (const own of [copyOf("wheel"), written(played(mast()), box)]) assert.deepEqual(touching(own, {}), feet(own).sort());
  const own = written(played(mast()), box);
  assert.deepEqual(touching(own, { touch: ["arm"] }), [...feet(own), ...labelled(own, "arm")].sort());
  assert.deepEqual([feet(own).length, labelled(own, "arm").length], [2, 1]);
});

test("a part touches with a plain shape of its place and size", SKIP, () => {
  const kinds: Record<string, Drawn[]> = {
    "3001": [{ box: [32, 16, 11.2] }], "3941": [{ cylinder: [16, 11.2] }], "3706": [{ cylinder: [4.8, 48], turn: [0, 90, 0] }], x187: [{ cylinder: [26, 8] }],
    "32524": [{ box: [7.2, 55.2, 8] }], "32526": [{ box: [39.2, 7.2, 8] }, { box: [23.2, 7.2, 8] }], "32348": [{ box: [31.2, 7.2, 8] }, { box: [31.2, 7.2, 8], turn: [0, 0, 36.87] }],
    "60484": [{ box: [23.2, 7.2, 8] }, { box: [23.2, 7.2, 8] }], "99773": [{ box: [39.2, 23.2, 4] }],
  };
  for (const [part, expected] of Object.entries(kinds)) {
    const own = loose([{ part, position: [0, 0, 0] }]);
    const { tab: { design: { standIns } } } = scened({ ...own, model: threeGearTrain() }, {});
    const shapes = standIns["b1.b"];
    const sizes = (list: Drawn[]): string[] => list.map((s) => (s.box ? `box ${s.box.map((v) => Math.round(v)).sort().join(" ")}` : `cylinder ${s.cylinder!.map((v) => Math.round(v)).join(" ")}`)).sort();
    assert.deepEqual(sizes(shapes), sizes(expected), part);
    assert.deepEqual(shapes.map((s) => (s.turn ?? []).some((v) => v % 90 !== 0)).sort(), expected.map((s) => (s.turn ?? []).some((v) => v % 90 !== 0)).sort(), `${part}: what lies aslant`);
    const furthest = Math.max(...skin(own.view.parts[0], 7).map((v) => Math.min(...shapes.map((s) => outside(s, inMm(v))))));
    assert.ok(furthest <= 0.9, `${part} reaches ${furthest} mm out of its shape`);
  }
});

test("a way passes all that lies between two places of it", () => {
  const cube = boxOf({ min: [-10, -10, -10], max: [10, 10, 10] });
  const at = (x: number, y = 0): Solid => placedAt(cube, { rotation: rotationAbout([0, 1, 0], 30), position: [x, y, 0] });
  for (const place of [at(-200), at(200)]) assert.ok(isClear(cube, [place], 25));
  assert.ok(!isClear(cube, [at(-200), at(200)], 0), "it goes through it on the way");
  assert.ok(isClear(cube, [at(-200, 50), at(200, 50)], 25), "30 LDU above it");
  assert.ok(!isClear(cube, [at(-200, 40), at(200, 40)], 25), "20 LDU above it");
});

const GAP = 10; // mm

// A thing turned about the middle of the model.
const straight = (thing: Prop, degrees: number): Prop => ({ ...thing, at: mulVec(rotationAbout([0, 0, 1], -degrees), thing.at), turn: [0, 0, thing.turn![2] - degrees] });

// An arm that a hand swings round on an axle, so many studs beside the middle of a wall, level as built, its tip 1 cm above the table when it hangs down; `raised`: by so many bricks more.
function swingingArm(beside: number, raised = 0): Model {
  const s = new Sketch("arm", { stepLimit: null });
  const y = 9.1 + 1.2 * raised;
  for (let level = 0; level <= 21 + 3 * raised; level += 3) s.brick("3703", [-8, 0], level);
  s.on("3737", [0, y, beside - 2.5], "z");
  s.beam("6629", [0, y, beside], "+x", { axis: "z", label: "arm", function: "Swing" });
  return built(s);
}

test("where nothing turns what touches, a thing stands where that comes down", SKIP, () => {
  const own = played(swingingArm(6));
  const { tab: { props }, leftOut } = scened(own, { touch: ["arm"], things: ["block", "ball"] });
  assert.deepEqual([Object.keys(props), leftOut.map((x) => x.thing)], [["block"], ["ball"]]);
  assert.match(leftOut[0].why, /taken/);
  const arm = posed(own, labelled(own, "arm"));
  const { analysis: { mech } } = solveMotion(own.view);
  assert.ok(runOf(own, "Swing").states.flatMap(arm).some((p) => offThing(props.block, p.at) === 0));
  assert.ok(least(arm(mech.built()).map((p) => offThing(props.block, p.at))) >= GAP);
  near(props.block.at[1], -48, 4, "beside the wall, under the arm");
  // 8 mm from the wall is too close.
  assert.deepEqual(scened(played(swingingArm(4)), { touch: ["arm"], things: ["block"] }).leftOut.map((x) => x.thing), ["block"]);
});

// The same arm at the end of a beam that a hand turns about an upright axle, swinging across the beam.
function mast(): Model {
  const s = new Sketch("mast", { stepLimit: null });
  for (const x of [-4, 2]) for (let level = 0; level < 12; level += 3) s.brick("3003", [x, -1], level);
  s.brick("3738", [-4, -1], 12);
  s.on("3705", [0, 5.9, 0], "y");
  s.on("3941", [0, 6.2, 0], "y", { label: "hub", function: "Turn" });
  s.brick("3795", [-1, -1], 17);
  s.brick("3700", [4, -1], 18, { turn: 90 });
  s.on("3706", [6.5, 7.9, 0], "x");
  s.beam("6629", [8.5, 7.9, 0], "+z", { axis: "x", label: "arm", function: "Swing" });
  return built(s);
}

test("a place that a slider passes is no place", SKIP, () => {
  const own = played(mast());
  assert.deepEqual(own.m.functions.map((f) => f.name).sort(), ["Swing", "Turn"]);
  const { tab: { props }, leftOut } = scened(own, { touch: ["arm"], things: ["brick", "brick", "brick"] });
  assert.deepEqual([Object.keys(props), leftOut.map((x) => x.thing)], [["brick1", "brick2"], ["brick"]]);
  const [swing, turn] = ["Swing", "Turn"].map((name) => runOf(own, name).states.flatMap(posed(own, labelled(own, "arm"))));
  const nearest = (thing: Prop, points = swing): number => least(points.map((p) => offThing(thing, p.at)));
  const [ahead] = [azimuth(props.brick1.at), azimuth(props.brick2.at)].map((a, i) => a + [-60, 60][i]);
  assert.ok(Math.abs(ahead) < 5, "60 degrees to either side of the arm at its lowest");
  for (const brick of [props.brick1, props.brick2]) for (const way of [swing, turn]) assert.ok(nearest(brick, way) >= GAP - 0.3);
  const at30 = straight(straight(props.brick1, 60), -30);
  assert.equal(nearest(at30), 0, "30 degrees to the side the arm swings through it");
  // Turned by less than 30 degrees either way, the mast brings the arm to no place but the one ahead.
  const stiff = { ...own, m: { ...own.m, functions: own.m.functions.map((f) => (f.name === "Turn" ? { ...f, range: [-20, 20] as [number, number] } : f)) } };
  const { brick } = scened(stiff, { touch: ["arm"], things: ["brick"] }).tab.props;
  assert.ok(Math.abs(azimuth(brick.at)) < 5);
});

test("a thing rests on the table beside the model", SKIP, () => {
  const own = played(swingingArm(6));
  const standing = posed(own, own.view.parts.map((p) => p.id))(solveMotion(own.view).analysis.mech.built());
  for (const [name, grams] of [["block", 32], ["ball", 2.7]] as const) {
    const { [name]: thing, ...others } = scened(own, { touch: ["arm"], things: [name] }).tab.props;
    assert.deepEqual([thing.at[2], thing.turn!.slice(0, 2), thing.grams, others], [0, [0, 0], grams, {}], `${name} stands upright at the height of the table`);
    const [{ box: size, ball, at }] = thing.shapes!;
    assert.deepEqual(at, [0, 0, (size?.[2] ?? ball!) / 2], `the ${name} touches the table, its middle above its foot`);
    const off = least(standing.map((p) => offThing(thing, p.at)));
    assert.ok(off >= GAP - 0.3, `the ${name} is ${off} mm from the model`);
  }
});

test("what has no place or is out of reach is left out and named", SKIP, () => {
  const high = scened(played(swingingArm(6, 1)), { touch: ["arm"], things: ["brick", "block"] });
  assert.deepEqual([Object.keys(high.tab.props), high.leftOut.map((x) => x.thing)], [["block"], ["brick"]]);
  assert.match(high.leftOut[0].why, /^it is 11 mm high, .* 2\d mm above the table$/);
  // Where a string swings what hangs on it is not worked out.
  const own = copyOf("crane");
  const swinging = scened(own, { touch: ["weight"], things: ["block"] });
  assert.deepEqual([swinging.tab.props, swinging.leftOut.map((x) => x.thing)], [{}, ["block"]]);
  assert.match(swinging.leftOut[0].why, /string/);
  const low = scened(own, { load: "base" });
  assert.deepEqual([low.tab.props, low.tab.scenes[0].sliders.length, low.leftOut[0].thing], [{}, 3, "load"]);
  assert.match(low.leftOut[0].why, /^there is 0 mm of room .* 50$/);
  // Under the deck stands the column, not the table.
  const deck = scened(own, { load: "deck" });
  assert.deepEqual([deck.tab.props, deck.leftOut.map((x) => x.thing)], [{}, ["load"]]);
  assert.match(deck.leftOut[0].why, /^there is 1 mm of room/);
});

test("a weight hangs under the parts it is named for", SKIP, () => {
  const own = copyOf("crane");
  const { tab, leftOut } = scened(own, { load: "weight" }, null, "de");
  assert.deepEqual(leftOut, []);
  const { load } = tab.props;
  assert.deepEqual([load.shapes![0].cylinder, load.grams], [[30, 24], "load_g"]);
  const slider = tab.scenes[0].sliders.at(-1)!;
  assert.deepEqual([slider.name, slider.id, slider.range, slider.on], ["Last", "load_g", ["5 g", "1000 g"], "load"]);
  const rope = tab.ropes!.at(-1)!;
  const [[body, ...at], end] = rope.path;
  assert.deepEqual([rope.winds, end], [undefined, ["load", 0, 0, 12]]);
  const start = pointAt(own.read.parts.get(`${body}.b`)!.at, at);
  const { carries } = own.m.strings.find((s) => s.carries !== null)!;
  assert.equal(body, `b${carries! + 1}`, "on the body that hangs on the hook's string");
  assert.ok(length(subVec(start, [load.at[0], load.at[1], load.at[2] + 32])) <= 0.02, "20 mm of string to the top of the weight");
  const hung = posed(own, own.m.bodies[carries!].parts)(solveMotion(own.view).analysis.mech.built());
  near(start[2], least(hung.map((p) => p.at[2])), 0.3, "it starts at the bottom of what hangs there");
  assert.ok(load.at[2] - 12 > 0);
});

test("things nobody can touch are refused", SKIP, () => {
  const own = copyOf("wheel");
  assert.throws(() => scened(own, { things: ["block"] }), /nothing could pick up the block/);
});

test("a name the model lacks is refused with the names it has", SKIP, () => {
  const own = copyOf("wheel");
  for (const choice of [{ touch: ["Zange"] }, { load: "Zange" }]) assert.throws(() => scened(own, choice), /wheel has no part or submodel named Zange; its names: \S/);
  assert.throws(() => scened(own, { load: "" }), /wheel has no part or submodel named ""; its names: \S/);
});

test("the scene is in the model's language and looks from the model's side", SKIP, () => {
  const own = copyOf("wheel");
  const [de, en] = [scened(own, {}, null, "de").tab, scened(own, {}).tab];
  assert.deepEqual([de.title, en.title, de.physics], ["Try it", "Try it", 6]);
  assert.deepEqual([de.scenes[0].title, en.scenes[0].title], ["Spielen", "Play"]);
  assert.notEqual(de.about, en.about);
  // From the front and the right, 0 degrees from the front and 90 from the right; display's z is the page's -y.
  assert.deepEqual(en.camera.from, [45, 12]);
  assert.deepEqual(scened(own, {}, [1, 0.1, 0]).tab.camera.from, [90, 6]);
  assert.ok(en.camera.span > 100 && en.camera.span < 400 && en.camera.at[2] > 20, JSON.stringify(en.camera));
});

test("a copy is looked at from the front, on the side where its functions reach out", SKIP, () => {
  // 0 degrees is straight from the front, and 90 from the right. The crane's boom reaches out to the right, whatever side its view is from; a wheel reaches out to neither side and keeps that of its view.
  const from = (name: Rig, look: Vec3 | null): number => scened(copyOf(name), {}, look).tab.camera.from[0];
  for (const [look, degrees] of [[[-0.3, 0.5, 1], 17], [[0.3, 0.5, -1], 17], [[-1, 0.8, 1], 45]] as [Vec3, number][]) assert.equal(from("crane", look), degrees);
  for (const [look, degrees] of [[[-1, 0.8, 1], -45], [[-1, 0.8, -1], -45], [[1, 0.8, -1], 45]] as [Vec3, number][]) assert.equal(from("wheel", look), degrees);
});

test("no line of the scene is long", SKIP, () => {
  const { model, view, m } = rig("gripper");
  const { text } = sceneTab(model, view, m, NOTHING, "en", null);
  assert.ok(text.length > 4000, String(text.length));
  assert.ok(Math.max(...text.split("\n").map((l) => l.length)) <= 1000);
});

// A carriage whose one function stands there as often as asked, each on a joint of its own, the last sharing the joint of the first.
function manyFunctions(n: number, name = (i: number): string => `Move ${i}`): Played {
  const own = played(laden());
  const [push] = own.m.functions;
  const functions = Array.from({ length: n }, (_, i) => ({ ...push, name: name(i + 1), joint: `j${i + 1}`, also: i === n - 1 && n > 1 ? [{ joint: "j1", per: 0.5 }] : [] }));
  return { ...own, m: { ...own.m, functions } };
}

test("a scene holds at most four sliders, and every scene all motors, those without a slider in it at 0", SKIP, () => {
  for (const [n, sizes] of [[1, [1]], [4, [4]], [5, [3, 2]], [8, [4, 4]], [9, [3, 3, 3]], [10, [4, 3, 3]]] as const) {
    const { scenes } = scened(manyFunctions(n), {}).tab;
    assert.deepEqual(scenes.map((s) => s.sliders.length), sizes, `${n} functions`);
    assert.deepEqual(scenes.flatMap((s) => s.sliders.map((x) => x.name)), Array.from({ length: n }, (_, i) => `Move ${i + 1}`), "each once, in their order");
    assert.deepEqual(scenes.map((s) => s.title), sizes.length === 1 ? ["Play"] : scenes.map((s) => s.sliders.map((x) => x.name).join(", ")));
    for (const { sliders, electronics: { sensors, outputs } } of scenes) {
      assert.deepEqual(outputs.map((o) => o.motor), Array.from({ length: n }, (_, i) => `j${i + 1}`));
      if (n > 1) assert.deepEqual(sensors, { at_j1: { joint: "j1" } });
      for (const [i, { motor, to }] of outputs.entries()) assert.equal(to, `${sliders.some((s) => s.id === `to_${motor}`) ? `to_${motor}` : "0"}${i === n - 1 && n > 1 ? " + 0.5 * at_j1" : ""}`);
    }
  }
});

test("the load has its slider in every scene, because it hangs in every one", SKIP, () => {
  const crane = copyOf("crane");
  const withFunctions = (n: number): Played => ({ ...crane, m: { ...crane.m, functions: Array.from({ length: n }, (_, i) => ({ ...crane.m.functions[0], name: `Move ${i + 1}`, joint: `j${i + 1}`, also: [] })) } });
  const namesWith = (n: number): string[][] => {
    const { scenes, props } = scened(withFunctions(n), { load: "weight" }).tab;
    assert.ok(props.load);
    return scenes.map((s) => s.sliders.map((x) => x.name));
  };
  assert.deepEqual(namesWith(3), [["Move 1", "Move 2", "Move 3", "Load"]]);
  assert.deepEqual(namesWith(4), [["Move 1", "Move 2", "Load"], ["Move 3", "Move 4", "Load"]]);
});

test("the title of one of several scenes ends with the last name that fits", SKIP, () => {
  const titles = (name: (i: number) => string): string[] => scened(manyFunctions(5, name), {}).tab.scenes.map((s) => s.title);
  assert.deepEqual(titles((i) => `Raise the long arm no. ${i}`), ["Raise the long arm no. 1, Raise the long arm no. 2, …", "Raise the long arm no. 4, Raise the long arm no. 5"]);
  const [long] = titles((i) => `${i} ${"very ".repeat(20)}long`);
  assert.ok(long.length <= 54 && /^1 very .*…$/.test(long), long);
});

// The command.

const NOW = new Date("2026-03-04T05:06:07Z");
const BUILDS = globalThis as { playing?: () => Model }; // what the model.ts of a test's folder builds

interface Folder {
  dir: string; // of the model
  play: string; // where its copy is written
  run: (options?: { choice?: Partial<Choice>; live?: string; now?: Date; lines?: typeof linesOf }) => Promise<PlayResult>;
}

// Runs something in a workspace of its own, with the fixture's inventory and catalog.
async function inWorkspace<Result>(does: (ws: WorkspacePaths) => Promise<Result>): Promise<Result> {
  const root = mkdtempSync(join(tmpdir(), "brickineer-play-"));
  const ws = workspacePaths(root);
  copyWorkspace(root);
  linkApp(root, APP);
  const before = process.env[WORKSPACE_ENV];
  process.env[WORKSPACE_ENV] = root;
  try {
    return await does(ws);
  } finally {
    process.env[WORKSPACE_ENV] = before;
    rmSync(root, { recursive: true, force: true });
  }
}

// The same with a model "rig" of this title, which builds what `BUILDS.playing` gives.
const withRig = (title: string, does: (folder: Folder) => Promise<void>): Promise<void> => inWorkspace(async (ws) => {
  const dir = join(ws.modelsDir, "rig");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "model.ts"), `export const language = "en";\nexport const title = ${JSON.stringify(title)};\nexport default () => (globalThis as any).playing();\n`);
  await does({ dir, play: join(ws.outDir, "rig/play"), run: ({ choice, ...options } = {}) => playCopy("rig", { ...NOTHING, ...choice }, { now: NOW, lines: box, ...options }) });
});

// The carriage a hand pushes, with a brick on it.
const laden = (brick: { color?: number } | null = {}, name = "push"): Model => {
  const model = carriage({ hand: true, more: (s) => { if (brick) s.brick("3003", [-1, -1], 9, brick); } });
  for (const p of model.parts) if (p.function !== undefined) (p as { function?: string }).function = name;
  return model;
};

const sendList = (file: string): SendList => JSON.parse(readFileSync(file, "utf8")) as SendList;
const sentFiles = (file: string): string[] => sendList(file).calls.flatMap((c) => c.files.map((f) => f.as));

const LOADED: Partial<Choice> = { load: "weight" };
interface Commanded { result: PlayResult; files: Map<string, string> }
let commanded: Promise<Commanded> | undefined;
// The crane's copy as the command writes it with a weight on its hook, made once.
const craneCopy = (): Promise<Commanded> => (commanded ??= (async () => {
  BUILDS.playing = () => crane();
  let made: Commanded | undefined;
  await withRig("Crane", async ({ play, run }) => {
    const result = await run({ choice: LOADED });
    const project = join(play, "project");
    made = { result, files: new Map(readdirSync(project).map((f) => [f, readFileSync(join(project, f), "utf8")])) };
  });
  return made!;
})());

test("a model with an error is refused with it, and nothing is written under play/", SKIP, async () => {
  // A hand on one of three gears that hold each other fast.
  const locked = (): Model => {
    const model = lockedTriangle(true);
    (model.parts.find((p) => p.part.id === "4019")! as { function?: string }).function = "Crank";
    return model;
  };
  assert.throws(() => played(locked()), TypeError, "its movements cannot be read");
  for (const [build, error] of [[locked, /locked 1: /], [() => winch(20).m, /collision 1: /]] as const) {
    BUILDS.playing = build;
    await withRig("Rig", async ({ play, run }) => {
      await assert.rejects(run(), (e: Error) => /^\w+: FAILS, /.test(e.message) && error.test(e.message) && e.message.includes(join(play, "../report.json")));
      assert.ok(existsSync(join(play, "../report.json")) && !existsSync(play));
    });
  }
});

test("the command writes the copy and says what sending it would show", SKIP, async () => {
  BUILDS.playing = () => laden();
  await withRig("Rig", async ({ dir, play, run }) => {
    writeSource(dir, { author: "Kim Muster", licence: "CC BY-SA 4.0" });
    const result = await run({ choice: { touch: ["carriage"], things: ["block"] } });
    assert.deepEqual(result.receiver, "Anthropic, as a private page in your own Claude account (3D Builds)");
    assert.deepEqual([result.title, result.parts, result.warnings], ["Rig", toModelJson(laden()).parts.length, []]);
    assert.deepEqual(result.functions.map((f) => [f.name, f.unit, f.from < 0, f.to > 0]), [["push", "mm", true, true]]);
    assert.deepEqual(result.leftOut.map((x) => x.thing), ["block"], "a carriage between its walls reaches no block");
    assert.ok(["Rig", "push", "Technic Brick 1 x 4 with Holes", "Model: Kim Muster, CC BY-SA 4.0"].every((x) => result.texts.includes(x)), result.texts.join("; "));
    // Its files are those of the list, the main file and the scene last, and all of them are on the disk.
    const { calls, choice } = sendList(result.send);
    assert.deepEqual([result.send, choice, calls.length, calls[0].remove], [join(play, "send.json"), { things: ["block"], touch: ["carriage"], load: null }, 1, []]);
    assert.deepEqual(calls[0].files.map((f) => f.path).sort(), readdirSync(join(play, "project")).map((f) => join(play, "project", f)).sort());
    assert.ok(calls[0].files.every((f) => f.as === `project/${basename(f.path)}`));
    const order = calls[0].files.map(({ as }) => ["part.txt", "b", "design.json", "main.asm.txt", "try_it.tab.txt"].findIndex((x) => (x === "b" ? /\/b\d+\.asm\.txt$/.test(as) : as.endsWith(x))));
    assert.deepEqual(order, order.toSorted((a, b) => a - b));
    const [files, characters] = [calls[0].files.length, calls[0].files.reduce((sum, f) => sum + readFileSync(f.path, "utf8").length, 0)];
    const tokens = Math.ceil(characters / 1.4) + 80_000;
    assert.deepEqual([result.files, result.changed, result.characters, result.tokens], [files, files, characters, tokens]);
    assert.deepEqual([result.calls, calls[0].call, calls[0].of, calls[0].characters, calls[0].tokens], [[{ files, characters, tokens }], 1, 1, characters, tokens]);
  });
});

test("a copy over the limit goes in several calls, each within it", SKIP, async () => {
  BUILDS.playing = () => laden();
  await withRig("Rig", async ({ play, run }) => {
    const long: typeof linesOf = (part, body, colour) => ({ lines: [...box(part, body, colour).lines, "  // ".padEnd(MOST_CHARACTERS * 0.4, "word ")], main: colour });
    const result = await run({ lines: long });
    const { calls } = sendList(result.send);
    assert.ok(calls.length > 1);
    const held = calls.map((c) => c.files.reduce((sum, f) => sum + readFileSync(f.path, "utf8").length, 0));
    assert.ok(held.every((n) => n <= MOST_CHARACTERS), held.join());
    assert.deepEqual(result.calls, calls.map((c, i) => ({ files: c.files.length, characters: held[i], tokens: Math.ceil(held[i] / 1.4) + 80_000 })));
    assert.deepEqual(calls.map((c) => [c.call, c.of, c.characters, c.tokens]), result.calls.map((c, i) => [i + 1, calls.length, c.characters, c.tokens]));
    assert.deepEqual([result.files, result.characters, result.tokens], (["files", "characters", "tokens"] as const).map((k) => result.calls.reduce((sum, c) => sum + c[k], 0)));
    const sent = sentFiles(result.send);
    assert.deepEqual(sent.toSorted(), readdirSync(join(play, "project")).map((f) => `project/${f}`).sort(), "every file is in exactly one call");
    assert.deepEqual(sent.slice(-2), ["project/main.asm.txt", "project/try_it.tab.txt"]);
    // No version of the page has a file that uses one it lacks.
    const there = new Set<string>();
    for (const { files } of calls) {
      for (const { as } of files) there.add(as);
      for (const { path } of files) for (const [, used] of readFileSync(path, "utf8").matchAll(/"(\w+\.(?:part|asm))"/g)) assert.ok(there.has(`project/${used}.txt`), `${path} uses ${used}`);
    }
  });
});

test("a scene too long to be read is refused before a part is drawn", SKIP, async () => {
  BUILDS.playing = () => laden({}, "x".repeat(MOST_CHARACTERS));
  await withRig("Rig", async ({ play, run }) => {
    const drawn: string[] = [];
    await assert.rejects(run({ lines: (part, body, colour) => (drawn.push(part.id), box(part, body, colour)) }), /try_it\.tab\.txt in the copy of \S+ has 40\d{4} characters, and at most 400000 can be read/);
    assert.deepEqual([drawn, existsSync(play)], [[], false]);
  });
});

test("a copy goes in one call, and what kind of model it is stands in a clause", SKIP, async () => {
  const { result, files } = await craneCopy();
  assert.deepEqual(result.calls, [{ files: files.size, characters: [...files.values()].reduce((sum, x) => sum + x.length, 0), tokens: result.tokens }]);
  assert.equal(result.kind, 'with the functions "Turning" (hub), "Boom" (Boom crank), "Hook" (Hook crank)');
});

test("the clause names a function that stands still, and a label without its number", () => {
  const parts = [{ label: "drive motor#2.1[3]", function: "Drive" }, { label: "drive motor", function: "Drive" }, { label: "3001#2", function: "Steer" }, { function: 'Re"coil\nback' }, { label: "wall" }];
  assert.equal(kindOf(parts.map((p) => ({ part: "3001", ...p }))), 'with the functions "Drive" (drive motor), "Steer", "Re\'coil back"');
});

test("the main files are as recorded", SKIP, async () => {
  const { files } = await craneCopy();
  const gear = loose([{ part: "x187", color: 7, position: [0, 0, 0] }]);
  const all = new Map([...designFiles(gear.view, gear.m, { ...META, language: "en" }), ...files]);
  for (const file of ["main.asm.txt", "try_it.tab.txt", "b2.asm.txt", "px187_7.part.txt"]) {
    const [is, was] = [all.get(file) ?? "", readFileSync(join(APP, "test/fixtures/play", file), "utf8")].map((text) => text.split("\n"));
    for (let i = 0; i < Math.max(is.length, was.length); i += 1) assert.deepEqual({ file, line: i + 1, text: is[i] }, { file, line: i + 1, text: was[i] });
  }
});

test("the command shows every text the files hold", SKIP, async () => {
  const { result, files } = await craneCopy();
  const values = (v: unknown): string[] => (typeof v === "string" ? [v] : typeof v === "object" && v !== null ? Object.values(v).flatMap(values) : []);
  const held = [...files].flatMap(([f, text]) => (/^(design\.json|try_it\.tab\.txt)$/.test(f) ? values(JSON.parse(text)) : [...text.matchAll(/"([^"]*)"|^ *\/\/ (.*)$/gm)].map((x) => x[1] ?? x[2])));
  // What it leaves out is no text of a person: colours, the names of the copy's own files, bodies, parts and joints, and figures.
  const { read, m } = copyOf("crane");
  const names = new Set([...[...files.keys()].map((f) => f.replace(/\.txt$/, "")), ...m.bodies.map((_, k) => `b${k + 1}`), ...read.parts.keys(), ...m.joints.map((j) => j.name)]);
  const quiet = held.filter((x) => !result.texts.includes(x) && !names.has(x));
  assert.deepEqual(quiet.filter((x) => !/^#[0-9a-f]{6}$/.test(x) && !/^[-\d.]+( \S+)?$|^(mm|°)$/.test(x) && !/^to_j\d+(?: [+-] [\d.]+ \* at_j\d+)?$/.test(x)), []);
  assert.equal(new Set(result.texts).size, result.texts.length, "each once");
  assert.ok(["Crane", "Turning", "Boom", "Hook", "Load", "Base", "Play"].every((x) => result.texts.includes(x)), result.texts.join("; "));
  assert.deepEqual(result.functions.map((f) => [f.name, f.from, f.to, f.unit]), [["Turning", -720, 720, "°"], ["Boom", -509, 225, "°"], ["Hook", -449, 583, "°"]]);
});

test("a first name in the title or in a function is a warning", SKIP, async () => {
  BUILDS.playing = () => laden({}, "Emmas Kran");
  await withRig("Crane for Emma", async ({ run }) => {
    assert.deepEqual((await run()).warnings, [{ where: "title", kind: "name", text: "Emma" }, { where: "functions", kind: "name", text: "Emmas" }]);
  });
});

test("the author the files credit is a warning like any other person", SKIP, async () => {
  BUILDS.playing = () => laden();
  await withRig("Rig", async ({ dir, run }) => {
    writeSource(dir, { author: "Emma Muster, emma.muster@example.com, 079 123 45 67", licence: "CC BY-SA 4.0" });
    const { texts, warnings } = await run();
    assert.ok(texts.includes("Model: Emma Muster, emma.muster@example.com, 079 123 45 67, CC BY-SA 4.0"), texts.join("; "));
    assert.deepEqual(warnings, [["name", "Emma Muster"], ["email", "emma.muster@example.com"], ["phone", "079 123 45 67"]].map(([kind, text]) => ({ where: "author", kind, text })));
    writeSource(dir, { author: "Emma", licence: "CC BY-SA 4.0" });
    assert.deepEqual((await run()).warnings, [], "a first name alone is a display name");
  });
});

// A page's files, by their paths there, as `list_files` of the artifact tools gives them, in a file beside the copy.
function pageOf(play: string, files: Map<string, string>): string {
  const own = [...files].map(([path, text]) => ({ path, size: text.length, content_type: "text/plain", sha256: createHash("sha256").update(text).digest("hex") }));
  const file = join(play, "../page.json");
  writeFileSync(file, JSON.stringify({ files: [{ path: "SKILL.md", size: 4, content_type: "text/markdown", sha256: "0".repeat(64), of_type: true }, ...own], read: "owner", version: "1798137211-0c4d" }));
  return file;
}

// The files of a page that got the copy as it was last written.
const gotten = (play: string): Map<string, string> => new Map(readdirSync(join(play, "project")).map((f) => [`project/${f}`, readFileSync(join(play, "project", f), "utf8")]));

test("a second run after sending has nothing to send, and one changed colour sends only its files", SKIP, async () => {
  BUILDS.playing = () => laden({ color: 4 });
  await withRig("Rig", async ({ play, run }) => {
    const choice: Partial<Choice> = { touch: ["carriage"] };
    await run({ choice });
    const live = pageOf(play, gotten(play));

    const later = new Date("2026-05-06T07:08:09Z");
    const again = await run({ choice, live, now: later });
    assert.deepEqual([again.changed, again.files, again.tokens, sendList(again.send).calls], [0, 0, 0, []], "nothing to send, and nothing to read for it");
    assert.equal(JSON.parse(readFileSync(join(play, "project/design.json"), "utf8")).createdOnFiles.at, NOW.toISOString(), "the date is that of the first copy");

    BUILDS.playing = () => laden({ color: 14 });
    const coloured = await run({ choice, live, now: later });
    const [call, ...none] = sendList(coloured.send).calls;
    const body = call.files.map((f) => f.as).find((f) => /b\d+\.asm/.test(f))!;
    assert.deepEqual([call.files.map((f) => f.as), call.remove, none], [["project/p3003_14.part.txt", body], ["project/p3003_4.part.txt"], []]);
    assert.deepEqual([coloured.files, coloured.changed], [2, 3]);

    BUILDS.playing = () => laden(null);
    const less = await run({ choice, live: pageOf(play, gotten(play)) });
    assert.deepEqual(sendList(less.send).calls.at(-1)!.remove, ["project/p3003_14.part.txt"]);
    assert.ok(!sentFiles(less.send).some((f) => f.includes("p3003")) && !existsSync(join(play, "project/p3003_14.part.txt")));
  });
});

test("what was changed in the page is put back, and nothing else is sent", SKIP, async () => {
  BUILDS.playing = () => laden();
  await withRig("Rig", async ({ play, run }) => {
    const { files } = await run();
    const page = gotten(play);
    const [main, body, part] = [/main\.asm/, /b1\.asm/, /p\w+\.part/].map((name) => [...page.keys()].find((f) => name.test(f))!);
    page.set(body, `${page.get(body)}// `).delete(part);
    // A part, an assembly and a tab somebody added go; what the page keeps for itself stays.
    const added = ["project/part_1.part.txt", "project/lid.asm.txt", "project/print_it.tab.txt"];
    for (const f of [...added, "project/saved-views.json", "project/change.json", "notes.txt"]) page.set(f, "{}");
    const back = await run({ live: pageOf(play, page) });
    assert.deepEqual([sentFiles(back.send).toSorted(), sendList(back.send).calls.at(-1)!.remove, back.changed], [[body, part].toSorted(), added, 5]);
    assert.ok(!sentFiles(back.send).includes(main) && files > 5);
    // A page that has nothing yet gets everything, and so does a new one.
    assert.deepEqual([(await run({ live: pageOf(play, new Map()) })).files, (await run()).files], [files, files]);
  });
});

test("a list that does not say what the page has is refused, and nothing is written", SKIP, async () => {
  BUILDS.playing = () => laden();
  await withRig("Rig", async ({ play, run }) => {
    const live = join(play, "../page.json");
    mkdirSync(join(play, ".."), { recursive: true });
    for (const text of [null, "{}", '{"files":{}}', '{"files":[{"sha256":"00"}]}']) {
      if (text !== null) writeFileSync(live, text);
      await assert.rejects(run({ live }), (e: Error) => e.message.includes(live) && /list_files/.test(e.message), text ?? "no file");
    }
    assert.ok(!existsSync(play));
  });
});

test("a call takes at most 250 files and what can be read, and the main file and the scene come last", () => {
  const callsFor = (files: [string, number][], removed: string[] = []): SendList["calls"] => callsOf("/copy/project", new Map(files.map(([name, long]) => [name, "x".repeat(long)])), removed);
  const parts = (n: number, long = 1): [string, number][] => Array.from({ length: n }, (_, i) => [`p${i}.part.txt`, long]);
  const [main, scene] = ["main.asm.txt", "try_it.tab.txt"];
  const sizes = (calls: SendList["calls"]): [number, number][] => calls.map((c) => [c.files.length, c.characters]);

  const calls = callsFor([...parts(249), [main, 1], [scene, 1]], ["p999.part.txt"]);
  assert.deepEqual(calls.map((c) => [c.files.length, c.remove]), [[249, []], [2, ["project/p999.part.txt"]]]);
  assert.deepEqual(calls[1].files, [main, scene].map((f) => ({ as: `project/${f}`, path: `/copy/project/${f}` })));
  assert.deepEqual(sizes(callsFor([...parts(600), [main, 1]])), [[250, 250], [250, 250], [101, 101]]);
  assert.deepEqual(callsFor([]), []);

  const half = MOST_CHARACTERS / 2;
  assert.deepEqual(sizes(callsFor([...parts(2, half), [main, 1], [scene, 1]])), [[2, MOST_CHARACTERS], [2, 2]], "a call may be full");
  assert.deepEqual(sizes(callsFor([...parts(2, half + 1), [main, 1], [scene, 1]])), [[1, half + 1], [3, half + 3]]);
  assert.deepEqual(callsFor([...parts(1, half), [main, half], [scene, 1]]).map((c) => c.files.length), [1, 2], "the main file and the scene go together");
  assert.deepEqual(callsFor([[main, half + 1], [scene, half]]).map((c) => c.files.map((f) => f.as)), [["project/main.asm.txt"], ["project/try_it.tab.txt"]], "but where both are too long for one");
  const gone = Array.from({ length: 300 }, (_, i) => `p${i}.part.txt`);
  const removing = callsFor([[main, 1]], gone);
  assert.deepEqual([removing.map((c) => c.remove.length), removing.flatMap((c) => c.remove).length], [[249, 51], 300]);
});

test("a choice changes no finding", SKIP, async () => {
  BUILDS.playing = () => laden();
  await withRig("Rig", async ({ play, run }) => {
    const reports = (): Report[] => JSON.parse(readFileSync(join(play, "../report.json"), "utf8")) as Report[];
    await run();
    const without = reports();
    assert.deepEqual((await run({ choice: { touch: ["carriage"], things: ["ball", "egg"], load: "carriage" } })).leftOut.map((x) => x.thing), ["load", "ball", "egg"]);
    assert.deepEqual(reports(), without);
  });
});

test("a part is named when its shape is made for the first time", SKIP, () => {
  let named = 0;
  const text = [1, 2].map(() => linesOf(getPart("3004"), 0, 4, () => (named += 1)).lines.join("\n"));
  assert.deepEqual([named, text[0] === text[1], text[0].length > 50], [1, true, true]);
  linesOf(getPart("58120c01"), 0, 71, () => (named += 1));
  assert.equal(named, 1, "a drawing made by hand is there already");
});

test("the command refuses what it cannot take", SKIP, () => {
  const play = (...args: string[]): { status: number | null; stderr: string } => spawnSync(process.execPath, [join(APP, "bin/brickineer.ts"), "play", ...args], { encoding: "utf8" });
  for (const [args, error] of [
    [["rolling-chassis", "--things", "block,car", "--touch", "floor"], /car is nothing that can stand beside a model: block, brick, ball, egg/],
    [["rolling-chassis", "--live", "1798137211-0c4d"], /1798137211-0c4d is not the answer of list_files/],
  ] as const) {
    const { status, stderr } = play(...args);
    assert.deepEqual([status, error.test(stderr)], [1, true], stderr);
  }
});
