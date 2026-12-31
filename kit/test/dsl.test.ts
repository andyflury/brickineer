import { test } from "node:test";
import assert from "node:assert/strict";
import { ConnectionError, connectorOf, Model, partFor, statedOf } from "../../engine/src/dsl/model.ts";
import type { PartAt, PlacedStep, Stated } from "../../engine/src/dsl/model.ts";
import { worldPoint } from "../../engine/src/dsl/placement.ts";
import { joined, worldConnector } from "../../engine/src/dsl/seat.ts";
import { MirrorError, mirrorPart } from "../../engine/src/dsl/mirror.ts";
import { jointOf } from "../../engine/src/dsl/compat.ts";
import { toModelJson } from "../../engine/src/dsl/export.ts";
import type { PartRecord } from "../../engine/src/dsl/export.ts";
import { runChecks } from "../../engine/src/checks/run.ts";
import { built, hanging, side, sideSketch, strung } from "../../test/fixtures/models.ts";
import { toMpd } from "../../engine/src/dsl/ldraw-output.ts";
import { importDocument } from "../../engine/src/import/import.ts";
import { parseLdraw } from "../../engine/src/import/parse.ts";
import { addVec, det, frameOf, IDENTITY, length, mulMat, mulVec, rotationAbout, scaleVec, subVec, transpose } from "../../engine/src/math.ts";
import type { Mat3, Vec3 } from "../../engine/src/math.ts";
import { getPart, PartRefused, partLibrary } from "../../engine/src/catalog/load.ts";
import { direction } from "../../engine/src/catalog/connectors.ts";
import { buildTestBeam } from "../../test/fixtures/test-beam.ts";
import { NO_GEOMETRY } from "../../test/fixtures/workspace.ts";
import { Sketch, turned } from "../../engine/src/sketch/sketch.ts";

const SKIP = { skip: NO_GEOMETRY };
const near = (a: Vec3, b: Vec3, eps = 1e-6): void => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < eps, `${a} vs ${b}`));
const conn = (part: { part: ReturnType<typeof getPart> }, name: string) => part.part.connectors.find((c) => c.name === name)!;

test("directions at multiples of 7.5 degrees are stored exactly, others rounded", () => {
  assert.deepEqual(direction([0, -0.25881905, 0.96592583]), [0, -0.258819045102521, 0.965925826289068]);
  assert.deepEqual(direction([0.6000004, 0, -0.7999997]), [0.6, 0, -0.8]);
  assert.deepEqual(direction([0.99999999, 0, 0.00001]), [1, 0, 0]);
  const clip = getPart("3711").connectors.find((c) => c.name === "clip0")!;
  assert.ok(Math.abs(Math.hypot(...clip.ref) - 1) < 1e-14);
});

test("the test model closes its loop", () => {
  const m = buildTestBeam();
  assert.equal(m.connections.filter((c) => c.relation === "mate").length, 5); // one more than it takes to join its five parts
  assert.equal(m.steps.length, 3);
});

test("the test model's parts are seated", () => {
  const [beam, pinA, pinB, gear, axle] = buildTestBeam().parts;
  near(worldPoint(pinA, conn(pinA, "end0").base), worldPoint(beam, conn(beam, "hole2").base));
  near(worldPoint(pinB, conn(pinB, "end0").base), worldPoint(beam, conn(beam, "hole3").base));
  near(worldPoint(pinA, conn(pinA, "end1").mid).slice(0, 1) as Vec3, worldPoint(gear, conn(gear, "hole3").mid).slice(0, 1) as Vec3);
  near(worldPoint(axle, conn(axle, "axle0").base), worldPoint(gear, conn(gear, "axlehole2").base));
});

test("mpd output has a valid header, one STEP per step and rounded transforms", () => {
  const text = toMpd(buildTestBeam());
  const lines = text.trim().split("\n");
  assert.equal(lines[0], "0 FILE test-beam.ldr");
  assert.ok(lines.includes("0 Name: test-beam.ldr"));
  assert.equal(lines.at(-1), "0 NOFILE");
  assert.equal(lines.filter((l) => l === "0 STEP").length, 3);
  const refs = lines.filter((l) => l.startsWith("1 "));
  assert.equal(refs.length, 5);
  for (const r of refs) assert.equal(r.split(" ").length, 15);
});

test("a step's text is one line of the mpd, whatever breaks it, and the parts read back", () => {
  const s = new Sketch("t");
  s.brick("3001", [0, 0], 0);
  s.step("Take two parts:\n1 axle and\r\n1 brick");
  const text = toMpd(s.build());
  assert.ok(text.split("\n").includes("0 // Take two parts: 1 axle and 1 brick"));
  assert.equal(parseLdraw(text, "t.mpd").files.get("t.ldr")!.steps.flat().length, 1);
});

test("a submodel whose name has two spaces in a row is found by its reference", () => {
  const items = [{ model: lone(partAtOrigin("3001"), "My  arm"), placement: { rotation: IDENTITY, position: [0, 0, 0] as Vec3 } }];
  const { files } = parseLdraw(toMpd(Model.fromPlacements("t", [{ text: "z", items }])), "t.mpd");
  assert.ok(files.has(files.get("t.ldr")!.steps[0][0].file), [...files.keys()].join());
});

