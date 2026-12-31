import { test } from "node:test";
import assert from "node:assert/strict";
import { limitOf } from "../parts/limits.ts";
import { getPart } from "../../engine/src/catalog/load.ts";
import { loadFinding, pullOn, slipWords } from "../../engine/src/checks/loads.ts";
import type { Load } from "../../engine/src/checks/loads.ts";
import { solveMotion } from "../../engine/src/checks/mechanism/sweep.ts";
import type { MotionReport } from "../../engine/src/checks/motion.ts";
import type { Finding } from "../../engine/src/checks/report.ts";
import { runChecks } from "../../engine/src/checks/run.ts";
import { ModelView } from "../../engine/src/checks/view.ts";
import { toModelJson } from "../../engine/src/dsl/export.ts";
import type { Model } from "../../engine/src/dsl/model.ts";
import { Sketch } from "../../engine/src/sketch/sketch.ts";
import * as f from "../../test/fixtures/models.ts";
import { differential } from "../../test/fixtures/rigs/differential.ts";
import { gearbox } from "../../test/fixtures/rigs/gearbox.ts";
import { wheelDrive } from "../../test/fixtures/rigs/wheel-drive.ts";
import { NO_GEOMETRY } from "../../test/fixtures/workspace.ts";

const views = new WeakMap<Model, ModelView>();
// The one view of a model, whose motion is solved once.
function viewOf(m: Model): ModelView {
  const view = views.get(m) ?? new ModelView(toModelJson(m));
  views.set(m, view);
  return view;
}

// The loads the kinematics check gives, with its findings of them, the number of its trains and the parts on their shafts.
function loadsIn(m: Model): { loads: Load[]; said: Finding[]; trains: number; turned: string[] } {
  const view = viewOf(m);
  const [{ data, findings }] = runChecks(view.json, { only: "kinematics", builds: [view] }).checks;
  const { loads, trains } = data as MotionReport;
  return { loads, said: findings.filter((x) => x.code === "shaft-load" || x.code === "drive-load"), trains: trains.length, turned: trains.flatMap((t) => t.shafts.flatMap((s) => s.parts)) };
}

// What a motor puts on parts of its train, N·cm per N·cm at the motor; none on one that only turns along.
function pulls(view: ModelView, motor: string, parts: string[]): (string | undefined)[] {
  const id = (label: string): string => view.parts.find((p) => p.label === label)!.id;
  const { analysis, drivers } = solveMotion(view);
  const pull = pullOn(drivers.find((d) => d.id === id(motor))!.train!, analysis);
  return parts.map((l) => pull.get(id(l))?.toFixed(3));
}

// An M-motor with its 8t for each of these, 20 studs apart, and what they draw behind it.
function trains(...draws: ((s: Sketch) => void)[]): Model {
  const s = new Sketch("trains", { stepLimit: null });
  draws.forEach((draw, i) => s.at([0, 0, 20 * i], {}, () => {
    f.motorBrick(s);
    draw(s);
  }));
  return f.built(s);
}

// 24t gears in a row behind the 8t, 45 N·cm on the axle of each, and behind the last an 8t and a 40t: 225 on the axle `last`. `backwards`: the last of the row is drawn first.
const row = (gears: string[], backwards = false) => (s: Sketch): void => {
  const places = [...gears.entries()];
  for (const [i, id] of backwards ? places.toReversed() : places) {
    s.on("3705", [3 * i - 3, -0.5, 1.5], "z");
    s.on(id, [3 * i - 3, -0.5, 1], "z", { label: `gear ${i}` });
  }
  const x = 3 * gears.length - 6;
  s.on("3647", [x, -0.5, 2], "z");
  s.on("3705", [x + 3, -0.5, 1.5], "z", { label: "last" });
  s.on("3649", [x + 3, -0.5, 2], "z");
};

