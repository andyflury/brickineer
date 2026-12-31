import { test } from "node:test";
import assert from "node:assert/strict";
import { findCollisions } from "../src/checks/collision.ts";
import { PLAIN } from "../src/checks/mechanism/kind.ts";
import type { MotionKind } from "../src/checks/mechanism/kind.ts";
import { freedomsOf } from "../src/checks/mechanism/solver.ts";
import { solveMotion } from "../src/checks/mechanism/sweep.ts";
import { builtZones } from "../src/checks/mechanism/zones.ts";
import { checkMotion } from "../src/checks/motion.ts";
import type { MotionReport, Train } from "../src/checks/motion.ts";
import type { Finding } from "../src/checks/report.ts";
import { kit } from "../src/kit.ts";
import type { Kit } from "../src/kit.ts";
import { Sketch } from "../src/sketch/sketch.ts";
import type { Point } from "../src/sketch/sketch.ts";
import { COGS, fingerTurn, ovalTurn } from "../../test-kit/motion.ts";
import { viewOf } from "./slats.ts";

const near = (value: number, wanted: number, within: number): void => assert.ok(Math.abs(value - wanted) <= within, `${value}, not ${wanted} within ${within}`);

function motionOf(draw: (s: Sketch) => void): { findings: Finding[]; report: MotionReport } {
  const { findings, data } = checkMotion(viewOf(draw));
  return { findings, report: data as MotionReport };
}

const codesOf = (findings: Finding[]): string[] => findings.filter((f) => f.severity === "error").map((f) => f.code);
const trainOf = ({ trains }: MotionReport): Train => trains.find((t) => t.function !== null)!;

const MESH = 65; // LDU between the shafts of a cog of 12 and one of 30 teeth: 1.5 for each of the 42 teeth and 2 more

// A turner that turns a rod with a cog of 12 teeth, and a cog of 30 on a second rod `apart` LDU from it. A slat on the turner's face holds the slat in which that rod turns, two holes from the joint. Where the second rod stands, in units.
function geared(s: Sketch, apart = MESH): [x: number, y: number] {
  const turner = s.part("turner", { socket0: [0, 0, 0] }, { axis: "-z", up: "+y", function: "Turn" });
  const face = s.beam("slat5", [-2, 0, 0.75], "+x");
  s.join([turner, face]);
  s.on("rod4", [0, 0, 1.5], "z");
  s.on("cog12", [0, 0, 2], "z");
  const x = (apart / 25) ** 2 / 4; // as far as `apart` from the first rod and two units from the joint at x 2
  const y = Math.sqrt((apart / 25) ** 2 - x ** 2);
  s.join([face, s.beam("slat5", [2, 0, 1.25], [x, y, 1.25])], { pins: 1 });
  s.on("rod4", [x, y, 2.75], "z");
  s.on("cog30", [x, y, 2], "z");
  return [x, y];
}

test("two cogs mesh at the test-kit's distance and at no other, and turn as their teeth say", () => {
  const { findings, report } = motionOf((s) => void geared(s));
  assert.deepEqual(codesOf(findings), []);
  assert.deepEqual(report.meshes.map((m) => [m.kind, m.teeth]), [["cogs", [12, 30]]]);
  near(report.meshes[0].distance, MESH, 1e-6);
  const [own, driven, ...others] = trainOf(report).shafts;
  assert.deepEqual(others, []);
  near(own.ratio, 1, 1e-9);
  near(driven.ratio, 2.5, 1e-6);
  near(Math.abs(driven.rpm), 24, 1e-6); // of the turner's 60
  assert.equal(driven.direction, "opposite");

  // At 1.25 LDU for each tooth, the distance of the real kit, the two are nothing to each other; 2 LDU too close they are told to have missed.
  for (const [apart, codes] of [[52.5, []], [63, ["cog-distance"]]] as const) {
    const off = motionOf((s) => void geared(s, apart));
    assert.deepEqual([off.report.meshes, trainOf(off.report).shafts.length, codesOf(off.findings)], [[], 1, codes], String(apart));
  }
});

