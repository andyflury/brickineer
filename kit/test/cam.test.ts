import { test } from "node:test";
import assert from "node:assert/strict";
import { worldPoint } from "../../engine/src/dsl/placement.ts";
import { meshOf } from "../../engine/src/catalog/voxels.ts";
import { catalogPart } from "../../engine/src/catalog/load.ts";
import { checkMotion } from "../../engine/src/checks/motion.ts";
import type { MotionReport, Train } from "../../engine/src/checks/motion.ts";
import type { Moved } from "../../engine/src/checks/drives.ts";
import { analyse, Mechanism } from "../../engine/src/checks/mechanism/solver.ts";
import { solveMotion } from "../../engine/src/checks/mechanism/sweep.ts";
import type { Run } from "../../engine/src/checks/mechanism/sweep.ts";
import type { Finding } from "../../engine/src/checks/report.ts";
import { runChecks } from "../../engine/src/checks/run.ts";
import { shortReport } from "../../engine/src/checks/short.ts";
import { ModelView } from "../../engine/src/checks/view.ts";
import { toModelJson } from "../../engine/src/dsl/export.ts";
import type { ModelJson } from "../../engine/src/dsl/export.ts";
import type { Model } from "../../engine/src/dsl/model.ts";
import { lookup } from "../../engine/src/lookup/lookup.ts";
import { near, said } from "../../test/fixtures/assert.ts";
import { cam, camBeside, camFarPawl, camFloat, camGeared, camPair, camRow } from "../../test/fixtures/rigs/cam.ts";
import { movePoint } from "../../engine/src/math.ts";
import type { Vec3 } from "../../engine/src/math.ts";
import { NO_GEOMETRY } from "../../test/fixtures/workspace.ts";

const SKIP = { skip: NO_GEOMETRY };
const DEGREES = 180 / Math.PI;


interface Turned {
  view: ModelView;
  findings: Finding[];
  train: Train & { moved: Moved[] };
  run: Run; // of the crank, the motor or the cylinder
  led: string[][]; // the labels of the parts that each relation by place ties
  gaps: (k: number) => number[]; // LDU by which each of these pairs is apart at a position
  lift: (label: string, degrees: number) => number; // LDU a part stands higher than drawn at the position of the crank nearest to these degrees
  outline: (label: string, k: number) => Point[]; // the convex outline of a part's drawing from the front at a position
}

type Point = [number, number];

const outlines = new WeakMap<ModelView, Map<string, Vec3[]>>();

// The corners of a part's drawing as built, seen from the front, in their order round it.
function outlineOf(view: ModelView, id: string): Vec3[] {
  const known = outlines.get(view) ?? new Map<string, Vec3[]>();
  outlines.set(view, known);
  if (!known.has(id)) {
    const part = view.part(id);
    const { triangles } = meshOf(part.catalog);
    const points = Array.from({ length: triangles.length / 3 }, (_, n) => worldPoint(part, [triangles[3 * n], triangles[3 * n + 1], triangles[3 * n + 2]]).map((v) => Math.round(v * 1e4) / 1e4) as Vec3).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const half = (list: Vec3[]): Vec3[] => {
      const out: Vec3[] = [];
      for (const p of list) {
        while (out.length > 1 && (out.at(-1)![0] - out.at(-2)![0]) * (p[1] - out.at(-2)![1]) - (out.at(-1)![1] - out.at(-2)![1]) * (p[0] - out.at(-2)![0]) <= 1e-9) out.pop();
        out.push(p);
      }
      return out.slice(0, -1);
    };
    known.set(id, [...half(points), ...half(points.toReversed())]);
  }
  return known.get(id)!;
}

// How far two convex outlines are apart, along the side of either that parts them most; below 0 one is in the other.
const apart = (a: Point[], b: Point[]): number => Math.max(...[[a, b], [b, a]].flatMap(([own, other]) => own.map(([x, y], k) => {
  const [u, v] = [own[(k + 1) % own.length][0] - x, own[(k + 1) % own.length][1] - y];
  return Math.min(...other.map(([p, q]) => ((p - x) * v - (q - y) * u) / Math.hypot(u, v)));
})));

// How far the corner of a part that moves most is from one position to another, LDU.
const between = ({ outline }: Turned, label: string, from: number, to: number): number => {
  const [a, b] = [outline(label, from), outline(label, to)];
  return Math.max(...a.map(([x, y], n) => Math.hypot(b[n][0] - x, b[n][1] - y)));
};