// A 24t and a 40t output behind the 8t: 45 and 75 on their axles.
const idlerAndOutput = (axle = "3705") => (s: Sketch): void => {
  s.on("3705", [-3, -0.5, 1.5], "z");
  s.on("x187", [-3, -0.5, 1], "z");
  s.on(axle, [1, -0.5, 1.5], "z", { label: "output" });
  s.on("3649", [1, -0.5, 1], "z");
};

// A gear on an axle of its own, 2 studs below the line of the motors.
const wheel = (s: Sketch, x: number, id: string, label: string, z = 1): void => {
  s.on("3705", [x, -0.5, 1.5], "z", { label: `${label} axle` });
  s.on(id, [x, -0.5, z], "z", { label });
};

// A second M-motor on the brick with an 8t on its axle at x.
const second = (s: Sketch, x: number, z = 1): void => {
  s.brick("58120c01", [x - 1, -5.5], 0, { label: "second" });
  s.on("3705", [x, 1.5, 1.5], "z");
  s.on("3647", [x, 1.5, z], "z");
};

const AXLE = limitOf(getPart("3705"));
const HELD = "Let nobody hold it while the motor runs, reduce nearer to the load, or set a slip gear 76019 ahead of that shaft.";
const WITHIN = "No measured limit is reached.";
const UNKNOWN = "Let nobody hold it while the motor runs: nobody has measured whether it bears that.";

test("a motor's line names the shaft nearest its limit, a joint nobody measured and never an error", { skip: NO_GEOMETRY }, () => {
  // An M-motor's 8t, a 24t idler and a 40t output: 15 N·cm at the motor, 45 and 75 on the axles behind it.
  const plain = f.threeGearTrain();
  const [motor, output] = ["motor", "output"].map((l) => f.labelled(plain, l).key);
  const { loads, said } = loadsIn(plain);
  assert.deepEqual(loads, [{ driver: motor, part: output, motors: [motor], ncm: 75, limit: AXLE, slips: [], unmeasured: null }]);
  assert.deepEqual(said, [{
    severity: "info", code: "shaft-load",
    message: `if what ${motor} (58120c01) turns is held fast, ${output} (3705) takes up to 75 N·cm without friction; an axle twists for good from about 50`,
    parts: [{ id: motor, part: "58120c01" }, { id: output, part: "3705" }],
    fix: HELD,
  }]);

  // A slip gear on a branch of its own, driven by a second 8t on the motor's axle, and one that only passes the turn on to the output.
  const beside = f.threeGearTrain((s) => {
    s.on("3647", [-3, 1.5, 2], "z");
    for (const level of [0, 1]) s.brick("3023", [-6, -0.5], level);
    s.brick("3700", [-6, -0.5], 2);
    s.on("3705", [-5, 1.5, 1.5], "z");
    s.on("76019", [-5, 1.5, 2], "z");
  });
  for (const m of [beside, f.threeGearTrain(undefined, "76019")]) {
    const spared = loadsIn(m);
    assert.ok(spared.turned.includes(m.flat().find((p) => p.part.id === "76019")!.key), "the motor turns the slip gear");
    assert.deepEqual(spared.loads.map((l) => [l.part, l.ncm, l.slips]), [[f.labelled(m, "output").key, 75, []]]);
    assert.deepEqual([spared.said[0].message.includes("slips first"), spared.said[0].fix], [false, said[0].fix]);
  }

  const cranked = loadsIn(f.threeGearTrain((s) => s.beam("6632", [-3, 1.5, 2.25], "+y", { axis: "z", function: "By hand", label: "crank" })));
  assert.deepEqual([cranked.trains, cranked.loads.length], [2, 1], "a hand has no load of its own");
  const locked = loadsIn(f.actuatorArm({ drive: "58121c01", second: "opposite" }).m);
  assert.deepEqual([locked.trains, locked.loads], [1, []], "nor has a motor that is locked");
});