test("a turner moves what is behind two cogs, and a slat in the way ends it", () => {
  // On the second rod sits another turner, whose housing goes round with it: 37.5 LDU to either side of the rod and 12.5 above it. A slat runs 25 LDU above the rod, which a corner reaches after 20.8 degrees either way.
  const { findings, report } = motionOf((s) => {
    const [x, y] = geared(s);
    s.part("turner", { socket0: [x, y, 4.25] }, { axis: "+z", up: "+y", label: "arm" });
    s.beam("slat5", [x - 2, y + 1.5, 4.5], "+x", { stop: true });
  });
  const { moves, travel, ends } = trainOf(report);
  assert.ok(moves.includes("p10") && !moves.includes("p11"), moves.join());
  for (const [n, way] of [[0, -1], [1, 1]] as const) {
    near(travel![n], way * 2.5 * 20.8, 5); // of the turner, which turns 2.5 times as far; the check sees two parts meet from 2 LDU^3 on
    assert.equal(ends[n], "p10 (turner) meets p11 (slat5), where the clutch slips"); // the cog of 30 is one, by the kit's word
  }
  assert.equal(findings.filter((f) => f.code === "clutch-stop").length, 2);
});

test("three cogs in a ring lock each other", () => {
  // Three rods 38 LDU apart, each in the first hole of a slat of its own or in its second; a fourth slat closes the frame.
  const rods = [[0, 0], [38, 0], [19, 19 * Math.sqrt(3)]].map(([x, y]) => [x / 25, y / 25] as const);
  // The point one unit from two others, on the left of the way from the first to the second or on its right.
  const between = ([px, py]: readonly [number, number], [qx, qy]: readonly [number, number], left: boolean): readonly [number, number] => {
    const [dx, dy] = [qx - px, qy - py];
    const far = Math.hypot(dx, dy);
    const off = ((left ? 1 : -1) * Math.sqrt(1 - (far / 2) ** 2)) / far;
    return [px + dx / 2 - dy * off, py + dy / 2 + dx * off];
  };
  const below = between(rods[0], rods[1], false);
  const beside = [2 * rods[0][0] - below[0], 2 * rods[0][1] - below[1]] as const; // on the first slat, the other way from its rod
  const corner = between(beside, rods[2], true);
  const at = ([x, y]: readonly [number, number], z: number): Point => [x, y, z];
  const ring = (cogs: number) => (s: Sketch): void => {
    const first = s.beam("slat5", at(beside, 0), at(rods[0], 0));
    const second = s.beam("slat5", at(rods[1], 0.5), at(below, 0.5));
    const fourth = s.beam("slat5", at(beside, -0.5), at(corner, -0.5));
    const third = s.beam("slat5", at(rods[2], -1), at(corner, -1));
    for (const pair of [[first, second], [first, fourth], [fourth, third]]) s.join(pair, { pins: 1 });
    rods.forEach((rod, n) => {
      s.on("rod4", at(rod, 0.5), "z");
      if (n < cogs) s.on("cog12", at(rod, 1.5), "z", n === 0 ? { function: "Turn" } : {});
    });
  };
  const locked = motionOf(ring(3));
  assert.equal(locked.report.meshes.length, 3);
  assert.deepEqual(codesOf(locked.findings), ["locked"]);
  assert.match(locked.findings.find((f) => f.code === "locked")!.message, /^(?:p\d+ \(cog12\), ){2}p\d+ \(cog12\) work on each other/);
  const two = motionOf(ring(2));
  assert.deepEqual([two.report.meshes.length, codesOf(two.findings)], [1, []]);
});

