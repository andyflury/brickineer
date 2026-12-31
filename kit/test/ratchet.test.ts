import { test } from "node:test";
import assert from "node:assert/strict";
import { solveMotion } from "../../engine/src/checks/mechanism/sweep.ts";
import type { Run } from "../../engine/src/checks/mechanism/sweep.ts";
import { checkMotion } from "../../engine/src/checks/motion.ts";
import type { MotionReport, Train } from "../../engine/src/checks/motion.ts";
import type { Finding } from "../../engine/src/checks/report.ts";
import { runChecks } from "../../engine/src/checks/run.ts";
import { shortReport } from "../../engine/src/checks/short.ts";
import { ModelView } from "../../engine/src/checks/view.ts";
import { toModelJson } from "../../engine/src/dsl/export.ts";
import type { ModelJson } from "../../engine/src/dsl/export.ts";
import type { Model } from "../../engine/src/dsl/model.ts";
import { lookup } from "../../engine/src/lookup/lookup.ts";
import { Sketch } from "../../engine/src/sketch/sketch.ts";
import { near, said } from "../../test/fixtures/assert.ts";
import { cam } from "../../test/fixtures/rigs/cam.ts";
import { ratchet, winch } from "../../test/fixtures/rigs/ratchet.ts";
import { NO_GEOMETRY } from "../../test/fixtures/workspace.ts";
import { RATCHET } from "../motion/ratchet.ts";

const SKIP = { skip: NO_GEOMETRY };
const DEGREES = 180 / Math.PI;
const SWING = 40.69; // degrees the arm swings: a crank of 1 stud and a link of 5 between shafts 5 apart, the link's pin 3 up the arm


interface Turned {
  view: ModelView;
  findings: Finding[];
  train: Train;
  run: Run; // of the hand
  angles(label: string): number[]; // degrees a part has turned at each position, counted on; above 0 counter-clockwise from the front
}

function turned(m: Model | ModelJson): Turned {
  const view = new ModelView("flat" in m ? toModelJson(m) : m);
  const { findings, data } = checkMotion(view);
  const { analysis: { mech }, drivers: [{ runs: [run] }] } = solveMotion(view);
  const bodyOf = (label: string): number => mech.bodyOf(view.parts.find((p) => p.label === label)!.id);
  const angleOf = (body: number, k: number): number => {
    const { rotation: r } = run.states[k].moves[body];
    return -Math.atan2(r[3], r[0]) * DEGREES; // LDraw's y points down
  };
  return {
    view, findings, train: (data as MotionReport).trains[0], run,
    angles: (label) => {
      let last = 0;
      return run.states.map((_, k) => {
        const now = angleOf(bodyOf(label), k) - angleOf(bodyOf("frame"), k);
        last = now + 360 * Math.round((last - now) / 360);
        return last;
      });
    },
  };
}

const idle = (m: Model): ModelJson => {
  const json = toModelJson(m);
  for (const p of json.parts) delete p.function;
  return json;
};
const labelled = (view: ModelView, id: string): string | undefined => view.part(id).label;

// The line of the short report on the drive.
function told(m: Model): string {
  const json = toModelJson(m);
  const report = runChecks(json, { only: "kinematics" });
  return shortReport([report], [json], "report.json").split("\n").find((line) => line.startsWith("  train 1: "))!;
}