test("a shaft no slip gear spares is named before one that is, whichever takes more, and so is its motor", { skip: NO_GEOMETRY }, () => {
  // A slip gear as the idler, whose axle drives an 8t and a second 40t: 225 on the axle of that and on the joint at its end, 75 on the output, which goes on turning while the gear slips.
  const m = f.threeGearTrain((s) => {
    s.on("3647", [-3, -0.5, 2], "z");
    s.on("3705", [-6, -0.5, 1.5], "z", { label: "last" });
    s.on("3649", [-6, -0.5, 2], "z");
    s.on("9244c01", [-6, -0.5, 4.5], "-z", { label: "joint" });
  }, "76019");
  const [slip, output, joint] = ["idler gear", "output", "joint"].map((l) => f.labelled(m, l).key);
  const { loads, said: [line] } = loadsIn(m);
  const [load] = loads;
  assert.deepEqual(loads.map((l) => [l.part, l.ncm, l.slips, l.unmeasured]), [[output, 75, [], { part: joint, motors: [load.driver], ncm: 225, slips: [slip] }]]);
  assert.match(line.message, new RegExp(` ${output} \\(3705\\) takes up to 75 N·cm without friction; an axle twists for good from about 50; ${joint} \\(9244c01\\) takes up to 225 unless ${slip} \\(76019\\) slips, and what it stands is not measured: 62520c01 comes apart at 40$`));
  assert.deepEqual([line.severity, line.fix], ["info", HELD]);

  assert.deepEqual(loadsIn(trains(row(["76019"]), idlerAndOutput())).loads.map((l) => [l.ncm, l.slips.length]), [[75, 0], [225, 1]]);
});

test("a spared shaft is named with the slip gear that spares it, not with one that only passes the turn on", { skip: NO_GEOMETRY }, () => {
  const m = trains(row(["76019", "x187", "76019"]));
  const [ahead, spares, last] = ["gear 0", "gear 2", "last"].map((l) => f.labelled(m, l).key);
  const { loads: [load], said: [line], turned } = loadsIn(m);
  assert.ok(turned.includes(ahead), "the motor turns the other slip gear");
  assert.deepEqual([load.part, load.ncm, load.slips], [last, 225, [spares]]);
  assert.match(line.message, new RegExp(`takes up to 225 N·cm without friction; an axle twists for good from about 50, unless ${spares} \\(76019\\) slips first, whose torque is not measured$`));
  assert.deepEqual([line.parts.map((p) => p.id), line.fix], [[load.driver, last, spares], "Let nobody hold it while the motor runs, or reduce nearer to the load."]);
  assert.match(loadFinding(viewOf(m), { ...load, slips: [ahead, spares] }).message, new RegExp(`, unless ${ahead} \\(76019\\) and ${spares} \\(76019\\) slip first, whose torque is not measured$`), "where it takes both");
});

test("a slip gear's line gives its torque once it is measured", { skip: NO_GEOMETRY }, () => {
  const measured = { unit: "N·cm", bases: ["measured"] };
  assert.equal(slipWords(null), "whose torque is not measured");
  assert.equal(slipWords({ low: 3.6, high: 4.2, ...measured }), "which slips at 3.6 to 4.2 N·cm");
  assert.equal(slipWords({ low: 4, high: 4, ...measured }), "which slips at 4 N·cm");

  // The older gear 60c01 has a measured torque, 76019 none.
  const m = trains(row(["60c01", "x187", "76019"]));
  const [older, newer] = ["gear 0", "gear 2"].map((l) => f.labelled(m, l).key);
  const { loads: [load] } = loadsIn(m);
  const line = (slips: string[]): string => loadFinding(viewOf(m), { ...load, slips }).message;
  assert.match(line([older]), new RegExp(`, unless ${older} \\(60c01\\) slips first, which slips at 3\\.9 to 4\\.7 N·cm$`));
  assert.match(line([older, newer]), new RegExp(`, unless ${older} \\(60c01\\) and ${newer} \\(76019\\) slip first, ${older} \\(60c01\\) which slips at 3\\.9 to 4\\.7 N·cm and ${newer} \\(76019\\) whose torque is not measured$`));
});