// The position of the drive nearest to these degrees.
const at = ({ run }: Turned, degrees: number): number => run.at.reduce((best, v, k) => (Math.abs(v - degrees) < Math.abs(run.at[best] - degrees) ? k : best), 0);

// The nearer of these pairs of a cam and what rides on it touches at every position, and none is entered, by the two drawings. Two that are drawn up to 1 LDU off each other touch so far apart.
function rides(t: Turned, pairs: [cam: string, follower: string][], what: string): void {
  const off = ([c, f]: [string, string], k: number): number => apart(t.outline(c, k), t.outline(f, k));
  const drawn = pairs.map((pair) => off(pair, t.run.at.indexOf(0))).map((v) => (Math.abs(v) <= 1 ? v : 0));
  t.run.at.forEach((v, k) => near(Math.min(...pairs.map((pair, n) => off(pair, k) - drawn[n])), 0, 0.05, `${what}, the nearer cam at ${v.toFixed(0)}`));
}

function turned(m: Model): Turned {
  const view = new ModelView(toModelJson(m));
  const { findings, data } = checkMotion(view);
  const { analysis: { mech, net }, drivers: [crank, ...others] } = solveMotion(view);
  assert.deepEqual(others, []);
  const [run] = crank.runs;
  const idOf = (label: string): string => view.parts.find((p) => p.label === label)!.id;
  return {
    view, findings, train: (data as MotionReport).trains[0] as Turned["train"], run,
    led: net.couplings.filter((c) => c.gap).map((c) => c.parts.map((p) => view.part(p).label!)),
    gaps: (k) => net.couplings.filter((c) => c.gap).map((c) => c.gap!((p) => run.states[k].moves[mech.bodyOf(p)])),
    lift: (label, degrees) => {
      const k = run.at.reduce((best, v, i) => (Math.abs(v - degrees) < Math.abs(run.at[best] - degrees) ? i : best), 0);
      const { position, id } = view.part(idOf(label));
      const { rotation: r, shift } = run.states[k].moves[mech.bodyOf(id)];
      return position[1] - (r[3] * position[0] + r[4] * position[1] + r[5] * position[2] + shift[1]);
    },
    outline: (label, k) => outlineOf(view, idOf(label)).map((p) => movePoint(run.states[k].moves[mech.bodyOf(idOf(label))], p)).map(([x, y]): Point => [x, y]),
  };
}


// How high the drawing of the cam reaches over the hole it turns on, turned by these degrees from where its round part looks up.
function heightOf(degrees: number): number {
  const { triangles } = meshOf(catalogPart("6575"));
  const { mid } = catalogPart("6575").connectors.find((c) => c.name === "axlehole1")!;
  const [x, y] = [Math.sin(degrees / DEGREES), Math.cos(degrees / DEGREES)];
  let most = 0;
  for (let t = 0; t < triangles.length; t += 3) most = Math.max(most, (triangles[t] - mid[0]) * x - (triangles[t + 1] - mid[1]) * y);
  return most;
}

test("a cam lifts its follower by 20 LDU and lets it down in one turn of the crank", SKIP, () => {
  const { findings, train, run, led, lift } = turned(cam());
  assert.deepEqual([said(findings), said(findings, "warning")], [[], []]);
  assert.deepEqual(led, [["cam", "follower"]]);
  assert.deepEqual([train.travel, train.ends], [null, [null, null]]); // once round, and nothing stops it
  assert.deepEqual([0, 90, 180, 270].map((v) => Math.round(heightOf(v))), [19, 19, 39, 19]);
  for (const v of [0, 90, 180, 270]) near(lift("follower", v), heightOf(v) - heightOf(0), 0.1, `at ${v} degrees`);
  near(lift("follower", 360), 0, 0.02, "after the turn");
  assert.ok(run.at.slice(1).every((v, k) => v - run.at[k] <= 5), "no two positions further than 5 degrees apart");
  assert.deepEqual(train.moved.map((m) => [m.how, m.parts]), [["slides", 3]]);
  near(train.moved[0].by, 20, 0.1, "its way");
});

test("the short report says how far the cam lifts what rests on it", SKIP, () => {
  const view = new ModelView(toModelJson(cam()));
  assert.match(shortReport([runChecks(view.json, { only: "kinematics" })], [view.json], "report.json"), /hand on crank:\d+ \(6632\) "Turn" turned cw from the front, .*, slides follower:\d+ \(3706\) by 1 stud$/m);
});