test("a submodel reused twice is one subfile and two instances", () => {
  // Two bricks across an upright beam, each pinned to it by its middle hole.
  const sub = sideSketch();
  const s = new Sketch("frame");
  s.beam("32524", [0, 0, 1], "+y", { axis: "z" });
  for (const y of [1, 5]) s.on("2780", [0, y, 0.5], "z");
  s.step("Balken");
  const [, right] = [1, 5].map((y) => s.place(sub, [0, y + 0.5, 0]));
  s.step("Seiten");
  s.on("2780", right.at([1, -0.5, 0.5]), "z");
  const m = built(s, "Pin");
  const text = toMpd(m);
  assert.equal(text.split("\n").filter((l) => l === "0 FILE side.ldr").length, 1);
  assert.equal(text.split("\n").filter((l) => l.startsWith("1 16 ") && l.endsWith(" side.ldr")).length, 2);
  assert.ok(text.startsWith("0 FILE frame.ldr"));
  const [left] = m.instances;
  assert.equal(left.of(left.model.parts[0]).key, "side@0/p0");
  const json = toModelJson(m);
  assert.equal(json.parts.length, 3 + 6 + 1);
  assert.ok(json.connections.some((c) => c.a.part === "side@1/p0"));
  assert.ok(json.steps.some((x) => x.submodel === "side@0" && x.text === "Pin einstecken"));
});

test("a part of a submodel lies at the placement of its instance", () => {
  const sub = new Sketch("wheel");
  sub.on("3647", [0, 0, 0], "z");
  sub.step("x");
  const s = new Sketch("t");
  s.on("3705", [0, 0, 0], "z");
  s.place(sub, [0, 0, 0.5]);
  const [wheel] = built(s).instances;
  const hub = wheel.of(wheel.model.parts[0]);
  near(worldPoint(hub, conn(hub, "axlehole0").mid), [0, 0, -10]);
});

test("a nested submodel exports a full path and a subfile", () => {
  const [inner, outer, top] = ["inner", "outer", "top"].map((name) => new Sketch(name));
  for (const s of [inner, outer, top]) s.brick("3001", [0, 0], 0);
  inner.step("a");
  outer.place(inner, [0, 1.2, 0]);
  outer.step("b");
  top.place(outer, [0, 1.2, 0]);
  const m = built(top);
  const [o] = m.instances;
  const [n] = o.model.instances;
  assert.equal(o.of(n.of(n.model.parts[0])).key, "outer@0/inner@0/p0");
  assert.equal(toMpd(m).split("\n").filter((l) => l.startsWith("0 FILE ")).length, 3);
});

test("two different submodels with one name are refused", () => {
  const items = [0, -24].map((y) => ({ model: lone(partAtOrigin("3001"), "same"), placement: { rotation: IDENTITY, position: [0, y, 0] as Vec3 } }));
  assert.throws(() => toMpd(Model.fromPlacements("t", [{ text: "z", items }])), /two different submodels/);
});

test("a mirrored sequence is a real assembly: proper rotations, reflected positions, same steps, valid connections", SKIP, () => {
  const sub = side();
  const mirror = sub.mirrored("z");
  assert.equal(mirror.parts.length, sub.parts.length);
  assert.equal(mirror.connections.length, sub.connections.length);
  assert.deepEqual(mirror.steps.map((s) => s.text), sub.steps.map((s) => s.text));
  for (const [p, q] of sub.parts.map((p, i) => [p, mirror.parts[i]])) {
    assert.ok(Math.abs(det(q.rotation) - 1) < 1e-9, `${q.part.id} is reflected`);
    const box = (x: typeof p): number => x.part.connectors.reduce((n, c) => n + worldPoint(x, c.mid)[2], 0) / x.part.connectors.length;
    assert.ok(Math.abs(box(p) + box(q)) < 1, `${p.part.id} centre z ${box(p)} against ${box(q)}`);
  }
  // The side behind an upright beam and its image in front of it, each pinned to the beam by its middle hole.
  const s = new Sketch("frame");
  s.beam("32524", [0, 0, 1], "+y", { axis: "z" });
  s.on("2780", [0, 1, 0.5], "z");
  s.on("2780", [0, 5, 1.5], "z");
  const drawn = sideSketch();
  s.place(drawn, [0, 1.5, 0]);
  s.place(drawn, [0, 5.5, 2], { mirror: "z" });
  const m = built(s, "Seiten");
  const r = runChecks(toModelJson(m));
  assert.equal(r.checks.find((c) => c.check === "connection")!.errors, 0);
  assert.equal(r.checks.find((c) => c.check === "collision")!.errors, 0);
  assert.equal(toMpd(m).split("\n").filter((l) => l.startsWith("0 FILE ")).length, 3);
});

test("mirroring resolves a handed part to its catalogued opposite", SKIP, () => {
  const m = lone(partAtOrigin("3935"));
  assert.equal(m.mirrored("x").parts[0].part.id, "3936");
  assert.ok(Math.abs(det(m.mirrored("x").parts[0].rotation) - 1) < 1e-9);
});

test("mirroring a symmetric part keeps the part id and maps a connector to its image", SKIP, () => {
  const beam = mirrorPart(getPart("32524"));
  assert.equal(beam.part.id, "32524");
  assert.ok(beam.part.connectors.some((c) => c.name === beam.connector("hole0")));
});

test("mirroring a chiral part with no opposite fails and names the part", SKIP, () => {
  const m = lone(partAtOrigin("4716"));
  assert.throws(() => m.mirrored("z"), (e: Error) => e instanceof MirrorError && /part 4716/.test(e.message) && /cannot be mirrored/.test(e.message));
});