test("of two slip gears that mesh each spares what is behind it alone, whichever is drawn first", { skip: NO_GEOMETRY }, () => {
  for (const backwards of [false, true]) {
    const last = trains(row(["76019", "76019"], backwards));
    const [spares, behind] = ["gear 1", "last"].map((l) => f.labelled(last, l).key);
    assert.deepEqual(loadsIn(last).loads.map((l) => [l.part, l.ncm, l.slips]), [[behind, 225, [spares]]], `drawn backwards: ${backwards}`);
    const passed = trains(row(["76019", "76019", "x187"], backwards));
    const [load] = loadsIn(passed).loads;
    assert.deepEqual([load.part, load.ncm, load.slips], [f.labelled(passed, "last").key, 225, []], `both pass the turn on, drawn backwards: ${backwards}`);
  }
});

test("a part that several motors turn takes what all of them put on it, and the line names them", { skip: NO_GEOMETRY }, () => {
  // What each motor's line names, and how the motors are called in it.
  const both = (m: Model) => {
    const motors = ["motor", "second"].map((l) => f.labelled(m, l).key);
    const { loads, said } = loadsIn(m);
    assert.deepEqual(loads.map((l) => [l.driver, l.motors]), motors.map((id) => [id, motors]));
    assert.equal(said.length, 2);
    return { named: loads.map((l) => [m.flat().find((p) => p.key === l.part)!.label, l.ncm, l.slips.map((id) => m.flat().find((p) => p.key === id)!.label)]), said, sum: `the sum of what ${motors.map((id) => `${id} \\(58120c01\\)`).join(" and ")} put on it` };
  };

  // Two motors, each 8t to 24t, with a third 24t between the two: 45 from each on every axle of the three.
  const between = both(trains((s) => {
    second(s, 3);
    for (const [x, label] of [[-3, "left"], [0, "middle"], [3, "right"]] as const) wheel(s, x, "x187", label);
  }));
  assert.deepEqual(between.named.map(([, ncm, slips]) => [ncm, slips]), [[90, []], [90, []]]);
  for (const { message, fix } of between.said) {
    assert.match(message, new RegExp(` takes up to 90 N·cm without friction, ${between.sum}; an axle twists for good from about 50$`));
    assert.equal(fix, HELD);
  }

  // Three 8t in a row, those outside on the motors' axles: 30 of 40.
  const light = both(trains((s) => {
    second(s, -1);
    s.beam("32523", [-3, 1.5, 2], "+x", { axis: "z" });
    s.on("32062", [-2, 1.5, 1.5], "z");
    s.on("3647", [-2, 1.5, 1], "z");
  }));
  for (const { message, fix } of light.said) {
    assert.match(message, new RegExp(` takes at most 30 N·cm, ${light.sum}, of the 40 at which an 8 tooth gear bends or skips$`));
    assert.equal(fix, WITHIN);
  }

  // A slip gear on the middle axle, which a second 24t on it ties to the other motor: neither motor alone is too strong.
  const spared = both(trains((s) => {
    second(s, 3, 2);
    wheel(s, -3, "x187", "left");
    wheel(s, 0, "76019", "slip");
    s.on("x187", [0, -0.5, 2], "z");
    wheel(s, 3, "x187", "right", 2);
  }));
  assert.deepEqual(spared.named.map(([, ncm, slips]) => [ncm, slips]), [[90, ["slip"]], [90, ["slip"]]]);

  // The same with a 40t for the 24t before the slip gear: the first motor alone puts 75 on it, whatever slips.
  const strong = both(trains((s) => {
    second(s, 4, 2);
    wheel(s, -3, "x187", "left");
    wheel(s, 1, "3649", "output");
    s.on("76019", [1, -0.5, 2], "z");
    wheel(s, 4, "x187", "right", 2);
  }));
  assert.deepEqual(strong.named, [["output axle", 120, []], ["output axle", 120, []]]);

  // On a differential each motor holds against the other: what turns the case and what turns one side do not add up on the other.
  assert.deepEqual(loadsIn(differential(true)).loads.map((l) => [l.motors, l.ncm]), ["side motor", "motor"].map((l) => [[f.labelled(differential(true), l).key], 22]));
});