test("a cam moves what swings on a hinge and what rolls on its rim, whichever way it is drawn", SKIP, () => {
  // How far the arm turns between the round part of the rim and the crest, 19 and 39 LDU from the shaft, on its hinge 3 studs beside and 2 above that: by the line of its long side, 9 LDU from its middle, and by the middle of a bush of 7 LDU radius, 3 studs from the hinge.
  const far = 20 * Math.hypot(3, 2);
  const angles = { arm: (rim: number) => Math.asin((rim + 9) / far), roller: (rim: number) => Math.acos((far ** 2 + 60 ** 2 - (rim + 7) ** 2) / (2 * far * 60)) };
  for (const follower of ["arm", "roller"] as const) for (const crest of [false, true]) {
    const what = `${follower}, ${crest ? "crest" : "round"}`;
    const { findings, led, train, lift } = turned(cam({ follower, crest }));
    assert.deepEqual([said(findings), said(findings, "warning")], [[], []], what);
    assert.deepEqual(led, [["cam", "follower"]], what);
    assert.deepEqual(train.moved.map((m) => m.how), ["swings"], what);
    near(train.moved[0].by, (angles[follower](39) - angles[follower](19)) * DEGREES, 0.2, what);
    assert.ok(lift("follower", 180) * (crest ? -1 : 1) > 15, what);
    near(lift("follower", 360), 0, 0.05, what);
  }
});

test("a bare axle on a cam slides and is told as what the drive moves", SKIP, () => {
  const { findings, led, train } = turned(cam({ follower: "bare rod" }));
  assert.deepEqual([said(findings), said(findings, "warning"), led], [[], [], [["cam", "follower"]]]);
  assert.deepEqual(train.moved.map((m) => [m.how, m.parts, Math.round(m.by)]), [["slides", 1, 20]]);
});

test("what stands over the follower is met", SKIP, () => {
  const [found, ...others] = said(turned(cam({ over: true })).findings);
  assert.deepEqual(others, []);
  assert.match(found, /^sweep-collision: \S+ \(6632\) and \S+ \(32316\) overlap by /);
});

test("a follower drawn 3 LDU off the rim is told so", SKIP, () => {
  for (const [off, way] of [[3, "off"], [-3, "into"]] as const) {
    const { findings, led } = turned(cam({ off }));
    assert.deepEqual(led, [], way);
    const [found, ...others] = findings.filter((f) => f.code === "cam-apart");
    assert.deepEqual([others, found.severity, found.parts.map((p) => p.part)], [[], "warning", ["3706", "6575"]]);
    assert.match(found.message, new RegExp(`^\\S+ \\(3706\\) is drawn 3\\.0 LDU ${way} the rim of cam \\S+ \\(6575\\)`));
    assert.match(found.fix, off > 0 ? /3\.0 LDU, 0\.15 studs, nearer to the cam/ : /3\.0 LDU, 0\.15 studs, away from the cam/);
  }
  // Up to 1 LDU off it follows, and stays as far off.
  const { findings, led, lift } = turned(cam({ off: 1 }));
  assert.deepEqual([said(findings), led], [[], [["cam", "follower"]]]);
  near(lift("follower", 180), 20, 0.1, "drawn 1 LDU off");
});

test("a follower on two cams out of step rides on the higher one, lifted twice a turn", SKIP, () => {
  for (const drive of ["hand", "motor"] as const) for (const by of [90, 180]) {
    const what = `${drive}, ${by} degrees apart`;
    const t = turned(camPair({ apart: by, crest: by === 180, drive })); // half a turn apart one of the two always has its crest up
    assert.deepEqual([said(t.findings), t.train.travel, t.train.ends], [[], null, [null, null]], what);
    assert.ok(!t.findings.some((f) => f.code === "no-return"), what);
    assert.deepEqual(t.led, [["cam 1", "follower"], ["cam 2", "second rod"]], what);
    near(t.train.moved[0].by, 20, 0.1, `${what}, its way`);
    const heights = t.run.at.map((v) => t.lift("follower", v));
    const middle = Math.min(...heights) + 10;
    assert.equal(heights.filter((h, k) => h > middle && heights.at(k - 1)! <= middle).length, 2, `${what}, how often it rises`);
    rides(t, [["cam 1", "follower"], ["cam 2", "second rod"]], what);
  }
});

