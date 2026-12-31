import { test } from "node:test";
import assert from "node:assert/strict";
import { pullOn } from "../../engine/src/checks/loads.ts";
import { solveMotion } from "../../engine/src/checks/mechanism/sweep.ts";
import type { Finding } from "../../engine/src/checks/report.ts";
import { runChecks } from "../../engine/src/checks/run.ts";
import { shortReport } from "../../engine/src/checks/short.ts";
import { ModelView } from "../../engine/src/checks/view.ts";
import type { PartView } from "../../engine/src/checks/view.ts";
import { toModelJson } from "../../engine/src/dsl/export.ts";
import type { Model } from "../../engine/src/dsl/model.ts";
import type { Point, Sketch } from "../../engine/src/sketch/sketch.ts";
import { car } from "../../test/fixtures/rigs/car.ts";
import { sprungAxle } from "../../test/fixtures/rigs/sprung-axle.ts";
import { wheelDrive } from "../../test/fixtures/rigs/wheel-drive.ts";
import { NO_GEOMETRY } from "../../test/fixtures/workspace.ts";

// What the kinematics check says of the loads and of the frame.
function said(view: ModelView): { loads: Finding[]; low: Finding[] } {
  const [{ findings }] = runChecks(view.json, { only: "kinematics", builds: [view] }).checks;
  return { loads: findings.filter((x) => x.code === "drive-load" || x.code === "shaft-load"), low: findings.filter((x) => x.code === "low-frame") };
}

const viewOf = (m: Model): ModelView => new ModelView(toModelJson(m));
const codes = (list: Finding[]): string[][] => list.map((x) => [x.severity, x.code]);
const SKIP = { skip: NO_GEOMETRY };

test("a vehicle whose drive can break is warned with the part, the load and what is assumed", SKIP, () => {
  const view = viewOf(car());
  const { loads, low } = said(view);
  assert.deepEqual(codes(loads), [["warning", "drive-load"], ["info", "shaft-load"]]);
  const [warned, servo] = loads;
  const motor = view.parts.find((p) => p.part === "58121c01")!.id;
  const axle = view.parts.find((p) => p.label === "output shaft")!.id;
  assert.match(warned.message, new RegExp(`^if what ${motor} \\(58121c01\\) "Drive" turns is held fast, ${axle} \\(3705\\) takes up to 67 N·cm without friction, 5[1-3] while the tyres skid; an axle twists for good from about 50\\. Assumed: stall torque 40 N·cm, the higher published; grip 1\\.38, the highest measured, as 86652c01 is untested; all 1[67]\\d\\d g on the driven wheels\\.$`));
  assert.equal(warned.fix, "Take motor 99499c01 instead, which puts 37 N·cm there, or never block both driven wheels, and build a lighter body or take smaller wheels.");
  assert.match(servo.message, /"Steering"/);

  // Either universal joint takes half of what the differential does: 47 N·cm of the 40.
  const { analysis, drivers } = solveMotion(view);
  const pull = pullOn(drivers.find((d) => d.id === motor)!.train!, analysis);
  const joints = view.parts.filter((p) => p.part === "62520c01");
  assert.deepEqual(joints.map((p) => pull.get(p.id)?.toFixed(3)), Array(4).fill("1.167"));

  // Its frame stands 16.0 mm over the ground, and its wheels rise 7.8 mm.
  assert.deepEqual(low, []);
});

// Two wheels as their tyres were measured or not, with the radius in cm.
const [TESTED, UNTESTED] = [{ wheel: "56145c01", grip: 1.19, says: "grip 1.19 of 56145c01", radius: 2.16 }, { wheel: "86652c01", grip: 1.38, says: "grip 1.38, the highest measured, as 86652c01 is untested", radius: 3.132 }];
// What the axle of the one wheel takes while its tyre skids is the weight times the grip times the radius.
function skids(message: string, { grip, says, radius }: typeof TESTED): void {
  const [, takes, grams] = /, (\d+) while the tyres skid.*; all (\d+) g on the driven wheels\.$/.exec(message)!.map(Number);
  assert.ok(message.includes(`; ${says}; `), message);
  assert.ok(Math.abs(takes - (grams / 1000) * 9.81 * grip * radius) <= 1, message);
}