test("a load exactly at a limit counts as over it", { skip: NO_GEOMETRY }, () => {
  // An XL-motor's 8t, 40 of 40, and a slip gear that spares 600 on the last axle.
  const s = new Sketch("limit", { stepLimit: null });
  f.pinnedMotor(s, "58121c01");
  s.on("3706", [2, 1.5, 0.5], "z");
  s.on("3647", [2, 1.5, 1], "z", { label: "first" });
  s.on("3706", [2, -0.5, 1.5], "z");
  s.on("76019", [2, -0.5, 1], "z");
  s.on("3647", [2, -0.5, 2], "z");
  s.on("3706", [-1, -0.5, 1.5], "z", { label: "last" });
  s.on("3649", [-1, -0.5, 2], "z");
  const m = f.built(s);
  const { loads, said: [line], turned } = loadsIn(m);
  assert.ok(turned.includes(f.labelled(m, "last").key));
  assert.deepEqual(loads.map((l) => [l.part, l.ncm, l.limit.ncm, l.slips]), [[f.labelled(m, "first").key, 40, 40, []]]);
  assert.match(line.message, / takes up to 40 N·cm without friction; an 8 tooth gear bends or skips from about 40$/);
  assert.equal(line.fix, HELD);
});

test("a slip gear spares a part of several motors only where the rest of them stay under its limit", { skip: NO_GEOMETRY }, () => {
  // An XL-motor's 8t on a slip gear, whose axle an M-motor turns through two 24t. Held fast, the 8t takes 55: 15 from the M-motor, which the gear cuts off, and 40 from the XL-motor on its own axle, which is what an 8t bears and counts as over it. The axles behind the gear, left with the M-motor's 45 of 50, are spared and come after it, though they take 165.
  const s = new Sketch("two motors", { stepLimit: null });
  f.motorBrick(s);
  wheel(s, -3, "x187", "left");
  wheel(s, 0, "x187", "middle");
  s.on("76019", [0, -0.5, 2], "z");
  for (const x of [1, 3]) s.on("2780", [x, -0.5, -0.5], "z");
  s.on("58121c01", [2, -0.5, -1], "z", { up: "+y", front: "+z", label: "second" });
  s.on("3706", [2, -0.5, 1], "z");
  s.on("3647", [2, -0.5, 2], "z", { label: "at its limit" });
  const m = f.built(s);
  const [first, xl, gear] = ["motor", "second", "at its limit"].map((l) => f.labelled(m, l).key);
  const { loads, said } = loadsIn(m);
  assert.deepEqual(loads.map((l) => [l.driver, l.part, l.motors, l.ncm, l.limit.ncm, l.slips]), [first, xl].map((id) => [id, gear, [first, xl], 55, 40, []]));
  assert.equal(said.length, 2);
  for (const { message, fix } of said) {
    assert.match(message, / an 8 tooth gear bends or skips from about 40$/);
    assert.equal(fix, HELD);
  }

  // A universal joint nobody measured on an axle that two M-motors turn, one of them through a slip gear: whatever the other puts on it may be too much, so no slip gear spares the joint, though the axle, left with 45 of 50, is spared.
  const jointed = trains((d) => {
    second(d, 3, 2);
    wheel(d, -3, "x187", "left");
    wheel(d, 0, "76019", "slip");
    d.on("x187", [0, -0.5, 2], "z");
    wheel(d, 3, "x187", "right", 2);
    d.on("9244c01", [0, -0.5, 4.5], "-z", { label: "joint" });
  });
  const [one, other, slip, joint] = ["motor", "second", "slip", "joint"].map((l) => f.labelled(jointed, l).key);
  const both = loadsIn(jointed);
  assert.deepEqual(both.loads.map((l) => [l.ncm, l.slips, l.unmeasured]), Array(2).fill([90, [slip], { part: joint, motors: [one, other], ncm: 90, slips: [] }]));
  assert.equal(both.said.length, 2);
  for (const { message } of both.said) assert.match(message, new RegExp(`; ${joint} \\(9244c01\\) takes up to 90, the sum of what [^;]* put on it, and what it stands is not measured`));
});