// A tower of 12 bricks, a two-brick submodel on top, then 10 more bricks, all in one step.
function tower(stepLimit: number | null): Model {
  const cap = new Sketch("cap");
  for (const n of [0, 1]) cap.brick("3001", [0, 0], 3 * n);
  cap.step("Zwei Steine");
  const s = new Sketch("tower", { stepLimit });
  for (let n = 0; n < 12; n += 1) s.brick("3001", [0, 0], 3 * n);
  s.place(cap, [0, 12 * 1.2, 0]);
  for (let n = 14; n < 24; n += 1) s.brick("3001", [0, 0], 3 * n);
  return built(s, "Turm bauen");
}

test("a step over the model's limit splits in placement order and keeps a submodel placement whole", SKIP, () => {
  const m = tower(10);
  assert.deepEqual(m.steps.map((s) => s.text), ["Turm bauen (1/3)", "Turm bauen (2/3)", "Turm bauen (3/3)"]);
  assert.deepEqual(m.steps.map((s) => s.parts.length + s.instances.length), [7, 8, 8]);
  assert.deepEqual(m.steps.map((s) => s.instances.length), [0, 1, 0]);
  assert.deepEqual(m.steps.flatMap((s) => s.parts.map((p) => p.key)), m.parts.map((p) => p.key));
  const r = runChecks(toModelJson(m));
  assert.equal(r.checks.reduce((n, c) => n + c.errors, 0), 0);
  assert.equal(toMpd(m).split("\n").filter((l) => l === "0 STEP").length, 4);
});

test("a model without a step limit keeps each step whole", () => {
  assert.deepEqual(tower(null).steps.map((s) => s.text), ["Turm bauen"]);
});

test("strands are type 2 lines in their step, in their own file's coordinates", () => {
  const [main, arm] = toMpd(strung(true)).split("0 NOFILE").map((f) => f.trim().split("\n"));
  const lines = (f: string[]): string[] => f.filter((l) => l.startsWith("2 "));
  assert.deepEqual(lines(main), ["2 0 0 0 -60 0 0 60", "2 0 0 0 60 140 100 0", "2 1 0 0 -60 0 -20 -60", "2 1 0 -20 -60 0 200 0"]);
  assert.deepEqual(lines(arm), ["2 15 0 0 -60 0 0 60"]);
  assert.equal(main.indexOf(lines(main)[1]) + 1, main.indexOf("0 STEP"));
  assert.equal(main.indexOf(lines(main)[3]) + 1, main.lastIndexOf("0 STEP"));
  assert.equal(toMpd(strung(true)).replace(/^2 .*\n/gm, ""), toMpd(strung(false)));
});

test("a string names the part it is tied to, and model.json carries every string", SKIP, () => {
  // A string of a submodel, then one from the submodel's beam to a pin of the model.
  const arm = new Sketch("arm");
  const armBeam = arm.beam("32524", [0, 0, 3], "-z", { axis: "y" });
  arm.string([[armBeam, "hole0"], [0, 4, 0]], { to: armBeam });
  arm.step("Arm");
  const s = new Sketch("tied");
  const pin = s.on("2780", [0, 9, 0], "z");
  const placed = s.place(arm, [1, 0, 0]);
  s.string([[placed.of(armBeam), "hole6"], pin.hole("end0")], { to: pin });
  s.string([[pin, "end0"], [0, 20, 0]], { to: placed.of(armBeam) });
  const tied = built(s);
  assert.deepEqual(tied.strands.map((t) => t.to), ["p0", "arm@0/p0"]);
  assert.deepEqual(toModelJson(tied).strands.map(({ points, start, to }) => [points[0], start!.part, to]), [[[20, 0, 60], "arm@0/p0", "p0"], [[0, -180, tied.strands[1].points[0][2]], "p0", "arm@0/p0"], [[20, 0, -60], "arm@0/p0", "arm@0/p0"]]);
  assert.equal(toModelJson(strung(true)).strands.length, 3);

  const [json, bare] = [toModelJson(strung(true)), toModelJson(strung(false))];
  assert.deepEqual({ ...json, strands: [] }, bare);
  const checked = (j: typeof json) => runChecks(j).checks.map((c) => [c.check, c.findings, c.data]);
  assert.deepEqual(checked(json), checked(bare), "no check counts them");
  const bom = (runChecks(json, { only: "inventory" }).checks[0].data as { bom: { part: string; needed: number }[] }).bom;
  assert.deepEqual(bom.map((l) => [l.part, l.needed]).sort(), [["2780", 1], ["32524", 2]]);
});

test("a strand mirrors with its model", SKIP, () => {
  const s = new Sketch("t");
  s.string([[s.beam("32524", [0, 0, 3], "-z", { axis: "y" }), "hole0"], [0, 0, -2.5]]);
  const image = built(s).mirrored("z").steps[0].strands[0].points;
  near(image[0], [0, 0, 60]);
  near(image[1], [0, 0, -50]);
});

test("a part hung on a strand is held, so the connection check stays clean and nothing else changes", SKIP, () => {
  const findings = (m: Model) => Object.fromEntries(runChecks(toModelJson(m)).checks.map((c) => [c.check, c.findings]));
  const [hung, loose] = [findings(hanging(true)), findings(hanging(false))];
  assert.deepEqual(hung.connection, []);
  assert.deepEqual(loose.connection.map((f) => f.code), ["floating"]);
  for (const check of ["inventory", "collision", "kinematics", "structure"]) assert.deepEqual(hung[check], loose[check], check);
  const bom = (runChecks(toModelJson(hanging(true)), { only: "inventory" }).checks[0].data as { bom: { part: string; needed: number }[] }).bom;
  assert.deepEqual(bom.map((l) => [l.part, l.needed]).sort(), [["2780", 1], ["32524", 2], ["3700", 1]]);
  assert.deepEqual(findings(hanging(true).mirrored("x")).connection, []);
});