test("a rocker that swings 40.7 degrees takes a wheel of 20 teeth along by two of them, 36 degrees a turn of the crank, and slides over it the other way", SKIP, () => {
  for (const [free, way] of [["+z", 1], ["-z", -1]] as const) {
    const { view, findings, train, run, angles } = turned(ratchet({ free }));
    assert.deepEqual([said(findings), said(findings, "warning")], [[], []], free);
    assert.deepEqual([train.travel, train.ends], [null, [null, null]]);
    const [arm, wheel] = [angles("arm"), angles("wheel")];
    near(Math.max(...arm) - Math.min(...arm), SWING, 0.2, "the arm");
    // The arm takes the wheel along the one way and leaves it where it is the other.
    for (let k = 1; k < arm.length; k += 1) {
      const [by, on] = [arm, wheel].map((list) => way * (list[k] - list[k - 1]));
      near(on, Math.max(0, by), 0.4, `${free}: the wheel up to ${run.at[k]}, while the arm goes ${by}`); // it may turn round between two positions
      assert.ok(on > -0.01, `${free}: the wheel goes back by ${on} up to ${run.at[k]}`);
    }
    // The hand is followed until the wheel has come round, which takes nine turns.
    near(run.at.at(-1)!, 9 * 360, 0.01, "of the crank");
    near(way * wheel.at(-1)!, 9 * SWING, 1, "of the wheel, as its pawl goes");

    const [step, ...others] = train.steps!;
    assert.deepEqual([others, labelled(view, step.part), step.teeth, step.of], [[], "wheel", 2, 20]);
    near(step.turns!, 1, 1e-6, "turns of the crank to a swing");
    near(step.lost, SWING - 36, 0.1, "degrees lost");
    assert.deepEqual(step.shafts.map((s) => s.degrees), [36]);
  }
  assert.match(told(ratchet()), /, steps wheel:\d+ \(32269\) 36 degrees a turn, 2 of 20 teeth; 4\.7 degrees of the swing are lost$/);
});

test("a wheel of 40 teeth makes the same 36 degrees, and nothing behind a pawl has an rpm", SKIP, () => {
  const { view, findings, train } = turned(ratchet({ teeth: 40, behind: true }));
  assert.deepEqual(said(findings), []);
  const [step] = train.steps!;
  assert.deepEqual([step.teeth, step.of], [4, 40]);
  // A gear of 8 teeth on the wheel's shaft turns one of 24.
  assert.deepEqual(step.shafts.map((s) => [s.parts.map((id) => labelled(view, id)).filter((l) => l === "wheel" || l === "bar"), Math.round(s.degrees * 1000) / 1000]), [[["wheel"], 36], [["bar"], 12]]);
  assert.deepEqual(train.shafts.map((s) => labelled(view, s.parts[0])), ["crank-shaft"], "the shafts with a ratio and a speed");
  assert.doesNotMatch(told(ratchet({ teeth: 40, behind: true })), /rpm|\(3:1\)/);

  const slow = turned(ratchet({ slow: true })).train;
  assert.equal(slow.steps![0].teeth, 2);
  near(slow.steps![0].turns!, 3, 1e-6, "turns of the hand to a swing behind 8 and 24 teeth");
  assert.match(told(ratchet({ slow: true })), / 36 degrees every 3 turns, 2 of 20 teeth/);
});

test("a second pawl on the frame keeps the wheel from turning back", SKIP, () => {
  // On the bar behind the wheel a hand turns it on, and past the pawl of the frame not back.
  const both = ratchet({ pawls: ["arm", "frame"], behind: true });
  const { train, findings } = turned(both);
  assert.deepEqual([said(findings), said(findings, "warning"), train.steps![0].teeth], [[], [], 2], "the pawl of the frame lets the steps pass");
  const hand = (m: Model): Turned => {
    const json = toModelJson(m);
    for (const p of json.parts) {
      delete p.function;
      if (p.label === "bar") p.function = "Back";
    }
    return turned(json);
  };
  const held = hand(ratchet({ pawls: ["frame"], behind: true }));
  assert.equal(held.train.travel, null, "it comes round the one way");
  assert.match(held.train.ends.find((e) => e !== null)!, /^the ratchet of \S+ \(32062\) and \S+ \(32269\) holds it$/);
  assert.ok(held.angles("wheel").at(-1)! > 359, "counter-clockwise, as it is said to go on");
  assert.deepEqual(hand(ratchet({ pawls: [], behind: true })).train.ends, [null, null]);
});

test("a winch that a pawl holds turns the way its gear is said to go on, and the other way not", SKIP, () => {
  for (const [free, way] of [["+z", 1], ["-z", -1]] as const) {
    const { findings, train, run, angles } = turned(winch({ free }));
    assert.deepEqual([said(findings), said(findings, "warning")], [[], []], free);
    near(run.at.at(-1)!, 3 * 360, 0.01, "of the handle");
    near(way * angles("drum").at(-1)!, 360, 0.01, "of the drum");
    assert.equal(train.shafts.length, 2, "the gears turn the drum, so it has its ratio");
    assert.deepEqual([train.travel, train.steps, train.ends[1]], [null, undefined, null]);
    assert.match(told(winch({ free })), new RegExp(`turns drum:\\d+ \\(41677\\) with 3 more parts \\(3:1\\) ${way === 1 ? "ccw" : "cw"} from the front, .*; the other way the ratchet of pawl:\\d+ \\(32062\\) and wheel:\\d+ \\(32269\\) holds it$`));
  }
  const open = turned(winch({ held: false }));
  assert.deepEqual(open.train.ends, [null, null]);
  assert.match(said(open.findings)[0], /^sweep-collision: the teeth of \S+ \(32269\) cut /, "a part in the teeth of which nothing is said");
});