test("what nobody measured is said to be so, and never that there is nothing to do", { skip: NO_GEOMETRY }, () => {
  // Under every limit that was measured: 45 on the axle of a 24t.
  const light = (more: (s: Sketch) => void): Finding => {
    const { said } = loadsIn(trains((s) => {
      s.on("3705", [-3, -0.5, 1.5], "z", { label: "axle" });
      s.on("x187", [-3, -0.5, 1], "z");
      more(s);
    }));
    assert.equal(said.length, 1);
    return said[0];
  };
  // With a 12t bevel gear beside the 24t, both of a kind nobody measured, and without it.
  for (const within of [light(() => {}), light((s) => s.on("32270", [-3, -0.5, 2], "z"))]) {
    assert.match(within.message, / \(3705\) takes at most 45 N·cm of the 50 at which an axle twists for good$/);
    assert.equal(within.fix, WITHIN);
  }

  // A universal joint on that axle.
  const jointed = light((s) => s.on("9244c01", [-3, -0.5, 4.5], "-z"));
  assert.match(jointed.message, / \(3705\) takes at most 45 N·cm of the 50 at which an axle twists for good; p\d+ \(9244c01\) takes up to 45, and what it stands is not measured: 62520c01 comes apart at 40$/);
  assert.equal(jointed.fix, UNKNOWN);

  // One on that axle, which takes 45, and one behind a slip gear, which takes 225.
  const two = trains((s) => {
    row(["x187", "76019"])(s);
    s.on("9244c01", [-3, -0.5, 4.5], "-z", { label: "unspared" });
    s.on("9244c01", [3, -0.5, 4.5], "-z", { label: "spared" });
  });
  const { loads: [{ unmeasured }], turned } = loadsIn(two);
  assert.ok(turned.includes(f.labelled(two, "spared").key));
  assert.deepEqual([unmeasured!.part, unmeasured!.ncm, unmeasured!.slips], [f.labelled(two, "unspared").key, 45, []], "one that no slip gear spares comes first");

  // A servo's 8t and a 24t: 12.8 N·cm, the most it was seen to give, and 38 on the second axle.
  const [servo] = loadsIn(f.nestedServo().m).said;
  assert.match(servo.message, /^if what p\d+ \(99498c01\) "Gripper" turns is held fast, p\d+ \(3705\) takes 38 N·cm without friction, as p\d+ \(99498c01\) surely gives 12\.8 N·cm, its stall torque not measured; an axle twists for good from about 50$/);
  assert.equal(servo.fix, UNKNOWN);
});

test("an axle with a stop in its middle bears what an axle bears", { skip: NO_GEOMETRY }, () => {
  const m = trains(idlerAndOutput("99008"));
  assert.deepEqual(loadsIn(m).loads.map((l) => [l.part, l.ncm, l.limit]), [[f.labelled(m, "output").key, 75, AXLE]]);
});

