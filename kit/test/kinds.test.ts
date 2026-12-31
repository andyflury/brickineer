import { test } from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { boreOf } from "../../engine/src/catalog/gears.ts";
import { findCollisions } from "../../engine/src/checks/collision.ts";
import { PLAIN, rolling } from "../../engine/src/checks/mechanism/kind.ts";
import type { Coupling, MotionKind, Wheel } from "../../engine/src/checks/mechanism/kind.ts";
import { solveMotion } from "../../engine/src/checks/mechanism/sweep.ts";
import type { End } from "../../engine/src/checks/mechanism/sweep.ts";
import { builtZones } from "../../engine/src/checks/mechanism/zones.ts";
import { checkMotion } from "../../engine/src/checks/motion.ts";
import type { MotionReport } from "../../engine/src/checks/motion.ts";
import { ModelView } from "../../engine/src/checks/view.ts";
import type { PartView } from "../../engine/src/checks/view.ts";
import { toModelJson } from "../../engine/src/dsl/export.ts";
import type { Model } from "../../engine/src/dsl/model.ts";
import { worldPoint } from "../../engine/src/dsl/placement.ts";
import { worldConnector } from "../../engine/src/dsl/seat.ts";
import { kit } from "../../engine/src/kit.ts";
import { addVec, scaleVec } from "../../engine/src/math.ts";
import type { Kit } from "../../engine/src/kit.ts";
import type { Ref, Sketch } from "../../engine/src/sketch/sketch.ts";
import { near } from "../../test/fixtures/assert.ts";
import { threeGearTrain } from "../../test/fixtures/models.ts";
import { carriage } from "../../test/fixtures/rigs/carriage.ts";
import { slipCrank, slipPeg, slipPinion, slipRack } from "../../test/fixtures/rigs/slip-pinion.ts";
import { NO_GEOMETRY } from "../../test/fixtures/workspace.ts";

const SKIP = { skip: NO_GEOMETRY };
const DEGREES = 180 / Math.PI;


const given = kit() as { -readonly [K in keyof Kit]: Kit[K] };
const { motion: KINDS } = given;

// Puts a kind of motion behind the kit's for the rest of a test, in place of one put there before.
function withKind(t: TestContext, kind: MotionKind): void {
  t.after(() => (given.motion = KINDS));
  given.motion = [...KINDS, kind];
}

const wheelOf = (part: PartView, radius: number): Wheel => {
  const { mid, axis } = worldConnector(part, boreOf(part.catalog.connectors)!);
  return { part, line: { point: mid, axis }, centre: mid, radius };
};

// A motor and a shaft that no teeth join, because a bush sits where the middle gear of the train was, with a kind that lets the small gear turn the large one three times as slowly, whatever stands between them.
function whirl(t: TestContext, traits: (small: PartView, large: PartView) => Partial<Coupling>, more: (s: Sketch, output: Ref) => void): ModelView {
  withKind(t, {
    name: "whirl",
    couplings: (view) => {
      const [small, large] = ["3647", "3649"].map((id) => view.parts.find((p) => p.part === id)!);
      const parts = [small.id, large.id];
      return [{ ...PLAIN, kind: "whirl", parts, shafts: parts, terms: rolling(wheelOf(small, 1), wheelOf(large, 3)), ...traits(small, large) }];
    },
  });
  return new ModelView(toModelJson(threeGearTrain(more, "3713")));
}

const arm = (s: Sketch): void => void s.beam("6632", [1, -0.5, 2.25], "-y", { axis: "z" });