test("a cylinder lifts a follower on two cams through its whole stroke", SKIP, () => {
  const t = turned(camPair({ drive: "cylinder" }));
  assert.deepEqual(said(t.findings), []);
  const [from, to] = t.train.travel!;
  near(from, 0, 0.1, "drawn in");
  near(to, 38, 0.1, "its stroke");
  rides(t, [["cam 1", "follower"], ["cam 2", "second rod"]], "cylinder");
});

test("two cams in step lift their follower as one does", SKIP, () => {
  const [one, two] = [turned(cam()), turned(camPair({ apart: 0 }))];
  assert.deepEqual([said(two.findings), said(two.findings, "warning"), two.led.length], [[], [], 2]);
  assert.equal(one.run.at.length, two.run.at.length);
  for (const v of one.run.at) near(two.lift("follower", v), one.lift("follower", v), 0.01, `at ${v} degrees`);
});

test("two arms tied together ride on whichever cam is higher", SKIP, () => {
  const t = turned(camPair({ arms: true }));
  assert.deepEqual([said(t.findings), said(t.findings, "warning"), t.train.travel], [[], [], null]);
  assert.deepEqual(t.led, [["cam 1", "follower"], ["cam 2", "second arm"]]);
  assert.deepEqual((checkMotion(t.view).data as MotionReport).freedoms.filter((f) => f.held === "one way").length, 1);
  rides(t, [["cam 1", "follower"], ["cam 2", "second arm"]], "arms");
});

test("a follower that nothing brings back stays where it is pushed, and the check says so", SKIP, () => {
  for (const [follower, by] of [["rod", 90], ["rod", 180], ["arm", 90], ["arm", 180], ["seesaw", 0]] as const) {
    const what = `${follower}, turned ${by}`;
    const t = turned(cam({ follower, turned: by }));
    assert.deepEqual(said(t.findings), [], what);
    const [found, ...others] = t.findings.filter((f) => f.severity === "warning");
    assert.deepEqual([others, found.code], [[], "no-return"], what);
    assert.match(found.message, /^the cam p\d+ \(6575\) only pushes p\d+ \((?:3706|32525)\), and neither its weight nor a spring presses it on, so it stays where it was pushed to$/, what);
    assert.equal(found.fix, "Turn the two so that it falls back by its weight, let a spring press it on, or state what draws it back, as `lookup part 6575` says.");
    // It goes as far as the crest pushes it, and no way back.
    const [far, end] = [t.run.at.map((_, k) => between(t, "follower", 0, k)), t.run.at.length - 1];
    const top = far.findIndex((v) => v > far[end] - 0.05);
    near(t.run.at[top], 180, 20, `${what}, where the crest stands`);
    near(apart(t.outline("cam", top), t.outline("follower", top)), 0, 0.05, `${what}, on the crest`);
    assert.ok(far[top] > 15, what);
    for (let k = top; k <= end; k += 1) near(between(t, "follower", k, end), 0, 0.05, `${what}, at ${t.run.at[k].toFixed(0)}`);
    if (follower === "rod") near(t.train.moved[0].by, 20, 0.1, `${what}, its way`);

    // Drawn on the crest it has been pushed already. An arm turned by 90 hangs there on the other side of its hinge, from which its weight lays it on the cam.
    if (follower === "arm" && by === 90) continue;
    const pushed = turned(cam({ follower, turned: by, crest: true }));
    assert.deepEqual([said(pushed.findings), said(pushed.findings, "warning").map((text) => text.split(":")[0])], [[], ["no-return"]], `${what}, from the crest`);
    // An arm is pushed furthest a little beside the crest.
    assert.ok(pushed.train.moved.every((m) => follower !== "rod" && m.by < 0.5), `${what}, from the crest: ${JSON.stringify(pushed.train.moved)}`);
  }
});