test("each side of a differential takes half, and all of its ratio where another motor holds the other side", { skip: NO_GEOMETRY }, () => {
  // 20 teeth on the 28 of the case, and wheels on both sides.
  const plain = differential();
  assert.deepEqual(pulls(viewOf(plain), "motor", ["pinion", "case", "left", "left wheel", "right", "right wheel"]), ["1.000", "1.400", "0.700", "0.700", "0.700", "0.700"]);
  assert.deepEqual(loadsIn(plain).loads.map((l) => [l.part, l.ncm, l.limit.ncm]), [[plain.flat().find((p) => p.part.id === "4519")!.key, 22, 50]]);

  // A second motor on the left side: held, it is no part of the other's train, and the right side turns twice for the case's once.
  const adder = differential(true);
  assert.deepEqual(pulls(viewOf(adder), "motor", ["case", "left", "right"]), ["1.400", undefined, "0.700"]);
  assert.deepEqual(pulls(viewOf(adder), "side motor", ["case", "left", "right"]), [undefined, "1.000", "1.000"]);

  // A second one behind the right side: 1.4 times half of what turns the first, and half of that on each of its own sides.
  assert.deepEqual(pulls(viewOf(differential(false, "second")), "motor", ["case", "left", "right", "second case", "second left", "second right"]), ["1.400", "0.700", "0.700", "0.980", "0.490", "0.490"]);

  // Both sides geared to one shaft: held fast, either may take all of it.
  assert.deepEqual(pulls(viewOf(differential(false, "turning")), "motor", ["case", "left", "right", "tie"]), Array(4).fill("1.400"));

  // The motor on the side alone, and a hand on the right wheel: the side motor turns the case at half its speed and takes all of its own torque.
  const json = toModelJson(adder);
  const idle = f.labelled(adder, "motor").key;
  json.parts = json.parts.filter((p) => p.id !== idle);
  json.connections = json.connections.filter((c) => c.a.part !== idle && c.b.part !== idle);
  json.parts.find((p) => p.label === "right wheel")!.function = "By hand";
  assert.deepEqual(pulls(new ModelView(json), "side motor", ["left", "case", "right"]), ["1.000", "2.000", undefined]);
});

test("a shaft of the gear that is not engaged turns along and takes no load, unless it bears one of its own", { skip: NO_GEOMETRY }, () => {
  const SHAFTS = ["first shaft", "high gear", "second shaft", "low gear", "output"];
  assert.deepEqual(pulls(viewOf(gearbox("low")), "motor", SHAFTS), ["1.000", undefined, "1.667", "1.667", "1.667"]);
  const high = gearbox("high");
  assert.deepEqual(pulls(viewOf(high), "motor", SHAFTS), ["1.000", "1.000", undefined, undefined, "1.000"]);
  assert.deepEqual(loadsIn(high).loads.map((l) => l.ncm), [22]);
  // In neutral nothing can be held.
  const neutral = loadsIn(gearbox());
  assert.deepEqual([neutral.loads, neutral.said], [[], []]);

  // A liftarm on the second shaft, a rack it moves and a string it winds.
  const bears: ((s: Sketch) => void)[] = [
    (s) => s.beam("6632", [2, 2, 5], "+y", { axis: "z" }),
    (s) => {
      const floor = s.beam("32525", [-3, 4, -3], "+x", { axis: "z" });
      s.on("3647", [2, 2, -3], "z");
      s.part("87761", { hole0: [-1, 2.75, -3], hole1: [5, 2.75, -3] }, { up: "-y", guide: { by: floor, along: "+x" } });
    },
    (s) => s.string([[s.on("3713", [2, 2, 5], "z"), "axlehole0"], [2, 0, 5]]),
  ];
  for (const more of bears) assert.deepEqual(pulls(viewOf(gearbox("high", more)), "motor", ["second shaft", "low gear"]), ["1.667", undefined], String(more));
  // A rack that the gear itself moves, though no ring holds it.
  const onGear = (s: Sketch): void => {
    const roof = s.beam("32525", [-5, 4.5, -1.5], "+x", { axis: "z" });
    s.part("87761", { hole0: [-3, 3.25, -1.5], hole1: [3, 3.25, -1.5] }, { up: "-y", guide: { by: roof, along: "+x" } });
  };
  assert.deepEqual(pulls(viewOf(gearbox("high", onGear)), "motor", ["second shaft", "low gear"]), ["1.667", "1.667"]);
});