const partAtOrigin = (id: string, more: Partial<PartAt> = {}): PartAt => ({ part: getPart(id), rotation: IDENTITY, position: [0, 0, 0], color: 71, ...more });
const lone = (part: PartAt, name = "t"): Model => Model.fromPlacements(name, [{ text: "x", items: [part] }]);
const ramAt = (extension: number, more: Partial<PartAt> = {}): PartAt => partAtOrigin("61927c01", { part: partFor("61927c01", { extension }), ...more });

const STRING: Vec3[] = [[0, 0, -60], [0, 150, -60]];

// A motor, a beam with a string from its hole0 and a brick hung on the string's end by its hole0, in two steps.
function carried(hung: Partial<NonNullable<PartAt["hung"]>> = {}, start = { part: "p1", connector: "hole0" }, to: string | null = null): PlacedStep[] {
  const brick = getPart("3700");
  return [
    { text: "Beam", items: [partAtOrigin("99499c01", { position: [0, 0, 300], function: "Wheel", label: "motor", line: 7 }), partAtOrigin("32524", { stop: true, label: "beam", line: 8 })], strands: [{ points: STRING, color: 15, start, to }] },
    { text: "Load", items: [partAtOrigin("3700", { position: subVec(STRING[1], connectorOf(brick, "hole0").mid), hung: { connector: "hole0", from: { part: "p1", connector: "hole0" }, grams: 50, ...hung } })] },
  ];
}

test("a model from placements carries strings, a hung part with its load, end stops, functions, labels and lines", () => {
  const m = Model.fromPlacements("carried", carried());
  assert.deepEqual(m.parts.map((p) => [p.key, p.stop, p.function, p.label, p.line]), [["p0", undefined, "Wheel", "motor", 7], ["p1", true, undefined, "beam", 8], ["p2", undefined, undefined, undefined, undefined]]);
  assert.deepEqual(m.steps.map((s) => s.strands), [[{ points: STRING, color: 15, start: { part: "p1", connector: "hole0" }, to: null }], []]);
  assert.deepEqual(m.strands, m.steps[0].strands);
  assert.deepEqual(m.connections, [{ a: { part: "p2", connector: "hole0" }, b: { part: "p1", connector: "hole0" }, relation: "hung", grams: 50 }]);
  assert.deepEqual(m.faults, []);
  const json = toModelJson(m);
  assert.deepEqual(json.parts.map(({ stop, function: drives, label, line }) => ({ stop, drives, label, line })), [
    { stop: undefined, drives: "Wheel", label: "motor", line: 7 }, { stop: true, drives: undefined, label: "beam", line: 8 }, { stop: undefined, drives: undefined, label: undefined, line: undefined },
  ]);
  assert.ok(!("label" in json.parts[2]) && !("line" in json.parts[2]));
  assert.deepEqual(json.connections, m.connections);
  assert.deepEqual(toMpd(m).split("\n").filter((l) => l.startsWith("2 ")), ["2 15 0 0 -60 0 150 -60"]);
  const outer = Model.fromPlacements("outer", [{ text: "Place", items: [{ model: m, placement: { rotation: IDENTITY, position: [100, 0, 0] }, label: "left", line: 12 }] }]);
  assert.deepEqual(outer.instances.map((i) => [i.name, i.label, i.line]), [["carried@0", "left", 12]]);
  assert.deepEqual(toModelJson(outer).parts.map((p) => [p.id, p.label, p.line]), [["carried@0/p0", "motor", 7], ["carried@0/p1", "beam", 8], ["carried@0/p2", undefined, undefined]]);
});

test("a hung part or a string that names a part that is not there is refused", () => {
  const refused = (steps: PlacedStep[], message: RegExp): void => assert.throws(() => Model.fromPlacements("carried", steps), (e: Error) => e instanceof ConnectionError && message.test(e.message));
  refused(carried({ from: { part: "p9", connector: "hole0" } }), /carried has no part p9/);
  refused(carried({ from: { part: "p1", connector: "hole9" } }), /32524 has no connector hole9/);
  refused(carried({ connector: "hole9" }), /3700 has no connector hole9/);
  refused(carried({}, { part: "side@0/p1", connector: "hole0" }), /carried has no part side@0\/p1/);
  refused(carried({}, { part: "p1", connector: "nope" }), /32524 has no connector nope/);
  refused(carried({}, undefined, "p9"), /carried has no part p9/);
});

test("a submodel's connections are its own, and the model's are those between its parts", () => {
  const plate = partAtOrigin("3020");
  const pair = Model.fromPlacements("pair", [{ text: "Two plates", items: [plate, { ...plate, position: [0, -8, 0] }] }]);
  assert.equal(pair.connections.length, 8);
  assert.ok(pair.connections.every((c) => c.a.part === "p1" && c.b.part === "p0"));
  const placement = (y: number) => ({ rotation: IDENTITY, position: [0, y, 0] as Vec3 });
  const m = Model.fromPlacements("stack", [{ text: "Lower", items: [plate, { model: pair, placement: placement(-8) }] }, { text: "Upper", items: [{ model: pair, placement: placement(-24) }] }]);
  const between = m.connections.map((c) => `${c.a.part} on ${c.b.part}`);
  assert.deepEqual([...new Set(between)].sort(), ["p0 on pair@0/p0", "pair@1/p0 on pair@0/p1"]);
  assert.equal(m.connections.length, 16);
  const flat = m.flatConnections();
  assert.equal(flat.length, 16 + 2 * 8);
  for (const name of ["pair@0", "pair@1"]) assert.equal(flat.filter((c) => c.a.part === `${name}/p1` && c.b.part === `${name}/p0`).length, 8, name);
  assert.equal(new Set(flat.map((c) => JSON.stringify([c.a, c.b]))).size, flat.length, "no connection twice");
});

