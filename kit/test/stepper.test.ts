import { test } from "node:test";
import assert from "node:assert/strict";
import { analyse } from "../../engine/src/checks/mechanism/solver.ts";
import { solveMotion } from "../../engine/src/checks/mechanism/sweep.ts";
import type { Run } from "../../engine/src/checks/mechanism/sweep.ts";
import { checkMotion } from "../../engine/src/checks/motion.ts";
import type { MotionReport, Train } from "../../engine/src/checks/motion.ts";
import type { Finding } from "../../engine/src/checks/report.ts";
import { ModelView } from "../../engine/src/checks/view.ts";
import { toModelJson } from "../../engine/src/dsl/export.ts";
import type { Model } from "../../engine/src/dsl/model.ts";
import { lookup } from "../../engine/src/lookup/lookup.ts";
import { near, said } from "../../test/fixtures/assert.ts";
import { stepper } from "../../test/fixtures/rigs/stepper.ts";
import { NO_GEOMETRY } from "../../test/fixtures/workspace.ts";

const SKIP = { skip: NO_GEOMETRY };
const DEGREES = 180 / Math.PI;


interface Turned {
  view: ModelView;
  findings: Finding[];
  train: Train;
  run: Run; // of the hand
  turns: number[]; // degrees the wheel has turned at each of its positions, counted on
}

function turned(m: Model): Turned {
  const view = new ModelView(toModelJson(m));
  const { findings, data } = checkMotion(view);
  const { analysis: { mech }, drivers: [{ runs: [run] }] } = solveMotion(view);
  const wheel = mech.bodyOf(view.parts.find((p) => p.label === "wheel")!.id);
  let last = 0;
  const turns = run.states.map(({ moves }) => {
    const { rotation: r } = moves[wheel];
    const now = Math.atan2(r[3], r[0]) * DEGREES;
    last = now + 360 * Math.round((last - now) / 360);
    return last;
  });
  return { view, findings, train: (data as MotionReport).trains[0], run, turns };
}


// The pin stands nearest to the wheel after half a turn of the crank and once a turn from there on, and lies free of the knobs from 34 degrees past that on.
const FREE = 34;

test("a crank turns a knob wheel by a quarter each turn and leaves it still between", SKIP, () => {
  for (const off of [0, 20, -20]) {
    const { view, findings, train, run, turns } = turned(stepper({ turned: off }));
    assert.deepEqual([said(findings), said(findings, "warning")], [[], []], `${off}`);
    assert.deepEqual([train.travel, train.ends], [null, [null, null]]);
    near(run.at.at(-1)!, 4 * 360, 0.01, "of the crank");
    const way = Math.sign(turns.at(-1)!);
    for (const [k, at] of run.at.entries()) {
      const past = ((((at - 180) % 360) + 540) % 360) - 180;
      if (Math.abs(past) >= FREE) near(way * turns[k], 90 * Math.floor((at + 180) / 360), 0.1, `at ${at}`);
      if (k > 0) assert.ok(Math.abs(turns[k] - turns[k - 1]) <= 5.01, `the wheel turns ${turns[k] - turns[k - 1]} degrees up to ${at}`);
    }
    near(way * turns.at(-1)!, 360, 0.1, "after four turns");
    const shaft = train.shafts.find((s) => s.parts.some((id) => view.part(id).label === "wheel"))!;
    near(shaft.ratio, 4, 1e-3, "turns of the crank for one of the wheel");
    assert.equal(shaft.direction, "opposite");
  }
});

test("a crank with two pins turns the wheel by two quarters a turn", SKIP, () => {
  const { findings, run, turns } = turned(stepper({ pins: 2, turned: 45 })); // the second pin is drawn between two knobs
  assert.deepEqual([said(findings), said(findings, "warning")], [[], []]);
  near(run.at.at(-1)!, 2 * 360, 0.01, "of the crank");
  near(Math.abs(turns.at(-1)!), 360, 0.1, "after two turns");
});

test("a knob wheel behind a reduction still takes every step", SKIP, () => {
  const { findings, run, turns } = turned(stepper({ slow: true }));
  assert.deepEqual(said(findings), []);
  near(run.at.at(-1)!, 5 * 4 * 360, 0.01, "of the hand");
  near(Math.abs(turns.at(-1)!), 360, 0.1, "after four turns of the crank");
  assert.ok(turns.every((v, k) => k === 0 || Math.abs(v - turns[k - 1]) <= 5.01));
});

