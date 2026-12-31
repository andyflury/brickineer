import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { loadCatalog } from "../engine/src/catalog/load.ts";
import type { ModelModule } from "../engine/src/checks/run.ts";
import { toModelJson } from "../engine/src/dsl/export.ts";
import type { ModelJson } from "../engine/src/dsl/export.ts";
import { against, sidesOf, solveMotion } from "../engine/src/checks/mechanism/sweep.ts";
import { ModelView } from "../engine/src/checks/view.ts";
import { connectorOf, Model } from "../engine/src/dsl/model.ts";
import type { PartAt } from "../engine/src/dsl/model.ts";
import { worldPoint } from "../engine/src/dsl/placement.ts";
import { importDocument } from "../engine/src/import/import.ts";
import { parseLdraw } from "../engine/src/import/parse.ts";
import { toMpd } from "../engine/src/dsl/ldraw-output.ts";
import { Sketch } from "../engine/src/sketch/sketch.ts";
import { NO_GEOMETRY } from "./fixtures/workspace.ts";
import { shownModel } from "../engine/src/viewer/build.ts";
import { gatherGroups, lineInstances, lineKey, partCount } from "../engine/src/viewer/gather.ts";
import { parseLots } from "../engine/src/inventory/rebuild.ts";
import { inventoryHtml, inventoryParts } from "../engine/src/viewer/inventory-page.ts";
import { libraryHtml } from "../engine/src/viewer/library.ts";
import { motionOf } from "../engine/src/viewer/motion.ts";
import { driverPosition, driverSpeed, realTime, SWING_SECONDS, TRAVEL_SECONDS } from "../engine/src/viewer/motion-rates.ts";
import { instanceMatrices, motionSets, reelLength, trainPose } from "../engine/src/viewer/motion-pose.ts";
import { instanceMatrix } from "../engine/src/viewer/app/framing.ts";
import { partName, translated } from "../engine/src/viewer/names.ts";
import { pageHtml } from "../engine/src/viewer/page.ts";
import { buildOrder, chooseView } from "../engine/src/viewer/steps.ts";
import { assemblyTree } from "../engine/src/viewer/assemblies.ts";
import type { MotionTrain, ViewerData, ViewerStep } from "../engine/src/viewer/types.ts";
import { buildRollingChassis } from "./fixtures/workspace/models/rolling-chassis/model.ts";
import { actuatorArm, armWithBar, built, hanging, nestedServo, servoGearPair, strung, winch } from "./fixtures/models.ts";
import type { ArmOptions } from "./fixtures/models.ts";
import { air } from "./fixtures/rigs/air.ts";
import { cam, camPair } from "./fixtures/rigs/cam.ts";
import { carriage } from "./fixtures/rigs/carriage.ts";
import { corner } from "./fixtures/rigs/corner.ts";
import { differential } from "./fixtures/rigs/differential.ts";
import { elbowGripper } from "./fixtures/rigs/elbow-gripper.ts";
import { engine } from "./fixtures/rigs/engine.ts";
import { gearbox } from "./fixtures/rigs/gearbox.ts";
import { winch as heldWinch, ratchet } from "./fixtures/rigs/ratchet.ts";
import { slider } from "./fixtures/rigs/slider.ts";
import { steering } from "./fixtures/rigs/steering.ts";
import type { PartPictures } from "../engine/src/inventory/pictures.ts";
import { Matrix4, Vector3 } from "three";
import { addVec, dot, IDENTITY, movePoint, mulVec, rotationAbout } from "../engine/src/math.ts";
import { getPart } from "../engine/src/catalog/load.ts";
import { APP } from "../engine/src/paths.ts";
import type { Vec3 } from "../engine/src/math.ts";

const PARTS = 78;

let ordered: ReturnType<typeof buildOrder> | undefined;
// The build order of the rolling chassis, made for the first test that asks.
const chassisOrder = (): ReturnType<typeof buildOrder> => (ordered ??= buildOrder(buildRollingChassis()));

test("every instance of the rolling chassis appears in exactly one step", { skip: NO_GEOMETRY }, () => {
  const order = chassisOrder();
  const sum = order.steps.reduce((n, s) => n + s.own.length, 0);
  assert.equal(sum, PARTS);
  const seen = order.steps.flatMap((s) => s.own).sort((a, b) => a - b);
  assert.deepEqual(seen, order.instances.map((_, i) => i));
});

test("each step's part lines add up to its own parts", { skip: NO_GEOMETRY }, () => {
  const order = chassisOrder();
  for (const s of order.steps) assert.equal(s.lines.reduce((n, l) => n + l.count, 0), s.own.length);
  assert.equal(order.totals.reduce((n, l) => n + l.count, 0), PARTS);
});

test("a submodel's steps come before the step that places it", { skip: NO_GEOMETRY }, () => {
  const order = chassisOrder();
  assert.equal(order.assemblies.length, 3);
  order.assemblies.forEach((a, id) => {
    const placing = order.steps.findIndex((s) => s.placed.includes(id));
    assert.ok(placing >= 0);
    const inside = order.steps.flatMap((s, i) => (s.assembly === id ? [i] : []));
    assert.ok(inside.length > 0);
    assert.equal(inside.at(-1)! + 1 <= placing, true);
    for (let k = 1; k < inside.length; k += 1) assert.equal(inside[k], inside[k - 1] + 1);
    assert.deepEqual([...a.parts].sort(), order.steps.filter((s) => s.assembly === id).flatMap((s) => s.own).sort());
    assert.ok(a.parts.every((p) => order.steps[placing].current.includes(p)));
  });
});

test("submodel steps show only that submodel, and a scope grows by what each step adds", { skip: NO_GEOMETRY }, () => {
  const order = chassisOrder();
  const scopes = new Map<number | null, ViewerStep[]>();
  for (const s of order.steps) scopes.set(s.assembly, [...(scopes.get(s.assembly) ?? []), s]);
  for (const list of scopes.values()) {
    const built: number[] = [];
    for (const s of list) {
      assert.deepEqual(s.earlier, built);
      built.push(...s.current);
    }
  }
  const rail = order.assemblies[0].parts;
  assert.ok(order.steps.filter((s) => s.assembly === 0).every((s) => [...s.earlier, ...s.current].every((i) => rail.includes(i))));
});

test("flyFrom is parallel to current", { skip: NO_GEOMETRY }, () => {
  const order = chassisOrder();
  for (const s of order.steps) assert.equal(s.flyFrom.length, s.current.length);
});