test("the engine takes what a kind says by its traits: a mesh of an unknown name turns, slips, holds and ends as it says", SKIP, async (t) => {
  const reported = (view: ModelView) => {
    const { findings, data } = checkMotion(view);
    return { findings, train: (data as MotionReport).trains[0] };
  };

  await t.test("turns", (own) => {
    const { train } = reported(whirl(own, () => ({}), arm));
    const [, driven] = train.shafts;
    near(driven.ratio, 3, 1e-6);
    assert.deepEqual([driven.direction, driven.slips, train.travel], ["opposite", [], null]);
    const unsure = reported(whirl(own, () => ({ signKnown: false }), arm)).train.shafts[1];
    assert.equal(unsure.direction, "unknown");
  });

  await t.test("slips", (own) => {
    const view = whirl(own, (_, large) => ({ slips: [large.id] }), (s) => {
      arm(s);
      s.on("3705", [3, -0.5, 1.5], "z");
      s.on("3713", [3, -0.5, 2.5], "z", { stop: true });
    });
    const { train, findings } = reported(view);
    assert.deepEqual(train.ends.map((e) => /, where the clutch slips$/.test(e!)), [true, true]);
    assert.deepEqual(findings.filter((f) => f.severity === "error").map((f) => f.code), []);
  });

  await t.test("holds", (own) => {
    const held = whirl(own, (small) => ({ thread: { turned: small.id, against: null, of: small.id, from: "its far side", fix: "Whirl it from the near side." } }), (s) => void s.beam("6632", [1, -0.5, 2.25], "-y", { axis: "z", function: "Turn" }));
    const [found, ...others] = checkMotion(held).findings.filter((f) => f.severity === "error");
    assert.deepEqual(others, []);
    assert.equal(found.code, "back-driven");
    assert.match(found.message, /would have to turn \S+ \(3647\) from its far side, and a thread does not turn back$/);
    assert.equal(found.fix, "Whirl it from the near side.");
  });

  await t.test("lacks the data to follow", (own) => {
    withKind(own, { name: "whirl", couplings: () => [], unfollowed: { is: (part) => part.part === "3649", text: "whirls unseen" } });
    const said = checkMotion(new ModelView(toModelJson(threeGearTrain(arm, "3713")))).findings.filter((f) => f.code === "unmodelled").map((f) => f.message);
    assert.equal(said.length, 1);
    assert.match(said[0], /\(3649 .*\) moves internally, is a rack, shows no toothed face or whirls unseen; kinematics treats it as one rigid part$/);
  });

  await t.test("ends", (own) => {
    // It runs out once the large gear has turned by 40 degrees either way.
    const view = whirl(own, (_, large) => ({
      ends: {
        text: "the end of the whirl",
        left: (move) => {
          const { rotation: r } = move(large.id);
          return 40 - Math.acos(Math.min(1, (r[0] + r[4] + r[8] - 1) / 2)) * DEGREES;
        },
        at: (move) => [move(large.id).rotation[1] * 100, 0, 0],
      },
    }), arm);
    const { train } = reported(view);
    assert.deepEqual(train.ends, ["the end of the whirl", "the end of the whirl"]);
    near(train.travel![0], -120, 0.1);
    near(train.travel![1], 120, 0.1);
  });

  // Without the kind nothing turns the second shaft.
  const alone = solveMotion(new ModelView(toModelJson(threeGearTrain(arm, "3713"))));
  assert.equal(alone.drivers[0].train!.shafts.length, 1);
});

test("a rack's teeth are no collision while it slides and are one where it stands still and is drawn off", SKIP, () => {
  // A carriage with a rack under a pinion of 8 teeth, `along` studs from where the two are drawn tooth in gap; a tooth is 0.4 studs. Bushes on either side of the carriage hold it.
  const met = (along: number, held: boolean): string[][] => {
    const view = new ModelView(toModelJson(carriage({ racks: 1, at: along, ...(held && { collars: [along - 2.5, along + 2.5] }) })));
    return findCollisions(view, builtZones(view)).map((c) => c.parts.map((p) => p.part).sort());
  };
  for (const along of [0, 0.1, 0.2, 0.3, 0.4]) assert.deepEqual(met(along, false), [], `slides, ${along}`);
  for (const along of [0, 0.4]) assert.deepEqual(met(along, true), [], `held, ${along}`);
  for (const along of [0.1, 0.2, 0.3]) assert.deepEqual(met(along, true), [["3647", "3743"]], `held, ${along}`);

  // What counts of an overlap is outside the teeth of both: what lies in the band of the one alone does not count either.
  const view = new ModelView(toModelJson(carriage({ racks: 1 })));
  const [rack, pinion] = ["3743", "3647"].map((id) => view.parts.find((p) => p.part === id)!);
  const { at, along, normal } = rack.catalog.gear!.rack!;
  const counts = (a: number, up: number): boolean => builtZones(view)(rack, pinion)(worldPoint(rack, addVec(at, addVec(scaleVec(along, a), scaleVec(normal, up)))));
  assert.deepEqual([counts(0, 0), counts(25, 0), counts(0, 20), counts(25, 20)], [false, false, false, true]);
});

// The view of a model no two parts of which are in one place as built.
function clearView(model: Model): ModelView {
  const view = new ModelView(toModelJson(model));
  assert.deepEqual(findCollisions(view, builtZones(view)).map((f) => f.message), [], "as built");
  return view;
}