test("its weight, a shock absorber or a stated band brings a follower back", SKIP, () => {
  const rigs: [string, Model][] = [
    ["a rod", cam()], ["a leaning rod", cam({ turned: 45 })], ["an arm", cam({ follower: "arm" })], ["a hanging arm", cam({ follower: "arm", turned: 79 })],
    ["a sprung arm on its side", cam({ follower: "arm", turned: 90, sprung: true })], ["a sprung arm upside down", cam({ follower: "arm", turned: 180, sprung: true })],
    ["a rod on a band", cam({ turned: 90, band: "-y" })], ["a rod on a band in a mirror image", cam({ turned: 90, band: "-y" }).mirrored("x")],
  ];
  for (const [what, m] of rigs) {
    const t = turned(m);
    assert.deepEqual([said(t.findings), said(t.findings, "warning")], [[], []], what);
    assert.ok(between(t, "follower", 0, at(t, 180)) > 15, what);
    near(between(t, "follower", 0, t.run.at.length - 1), 0, 0.05, `${what}, after the turn`);
    rides(t, [["cam", "follower"]], what);
  }
  // A band that would draw it off the cam brings nothing back.
  assert.deepEqual(said(turned(cam({ turned: 90, band: "+y" })).findings, "warning").map((text) => text.split(":")[0]), ["follower-way", "no-return"]);
});

test("a second follower on a camshaft takes nothing from one that rides on two cams", SKIP, () => {
  for (const drive of ["hand", "motor"] as const) {
    const t = turned(camPair({ arms: true, third: true, drive }));
    assert.deepEqual([said(t.findings), said(t.findings, "warning"), t.train.travel, t.train.ends], [[], [], null, [null, null]], drive);
    assert.deepEqual(t.led, [["cam 1", "follower"], ["cam 2", "second arm"], ["cam 3", "third arm"]]);
    rides(t, [["cam 1", "follower"], ["cam 2", "second arm"]], `${drive}, the pair`);
    rides(t, [["cam 3", "third arm"]], `${drive}, the third`);
  }
});

test("a part with two movements rests on the two of three cams that hold it", SKIP, () => {
  for (const degrees of [[0, 90, 90], [0, 30, 330], [0, 285, 75]] as const) {
    const what = degrees.join(" ");
    const t = turned(camFloat(degrees));
    assert.deepEqual([said(t.findings), t.train.travel, t.train.ends, t.led.length], [[], null, [null, null], 3], what);
    const gaps = t.run.at.map((_, k) => t.gaps(k));
    for (const [k, own] of gaps.entries()) {
      assert.ok(Math.min(...own) > -0.05, `${what}, entered at ${t.run.at[k].toFixed(0)}: ${own.join()}`);
      assert.ok(own.filter((v) => v < 0.05).length >= 2, `${what}, held at ${t.run.at[k].toFixed(0)}: ${own.join()}`);
    }
  }
});

test("two followers that gears tie to each other ride on whichever cam holds them", SKIP, () => {
  for (const apart of [0, 90]) {
    const t = turned(camGeared(apart));
    assert.deepEqual([t.findings.filter((f) => f.code === "no-return"), t.train.travel, t.train.ends, t.led], [[], null, [null, null], [["cam 1", "arm 1"], ["cam 2", "arm 2"]]], String(apart));
    t.run.at.forEach((v, k) => near(Math.min(...t.gaps(k)), 0, 0.1, `${apart} apart, the nearer cam at ${v.toFixed(0)}`));
  }
});

test("a fork round a cam is pushed both ways, and nothing has to bring it back", SKIP, () => {
  for (const by of [90, 180, 0]) {
    const t = turned(cam({ follower: "fork", turned: by }));
    assert.deepEqual([said(t.findings), said(t.findings, "warning"), t.train.travel], [[], [], null], String(by));
    assert.deepEqual(t.led, [["cam", "follower"], ["cam", "bottom"]], String(by));
    // The cam stands between the two and enters neither.
    t.run.at.forEach((v, k) => assert.ok(Math.min(...t.gaps(k)) > -0.05, `turned ${by}, at ${v.toFixed(0)}: ${t.gaps(k).join()}`));
    if (by === 90) assert.ok(between(t, "follower", at(t, 180), t.run.at.length - 1) > 5, "pushed back");
  }
  // A band keeps the side on the cam to which it pulls.
  for (const [band, side] of [["-y", 0], ["+y", 1]] as const) {
    const t = turned(cam({ follower: "fork", turned: 90, band }));
    assert.deepEqual([said(t.findings), said(t.findings, "warning")], [[], []], band);
    t.run.at.slice(5).forEach((v, k) => near(t.gaps(k + 5)[side], 0, 0.05, `${band}, at ${v.toFixed(0)}`));
  }
});