test("fly-ins follow the connection", { skip: NO_GEOMETRY }, () => {
  const order = chassisOrder();
  const key = (k: string): number => order.instances.findIndex((i) => i.key === k);
  const flyOf = (i: number): Vec3 | null => {
    const s = order.steps.find((x) => x.current.includes(i) && x.own.includes(i))!;
    return s.flyFrom[s.current.indexOf(i)];
  };
  assert.equal(flyOf(key("p0")), null); // the first part has no connection
  const onTop = flyOf(key("rail-gear@0/p1"))!; // plate stacked on the first rail brick
  assert.ok(onTop[1] < -40, `expected a start above, got ${onTop}`);
  const under = flyOf(key("p1"))!; // floor plate under the rail
  assert.ok(under[1] > 40, `expected a start below, got ${under}`);
  const axle = flyOf(key("p9"))!; // 12L axle slides out along its length
  assert.ok(Math.abs(axle[0]) >= 240, `expected a start clear of the holes, got ${axle}`);
  assert.equal(flyOf(key("p10")), null); // gear threaded by the axle moving through it waits in place
  const wheels = order.instances.flatMap((p, i) => (p.key.includes("/") || order.shapes[p.shape].part.id !== "56145c01" ? [] : [i]));
  assert.equal(wheels.length, 4);
  for (const i of wheels) {
    const from = flyOf(i)!;
    assert.ok(Math.sign(from[0]) === Math.sign(order.instances[i].position[0]), `wheel ${i} must come from outside, got ${from}`);
    assert.ok(Math.abs(from[0]) < 120, `wheel ${i} flies ${from}`);
  }
});

test("an assembly flies in as one, along its placing connection", { skip: NO_GEOMETRY }, () => {
  const order = chassisOrder();
  const s = order.steps.find((x) => x.placed.length > 0)!;
  const moved = s.flyFrom.slice(s.own.length);
  assert.ok(moved.length > 0 && moved.every((o) => o !== null && o === moved[0]));
});

// Entries of flyFrom over all steps: those with a flight, and all.
const flights = (m: Model): [number, number] => {
  const entries = buildOrder(m).steps.flatMap((s) => s.flyFrom);
  return [entries.filter((o) => o !== null).length, entries.length];
};

test("every part and submodel that flies in today still does", { skip: NO_GEOMETRY }, async () => {
  const expected: Record<string, [number, number]> = {
    "test/fixtures/workspace/models/rolling-chassis": [112, 124], "test/fixtures/workspace/models/tracked-vehicle": [268, 300],
  };
  for (const [dir, count] of Object.entries(expected)) {
    const m = ((await import(join(APP, dir, "model.ts"))) as ModelModule).default();
    assert.deepEqual(flights(m), count, dir);
  }
});

test("an imported model flies in like the one it was written from", { skip: NO_GEOMETRY }, () => {
  const m = buildRollingChassis();
  assert.deepEqual(flights(importDocument(parseLdraw(toMpd(m), "chassis.mpd"), { language: "en" }).model), flights(m));
});

// The start offset, in whole LDU, of a part that arrives in the step after the standing ones.
function flightInto(standing: PartAt[], part: PartAt): number[] {
  const { steps } = buildOrder(Model.fromPlacements("way-in", [{ text: "Standing", items: standing }, { text: "Arriving", items: [part] }]));
  assert.equal(steps[1].current.length, 1);
  return steps[1].flyFrom[0]!.map((v) => Math.round(v) + 0); // + 0 turns -0 into 0
}

const partAt = (id: string, position: Vec3, rotation = IDENTITY): PartAt => ({ part: getPart(id), position, rotation, color: 71 });

test("a part whose connections allow several ways in takes one that is clear of what stands", { skip: NO_GEOMETRY }, () => {
  const link = partAt("3711", [0, 0, 0]);
  const next = partAt("3711", [0, 0, -16]); // its bars in the clips of the link before it, one entered from each side
  const wall = (x: number): PartAt => partAt("3001", [x, -12, -16]); // a brick 80 LDU wide
  assert.deepEqual(flightInto([link, wall(62)], next), [-50, 0, 0]);
  assert.deepEqual(flightInto([link, wall(-62)], next), [50, 0, 0]);
  assert.deepEqual(flightInto([link, wall(62), wall(-62)], next), flightInto([link], next), "with no clear way it comes as if nothing stood there");
});

test("a part comes onto an axle from the far end when something on the axle stands at the nearer one", { skip: NO_GEOMETRY }, () => {
  const axle = partAt("3705", [0, 0, 0]); // along x, from -40 to 40
  const bush = partAt("3713", [-30, 0, 0], rotationAbout([0, 1, 0], 90)); // from -40 to -20
  const beam = partAt("32316", [-10, 0, 0], rotationAbout([0, 0, 1], 90)); // from -20 to 0, its middle hole on the axle
  assert.deepEqual(flightInto([axle], beam), [-50, 0, 0]);
  assert.deepEqual(flightInto([axle, bush], beam), [70, 0, 0]);
});

test("the step camera turns towards where parts come from, and stays otherwise", () => {
  const start: Vec3 = [Math.SQRT1_2, 0, Math.SQRT1_2];
  assert.deepEqual(chooseView([], start), start);
  assert.ok(chooseView([[0, 100, 0]], start)[1] < 0, "parts from below in LDraw Y-down show from below");
  assert.ok(chooseView([[0, -100, 0]], start)[1] > 0);
  const view = chooseView([[0, 0, -100]], [0.57, 0.57, -0.57]);
  assert.ok(dot(view, [0, 0, 1]) > 0, "LDraw -Z is display +Z");
});

test("step cameras that score the same are chosen by rule, never by rounding", () => {
  const corners: Vec3[] = [[1, 0.8, 1], [-1, 0.8, 1], [1, 0.8, -1], [-1, 0.8, -1], [1, -0.8, 1], [-1, -0.8, 1], [1, -0.8, -1], [-1, -0.8, -1]].map(([x, y, z]) => [x / Math.sqrt(2.64), y / Math.sqrt(2.64), z / Math.sqrt(2.64)]);
  const seen = (flight: Vec3, previous: Vec3): number[] => chooseView([flight], previous).map(Math.sign); // right, above, front
  const flights: Vec3[] = [[100, 0, 0], [-100, 0, 0], [0, 100, 0], [0, -100, 0], [0, 0, 100], [0, 0, -100], [50, -50, 0], [0, -50, 50]];
  for (const flight of flights) for (const previous of corners) for (const axis of [0, 1, 2]) {
    const [less, more] = [-1e-13, 1e-13].map((by) => seen(flight.map((v, i) => (i === axis ? v + by : v)) as Vec3, previous));
    assert.deepEqual(less, more, `from ${flight} after ${previous}, axis ${axis}`);
  }
  // Parts that come from the display's front are seen as well from the right as from the left.
  for (const off of [-1e-13, 1e-13]) {
    assert.deepEqual(seen([off, 0, -100], corners[1]), [-1, 1, 1], "the previous camera is kept when it is one of the tied ones");
    assert.deepEqual(seen([off, 0, -100], corners[3]), [1, 1, 1], "otherwise right goes before left");
    assert.deepEqual(seen([-100, 0, off], corners[0]), [-1, 1, 1], "and front before back");
  }
});

test("a step placing only a submodel counts no parts of its own", () => {
  const sub = new Sketch("sub");
  sub.brick("3460", [0, 0], 0);
  sub.step("Unten");
  const s = new Sketch("main");
  s.brick("3036", [0, 0], 0);
  s.step("Platte");
  s.place(sub, [0, 0.4, 0]);
  const o = buildOrder(built(s, "Einsetzen"));
  assert.deepEqual(o.steps.map((s) => s.text), ["Platte", "Unten", "Einsetzen"]);
  assert.deepEqual(o.steps.map((s) => s.own.length), [1, 1, 0]);
  assert.equal(o.steps[2].current.length, 1);
  assert.deepEqual(o.steps[2].earlier, [0]);
});