test("a rack goes on with the teeth of a slip gear while its hub stands, on the slip gear itself as on a gear beside it, and the end of its way names the rack", SKIP, () => {
  const swept = (...rig: Parameters<typeof slipPinion>) => {
    const { analysis: { mech, net: { view } }, drivers: [motor, ...others] } = solveMotion(clearView(slipPinion(...rig)));
    assert.deepEqual(others, []);
    const idOf = (label: string): string => view.parts.find((p) => p.label === label)!.id;
    const rack = mech.bodyOf(idOf("rack"));
    return { parts: [idOf(rig[0]), idOf("rack")], runs: motor.runs.map(({ from, at, ends, states }) => ({ slips: from.includes("with its clutch slipping"), way: at.at(-1)! - at[0], ends, shifts: states.map((s) => s.moves[rack].shift[0]) })) };
  };
  const spread = (list: number[]): number => Math.max(...list) - Math.min(...list);
  const runsOut = (ends: (End | null)[], parts: string[]): void => {
    for (const e of ends) {
      assert.deepEqual([e?.kind, e?.parts], ["out", parts]);
      assert.match(e!.text, new RegExp(`^the end of the rack ${parts[1]} \\(`));
    }
  };

  for (const pinion of ["slip gear", "second gear"] as const) {
    const { parts, runs: [first, ...slipping] } = swept(pinion);
    for (const e of first.ends) assert.match(e!.text, /, where the clutch slips$/);
    near(spread(first.shifts), 69.1, 0.1);
    assert.deepEqual(slipping.map((r) => r.slips), [true, true], pinion);
    for (const r of slipping) {
      runsOut(r.ends, parts);
      near(r.way, 990, 0.1); // 22 teeth past the 8 of the motor's gear
      near(spread(r.shifts), 176, 0.1);
    }
  }
  const short = swept("slip gear", "short");
  assert.equal(short.runs.length, 1);
  runsOut(short.runs[0].ends, short.parts);
});

const stopsOf = (model: Model) => {
  const view = clearView(model);
  const { findings, data } = checkMotion(view);
  const labels = (code: string): (string | undefined)[][] => findings.filter((f) => f.code === code).map((f) => f.parts.map(({ id }) => view.part(id).label ?? view.part(id).part));
  const slid = findings.filter((f) => f.code === "clutch-stop").map((f) => / (slides \S+ LDU) from the built pose /.exec(f.message)?.[1]);
  return { view, train: (data as MotionReport).trains[0], errors: findings.filter((f) => f.severity === "error").map((f) => f.code), labels, slid };
};

test("a slip gear whose shaft a motor turns slips when its rack meets a stop, and one without a clutch does not", SKIP, () => {
  const { train, errors, labels, slid } = stopsOf(slipRack());
  assert.deepEqual([errors, train.locked], [[], false]);
  for (const e of train.ends) assert.match(e!, /^\S+ \(87761\) meets \S+ \(3713\), where the clutch slips$/);
  for (const [k, way] of [-1, 1].entries()) near(train.travel![k], (way * 24.25 * 360) / 192, 0.5); // 24 teeth of 8 LDU a turn, and 24.25 LDU to where the round end of the rack meets the round stop
  near(train.moved[0].by, 48.5, 0.5);
  assert.deepEqual(labels("clutch-stop").map(([meets]) => meets), ["rack", "rack"]);
  assert.deepEqual(slid, ["slides 24 LDU", "slides 24 LDU"]);

  const fast = stopsOf(slipRack(true));
  assert.ok(fast.errors.length > 0 && fast.errors.every((c) => c === "sweep-collision"), fast.errors.join(", "));
});

test("a slip gear spares nothing of a rack whose teeth the motor's own gear drives through it", SKIP, () => {
  for (const pinion of ["slip gear", "second gear"] as const) {
    const { errors, labels } = stopsOf(slipPinion(pinion, "barred"));
    assert.deepEqual(errors, ["sweep-collision"], pinion);
    assert.deepEqual(labels("sweep-collision")[0].toSorted(), ["bar", "rack"], pinion);
    assert.ok(labels("clutch-stop").every((parts) => !parts.includes("rack")), pinion);
  }
});

test("the way to a stop past a slip clutch is the one a slide has gone, also behind a crank", SKIP, () => {
  // The crank takes the slide to the same place against the post from either side.
  for (const [degrees, way] of [[150, 43], [175, 46], [90, 17]] as const) {
    const { errors, labels, slid } = stopsOf(slipCrank(degrees));
    assert.deepEqual([errors, labels("clutch-stop"), slid], [[], [["slide", "post"]], [`slides ${way} LDU`]], `crank at ${degrees}`);
  }
});

test("what the teeth of a slipping clutch gear slide is followed as closely as its rack asks, however slow another shaft turns", SKIP, () => {
  const { view, errors, labels } = stopsOf(slipPeg());
  assert.deepEqual([errors, labels("sweep-collision").map((parts) => parts.toSorted())], [["sweep-collision"], [["peg", "post"]]]);
  const { analysis: { mech }, drivers: [{ runs: [, ...slipping] }] } = solveMotion(view);
  const rack = mech.bodyOf(view.parts.find((p) => p.label === "rack")!.id);
  assert.equal(slipping.length, 2);
  for (const { states } of slipping) for (const [k, s] of states.slice(1).entries()) near(s.moves[rack].shift[0], states[k].moves[rack].shift[0], 3);
});