test("a mirrored model keeps labels, end stops, strings and a hung load, and its connections are found on the image", SKIP, () => {
  const plate = partAtOrigin("3020", { stop: true, label: "plate", line: 3 });
  const pair = Model.fromPlacements("pair", [{ text: "Two plates", items: [plate, { ...plate, position: [0, -8, 0] }] }]);
  const start = { part: "pair@0/p1", connector: getPart("3020").connectors.find((c) => c.type === "stud")!.name };
  const m = Model.fromPlacements("load", [
    { text: "Plates", items: [{ model: pair, placement: { rotation: IDENTITY, position: [10, 0, 0] }, label: "pair", line: 4 }], strands: [{ points: [[10, 0, 0], [30, 90, 0]], color: 1, start, to: "pair@0/p0" }] },
    { text: "Load", items: [partAtOrigin("3700", { position: [30, 100, 0], hung: { connector: "hole0", from: start, grams: 20 } })] },
  ]);
  const image = m.mirrored("x");
  assert.deepEqual(image.flat().map((p) => [p.key, p.part.id, p.stop, p.label, p.line]), [["p0", "3700", undefined, undefined, undefined], ["pair-mirror@0/p0", "3020", true, "plate", 3], ["pair-mirror@0/p1", "3020", true, "plate", 3]]);
  assert.deepEqual(image.instances.map((i) => [i.label, i.line]), [["pair", 4]]);
  assert.deepEqual(image.steps.map((s) => s.strands.map((t) => t.points)), [[[[-10, 0, 0], [-30, 90, 0]]], []]);
  assert.equal(image.strands[0].to, "pair-mirror@0/p0");
  assert.equal(image.instances[0].model.connections.length, pair.connections.length);
  const [hung] = image.connections;
  assert.deepEqual([image.connections.length, hung.a, hung.b, hung.relation, hung.grams], [1, { part: "p0", connector: "hole0" }, image.strands[0].start, "hung", 20]);
  const mid = (model: Model, e: { part: string; connector: string }): Vec3 => {
    const p = model.flat().find((x) => x.key === e.part)!;
    return worldPoint(p, connectorOf(p.part, e.connector).mid);
  };
  const [x, y, z] = mid(m, start);
  near(mid(image, hung.b), [-x, y, z]);
});

test("everything a model states of a part stands in its record, in its place in another model and in its mirror image, and a mark that is false does not", SKIP, () => {
  const stated = { own: true, stop: true, function: "Pawl", works: { as: "pawl", on: "p0", free: [0, 0, 1] }, chosen: ["hole0", "hole4"], label: "pawl", line: 5, cover: true } satisfies Stated;
  const m = Model.fromPlacements("stated", [{ text: "Two beams", items: [partAtOrigin("32523", { own: false, stop: false, function: "" }), partAtOrigin("32524", { position: [0, 0, 40], ...stated })] }]);
  assert.deepEqual(m.parts.map(statedOf), [{ function: "" }, stated]);
  const recorded = ({ id, part, color, rotation, position, ...rest }: PartRecord): object => rest;
  assert.deepEqual(toModelJson(m).parts.map(recorded), [{ function: "" }, stated]);
  const outer = Model.fromPlacements("outer", [{ text: "Place", items: [{ model: m, placement: { rotation: IDENTITY, position: [0, 0, 0] } }] }]);
  assert.deepEqual(toModelJson(outer).parts.map(recorded), [{ function: "" }, { ...stated, works: { ...stated.works, on: "stated@0/p0" } }]);
  const [plain, image] = toModelJson(m.mirrored("x")).parts.map(recorded) as Stated[];
  assert.deepEqual(plain, { function: "" });
  assert.deepEqual({ ...image, works: { ...image.works, free: null }, chosen: null }, { ...stated, works: { ...stated.works, free: null }, chosen: null });
  assert.deepEqual([image.works!.free.map(Math.abs), image.chosen!.length], [[0, 0, 1], 2]);
});

test("a split part is written as its pieces", () => {
  const lines = toMpd(lone(ramAt(100, { color: 0 }))).split("\n").filter((l) => l.startsWith("1 "));
  assert.deepEqual(lines, [
    "1 25 0 0 0 0 1 0 -1 0 0 0 0 1 47157.dat",
    "1 0 0 0 0 1 0 0 0 1 0 0 0 1 62271c01.dat",
    "1 72 0 0 270 1 0 0 0 1 0 0 0 1 62274c01.dat",
  ]);
});

test("an actuator placed at an extension has its end pin holes that far apart", () => {
  for (const [e, want] of [[0, 200.998], [40, 240.832], [100, 300.666]]) {
    const [a] = lone(ramAt(e)).parts;
    const at = (name: string): Vec3 => worldPoint(a, a.part.connectors.find((c) => c.name === name)!.mid);
    const d = length(subVec(at("hole0"), at("hole1")));
    assert.ok(Math.abs(d - Math.hypot(20, 200 + e)) < 1e-6, `extension ${e}: ${d}`);
    assert.ok(Math.abs(d - want) < 1e-3, `extension ${e}: ${d}`);
  }
});