test("the teeth of two cogs share room without a collision, and a rod through them does not", () => {
  const met = (draw: (s: Sketch) => void): string[][] => {
    const view = viewOf(draw);
    return findCollisions(view, builtZones(view)).map((c) => c.parts.map((p) => p.part).sort()).sort();
  };
  const pair = (apart: number) => (s: Sketch): void => {
    s.on("cog12", [0, 0, 0], "z");
    s.on("cog30", [apart / 25, 0, 0], "z");
  };
  assert.deepEqual(met(pair(MESH)), []); // the rims reach 21 and 48 LDU out, 4 into each other
  assert.deepEqual(met(pair(63)), [["cog12", "cog30"]], "too close to mesh");
  assert.deepEqual(met((s) => {
    pair(MESH)(s);
    s.on("rod4", [19 / 25, 0, 0], "z");
  }), [["cog12", "rod4"], ["cog30", "rod4"]]);
});

test("a rod slides out of its hole when it is pushed, and the report says how far", () => {
  // A slat pushed along two rods that a frame holds, their middles 25 LDU before that and 12.5 behind the slat's.
  const { report, findings } = motionOf((s) => {
    const frame = s.beam("slat5", [0, 0, 0], "+x");
    s.join([frame, s.beam("slat5", [2, 0, -0.5], "+y")], { pins: 1 });
    for (const x of [0, 4]) s.on("rod4", [x, 0, 1], "z");
    s.beam("slat5", [0, 0, 1.5], "+x", { function: "Push", label: "slide" });
  });
  assert.deepEqual(codesOf(findings), []);
  const { unit, travel, ends } = trainOf(report);
  assert.equal(unit, "LDU");
  near(travel![1], 37.5, 0.01); // half of the rod and half of the hole are 56.25, of which half the hole, 6.25, has to stay in it, less the 12.5 it is drawn at
  assert.match(ends[1]!, /^the axle's hold in its round hole at /);
  near(travel![0], -25, 1); // back to the frame's face
  assert.match(ends[0]!, /slat5.* meets .*slat5.*, where the hand stops$/);
});

test("how far round a hole two joined parts share room is the kit's", () => {
  const view = viewOf((s) => {
    s.beam("slat5", [0, 0, 0], "+x");
    s.on("rod4", [2, 0, 0], "z");
  });
  const counts = builtZones(view)(view.part("p0"), view.part("p1"));
  assert.deepEqual([5, 6].map((off) => counts([50, off, 0])), [false, true]); // the radius of the rod, 4.5, and 1 more
});

test("a relation by place holds at every position of several turns, and the report gives its even ratio", () => {
  // Two ovals on rods in one slat, the first turned by a hand. A cog of 12 on its rod turns one of 30, on a rod in a second slat, so that all has come round after two and a half turns.
  const x = -((MESH / 25) ** 2 - 3) / 2; // as far as the mesh from the first rod and two units from the joint at x -1
  const y = Math.sqrt((MESH / 25) ** 2 - x ** 2);
  const view = viewOf((s) => {
    const frame = s.beam("slat5", [-2, 0, 0], "+x");
    s.join([frame, s.beam("slat5", [-1, 0, 0.5], [x, y, 0.5])], { pins: 1 });
    for (const [at, label] of [[0, "first"], [2, "second"]] as const) {
      s.on("rod4", [at, 0, 1.5], "z");
      s.on("oval", [at, 0, 1], "z", { label, ...(at === 0 ? { function: "Turn" } : {}) });
    }
    s.on("rod4", [x, y, 1.5], "z");
    s.on("cog12", [0, 0, 2], "z");
    s.on("cog30", [x, y, 2], "z");
  });
  const { analysis: { mech }, drivers: [{ runs: [run] }] } = solveMotion(view);
  const angle = (label: string, k: number): number => {
    const { rotation: r } = run.states[k].moves[mech.bodyOf(view.parts.find((p) => p.label === label)!.id)];
    return Math.atan2(r[3], r[0]);
  };
  assert.deepEqual(run.ends, [null, null]);
  near(run.at.at(-1)!, 900, 0.01);
  for (const k of run.at.keys()) {
    const off = angle("second", k) + ovalTurn(angle("first", k));
    near(off - 2 * Math.PI * Math.round(off / (2 * Math.PI)), 0, 1e-3);
  }
  // The first asks for steps of 3 degrees, in which the second turns by less than 5.
  assert.ok(run.at.length > 239 && run.at.every((v, k) => k === 0 || v - run.at[k - 1] <= 3.001), String(run.at.length));
  const { shafts } = trainOf(checkMotion(view).data as MotionReport);
  assert.deepEqual(shafts.map((s) => [view.part(s.body).part, Math.round(s.ratio * 1e6) / 1e6]).sort(), [["rod4", 1], ["rod4", 1], ["rod4", 2.5]]); // as drawn the second turns 1.6 times as fast
});

test("a loop stated between two drums carries a turn and slips", () => {
  // A band round a cog of 12 on the turner's rod and one of 30, four units from it, on a rod in a second slat. With a slat on that rod and one in its way the band slips.
  const banded = (stopped: boolean) => (s: Sketch): void => {
    const turner = s.part("turner", { socket0: [0, 0, 0] }, { axis: "-z", up: "+y", function: "Turn" });
    const face = s.beam("slat5", [-2, 0, 0.75], "+x");
    s.join([turner, face]);
    s.join([face, s.beam("slat5", [1, 0, 1.25], "+x")], { pins: 1 });
    s.on("rod4", [0, 0, 1.75], "z");
    const first = s.on("cog12", [0, 0, 2.25], "z");
    s.on("rod4", [4, 0, 2.75], "z");
    const second = s.on("cog30", [4, 0, 2.25], "z");
    s.string([[first, "socket0"]], { to: second, of: "band" });
    if (!stopped) return;
    s.part("turner", { socket0: [4, 0, 4.25] }, { axis: "+z", up: "+y", label: "arm" });
    s.beam("slat5", [2, 1.5, 4.5], "+x", { stop: true });
  };
  const { report, findings } = motionOf(banded(false));
  assert.deepEqual(codesOf(findings), []);
  const [, driven] = trainOf(report).shafts;
  near(driven.ratio, 2.5, 1e-6);
  assert.deepEqual([driven.direction, driven.slips.length], ["same", 1]);
  const view = viewOf(banded(false));
  assert.deepEqual([view.strands, view.bent.map((b) => b.part)], [[], ["band"]]);

  for (const end of trainOf(motionOf(banded(true)).report).ends) assert.match(end!, /, where the band from p\d+ to p\d+ slips$/);
});

test("what the teeth of a clutch move goes on to its end while the clutch slips, also where it slides, in steps as fine as either coupling asks", (t) => {
  // The cog of 30 teeth, which slips on its rod, moves a slat along the frame by 45 LDU a radian and leaves it 60 LDU from where it is built. On its rod sits an arm with a slat in its way.
  const REACH = 60;
  const given = kit() as { -readonly [K in keyof Kit]: Kit[K] };
  const { motion } = given;
  t.after(() => (given.motion = motion));
  // `cogs`, `tow`: the degrees to which either coupling holds a step.
  const kinds = (cogs: number | null, tow: number | null): MotionKind[] => [...motion.map((k) => (k === COGS ? { ...k, couplings: (...of: Parameters<MotionKind["couplings"]>) => k.couplings(...of).map((c) => ({ ...c, finer: cogs })) } : k)), {
    name: "tow",
    couplings: (view) => {
      const [cog, slat] = [view.parts.find((p) => p.part === "cog30")!.id, view.parts.find((p) => p.label === "towed")!.id];
      return [{
        ...PLAIN, kind: "tow", parts: [cog, slat], shafts: [cog, slat], slips: [cog], finer: tow,
        terms: () => [{ part: cog, at: [0, 0, 0], force: [0, 0, 0], moment: [0, 0, 45] }, { part: slat, at: [0, 0, 0], force: [1, 0, 0], moment: [0, 0, 0] }],
        ends: { text: "the end of the tow", left: (move) => REACH - Math.abs(move(slat).shift[0]), at: (move) => move(slat).shift },
      }];
    },
  }];
  for (const [cogs, tow] of [[null, 2], [2, null], [2, 3], [3, 2]]) {
    given.motion = kinds(cogs, tow);
    const view = viewOf((s) => {
      const [x, y] = geared(s);
      s.part("turner", { socket0: [x, y, 4.25] }, { axis: "+z", up: "+y", label: "arm" });
      s.beam("slat5", [x - 2, y + 1.5, 4.5], "+x", { stop: true });
      s.beam("slat5", [-2, -3, 0.75], "+x", { label: "towed", guide: { by: s.beam("slat5", [-2, -4, 0.75], "+x"), along: "x" } });
    });
    const { analysis: { mech }, drivers: [turner] } = solveMotion(view);
    const towed = mech.bodyOf(view.parts.find((p) => p.label === "towed")!.id);
    const [first, ...slipping] = turner.runs;
    for (const e of first.ends) assert.match(e!.text, /, where the clutch slips$/);
    assert.equal(slipping.length, 2);
    for (const { at, ends, states } of slipping) {
      assert.deepEqual(ends.map((e) => e?.text), ["the end of the tow", "the end of the tow"]);
      near(Math.max(...states.map((s) => Math.abs(s.moves[towed].shift[0]))), REACH, 0.1);
      const widest = Math.max(...at.slice(1).map((v, k) => v - at[k])); // degrees of the turner, on whose rod the first cog sits
      assert.ok(widest <= 2 + 1e-6, `${cogs} and ${tow}: ${widest}`);
    }
  }
});

test("a kind that drives moves its load without a motor or a hand", () => {
  // A rod on the bottom of a hole of a turner, 6.25 LDU of which it may leave, with a cog on it, and a slat above the cog that stops it or is out of reach.
  const blown = (above: number) => (s: Sketch): void => {
    const turner = s.part("turner", { socket0: [0, 0, 0] }, { axis: "-z", up: "+y", label: "turner" });
    s.join([turner, s.beam("slat5", [-1, 0, 0.75], "-x")], { pins: 1 });
    s.on("rod4", [1, 0, 2], "z", { label: "rod" });
    s.on("cog12", [1, 0, 3.5], "z", { label: "cog" });
    s.beam("slat5", [1.5, 0, 4 + above], "+x", { stop: true, label: "stop" });
  };
  const view = viewOf(blown(1));
  const { findings, data } = checkMotion(view);
  const id = (label: string): string => view.parts.find((p) => p.label === label)!.id;
  assert.deepEqual(codesOf(findings), []);
  assert.ok(!findings.some((f) => f.code === "loose"));
  const { trains: [train, ...others], loads } = data as MotionReport;
  const { driver, push, hand, noLoadRpm, unit, travel, shafts, moves } = train;
  assert.deepEqual([others, loads, driver, push, hand, noLoadRpm, unit, shafts], [[], [], id("turner"), "wind in", false, 0, "LDU", []]);
  assert.deepEqual(moves, [id("rod"), id("cog")]);
  near(Math.max(...travel!.map(Math.abs)), 6.25, 0.01);
  assert.ok(train.ends.every((e) => e === `the rod's hold at ${id("rod")} (rod4)` || e === `the rod's hold at ${id("turner")} (turner)`), train.ends.join());

  const { ends, travel: short } = motionOf(blown(0.1)).report.trains[0];
  assert.ok(ends.some((e) => /cog12.* meets .*slat5.*, where the push stops$|slat5.* meets .*cog12.*, where the push stops$/.test(e!)), ends.join());
  assert.ok(Math.max(...short!.map(Math.abs)) < 4, String(short));
});

test("a kind that holds one way lets go the other", () => {
  // The slat on the turner's face is a hook on the cog of 30 teeth, which that of 12 turns.
  const held = (free: "+z" | "-z") => (s: Sketch): void => {
    geared(s);
    const cog = s.on("cog30", [6, 0, 0], "z", { label: "other" });
    s.on("rod4", [6, 0, 0], "z");
    s.beam("slat5", [4, 0, 1], "+x", { label: "hook", works: { as: "hook", on: cog, free } });
  };
  // As above, the hook on the driven cog itself.
  const driven = (free: "+z" | "-z") => (s: Sketch): void => {
    const [x, y] = geared(s);
    const cog = s.on("cog30", [x, y, 3], "z");
    s.beam("slat5", [x - 2, y + 2, 4], "+x", { label: "hook", works: { as: "hook", on: cog, free } });
  };
  const ways = (["+z", "-z"] as const).map((free) => {
    const { findings, report } = motionOf(driven(free));
    assert.deepEqual(codesOf(findings), [], free);
    const { travel, ends, shafts, ways: turning } = trainOf(report) as Train & { ways: Record<string, number[]> };
    assert.deepEqual([travel, ends.map((e) => e && e.replace(/p\d+/g, "p"))], [null, ["the hook of p (slat5) and p (cog30) holds it", null]], free);
    near(shafts[1].ratio, 2.5, 1e-6);
    assert.equal(shafts[1].direction, "opposite");
    return turning[shafts[1].body]?.[2] ?? turning[shafts[0].body][2];
  });
  near(ways[0], -ways[1], 1e-9);
  assert.deepEqual(codesOf(motionOf(held("+z")).findings), [], "a cog that nothing turns");

  // A cog on the driven rod is a hook on one that turns on a rod of its own, in line with it: the one way it takes it along, a tooth for a tooth, the other it leaves it.
  const taken = (["+z", "-z"] as const).map((free) => motionOf((s) => {
    const [x, y] = geared(s);
    const second = s.beam("slat5", [x, y, 8], "+x");
    s.on("rod4", [x, y, 7], "z");
    const cog = s.on("cog30", [x, y, 5.5], "z", { label: "taken" });
    s.on("cog30", [x, y, 4.25], "z", { works: { as: "hook", on: cog, free } });
    assert.ok(second.spot.item);
  }).report);
  const steps = taken.map((report) => trainOf(report).steps);
  const [step, ...others] = steps.flatMap((list) => list ?? []);
  assert.deepEqual([others, steps.filter((list) => list === undefined).length, step.teeth, step.of], [[], 1, 30, 30]);
  near(step.turns!, 2.5, 1e-6);
  near(step.lost, 0, 0.1);
  near(step.shafts[0].degrees, 360, 1e-6);
  for (const report of taken) assert.equal(trainOf(report).shafts.length, 2, "what it takes along has no ratio");
});

test("a kind that only pushes rides on the higher of two, and what nothing presses stays", () => {
  // Ovals on a rod that a hand turns, each drawn turned by so many degrees from the slat it turns in, and on a second rod beside it as many slats held together, a finger for each.
  const fingers = (ovals: { drawn: number; free?: "-z" }[], along: "+x" | "+y") => (s: Sketch): void => {
    s.beam("slat5", [0, 0, 0], "+x", { label: "frame" });
    for (const x of [0, 4]) s.on("rod4", [x, 0, 1], "z");
    const all = ovals.map(({ drawn, free = "+z" as const }, n) => {
      const angle = (drawn * Math.PI) / 180;
      const oval = s.part("oval", { socket0: [0, 0, 1 + n / 2] }, { axis: "+z", up: [Math.sin(angle), -Math.cos(angle), 0], ...(n === 0 ? { function: "Turn", label: "oval" } : {}) });
      return s.beam("slat5", [4, 0, 1 + n / 2], along, { label: `finger ${n + 1}`, works: { as: "finger", on: oval, free } });
    });
    if (all.length > 1) s.join(all);
  };
  const turned = (draw: (s: Sketch) => void) => {
    const view = viewOf(draw);
    const { findings, data } = checkMotion(view);
    const { analysis: { mech }, drivers: [{ runs: [run] }] } = solveMotion(view);
    const angles = (label: string): number[] => run.states.map(({ moves }) => {
      const { rotation: r } = moves[mech.bodyOf(view.parts.find((p) => p.label === label)!.id)];
      return Math.atan2(-r[3], r[0]); // LDraw's y points down
    });
    return { findings, train: trainOf(data as MotionReport), oval: angles("oval"), finger: angles("finger 1") };
  };

  // Beside its rod its weight lays it on the oval, so it falls back with it; upright it stays where the oval pushed it.
  const beside = turned(fingers([{ drawn: 0 }], "+x"));
  assert.deepEqual([codesOf(beside.findings), beside.findings.some((f) => f.code === "no-return"), beside.train.travel], [[], false, null]);
  beside.finger.forEach((v, k) => near(v, fingerTurn(beside.oval[k]), 1e-3));
  const upright = turned(fingers([{ drawn: 0 }], "+y"));
  assert.deepEqual([codesOf(upright.findings), upright.findings.filter((f) => f.code === "no-return").map((f) => [f.severity, f.message.replace(/p\d+/g, "p")])], [[], [["warning", "the fingers p (oval) only pushes p (slat5), and neither its weight nor a spring presses it on, so it stays where it was pushed to"]]]);
  upright.finger.forEach((v, k) => near(v, Math.max(...upright.oval.slice(0, k + 1).map(fingerTurn)), 1e-3));

  // Two fingers on ovals half a turn apart follow the one that is pushed further.
  const two = turned(fingers([{ drawn: 90 }, { drawn: -90 }], "+x"));
  assert.deepEqual([codesOf(two.findings), two.findings.some((f) => f.code === "no-return"), two.train.travel], [[], false, null]);
  two.finger.forEach((v, k) => near(v, Math.max(...[90, -90].map((d) => (d * Math.PI) / 180).map((drawn) => fingerTurn(drawn + two.oval[k]) - fingerTurn(drawn))), 1e-3));

  // Two on ovals half a turn apart that push opposite ways bring each other back.
  const both = turned(fingers([{ drawn: 90 }, { drawn: -90, free: "-z" }], "+x"));
  assert.deepEqual([codesOf(both.findings), both.findings.filter((f) => f.code === "no-return"), both.train.travel], [[], [], null]);
  both.finger.forEach((v, k) => near(v, fingerTurn(Math.PI / 2 + both.oval[k]) - fingerTurn(Math.PI / 2), 1e-3));

  // Two that push against each other end the way of the hand on either side.
  const against = turned(fingers([{ drawn: 0 }, { drawn: 0, free: "-z" }], "+x")).train;
  for (const end of against.ends) assert.match(end!, /^the fingers of p\d+ \(oval\) and p\d+ \(slat5\) would have to slip$/);
  assert.ok(against.travel!.every((v) => Math.abs(v) < 30), String(against.travel));
});

test("a part works on another in a role of the kit alone", () => {
  const s = new Sketch("role");
  const cog = s.on("cog30", [0, 0, 0], "z");
  s.beam("slat5", [2, 0, 0], "+x", { works: { as: "pawl", on: cog, free: "+z" } });
  s.step("");
  assert.deepEqual(s.build().faults.map((f) => [f.message, f.fix]), [['a part does not work as "pawl"', 'There are "finger", that an oval pushes round; "hook", past which a cog turns one way alone.']]);
});

test("a kind learns how the joints alone let a part move", () => {
  const view = viewOf((s) => {
    s.join([s.beam("slat5", [0, 0, 0], "+x", { label: "frame" }), s.beam("slat5", [0, 0, 0.5], "+x", { label: "second" })]);
    s.on("rod4", [2, 0, 1], "z");
    s.beam("slat5", [2, 0, 1.5], "+y", { label: "arm" });
  });
  const [frame, second, arm] = ["frame", "second", "arm"].map((label) => view.parts.find((p) => p.label === label)!);
  const { body, speeds } = freedomsOf(view);
  assert.equal(body(frame.id), body(second.id), "two plugs hold it");
  const base = speeds(frame.id, arm.position);
  const ways = speeds(arm.id, arm.position).map((v, m) => v.map((n, i) => Math.abs(n - base[m][i])));
  assert.deepEqual([0, 1, 2].map((axis) => ways.some((v) => v[axis] > 0.1)), [true, false, true], "it swings about the rod and slides along it, and does not leave it");
});