test("a smaller motor is named only where it helps", { skip: NO_GEOMETRY }, () => {
  const line = (m: Model): Finding => {
    const { said } = loadsIn(m);
    assert.deepEqual(said.map((x) => [x.severity, x.code]), [["warning", "drive-load"]]);
    return said[0];
  };
  // An XL-motor through 8 on 24 teeth: 120 on the wheel's axle, 66 with an L-motor, 45 with an M-motor.
  const strong = wheelDrive("58121c01", ["x187"]);
  const { message, fix, parts } = line(strong);
  const [motor, axle] = ["58121c01", "3706"].map((id) => strong.flat().find((p) => p.part.id === id)!.key);
  assert.match(message, new RegExp(`^if what ${motor} \\(58121c01\\) turns is held fast, ${axle} \\(3706\\) takes up to 120 N·cm without friction, \\d+ while the tyres skid; an axle twists for good from about 50\\. Assumed: stall torque 40 N·cm, the higher published; grip 1\\.19 of 56145c01; all \\d+ g on the driven wheels\\.$`));
  assert.equal(fix, "Take motor 58120c01 instead, which puts 45 N·cm there, or never block both driven wheels.");
  assert.deepEqual(parts, [{ id: motor, part: "58121c01" }, { id: axle, part: "3706" }]);

  // The weakest motor through 8 on 40 teeth: 75.
  const slow = line(wheelDrive("58120c01", ["x187", "3649"]));
  assert.match(slow.message, / takes up to 75 N·cm /);
  assert.equal(slow.fix, "Reduce nearer to the wheels, or never block both driven wheels.");

  // A servo, whose stall torque nobody published, through the same gears.
  const servo = line(wheelDrive("99498c01", ["x187", "3649"]));
  assert.match(servo.message, / takes 64 N·cm without friction, \d+ while the tyres skid, as p\d+ \(99498c01\) surely gives 12\.8 N·cm, its stall torque not measured; .*\. Assumed: grip 1\.19 of 56145c01; all /);
});

test("a slip gear ahead of the wheel ends the warning, and a drive without a wheel has none", { skip: NO_GEOMETRY }, () => {
  const line = (...drive: Parameters<typeof wheelDrive>): unknown[] => {
    const { loads, said } = loadsIn(wheelDrive(...drive));
    return [...loads.map((l) => l.ncm), ...said.map((x) => [x.severity, x.code, x.fix])];
  };
  assert.deepEqual(line("99499c01", ["x187"]), [66, ["warning", "drive-load", "Take motor 58120c01 instead, which puts 45 N·cm there, or never block both driven wheels."]]);
  assert.deepEqual(line("99499c01", ["76019"]), [66, ["info", "shaft-load", "Let nobody hold it while the motor runs, or reduce nearer to the load."]]);
  assert.deepEqual(line("99499c01", ["x187"], null), [66, ["info", "shaft-load", HELD]]);
});

test("a load on no way to a wheel keeps its own line and its own advice, beside that of the wheel", { skip: NO_GEOMETRY }, () => {
  // An 8 tooth gear on the wheel's axle turns a boom five times slower.
  const boom = (s: Sketch): void => {
    s.on("3647", [2, -0.5, -2], "z");
    s.on("3706", [-1, -0.5, -2.5], "z", { label: "boom axle" });
    s.on("3649", [-1, -0.5, -2], "z");
    s.beam("32316", [-1, -0.5, -4], "-x", { axis: "z", label: "boom" });
  };
  const lines = (motor: string): unknown[] => {
    const m = wheelDrive(motor, ["x187"], "56145c01", boom);
    const [atBoom, atWheel] = ["boom axle", "wheel axle"].map((l) => f.labelled(m, l).key);
    return loadsIn(m).said.map((x) => [x.severity, x.code, x.parts[1].id === atBoom ? "boom" : x.parts[1].id === atWheel ? "wheel" : x.parts[1], / takes up to (\d+) /.exec(x.message)![1], /tyres/.test(x.message), x.fix]);
  };
  // 45 on the wheel's axle, 225 on the boom's.
  assert.deepEqual(lines("58120c01"), [["info", "shaft-load", "boom", "225", false, HELD]]);
  // 66 and 330: the wheels' axle can break too.
  assert.deepEqual(lines("99499c01"), [
    ["info", "shaft-load", "boom", "330", false, HELD],
    ["warning", "drive-load", "wheel", "66", true, "Take motor 58120c01 instead, which puts 45 N·cm there, or never block both driven wheels."],
  ]);
});