test("buildOrder gives each assembly its submodel's title", () => {
  const s = new Sketch("main");
  s.brick("3036", [0, 0], 0);
  s.step("Platte");
  for (const [row, title] of ["Turm", undefined].entries()) {
    const sub = new Sketch(title ?? "plain", { title });
    sub.brick("3460", [0, 0], 0);
    sub.step("Unten");
    s.place(sub, [0, 0.4, row]);
  }
  const m = built(s, "Einsetzen");
  assert.deepEqual(buildOrder(m).assemblies.map((a) => a.title), ["Turm", null]);
});

test("the assembly tree nests each assembly in the one that places it, partitions the parts and spans the steps that build it", () => {
  const o = buildOrder(nestedServo().m);
  const tree = assemblyTree(o);
  assert.deepEqual(tree.map((n) => [n.title, n.parent, n.steps]), [["Deck", null, [1, 3]], ["Top", 0, [2, 2]]]);
  const owned = tree.flatMap((n) => n.own);
  assert.equal(new Set(owned).size, owned.length);
  assert.deepEqual([...tree[0].own, ...tree[1].own].sort(), [...o.assemblies[0].parts].sort());
  assert.deepEqual(tree.map((n) => n.parts), tree.map((n) => n.own.filter((i) => o.instances[i].of === null)));
});

// A model's trains as the viewer plays them, and its instances.
function motionView(m: Model, poses: ModelView[] = []): { trains: MotionTrain[]; o: ReturnType<typeof buildOrder>; built: Matrix4[]; index: (key: string) => number } {
  const o = buildOrder(m);
  const indexOf = new Map(o.instances.map((p, i) => [p.key, i]));
  return { trains: motionOf(toModelJson(m), indexOf, o.strands, poses), o, built: o.instances.map(instanceMatrix), index: (key) => indexOf.get(key)! };
}

test("a motion train is named by its motor's function", { skip: NO_GEOMETRY }, () => {
  const json = toModelJson(servoGearPair("axlehole0"));
  const indexOf = new Map(json.parts.map((p, i) => [p.id, i]));
  assert.deepEqual(motionOf(json, indexOf, []).map((t) => t.name), [null]);
  json.parts[0].function = "Greifer";
  assert.deepEqual(motionOf(json, indexOf, []).map((t) => t.name), ["Greifer"]);
});

test("a model and its translation move alike, each with its own names, and another place moves otherwise", { skip: NO_GEOMETRY }, () => {
  const json = toModelJson(servoGearPair("axlehole0"));
  json.parts[0].function = "Gripper";
  const trains = (j: ModelJson): MotionTrain[] => motionOf(j, new Map(j.parts.flatMap((p, i) => [[p.id, i], [`${p.id}#body`, i]] as const)), []);
  const translated = JSON.parse(JSON.stringify(json), (key, v: unknown) => (key === "function" ? "Greifer" : key === "text" ? "Schritt" : typeof v === "string" && json.parts.some((p) => p.id === v) ? `teil/${v}` : v)) as ModelJson;
  assert.notEqual(translated.parts[0].id, json.parts[0].id);
  const [own, other] = [trains(json), trains(translated)];
  assert.deepEqual([own[0].name, other[0].name], ["Gripper", "Greifer"]);
  assert.deepEqual(other.map((t) => ({ ...t, name: "Gripper" })), own);
  assert.equal(other[0].bodies, own[0].bodies, "solved once");
  const moved = structuredClone(json);
  for (const p of moved.parts) p.position[1] += 40;
  assert.notDeepEqual(trains(moved)[0].bodies, own[0].bodies);
});

test("motion keeps the derived ratio and direction of the 8:24 train", { skip: NO_GEOMETRY }, () => {
  const { trains } = motionView(buildRollingChassis());
  assert.equal(trains.length, 1);
  const [t] = trains;
  assert.equal(t.bodies.length, 2);
  const [motor, wheels] = t.shafts;
  assert.ok(Math.abs(motor.rpm - 405) < 1e-3 && Math.abs(wheels.rpm + 135) < 1e-3, `${motor.rpm} ${wheels.rpm}`);
  const speed = driverSpeed(t, 2);
  assert.ok(Math.abs(speed - 180) < 1e-3, `${speed}`);
  const per = (s: MotionTrain["shafts"][number]): number => t.bodies[s.body].turn!.per;
  assert.ok(Math.abs(per(motor) / per(wheels) + 3) < 1e-6);
  assert.ok(t.bodies.every((b) => b.on === null && b.path === null), "neither shaft carries the other");
});

// The index of the body that holds an instance.
const bodyWith = (t: MotionTrain, instance: number): number => t.bodies.findIndex((b) => b.parts.includes(instance));

test("in playback a pendulum moves with its pivot and keeps its rotation", { skip: NO_GEOMETRY }, () => {
  const { m, bar } = armWithBar("down");
  const { trains: [t], index } = motionView(m);
  const hung = bodyWith(t, index(bar.key));
  const { parts, on, turn } = t.bodies[hung];
  assert.deepEqual(parts, [index(bar.key)]);
  const carrier = t.bodies[on!].turn!;
  assert.ok(Math.abs(dot(turn!.axis, carrier.axis) * turn!.per + carrier.per) < 1e-6, "it turns back as fast as its carrier turns");
  const { moved } = trainPose(t, 90 / carrier.per);
  const e = moved[hung].matrix.elements;
  [e[0], e[1], e[2], e[4], e[5], e[6], e[8], e[9], e[10]].forEach((v, k) => assert.ok(Math.abs(v - (k % 4 === 0 ? 1 : 0)) < 1e-6, `${e}`));
  const pivot = new Vector3(...turn!.point);
  const expected = pivot.clone().applyMatrix4(moved[on!].matrix).sub(pivot);
  const shift = new Vector3().setFromMatrixPosition(moved[hung].matrix);
  assert.ok(expected.length() > 50, `pivot moved ${expected.length()}`);
  assert.ok(shift.distanceTo(expected) < 1e-3);
});

// The winch's train, how far its drum turns per unit of the motor and the hung brick's instance, with poses at a drum angle.
function winchMotion(): { t: MotionTrain; per: number; weight: number; at: (degrees: number) => ReturnType<typeof trainPose> } {
  const { m, weight } = winch(30);
  const { trains: [t], index } = motionView(m);
  const { per } = t.bodies[t.reels[0].body].turn!;
  return { t, per, weight: index(weight.key), at: (degrees) => trainPose(t, degrees / per) };
}

test("a strand wound on a turning axle reels by its radius times the drum angle, moving the hung part along its last segment", { skip: NO_GEOMETRY }, () => {
  const { t, per, weight, at } = winchMotion();
  assert.equal(t.reels.length, 1);
  const [reel] = t.reels;
  assert.deepEqual(reel.parts, [weight]);
  assert.ok(Math.abs(Math.abs(reel.payout / per) - (20 * Math.PI) / 180) < 1e-9, `payout ${reel.payout}`);
  assert.ok(Math.abs(Math.abs(per) - 1 / 5) < 1e-6, "the motor turns five times as fast as the drum");
  for (const degrees of [-30, 30]) {
    const { moved, reeled } = at(degrees);
    const shift = new Vector3().setFromMatrixPosition(moved.find((x) => x.parts.includes(weight))!.matrix);
    const expected = (reel.payout / per) * degrees;
    assert.ok(shift.distanceTo(new Vector3(0, expected, 0)) < 1e-9, `${degrees}: ${shift.toArray()} against ${expected}`);
    assert.ok(Math.abs(reeled[0].length - (30 + expected)) < 1e-9);
  }
});