test("two pawls that hold a wheel either way let nothing turn it", SKIP, () => {
  const s = winch();
  const json = toModelJson(s);
  const pawl = json.parts.find((p) => p.label === "pawl")!;
  json.parts.push({ ...pawl, id: "p99", label: "against", works: { ...pawl.works!, free: pawl.works!.free.map((v) => -v) as typeof pawl.position } });
  const { findings } = checkMotion(new ModelView(json));
  const [found] = said(findings);
  assert.match(found, /^locked: .*the ratchet of /);
});

test("a pawl whose lever lets go the way it is said to hold is told so", SKIP, () => {
  for (const [free, leans] of [["+z", "-z"], ["-z", "+z"]] as const) {
    const { view, findings } = turned(winch({ free, leans }));
    const [{ severity, code, message, fix, parts }, ...others] = findings.filter((f) => f.severity !== "info");
    assert.deepEqual([others, severity, code, parts.map((p) => labelled(view, p.id))], [[], "warning", "pawl-way", ["pawl", "wheel"]], free);
    assert.match(message, /^\S+ \(32062\) is said to hold \S+ \(32269\) as its pawl, but the teeth push it out that way and catch it the other way$/);
    assert.equal(fix, "Give the opposite side as `free`, or hang the pawl the other way round.");
  }
  // A lever that lies along the way of the teeth to within 1 LDU is not judged.
  const along = toModelJson(ratchet({ teeth: 40 }));
  const works = along.parts.find((p) => p.label === "pawl")!.works!;
  works.free = works.free.map((v) => 0 - v) as typeof works.free;
  assert.deepEqual(said(turned(along).findings, "warning"), []);
});

test("a pawl that no hinge lets out of the teeth is told so", SKIP, () => {
  for (const free of ["+z", "-z"] as const) {
    const s = new Sketch("fast", { stepLimit: null, buy: true });
    s.beam("41239", [-6, 0, 0], "+x", { axis: "z", label: "frame" });
    s.on("3707", [0, 0, 1], "z");
    const wheel = s.on("32270", [0, 0, 1], "z", { label: "wheel" });
    s.beam("41677", [0, 0, -1.25], "+y", { axis: "z", function: "Winch" });
    s.on("3673", [1, 0, 0.5], "z", { label: "pawl", works: { as: "pawl", on: wheel, free } });
    s.step("");
    const { findings } = turned(s.build());
    const [found, ...others] = said(findings, "warning").filter((text) => text.startsWith("pawl-"));
    assert.deepEqual([said(findings), others], [[], []], free);
    assert.match(found, /^pawl-fast: \S+ \(3673\) is said to let \S+ \(32270\) turn on past it as its pawl, but no hinge lets it out of the teeth$/);
  }
});

test("a pawl is told of whichever trait is asked first", SKIP, () => {
  const m = toModelJson(winch({ leans: "-z" }));
  const swept = new ModelView(m);
  checkMotion(swept);
  for (const trait of [(view: ModelView) => RATCHET.still!(view, []), (view: ModelView) => RATCHET.doubts!(view)]) {
    const told = trait(swept);
    assert.equal(told.length, 1);
    assert.deepEqual(trait(new ModelView(m)), told);
  }
});

test("a gear that only a pawl holds is not loose, and what the pawl hangs on is where one pin alone holds it", SKIP, () => {
  const loose = (m: Model): string[] => {
    const { findings } = checkMotion(new ModelView(idle(m)));
    assert.deepEqual(said(findings), []);
    return said(findings, "warning").filter((text) => text.startsWith("loose: "));
  };
  assert.deepEqual(loose(winch()), []);
  assert.match(loose(winch({ held: false }))[0], /^loose: \S+ \(32269\) with 6 more part\(s\) can move by itself/);
  const [found, ...others] = loose(winch({ bracket: ["3673"] }));
  assert.deepEqual(others, []);
  assert.match(found, /^loose: \S+ \(32316\) with \d+ more part\(s\) can move by itself/);
});