test("a side of a fork that the cam never reaches brings nothing back", SKIP, () => {
  const wide = cam({ follower: "fork", crest: true, wide: 105, turned: 90 });
  const t = turned(wide);
  assert.deepEqual(t.led, [["cam", "follower"], ["cam", "bottom"]]);
  assert.ok(Math.min(...t.run.at.map((_, k) => t.gaps(k)[1])) > 1, "the far side stays clear");
  assert.deepEqual([said(t.findings), said(t.findings, "warning").map((text) => text.split(":")[0])], [[], ["no-return"]]);
  // Without a drive nothing says which sides the cam reaches.
  const json = toModelJson(wide);
  const still = { ...json, parts: json.parts.map(({ function: _, ...part }) => part) };
  assert.ok(!checkMotion(new ModelView(still as ModelJson)).findings.some((f) => f.code === "no-return"));
});

test("a linkage on a camshaft does not make the analysis try the followers in every combination", SKIP, (t) => {
  const read = t.mock.method(Mechanism.prototype, "rows");
  const readings = (arms: number): number => {
    const view = new ModelView(toModelJson(camRow(arms)));
    read.mock.resetCalls();
    const { mech } = analyse(view, false);
    assert.ok(mech.loops.some((j) => !mech.isPlain(j)), "the rig has a loop of bars that is not plain");
    return read.mock.callCount();
  };
  const [four, eight] = [4, 8].map(readings);
  assert.ok(eight < 4 * four, `the conditions are read ${four} times with 4 arms and ${eight} times with 8`);
});

test("what carries the follower is not the follower", SKIP, () => {
  // The arm's hinge on a beam that a free pin holds: nothing holds that beam, though the arm on it is pressed on the cam.
  const free = turned(cam({ follower: "arm", hung: "3673" }));
  assert.deepEqual([said(free.findings), said(free.findings, "warning").map((text) => text.split(":")[0])], [[], ["loose"]]);
  assert.match(said(free.findings, "warning")[0], /can move by itself: nothing drives or holds it$/);
  // A friction pin holds it, and the arm falls back on its own hinge.
  const held = turned(cam({ follower: "arm", hung: "2780" }));
  assert.deepEqual([said(held.findings), said(held.findings, "warning"), said(held.findings, "info").map((text) => text.split(":")[0])], [[], [], ["can-fold"]]);
  rides(held, [["cam", "follower"]], "on a friction pin");
  // The gear on whose shaft an arm hangs is held by the arm's pawl.
  const geared = turned(cam({ follower: "roller", pawl: "+z", teeth: 24 }));
  assert.deepEqual([said(geared.findings), geared.findings.filter((f) => f.code === "loose")], [[], []]);
});

test("a shaft that a cam steps is followed once round, and what it turns into on the way is met", SKIP, () => {
  const stepped = (free: "+z" | "-z", post: boolean): Turned => turned(cam({ follower: "roller", pawl: free, teeth: 24, post }));
  assert.ok(stepped("+z", false).run.at.at(-1)! >= 24 * 360 * 0.75, "about a tooth a turn");
  // The crest takes the wheel along: what its bar runs into is a collision. By its fall the arm takes it along, and comes to rest there.
  const pushed = turned(cam({ follower: "roller", pawl: "-z", teeth: 24, post: true }));
  assert.deepEqual(said(pushed.findings).map((text) => text.replace(/p\d+/g, "p").split(" overlap")[0]), ["sweep-collision: p (6632) and p (3707)"]);
  const fallen = turned(cam({ follower: "roller", pawl: "+z", teeth: 24, post: true }));
  assert.deepEqual(said(fallen.findings), []);
  assert.match(said(fallen.findings, "warning").join("\n"), /^falls-short: p\d+ \(6632\) comes to rest on p\d+ \(3707\) before p\d+ \(3713\) is back on the cam p\d+ \(6575\), when the hand on p\d+ \(6632\) is at 3\d{3}\.\d degrees$/);
});

test("a cam that turns 25 times for the slowest shaft lifts its follower as far as a slow one", SKIP, () => {
  const t = turned(cam({ follower: "bare rod", slow: 2 }));
  assert.deepEqual([said(t.findings), t.train.travel], [[], null]);
  near(t.run.at.at(-1)!, 25 * 360, 0.01, "of the crank");
  near(t.train.moved[0].by, 20, 0.1, "its way");
  rides(t, [["cam", "follower"]], "25 times as fast");
});