test("the grip of a tested tyre is taken by its part", SKIP, () => {
  for (const tyre of [TESTED, UNTESTED]) skids(said(viewOf(wheelDrive("58121c01", ["x187"], tyre.wheel))).loads[0].message, tyre);
});

// Another L-motor beside that of wheelDrive, with 8 on 24 teeth, which mesh the 24 of the first.
function secondMotor(s: Sketch): void {
  for (const x of [-2, 0]) s.on("2780", [x, 1.5, 0.5], "z");
  s.on("99499c01", [-1, 1.5, 1], "z", { up: "+y", front: "-z" });
  s.on("3705", [-1, 1.5, 0], "z");
  s.on("3647", [-1, 1.5, -1], "z");
  s.on("3705", [-1, -0.5, -1], "z");
  s.on("x187", [-1, -0.5, -1], "z");
}

test("a second motor on the wheel's axle adds to its load and nothing to what it takes while the tyre skids", SKIP, () => {
  const { loads } = said(viewOf(wheelDrive("99499c01", ["x187"], TESTED.wheel, secondMotor)));
  assert.deepEqual(codes(loads), Array(2).fill(["warning", "drive-load"]));
  for (const { message, fix } of loads) {
    assert.match(message, / takes up to 132 N·cm without friction, the sum of what p\d+ \(99499c01\) and p\d+ \(99499c01\) put on it, .*\. Assumed: stall torque 22 and 22 N·cm, the higher published; /);
    assert.equal(fix, "Reduce nearer to the wheels, or never block both driven wheels.");
    skids(message, TESTED);
  }
});

test("the longest line on the load of a vehicle fits the short report whole", SKIP, () => {
  // Two motors, a universal joint nobody measured on the axle and a tyre nobody tested, with names as long as those of a submodel.
  const json = toModelJson(wheelDrive("99499c01", ["x187"], UNTESTED.wheel, (s) => {
    secondMotor(s);
    s.on("9244c01", [2, -0.5, 1.5], "z");
  }));
  for (const p of json.parts) p.label = `chassis@0/${p.part === "99499c01" ? "rear motor" : "drive shaft"}`;
  for (const p of json.parts) if (p.part === "99499c01") p.function = "Drive the rear wheels";
  const lines = shortReport([runChecks(json, { only: "kinematics" })], [json], "report.json").split("\n").filter((l) => / while the tyres skid/.test(l));
  assert.equal(lines.length, 2);
  for (const l of lines) {
    assert.match(l, / and what it stands is not measured: .* Assumed: .* as 86652c01 is untested; all \d+ g on the driven wheels\./);
    assert.ok(!l.includes("..."), l);  }
});

test("where the motor stalls before the tyres skid, the load names no other figure", SKIP, () => {
  // Eight battery boxes over the wheel, 1.5 kg, which lets the tyre pass on more than the 66 N·cm of the motor.
  const [{ message, fix }] = said(viewOf(wheelDrive("99499c01", ["x187"], UNTESTED.wheel, (s) => {
    for (let n = 0; n < 8; n += 1) s.part("58119c01", { stud0: [0, 20 + 5 * n, 0] });
  }))).loads;
  assert.match(message, / takes up to 66 N·cm without friction, and the motor stalls before the tyres skid; an axle twists for good from about 50\. Assumed: /);
  assert.equal(fix, "Take motor 58120c01 instead, which puts 45 N·cm there, or never block both driven wheels, and build a lighter body or take smaller wheels.");
});