test("a reeled hung part stops with its top at the segment's first point and its bottom on the table", { skip: NO_GEOMETRY }, () => {
  const { t, weight, at } = winchMotion();
  const [reel] = t.reels;
  const lengths = [1e5, -1e5].map((degrees) => at(degrees).reeled[0].length).sort((a, b) => a - b);
  assert.deepEqual([reel.min, reel.max], [14, 72]); // brick top 14 above its hole, table 42 below its bottom
  assert.deepEqual(lengths, [14, 72]);
  const top = trainPose(t, (reel.min - 30) / reel.payout).moved.find((x) => x.parts.includes(weight))!.matrix;
  assert.ok(Math.abs(new Vector3().setFromMatrixPosition(top).y + 16) < 1e-9);
});

// The driver's position at every thousandth second of the first `seconds` of playback.
const STEP = 0.001;
function playback(t: MotionTrain, seconds: number): number[] {
  const speed = driverSpeed(t, 2);
  return Array.from({ length: Math.round(seconds / STEP) }, (_, i) => driverPosition(t, speed, i * STEP));
}
// Where a list of values turns back.
const turnsOf = (values: number[]): number[] => values.flatMap((v, i) => (i > 0 && i < values.length - 1 && (values[i - 1] - v) * (values[i + 1] - v) > 0 ? [i] : []));

test("a train with a reel plays back and forth, turning back at both ends of the reel's travel, which takes TRAVEL_SECONDS each way", { skip: NO_GEOMETRY }, () => {
  const { t } = winchMotion();
  const lengths = playback(t, 20).map((p) => reelLength(t.reels[0], p));
  const turns = turnsOf(lengths);
  assert.deepEqual(turns.map((i) => Math.round(lengths[i])), [72, 14, 72]);
  for (let k = 1; k < turns.length; k += 1) assert.ok(Math.abs((turns[k] - turns[k - 1]) * STEP - TRAVEL_SECONDS) < 0.01, `${(turns[k] - turns[k - 1]) * STEP} s`);
  assert.ok(Math.abs(lengths[0] - 30) < 1e-9);
});

test("a servo train plays back and forth from the built pose: its output 90 degrees either way, the 24t it drives through an 8t 30", { skip: NO_GEOMETRY }, () => {
  const { trains: [t] } = motionView(servoGearPair("axlehole0"));
  assert.deepEqual(t.travel!.map((v) => Math.round(v * 1000) / 1000), [-90, 90]);
  const positions = playback(t, 2 * SWING_SECONDS);
  const servo = t.shafts.find((s) => Math.abs(Math.abs(s.rpm) - 125) < 1e-3)!;
  const driven = t.shafts.find((s) => Math.abs(s.ratio - 3) < 1e-3)!;
  for (const [{ body }, degrees] of [[servo, 90], [driven, 30]] as const) {
    const angles = positions.map((p) => p * t.bodies[body].turn!.per);
    const [low, high] = [Math.min(...angles), Math.max(...angles)];
    assert.ok(Math.abs(low + degrees) < 0.1 && Math.abs(high - degrees) < 0.1, `body ${body}: ${low} to ${high}`);
  }
  assert.ok(Math.abs(positions[0]) < 1e-9, String(positions[0]));
});

test("a train with an uneven travel plays from the built pose between its two ends, crossing them in SWING_SECONDS", { skip: NO_GEOMETRY }, () => {
  const { trains: [servo] } = motionView(servoGearPair("axlehole0"));
  const positions = playback({ ...servo, travel: [-30, 90] }, 2 * SWING_SECONDS);
  assert.equal(positions[0], 0);
  assert.ok(positions[1] > 0);
  const [low, high] = [Math.min(...positions), Math.max(...positions)];
  assert.ok(Math.abs(low + 30) < 0.1 && Math.abs(high - 90) < 0.1, `${low} to ${high}`);
  const seconds = (positions.indexOf(low) - positions.indexOf(high)) * STEP;
  assert.ok(Math.abs(seconds - SWING_SECONDS) < 0.01, `${seconds} s`);
});