test("a hand that lifts an arm off its cam leaves the cam where it is", SKIP, () => {
  const view = new ModelView(toModelJson(cam({ follower: "arm", lift: true })));
  assert.deepEqual(said(checkMotion(view).findings), []);
  const { analysis: { mech }, drivers } = solveMotion(view);
  const part = (label: string): string => view.parts.find((p) => p.label === label)!.id;
  const [{ states, at: angles }] = drivers.find((d) => d.id === part("follower"))!.runs;
  assert.ok(angles.at(-1)! > 90, String(angles.at(-1)));
  const [first] = states.slice(angles.indexOf(0));
  // Before it has gone so far round that it comes to the cam from below.
  for (const [k, { moves }] of states.entries()) if (angles[k] >= 0 && angles[k] <= 180) moves[mech.bodyOf(part("cam"))].rotation.forEach((v, i) => near(v, first.moves[mech.bodyOf(part("cam"))].rotation[i], 1e-3, `the cam at ${angles[k].toFixed(0)}`));
});

test("where a follower stands comes before what its pawl holds", SKIP, () => {
  for (const free of ["+z", "-z"] as const) {
    const t = turned(camFarPawl(free));
    assert.deepEqual(said(t.findings), [], free);
    // The arm swings by as much as its line does between the round part of the rim and the crest, on a hinge 3 studs beside and 1 above the shaft, and takes the wheel along by all of it, with 9 degrees to a tooth.
    const [low, high] = [19, 39].map((rim) => Math.asin((rim + 9) / (20 * Math.hypot(3, 1))) * DEGREES);
    const [step] = t.train.steps!;
    near(9 * step.teeth + step.lost, high - low, 0.1, `${free}, its swing`);
  }
});

test("what a follower comes to rest on before it is back on its cam is a warning, however it leans", SKIP, () => {
  const codes = (m: Model): string[] => turned(m).findings.filter((f) => f.severity !== "info").map((f) => `${f.severity} ${f.code}`);
  const collar = (by: number, room = 10): Model => cam({ follower: "bare rod", crest: true, collar: room, turned: by });
  assert.deepEqual(codes(collar(0, 25)), [], "a collar that stays clear of the guide");
  for (const by of [0, 58]) {
    const { findings } = turned(collar(by));
    const [found, ...others] = findings.filter((f) => f.severity !== "info");
    assert.deepEqual([others, found.severity, found.code, found.parts.map((p) => p.part)], [[], "warning", "falls-short", ["3713", "64179"]], String(by));
    assert.match(found.message, /^p\d+ \(3713\) comes to rest on p\d+ \(64179\) before p\d+ \(3706\) is back on the cam p\d+ \(6575\), when the hand on p\d+ \(6632\) is at 39\.5 degrees$/);
    assert.equal(found.fix, "Give it room to fall all the way back, or leave it if it is meant to rest there until it is pushed again. What passes it where it rests is not checked.");
  }
  assert.deepEqual(codes(collar(62)), ["warning no-return"], "where its weight does not bring it back");
  // What the push runs it into stays a collision.
  assert.deepEqual(codes(cam({ follower: "rod", over: true, crest: false })), ["error sweep-collision"]);
});

test("what the drive pushes a part into is a collision, also where the part has come to rest there", SKIP, () => {
  const met = (m: Model): [string, string[], string][] => turned(m).findings.filter((f) => f.code === "sweep-collision" || f.code === "falls-short").map((f) => [`${f.severity} ${f.code}`, f.parts.map((p) => p.part).sort(), f.message.match(/ is at (\S+) degrees$/)![1]]);
  // The far side of the cam pushes the fork's collar into its guide, on which it rests first where the fork is upright.
  for (const by of [0, 90, 180]) assert.deepEqual(met(cam({ follower: "fork", crest: true, wide: 67, collar: 10, turned: by })), [["error sweep-collision", ["3713", "64179"], "152.9"]], String(by));
  // A bar on the camshaft lifts the arm by the axle in it, whether or not the arm was falling as the two met.
  for (const [hole, degrees, at] of [[3, 330, "221.9"], [2, 285, "212.1"], [3, 345, "236.7"], [4, 30, "246.6"], [4, 345, "221.9"], [5, 15, "236.7"], [5, 45, "246.6"], [5, 60, "256.4"]] as const) assert.deepEqual(met(cam({ follower: "arm", bar: { hole, degrees } })), [["error sweep-collision", ["3705", "6632"], at]], `hole ${hole}, bar at ${degrees}`);
  // Here the round end of the bar passes under the axle, on which the arm rests until it is gone, and lifts it nowhere.
  assert.deepEqual(met(cam({ follower: "arm", bar: { hole: 4, degrees: 315 } })), [["warning falls-short", ["3705", "6632"], "202.2"]]);
});

