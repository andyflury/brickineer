import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { getPart, loadCatalog, usable } from "../../engine/src/catalog/load.ts";
import type { CatalogPart } from "../../engine/src/catalog/types.ts";
import { voxelsOf } from "../../engine/src/catalog/voxels.ts";
import { components } from "../../engine/src/checks/connection.ts";
import { countedAs, partLimits } from "../../engine/src/checks/inventory.ts";
import type { BomLine } from "../../engine/src/checks/inventory.ts";
import type { Finding, Report } from "../../engine/src/checks/report.ts";
import { checkModule, runChecks } from "../../engine/src/checks/run.ts";
import type { ModelModule } from "../../engine/src/checks/run.ts";
import { treadLoops } from "../../engine/src/checks/treads.ts";
import { ModelView } from "../../engine/src/checks/view.ts";
import { toModelJson } from "../../engine/src/dsl/export.ts";
import type { PartRecord } from "../../engine/src/dsl/export.ts";
import { pieceLines, toMpd } from "../../engine/src/dsl/ldraw-output.ts";
import { parseLdraw } from "../../engine/src/import/parse.ts";
import { mirrorPart } from "../../engine/src/dsl/mirror.ts";
import { connectorOf, Model } from "../../engine/src/dsl/model.ts";
import type { Placed } from "../../engine/src/dsl/model.ts";
import { worldPoint } from "../../engine/src/dsl/placement.ts";
import type { Placement } from "../../engine/src/dsl/placement.ts";
import { kit } from "../../engine/src/kit.ts";
import { det, dot, IDENTITY, mulVec, subVec } from "../../engine/src/math.ts";
import type { Vec3 } from "../../engine/src/math.ts";
import { APP, WORKSPACE_ENV } from "../../engine/src/paths.ts";
import { standing } from "../../engine/src/sketch/facts.ts";
import { chainLinks, treadLinks } from "../../engine/src/sketch/loops.ts";
import type { Gear } from "../../engine/src/sketch/loops.ts";
import { loop, minus, rect, rim, saveMpd, Sketch, turned, union } from "../../engine/src/sketch/sketch.ts";
import type { Dir, Look, PartSpec, Point, Ref, SketchOptions, StringRef, TreadLaid } from "../../engine/src/sketch/sketch.ts";
import { coreOf, underside } from "../../engine/src/sketch/orient.ts";
import { flip, toStuds } from "../../engine/src/sketch/units.ts";
import { actuatorArm } from "../../test/fixtures/models.ts";
import { elbowGripper } from "../../test/fixtures/rigs/elbow-gripper.ts";
import { SET_TRACK, SMALL_TRACK, trackOnFrame, treadRound, wheelsAt } from "../../test/fixtures/rigs/track.ts";
import type { Track } from "../../test/fixtures/rigs/track.ts";
import { statedModel } from "../../test/fixtures/stated.ts";
import { smallModels } from "../../test/fixtures/small-models.ts";
import { copyWorkspace, NO_GEOMETRY } from "../../test/fixtures/workspace.ts";

const SKIP = { skip: NO_GEOMETRY };
const near = (a: Point, b: Point): void => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-9, `${a} is not ${b}`));
const built = (s: Sketch): Model => {
  s.step("");
  return s.build();
};
const clean = (s: Sketch): Model => {
  const m = built(s);
  assert.deepEqual(m.faults.filter((f) => !f.note), []);
  return m;
};
const findings = (m: Model): Finding[] => runChecks(toModelJson(m)).checks.flatMap((c) => c.findings);
const errors = (m: Model): string[] => findings(m).filter((f) => f.severity === "error").map((f) => f.message);