// The joints of two parts by the connectors they are on, with the kind of each.
const jointsOf = (a: PartAt, b: PartAt): string[] => {
  const m = Model.fromPlacements("pair", [{ text: "x", items: [a, b] }]);
  return toModelJson(m).joints.map(({ connection, kind }) => `${kind} ${[m.connections[connection].a, m.connections[connection].b].map((e) => `${e.part}.${e.connector}`).join(" ")}`);
};

test("a ball is found in its socket at any angle, and 0.6 LDU off it is not", () => {
  const link = partAtOrigin("2739b");
  // The pin with its ball's middle so far from the middle of the link's first socket, along the socket's axis.
  const pinned = (degrees: number, off: number): PartAt => {
    const rotation = mulMat(rotationAbout([1, 0, 0], degrees), rotationAbout([0, 0, 1], 90));
    return partAtOrigin("6628", { rotation, position: subVec([0, off, 0], mulVec(rotation, connectorOf(getPart("6628"), "towball0").mid)) });
  };
  for (const degrees of [0, 20, 40]) {
    assert.deepEqual(jointsOf(link, pinned(degrees, 0)), ["ball p1.towball0 p0.towsocket0"], `${degrees} degrees`);
    assert.deepEqual(jointsOf(link, pinned(degrees, 0.4)), ["ball p1.towball0 p0.towsocket0"], `${degrees} degrees, 0.4 off`);
    assert.deepEqual(jointsOf(link, pinned(degrees, 0.6)), [], `${degrees} degrees, 0.6 off`);
  }
  const findings = (off: number) => runChecks(toModelJson(Model.fromPlacements("pair", [{ text: "x", items: [link, pinned(20, off)] }])), { only: "connection" }).checks[0].findings;
  assert.deepEqual(findings(0), []);
  assert.deepEqual(findings(0.6).map((f) => f.code), ["floating"]);
  assert.match(findings(0.6)[0].fix, /^Move it by \(0, 0\.03, 0\) studs: that seats towball0 of p1 \(6628\) in towsocket0 of p0 \(2739b\)\.$/);
});

test("a constant-velocity joint, a wheel bearing, a differential's spindle and a driving ring are found from where the parts stand", () => {
  const bent = rotationAbout([0, 1, 0], 20);
  const cup = partAtOrigin("92909");
  assert.deepEqual(jointsOf(cup, partAtOrigin("32494", { rotation: bent, position: [0, 0, 30] })), ["cv p1.cvball0 p0.cvcup0"]);
  const [small, socket] = [connectorOf(getPart("32494"), "cvball0"), connectorOf(getPart("92909"), "cvcup0")];
  assert.deepEqual([jointOf(small, socket), jointOf(small, { ...socket, group: "cv8" })], ["cv", null], "a ball fits the cup of its own size");
  for (const bearing of ["11949", "23801"]) assert.deepEqual(jointsOf(partAtOrigin(bearing), partAtOrigin("92909", { position: [0, 0, -30] })), ["rotary p1.cyl0 p0.cyl0"], bearing);
  const onSpindle = rotationAbout([1, 0, 0], -90);
  const planet = partAtOrigin("6589", { rotation: onSpindle, position: subVec([0, -15, 0], mulVec(onSpindle, connectorOf(getPart("6589"), "axlehole0").mid)) });
  assert.deepEqual(jointsOf(partAtOrigin("62821b"), planet), ["rotary p1.axlehole0 p0.spindle0"]);
  for (const slid of [-10, 0, 10]) assert.deepEqual(jointsOf(partAtOrigin("6538b"), partAtOrigin("6539", { position: [0, 0, slid] })), ["spline p1.cyl0 p0.cyl0"], `slid by ${slid}`);
});

test("every joined pair is found, also at the far end of a long axle that leans in its hole by less than counts", () => {
  const [axle, bush] = [getPart("3708"), getPart("3713")];
  const [rod, bore] = [axle.connectors[0], bush.connectors[0]];
  const along = mulMat(frameOf(rod.axis, rod.ref), transpose(frameOf(bore.axis, bore.ref)));
  let seen = 0;
  for (const lean of [0, 0.99]) for (let far = -120; far <= 120; far += 5) for (const z of [0, 1.1, 38.9]) for (const off of [-0.45, 0, 0.45]) {
    const turn = rotationAbout([0, 1, 0], lean); // about the axle's middle, by which the bore's line runs at `off`
    const items = [
      { part: axle, color: 0, rotation: IDENTITY, position: [0, 0, z] as Vec3 },
      { part: bush, color: 0, rotation: mulMat(turn, along), position: addVec([0, 0, z + off], mulVec(turn, scaleVec(rod.axis, far))) },
    ];
    for (const parts of [items, items.toReversed()]) {
      const [first, second] = parts.map((p) => worldConnector(p, p.part.connectors[0]));
      const found = Model.fromPlacements("leaning", [{ text: "", items: parts }]).connections;
      assert.equal(found.length, joined(second, first) ? 1 : 0, `${far} LDU along, ${lean} degrees, ${off} off, at ${z}`);
      seen += found.length;
    }
  }
  assert.ok(seen > 0);
});

test("a hub sits in its bearing one way round only", () => {
  const turnedRound = rotationAbout([0, 1, 0], 180);
  const hub = (z: number, rotation: Mat3): PartAt => partAtOrigin("92909", { rotation, position: [0, 0, z] });
  const joints = (z: number, rotation: Mat3): string[] => jointsOf(partAtOrigin("23801"), hub(z, rotation));
  assert.deepEqual(joints(-30, IDENTITY), ["rotary p1.cyl0 p0.cyl0"]);
  const all = Array.from({ length: 121 }, (_, n) => n - 60);
  assert.deepEqual(all.filter((z) => joints(z, turnedRound).length > 0), []);
  // A driving ring is the same both ways round, and shares a group with its joiner.
  assert.deepEqual(jointsOf(partAtOrigin("6538b"), partAtOrigin("6539", { rotation: turnedRound })), ["spline p1.cyl0 p0.cyl0"]);
});