// The findings on what is said to be pressed on a cam.
const unheard = (json: ModelJson): Finding[] => checkMotion(new ModelView(json)).findings.filter((f) => f.code.startsWith("follower-"));

test("a follower that rests on no cam is told that what it states counts for nothing", SKIP, () => {
  const off = /^p\d+ \(6632\) is said to be pressed on p\d+ \(6575\), but no part that moves with it rests on that cam, so this counts for nothing$/;
  const other = toModelJson(cam({ band: "-y" }));
  other.parts.find((p) => p.works)!.works!.on = other.parts.find((p) => p.label === "crank")!.id;
  for (const [json, message, fix] of [
    [toModelJson(cam({ band: "-y", off: 8 })), off, "Draw it or a part fixed to it touching the rim, name the cam it rests on as `on`, or take the statement off."],
    [other, /^p\d+ \(6632\) is said to be pressed on p\d+ \(6632\), but that is no cam, so this counts for nothing$/, "Name the cam it rests on as `on`, or take the statement off."],
  ] as const) {
    const [found, ...others] = unheard(json);
    assert.deepEqual([others, found?.severity, found?.code], [[], "warning", "follower-off"]);
    assert.match(found.message, message);
    assert.equal(found.fix, fix);
  }
  for (const m of [cam({ band: "-y" }), camPair()]) assert.deepEqual(unheard(toModelJson(m)), []);
});

test("a follower said to be pressed off its cam is told that this counts for nothing", SKIP, () => {
  const [found, ...others] = unheard(toModelJson(cam({ turned: 90, band: "+y" })));
  assert.deepEqual([others, found?.severity, found?.code], [[], "warning", "follower-way"]);
  assert.match(found.message, /^p\d+ \(6632\) is said to be pressed on p\d+ \(6575\), but `free` points away from that cam, so this counts for nothing$/);
  assert.equal(found.fix, "Give as `free` the way from it to the cam, such as the side to which a rubber band pulls it.");
});

test("a second cam that a follower is drawn into is told, and one it is drawn clear of is not", SKIP, () => {
  const apartOf = (m: Model): Finding[] => turned(m).findings.filter((f) => f.code === "cam-apart");
  assert.deepEqual(apartOf(camPair({ apart: 20, crest: true })), []);
  const [found, ...others] = apartOf(camPair({ apart: 125 }));
  assert.deepEqual([others, found.parts.map((p) => p.part)], [[], ["3706", "6575"]]);
  assert.match(found.message, /^p\d+ \(3706\) is drawn \d\.\d LDU into the rim of cam p\d+ \(6575\)/);
});

test("a frame beside a cam does not follow it", SKIP, () => {
  for (const what of ["beam", "gear", "lever", "roof"] as const) {
    const { findings, led, train } = turned(camBeside(what));
    assert.deepEqual(led, [], what);
    assert.deepEqual(said(findings), [], what);
    assert.deepEqual([findings.filter((f) => f.code === "cam-apart"), train.travel, train.moved], [[], null, []], what);
  }
});

test("a cam that turns five times for the slowest shaft is followed until all has come round", SKIP, () => {
  for (const crest of [false, true]) {
    const { findings, train, run, lift } = turned(cam({ slow: 1, crest }));
    assert.deepEqual([said(findings), train.travel], [[], null]);
    near(run.at.at(-1)!, 5 * 360, 0.01, "of the crank");
    for (const round of [1, 2, 3, 4]) near(Math.abs(lift("follower", (round + 0.5) * 360)), 20, 0.5, `in turn ${round + 1}`);
  }
});

test("a designer learns of a cam where its part is looked up", SKIP, async () => {
  const says = (await lookup(["part", "6575"])).split("\n").find((line) => line.includes("As a cam"))!;
  assert.match(says, /by 2 studs a turn on axlehole0 or axlehole3, 1 on axlehole1, 0\.6 on axlehole2/);
  assert.match(says, /^- As a cam it pushes what rests on its rim, by .*; draw the two touching\. Its weight, a spring or a fork round the cam returns it; for a rubber band state on it `works: \{ as: "follower", on: cam, free: "-x" \}`, the way it pulls\.$/);
  assert.ok(says.length <= 302, String(says.length)); // 300 characters after "- "
  assert.doesNotMatch(await lookup(["part", "32073"]), /As a cam/);
});