// Checks a module as `brickineer check` does, in a folder of its own.
async function reportOf(module: ModelModule): Promise<Report> {
  const out = mkdtempSync(join(tmpdir(), "sketch-"));
  try {
    return (await checkModule("t", module, { out })).reports[0];
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

test("a beam lies with its holes on the points it was given, on and off the grid", () => {
  const s = new Sketch("t");
  near(s.beam("40490", [1, 2, 3], "+y").hole(3), [1, 5, 3]);
  near(s.beam("40490", [0, 0, 0], [3, 4, 0]).hole(5, 0.5), [3, 4, 0.5]);
  near(s.beam("40490", [0, 0, 0], "-x", { hole: 2 }).hole(0), [2, 0, 0]);
  near(s.beam("40490", [0, 0, 0], "+x", { hole: 8 }).hole(0), [8, 0, 0]);
  near(s.strut([0, 0, 0], [0, 6, 8], { axis: "x" }).hole(10), [0, 6, 8]);
  near(turned([1, 0, 0], [0, 0, 0], "z", 90), [0, 1, 0]);
  const beam = s.at([0, 9, 0], { rotate: ["z", 30] }, () => {
    const b = s.beam("40490", [1, 0, 0], "+x");
    near(b.hole(4), [5, 0, 0]);
    return b;
  });
  near(beam.hole(0), [Math.cos(Math.PI / 6), 9.5, 0]);
  s.polar(4, [0, 0, 0], "y", () => near(s.brick("3701", [3, 0], 0).hole(0), [4, 0.7, 0.5]));
  const m = clean(s);
  assert.deepEqual(m.parts.slice(4, 5).map((p) => p.part.name), ["Technic Liftarm Thick 1 x 11"]);
  const triangle = loop("3@0 4 5").corners[0];
  assert.deepEqual(triangle[1], [3, 0]);
  assert.throws(() => loop("3@0 4 9"), /does not close|cannot close/);
});

test("a brick lies on its cells and its Technic holes on whole studs", () => {
  const s = new Sketch("t");
  near(s.brick("3701", [2, 1], 5).hole(0), [3, 2.7, 1.5]);
  near(s.brick("3701", [2, 1], 5, { turn: 90 }).hole(1), [2.5, 2.7, 3]);
  s.brick("3001", [0, 0], 0);
  s.brick("3020", [1, 0], 3);
  s.brick("3001", [1, 1], -3, { turn: 270 });
  assert.equal(clean(s).connections.length, 6 + 2);
});

// The motors with no studs below but those of their cable's plug.
for (const [id, name] of [["99499c01", "L-motor"], ["58121c01", "XL-motor"], ["99498c01", "servo motor"]]) {
  test(`brick refuses the ${name}, whose cable's plug alone stands on studs, and part places it`, () => {
    const s = new Sketch("t");
    s.brick(id, [0, 0], 0, { label: "on studs" });
    s.part(id, { axlehole0: [0, 5, 0] }, { axis: "z", up: "+y", front: "+z", label: "by its output" });
    const m = built(s);
    assert.deepEqual(m.faults.map((f) => [f.label, f.message, f.fix]), [["on studs", `${id} has no underside that takes studs`, "Place it with on, beam or part."]]);
    assert.deepEqual(m.parts.map((p) => p.label), ["by its output"]);
  });
}

test("brick seats a part with a cable by its body", () => {
  const s = new Sketch("t");
  near(s.brick("58120c01", [3, 1], 3).hole("axlehole0"), [4, 2.7, 6.5]);
  s.brick("58123c01", [10, 0], 0);
  const [motor, receiver] = clean(s).parts;
  assert.deepEqual([motor, receiver].map((p) => Math.max(...p.part.connectors.filter((c) => c.type === "anti-stud").map((c) => worldPoint(p, c.base)[1])) + 0), [-24, 0], "the lowest studs below are the body's, at its level");
});

test("the studs below that brick takes for a cable's plug are those outside the part's solid", SKIP, () => {
  const cabled = [...loadCatalog().values()].filter((p) => p.flexible);
  assert.deepEqual(cabled.map((p) => p.id).sort(), ["58120c01", "58121c01", "58123c01", "99498c01", "99499c01"]);
  for (const p of cabled) {
    const { min, max } = voxelsOf(p);
    const below = p.connectors.filter((c) => c.type === "anti-stud").map((c) => c.base);
    const onBody = below.filter((v) => [0, 2].every((i) => v[i] > min[i] && v[i] < max[i]));
    assert.equal(below.length - onBody.length, 2, `${p.id} has the plug's two`);
    assert.deepEqual(underside(p, IDENTITY), onBody, p.id);
  }
});

test("shafts, gears and pins placed by point are joined, and an axle takes the turn of a slanted cross hole", SKIP, () => {
  const s = new Sketch("t");
  s.brick("3701", [0, 0], 0);
  s.brick("3701", [0, 2], 0);
  s.on("3706", [2, 0.7, 1.5], "z");
  s.on("3647", [2, 0.7, 1.5], "z");
  s.on("2780", [1, 0.7, 1], "z");
  assert.equal(clean(s).connections.length, 4);
  const slanted = new Sketch("u");
  slanted.on("3713", [0, 0, 1], "z");
  slanted.on("3705", [0, 0, 0], "z");
  slanted.beam("60483", [0, 0, 0], [3, 4, 0]);
  const m = clean(slanted);
  assert.equal(m.connections.length, 2);
  assert.ok(!findings(m).some((f) => f.code === "axle-roll"));
  // Asked for a hole off its middle line, a part keeps the turn it has; asked for its middle, it may still turn.
  const gearOn = (ask: string): [Point, Point] => {
    const kept = new Sketch("v");
    kept.beam("60483", [0, 0, 0], [3, 4, 0]);
    kept.on("3705", [0, 0, 1], "z");
    const said = kept.on("3649", [0, 0, 1], "z").hole(ask);
    const gear = clean(kept).parts[2];
    return [said, toStuds(worldPoint(gear, gear.part.connectors.find((c) => c.name === "hole0")!.mid))];
  };
  const [hole, still] = gearOn("hole0");
  const [middle, turnedWith] = gearOn("axlehole2");
  near(still, hole);
  near(middle, [0, 0, 1]);
  assert.ok(Math.abs(turnedWith[0] - hole[0]) > 0.1, `${turnedWith}`);
});

test("every catalog part with a middle line can be placed by it", () => {
  const placed = [...loadCatalog().values()].filter((p) => usable(p) && coreOf(p) && !p.slide);
  assert.ok(placed.length > 500);
  for (const p of placed) {
    const s = new Sketch("t");
    s.on(p.id, [1, 2, 3], "z");
    assert.deepEqual(clean(s).parts.map((x) => x.part.id), [p.id]);
  }
});

test("the turn a part takes does not depend on the order of the calls", () => {
  const calls: ((s: Sketch) => unknown)[] = [
    (s) => s.beam("32316", [0, 0, 0], "x", { label: "either way" }),
    (s) => s.beam("32316", [-4, 0, 1], "+x"),
    (s) => s.on("2780", [-1, 0, 0.5], "z"),
    (s) => s.on("2780", [-3, 0, 0.5], "z"),
  ];
  const orders = <T>(list: T[]): T[][] => (list.length < 2 ? [list] : list.flatMap((x, i) => orders(list.toSpliced(i, 1)).map((rest) => [x, ...rest])));
  for (const order of orders(calls)) {
    const s = new Sketch("t");
    for (const call of order) call(s);
    const m = clean(s);
    const beam = m.parts.find((p) => p.label === "either way")!;
    const ends = beam.part.connectors.map((c) => Math.round(worldPoint(beam, c.mid)[0] / 20));
    assert.deepEqual([m.connections.length, Math.min(...ends), Math.max(...ends)], [4, -4, 0], `calls ${order.map((c) => calls.indexOf(c)).join(" ")}`);
  }
});

test("a part that would join as well another way round is a note that names what decides", () => {
  // An L-shaped beam by two points of its long leg; its short leg may point to either side.
  const lever = (axis: Dir, more: (s: Sketch) => void = () => undefined): Model => {
    const s = new Sketch("t");
    s.part("32140", { axlehole0: [0, 0, 0], hole2: [0, 3, 0] }, { axis, label: "lever" });
    s.on("2780", [0, 3, 0.5], "z");
    more(s);
    return built(s);
  };
  const m = lever("z");
  assert.equal(m.faults.length, 1);
  const [{ label, line, message, fix, note }] = m.faults;
  assert.deepEqual([label, note, message, fix], ["lever", true, '32140 would join as well another way round, its axis "+z" and not "-z"', 'Give axis "-z", as it lies now, or "+z".']);
  assert.ok(line! > 0);
  assert.deepEqual(lever("+z").faults, []);
  assert.deepEqual(lever("-z").faults, []);
  // A pin in the hole at the end of the short leg decides, on the side where it stands, though it is drawn after the beam.
  for (const x of [-1, 1]) {
    const decided = lever("z", (s) => s.on("2780", [x, 3, 0.5], "z"));
    assert.deepEqual([decided.faults, decided.connections.length], [[], 2], `a pin at x ${x}`);
  }
  // The pins that join puts in stand where the lever already lies, so they decide nothing.
  const joinedTo = lever("z", (s) => {
    s.join([s.part("32140", { axlehole0: [0, 0, 5], hole2: [0, 3, 5] }, { axis: "z", label: "joined" }), s.beam("32316", [0, 1, 6], "+y")]);
  });
  assert.deepEqual(joinedTo.faults.map((f) => f.label), ["lever", "joined"]);
  // Drawn in a turned frame, the words are those of the frame; a part copied round an axis is one note.
  const s = new Sketch("t");
  s.polar(3, [0, 0, 0], "y", () => s.part("32140", { axlehole0: [4, 0, 0], hole2: [4, 3, 0] }, { axis: "z" }));
  assert.deepEqual(built(s).faults.map((f) => [f.label, f.message]), [["32140", '32140 would join as well another way round, its axis "+z" and not "-z", and so would 2 more of this line']]);
  const flat = new Sketch("t");
  flat.beam("32316", [0, 0, 0], "x");
  flat.beam("32140", [0, 9, 0], "+x");
  // Round its axle a gear may stand any way; an angled block may not.
  flat.on("32498", [0, 20, 0], "z");
  flat.on("6558", [0, 30, 0], "z");
  flat.on("32140", [0, 40, 0], "+z");
  assert.deepEqual(built(flat).faults.map((f) => f.message), ['32316 would join as well another way round, its direction "-x" and not "+x"', '32140 would join as well another way round, its up "+z" and not "-z"', '32140 would join as well another way round, its front "-x" and not "-y"']);
});

test("a part is placed by one or two of its connectors, and a sliding one takes the length its points ask for", () => {
  const s = new Sketch("t");
  near(s.part("32140", { axlehole0: [0, 0, 0], hole2: [0, 3, 0] }, { axis: "z" }).hole("hole2"), [0, 3, 0]);
  const m = new Sketch("u");
  const ram = m.part("61927c01", { hole1: [0, 0, 0], hole0: [0, 13, 5] }, { axis: "x" });
  near(ram.hole("hole0"), [0, 13, 5]);
  near(ram.hole("hole1"), [0, 0, 0]);
  const at = clean(m).parts[0].part.slide!.at;
  assert.ok(at > 0 && at < 100, String(at));
  clean(s);
});

test("a panel laid askew along its other diagonal is refused with the holes that lie square", () => {
  const spec = { axis: "z", up: "+z" } as const;
  const [low, high]: Point[] = [[4, 0, 0], [0, 2, 0]];
  const askew = new Sketch("askew");
  askew.part("71709", { hole3: low, hole12: high }, spec);
  const m = built(askew);
  assert.deepEqual(m.faults.map((f) => [f.message, f.fix]), [[
    "hole3 and hole12 lay it 36.9 degrees askew: both points are met, along its other diagonal",
    "Give hole4 and hole11 for these points, which lay it square, or draw it in a frame turned with at() if it is meant to stand so.",
  ]]);
  assert.equal(m.parts.length, 0);

  const square = new Sketch("square");
  near(square.part("71709", { hole4: low, hole11: high }, spec).hole("hole11"), high);
  clean(square);

  // The same holes on the same points, in a frame in which the panel lies square.
  const degrees = (Math.atan2(3, 4) * 180) / Math.PI;
  const framed = new Sketch("framed");
  const [a, b] = [low, high].map((p) => turned(p, [0, 0, 0], "z", -degrees));
  const panel = framed.at([0, 0, 0], { rotate: ["z", degrees] }, () => framed.part("71709", { hole3: a, hole12: b }, spec));
  near(panel.hole("hole3"), low);
  near(panel.hole("hole12"), high);
  clean(framed);
});

test("the holes that would lie square are of the same types, along the same axis, and none where the part lies square as given", () => {
  const told = (id: string, [a, b]: [string, string], to: Point, spec: PartSpec): string | undefined => {
    const s = new Sketch("t");
    s.part(id, { [a]: [0, 0, 0], [b]: to }, spec);
    return /^Give (\S+ and \S+) for/.exec(s.build().faults.find((f) => f.message.includes("askew"))?.fix ?? "")?.[1];
  };
  assert.equal(told("2730", ["hole1", "antistud0"], [-1.5, 0, 0.6], { up: "+z" }), undefined, "antistud0 and hole1 would lie square there");
  assert.equal(told("60484", ["hole1", "hole4"], [-1, 0, 2], { axis: "y", up: "+z", front: "+x" }), "hole0 and hole1");
  assert.equal(told("87086", ["hole1", "hole3"], [-1, 2, -2], { axis: "z", up: "+z" }), undefined, "hole3 and hole1 would, their own axis along another");
  assert.equal(told("64782", ["hole4", "hole11"], [0, -4.05, 4], {}), undefined, "one turn lays it square");
  assert.equal(told("64682", ["hole7", "hole2"], [3, -1, -2], {}), "hole2 and hole7");
});

test("a part between two points that lean is no fault", () => {
  const s = new Sketch("t");
  near(s.part("15458", { hole0: [0, 0, 0], hole14: [10, 0, 0] }, { axis: "x", up: [0, 0.8, 0.6] }).hole("hole14"), [10, 0, 0]);
  near(s.part("15458", { hole2: [0, 5, 0], hole13: [8, 5, 2] }, { up: [0, 0.8, 0.6] }).hole("hole13"), [8, 5, 2]); // along its own diagonal, rolled about it
  near(s.part("40490", { hole0: [0, 9, 0], hole5: [3, 13, 0] }, { axis: "z" }).hole("hole5"), [3, 13, 0]);
  near(s.part("64179", { hole0: [0, 15, 0], hole5: [3, 19, 0] }, { axis: "z" }).hole("hole5"), [3, 19, 0]); // hole0 and hole16 would lie square there
  clean(s);
  assert.ok(actuatorArm().extension > 0);
});

test("every placement of a model can be stated as a connector at a point", SKIP, async () => {
  const dir = (p: Placement, v: Vec3): Dir => flip(mulVec(p.rotation, v));
  let lines = 0;
  for (const [name, { default: build }] of [...await smallModels(), ["elbow-gripper", { default: elbowGripper }]] as const) {
    const parts = build().flat();
    const s = new Sketch("again");
    for (const p of parts) {
      const [c] = p.part.connectors;
      const side = Math.abs(c.axis[1]) < 0.9 ? { up: dir(p, [0, -1, 0]) } : { front: dir(p, [0, 0, -1]) };
      s.part(p.part.id, { [c.name]: toStuds(worldPoint(p, c.mid)) }, { axis: dir(p, c.axis), ...side, color: p.color, extension: p.part.slide?.at, bend: p.part.bend });
    }
    const line = (p: Placed): string[] => pieceLines(p.part, p.color, p.rotation, p.position);
    const again = clean(s).parts;
    assert.deepEqual(again.flatMap(line), parts.flatMap(line), name);
    lines += again.flatMap(line).length;
  }
  assert.ok(lines > 500, String(lines));
});

test("every pin, axle, gear and bush of a model takes its turn when only its middle and its axis are given", SKIP, async () => {
  let open = 0;
  for (const [name, { default: build }] of await smallModels()) {
    const parts = build().flat();
    const s = new Sketch("again");
    for (const p of parts) {
      const core = coreOf(p.part);
      if (core && !p.part.bodies && /^Technic (Axle|Pin|Bush|Gear)/.test(p.part.name) && !/Connector/.test(p.part.name)) {
        const way = flip(mulVec(p.rotation, core.axis));
        const axis = (["x", "y", "z"] as const).find((_, i) => Math.abs(way[i]) > 0.9999); // without a sign: either way round
        s.on(p.part.id, toStuds(worldPoint(p, core.mid)), axis ?? way);
        open += 1;
      } else {
        const [c] = p.part.connectors;
        const front = Math.abs(c.axis[1]) < 0.9 ? { up: flip(mulVec(p.rotation, [0, -1, 0])) } : { front: flip(mulVec(p.rotation, [0, 0, -1])) };
        s.part(p.part.id, { [c.name]: toStuds(worldPoint(p, c.mid)) }, { axis: flip(mulVec(p.rotation, c.axis)), ...front, extension: p.part.slide?.at, bend: p.part.bend });
      }
    }
    const pairs = (m: Model): string[] => {
      const n = new Map(m.flat().map((p, i) => [p.key, i]));
      return m.flatConnections().filter((c) => c.relation === "mate").map((c) => [n.get(c.a.part)!, n.get(c.b.part)!].sort((a, b) => a - b).join(" ")).sort();
    };
    const found = Model.fromPlacements("same", [{ text: "", items: parts.map((p) => ({ part: p.part, color: 0, rotation: p.rotation, position: p.position })) }]);
    const again = clean(s);
    assert.deepEqual(pairs(again), pairs(found), name);
    assert.ok(!runChecks(toModelJson(again), { only: "connection" }).checks[0].findings.some((f) => f.code === "axle-roll"), name);
  }
  assert.equal(open, 78);
});

test("join pins parts face to face through free shared holes", SKIP, () => {
  const s = new Sketch("t");
  const a = s.beam("40490", [0, 0, 0], "+x");
  const b = s.beam("40490", [2, 0, 1], "+x");
  const c = s.beam("32316", [4, 0, 2], "+x");
  s.join([a, b]);
  s.join([a, b, c], { pins: 1, free: true });
  const m = clean(s);
  assert.deepEqual(m.parts.slice(3).map((p) => [p.part.id, ...toStuds(p.position).slice(0, 1)]), [["2780", 2], ["2780", 8], ["32556", 5]]);
  assert.equal(m.connections.length, 2 * 2 + 3 + 0);
  assert.equal(components(new ModelView(toModelJson(m))).length, 1);

  const frame = new Sketch("u");
  const arm = new Sketch("arm");
  const beam = arm.beam("32523", [0, 0, 0], "+x");
  arm.step("");
  const post = frame.beam("40490", [-2, 0, 1], "+x");
  const seen = frame.place(arm, [0, 0, 0], { mirror: "x" }).of(beam);
  near(seen.hole(2), [-2, 0, 0]);
  frame.join([post, seen], { pins: 3 });
  const joined = clean(frame);
  assert.deepEqual(joined.parts.slice(1).map((p) => p.position[0]).sort((p, q) => p - q), [-40, -20, 0]);
  assert.equal(joined.connections.length, 6);

  const apart = new Sketch("v");
  const [low, high] = [apart.beam("32523", [0, 0, 0], "+x"), apart.beam("32523", [0, 1, 1], "+x")];
  apart.join([low, high]);
  const lid = apart.beam("32523", [0, 0, 1], "+x");
  apart.join([low, lid], { pins: 3 });
  apart.join([low, lid]);
  const { faults } = built(apart);
  assert.equal(faults.length, 2);
  assert.match(faults[0].message, /share no hole face to face/);
  assert.match(faults[0].fix, /1\.00 studs beside each other/);
  assert.match(faults[1].message, /share 0 free holes, one is needed: pins#2/);
});

// Runs a test in a workspace like the fixtures' whose catalog sets parts aside.
const withSetAside = (ids: string[], run: () => void): void =>
  withCatalog((parts) => parts.map((p) => (ids.includes(p.id) ? { ...p, verification: { ...p.verification, status: "failed", findings: ["mesh inside a bore"] } } : p)), run);

// Runs a test in a workspace like the fixtures' whose catalog holds a twin of each part, its equivalent, which the inventory does not list.
const withTwins = (ids: string[], run: () => void): void =>
  withCatalog((parts) => parts.flatMap((p) => (ids.includes(p.id) ? [{ ...p, equivalentTo: [`${p.id}-twin`] }, { ...p, id: `${p.id}-twin`, equivalentTo: [p.id] }] : [p])), run);

// Runs a test in a workspace like the fixtures' whose inventory is so many counted pieces of each part.
const withStock = (stock: Record<string, number>, run: () => void): void =>
  withWorkspace((dir) => writeFileSync(join(dir, "inventory/inventory.csv"), ["part_id,color_id,color,name,qty,source", ...Object.entries(stock).map(([id, n]) => `${id},0,Black,${getPart(id).name},${n},scan`), ""].join("\n")), run);

// The same with counted pieces of a BrickLink colour.
const withLots = (rows: string[], run: () => void): void =>
  withWorkspace((dir) => writeFileSync(join(dir, "inventory/inventory.csv"), ["part_id,color_id,color,name,qty,source", ...rows.map((row) => row.split(",")).map(([id, colour, n]) => `${id},${colour},A colour,${getPart(id).name},${n},scan`), ""].join("\n")), run);

const withCatalog = (change: (parts: CatalogPart[]) => CatalogPart[], run: () => void): void =>
  withWorkspace((dir) => {
    const file = join(dir, "catalog/catalog.json");
    const catalog = JSON.parse(readFileSync(file, "utf8")) as { parts: CatalogPart[] };
    writeFileSync(file, JSON.stringify({ ...catalog, parts: change(catalog.parts) }));
  }, run);

// Runs a test in a copy of the fixtures' workspace that `change` has altered.
function withWorkspace(change: (dir: string) => void, run: () => void): void {
  const dir = mkdtempSync(join(tmpdir(), "sketch-ws-"));
  const before = process.env[WORKSPACE_ENV];
  try {
    copyWorkspace(dir);
    change(dir);
    process.env[WORKSPACE_ENV] = dir;
    run();
  } finally {
    process.env[WORKSPACE_ENV] = before;
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the facts of every part on studs tell its places as `brick` puts it at cell [0, 0] and level 0", () => {
  const onStuds = [...loadCatalog().values()].filter((p) => usable(p) && underside(p, IDENTITY).length > 0);
  assert.ok(onStuds.length > 0);
  for (const p of onStuds) {
    const s = new Sketch("one", { buy: true });
    s.brick(p.id, [0, 0], 0);
    const [{ rotation, position }] = clean(s).parts;
    assert.deepEqual(standing(p), { rotation, position }, p.id);
  }
});

test("every fault of a sketch is collected, each with its line and a fix", () => {
  const s = new Sketch("t");
  const other = new Sketch("other");
  const stray = other.beam("32523", [0, 0, 0], "+x");
  const cases: [RegExp, () => unknown][] = [
    [/no-such-part/, () => s.brick("no-such-part", [0, 0], 0)],
    [/is 5\.186 holes from/, () => s.strut([0, 0, 0], [3.3, 4, 0], { label: "brace" })],
    [/between two holes/, () => s.beam("40490", [0, 0, 0], [2.5, 0, 0])],
    [/no beam with 41 holes is in stock, the longest has 15/, () => s.strut([0, 0, 0], [40, 0, 0])],
    [/its row runs along "\+x", not square to its holes along "x"/, () => s.beam("32316", [0, 0, 0], "+x", { axis: "x" })],
    [/has no connector hole9/, () => s.part("32316", { hole9: [0, 0, 0] })],
    [/2\.000 studs apart on it, the points 3\.000/, () => s.part("32316", { hole0: [0, 0, 0], hole2: [0, 3, 0] })],
    [/slides/, () => s.on("61927c01", [0, 0, 0], "z")],
    [/are 10\.05 to 15\.03 studs apart over its stroke, the points 30\.000/, () => s.part("61927c01", { hole1: [0, 0, 0], hole0: [0, 30, 0] })],
    [/does not slide/, () => s.on("3705", [0, 0, 0], "z", { extension: 10 })],
    [/does not bend/, () => s.on("3705", [0, 0, 0], "z", { bend: [10, 0] })],
    [/only a turntable does/, () => s.on("3705", [0, 0, 0], "z", { angle: 10 })],
    [/"up" is no direction/, () => s.on("3705", [0, 0, 0], "up" as Dir)],
    [/45 is no quarter turn/, () => s.brick("3003", [0, 0], 0, { turn: 45 })],
    [/no notches for a chain/, () => s.chain(s.on("3647", [0, 30, 0], "z"), s.on("x187", [0, 34, 0], "z"))],
    [/the straight runs of the chain are 3\.750 and 3\.750 links long, not both a whole number/, () => s.chain(s.on("x187", [0, 40, 0], "z"), s.on("x187", [0, 43, 0], "z"))],
    [/the straight runs of the chain are 5\.166 and 4\.161 links long, not both a whole number/, () => s.chain(s.on("x187", [0, 40, 0], "z"), s.on("3649", [4, 40, 0], "z"))],
    [/its 32 links are 1 stud longer than the way round its wheels, and 31 are 0\.5 too short/, () => s.tread([0, 0, 0], [16, 0, 0])],
    [/it has 1 points/, () => s.string([[0, 0, 0]])],
    [/starts at no part/, () => s.hang("3700", "hole0", s.string([[0, 9, 0], [0, 8, 0]]))],
    [/a load of 0 g/, () => s.hang("3700", "hole0", s.string([[s.beam("32316", [0, 60, 0], "+x"), "hole2"], [2, 58, 0]]), { grams: 0 })],
    [/whole cells and levels/, () => s.at([0, 0, 0], { turn: 30 }, () => s.layer(rect(0, 0, 2, 2), 0))],
    [/is a part of other/, () => s.join([stray, stray])],
    [/holds t itself/, () => s.place(s, [0, 0, 0])],
    [/has no hole 9/, () => s.beam("32316", [0, 70, 0], "+x").hole(9)],
  ];
  const first = Number(/sketch\.test\.ts:(\d+)/.exec(new Error().stack!)![1]) - 1 - cases.length;
  for (const [, run] of cases) run();
  s.step("");
  s.brick("3003", [0, 0], 0);
  const m = s.build();
  const chains = 3; // reported when the model is built
  const said = [...m.faults].sort((a, b) => a.line! - b.line!);
  assert.equal(said.length, cases.length + 1, said.map((f) => f.message).join("\n"));
  cases.forEach(([text], n) => {
    assert.match(said[n].message, text);
    assert.equal(said[n].line, first + n, said[n].message);
    assert.ok(said[n].fix.length > 0 && said[n].label, said[n].message);
  });
  assert.equal(m.faults.filter((f) => /chain/.test(f.label!)).length, chains);
  assert.match(said.at(-1)!.message, /come after its last step/);
  assert.ok(m.parts.some((p) => p.part.id === "3003"), "what comes after a fault is built");
  assert.equal(said.find((f) => /no notches/.test(f.message))!.fix, "Use gears that take a chain: 4019, x187, 3649.");
  assert.match(said[1].fix, /nearest points a whole number of holes away: \(3\.3, 5, 0\) at 6, \(4\.3, 5\.5, 0\) at 7, \(5\.3, 6, 0\) at 8/);
  assert.throws(() => saveMpd(m, import.meta.url), /is not finished, it has 26 faults/);
});

test("a beam given a vector for its point says what it read and what to write, and builds with that", () => {
  const rise = Math.sqrt(20 ** 2 - 8 ** 2);
  // Two calls, each with an axis too: the part, the first point, the vector and what is said of them.
  const calls: [string, Point, Point, Dir | undefined, string][] = [
    ["32278", [8, 3.5, 6.5], [-8, rise, 0], undefined, 'its row runs from (8, 3.5, 6.5) to the point (-8, 18.33, 0), not square to its holes along "z"'],
    ["32278", [8, 3.5, 6.5], [-8, rise, 0], "z", 'its row runs from (8, 3.5, 6.5) to the point (-8, 18.33, 0), not square to its holes along "z"'],
    ["41239", [1.02, 0, 4.5], [1, 0, 0], undefined, "the point (1, 0, 0) is 4.500 holes from (1.02, 0, 4.5), between two holes"],
    ["41239", [1.02, 0, 4.5], [1, 0, 0], "z", 'its row runs from (1.02, 0, 4.5) to the point (1, 0, 0), not square to its holes along "z"'],
  ];
  for (const [id, at, vector, axis, message] of calls) {
    const s = new Sketch("t");
    s.beam(id, at, vector, { axis });
    s.step("");
    const [fault, ...more] = s.build().faults;
    assert.deepEqual([fault.message, more], [message, []]);
    assert.match(fault.fix, /^Three numbers are a point, not a vector: for a direction give the first point plus the vector, a whole number of holes long\. /);
    const written = new Sketch("t");
    const row = written.beam(id, at, [at[0] + vector[0], at[1] + vector[1], at[2] + vector[2]], { axis });
    const long = Math.hypot(...vector);
    near(row.hole(1), [at[0] + vector[0] / long, at[1] + vector[1] / long, at[2]]);
    clean(written);
  }
  // A row between two points across the front is told the axis that is square to it.
  const across = new Sketch("t");
  across.beam("32524", [2, 0, 0], [2, 3, 4], { axis: "z" });
  across.step("");
  assert.match(across.build().faults[0].fix, / Else give an axis square to the row, such as "x"\.$/);
});

test("an axis that two points contradict is refused with the one that fits them", () => {
  const fixOf = (id: string, points: Record<string, Point>, axis: Dir): string => {
    const s = new Sketch("t");
    s.part(id, points, { axis });
    const [fault, ...more] = built(s).faults;
    assert.match(fault.message, /^\w+ cannot point along that axis with \w+ at its point$/);
    assert.deepEqual(more, []);
    return fault.fix;
  };
  const fits = (id: string, points: Record<string, Point>, axis: Dir): void => {
    const s = new Sketch("t");
    s.part(id, points, { axis });
    clean(s);
  };
  // A crank by its cross hole and its handle, which stands 2 studs aside and 1.05 along the shaft.
  for (const [z, axis, other] of [[1.05, "+z", "-z"], [-1.05, "-z", "+z"]] as const) {
    const crank: Record<string, Point> = { axlehole0: [0, 0, 0], end0: [0, 2, z] };
    assert.equal(fixOf("33299", crank, other), `Give axis "${axis}", or leave it out.`);
    assert.equal(fixOf("33299", crank, "x"), `Give axis "${axis}", or leave it out.`);
    fits("33299", crank, axis);
  }
  // A beam by two holes of its row turns about it, so either way across it fits.
  const row: Record<string, Point> = { axlehole0: [0, 0, 0], hole2: [0, 3, 0] };
  assert.equal(fixOf("32140", row, "+y"), 'Give axis "x" or "z", or leave it out.');
  for (const axis of ["x", "z"] as const) fits("32140", row, axis);
  // A pin by its two ends lies along the points, here along no main direction.
  const pin: Record<string, Point> = { end0: [0, 0, 0], end1: [0.66, 0.88, 0] };
  assert.equal(fixOf("2780", pin, "x"), "Give axis [-0.6, -0.8, 0], or leave it out.");
  fits("2780", pin, [-0.6, -0.8, 0]);
  // A crank that leans as well as turns about the line of its points has no one axis.
  const reach = Math.hypot(2, 1.05) / Math.SQRT2;
  assert.equal(fixOf("33299", { axlehole0: [0, 0, 0], end0: [0, reach, reach] }, "z"), "Leave axis out, or give the one axlehole0 has when both points are met.");
});

test("an error of the toolkit is thrown on, and only a refusal becomes a fault", SKIP, async () => {
  const TOOLKIT = "The toolkit failed on this call. Correct the call if it is wrong, else report it with the feedback skill.";
  const lineHere = /sketch\.test\.ts:(\d+)/;
  // A colour that fails while the sketch reads it, in the model's own code or in the toolkit it calls.
  const own = { get color(): number { throw new TypeError("no colour"); } };
  assert.throws(() => new Sketch("t").brick("3001", [0, 0], 0, own), (e: Error) => e instanceof TypeError && e.message === "no colour");
  const failure = async (draw: (s: Sketch) => void): Promise<Finding> => {
    const { checks } = await reportOf({ default: () => {
      const s = new Sketch("t");
      draw(s);
      return built(s);
    } });
    assert.deepEqual(checks.map((c) => [c.check, c.findings.map((f) => f.code)]), [["build", ["build"]]]);
    return checks[0].findings[0];
  };
  let line = 0;
  const inToolkit = await failure((s) => {
    line = Number(lineHere.exec(new Error().stack!)![1]) + 1;
    s.brick("3001", [0, 0], 0, { get color(): number { return turned(undefined as unknown as Point, [0, 0, 0], "z", 90)[0]; } });
  });
  assert.deepEqual([inToolkit.message.split(": ")[0], inToolkit.fix], [`model.ts (line ${line})`, TOOLKIT]);
  assert.equal((await failure((s) => s.brick("3001", [0, 0], 0, own))).fix, "Fix the generator at that line.");

  // Raised deep in the toolkit, below twelve submodels, it still has a line.
  const deep = await failure((s) => {
    let inner = new Sketch("s0", { stepLimit: Symbol("ten") as unknown as number });
    inner.brick("3001", [0, 0], 0);
    inner.step("");
    for (let n = 1; n < 12; n += 1) {
      const outer = new Sketch(`s${n}`);
      outer.place(inner, [0, 0, 0]);
      outer.step("");
      inner = outer;
    }
    s.place(inner, [0, 0, 0]);
  });
  assert.match(deep.message, /^model\.ts \(line \d+\): .*Symbol/);
  assert.equal(deep.fix, TOOLKIT);

  // Every place that turns a refusal into a fault throws anything else on.
  const symbol = Symbol("one") as unknown as number;
  const thrownBy: [string, (s: Sketch) => unknown][] = [
    ["a hole", (s) => s.beam("32316", [0, 0, 0], "+x").hole(symbol)],
    ["a frame", (s) => s.at([0, 0, 0], { rotate: [[1n, 0, 0] as unknown as Dir, 0] }, () => undefined)],
    ["a chain", (s) => s.chain(s.on("x187", [0, 0, 0], "z"), s.on("x187", [0, 4, 0], "z"), { links: symbol })],
  ];
  for (const [what, call] of thrownBy) assert.throws(() => {
    const s = new Sketch("t");
    call(s);
    built(s);
  }, TypeError, what);
  withCatalog((parts) => parts.map((p) => (p.id === "3010" ? { ...p, bodies: [{ pieces: [] }] } : p)), () => {
    const meshless = (draw: (s: Sketch, sub: Sketch) => void): void => assert.throws(() => {
      const [s, sub] = [new Sketch("t"), new Sketch("sub")];
      sub.brick("3010", [0, 0], 0);
      sub.step("");
      draw(s, sub);
      built(s);
    }, /^Error: part 3010 has no mesh$/);
    meshless((s, sub) => s.place(sub, [0, 0, 0], { mirror: "x" }));
    meshless((s) => {
      s.brick("3010", [0, 0], 0);
      s.layer(rect(0, 0, 4, 4), 0);
    });
  });

  // What the sketch, a part's connectors and the catalog refuse are faults with a fix.
  withSetAside(["3700"], () => {
    const s = new Sketch("t");
    s.brick("no-such-part", [0, 0], 0);
    s.part("32316", { hole9: [0, 0, 0] });
    s.brick("3700", [0, 0], 0);
    s.layer(rect(0, 0, 2, 2), 0, { function: "Gate" });
    const m = built(s);
    assert.deepEqual(m.faults.map((f) => f.message.split(" ").slice(0, 5).join(" ")), ["part no-such-part is not in", "32316 has no connector hole9;", "part 3700 Technic Brick 1", "it is a layer of"]);
    const advice = "Take part numbers and connector names from the catalog.";
    assert.deepEqual(m.faults.map((f) => f.fix), [advice, advice, advice, "Leave function out."]);
  });
});

test("without the part shapes on this computer no layer is laid, and one fault says what to run", () => {
  const empty = mkdtempSync(join(tmpdir(), "sketch-bare-"));
  try {
    const draw = `const { rect, Sketch } = await import(${JSON.stringify(pathToFileURL(join(APP, "entry/sketch.ts")).href)});
      const s = new Sketch("t"); s.brick("3003", [0, 0], 0); s.layer(rect(0, 0, 4, 4), 0); s.step("");
      const m = s.build(); console.log(JSON.stringify([m.parts.length, m.faults]));`;
    const run = spawnSync(process.execPath, ["--input-type=module", "-e", draw], { encoding: "utf8", env: { ...process.env, CLAUDE_PLUGIN_DATA: empty } });
    assert.equal(run.status, 0, run.stderr);
    const [parts, faults] = JSON.parse(run.stdout) as [number, { message: string; fix: string }[]];
    const said = [["no layer of t is laid: the part shapes are not on this computer", "Run brickineer doctor, which says what is missing."]];
    assert.deepEqual([parts, faults.map((f) => [f.message, f.fix])], [1, said]);
    // The same when the file of one part alone is missing.
    withCatalog((all) => all.map((p) => (p.id === "3010" ? { ...p, ldraw: ["no-such-file"] } : p)), () => {
      const s = new Sketch("t");
      s.brick("3010", [0, 0], 0);
      s.layer(rect(0, 0, 4, 4), 0);
      assert.deepEqual(built(s).faults.map((f) => [f.message, f.fix]), said);
    });
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
});

test("the sketch places no part the catalog sets aside, neither by name nor from the stock", () => {
  const draw = (buy: boolean): Model => {
    const s = new Sketch("aside", { buy });
    s.brick("3700", [0, 0], 0);
    s.strut([0, 9, 0], [4, 9, 0]);
    if (!NO_GEOMETRY) s.layer(rect(0, 0, 8, 8), 3);
    if (buy) {
      // More than the stock holds: a strut and a wall that take what they lack from the catalog.
      for (let n = 0; n < 40; n += 1) s.strut([0, 20, n], [10, 20, n]);
      if (!NO_GEOMETRY) s.layer(rim(0, 60, 25, 40), 0, { layers: 6 });
    }
    return built(s);
  };
  const of = (ids: string[]) => (m: Model): string[] => ids.filter((id) => m.parts.some((p) => p.part.id === id));
  const [layers, bought] = NO_GEOMETRY ? [[], []] : [["3007"], ["3008"]];
  for (const [buy, ids] of [[false, ["3700", "32316", ...layers]], [true, ["3700", "32316", ...layers, "32525", ...bought]]] as const) {
    const placed = of([...ids]);
    assert.deepEqual(placed(draw(buy)), ids);
    withSetAside([...ids], () => {
      const m = draw(buy);
      assert.deepEqual(placed(m), []);
      assert.equal(m.faults.length, 1);
      assert.match(m.faults[0].message, /3700 .* cannot be used in a design: catalog status failed, mesh inside a bore/);
    });
  }
  // A wheel of a tread is refused like a part placed by itself, and the tread with it.
  withSetAside(["42610"], () => {
    const s = new Sketch("aside");
    assert.deepEqual(s.tread([0, 0, 0], [12, 0, 0], { round: [["42610", [6, -2, 0]]] }), { links: 0, slack: 0, turns: [0, 0, 0] });
    const { parts, faults } = built(s);
    assert.equal(parts.length, 0);
    assert.match(faults.map((f) => f.message).join(), /42610 .* cannot be used in a design: catalog status failed, mesh inside a bore/);
  });
  // An equivalent that may be used does not bring the part itself back.
  withCatalog((parts) => parts.flatMap((p) => (p.id === "3007" ? [{ ...p, equivalentTo: ["3007-twin"], verification: { ...p.verification, status: "failed", findings: ["mesh inside a bore"] } }, { ...p, id: "3007-twin", equivalentTo: ["3007"] }] : [p])), () => {
    assert.deepEqual(of(["3007", "3007-twin"])(draw(false)), NO_GEOMETRY ? [] : ["3007-twin"]);
  });
});

test("each call that names a part, or lays one of the kit's own, refuses one the catalog sets aside, and so do the mirror and a stored model", () => {
  const { chain, track } = kit();
  const string = (s: Sketch): StringRef => s.string([[s.beam("32316", [0, 60, 0], "+x"), "hole2"], [2, 58, 0]]);
  const beams = (s: Sketch): Ref[] => [0, 1].map((z) => s.beam("32316", [0, 0, z], "+x", { axis: "z" }));
  const calls: Record<string, [id: string, draw: (s: Sketch) => unknown]> = {
    brick: ["3001", (s) => s.brick("3001", [0, 0], 0)],
    beam: ["32316", (s) => s.beam("32316", [0, 0, 0], "+x")],
    on: ["3705", (s) => s.on("3705", [0, 0, 0], "z")],
    part: ["32316", (s) => s.part("32316", { hole0: [0, 0, 0] })],
    join: ["2780", (s) => s.join(beams(s))],
    chain: [chain.link, (s) => s.chain(s.on("x187", [0, 0, 0], "z"), s.on("x187", [0, 8, 0], "z"))],
    tread: [track.link, (s) => s.tread([0, 0, 0], [15, 0, 0])],
    hang: ["3700", (s) => s.hang("3700", "hole0", string(s))],
  };
  const refused = (id: string): RegExp => new RegExp(`\\b${id} .* cannot be used in a design: catalog status failed, mesh inside a bore`);
  const drawn = (draw: (s: Sketch) => unknown): Model => {
    const s = new Sketch("aside", { buy: true });
    draw(s);
    return built(s);
  };
  for (const [call, [id, draw]] of Object.entries(calls)) {
    const holds = (m: Model): boolean => m.parts.some((p) => p.part.id === id);
    const whole = drawn(draw);
    assert.deepEqual([holds(whole), whole.faults.filter((f) => !f.note)], [true, []], call);
    withSetAside([id], () => {
      const m = drawn(draw);
      assert.ok(!holds(m), call);
      assert.match(m.faults.map((f) => f.message).join("\n"), refused(id), call);
    });
  }
  // The mirror of a part whose image is set aside, and a stored model that names one.
  const [own, image] = ["64391", "64683"];
  withSetAside([image], () => assert.throws(() => mirrorPart({ id: own }), refused(image)));
  const stored = toModelJson(drawn((s) => s.brick("3001", [0, 0], 0)));
  withSetAside(["3001"], () => assert.throws(() => new ModelView(stored), refused("3001")));
});

test("a missing number refuses the part or the frame it belongs to, and names what depends on a lost part", () => {
  const s = new Sketch("t");
  s.on("2780", [0, 1] as unknown as Point, "z");
  s.at([0, 0] as unknown as Point, {}, () => s.brick("3001", [0, 0], 0, { label: "inside" }));
  s.polar(2, [0, 0, 0], "y", () => s.brick("3003", [2, 2], 0));
  s.polar(2, [0, 0, 0], "y", () => s.brick("3003", [2, 2], 9, { label: "far" }), "text" as unknown as number);
  const brace = s.strut([0, 0, 0], [3.3, 4, 0], { label: "brace" });
  const pin = s.on("2780", brace.hole(0), "z", { label: "pin" });
  const [x, y] = brace.hole(1);
  s.on("3705", [x + 1, y, 0], "z", { label: "axle" });
  s.join([brace, brace]);
  const hook = s.hang("3700", "hole0", s.string([[pin, "end0"], [0, 0, 0]], { label: "cord" }), { label: "hook" });
  s.on("2780", hook.hole(0), "z", { label: "last" });
  const m = built(s);
  assert.deepEqual(m.parts.map((p) => p.part.id), ["3003", "3003"]);
  assert.ok(m.parts.every((p) => p.position.every(Number.isFinite)));
  assert.deepEqual(m.faults.map((f) => [f.label, f.message]).filter(([l]) => l !== "brace"), [
    ["2780", "a coordinate is missing or no number"],
    ["at", "a coordinate is missing or no number, so what is drawn in the frame is left out: inside"],
    ["polar#2", "a coordinate is missing or no number, so what is drawn in the frame is left out: far, far#2"],
    ["pin", "it depends on brace, which could not be placed"],
    ["axle", "it depends on a part that could not be placed: far, far#2, brace, pin"],
    ["pins", "it depends on brace, which could not be placed"],
    ["cord", "it depends on pin, which could not be placed"],
    ["hook", "it depends on cord, which could not be placed"],
    ["last", "it depends on hook, which could not be placed"],
  ]);
});

test("the faults of a sketch are the first check of its report, and a generator that throws is reported with its line", SKIP, async () => {
  const report = await reportOf({ default: () => {
    const s = new Sketch("t");
    s.strut([0, 0, 0], [3.3, 4, 0], { label: "brace" });
    s.brick("3001", [0, 0], 0);
    return built(s);
  } });
  assert.deepEqual(report.checks.map((c) => c.check), ["build", "inventory", "connection", "collision", "kinematics", "structure", "stability"]);
  const [fault] = report.checks[0].findings;
  assert.deepEqual([report.ok, report.errors, fault.severity, fault.code], [false, 1, "error", "build"]);
  assert.match(fault.message, /^brace \(line \d+\): .* no whole number$/);
  const [thrown] = (await reportOf({ default: () => {
    throw new Error("no such thing");
  } })).checks[0].findings;
  assert.match(thrown.message, /^model\.ts \(line \d+\): no such thing$/);
});

test("cells are sets: union and minus, and rim leaves the middle", () => {
  assert.equal(rim(0, 0, 5, 4).length, 14);
  assert.equal(rim(0, 0, 6, 6, 2).length, 32);
  assert.equal(minus(rect(0, 0, 5, 4), rim(0, 0, 5, 4)).length, 6);
  assert.equal(union(rect(0, 0, 2, 2), rect(1, 0, 2, 2)).length, 6);
  assert.equal(rect(0, 0, 4, 4, (i, k) => i !== k).length, 12);
});

const studsOf = (parts: Placed[]): number => parts.reduce((n, p) => n + p.part.connectors.filter((c) => c.type === "stud").length, 0);
const labelled = (m: Model, label: RegExp): Placed[] => m.flat().filter((p) => label.test(p.label ?? ""));
const cellsOf = (p: Placed): string[] => p.part.connectors.filter((c) => c.type === "stud").map((c) => toStuds(worldPoint(p, c.base))).map(([x, , z]) => `${Math.floor(x)},${Math.floor(z)}`);

// How many cell sides of an upper layer lie between two of its pieces and above two pieces of the lower one.
function seamsOverSeams(lower: Placed[], upper: Placed[]): number {
  const [below, above] = [lower, upper].map((list) => new Map(list.flatMap((p, n) => cellsOf(p).map((c): [string, number] => [c, n]))));
  return [...above].reduce((sum, [c, n]) => {
    const [i, k] = c.split(",").map(Number);
    return sum + [`${i + 1},${k}`, `${i},${k + 1}`].filter((o) => above.has(o) && above.get(o) !== n && below.has(c) && below.has(o) && below.get(c) !== below.get(o)).length;
  }, 0);
}

test("layers cover their cells within the stock, lock each other and leave out what other parts fill", SKIP, () => {
  const s = new Sketch("t");
  s.layer(rect(0, 0, 12, 8), 0, { kind: "plate", layers: 2, label: "base" });
  s.brick("3702", [2, 0], 2, { label: "set-in" });
  s.layer(rim(0, 0, 12, 8), 2, { layers: 2, label: "wall" });
  s.on("3706", [6, 1.5, 0.5], "z", { label: "shaft" });
  s.layer(rect(0, 0, 12, 1), 2, { label: "again" });
  const m = built(s);
  assert.deepEqual(errors(m), []);
  assert.equal(components(new ModelView(toModelJson(m))).length, 1);
  assert.equal(studsOf(labelled(m, /^base/)), 2 * 96);
  assert.equal(studsOf(labelled(m, /^wall\.1/)), rim(0, 0, 12, 8).length - 8);
  assert.equal(studsOf(labelled(m, /^wall\.2/)), rim(0, 0, 12, 8).length);
  assert.equal(labelled(m, /^again/).length, 0);
  assert.deepEqual(m.faults.map((f) => [f.note, f.label, f.message]), [
    [true, "wall", "it leaves out 8 cells that set-in fill: level 2: 2,0 3,0 4,0 5,0 6,0 7,0 8,0 9,0"],
    [true, "again", "it leaves out 12 cells that wall.1, set-in fill: level 2: 0,0 1,0 2,0 3,0 4,0 5,0 6,0 7,0 and 4 more"],
  ]);
  assert.equal(seamsOverSeams(labelled(m, /^base\.1/), labelled(m, /^base\.2/)), 0);
  assert.equal(seamsOverSeams(labelled(m, /^wall\.1/), labelled(m, /^wall\.2/)), 0);
  assert.ok(labelled(m, /^base/).every((p) => !/ 1 x /.test(p.part.name)), "pieces one stud wide are kept for walls");
  const again = new Sketch("t");
  again.layer(rect(0, 0, 12, 8), 0, { kind: "plate", layers: 2, label: "base" });
  assert.deepEqual(labelled(built(again), /^base/).map((p) => [p.part.id, p.position]), labelled(m, /^base/).map((p) => [p.part.id, p.position]), "the same layer is laid the same way");
  // A layer in a frame turned by a quarter lies on the cells the frame gives it.
  const quarter = new Sketch("q");
  quarter.at([0, 0, 0], { turn: 90 }, () => quarter.layer(rect(0, 0, 4, 2), 0));
  assert.deepEqual(clean(quarter).parts.flatMap(cellsOf).sort(), rect(0, -4, 2, 4).map((c) => c.join(",")).sort());
});

test("a layer never uses more of a part than the inventory check allows", SKIP, () => {
  const limitOf = partLimits();
  const s = new Sketch("t");
  const tower = new Sketch("tower");
  tower.layer(rim(0, 0, 6, 6), 0, { layers: 4, label: "tower" });
  tower.step("");
  s.place(tower, [0, 0, 0]);
  s.place(tower, [8, 0, 0]);
  for (let n = 0; n < 8; n += 1) s.brick("3003", [20 + 2 * (n % 4), n < 4 ? 0 : 2], 0);
  s.layer(rect(0, 10, 40, 30), 0, { layers: 2, label: "field" });
  const m = built(s);
  const used = new Map<string, number>();
  for (const p of m.flat()) used.set(p.part.id, (used.get(p.part.id) ?? 0) + 1);
  for (const [id, n] of used) assert.ok(n <= limitOf(getPart(id)).limit, `${n} of ${id}, ${limitOf(getPart(id)).limit} may be used`);
  assert.ok(!findings(m).some((f) => f.code === "shortfall"));
  assert.equal(used.get("3003"), limitOf(getPart("3003")).limit, "the layers take what is left");
  const short = m.faults.filter((f) => !f.note);
  assert.ok(short.length > 0);
  assert.match(short[0].message, /^\d+ of its cells stay open for want of bricks: level \d+: -?\d+,-?\d+ /);
  assert.match(short[0].fix, /^Left of the bricks: /);
});

test("a strut is the shortest beam in stock that reaches, and the next longer one when those are used up", () => {
  const limitOf = partLimits();
  const s = new Sketch("t");
  const [eleven, thirteen] = ["32525", "41239"].map((id) => limitOf(getPart(id)).limit);
  for (let n = 0; n <= eleven + thirteen; n += 1) s.strut([0, 0, n], [10, 0, n]);
  const used = clean(s).parts.map((p) => p.part.id);
  assert.deepEqual([used.filter((id) => id === "32525").length, used.filter((id) => id === "41239").length, used.at(-1)], [eleven, thirteen, "32278"]);
});

test("parts are equivalents whichever of them says so, and so are the equivalents of an equivalent", SKIP, () => {
  const worms = ["4716", "32905"];
  const limits = (ids: string[]): [string, number][] => ids.map((id) => [countedAs(getPart(id)), partLimits()(getPart(id)).limit]);
  assert.deepEqual(limits(worms), [["32905", 4], ["32905", 4]]);
  // The worms with only one of them naming the other.
  for (const silent of worms) {
    withCatalog((parts) => parts.map((p) => (p.id === silent ? { ...p, equivalentTo: undefined } : p)), () => {
      assert.deepEqual(limits(worms), [["32905", 4], ["32905", 4]], `${silent} names none`);
      const s = new Sketch("t");
      worms.forEach((id, row) => {
        for (let n = 0; n < 4; n += 1) s.on(id, [4 * n, 0, 4 * row], "z");
      });
      assert.deepEqual(findings(built(s)).filter((f) => f.code === "shortfall").map((f) => f.message), ["32905 Technic Gear Worm Screw with Axle Hole and its equivalent 4716: need 8 together, only 4 owned; short by 4"]);
    });
  }
  // c names b, b names a: one count for the three, and none for a part no link reaches.
  const chain = (parts: CatalogPart[]): CatalogPart[] => parts.flatMap((p) => (p.id === "32525" ? [p, { ...p, id: "32525-b", equivalentTo: ["32525"] }, { ...p, id: "32525-c", equivalentTo: ["32525-b"] }] : [p]));
  withCatalog(chain, () => assert.deepEqual(limits(["32525", "32525-b", "32525-c", "41239"]), [["32525", 12], ["32525", 12], ["32525", 12], ["41239", 8]]));
});

test("struts are chosen against what the whole model uses, every copy of a submodel included", SKIP, () => {
  assert.deepEqual(["32525", "41239", "32278"].map((id) => partLimits()(getPart(id)).limit), [12, 8, 12], "beams of 11, 13 and 15 holes the fixture may use");
  // A submodel with one strut placed so many times, and beams of 11 holes named after it.
  const strutted = (copies: number, named: number): Model => {
    const arm = new Sketch("arm");
    near(arm.strut([0, 0, 0], [10, 0, 0], { label: "brace" }).hole(10), [10, 0, 0]);
    arm.step("");
    const s = new Sketch("t");
    for (let n = 0; n < copies; n += 1) s.place(arm, [0, 0, 2 * n]);
    for (let n = 0; n < named; n += 1) s.beam("32525", [0, 20, n], "+x");
    return built(s);
  };
  const braces = (m: Model): string[] => [...new Set(labelled(m, /^brace$/).map((p) => p.part.id))];
  for (const [copies, named, id] of [[12, 0, "32525"], [8, 5, "41239"], [12, 1, "32278"]] as const) {
    const m = strutted(copies, named);
    assert.deepEqual([m.faults, braces(m)], [[], [id]], `${copies} copies beside ${named}`);
    const [brace] = labelled(m, /^brace$/);
    for (const x of [0, 10]) assert.ok(brace.part.connectors.some((c) => c.type === "pin-hole" && Math.hypot(...worldPoint(brace, c.mid).map((v, i) => v - [20 * x, 0, 0][i])) < 1e-9), `a hole at x ${x}`);
    assert.deepEqual(findings(m).filter((f) => f.code === "shortfall"), []);
  }
  const over = strutted(20, 0);
  const [fault, ...rest] = over.faults;
  assert.deepEqual([fault.label, fault.message, rest], ["arm/brace", "no beam with 11 or more holes is left for its 20 copies", []]);
  assert.ok(fault.line! > 0 && fault.fix.length > 0);
  assert.equal(over.flat().length, 20, "it is drawn all the same");
});

test("a strut counts a beam and its equivalents together", () => {
  withTwins(["32525"], () => {
    const eleven = partLimits()(getPart("32525")).limit;
    assert.equal(partLimits()(getPart("32525-twin")).limit, eleven);
    const s = new Sketch("t");
    for (let n = 0; n < 3; n += 1) s.beam("32525-twin", [0, 9, n], "+x");
    for (let n = 0; n <= eleven - 3; n += 1) s.strut([0, 0, n], [10, 0, n]);
    const used = clean(s).parts.map((p) => p.part.id);
    assert.deepEqual([used.filter((id) => id.startsWith("32525")).length, used.at(-1)], [eleven, "41239"]);
  });
});

test("a layer counts a brick and its equivalents together, those named one by one too", SKIP, () => {
  withTwins(["3001", "3003"], () => {
    const s = new Sketch("t");
    for (let n = 0; n < 4; n += 1) s.brick("3003-twin", [2 * n, 0], 0);
    s.layer(rect(0, 10, 40, 30), 0, { layers: 2, label: "field" });
    const m = built(s);
    const used = (id: string): number => m.flat().filter((p) => p.part.id.replace("-twin", "") === id).length;
    for (const id of ["3001", "3003"]) assert.equal(used(id), partLimits()(getPart(id)).limit, `${id} and its twin, all there are and no more`);
    assert.deepEqual(findings(m).filter((f) => f.code === "shortfall"), []);
  });
});

// How many cells the bricks and plates of a model cover that it needs beyond their usable counts.
function cellsBought(m: Model): number {
  const limitOf = partLimits();
  return [...Map.groupBy(m.flat(), (p) => countedAs(p.part)).values()].reduce((sum, list) => sum + Math.max(0, list.length - limitOf(list[0].part).limit) * studsOf(list.slice(0, 1)), 0);
}

test("a layer buys the cells the stock leaves open and nothing else", SKIP, () => {
  const wall = (s: Sketch): void => s.layer(rim(0, 0, 25, 40), 0, { layers: 6, label: "wall" });
  const floor = (s: Sketch): void => s.layer(rect(0, 0, 25, 40), 0, { kind: "plate", layers: 2, label: "floor" });
  const laid = (draw: (s: Sketch) => void, buy: boolean): Model => {
    const s = new Sketch("t", { buy });
    draw(s);
    return built(s);
  };
  const places = (m: Model): string[] => m.parts.map((p) => `${p.part.id} ${p.position.join(" ")} ${p.rotation.join(" ")}`);
  const [stockWall, stockFloor] = [laid(wall, false), laid(floor, false)];
  assert.match(stockWall.faults[0].message, /^292 of its cells stay open for want of bricks: /);
  assert.deepEqual(stockFloor.faults, []);
  const [boughtWall, boughtFloor] = [laid(wall, true), laid(floor, true)];
  assert.deepEqual([boughtWall.faults, boughtFloor.faults], [[], []]);
  assert.deepEqual([cellsBought(boughtWall), boughtWall.parts.length - stockWall.parts.length, cellsBought(boughtFloor)], [292, 37, 0]);
  const all = new Set(places(boughtWall));
  assert.deepEqual(places(stockWall).filter((p) => !all.has(p)), [], "the bricks of the stock lie as they did");
  assert.deepEqual(places(boughtFloor), places(stockFloor));
});

test("a layer the stock leaves in loose patches is held together by bought pieces", SKIP, () => {
  withStock({ "3022": 100 }, () => {
    // The second sill stands inside the floor's end or flush with it.
    for (const second of [8, 10]) {
      const drawn = (buy: boolean): Model => {
        const s = new Sketch("t", { buy });
        for (const k of [0, second]) s.brick("3001", [0, k], 0, { label: "sill" });
        s.layer(rect(0, 0, 4, 12), 3, { kind: "plate", label: "floor" });
        return clean(s);
      };
      const groups = (m: Model): number => components(new ModelView(toModelJson(m))).length;
      const bought = drawn(true);
      assert.ok(groups(drawn(false)) > 1);
      assert.equal(groups(bought), 1, `second sill at ${second}`);
      if (second === 10) assert.equal(bought.parts.filter((p) => !["3001", "3022"].includes(p.part.id)).length, 1, "one plate bought");
    }
  });
});

test("a layer laid again to hold together takes the pieces of the stock before it buys one", SKIP, () => {
  // On two sills flush with its ends, a floor that the small plates of the stock alone leave loose.
  for (const [wide, deep, own, bought, kept] of [[8, 8, ["3020", "3022"], 1, 2], [16, 10, ["3020", "3022", "3795"], 1, 3]] as const) {
    withStock(Object.fromEntries(own.map((id) => [id, 200])), () => {
      const s = new Sketch("t", { buy: true });
      for (const k of [0, deep - 2]) for (let i = 0; i < wide; i += 4) s.brick("3001", [i, k], 0, { label: "sill" });
      s.layer(rect(0, 0, wide, deep), 3, { kind: "plate", label: "floor" });
      const floor = clean(s).parts.filter((p) => p.part.id !== "3001").map((p) => own.some((id) => id === p.part.id));
      assert.deepEqual([floor.filter((x) => !x).length, floor.filter((x) => x).length], [bought, kept], `${wide} x ${deep}`);
    });
  }
});

test("a layer and a strut in a colour of their own take the stock's pieces of it before they buy", SKIP, () => {
  // A model with a scheme: yellow, dark grey and red.
  const drawn = (draw: (s: Sketch) => void, options: SketchOptions = { buy: true }): Model => {
    const s = new Sketch("t", { scheme: { body: 14, frame: 72, accent: 4 }, ...options });
    draw(s);
    return clean(s);
  };
  const pieces = (m: Model, label: RegExp): string[] => labelled(m, label).map((p) => p.part.id);
  const list = (m: Model): unknown[] => (runChecks(toModelJson(m), { only: "inventory" }).checks[0].data as { bom: BomLine[] }).bom.filter((l) => l.shortfall > 0).map((l) => [l.part, l.colour, l.shortfall]);
  const roof = (color?: Look["color"]) => (s: Sketch): void => s.layer(rect(0, 0, 12, 8), 0, { kind: "plate", color, label: "roof" });

  // The fixture's stock has nine red plates 4 x 8 for a design to use, and none in yellow.
  const red = drawn(roof("accent"));
  assert.deepEqual([pieces(red, /^roof/), list(red)], [["3035", "3035", "3035"], []]);
  assert.deepEqual(pieces(drawn(roof(4)), /^roof/), pieces(red, /^roof/), "a number is a colour like the role");
  const today = drawn(roof(), { buy: true, scheme: undefined });
  for (const m of [drawn(roof()), drawn(roof("frame")), drawn(roof("accent"), {}), drawn(roof(4), { buy: true, scheme: undefined })]) assert.deepEqual(pieces(m, /^roof/), pieces(today, /^roof/), "from the lots of every colour");
  assert.notDeepEqual(pieces(today, /^roof/), pieces(red, /^roof/));
  const yellow = drawn(roof("body"));
  assert.deepEqual(list(yellow), [...Map.groupBy(pieces(yellow, /^roof/), (id) => id)].map(([id, of]) => [id, 14, of.length]).sort());

  // Less what the model names in the colour one by one, and what it names in another is not gone from it.
  const beside = (color: Look["color"], n: number) => (s: Sketch): void => {
    for (let i = 0; i < n; i += 1) s.brick("3035", [20 + 8 * i, 0], 0, { color, label: "named" });
    roof("accent")(s);
  };
  assert.deepEqual(pieces(drawn(beside("frame", 8)), /^roof/), pieces(red, /^roof/));
  assert.ok(pieces(drawn(beside("accent", 7)), /^roof/).filter((id) => id === "3035").length <= 2);

  withLots(["32525,11,3", "41239,5,2", "3022,5,24", "3020,11,24"], () => {
    const brace = (color?: Look["color"], n = 1) => (s: Sketch): void => {
      for (let k = 0; k < n; k += 1) s.strut([0, 9, k], [10, 9, k], { color, label: "brace" });
    };
    assert.deepEqual(pieces(drawn(brace()), /./), ["32525"]);
    const three = drawn(brace("accent", 3));
    assert.deepEqual([pieces(three, /./).sort(), list(three)], [["32525", "41239", "41239"], [["32525", 4, 1]]], "the longer red beams, and then the shortest there is");
    // What a colour lacks is bought and takes nothing from the others.
    const both = drawn((s) => {
      brace("body", 9)(s);
      s.strut([0, 5, 0], [10, 5, 0], { label: "plain" });
    });
    assert.deepEqual([pieces(both, /^plain/), list(both)], [["32525"], [["32525", 14, 9]]]);
    // Every copy of a submodel counts, and a layer sees what an earlier one took.
    const twice = drawn((s) => {
      const half = new Sketch("half");
      half.layer(rect(0, 0, 8, 4), 0, { kind: "plate", color: "accent", label: "half" });
      half.step("");
      s.place(half, [0, 0, 0]);
      s.place(half, [20, 0, 0]);
      s.layer(rect(40, 0, 8, 4), 0, { kind: "plate", color: "accent", label: "last" });
      s.layer(rect(60, 0, 8, 4), 0, { kind: "plate", label: "plain" });
    });
    assert.deepEqual([[/^half/, 16], [/^last/, 8], [/^plain/, 4]].map(([label, n]) => [pieces(twice, label as RegExp).length, n]), [[16, 16], [8, 8], [4, 4]]);
    assert.deepEqual([[...new Set(pieces(twice, /^(half|last)/))], [...new Set(pieces(twice, /^plain/))], list(twice)], [["3022"], ["3020"], []]);
  });
});

test("a strut buys the shortest beam once none in stock reaches", () => {
  const LONG = { "32525": 12, "41239": 8, "32278": 12 }; // beams of 11, 13 and 15 holes the fixture may use
  // A strut of 11 holes, in the model or in a submodel, beside beams named one by one.
  const strutted = (buy: boolean, inner: boolean, named: Record<string, number>): Model => {
    const s = new Sketch("t", { buy });
    Object.entries(named).forEach(([id, n], row) => {
      for (let i = 0; i < n; i += 1) s.beam(id, [0, 20 + row, i], "+x");
    });
    const arm = new Sketch("arm");
    (inner ? arm : s).strut([0, 0, 0], [10, 0, 0], { label: "brace" });
    if (inner) {
      arm.step("");
      s.place(arm, [0, 0, 0]);
    }
    return built(s);
  };
  const result = (m: Model): unknown[] => [m.faults.map((f) => f.message), labelled(m, /^brace$/).map((p) => p.part.id)];
  for (const inner of [false, true]) {
    assert.deepEqual(result(strutted(false, inner, LONG)), [["no beam with 11 or more holes is left for it"], ["32525"]]);
    assert.deepEqual(result(strutted(true, inner, LONG)), [[], ["32525"]]);
    assert.deepEqual(result(strutted(true, inner, { "32525": 12 })), [[], ["41239"]], "a longer one in stock comes first");
  }
  withStock({ "3022": 1 }, () => {
    assert.deepEqual(result(strutted(false, false, {})), [["no beam with 11 or more holes is left for it"], ["32525"]]);
    assert.deepEqual(result(strutted(true, false, {})), [[], ["32525"]], "also where the stock has no beam at all");
  });
  withStock({ "32278": 1 }, () => assert.deepEqual(result(strutted(true, false, { "32278": 1 })), [[], ["32525"]], "and where the one longer beam of the stock is used up"));
});

test("a submodel that may buy is refused in a model that may not", () => {
  const arm = new Sketch("arm", { buy: true });
  arm.beam("32525", [0, 0, 0], "+x");
  arm.step("");
  const holding = (buy: boolean): Model => {
    const s = new Sketch("t", { buy });
    s.place(arm, [0, 0, 0]);
    return built(s);
  };
  const { faults, instances } = holding(false);
  assert.deepEqual([faults.map((f) => [f.message, f.fix]), instances], [[["arm may buy parts and t may not", "Give the model's sketch buy: true, if its concept card allows a buy list, or take it off the submodel."]], []]);
  assert.deepEqual([holding(true).faults, holding(true).instances.length], [[], 1]);
});

test("a chain and a tread have the placements recorded", SKIP, async () => {
  const lines = (id: string, links: Placement[]): string[] => {
    for (const { rotation } of links) assert.ok(Math.abs(det(rotation) - 1) < 1e-12, "the last link of a loop is as square as the first");
    return links.flatMap(({ rotation, position }) => pieceLines(getPart(id), 0, rotation, position));
  };
  const at = (id: string, position: Vec3): Gear => ({ part: getPart(id), rotation: IDENTITY, position });
  const laid = [
    lines("57518", treadLinks([at("57519", [0, 0, 0]), at("57519", [300, 0, 0])], [0, 0, 1]).links),
    lines("3711", chainLinks(at("x187", [0, -94, -130]), at("x187", [0, -478, -130]), 60)),
  ];
  assert.deepEqual(laid.map((l) => [l.length, createHash("sha256").update(l.join("\n")).digest("hex")]), [
    [30, "8cad1e2f8f8e08054d41fc7ed4a54bd5e1403bc7ffbe6a1240d5aec1fff11014"],
    [60, "bec5055e3e233f1ea1bb1f123b0ed6534005157ae23c97211eab137e82307f1c"],
  ]);

  // The sketch lays both on its own gears, a slice of the tread as its links of the whole.
  const s = new Sketch("t");
  s.on("57519", [0, 0, 0], "z");
  s.tread([0, 0, 0], [15, 0, 0], { links: [0, 10] });
  s.on("57519", [15, 0, 0], "z");
  s.tread([0, 0, 0], [15, 0, 0], { links: [10, 30] });
  s.chain(s.on("x187", [0, 20, 0], "z"), s.on("x187", [0, 24, 0], "z"), { links: 22 });
  const m = clean(s);
  const treads = m.parts.filter((p) => p.part.id === "57518");
  assert.equal(treads.length, 30);
  assert.ok(treads[0].position[1] < -40, "the first link lies on top");
  const data = runChecks(toModelJson(m)).checks.find((c) => c.check === "kinematics")!.data as { treads: { links: number; closed: boolean; sprockets: string[] }[] };
  assert.deepEqual(data.treads.map((t) => [t.links, t.closed, t.sprockets.length]).sort(), [[22, true, 2], [30, true, 2]]);
});

// What the connection and the collision check find in a model.
const joinedAndClear = (m: Model): Finding[] => (["connection", "collision"] as const).flatMap((only) => runChecks(toModelJson(m), { only }).checks.flatMap((c) => c.findings)).filter((f) => f.severity !== "info");

// What they say of the links of its one tread, and how many bars each sprocket holds.
function treadIn(m: Model): { said: string[]; held: number[] } {
  const [loop, ...others] = treadLoops(new ModelView(toModelJson(m)));
  assert.equal(others.length, 0);
  const said = joinedAndClear(m).filter((f) => f.code !== "floating" && (f.code.startsWith("tread") || f.parts.some((p) => p.part === "57518")));
  return { said: said.map((f) => `${f.code}: ${f.message}`), held: [...loop.seats.values()] };
}

test("a tread goes round raised sprockets, road wheels and return rollers of any radius", SKIP, () => {
  for (const [track, links, slack] of [[SET_TRACK, 43, 0.64], [SMALL_TRACK, 37, 0.06]] as const) {
    const { model, laid } = trackOnFrame(track);
    assert.equal(laid.links, links);
    assert.ok(Math.abs(laid.slack - slack) <= 0.03, String(laid.slack));
    assert.deepEqual(joinedAndClear(model).map((f) => f.message), []);
    assert.deepEqual(treadIn(model).held.map((n) => n >= 2), [true, true]);
  }
  // A drive sprocket over the two others, drawn in a turned frame.
  const s = new Sketch("over", { buy: true });
  s.at([3, 2, 1], { rotate: ["y", 37] }, () => assert.equal(treadRound(s, { front: [14, 0, 0], round: [[7, 6, 0]] }).links, 32));
  const over = treadIn(built(s));
  assert.deepEqual([over.said, over.held.map((n) => n >= 2)], [[], [true, true, true]]);
  // The small one about each letter and sign: `turns` always counts about the letter.
  for (const axis of ["-z", "x", "-x"] as const) {
    const across = ([id, [x, y]]: [string, Point]): [string, Point] => [id, axis === "-z" ? [x, y, 0] : [0, y, x]];
    const s = new Sketch("about", { buy: true });
    const { links } = treadRound(s, { front: across(["57519", [20, 0, 0]]), round: SMALL_TRACK.round.map(across), axis });
    assert.deepEqual([links, treadIn(built(s)).said], [37, []], axis);
  }
  // Loops drawn at random: 12 to 32 studs long, the front sprocket of either size, level, raised or lowered, over two to six road wheels and under up to two rollers.
  let seed = 21;
  const random = (): number => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const pick = <T>(list: T[]): T => list[Math.floor(random() * list.length)];
  const half = (v: number): number => Math.round(v * 2) / 2;
  const ROAD: [string, number][] = [["42610", 1.6], ["3482", 2.2], ["56902", 2.2], ["4185", 3], ["4185c01", 3.6]]; // with the studs two of them need from middle to middle
  let laid = 0;
  for (let tried = 0; laid < 40; tried += 1) {
    assert.ok(tried < 160, `${laid} of ${tried} loops close`);
    const [far, [road, apart], first, count] = [12 + half(20 * random()), pick(ROAD), 3 + half(1.5 * random()), pick([2, 3, 4, 5, 6])];
    const xs = Array.from({ length: count }, (_, k) => half(first + ((far - 2 * first) * k) / (count - 1))).filter((x, k, all) => k === 0 || x - all[k - 1] >= apart);
    const tops = pick([[], [half(far / 2)], [half(far / 3), half((2 * far) / 3)]]);
    const track: Track = {
      front: [pick(["57519", "57519", "57520"]), [far, pick([0, 0, 0, -1, -0.5, 0.5, 1]), 0]],
      round: [...wheelsAt(road, -2 - half(2 * random()), ...xs), ...wheelsAt(pick(["42610", "4185"]), 3 + half(1.5 * random()), ...tops)],
    };
    const s = new Sketch("random", { buy: true, stepLimit: null });
    if (treadRound(s, track).links === 0) continue;
    laid += 1;
    s.step("");
    const { said, held } = treadIn(s.build());
    assert.deepEqual([said, held.map((n) => n >= 2)], [[], [true, true]], JSON.stringify(track));
  }
});

test("a tread that cannot close is refused with the places that do, and so is a wheel it does not reach", SKIP, () => {
  // The fault of a tread, and the places its fix names.
  const refused = (track: Track): { fault: [string, string]; places: Point[] } => {
    const s = new Sketch("refused", { buy: true });
    const { links, turns } = treadRound(s, track);
    assert.deepEqual([links, turns.every((t) => t === 0)], [0, true]);
    const { parts, faults } = built(s);
    assert.ok(parts.length === turns.length, "the wheels are drawn all the same");
    const [{ message, fix }] = faults.filter((f) => f.label === "tread");
    return { fault: [message, fix], places: [...fix.matchAll(/\(([-\d.]+), ([-\d.]+), ([-\d.]+)\)/g)].map(([, ...p]) => p.map(Number) as Point) };
  };
  const { fault, places } = refused({ front: [16, 0, 0] });
  assert.deepEqual(fault, ["its 32 links are 1 stud longer than the way round its wheels, and 31 are 0.5 too short", "Set the front sprocket at (15.75, 0, 0) or (16.5, 0, 0)."]);
  const laid = (front: Point): TreadLaid => treadRound(new Sketch("t"), { front });
  assert.deepEqual(places.map(laid), [{ links: 31, slack: 0, turns: [0, 18] }, { links: 32, slack: 0, turns: [0, 0] }]);
  assert.deepEqual([laid([12, 0, 0]), laid([15, 0, 0])], [{ links: 26, slack: 0, turns: [0, 0] }, { links: 30, slack: 0, turns: [0, 0] }]);

  assert.deepEqual(refused({ front: [15, 0, 0], round: [["3713", [7, -3, 0]]] }).fault, ["a tread does not go round 3713 (Technic Bush)", "Give a sprocket with notches 1.5 studs apart, a wheel or a pulley."]);
  assert.match(refused({ front: ["42610", [15, 0, 0]] }).fault[0], NO_GEOMETRY ? /./ : /^wheel 42610 at \(15, 0, 0\) has no notches for its bars$/);
  assert.match(refused({ front: [15, 0, 2] }).fault[0], /^sprocket 57519 at \(15, 0, 2\) stands 2 studs beside the rear one along their axis$/);
  assert.match(refused({ front: [0, 0, 0] }).fault[0], /^its two sprockets stand at one place$/);
  if (NO_GEOMETRY) return;
  assert.deepEqual(refused({ front: [20, 0, 0], round: wheelsAt("42610", 0.5, 10) }).fault, ["wheel 42610 at (10, 0.5, 0) stands 0.89 studs inside the tread and carries nothing", "Move it 0.89 outwards, or leave it out of `round`."]);
  assert.deepEqual(refused({ front: [6, 0, 0], round: [["57520", [1, -3, 0]]] }).fault, ["sprocket 57520 at (1, -3, 0) would hold fewer than two bars of the tread, or not every one that lies on it", "Move the wheels beside it so that the tread bends further round it, on one side only."]);
  assert.match(refused({ front: [20, 0, 0], round: [["42610", [10, -3, 5]]] }).fault[0], /^a tread does not go round 42610 \(.*\) 5 studs beside its middle$/);
  // Raised ends that do not close, with each place tried.
  const round = wheelsAt("42610", -3, 4, 8, 12, 16, 20);
  const raised = refused({ front: [24, 0, 0], round });
  assert.deepEqual(raised.places, [[23.67, 0, 0], [24.45, 0, 0]]);
  for (const front of raised.places) {
    const s = new Sketch("t", { buy: true });
    treadRound(s, { front, round });
    assert.deepEqual(treadIn(built(s)).said, [], String(front));
  }
});

test("asked for no links a tread gives its numbers, which are those it is laid with", SKIP, () => {
  const s = new Sketch("t", { buy: true });
  const { front, round } = SMALL_TRACK;
  const asked = s.tread([0, 0, 0], front, { round, links: [0, 0] });
  s.step("");
  assert.equal(s.build().parts.length, 0);
  assert.deepEqual(s.tread([0, 0, 0], front, { round }), asked);
  assert.deepEqual([asked.links, asked.turns.length, asked.turns.slice(2)], [37, 8, [0, 0, 0, 0, 0, 0]]);
  s.tread([0, 0, 0], front, { round, links: [0, 38] });
  assert.match(built(s).faults[0].message, /links \[0, 38\] are not in its loop of 37/);
});

test("an axle that is no quarter turn in its cross hole is an error", () => {
  const rolled = (degrees: number): Finding[] => {
    const s = new Sketch("t");
    s.on("3647", [0, 0, 0], "z", { up: "+y" });
    s.on("3705", [0, 0, 0], "z", { up: turned([0, 1, 0], [0, 0, 0], "z", degrees), label: "axle" });
    return runChecks(toModelJson(clean(s)), { only: "connection" }).checks[0].findings;
  };
  for (const degrees of [0, 90]) assert.deepEqual(rolled(degrees), []);
  const [fault, ...rest] = rolled(45);
  assert.deepEqual([rest, fault.severity, fault.code, fault.parts.map((p) => p.part).sort()], [[], "error", "axle-roll", ["3647", "3705"]]);
  assert.match(fault.message, /not at a quarter turn/);
});

test("a submodel is placed mirrored, turned and twice, its connections its own", SKIP, () => {
  const arm = new Sketch("arm", { title: "Arm" });
  const beam = arm.beam("32523", [0, 0, 0], "+x", { label: "beam" });
  arm.on("2780", [0, 0, -0.5], "z");
  arm.step("");
  const s = new Sketch("t");
  s.beam("40490", [0, 0, -1], "+x");
  near(s.place(arm, [2, 0, 0], { mirror: "x", label: "left" }).at([1, 0, 0]), [1, 0, 0]);
  const right = s.place(arm, [6, 0, 0], { label: "right" });
  near(right.of(beam).hole(2), [8, 0, 0]);
  near(s.place(arm, [0, 9, 0], { turn: 90 }).at([1, 0, 0]), [0, 9, -1]);
  near(s.place(arm, [0, 20, 0], { mirror: "z" }).at([1, 2, 3]), [1, 22, -3]);
  near(s.place(arm, [0, 30, 0], { mirror: "y", rotate: ["z", 90] }).at([1, 2, 0]), [2, 31, 0]);
  const m = clean(s);
  const pin = (n: number): Point => toStuds(m.instances[n].of(m.instances[n].model.parts[1]).position);
  near(pin(3), [0, 20, 0.5]);
  near(pin(4), [0, 30, -0.5]);
  assert.deepEqual(m.instances.map((i) => [i.name, i.label]), [["arm-mirror@0", "left"], ["arm@1", "right"], ["arm@2", "arm"], ["arm-mirror@3", "arm#2"], ["arm-mirror@4", "arm#3"]]);
  assert.equal(new Set(m.instances.map((i) => i.model)).size, 2, "one model for the arm, one for its image");
  assert.equal(m.instances[1].model.connections.length, 1);
  assert.equal(m.connections.length, 2, "the two pins in the long beam");
  assert.equal(m.flatConnections().length, 5 + 2);
  toMpd(m);
  // Two sketches of one name are two submodels.
  const twins = new Sketch("u");
  for (const x of [0, 9]) {
    const twin = new Sketch("twin");
    twin.beam(x === 0 ? "32523" : "32316", [0, 0, 0], "+x");
    twin.step("");
    twins.place(twin, [x, 0, 0]);
  }
  assert.deepEqual(clean(twins).instances.map((i) => i.name), ["twin@0", "twin-2@1"]);
});

test("submodels whose names give one file, by a mirror image or by case, get names of their own, and the model can be read back", SKIP, () => {
  const sub = (name: string): Sketch => {
    const s = new Sketch(name);
    s.beam("32523", [0, 0, 0], "+x");
    s.step("");
    return s;
  };
  const names = (name: string, placed: [Sketch, "x"?][]): string[] => {
    const s = new Sketch(name);
    placed.forEach(([one, mirror], n) => s.place(one, [0, 3 * n, 0], { mirror }));
    const m = built(s);
    assert.deepEqual(m.faults, []);
    const models = (of: Model): Model[] => [of, ...of.instances.flatMap((i) => models(i.model))];
    assert.equal(parseLdraw(toMpd(m), "m.mpd").files.size, new Set(models(m)).size);
    return m.instances.map((i) => i.name);
  };
  const [arm, image] = [sub("arm"), sub("arm-mirror")];
  assert.deepEqual(names("t", [[arm], [arm, "x"], [image]]), ["arm@0", "arm-mirror@1", "arm-mirror-2@2"]);
  assert.deepEqual(names("t", [[image], [arm], [arm, "x"]]), ["arm-mirror@0", "arm-2@1", "arm-2-mirror@2"]);
  assert.deepEqual(names("t", [[arm], [image]]), ["arm@0", "arm-mirror@1"], "no image of the arm is there");
  assert.deepEqual(names("t", [[sub("Arm")], [arm]]), ["Arm@0", "arm-2@1"]);
  assert.deepEqual(names("arm", [[sub("Arm")]]), ["Arm@0"]);
  const door = new Sketch("door");
  door.place(sub("leaf"), [0, 0, 0], { mirror: "x" });
  door.step("");
  assert.deepEqual(names("t", [[door, "x"], [sub("leaf-mirror-mirror")]]), ["door-mirror@0", "leaf-mirror-mirror-2@1"]);
});

test("a submodel whose image loses a connection, as a chain on its gears does, cannot be mirrored", SKIP, () => {
  const half = new Sketch("half");
  const [rear, front] = [0, 8].map((x) => half.on("4019", [x, 0, 0], "z", { label: `gear ${x}` }));
  half.chain(rear, front, { label: "chain" });
  half.step("");
  const placed = (mirror?: "x"): Model => {
    const s = new Sketch("t");
    s.place(half, [0, 0, 0], { mirror });
    return built(s);
  };
  assert.deepEqual(placed().faults, []);
  const [fault, ...others] = placed("x").faults;
  assert.deepEqual(others, []);
  assert.match(fault.message, /^half cannot be mirrored: the mirror images of .*(?:gear \d \(4019\)|chain\[\d+\] \(3711\)).* do not join as the two do$/);
  assert.equal(fault.fix, "Draw the mirrored side as a sketch of its own.");
});

test("a half with a fairing is mirrored with its partner", SKIP, () => {
  const half = new Sketch("half", { buy: true });
  half.beam("32524", [0, 0, -2], "+z", { axis: "y" });
  half.part("64391", { hole3: [0, 1, 0], hole1: [0, 1, 2] }, { axis: "+y" });
  for (const z of [0, 2]) half.on("2780", [0, 0.5, z], "y");
  half.step("");
  const s = new Sketch("body", { buy: true });
  for (const z of [-1, 3]) {
    s.beam("40490", [-4, -1, z], "+x", { axis: "y" });
    for (const x of [-3, 3]) s.on("2780", [x, -0.5, z], "y");
  }
  s.place(half, [-3, 0, 0]);
  s.place(half, [3, 0, 0], { mirror: "x" });
  const m = clean(s);
  const [right, left] = ["64391", "64683"].map((id) => m.flat().filter((p) => p.part.id === id));
  assert.deepEqual([right.length, left.length], [1, 1]);
  assert.deepEqual(errors(m), []);
});

test("every state a model can carry can be given to the sketch", SKIP, () => {
  const m = statedModel();
  assert.deepEqual(m.faults, []);

  assert.equal(m.title, "Everything");
  assert.equal(toModelJson(m).buy, true);
  assert.ok(!("buy" in toModelJson(m.instances[0].model)), "a model without the choice has no such field");
  assert.deepEqual([m.instances[0].model.title, m.instances[0].model.steps.length, m.instances[0].model.steps[0].parts.length], ["Side", 1, 12]);
  assert.deepEqual(m.steps.map((t) => t.text), ["States", "Tread (1/2)", "Tread (2/2)", "Chain (1/3)", "Chain (2/3)", "Chain (3/3)"]);
  const json = toModelJson(m);
  const byLabel = (label: string): PartRecord => json.parts.find((p) => p.label === label)!;
  const stated = ({ id, part, extension, bend, stop, function: does }: PartRecord): object => JSON.parse(JSON.stringify({ id, part, extension, bend, stop, does })) as object;
  assert.deepEqual(["stop", "ram", "joint", "table", "motor", "hook", "crank", "rack"].map((l) => stated(byLabel(l))), [
    { id: "p0", part: "32316", stop: true },
    { id: "p1", part: "61927c01", extension: 37.5 },
    { id: "p2", part: "9244c01", bend: [20, 0] },
    { id: "p3", part: "48452cx1", bend: [0, -30] },
    { id: "p4", part: "58120c01", does: "Hoist" },
    { id: "p5", part: "3700" },
    { id: "p6", part: "6632", does: "Gate" },
    { id: "p7", part: "87761" },
  ]);
  const [guide] = json.connections.filter((c) => c.relation === "guide");
  assert.deepEqual([guide.a.part, guide.b.part, guide.slide!.map(Math.abs)], ["p7", "p0", [1, 0, 0]]);
  assert.deepEqual(json.strands.map((t) => [t.start?.part ?? null, t.to]), [["side-mirror@0/p0", null], [null, "p0"]]);
  assert.ok(json.parts.every((p) => p.label !== undefined && p.line !== undefined));
  assert.deepEqual(json.connections.filter((c) => c.relation === "hung"), [{ a: { part: "p5", connector: "hole0" }, b: { part: "side-mirror@0/p0", connector: m.strands[0].start!.connector }, relation: "hung", grams: 50 }]);
  const end = m.flat().find((p) => p.key === "side-mirror@0/p0")!;
  near(toStuds(worldPoint(end, end.part.connectors.find((c) => c.name === m.strands[0].start!.connector)!.mid)), [60, 20, 0]);
  assert.deepEqual(m.strands[0].points.map((p) => toStuds(p).map((v) => Math.round(v * 1e6) / 1e6 + 0)), [[60, 20, 0], [60, 15, 0]]);
  assert.equal(json.parts.filter((p) => p.part === "57518").length, 18);
  assert.equal(json.parts.filter((p) => p.part === "3711").length, 22);

  const mpd = toMpd(m).split("\n");
  assert.ok(mpd.includes("2 4 1200 -400 0 1200 -300 0"), "the string is drawn");
  assert.ok(mpd.some((l) => l.startsWith("1 16 1200 -400 0 ") && l.endsWith("side-mirror.ldr")));
  const line = (file: string): string[] => mpd.find((l) => l.endsWith(` ${file}.dat`))!.split(" ").slice(5, 14);
  assert.deepEqual(line("48452"), ["1", "0", "0", "0", "1", "0", "0", "0", "1"], "the turntable's base stays");
  assert.equal(line("48168")[0], "0.866025", "its toothed half is turned");
});

test("a part whose direction a call reads is built that way round", SKIP, () => {
  const wayOf = (m: Model, label: string, connector: string): Point => {
    const { part, rotation } = m.parts.find((p) => p.label === label)!;
    const [x, y, z] = mulVec(rotation, connectorOf(part, connector).axis);
    return [x, -y, -z];
  };
  // A beam by one hole, which the pin along x would turn. `along`: what is read of the hole.
  const beam = (along: number, cover = false): { read: Point; m: Model } => {
    const s = new Sketch("beam", cover ? { scheme: { body: 4, frame: 72, accent: 14 } } : {});
    const one = s.part("32524", { hole0: [0, 0, 0] }, { label: "beam" });
    s.on("2780", [0.5, 0, 0], "x");
    const draw = (): Point => {
      const p = one.hole(0, along);
      s.brick("3001", [9, 9], 0);
      return p;
    };
    return { read: cover ? s.cover(draw) : draw(), m: built(s) };
  };
  const kept = beam(1);
  assert.equal(Math.abs(dot(wayOf(kept.m, "beam", "hole0"), kept.read)), 1);
  assert.equal(Math.abs(wayOf(beam(0).m, "beam", "hole0")[0]), 1, "a hole's middle alone leaves the turn open");
  assert.deepEqual(beam(1, true).m.faults.filter((f) => !f.note).map((f) => f.message), ["a cover takes its hole0 where the frame does not lay it"]);
  assert.deepEqual(beam(0, true).m.faults.filter((f) => !f.note), []);

  // A hose on the port of a cylinder that the pin in its foot would turn.
  const cylinder = (hose: boolean): { m: Model; leaves: Point } => {
    const s = new Sketch("hose");
    const own = s.part("2793c01", { bar0: [0, 0, 0] }, { label: "cylinder", extension: 0 });
    s.on("2780", [0.5, 1.4, 1.2], "x");
    if (hose) s.string([[own, "bar0"]], { of: "5102", to: [s.brick("4694c01", [10, 0], 0), "bar1"] });
    const m = built(s);
    const [from, to] = m.strands[0]?.points ?? [[0, 0, 0], [0, 0, 0]];
    return { m, leaves: toStuds(subVec(to, from)) };
  };
  const { m, leaves } = cylinder(true);
  near(wayOf(m, "cylinder", "bar0"), leaves);
  assert.ok(dot(wayOf(cylinder(false).m, "cylinder", "bar0"), leaves) < 0.5, "without the hose the pin turns it");
});

test("a pulley with a belt still takes the turn of a slanted axle", SKIP, () => {
  const placed = (belt: boolean): Placed[] => {
    const s = new Sketch("belt");
    const pulleys = [0, 4].map((x) => {
      s.at([x, 0, 0], { rotate: ["z", 30] }, () => {
        s.beam("60483", [0, 0, 0], "+x");
        s.on("3705", [0, 0, 1], "z");
      });
      return s.on("4185", [x, 0, 1.5], "z", { label: "pulley" });
    });
    if (belt) s.string([[pulleys[0], "axlehole0"]], { to: pulleys[1], of: "x90" });
    return clean(s).parts.filter((p) => p.label?.startsWith("pulley"));
  };
  const [plain, driven] = [placed(false), placed(true)].map((parts) => parts.map((p) => p.rotation));
  assert.ok(Math.abs(plain[0][1]) > 0.4, "the axle slants");
  assert.deepEqual(driven, plain);
});

test("a string of a part is refused between ends it does not fit", () => {
  const drawn = (draw: (s: Sketch) => unknown): Model => {
    const s = new Sketch("bent");
    draw(s);
    return built(s);
  };
  // A string from a pulley on z to a second part, three studs beside it unless said otherwise, whose hole is on z too.
  const round = (spec: { of?: string; from?: string; through?: Point[]; crossed?: boolean; to?: "none" | "itself" }, [id, at, axis]: [string, Point, Dir] = ["4185", [3, 0, 0], "z"]) => (s: Sketch): unknown => {
    const [first, second] = [s.on("4185", [0, 0, 0], "z", { label: "first" }), s.on(id, at, axis, { label: "second" })];
    const { from = "axlehole0", through = [], to, ...rest } = spec;
    return s.string([[first, from], ...through], { ...rest, ...(to === "none" ? {} : { to: to === "itself" ? first : second }) });
  };
  const cases: [RegExp, (s: Sketch) => unknown][] = [
    [/^3713 is no part that is bent to run between others$/, round({ of: "3713" })],
    [/^part x89 is not in the catalog$/, round({ of: "x89" })],
    [/^x90 does not fit hole0 of first \(4185\)$/, round({ of: "x90", from: "hole0" })],
    [/^x90 does not fit second \(3713\)$/, round({ of: "x90" }, ["3713", [3, 0, 0], "z"])],
    [/^the grooves of its two pulleys lie 1 stud beside each other$/, round({ of: "x90" }, ["4185", [3, 0, 1], "z"])],
    [/^the shafts of its two pulleys are not parallel$/, round({ of: "x90" }, ["4185", [3, 0, 0], "y"])],
    [/^its two pulleys leave no straight run between them$/, round({ of: "x90", to: "itself" })],
    [/^a belt runs straight from one pulley to the other$/, round({ of: "x90", through: [[1, 1, 0]] })],
    [/^x90 ends at no part$/, round({ of: "x90", to: "none" })],
    [/^x90 starts at no part$/, (s) => s.string([[0, 0, 0]], { of: "x90", to: s.on("4185", [3, 0, 0], "z") })],
    [/^it is a string the builders supply, /, round({ through: [[1, 1, 0]], crossed: true })],
    [/^5102 does not run round its two ends, and only a part that does is crossed$/, (s) => s.string([[s.brick("4694c01", [0, 0], 0), "bar1"]], { of: "5102", to: [s.brick("4694c01", [6, 0], 0), "bar1"], crossed: true })],
    [/^switch \(4694c01\) takes 5102 at bar1 and bar2 and bar3$/, (s) => s.string([[s.brick("4694c01", [0, 0], 0), "bar1"]], { of: "5102", to: s.brick("4694c01", [6, 0], 0, { label: "switch" }) })],
  ];
  for (const [message, draw] of cases) {
    const { faults, strands } = drawn(draw);
    assert.deepEqual([faults.map((f) => f.label), strands], [["string"], []], String(message));
    assert.match(faults[0].message, message);
    assert.ok(faults[0].fix.length > 0 && faults[0].line !== undefined);
  }
  const { faults } = drawn((s) => s.hang("3700", "hole0", round({ of: "x90" })(s) as StringRef));
  assert.match(faults[0].message, /^string is part x90, on which nothing hangs$/);
});