test("a shock absorber at rest is one line of the .mpd and comes back from it, a pressed one is its pieces", () => {
  const shock = (options: { extension?: number }): string => toMpd(Model.fromPlacements("shock", [{ text: "Step 1", items: [partAtOrigin("731c05", { part: partFor("731c05", options) })] }]));
  const lines = (text: string): string[] => text.split("\n").filter((l) => l.startsWith("1 "));
  const rest = shock({});
  assert.deepEqual(lines(rest), ["1 71 0 0 0 1 0 0 0 1 0 0 0 1 73129.dat"]);
  const { model } = importDocument(parseLdraw(rest, "shock.mpd"), { language: "en" });
  assert.deepEqual(model.parts.map((p) => [p.part.id, p.part.slide!.at]), [["731c05", 15]]);
  assert.equal(toMpd(model), rest);
  assert.deepEqual(lines(shock({ extension: 5 })).map((l) => l.split(" ").at(-1)), ["4255.dat", "70038.dat", "4254.dat"]);
});

test("a guided part stands where it is put and is not floating", SKIP, () => {
  const guided = (guide: boolean): Model => {
    const rail = new Sketch("rail");
    const beam = rail.beam("32524", [0, 0, 0], "+x");
    rail.step("Rail");
    const s = new Sketch("guided");
    const by = s.place(rail, [0, 0, 0]).of(beam);
    s.at([0, 0, 0], { turn: 30 }, () => s.part("87761", { hole0: [0, 1, 0], hole1: [6, 1, 0] }, { up: "+y", ...(guide ? { guide: { by, along: "+x" } } : {}) }));
    return built(s);
  };
  const floating = (m: Model): number => runChecks(toModelJson(m), { only: "connection" }).checks[0].errors;
  const m = guided(true);
  assert.deepEqual([floating(m), floating(guided(false))], [0, 1]);
  assert.equal(toMpd(m), toMpd(guided(false)), "it stands where it stood");
  // The one connection that guides, by its parts, and its direction in the model.
  const along = (x: Model): { between: string[]; way: Vec3 } => {
    const [c, ...others] = x.connections.filter((e) => e.relation === "guide");
    assert.equal(others.length, 0);
    return { between: [c.a.part, c.b.part], way: mulVec(x.parts[0].rotation, c.slide!) };
  };
  const [x, , z] = turned([1, 0, 0], [0, 0, 0], "y", 30);
  const [own, image] = [along(m), along(m.mirrored("x"))];
  assert.deepEqual([own.between, image.between], [["p0", "rail@0/p0"], ["p0", "rail-mirror@0/p0"]]);
  near(own.way, [x, 0, -z]);
  near(image.way, [-x, 0, -z]);
  assert.throws(() => lone(partAtOrigin("87761", { guide: { by: "p7", slide: [1, 0, 0] } })), (e: Error) => e instanceof ConnectionError && /t has no part p7/.test(e.message));
});

test("an actuator's .mpd lines at its two ends are the lines of 61927-f1 and 61927-f2", SKIP, () => {
  const parse = (line: string): { colour: number; rotation: Mat3; position: Vec3; file: string } => {
    const t = line.trim().split(/\s+/);
    const n = t.slice(1, 14).map(Number);
    return { colour: n[0], position: [n[1], n[2], n[3]], rotation: n.slice(4, 13) as Mat3, file: t[14].toLowerCase() };
  };
  for (const [e, file] of [[0, "61927-f1"], [100, "61927-f2"]] as const) {
    const m = lone(ramAt(e, { color: 0, rotation: rotationAbout([1, 0, 0], 90), position: [10, 20, 30] }));
    const [a] = m.parts;
    const written = toMpd(m).split("\n").filter((l) => l.startsWith("1 ") && l.includes("6227") || l.startsWith("1 ") && l.includes("47157")).map(parse);
    const source = partLibrary().lines(`${file}.dat`)!.filter((l) => l.trim().startsWith("1 ")).map(parse);
    assert.equal(written.length, source.length);
    source.forEach((s, i) => {
      const w = written[i];
      assert.equal(w.file, s.file);
      assert.equal(w.colour, s.colour === 16 ? 0 : s.colour);
      const rotation = mulMat(a.rotation, s.rotation);
      const position = worldPoint(a, s.position);
      rotation.forEach((v, k) => assert.ok(Math.abs(v - w.rotation[k]) < 1e-3, `${file} ${s.file} rotation`));
      position.forEach((v, k) => assert.ok(Math.abs(v - w.position[k]) < 1e-2, `${file} ${s.file} position ${w.position} against ${position}`));
    });
  }
});

test("a sliding part needs its extension and refuses one out of range; a rigid part refuses one", () => {
  assert.throws(() => partFor("61927c01", {}), (e: Error) => e instanceof ConnectionError && /61927c01 slides: give its extension, 0 to 100 LDU/.test(e.message));
  assert.throws(() => partFor("61927c01", { extension: 101 }), (e: Error) => e instanceof PartRefused && /extension 101 is outside 0 to 100 LDU/.test(e.message));
  assert.throws(() => partFor("61927c01", { extension: -1 }), (e: Error) => e instanceof PartRefused && /outside 0 to 100/.test(e.message));
  assert.throws(() => partFor("32524", { extension: 10 }), (e: Error) => e instanceof PartRefused && /32524 does not slide/.test(e.message));
});