// The drive of wheelDrive with the sprocket `drives` in place of the wheel and a tread 57518 from it to an idler 57519 9 studs on, in the other end of the frame.
const trackDrive = (motor: string, gears: [string] | [string, string], more: (s: Sketch) => void = () => {}, drives = "57519"): ModelView => viewOf(wheelDrive(motor, gears, null, (s) => {
  const rear = gears.length === 1 ? 2 : -2;
  const [from, to] = [rear, rear - 9 * Math.sign(rear)].map((x): Point => [x, -0.5, -4]);
  s.on("3706", [to[0], -0.5, -2.5], "z", { label: "idler axle" });
  s.on(drives, from, "z", { label: "sprocket" });
  s.on("57519", to, "z", { label: "idler" });
  s.tread([drives, from], to, { label: "tread" });
  more(s);
}));

test("a track whose drive can break is warned with the part, the load and what its links hold", SKIP, () => {
  // An M-motor through 8 on 40 teeth, under 20 battery boxes.
  const boxes = (count: number) => (s: Sketch): void => {
    for (let n = 0; n < count; n += 1) s.part("58119c01", { stud0: [0, 20 + 5 * n, 0] });
  };
  const view = trackDrive("58120c01", ["x187", "3649"], boxes(20));
  const { loads } = said(view);
  assert.deepEqual(codes(loads), [["warning", "drive-load"]]);
  const [{ message, fix }] = loads;
  const [motor, axle] = [(p: PartView) => p.part === "58120c01", (p: PartView) => p.label === "wheel axle"].map((is) => view.parts.find(is)!.id);
  const [, takes, grams] = new RegExp(`^if what ${motor} \\(58120c01\\) turns is held fast, ${axle} \\(3706\\) takes up to 75 N·cm without friction, (\\d+) while the track slips; an axle twists for good from about 50\\. Assumed: stall torque 15 N·cm, the higher published; grip 0\\.25 of tread 57518; all (\\d+) g on the track\\.$`).exec(message)?.map(Number) ?? assert.fail(message);
  // The weight times the grip times the radius of the bars on the sprocket, 2.427 studs.
  assert.ok(Math.abs(takes - (grams / 1000) * 9.81 * 0.25 * 2.427 * 0.8) <= 1, message);
  assert.equal(fix, "Reduce nearer to the sprockets, or never block the track.");

  // Lifted off the ground by a stand it holds nothing.
  const stand = (s: Sketch): void => {
    for (const y of [1.5, -0.5]) s.on("2780", [-5, y, 0.5], "z");
    s.beam("32525", [-5, 1.5, 1], "-y", { axis: "z", label: "stand" });
  };
  assert.deepEqual(codes(said(trackDrive("58120c01", ["x187", "3649"], stand)).loads), [["info", "shaft-load"]]);

  // An L-motor through 8 on 24 teeth, and through a slip gear in place of the 24.
  const [strong] = said(trackDrive("99499c01", ["x187"])).loads;
  assert.deepEqual([strong.code, strong.fix], ["drive-load", "Take motor 58120c01 instead, which puts 45 N·cm there, or never block the track."]);
  assert.deepEqual(codes(said(trackDrive("99499c01", ["76019"])).loads), [["info", "shaft-load"]]);

  // Under 11 kg the track slips only where the axle twists too, under 15 kg not before the motor stalls.
  const [heavy, heavier] = [60, 80].map((count) => said(trackDrive("99499c01", ["x187"], boxes(count))).loads[0]);
  assert.match(heavy.message, / without friction, 5\d while the track slips; /);
  assert.match(heavier.message, / without friction, and the motor stalls before the track slips; /);
  for (const f of [heavy, heavier]) assert.equal(f.fix, "Take motor 58120c01 instead, which puts 45 N·cm there, or never block the track, and build a lighter body or take smaller sprockets.");
});