test("a pawl that gives way before it holds what a drive turns is told so", SKIP, () => {
  // One pin lets the beam turn that the pawl hangs on, also where it does so by friction alone; two hold it.
  for (const [bracket, codes] of [[["3673"], ["loose", "pawl-idle"]], [["2780"], ["pawl-idle"]], [["2780", "2780"], []]] as const) {
    const { findings, train } = turned(winch({ bracket: [...bracket] }));
    const warned = findings.filter((f) => f.severity === "warning");
    assert.deepEqual([said(findings), warned.map((f) => f.code), train.ends.filter((e) => e !== null).length], [[], codes, codes.length > 0 ? 0 : 1], bracket.join());
    for (const { message } of warned.filter((f) => f.code === "pawl-idle")) assert.match(message, /^\S+ \(32062\) is said to hold \S+ \(32269\) as its pawl, but the hand on \S+ \(41677\) turns that gear and the pawl never holds it$/);
  }
});

test("a cam that swings an arm steps the wheel by whole teeth", SKIP, () => {
  // It swings the arm by 19.2 degrees, more than a tooth of 24 and less than one of 12.
  for (const pawl of ["+z", "-z"] as const) for (const [teeth, taken, on] of [[24, 1, 15], [12, 0, 0]] as const) {
    const what = `${teeth} teeth, ${pawl}`;
    const { findings, train } = turned(cam({ follower: "roller", pawl, teeth }));
    assert.deepEqual(said(findings), [], what);
    const [step, ...others] = train.steps!;
    assert.deepEqual([others, step.teeth, step.of, step.shafts.map((s) => Math.round(s.degrees * 1e6) / 1e6)], [[], taken, teeth, [on]], what);
    near(step.turns!, 1, 1e-6, "turns of the cam to a swing");
    near(step.lost, 19.2 - on, 0.1, `${what}, degrees lost`);
  }
});

test("a pawl whose tip meets no tooth is told by how much it misses", SKIP, () => {
  const off = (m: Model): Finding => {
    const [found, ...others] = turned(m).findings.filter((f) => f.code === "pawl-off");
    assert.deepEqual([others, found.severity], [[], "error"]);
    return found;
  };
  // The end of the axle lies 0.05 studs or less off the pitch circle where it stands between the teeth, and 0.1 are allowed.
  assert.deepEqual(turned(ratchet({ off: 0.1 })).findings.filter((f) => f.code === "pawl-off"), []);
  for (const [by, how, to] of [[0.3, "0.25 studs outside", "nearer to"], [-0.3, "0.32 studs inside", "further from"]] as const) {
    const { message, fix } = off(ratchet({ off: by }));
    assert.match(message, new RegExp(`^\\S+ \\(32062\\) is to hold \\S+ \\(32269\\) as its pawl, but its end stands ${how} the pitch circle of the teeth$`));
    assert.equal(fix, `Move its end ${to} the gear's shaft, to 1.25 studs from it.`);
  }
  const changed = (change: (json: ModelJson) => void): Finding[] => {
    const json = toModelJson(ratchet());
    change(json);
    return checkMotion(new ModelView(json)).findings.filter((f) => f.code === "pawl-off");
  };
  const pawlOf = (json: ModelJson) => json.parts.find((p) => p.label === "pawl")!;
  const cases: [(json: ModelJson) => void, RegExp][] = [
    [(json) => void (pawlOf(json).position = [...pawlOf(json).position.slice(0, 2), -120] as [number, number, number]), /but the two stand beside each other along its shaft$/],
    [(json) => void (pawlOf(json).works!.on = json.parts.find((p) => p.label === "arm")!.id), /\(32524\) as its pawl, but that is no spur or double bevel gear fast on its shaft$/],
    [(json) => void (pawlOf(json).works!.free = [0, 1, 0]), /but that turns about another axis than `free` gives$/],
  ];
  for (const [change, message] of cases) {
    const [found] = changed(change);
    assert.match(found.message, message);
  }
});