test("a mirrored actuator keeps its extension", SKIP, () => {
  const m = lone(ramAt(30));
  const [a] = m.parts;
  const image = m.mirrored("x").parts[0];
  assert.equal(image.part.id, "61927c01");
  assert.equal(image.part.slide!.at, 30);
  const s: Mat3 = [-1, 0, 0, 0, 1, 0, 0, 0, 1];
  const mid = (p: typeof a, name: string): Vec3 => worldPoint(p, p.part.connectors.find((c) => c.name === name)!.mid);
  for (const name of ["hole0", "hole1"]) assert.ok(length(subVec(mid(image, name), mulVec(s, mid(a, name)))) < 1e-6, name);
});

test("a universal joint placed bent turns its far axle hole about the cross's centre", () => {
  const [straight] = lone(partAtOrigin("9244c01")).parts;
  const m = lone(partAtOrigin("9244c01", { part: partFor("9244c01", { bend: [20, 0] }), color: 0 }));
  const [j] = m.parts;
  const turn = rotationAbout([1, 0, 0], 20);
  const conn = (p: typeof j, name: string) => p.part.connectors.find((c) => c.name === name)!;
  const near = (a: Vec3, b: Vec3, what: string): void => assert.ok(length(subVec(a, b)) < 1e-9, `${what}: ${a} against ${b}`);
  near(mulVec(j.rotation, conn(j, "axlehole1").axis), mulVec(turn, conn(straight, "axlehole1").axis), "axlehole1 axis");
  near(worldPoint(j, conn(j, "axlehole1").mid), mulVec(turn, worldPoint(straight, conn(straight, "axlehole1").mid)), "axlehole1 middle");
  for (const name of ["axlehole0", "clip0"]) {
    near(conn(j, name).mid, conn(straight, name).mid, name);
    near(conn(j, name).axis, conn(straight, name).axis, name);
  }
  assert.deepEqual(j.part.bodies![0], straight.part.bodies![0]);
  assert.deepEqual(j.part.bend, [20, 0]);
  const yoke = toMpd(m).split("\n").filter((l) => l.startsWith("1 ")).at(-1)!.trim().split(/\s+/);
  assert.equal(yoke[14], "3712.dat");
  const position = mulVec(turn, [0, 0, 30]);
  yoke.slice(2, 5).map(Number).forEach((v, k) => assert.ok(Math.abs(v - position[k]) < 1e-3, `far yoke position ${yoke.slice(2, 5)}`));
  yoke.slice(5, 14).map(Number).forEach((v, k) => assert.ok(Math.abs(v - turn[k]) < 1e-3, `far yoke rotation ${yoke.slice(5, 14)}`));
});

test("a bend is refused on a part that does not bend and on a mirrored joint", () => {
  assert.throws(() => partFor("32524", { bend: [10, 0] }), (e: Error) => e instanceof PartRefused && /32524 does not bend/.test(e.message));
  const m = lone(partAtOrigin("9244c01", { part: partFor("9244c01", { bend: [10, 0] }) }));
  assert.throws(() => m.mirrored("x"), (e: Error) => e instanceof ConnectionError && /9244c01 p0 is bent/.test(e.message));
});

test("a part at a bend of 0 is mirrored, and the image of a part carries no bend of the first that asked for it", SKIP, () => {
  assert.equal(mirrorPart(partFor("62520c01", { bend: [20, 0] })).part.bend, undefined);
  for (const id of ["62520c01", "48452cx1"]) assert.deepEqual(lone(partAtOrigin(id, { part: partFor(id, { bend: [0, 0] }) })).mirrored("x").parts.map((p) => [p.part.id, p.part.bend]), [[id, undefined]]);
});

test("a submodel keeps its title, also mirrored", SKIP, () => {
  const titled = (title?: string): Model => Model.fromPlacements("arm", [{ text: "arm", items: [partAtOrigin("32524")] }], title === undefined ? {} : { title });
  assert.equal(titled("Arm").title, "Arm");
  assert.equal(titled().title, null);
  assert.equal(titled("Arm").mirrored("z").title, "Arm");
  assert.equal(titled().mirrored("z").title, null);
  assert.equal(toMpd(titled("Arm")), toMpd(titled()));
});

test("a model that may buy may still do so as its mirror image", SKIP, () => {
  for (const buy of [true, false]) assert.equal(Model.fromPlacements("arm", [{ text: "arm", items: [partAtOrigin("32524")] }], { buy }).mirrored("z").buy, buy);
});

test("a motor carries the function it drives into model.json, and so does a part a hand turns", SKIP, () => {
  const drive = (motor: Partial<PartAt>, crank: Partial<PartAt> = {}): Model => Model.fromPlacements("drive", [{ text: "drive", items: [partAtOrigin("99499c01", motor), partAtOrigin("6632", crank), partAtOrigin("32524")] }]);
  const m = drive({ function: "Rad" }, { function: "Tor" });
  assert.deepEqual(m.parts.map((p) => p.function), ["Rad", "Tor", undefined]);
  assert.deepEqual(toModelJson(m).parts.map((p) => p.function), ["Rad", "Tor", undefined]);
  assert.ok(!("function" in toModelJson(m).parts[2]));
  assert.deepEqual(m.mirrored("z").parts.map((p) => p.function), ["Rad", "Tor", undefined]);
  assert.equal(toMpd(m), toMpd(drive({})));
});