test("a servo plays through the travel the check reads from all builds of the model", { skip: NO_GEOMETRY }, async () => {
  // The rack stands 1.6 studs further on in the second build, half a turn of the servo.
  const [first, further] = [0, 1.6].map((at) => carriage({ racks: 1, servo: true, at }));
  const pose = new ModelView(toModelJson(further));
  const [alone, posed] = [[], [pose]].map((poses) => motionView(first, poses).trains[0]);
  assert.deepEqual(alone.travel!.map(Math.round), [-90, 90]);
  const view = new ModelView(toModelJson(first));
  assert.deepEqual(posed.travel, solveMotion(view, [view, pose]).drivers[0].train!.travel);
  assert.deepEqual(posed.travel!.map((v) => Math.abs(Math.round(v))).sort((a, b) => a - b), [0, 180]);
  const positions = playback(posed, 2 * SWING_SECONDS);
  assert.ok(Math.abs(positions[0]) < 1e-9, String(positions[0]));
  assert.equal(Math.round(Math.max(...positions.map(Math.abs))), 180);
  const dir = mkdtempSync(join(tmpdir(), "brickineer-posed-"));
  try {
    writeFileSync(join(dir, "model.ts"), `import { twoPins } from ${JSON.stringify(pathToFileURL(join(APP, "test/fixtures/models.ts")).href)};\nexport const language = "en";\nexport default twoPins;\nexport const poses = { again: twoPins };\n`);
    const { poses, model } = await shownModel(dir);
    assert.deepEqual(poses.map((v) => v.json.name), [model.name]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a part a hand turns or pushes plays without a speed of its own", { skip: NO_GEOMETRY }, () => {
  const { trains: [t] } = motionView(carriage({ hand: true }));
  assert.deepEqual([t.hand, t.name, t.noLoadRpm, t.unit], [true, "push", 0, "LDU"]);
  const speed = driverSpeed(t, 2);
  assert.ok(Math.abs(speed - (t.travel![1] - t.travel![0]) / SWING_SECONDS) < 1e-9);
  assert.equal(realTime(t, speed), 1);
  const [low, high] = t.travel!.map((p) => new Vector3().setFromMatrixPosition(trainPose(t, p).moved[0].matrix));
  assert.ok(Math.abs(low.distanceTo(high) - (t.travel![1] - t.travel![0])) < 0.01, "it goes as far as the hand pushes it");
});

test("a cylinder plays through its stroke without a speed of its own, and what it stands on keeps still", { skip: NO_GEOMETRY }, () => {
  const m = air({ extension: 19 });
  const { trains: [t, ...others], index } = motionView(m);
  assert.deepEqual([others, t.hand, t.name, t.noLoadRpm, t.unit, t.locked], [[], false, null, 0, "LDU", false]);
  const speed = driverSpeed(t, 2);
  assert.ok(Math.abs(speed - 38 / SWING_SECONDS) < 1e-3);
  assert.equal(realTime(t, speed), 1);
  const at = (label: string): number => index(toModelJson(m).parts.find((p) => p.label === label)!.id);
  const moved = new Set(t.bodies.flatMap((b) => b.parts));
  assert.deepEqual(["arm", "cylinder", "brick", "switch", "tank"].map((label) => moved.has(at(label))), [true, true, false, false, false]);
});

test("a wheel behind a pawl plays on and never back, and so does a winch that a pawl holds the other way", { skip: NO_GEOMETRY }, () => {
  const [stepped] = motionView(ratchet()).trains;
  assert.equal(stepped.travel, null);
  near([stepped.period!, 0, 0], [9 * 360, 0, 0]); // of the crank, until the wheel has come round
  const [[left], [right]] = (["+z", "-z"] as const).map((free) => motionView(heldWinch({ free })).trains);
  for (const t of [left, right]) assert.deepEqual([t.travel, driverPosition(t, 100, 90)], [null, 9000]);
  const fastest = (t: MotionTrain): number => t.bodies.map((b) => b.turn!.per * b.turn!.axis[2]).reduce((a, b) => (Math.abs(b) > Math.abs(a) ? b : a));
  near([fastest(left), 0, 0], [-fastest(right), 0, 0]);
});

test("an actuator is two instances that count as one part, its rod standing at its extension", { skip: NO_GEOMETRY }, () => {
  const { m, actuator } = actuatorArm({ drive: "58121c01" });
  const o = buildOrder(m);
  const housing = o.instances.findIndex((i) => i.key === actuator.key);
  const rod = o.instances.findIndex((i) => i.key === `${actuator.key}#62274c01`);
  assert.deepEqual([rod, o.instances[rod].of, o.instances[housing].of], [housing + 1, housing, null]);
  assert.deepEqual([housing, rod].map((i) => [o.shapes[o.instances[i].shape].part.id, o.shapes[o.instances[i].shape].body]), [["61927c01", 0], ["61927c01", 1]]);
  assert.equal(partCount(o), toModelJson(m).parts.length);
  assert.equal(o.totals.reduce((n, l) => n + l.count, 0), partCount(o));
  const step = o.steps.find((s) => s.current.includes(rod))!;
  assert.ok(step.own.includes(housing) && !step.own.includes(rod));
  assert.equal(step.lines.reduce((n, l) => n + l.count, 0), step.own.length);
  assert.equal(step.flyFrom[step.current.indexOf(rod)], step.flyFrom[step.current.indexOf(housing)]);
  const line = o.totals.find((l) => l.shape === o.instances[housing].shape)!;
  assert.deepEqual(lineInstances(o, line), [housing, rod]);
  const hole = connectorOf(getPart("61927c01"), "hole0").mid;
  const drawn = new Vector3(...hole).applyMatrix4(instanceMatrix(o.instances[rod])).toArray() as Vec3;
  near(drawn, worldPoint(actuator, connectorOf(actuator.part, "hole0").mid));
});

test("a bent universal joint's far yoke is drawn at its bend", () => {
  const s = new Sketch("bent");
  s.on("9244c01", [0, 0, 0], "z", { bend: [20, 0] });
  const m = built(s, "Gelenk");
  const [joint] = m.parts;
  const o = buildOrder(m);
  const far = o.instances.findIndex((i) => i.key === `${joint.key}#3712`);
  assert.equal(o.instances[far].of, 0);
  const straight = connectorOf(getPart("9244c01"), "axlehole1");
  const placed = connectorOf(joint.part, "axlehole1");
  const matrix = instanceMatrix(o.instances[far]);
  near(new Vector3(...straight.mid).applyMatrix4(matrix).toArray() as Vec3, worldPoint(joint, placed.mid));
  near(new Vector3(...straight.axis).transformDirection(matrix).toArray() as Vec3, mulVec(joint.rotation, placed.axis));
});

// Instances are stored rounded, so drawn positions agree with the checks' to within LDU_ROUNDING.
const LDU_ROUNDING = 1e-3;
const nearMatrix = (a: Matrix4, b: Matrix4): boolean => a.elements.every((v, k) => Math.abs(v - b.elements[k]) < LDU_ROUNDING);

// The BrickLink ID of an instance's part.
const partIn = (m: Model, instance: number): string => {
  const o = buildOrder(m);
  return o.shapes[o.instances[instance].shape].part.id;
};

// The actuator arm's motion view: its train, the instances' built matrices, and every instance's matrix at a position of its motor.
function armMotion(options: ArmOptions = { drive: "58121c01" }): { t: MotionTrain; built: Matrix4[]; index: (key: string) => number; at: (position: number) => ReturnType<typeof instanceMatrices>; fixture: ReturnType<typeof actuatorArm> } {
  const fixture = actuatorArm(options);
  const { trains: [t], built, index } = motionView(fixture.m);
  const sets = motionSets(t, built.length);
  return { t, built, index, at: (position) => instanceMatrices(t, position, sets, built), fixture };
}

const PLAYED = 0.02; // LDU: a path's frames are stored to 1e-5 of a quaternion and 1e-3 LDU, and closed to 0.01
// A connector of a part as drawn in place, LDraw world coordinates.
function drawn(part: string, connector: string, matrix: Matrix4): { mid: Vector3; axis: Vector3 } {
  const { mid, axis } = connectorOf(getPart(part), connector);
  return { mid: new Vector3(...mid).applyMatrix4(matrix), axis: new Vector3(...axis).transformDirection(matrix) };
}
const offLine = (q: Vector3, line: { mid: Vector3; axis: Vector3 }): number => q.clone().sub(line.mid).cross(line.axis).length();

test("the actuator's train plays the rod out and back, moving the arm", { skip: NO_GEOMETRY }, () => {
  const { t, built, index, at, fixture } = armMotion();
  const { actuator, arm } = fixture;
  assert.deepEqual([t.stroke!.mm, t.stroke!.mmPerSecond, t.stroke!.seconds].map((v) => Math.round(v * 10) / 10), [40, 5.4, 7.4]);
  const [rod, housing, beam] = [index(`${actuator.key}#62274c01`), index(actuator.key), index(arm.key)];
  const sets = motionSets(t, built.length);
  for (const i of [rod, housing, beam]) assert.ok(sets.inTrain.has(i) && !sets.still.includes(i), `instance ${i}`);
  // The rod's hole0 along the slide's axis from the housing, as an extension.
  const extension = (position: number): number => {
    const { matrices } = at(position);
    const out = (m: Matrix4[]): Vector3 => drawn("61927c01", "hole0", m[housing].clone().invert().multiply(m[rod])).mid;
    return fixture.extension + out(matrices).sub(out(built)).dot(new Vector3(...actuator.part.slide!.axis));
  };
  const positions = playback(t, 20);
  const turns = turnsOf(positions);
  assert.equal(turns.length, 3);
  for (const i of turns) assert.ok([0, 100].some((e) => Math.abs(extension(positions[i]) - e) < 0.05), `${extension(positions[i])} LDU`);
  assert.notEqual(Math.round(extension(positions[turns[0]])), Math.round(extension(positions[turns[1]])));
  for (let k = 1; k < turns.length; k += 1) assert.ok(Math.abs((turns[k] - turns[k - 1]) * STEP - TRAVEL_SECONDS) < 0.01, `${(turns[k] - turns[k - 1]) * STEP} s`);
  assert.ok(Math.abs(extension(positions[0]) - fixture.extension) < LDU_ROUNDING);
  for (const end of t.travel!) {
    const { matrices } = at(end);
    const pin = drawn("61927c01", "hole0", matrices[rod]);
    assert.ok(offLine(drawn("32278", "hole8", matrices[beam]).mid, pin) < PLAYED, "the arm stays on the rod's pin");
    assert.ok(offLine(drawn("32278", "hole0", matrices[beam]).mid, drawn("32278", "hole0", built[beam])) < PLAYED, "the arm stays on its pivot");
    for (const i of [rod, beam]) assert.ok(!nearMatrix(matrices[i], built[i]), `instance ${i} moves`);
  }
});

test("the far yoke of a universal joint follows the input and turns with its shaft", { skip: NO_GEOMETRY }, () => {
  const { t, index, at, fixture } = armMotion();
  const { actuator, joint } = fixture;
  const [near, far, housing] = [index(joint!.key), index(`${joint!.key}#62520`), index(actuator.key)];
  assert.ok(Math.abs(Math.abs(t.bodies[bodyWith(t, far)].turn!.per) - 1) < 1e-3, "it turns once per turn of the motor");
  for (const end of t.travel!) {
    const lines = [0, 90].map((back) => {
      const { matrices } = at(end - Math.sign(end) * back);
      const yoke = drawn("62520c01", "axlehole1", matrices[far]);
      const cross = new Vector3().setFromMatrixPosition(matrices[near]);
      const input = drawn("61927c01", "axlehole0", matrices[housing]).mid;
      assert.ok(offLine(cross, yoke) < PLAYED && offLine(input, yoke) < PLAYED, `${offLine(cross, yoke)} ${offLine(input, yoke)}`);
      return matrices[far];
    });
    assert.ok(!nearMatrix(lines[0], lines[1]), "the yoke turns with its shaft");
  }
});

test("a train group turning in a bearing on a stroke body turns inside that body's frame", { skip: NO_GEOMETRY }, () => {
  const { t, built, index, at, fixture } = armMotion({ drive: "58121c01", second: "alike" });
  const housing = index(fixture.second!.key);
  const line = (m: Matrix4[]): ReturnType<typeof drawn> => drawn("61927c01", "axlehole0", m[housing]);
  const axles = t.bodies.flatMap((b) => (b.turn && b.path ? b.parts : [])).filter((i) => ["3705", "4519", "32062"].includes(partIn(fixture.m, i)));
  const axle = axles.find((i) => offLine(new Vector3().setFromMatrixPosition(built[i]), line(built)) < LDU_ROUNDING)!;
  assert.notEqual(axle, undefined, "an axle in the second actuator's input turns on a path");
  const end = t.travel![1];
  const [last, before] = [at(end).matrices, at(end - 90).matrices];
  for (const m of [last, before]) {
    const shaft = drawn(partIn(fixture.m, axle), "axle0", m[axle]);
    assert.ok(offLine(shaft.mid, line(m)) < PLAYED && Math.abs(Math.abs(shaft.axis.dot(line(m).axis)) - 1) < 1e-6, "the axle stays on the moved input's line");
  }
  assert.ok(line(last).mid.distanceTo(line(built).mid) > 1, "the housing moves");
  assert.ok(!nearMatrix(last[axle], before[axle]), "the axle turns in it");
});

test("every body plays through the poses the motion check solved", { skip: NO_GEOMETRY }, () => {
  for (const m of [slider(), steering(), corner("driven"), differential(), gearbox("low"), carriage({ racks: 1 }), armWithBar("down").m, engine(true)]) {
    const { trains, index } = motionView(m);
    const view = new ModelView(toModelJson(m));
    const { analysis, drivers } = solveMotion(view);
    const swept = drivers.filter((d) => d.train !== null);
    assert.equal(trains.length, swept.length, m.name);
    swept.forEach((d, n) => {
      const { stator } = sidesOf(analysis.mech, d);
      const [{ at, states }] = d.runs;
      states.forEach(({ moves }, k) => {
        const { moved } = trainPose(trains[n], at[k]);
        const poses = new Map(moved.flatMap((x) => x.parts.map((i) => [i, x.matrix] as const)));
        view.parts.forEach((p) => {
          for (const q of [p.position, addVec(p.position, [20, 10, 5])]) {
            const solved = movePoint(against(moves[stator], moves[analysis.mech.bodyOf(p.id)]), q);
            const played = new Vector3(...q).applyMatrix4(poses.get(index(p.id)) ?? new Matrix4());
            assert.ok(played.distanceTo(new Vector3(...solved)) < PLAYED, `${m.name}: ${p.id} (${p.part}) at ${at[k]}: ${played.toArray()}, not ${solved}`);
          }
        });
      });
    });
  }
});

test("the motion data stays small", { skip: NO_GEOMETRY }, () => {
  const { trains } = motionView(elbowGripper());
  assert.equal(trains.length, 2);
  const bytes = JSON.stringify(trains).length;
  assert.ok(bytes <= 18_000, `${bytes} bytes`);
});

test("a loop of bars comes back after its period and does not jump", { skip: NO_GEOMETRY }, () => {
  const { trains: [t], built } = motionView(slider());
  assert.deepEqual([t.travel, Math.round(t.period!)], [null, 5 * 360]);
  assert.ok(t.bodies.some((b) => b.path), "a bar moves on a path");
  const sets = motionSets(t, built.length);
  const bars = t.bodies.filter((b) => b.path).flatMap((b) => b.parts);
  const at = (position: number): Vector3[] => {
    const { matrices } = instanceMatrices(t, position, sets, built);
    return bars.map((i) => new Vector3().setFromMatrixPosition(matrices[i]));
  };
  const far = (a: Vector3[], b: Vector3[]): number => Math.max(...a.map((p, k) => p.distanceTo(b[k])));
  const [start, before, after] = [0, t.period! - 1, t.period!].map(at);
  const travels = Math.max(...[1, 2, 3, 4, 5, 6, 7].map((k) => far(start, at((t.period! * k) / 8))));
  assert.ok(travels > 20, `the bars move by ${travels} LDU`);
  assert.ok(far(start, bars.map((i) => new Vector3().setFromMatrixPosition(built[i]))) < LDU_ROUNDING);
  assert.ok(far(start, after) < 0.02 && far(before, after) < 0.1, `${far(start, after)} ${far(before, after)}`);
  assert.ok(far(at(t.period! * 2.25), at(t.period! / 4)) < 0.05, "it repeats");
});

test("paths repeat with the crank that drives them, also where a slower shaft turns beside", { skip: NO_GEOMETRY }, () => {
  const alone = motionView(slider()).trains[0];
  const { trains: [t] } = motionView(slider(false, (s) => {
    s.on("3647", [-3, -0.5, 2], "z");
    s.on("3705", [-5, -0.5, 1.5], "z");
    s.on("x187", [-5, -0.5, 2], "z");
  }));
  assert.ok(Math.abs(Math.max(...t.shafts.map((s) => s.ratio)) - 9) < 1e-3, "a 24t turns five ninths as fast as the crank");
  assert.ok(Math.abs(t.period! - 5 * 360) < 0.01 && Math.abs(alone.period! - 5 * 360) < 0.01, `${t.period} ${alone.period}`);
  assert.equal(t.at.at(-1), t.period);
  for (const { path } of t.bodies.filter((b) => b.path)) path!.frames.at(-1)!.forEach((v, k) => assert.ok(Math.abs(v - path!.frames[0][k]) < 0.02));
});

test("what rests on a cam goes up and down on its path, again with every turn of the crank", { skip: NO_GEOMETRY }, () => {
  for (const [follower, m] of [["rod", cam()], ["arm", cam({ follower: "arm" })], ["on two cams", camPair()]] as const) {
    const { trains: [t], built, index } = motionView(m);
    assert.equal(Math.round(t.period! * 1e3), 360e3, follower);
    const [led, ...others] = t.bodies.filter((b) => b.path);
    const own = index(toModelJson(m).parts.find((p) => p.label === "follower")!.id);
    assert.ok(others.length === 0 && led.parts.includes(own), follower);
    const sets = motionSets(t, built.length);
    const high = (position: number): number => -new Vector3().setFromMatrixPosition(instanceMatrices(t, position, sets, built).matrices[own]).y;
    const [low, top, back] = [0, 180, 720].map(high);
    assert.ok(Math.abs(back - low) < 0.02 && (follower === "arm" ? top - low > 30 : Math.abs(top - low - 20) < 0.1), `${follower}: ${low} ${top} ${back}`);
  }
});

test("the pick list has one group per scope in build order, adding up to every part", { skip: NO_GEOMETRY }, () => {
  const order = chassisOrder();
  const groups = gatherGroups(order.steps);
  assert.deepEqual(groups.map((g) => g.assembly).sort(), [0, 1, 2, null].sort());
  const first = groups.map((g) => order.steps.findIndex((s) => s.assembly === g.assembly && s.lines.length > 0));
  assert.deepEqual(first, [...first].sort((a, b) => a - b));
  for (const g of groups) {
    const own = order.steps.filter((s) => s.assembly === g.assembly).reduce((n, s) => n + s.own.length, 0);
    assert.equal(g.lines.reduce((n, l) => n + l.count, 0), own);
    assert.equal(new Set(g.lines.map((l) => `${l.shape}:${l.colour}`)).size, g.lines.length);
  }
  assert.equal(groups.flatMap((g) => g.lines).reduce((n, l) => n + l.count, 0), PARTS);
});

test("a tick stays with its part when a part and an assembly are added in front, and assemblies of one title have ticks of their own", () => {
  const shape = (id: string) => ({ id, body: 0, name: `Part ${id}`, chunks: [], lines: 0 });
  const step = (assembly: number | null, ...lines: [shape: number, colour: number][]) => ({ assembly, lines: lines.map(([s, colour]) => ({ shape: s, colour, count: 1 })) }) as unknown as ViewerStep;
  const keys = (ids: string[], titles: (string | null)[], steps: ViewerStep[]): string[] => {
    const data = { shapes: ids.map(shape), assemblies: titles.map((title) => ({ parts: [], title })) };
    return gatherGroups(steps).flatMap((g) => g.lines.map((l) => lineKey(data, g, l)));
  };
  const before = keys(["a", "b"], ["Gondola", "Gondola", null], [step(0, [0, 4]), step(1, [0, 4]), step(2, [0, 4]), step(null, [0, 4], [1, 0])]);
  assert.equal(new Set(before).size, 5);
  const after = keys(["new", "b", "a"], ["Tower", "Gondola", "Gondola", null], [step(0, [0, 4]), step(1, [0, 4], [2, 4]), step(2, [2, 4]), step(null, [1, 0], [2, 4])]);
  assert.deepEqual(before.filter((k) => after.includes(k)), [before[0], before[1], before[3], before[4]]);
});

const LICENCES = /\/\*\nCopyright[^]*?\*\//g; // of the embedded fonts

test("the library index links each model page relatively and loads nothing from elsewhere", () => {
  const html = libraryHtml([{ name: "a", title: "Auto <1>", functions: ["Fährt"], parts: 5, steps: 2, page: "models/a.html", picture: "models/a.png" }], "de");
  assert.match(html, /<html lang="de">/);
  assert.match(html, /<title>Unsere Modelle<\/title>/);
  assert.match(html, /href="models\/a\.html"/);
  assert.match(html, /src="models\/a\.png"/);
  assert.match(html, /Auto &lt;1&gt;/);
  assert.match(html, /5 Teile · 2 Schritte/);
  assert.doesNotMatch(html.replace(LICENCES, ""), /https?:\/\//);
  assert.doesNotMatch(html, /<script/);
});

test("the library and the viewer shell speak English when asked", () => {
  const library = libraryHtml([{ name: "a", title: "Car", functions: ["Drives"], parts: 5, steps: 2, page: "models/a.html", picture: "models/a.png" }], "en");
  assert.match(library, /<html lang="en">/);
  assert.match(library, /<title>Our models<\/title>/);
  assert.match(library, /5 parts · 2 steps/);
  const data = { id: "car", name: "Car", language: "en", colours: {}, shapes: [], instances: [], assemblies: [], steps: [], strands: [], totals: [], trains: [], heroView: null } satisfies ViewerData;
  const page = pageHtml(data, "", "", "../index.html");
  assert.match(page, /<html lang="en">/);
  for (const s of ["Collect", "Build", "Collect the parts", "Back", "Next", "All models"]) assert.ok(page.includes(`>${s}<`), s);
  assert.doesNotMatch(page, /Sammeln|Zurück/);
  const credit = (html: string): string => /<p id="credit">(.+?)<\/p>/.exec(html)![1];
  assert.match(credit(page), /^Part shapes: converted from the LDraw\.org Parts Library, CC BY 4\.0 /);
  assert.match(credit(pageHtml({ ...data, language: "de" }, "", "")), /^Teileformen: umgewandelt aus der LDraw\.org Parts Library, CC BY 4\.0 /);
});

const LOTS = parseLots(`part_id,color_id,color,name,qty,source
3713,9,Light Gray,Technic Bush,10,scan
2780,11,Black,Technic Pin with Friction Ridges,40,estimate
2780,1,White,Technic Pin with Friction Ridges,8,scan
3713,86,Light Bluish Gray,Technic Bush,5,counted
64227,0,Black,Power Functions IR Speed Remote Control,2,ordered
zz<1>,0,Black,"Mystery ""Part"" <b>",3,counted
`);

test("the inventory page lists each part type with its category, count per lot source and estimate limit", () => {
  const parts = inventoryParts(LOTS, "de");
  assert.deepEqual(parts.map((p) => [p.id, p.name, p.qty, p.sources, p.usable, p.category]), [
    ["3713", "Buchse", 15, [["scan", 10], ["counted", 5]], null, "axles"],
    ["2780", "Pin", 48, [["scan", 8], ["estimate", 40]], 38, "pins"],
    ["64227", "Geschwindigkeits-Fernbedienung", 2, [["ordered", 2]], null, "motors"],
    ["zz<1>", 'Mystery "Part" <b>', 3, [["counted", 3]], null, "other"],
  ]);
  const pictures: PartPictures = { sheets: [], cells: new Map([["3713", { sheet: 0, column: 1, row: 2 }]]), cols: 5, rows: 3, warning: null };
  const html = inventoryHtml(parts, pictures, ["parts/0.webp"], "de");
  assert.match(html, /<html lang="de">/);
  assert.match(html, /<title>Unsere Teile<\/title>/);
  assert.match(html, /68 Teile · 4 Sorten/);
  assert.match(html, /href="index\.html">Alle Modelle</);
  assert.match(html, /\.sheet-0 \{ background-image: url\("parts\/0\.webp"\); \}/);
  assert.deepEqual(html.match(/<span class="pic.*?<\/span>/g), ['<span class="pic sheet-0" style="background-position: 25% 100%"></span>']);
  assert.match(html, /<div class="ph">zz&lt;1&gt;<\/div>/);
  assert.match(html, /Mystery &quot;Part&quot; &lt;b&gt;/);
  assert.doesNotMatch(html, /<b>/);
  assert.match(html, /2780 · 8 gescannt · 40 geschätzt · 38 nutzbar/);
  assert.match(html, /64227 · bestellt</);
  assert.match(html, /data-basis="scan estimate"/);
  assert.deepEqual([...html.matchAll(/<h2>([^<]+)<\/h2>/g)].map((m) => m[1]), ["Achsen und Buchsen", "Pins und Verbinder", "Motoren und Elektrik", "Weitere Teile"]);
  assert.deepEqual([...html.matchAll(/<div id="bases"[^]*?<\/div>/g)][0][0].match(/data-value="(\w+)"/g), ['data-value="scan"', 'data-value="counted"', 'data-value="estimate"', 'data-value="ordered"']);
  assert.doesNotMatch(html.replace(LICENCES, ""), /https?:\/\//);
  assert.doesNotMatch(html, /<script src/);
  const en = inventoryHtml(inventoryParts(LOTS, "en"), pictures, [], "en");
  assert.match(en, /Power Functions IR Speed Remote Control/);
  assert.match(en, /2780 · 8 scanned · 40 estimated · 38 usable/);
  assert.match(en, />All models</);
  assert.doesNotMatch(en, /Buchse|geschätzt/);
});

test("the inventory page groups a part by what the library calls it and shows the family's name for it", () => {
  const lots = parseLots('part_id,color_id,color,name,qty,source\n3711,11,Black,Technic Link,120,set\n3585,7,Blue,"Wedge, Plate 7 x 12 Wing Right",1,set\n6641,5,Red,Technic Changeover Catch - + Opening,2,set\nown-1,5,Red,Technic Link,1,counted\n');
  assert.deepEqual(inventoryParts(lots, "en").map((p) => [p.id, p.category, p.inventoryName]), [
    ["6641", "gears", "Technic Changeover Catch - + Opening"], ["own-1", "steering", "Technic Link"], ["3711", "wheels", "Technic Link"], ["3585", "plates", "Wedge, Plate 7 x 12 Wing Right"],
  ]);
});

test("the index links the inventory page", () => {
  assert.match(libraryHtml([], "de"), /<a class="link" href="inventory\.html">Teile<\/a>/);
  assert.match(libraryHtml([], "en"), /<a class="link" href="inventory\.html">Parts<\/a>/);
});

test("the headless renderer and the viewer take their light from engine/src/render/light.ts alone, its key carried by the camera", () => {
  const source = (rel: string) => readFileSync(join(APP, rel), "utf8");
  const light = source("engine/src/render/light.ts");
  for (const [rel, importer] of [["engine/src/render/page.js", /import \{ light \} from "\/light\.js"/], ["engine/src/viewer/app/scene.ts", /import \{ light, relight \} from "\.\.\/\.\.\/render\/light\.ts"/]] as const) {
    const text = source(rel);
    assert.doesNotMatch(text, /HemisphereLight|DirectionalLight|AmbientLight|PointLight|SpotLight/, rel);
    assert.match(text, importer, rel);
  }
  assert.equal(light.match(/new DirectionalLight\(/g)?.length, 1);
  assert.match(light, /camera\.add\(key, key\.target\)/);
});

test("a model without motors has no trains", { skip: NO_GEOMETRY }, () => {
  const s = new Sketch("still");
  s.brick("3460", [0, 0], 0);
  const m = built(s, "Platte");
  assert.deepEqual(motionOf(toModelJson(m), new Map([["p0", 0]]), []), []);
});

test("every catalog part has a German name", () => {
  const missing = [...loadCatalog().values()].filter((p) => translated(p.id, p.name) === null).map((p) => p.name);
  assert.deepEqual(missing, []);
  assert.equal(translated("2730", "Technic Brick 1 x 10 with Holes"), "Lochstein 1 x 10");
  assert.equal(translated("3648", "Technic Gear 24 Tooth with 3 Axle Holes"), "Zahnrad 24 Zähne");
  assert.equal(translated("2357", "Brick 2 x 2 Corner"), "Eckstein 2 x 2");
  assert.equal(partName("3713", "Technic Bush", "de"), "Buchse");
  assert.equal(partName("3713", "Technic Bush", "en"), "Technic Bush");
  assert.equal(partName("4265c", "Technic Bush 1/2 Smooth", "en"), "Technic Half Bush");
  assert.equal(partName("43857", "Technic Liftarm Thick 1 x 2 - Axle Hole", "en"), "Technic Liftarm 1 x 2 with Axle Hole");
  assert.equal(partName("32524", "Technic Liftarm Thick 1 x 7", "en"), "Technic Liftarm 1 x 7");
});

const near = (a: Vec3, b: Vec3): void => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-3, `${a} vs ${b}`));

test("a strand stands from its step on in its scope, in world coordinates", () => {
  const m = strung(true);
  const o = buildOrder(m);
  assert.deepEqual(o.steps.map((s) => [s.text, s.assembly, s.strands]), [["Balken", null, [0]], ["Arm", 0, [1]], ["Arm anstecken", null, [0, 1, 2]]]);
  assert.deepEqual(o.strands.map((t) => t.colour), [0, 15, 1]);
  assert.deepEqual(o.steps.map((s) => s.ownStrands), [[0], [1], [2]]);
  const armBeam = m.flat().find((p) => p.key === "arm@0/p0")!;
  near(o.strands[1].points[0], worldPoint(armBeam, connectorOf(armBeam.part, "hole0").mid));
  near(o.strands[1].points[1], o.strands[2].points[1]);
  assert.equal(buildOrder(strung(false)).strands.length, 0);
});

test("a part hung on a strand is in its step and the pick list like any other", () => {
  const o = buildOrder(hanging(true));
  assert.deepEqual(o.steps.map((s) => s.own.length), [1, 3]);
  assert.equal(o.totals.reduce((n, l) => n + l.count, 0), 4);
});