test("a role no kind has is refused with those there are", SKIP, () => {
  const [fault, ...others] = ((): Model["faults"] => {
    const s = new Sketch("roles");
    const wheel = s.on("32269", [0, 0, 0], "z");
    s.on("3713", [2, 0, 0], "z", { works: { as: "latch", on: wheel, free: "+z" } });
    s.on("3713", [4, 0, 0], "z", { works: { as: "pawl", on: wheel, free: "z" } });
    s.on("3713", [6, 0, 0], "z", { works: { as: "follower", on: wheel, free: "y" } });
    s.layer([[0, 0]], 0, { works: { as: "pawl", on: wheel, free: "+z" } });
    s.step("");
    return s.build().faults;
  })();
  assert.deepEqual([fault.message, fault.fix], ['a part does not work as "latch"', 'There are "follower", that something presses on a cam, such as a rubber band that pulls it to the side `free`; "pawl", in the teeth of a gear, which turns on past it one way alone.']);
  assert.deepEqual(others.map((f) => f.message), ['"z" does not say which way 32269 goes on', '"y" does not say which way it is pressed on 32269', "it is a layer of parts, and only a single part works on another"]);
});

test("a pawl keeps its role in a submodel, and holds the other way round in its mirror image", SKIP, () => {
  const wound = (mirror: boolean, free: "+z" | "-z"): number => {
    const inner = new Sketch("drive", { stepLimit: null, buy: true });
    const wheel = inner.on("32269", [0, 0, 1], "z", { label: "wheel" });
    inner.on("32062", [1.5, 0, 1.5], "z", { label: "pawl", works: { as: "pawl", on: wheel, free } });
    inner.beam("41239", [-6, 0, 0], "+x", { axis: "z", label: "frame" });
    inner.on("3705", [0, 0, 0], "z");
    inner.beam("41677", [0, 0, -1.25], "+y", { axis: "z", function: "Turn" });
    inner.step("");
    const s = new Sketch("outer", { stepLimit: null, buy: true });
    s.place(inner, [3, 1, 2], { turn: 90, ...(mirror ? { mirror: "x" as const } : {}) });
    s.step("");
    const model = s.build();
    assert.deepEqual(model.faults.filter((f) => !f.note), []);
    const { view, run } = turned(model);
    const { analysis: { mech } } = solveMotion(view);
    const body = mech.bodyOf(view.parts.find((p) => p.label === "wheel")!.id);
    const frame = mech.bodyOf(view.parts.find((p) => p.label === "frame")!.id);
    const k = run.at.findIndex((v) => v > 20);
    const [r, f] = [run.states[k].moves[body].rotation, run.states[k].moves[frame].rotation];
    return Math.sign(r[2] - r[6] - (f[2] - f[6])) || Math.sign(r[7] - r[5] - (f[7] - f[5]));
  };
  assert.deepEqual([wound(false, "-z"), wound(true, "+z"), wound(true, "-z")], [-1, -1, 1].map((way) => way * wound(false, "+z")));
});

test("a designer learns of a pawl where the gear of a winch or a part that sets use as one is looked up", SKIP, async () => {
  for (const [id, lead] of [["94925", "A pawl in its teeth holds it one way, as on a winch"], ["32269", "A pawl in its teeth holds it one way"], ["3647", "A pawl in its teeth"], ["3713", "As a winch's pawl, its end in a gear's teeth"], ["32039", "As a winch's pawl"]] as const) {
    const [says, ...others] = (await lookup(["part", id])).split("\n").filter((line) => line.includes('works: { as: "pawl", on: gear, free: "+z" }'));
    assert.deepEqual(others, [], id);
    assert.ok(says.startsWith(`- ${lead}`), says);
    assert.match(says, /The check follows the steps and the way its lever holds\. It cannot say what load, nor that it falls in: use a spring or its weight\.$/);
    assert.ok(says.length <= 302, String(says.length)); // 300 characters after "- "
  }
  // A clutch gear turns free on its shaft, a slip gear slips in the pawl's hold, and these have no straight teeth all the way round.
  for (const id of ["6542a", "76019", "6589", "3650a", "4716", "3743", "32072", "48452cx1"]) assert.doesNotMatch(await lookup(["part", id]), /pawl/, id);
});