test("the frame that crank and wheel turn on still stops the crank's shaft", SKIP, () => {
  const view = new ModelView(toModelJson(stepper({ lever: true })));
  const { net } = analyse(view, true); // read with parts that slide when pushed
  assert.equal(net.couplings.length, 1);
  assert.deepEqual(net.joints.filter((j) => view.part(j.b).label === "frame").map((j) => [view.part(j.a).label, j.type]), [["shaft", "revolute"], ["axle", "revolute"]]);
});

test("a hand on the wheel cannot turn it past its crank, and the report names the two", SKIP, () => {
  const json = toModelJson(stepper());
  const [handle, bar] = ["handle", "bar"].map((label) => json.parts.find((p) => p.label === label)!);
  bar.function = handle.function;
  delete handle.function;
  const [train] = (checkMotion(new ModelView(json)).data as MotionReport).trains;
  assert.ok(train.travel![1] - train.travel![0] < 5, String(train.travel));
  for (const end of train.ends) assert.match(end!, /^the stepper of \S+ \(33299\) and \S+ \(32072\) would have to slip$/);
});

test("what stands in the way of the second step is met there", SKIP, () => {
  const way = Math.sign(turned(stepper()).turns.at(-1)!);
  const { view, findings, run } = turned(stepper({ post: -way * 135 })); // LDraw's y points down
  const [found, ...others] = said(findings);
  assert.deepEqual(others, []);
  assert.match(found, /^sweep-collision: \S+ \(32449\) and \S+ \(3705\) overlap by /);
  const [hit] = run.hits;
  assert.ok(hit.at > 540 - FREE && hit.at < 540 + FREE, String(hit.at));
  assert.deepEqual([hit.a, hit.b].map((p) => view.part(p.id).label), ["bar", "post"]);
});

test("a crank whose pin misses the knobs is told where it would take them", SKIP, () => {
  const cases: [Parameters<typeof stepper>[0], RegExp, RegExp][] = [
    [{ arm: 1, shafts: 3 }, /^the pin of \S+ \(3673\), 1 stud from the shaft it goes round, misses the knobs of \S+ \(32072\), whose shaft stands 3 studs from that one/, /^Put the pin 2 studs from its shaft and the two shafts 3 studs apart/],
    [{ arm: 1, shafts: 2 }, /only brushes the knobs/, /^Put the pin 2 studs from its shaft and the two shafts 3 studs apart/],
    [{ arm: 2, shafts: 4 }, /misses the knobs/, /^Put the two shafts 3 studs apart/],
    [{ arm: 2, shafts: 2 }, /runs into the hub/, /^Put the two shafts 3 studs apart/],
    [{ wheel: "5405" }, /^knob wheel \S+ \(5405\) is drawn 45 degrees from where the pin of \S+ \(33299\) leaves it/, /or take knob wheel 32072, whose knobs stand there on the same axle\.$/],
    [{ turned: 45 }, /^knob wheel \S+ \(32072\) is drawn 45 degrees/, /or take knob wheel 5405/],
    [{ turned: 32 }, /^knob wheel \S+ \(32072\) is drawn 32 degrees/, /^Turn it by 32 degrees, so that a knob looks at the crank's shaft while the pin is away\.$/],
  ];
  for (const [options, message, fix] of cases) {
    const what = JSON.stringify(options);
    const { findings } = turned(stepper(options));
    const [found, ...others] = findings.filter((f) => f.code === "stepper-apart");
    assert.deepEqual(others, [], what);
    assert.equal(found?.severity, "warning", what);
    assert.match(found.message, message, what);
    assert.match(found.fix, fix, what);
    assert.ok(findings.some((f) => f.code === "unmodelled"), what);
  }
  const { findings } = turned(stepper({ wheel: "5405", turned: 45 }));
  assert.deepEqual([said(findings), said(findings, "warning")], [[], []]);
  // Further off than a pin that is meant to reach the knobs.
  assert.deepEqual(turned(stepper({ arm: 2, shafts: 5 })).findings.filter((f) => f.code === "stepper-apart"), []);
});

test("a designer learns of a stepper where a knob wheel is looked up", SKIP, async () => {
  for (const id of ["32072", "5405"]) {
    const says = (await lookup(["part", id])).split("\n").find((line) => line.includes("steps it a quarter a turn"))!;
    assert.match(says, /the pin 2 studs or more off the crank's shaft, the wheel's shaft 1 stud further, /);
    assert.match(says, /The check follows each step and what meets between two steps\. It cannot say whether the wheel stops there or runs on: let friction hold it\.$/);
    assert.ok(says.length <= 302, String(says.length)); // 300 characters after "- "
  }
  assert.doesNotMatch(await lookup(["part", "3647"]), /steps it/);
});