test("an idler that only its track turns takes no load", SKIP, () => {
  // Each line with the part it names. Sprocket 57520 has 6 teeth to the 10 of the idler, whose axle turns that much slower.
  const lines = (motor: string, more?: (s: Sketch) => void): unknown[] => {
    const view = trackDrive(motor, ["x187"], more, "57520");
    return said(view).loads.map((x) => [x.code, view.part(x.parts[1].id).label, Number(/ takes (?:at most|up to) (\d+) /.exec(x.message)![1])]);
  };
  assert.deepEqual(lines("58120c01"), [["shaft-load", "wheel axle", 45]]);
  assert.deepEqual(lines("99499c01"), [["drive-load", "wheel axle", 66]]);
  // An arm on the idler's axle can be held itself, which no track does.
  assert.deepEqual(lines("99499c01", (s) => s.beam("6632", [-7, -0.5, -1], "+y", { axis: "z", label: "arm" })), [["shaft-load", "idler axle", 110], ["drive-load", "wheel axle", 66]]);
  // A second motor at the other end loads its own axle alone, and the first nothing there.
  assert.deepEqual(lines("99499c01", (s) => {
    s.on("2780", [-6, 1.5, 0.5], "z");
    s.on("99499c01", [-7, 1.5, 1], "z", { up: "+y", front: "-z" });
    s.on("3705", [-7, 1.5, 0], "z");
    s.on("3647", [-7, 1.5, -1], "z");
    s.on("x187", [-7, -0.5, -1], "z");
  }), [["drive-load", "wheel axle", 66], ["drive-load", "idler axle", 66]]);
});

test("a wheel whose name gives no size is a wheel too", SKIP, () => {
  // Under the 24 tooth gear a lower shaft, driven 16 on 16, that carries the wheel.
  for (const wheel of ["2994", "3482", "4288", "32193"]) {
    const { loads } = said(viewOf(wheelDrive("58121c01", ["x187"], null, (s) => {
      s.beam("3703", [-7, -2.5, 0], "+x");
      s.on("4019", [2, -0.5, -2], "z");
      s.on("3706", [2, -2.5, -2.5], "z");
      s.on("4019", [2, -2.5, -2], "z");
      s.on(wheel, [2, -2.5, -4], "-z");
    })));
    assert.deepEqual(codes(loads), [["warning", "drive-load"]], wheel);
    assert.match(loads[0].message, new RegExp(`, as ${wheel} is untested; `));
  }
});

test("a frame that touches the ground before its springs are in is a warning", SKIP, () => {
  const view = viewOf(sprungAxle(1));
  const { low } = said(view);
  assert.deepEqual(codes(low), [["warning", "low-frame"]]);
  const [warned] = low;
  const [, stands, wheel, rises, lowest] = /^the frame stands (\d+\.\d) mm over the ground and (p\d+) \(56145c01\) rises (\d+\.\d) mm on its spring, so the frame touches first; its lowest part is (p\d+) \(\w+\)$/.exec(warned.message) ?? [];
  assert.ok(Math.abs(Number(stands) - 6.4) <= 0.2 && Math.abs(Number(rises) - 9.0) <= 0.2, warned.message);
  assert.match(view.part(wheel).label!, /^wheel/);
  assert.match(view.part(lowest).label!, /^keel/);
  assert.equal(warned.fix, "Take larger wheels or build the frame higher.");

  // The frame is told by its weight, whichever part is drawn first.
  const turned = toModelJson(sprungAxle(1));
  turned.parts.sort((a, b) => Number(b.part === "56145c01") - Number(a.part === "56145c01"));
  const either = ({ message }: Finding): string => message.replace(/p\d+ \(56145c01\)/, "a wheel");
  assert.deepEqual(said(new ModelView(turned)).low.map(either), low.map(either));

  // Without the keel the frame stands 9.6 mm high. The wheels' middles rise more than that, their lowest points less, because they lean on their arms; the brick on the string hangs lower and is none of the frame.
  assert.deepEqual(said(viewOf(sprungAxle(0))).low, []);
  // With three layers the frame stands on the ground.
  assert.deepEqual(said(viewOf(sprungAxle(3))).low, []);
});
