import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { toModelJson } from "../../engine/src/dsl/export.ts";
import type { ModelJson } from "../../engine/src/dsl/export.ts";
import { findMeshes } from "../motion/gears.ts";
import { gearsOf } from "../motion/teeth.ts";
import { ModelView } from "../../engine/src/checks/view.ts";
import type { PartView } from "../../engine/src/checks/view.ts";
import { addVec, cross, dot, IDENTITY, movePoint, mulMat, mulVec, rotationAbout, STILL, subVec } from "../../engine/src/math.ts";
import { cableOf, ribbonOf } from "../../engine/src/catalog/limits.ts";
import { cableRuns } from "../../engine/src/checks/cables.ts";
import { checkCollision, collide } from "../../engine/src/checks/collision.ts";
import type { MotionReport, Shaft, Train } from "../../engine/src/checks/motion.ts";
import { networkOf } from "../../engine/src/checks/mechanism/network.ts";
import { against, moved as movedBy, solveMotion } from "../../engine/src/checks/mechanism/sweep.ts";
import { builtZones, zonesOf } from "../../engine/src/checks/mechanism/zones.ts";
import { toMpd } from "../../engine/src/dsl/ldraw-output.ts";
import { overlap } from "../../engine/src/checks/overlap.ts";
import { boreOf } from "../../engine/src/catalog/gears.ts";
import { getPart } from "../../engine/src/catalog/load.ts";
import { inventoryRows } from "../../engine/src/catalog/build.ts";
import type { CatalogPart } from "../../engine/src/catalog/types.ts";
import { countedAs, linesOf, partLimit, partLimits, partStocks, shortOf, wantedList } from "../../engine/src/checks/inventory.ts";
import type { BomLine, InventoryData } from "../../engine/src/checks/inventory.ts";
import { SOURCES, totals } from "../../engine/src/inventory/rebuild.ts";
import type { Lot } from "../../engine/src/inventory/rebuild.ts";
import type { Mat3, Vec3 } from "../../engine/src/math.ts";
import { connectorOf, Model, partFor } from "../../engine/src/dsl/model.ts";
import type { Placed } from "../../engine/src/dsl/model.ts";
import { worldPoint } from "../../engine/src/dsl/placement.ts";
import { checkModule, runChecks, writeOutputs } from "../../engine/src/checks/run.ts";
import type { Checked, ModelModule } from "../../engine/src/checks/run.ts";
import { shortReport } from "../../engine/src/checks/short.ts";
import { motionOf } from "../../engine/src/viewer/motion.ts";
import { trainPose } from "../../engine/src/viewer/motion-pose.ts";
import type { MotionTrain } from "../../engine/src/viewer/types.ts";
import { massOf } from "../../engine/src/checks/mass.ts";
import { tableParts } from "../../engine/src/checks/stability.ts";
import { beamWalls } from "../../engine/src/checks/structure.ts";
import { partBent, piecesOf } from "../../engine/src/catalog/pieces.ts";
import { drawnAt } from "../../engine/src/play/files.ts";
import { APP, WORKSPACE_ENV } from "../../engine/src/paths.ts";
import { Sketch } from "../../engine/src/sketch/sketch.ts";
import type { Look, SketchOptions } from "../../engine/src/sketch/sketch.ts";
import { Matrix4, Vector3 } from "three";
import * as posed from "../../test/fixtures/posed.ts";
import type { CheckName, Finding, Report } from "../../engine/src/checks/report.ts";
import { checkRoundTrip } from "../../test/fixtures/roundtrip.ts";
import { buildTestBeam } from "../../test/fixtures/test-beam.ts";
import * as f from "../../test/fixtures/models.ts";
import { carriage } from "../../test/fixtures/rigs/carriage.ts";
import { SCHEME } from "../../test/fixtures/rigs/covered.ts";
import { elbowGripper } from "../../test/fixtures/rigs/elbow-gripper.ts";
import { boxedBattery, housedMotor, housedReceiver } from "../../test/fixtures/rigs/housing.ts";
import { wall, walled } from "../../test/fixtures/wall.ts";
import { smallModels } from "../../test/fixtures/small-models.ts";
import { FIXTURE_WORKSPACE, NO_GEOMETRY } from "../../test/fixtures/workspace.ts";

const SKIP = { skip: NO_GEOMETRY };
const check = (m: Model, only?: CheckName): Report => runChecks(toModelJson(m), { only });
// Fixtures are mechanism fragments that need not stand on the table, so stability findings are left out; kit/test/stability.test.ts covers them.
const findings = (r: Report, severity: string): Finding[] => r.checks.filter((c) => c.check !== "stability").flatMap((c) => c.findings).filter((x) => x.severity === severity);
const codes = (r: Report, severity = "error"): string[] => findings(r, severity).map((x) => x.code);
const data = <T>(r: Report, name: string): T => r.checks.find((c) => c.check === name)!.data as T;

const motionIn = (r: Report): MotionReport => data<MotionReport>(r, "kinematics");
const bodyOf = (k: MotionReport, id: string): string => k.bodies.find((b) => b.parts.includes(id))!.id;
const shaftOf = (t: Train, id: string): Shaft => t.shafts.find((s) => s.parts.includes(id))!;
const near = (value: number, wanted: number, within: number, what = ""): void => assert.ok(Math.abs(value - wanted) <= within, `${what} ${value}, not ${wanted} within ${within}`);

test("the test beam is clean in every check", SKIP, () => {
  const r = check(buildTestBeam());
  assert.deepEqual([...codes(r), ...codes(r, "warning")], []);
  assert.equal(r.ok, true);
});

test("a clean fixture of stacked and pinned parts has no errors", SKIP, () => {
  const r = check(f.clean());
  assert.deepEqual(codes(r), []);
});

test("a floating part is an error naming that part", () => {
  const r = check(f.floating(), "connection");
  const hit = findings(r, "error");
  assert.equal(hit.length, 1);
  assert.equal(hit[0].code, "floating");
  assert.deepEqual(hit[0].parts.map((p) => p.part), ["3001"]);
  assert.ok(hit[0].fix.length > 0);
});

test("a pin in an axle hole joins nothing and is named as a pair that does not fit", () => {
  const r = check(f.pinInCross(), "connection");
  assert.deepEqual(codes(r), ["floating"]);
  const [hit] = findings(r, "warning");
  assert.equal(hit.code, "undeclared-invalid");
  assert.equal(hit.message, "2780 end0 sits in 60483 axlehole0, and pin cannot mate with axle-hole");
});

test("a pin seated in one hole of a part is not warned of its other", () => {
  // The warnings of a part that is joined to the one before it once, by a connector that also lies in another hole of it.
  const warned = (draw: (s: Sketch) => void): string[] => {
    const s = new Sketch("seated");
    draw(s);
    const m = f.built(s);
    assert.equal(m.connections.filter((c) => c.relation === "mate").length, m.parts.length - 1);
    return codes(check(m, "connection"), "warning");
  };
  assert.deepEqual(warned((s) => {
    s.brick("3001", [0, 0], 0);
    s.brick("3062", [0, 0], 3);
  }), [], "a stud in the anti-stud and the bore of a round brick");
  assert.deepEqual(warned((s) => {
    s.beam("32316", [0, 0, 0], "+x");
    s.on("43093", [1, 0, 0.5], "+z");
    s.part("4589", { axlehole0: [1, 0, 1.2] }, { axis: "z", up: "+z" });
  }), [], "an axle in the cross hole and the anti-stud of a cone");
  assert.deepEqual(warned((s) => {
    s.part("11954", { hole13: [0, 0, 0] }, { axis: "y", up: "+x" });
    s.beam("32316", [0, 1, 0], "-z", { axis: "y" });
    s.on("2780", [0, 0.5, 0], "y");
  }), [], "a pin in a hole along a curved panel, which the catalog has as pin hole and as anti-stud");
  assert.deepEqual(codes(check(f.pinInCross(), "connection"), "warning"), ["undeclared-invalid"], "a pin that no other hole of the part holds");
});

test("an axle through a round hole is valid and rotary", SKIP, () => {
  const r = check(f.mesh8and24());
  assert.deepEqual(r.checks.find((c) => c.check === "connection")!.findings, []);
  assert.ok(motionIn(r).joints.every((j) => j.kind === "revolute"));
});

test("a pin that fills its hole, or is held by two, is not shallow; one in a thin hole is", () => {
  // A pin with the middle of one end at the origin, in the round hole of a beam at each of `at`.
  const shallow = (beam: string, at: number[], pin: string, end: string): string[] => {
    const s = new Sketch("depth");
    for (const z of at) s.beam(beam, [0, 0, z], "+x", { axis: "z", hole: 1 });
    s.part(pin, { [end]: [0, 0, 0] }, { axis: "z" });
    return findings(check(f.built(s), "connection"), "warning").map((x) => `${x.code} ${/\w+ engages .*/.exec(x.message)}`);
  };
  assert.deepEqual(shallow("3701", [0], "6558", "end1"), [], "a 3L pin's long end of 38 LDU fills a hole of 20");
  assert.deepEqual(shallow("3701", [0.55], "6558", "end1"), ["shallow pin engages 18.0 LDU, wants 22.8"], "the same end leaves 2 LDU of the hole empty");
  assert.deepEqual(shallow("6632", [0.25], "2780", "end0"), ["shallow pin engages 9.0 LDU, wants 10.8"], "an end of 18 LDU in one thin beam");
  assert.deepEqual(shallow("6632", [0.25, -0.25], "2780", "end0"), [], "the same end in two thin beams");
  assert.deepEqual(shallow("6632", [0.25, -0.25], "6558", "end1"), Array(2).fill("shallow pin engages 10.0 LDU, wants 22.8"), "a long end fills two thin holes, which hold too little of it");
});

test("a connector just too far off to be joined is named with what keeps it apart", () => {
  const unjoined = (draw: (s: Sketch) => void): [string, string, string][] => {
    const s = new Sketch("near");
    draw(s);
    return findings(check(f.built(s), "connection"), "warning").map((x) => [x.code, x.message, x.fix]);
  };
  // A beam with its first hole on an axle, tilted about that hole's middle.
  const tilted = (degrees: number): [string, string, string][] => unjoined((s) => {
    s.on("3705", [0, 0, 0], "z");
    s.at([0, 0, 0], { rotate: ["y", degrees] }, () => s.beam("32316", [0, 0, 0], "+x"));
  });
  const [[code, message, fix], ...rest] = tilted(1.5);
  assert.deepEqual([code, message, rest], ["undeclared", "3705 axle0 is turned 1.5 degrees against 32316 hole0, so the two are not joined", []]);
  assert.match(fix, /^Turn one of the two parts/);
  assert.equal(tilted(2.5).length, 1);
  assert.deepEqual(tilted(3), []);
  // A brick floating over another, its 8 studs below their anti-studs.
  const raised = (ldu: number): [string, string, string][] => unjoined((s) => {
    s.brick("3001", [0, 0], 0);
    s.at([0, ldu / 20, 0], {}, () => s.brick("3001", [0, 0], 3));
  });
  assert.equal(raised(0.4).length, 0, "joined");
  assert.equal(raised(1.2).length, 0, "too far to be meant");
  for (const ldu of [0.6, 0.8, 1]) {
    const said = raised(ldu);
    assert.equal(said.length, 8, `${ldu} LDU`);
    assert.match(said[0][1], new RegExp(`^3001 stud\\d stands ${ldu.toFixed(1)} LDU off 3001 antistud\\d, so the two are not joined$`));
    assert.match(said[0][2], /^Move p\d by \(0, -?0\.0\d+, 0\) studs: that seats stud\d of p0 \(3001\) in antistud\d of p1 \(3001\)\.$/);
  }
});

test("a connector joined at a slant is a warning that names the pair and the angle", () => {
  // A beam with its first hole on an axle, tilted about that hole's middle.
  const tilted = (degrees: number): Finding[] => {
    const s = new Sketch("slant");
    s.on("3705", [0, 0, 0], "z", { label: "axle" });
    s.at([0, 0, 0], { rotate: ["y", degrees] }, () => s.beam("32316", [0, 0, 0], "+x", { label: "beam" }));
    const m = f.built(s);
    assert.equal(m.connections.length, 1, "joined all the same");
    return findings(check(m, "connection"), "warning");
  };
  assert.deepEqual(tilted(0.4), []);
  const [slant, ...rest] = tilted(0.8);
  assert.deepEqual([slant.code, slant.message, slant.parts.map((p) => p.part), rest], ["slanted", "32316 hole0 to 3705 axle0: turned 0.8 degrees against each other", ["32316", "3705"], []]);
  assert.match(slant.fix, /^Turn one of the two parts/);
});

test("a real collision reports volume and location; a crossed beam shares one block", SKIP, () => {
  const r = check(f.realCollision(), "collision");
  const hit = findings(r, "error");
  assert.equal(hit.length, 1);
  assert.equal(hit[0].code, "collision");
  assert.ok(hit[0].volume! > 100, `volume ${hit[0].volume}`);
  assert.ok(hit[0].location!.every((v) => Math.abs(v) < 40), `location ${hit[0].location}`);
  assert.ok(hit[0].parts.every((p) => p.part === "32524"));
});

// A 5L axle in the servo's output, a hole 20 LDU deep, its end `past` LDU beyond the bottom.
function axleInServo(past: number): ModelView {
  const s = new Sketch("blind");
  s.on("99498c01", [0, 0, -1.5], "z", { up: "+y", front: "+z", label: "servo" });
  s.on("32073", [0, 0, 1.5 - past / 20], "z", { label: "axle" });
  return new ModelView(toModelJson(f.built(s)));
}

const drawnHits = (view: ModelView): Finding[] => checkCollision(view, builtZones(view)).findings;

test("an axle past the bottom of a blind hole is a collision, as drawn and on the way of a sweep", SKIP, () => {
  for (const past of [-5, 0, 1]) assert.deepEqual(drawnHits(axleInServo(past)), [], `${past} LDU past the bottom`);
  const [hit, ...more] = drawnHits(axleInServo(14));
  assert.ok(hit, "14 LDU past the bottom");
  assert.deepEqual([hit.severity, hit.code, hit.parts.map((p) => p.part).sort(), more], ["error", "collision", ["32073", "99498c01"], []]);
  assert.match(hit.message, / overlap by [\d.]+ LDU\^3 at [-\d. ]+: p1 ends 14\.0 LDU past the bottom of axlehole0 of p0, which is 20 LDU deep$/);
  assert.equal(hit.fix, "Pull p1 back by 14.0 LDU, or take one at most 86.0 LDU long with its other end where it is.");
  // The axle drawn at the bottom and pushed on by a movement.
  const view = axleInServo(0);
  const [servo, axle] = view.parts;
  const pushed = (past: number): number => {
    const move = { rotation: IDENTITY, shift: [0, 0, past] as Vec3 };
    return collide(axle, movedBy(axle, move), servo, servo, zonesOf(view)(axle, servo, move, STILL))?.volume ?? 0;
  };
  assert.deepEqual([-5, 0, 1].map(pushed), [0, 0, 0]);
  near(pushed(14), hit.volume!, 0.1, "the volume drawn and swept");
});

test("beyond a through hole its part is solid again", SKIP, () => {
  // A 4L axle in the end of a differential's case, whose hole is 10 LDU long, `deep` LDU from its face.
  const inCase = (deep: number): number => {
    const s = new Sketch("case");
    s.on("62821b", [0, 0, 0], "z");
    s.on("3705", [0, 0, 3.5 - deep / 20], "z");
    return drawnHits(new ModelView(toModelJson(f.built(s)))).length;
  };
  assert.deepEqual([20, 28].map(inCase), [0, 1]);
  // An axle that stands 1.5 studs out of a beam, into free room and into a brick.
  const outOfBeam = (brick: boolean): string[][] => {
    const s = new Sketch("beam");
    s.beam("32524", [0, 0, 0], "+x", { axis: "z" });
    s.on("3705", [0, 0, 0], "z");
    if (brick) s.brick("3001", [-1, 1], 0);
    return drawnHits(new ModelView(toModelJson(f.built(s)))).map((x) => x.parts.map((p) => p.part).sort());
  };
  assert.deepEqual([outOfBeam(false), outOfBeam(true)], [[], [["3001", "3705"]]]);
});

test("a connector that shares what it needs, as the message rounds it, is not shallow", () => {
  const shallow = (deep: number): string[] => findings(runChecks(axleInServo(deep - 20).json, { only: "connection" }), "warning").map((x) => `${x.code} ${/\w+ engages .*/.exec(x.message)}`);
  assert.deepEqual([15, 14.98, 14.9].map(shallow), [[], [], ["shallow axle engages 14.9 LDU, wants 15.0"]]);
});

test("a part whose drawing is not closed is named once for its kind, as nothing that stands in it is found", SKIP, () => {
  const open = (...ids: string[]): Finding[] => {
    const items = ids.map((id, i) => ({ part: getPart(id), color: 71, rotation: IDENTITY, position: [0, 0, 400 * i] as Vec3 }));
    const view = new ModelView(toModelJson(Model.fromPlacements("open", [{ text: "open", items }])));
    return checkCollision(view, builtZones(view)).findings;
  };
  for (const n of [1, 2]) {
    const [found, ...more] = open("64782", ...Array<string>(n).fill("71689"));
    assert.deepEqual([found?.severity, found?.code, found?.parts.map((p) => p.part), more], ["warning", "open-solid", Array(n).fill("71689"), []]);
    assert.match(found.message, /\b71689\b/);
  }
  assert.deepEqual(open("64782"), []);
});

test("a motor's cable and plug have no solid volume; its body does", SKIP, () => {
  const [motor, brick] = [getPart("58120c01"), getPart("3001")];
  const at = (position: Vec3): number => overlap(motor, { position: [0, 0, 0], rotation: IDENTITY }, brick, { position, rotation: IDENTITY }, 1, () => true)?.volume ?? 0;
  assert.equal(at([48, -42.5, 290.7]), 0); // around the plug at the cable's end
  assert.ok(at([0, -12, 60]) > 1000, "brick inside the motor body");
});

test("over-inventory reports estimate limits, scan counts, parts not owned and catalog status", () => {
  assert.ok(!inventoryRows().some((r) => r.id === "27938"), "the fixture's unowned part 27938 is now in the inventory; pick another");
  const r = check(f.overInventory(), "inventory");
  const short = findings(r, "error").filter((x) => x.code === "shortfall");
  assert.deepEqual(short.map((x) => x.parts[0].part).sort(), ["2780", "27938", "3649"]);
  const bom = data<InventoryData>(r, "inventory");
  const line = (id: string) => bom.bom.find((l) => l.part === id)!;
  assert.deepEqual([line("2780").limit, line("2780").shortfall], [70, 1]);
  assert.deepEqual([line("3649").limit, line("3649").shortfall], [7, 1]);
  assert.equal(line("27938").shortfall, 1);
  const wanted = wantedList(bom.bom);
  assert.match(wanted, /<ITEMID>27938<\/ITEMID><MINQTY>1<\/MINQTY>/);
  assert.equal((wanted.match(/<ITEM>/g) ?? []).length, 3);
  assert.ok(codes(r, "warning").includes("part-status"));
});

test("a model that may buy has a list and no shortfall", () => {
  const [owned, buying] = [f.overInventory(), f.overInventory({ buy: true })].map((m) => check(m, "inventory"));
  assert.deepEqual([owned.ok, buying.ok, findings(buying, "error")], [false, true, []]);
  assert.ok(codes(buying, "warning").includes("part-status"));
  const [without, list] = [owned, buying].map((r) => data<InventoryData>(r, "inventory"));
  assert.deepEqual([without.buy, list.buy, list.bom], [false, true, without.bom]);
  assert.equal((wantedList(list.bom).match(/<ITEM>/g) ?? []).length, 3);
  assert.deepEqual(["2780", "3649", "27938"].map((id) => list.bom.find((l) => l.part === id)!.recount), [true, false, false], "71 of the 94 estimated pins may be there");
});

test("what is short is one answer for the check and the page", () => {
  const count = { owned: 94, limit: 70 };
  assert.deepEqual(shortOf(69, count), { left: 1, shortfall: 0, recount: false });
  assert.deepEqual(shortOf(70, count), { left: 0, shortfall: 0, recount: false });
  assert.deepEqual(shortOf(71, count), { left: 0, shortfall: 1, recount: true });
  assert.deepEqual(shortOf(94, count), { left: 0, shortfall: 24, recount: true });
  assert.deepEqual(shortOf(95, count), { left: 0, shortfall: 25, recount: false });
});

test("the 75% limit applies to a part's estimated lots only", () => {
  assert.deepEqual(partLimit(getPart("32523"), new Map([["32523", { qty: 24, estimated: 3 }]])), { owned: 24, estimate: true, limit: 23 });
  assert.deepEqual(partLimit(getPart("32523"), new Map([["32523", { qty: 24, estimated: 0 }]])), { owned: 24, estimate: false, limit: 24 });
});

test("a part and its equivalents are one need against one count", () => {
  const worms = (counts: Record<string, number>): Report => {
    const s = new Sketch("worms");
    Object.entries(counts).forEach(([id, n], row) => {
      for (let i = 0; i < n; i += 1) s.on(id, [4 * i, 0, 4 * row], "z");
    });
    return check(f.built(s), "inventory");
  };
  type Line = { part: string; needed: number; owned: number; limit: number; shortfall: number };
  const lines = (r: Report): Line[] => data<{ bom: Line[] }>(r, "inventory").bom.map(({ part, needed, owned, limit, shortfall }) => ({ part, needed, owned, limit, shortfall }));
  for (const id of ["4716", "32905"]) assert.equal(partLimit(getPart(id)).limit, 4, "the fixture owns 4 of the two together");

  const over = worms({ "4716": 4, "32905": 4 });
  assert.deepEqual(lines(over), [{ part: "32905", needed: 8, owned: 4, limit: 4, shortfall: 4 }]);
  assert.deepEqual(findings(over, "error").map((x) => [x.code, x.message]), [["shortfall", "32905 Technic Gear Worm Screw with Axle Hole and its equivalent 4716: need 8 together, only 4 owned; short by 4"]]);
  assert.deepEqual(findings(over, "error")[0].parts.map((p) => p.part), ["32905", "32905", "32905", "32905", "4716"], "each part by its own number");
  assert.match(wantedList(data<InventoryData>(over, "inventory").bom), /<ITEMID>32905<\/ITEMID><MINQTY>4<\/MINQTY>/);

  const within = worms({ "4716": 3, "32905": 1 });
  assert.deepEqual([within.ok, lines(within)], [true, [{ part: "32905", needed: 4, owned: 4, limit: 4, shortfall: 0 }]]);
  assert.deepEqual(lines(worms({ "4716": 4 })), [{ part: "4716", needed: 4, owned: 4, limit: 4, shortfall: 0 }], "a model with one of them names that one");
});

test("colours are ignored in the BOM", () => {
  const s = new Sketch("colours");
  const beam = s.beam("32524", [0, 0, 0], "+x", { color: 4 });
  s.on("2780", beam.hole(0, 0.5), "z", { color: 1 });
  s.on("2780", beam.hole(1, 0.5), "z", { color: 0 });
  const m = f.built(s);
  const bom = data<{ bom: { part: string; needed: number }[] }>(check(m, "inventory"), "inventory").bom;
  assert.equal(bom.find((l) => l.part === "2780")!.needed, 2);
});

// Bricks in a row that touch nothing, so many of each part said to have this colour or role, in yellow, dark grey and red.
function coloured(rows: [id: string, color: Look["color"], n: number][], options: SketchOptions = { buy: true }): Model {
  const s = new Sketch("coloured", { stepLimit: null, scheme: SCHEME, ...options });
  rows.forEach(([id, color, n], row) => {
    for (let i = 0; i < n; i += 1) s.on(id, [4 * i, 0, 4 * row], "z", { color });
  });
  return f.built(s);
}
const bomIn = (r: Report): BomLine[] => data<{ bom: BomLine[] }>(r, "inventory").bom;
const asked = (r: Report): unknown[] => bomIn(r).map((l) => [l.part, l.colour, l.needed, l.limit, l.shortfall, l.look]);

test("a body part is needed in its colour, and a frame part in any", () => {
  const list = (stock: string[], rows: Parameters<typeof coloured>[0]): unknown[] => {
    let lines: unknown[] = [];
    withStock(stock, () => (lines = asked(check(coloured(rows), "inventory"))));
    return lines;
  };
  // Six bushes, two of them yellow; four are wanted in yellow and three in any colour.
  const wanted: Parameters<typeof coloured>[0] = [["3713", "body", 4], ["3713", "frame", 3]];
  assert.deepEqual(list(["3713,3,2,scan", "3713,11,4,scan"], wanted), [["3713", 14, 4, 2, 2, true], ["3713", null, 3, 4, 0, false]]);
  for (const source of ["counted", "estimate"]) assert.deepEqual(list(["3713,3,2,scan", `3713,11,6,${source}`], wanted)[0], ["3713", 14, 4, 2, 2, true], source);
  for (const source of ["set", "ordered"]) assert.deepEqual(list(["3713,3,2,scan", `3713,5,4,${source}`], wanted), [["3713", 14, 4, 2, 2, false], ["3713", null, 3, 4, 0, false]], source);
  assert.deepEqual(list(["3713,3,2,scan", "3713,5,3,set", "3713,11,1,scan"], wanted)[0], ["3713", 14, 4, 2, 2, true], "the one that is left may be yellow");
  assert.deepEqual(list(["3713,3,2,scan", "3713,11,3,scan"], wanted)[0], ["3713", 14, 4, 2, 2, false], "the frame takes the others");
  assert.deepEqual(list(["3713,3,2,scan", "3713,999,4,scan"], wanted), [["3713", 14, 4, 2, 2, true], ["3713", null, 3, 4, 0, false]], "a colour the table lacks counts for any");
  // Accent, a number of its own, the old and the new grey as one, 75% of an estimate, and a part no colour is said of.
  assert.deepEqual(list(["3713,5,1,scan", "3713,9,1,scan", "3713,86,1,scan", "3713,7,8,estimate"], [["3713", "accent", 1], ["3713", 71, 2], ["3713", 1, 7], ["3713", undefined, 1]]),
    [["3713", 1, 7, 6, 1, false], ["3713", 4, 1, 1, 0, false], ["3713", 71, 2, 2, 0, false], ["3713", null, 1, 0, 1, false]]);
  // The worms are one kind, each line by the part it is of, and what is short stands on the wanted list with BrickLink's number.
  withStock(["4716,3,1,scan", "32905,11,1,scan"], () => {
    const r = check(coloured([["32905", "frame", 2], ["4716", "body", 2]]), "inventory");
    assert.deepEqual([r.ok, asked(r)], [true, [["4716", 14, 2, 1, 1, false], ["32905", null, 2, 1, 1, false]]]);
    assert.deepEqual(wantedList(data<InventoryData>(r, "inventory").bom).match(/<ITEMID>.*(?=<\/ITEM>)/g), ["<ITEMID>4716</ITEMID><COLOR>3</COLOR><MINQTY>1</MINQTY>", "<ITEMID>32905</ITEMID><MINQTY>1</MINQTY>"]);
  });
});

test("a part needed in a colour it does not exist in is marked, and none where that is not known or colours do not count", () => {
  const rows: Parameters<typeof coloured>[0] = [["2780", "accent", 1], ["2780", 0, 1], ["2780", "frame", 1], ["32073", "accent", 1], ["3713", "body", 1]];
  const marks = (options?: SketchOptions): unknown[] => bomIn(check(coloured(rows, options), "inventory")).map((l) => [l.part, l.colour, l.absent]);
  assert.deepEqual(marks(), [["2780", 0, null], ["2780", 4, "Rebrickable"], ["2780", null, null], ["32073", 4, null], ["3713", 14, null]]);
  assert.deepEqual(marks({}), [["2780", null, null], ["32073", null, null], ["3713", null, null]]);
});

test("no part takes more than its limit, however its needs are coloured", () => {
  const COLOURS_OF = ["3", "5", "9", "86", "11", "999"]; // BrickLink's: yellow, red, light grey old and new, black, and one the table lacks
  let seed = 7;
  const upTo = (n: number): number => (seed = (seed * 48271) % 2147483647) % (n + 1);
  const worms = ["4716", "32905"];
  for (let run = 0; run < 500; run += 1) {
    const lots = Array.from({ length: upTo(6) }, (): Lot => ({ part_id: worms[upTo(1)], color_id: COLOURS_OF[upTo(5)], color: "", name: "Worm", qty: upTo(9), source: SOURCES[upTo(4)] }));
    const needs = [14, 4, 71, 1, null].flatMap((colour) => (upTo(2) === 0 ? [] : [{ colour, count: 1 + upTo(11) }]));
    const stock = partStocks(lots)(getPart("4716"));
    const lines = linesOf(needs, stock);
    const what = JSON.stringify({ lots, needs, lines });
    assert.equal(stock.limit, partLimit(getPart("4716"), totals(lots)).limit);
    assert.deepEqual(lines.map((l) => ({ colour: l.colour, count: l.needed })), needs);
    const takes = lines.map((l) => l.needed - l.shortfall);
    assert.ok(takes.every((n) => n >= 0) && takes.reduce((a, b) => a + b, 0) <= stock.limit, what);
    for (const [n, { colour, limit, left }] of lines.entries()) {
      if (colour !== null) assert.equal(limit, stock.colours.get(colour)?.limit ?? 0, what);
      assert.equal(left, limit - takes[n], what);
    }
    const [any] = lines.filter((l) => l.colour === null);
    if (any && any.shortfall > 0) assert.equal(takes.reduce((a, b) => a + b, 0), stock.limit, `${what}: short in any colour only when nothing is left`);
    // The order of the needs says nothing.
    assert.deepEqual(linesOf(needs.toReversed(), stock).toReversed(), lines, what);
  }
});

test("little stock left counts what a kind of part gives to every colour", () => {
  withStock(["3713,3,4,scan", "3713,11,4,scan"], () => {
    const low = (rows: Parameters<typeof coloured>[0]): string[] => findings(check(coloured(rows), "inventory"), "info").filter((x) => x.code === "stock-low").map((x) => x.message);
    assert.deepEqual(low([["3713", "body", 3], ["3713", "frame", 4]]), ["little is left of 1 kind of part: 3713 1 of 8"]);
    assert.deepEqual(low([["3713", "body", 4], ["3713", "frame", 1]]), [], "three of eight are left");
    assert.deepEqual(low([["3713", "body", 5], ["3713", "frame", 3]]), [], "one is short");
  });
});

test("a model without a scheme, and one that may not buy, count over all colours", SKIP, async () => {
  const models = (await smallModels()).map(([name, module]): [string, Model] => [name, module.default()]);
  const rows: Parameters<typeof coloured>[0] = [["3713", 14, 40], ["3713", 4, 40], ["3713", undefined, 9]];
  models.push(["may buy, without a scheme", coloured(rows, { buy: true, scheme: undefined })], ["a scheme, may not buy", coloured([...rows, ["3713", "body", 2]], {})]);
  const limitOf = partLimits();
  for (const [name, m] of models) {
    const parts = m.flat().map((p) => p.part).sort((a, b) => a.id.localeCompare(b.id));
    const expected = [...Map.groupBy(parts, countedAs)].map(([kind, [part, ...more]]) => {
      const { owned, limit } = limitOf(part);
      return { part: part.id, countedAs: kind, colour: null, needed: 1 + more.length, owned, limit, look: false, absent: null, ...shortOf(1 + more.length, { owned, limit }) };
    });
    assert.deepEqual(bomIn(check(m, "inventory")).map(({ name: _, source: _s, ...line }) => line), expected, name);
  }
});

test("a body of owned parts says how many of them the stock has in its colour", SKIP, () => {
  const said = (m: Model): [string, string][] => bomFree(check(m, "inventory")).filter((x) => x.code !== "part-status").map((x) => [x.severity, x.message]);
  const bomFree = (r: Report): Finding[] => r.checks.flatMap((c) => c.findings);
  withStock(["3713,3,4,estimate", "3713,11,40,scan", "x187,3,2,scan", "4265c,11,9,scan"], () => {
    const rows: Parameters<typeof coloured>[0] = [["3713", "body", 5], ["x187", "body", 1], ["4265c", "body", 2], ["3713", "accent", 6], ["3713", "frame", 7]];
    assert.deepEqual(said(coloured(rows, {})), [["info", "the inventory records 4 of the 8 body parts in yellow; take the others in any colour"]]);
    assert.deepEqual(said(coloured([["x187", "body", 1]], {})), [["info", "the inventory records 1 of the 1 body parts in yellow"]]);
    assert.deepEqual(said(coloured([["3713", "accent", 6]], {})), [], "no part of the body");
    const text = shortReport([check(coloured(rows, {}), "inventory")], [toModelJson(coloured(rows, {}))], "report.json").split("\n");
    assert.doesNotMatch(text[0], /yellow/);
    assert.ok(!said(coloured(rows)).some(([, message]) => message.startsWith("the inventory records")), "one that may buy has a list");
  });
});

for (const [name, build, teeth, studs] of [["8+24 at 2 studs", f.mesh8and24, [8, 24], 2], ["8+40 at 3 studs", f.mesh8and40, [8, 40], 3]] as const) {
  test(`gears ${name} mesh with no collision and no error`, SKIP, () => {
    const r = check(build());
    assert.deepEqual(codes(r), []);
    const { meshes } = motionIn(r);
    assert.equal(meshes.length, 1);
    assert.deepEqual(meshes[0].teeth, teeth);
    assert.equal(meshes[0].distance, studs * 20);
  });
}

test("an off-distance mesh is an error, not a silent non-mesh", SKIP, () => {
  const r = check(f.meshTooFar(), "kinematics");
  assert.deepEqual(codes(r), ["gear-distance"]);
  assert.match(findings(r, "error")[0].message, /35\.00/);
  assert.equal(motionIn(r).meshes.length, 0);
});

test("gears set too close are a distance error and a collision, because the tooth band is exempt only for recognised meshes", SKIP, () => {
  const r = check(f.meshTooClose());
  assert.ok(codes(r).includes("gear-distance"));
  assert.ok(codes(r).includes("collision"));
});

test("three spur gears in a triangle are reported locked, unless one of them can swing away", SKIP, () => {
  const r = check(f.lockedTriangle(true));
  assert.deepEqual(codes(r), ["locked"]);
  assert.equal(motionIn(r).meshes.length, 3);
  const free = check(f.lockedTriangle());
  assert.deepEqual(codes(free), []);
  assert.equal(motionIn(free).meshes.length, 3);
});

test("a 3-gear train reports ratio, direction and rpm from the motor", SKIP, () => {
  const r = check(f.threeGearTrain());
  assert.deepEqual(codes(r), []);
  const k = motionIn(r);
  assert.equal(k.meshes.length, 2);
  assert.equal(k.trains.length, 1);
  const [train] = k.trains;
  assert.equal(train.locked, false);
  assert.equal(train.shafts.length, 3);
  const out = train.shafts.find((o) => o.terminal)!;
  assert.ok(Math.abs(out.ratio - 5) < 1e-6, `ratio ${out.ratio}`);
  assert.equal(out.direction, "same");
  assert.ok(Math.abs(Math.abs(out.rpm) - 81) < 1e-6, `rpm ${out.rpm}`);
  const idler = train.shafts.find((o) => Math.abs(o.ratio - 3) < 1e-6)!;
  assert.equal(idler.direction, "opposite");
  assert.ok(train.sweep!.pairs > 0);
});

test("the XL-motor turns the 24t of its gear pair at a third of its 220 rpm", SKIP, () => {
  const r = check(f.xlGearPair());
  assert.deepEqual(codes(r), []);
  const [train] = motionIn(r).trains;
  const out = train.shafts.find((o) => o.terminal)!;
  assert.ok(Math.abs(out.ratio - 3) < 1e-6, `ratio ${out.ratio}`);
  assert.ok(Math.abs(Math.abs(out.rpm) - 220 / 3) < 1e-6, `rpm ${out.rpm}`);
  assert.ok(train.sweep!.pairs > 0);
});

test("the servo drives a train from either output face, its travel in the train report", SKIP, () => {
  for (const face of ["axlehole0", "axlehole1"] as const) {
    const r = check(f.servoGearPair(face));
    assert.deepEqual(codes(r), [], face);
    const [train] = motionIn(r).trains;
    for (const [k, end] of train.travel!.entries()) near(end, k === 0 ? -90 : 90, 0.01, face);
    const out = train.shafts.find((o) => o.terminal)!;
    assert.ok(Math.abs(out.ratio - 3) < 1e-6, `${face} ratio ${out.ratio}`);
    assert.ok(Math.abs(Math.abs(out.rpm) - 125 / 3) < 1e-6, `${face} rpm ${out.rpm}`);
  }
});

test("the motion sweep swings a servo's output 90 degrees either way, never a full turn", SKIP, () => {
  const hits = (arm: number): Finding[] => findings(check(f.servoGearPair("axlehole0", arm), "kinematics"), "error").filter((x) => x.code === "sweep-collision");
  const across = hits(90);
  assert.equal(across.length, 1);
  const at = Number(/ when motor p0 \(99498c01\) is at (-?[\d.]+) degrees$/.exec(across[0].message)![1]);
  near(Math.abs(at), 69, 1, across[0].message);
  assert.deepEqual(hits(180), []);
});

const clutchStops = (r: Report): [number, string[]][] => findings(r, "info").filter((x) => x.code === "clutch-stop").map((x) => [Number(/turns (-?\d+) degrees/.exec(x.message)![1]), x.parts.map((p) => p.id)]);
const sweptPairs = (r: Report): string[][] => findings(r, "error").filter((x) => x.code === "sweep-collision").map((x) => x.parts.map((p) => p.id).sort());
const keyOf = (m: Model, part: string, k: number): string => m.parts.filter((p) => p.part.id === part)[k].key;

test("a joint past a slip clutch swings between the parts marked stop, which the train's travel and an info finding each way report", SKIP, () => {
  const m = f.stoppedArm("76019", [true, true]);
  const r = check(m);
  assert.deepEqual(codes(r), []);
  const [arm, left, right] = [keyOf(m, "6632", 0), keyOf(m, "3713", 0), keyOf(m, "3713", 1)];
  assert.deepEqual(clutchStops(r), [[-65, [arm, left]], [64, [arm, right]]]);
  const [low, high] = motionIn(r).trains[0].travel!;
  near(low, 3 * -65, 3, "the motor turns three times as far as the 24t");
  near(high, 3 * 64, 3);
});

test("past a slip clutch, a stop not marked is an ordinary part, and without the clutch both stops are", SKIP, () => {
  const m = f.stoppedArm("76019", [true, false]);
  const [arm, right] = [keyOf(m, "6632", 0), keyOf(m, "3713", 1)];
  const unmarked = check(m);
  assert.ok(sweptPairs(unmarked).some((pair) => pair.includes(arm) && pair.includes(right)), JSON.stringify(sweptPairs(unmarked)));
  const plain = f.stoppedArm("x187", [true, true]);
  const rigid = check(plain);
  assert.deepEqual(clutchStops(rigid), []);
  assert.equal(motionIn(rigid).trains[0].travel, null);
  const met = sweptPairs(rigid);
  assert.ok(met.every((pair) => pair.includes(keyOf(plain, "6632", 0))), JSON.stringify(met));
  for (const bush of [0, 1]) assert.ok(met.some((pair) => pair.includes(keyOf(plain, "3713", bush))), JSON.stringify(met));
});

test("a part between a slip clutch's stops that is not marked stop is still a collision", SKIP, () => {
  const m = f.stoppedArm("76019", [true, true], true);
  const r = check(m);
  const [arm, post, gear] = [keyOf(m, "6632", 0), m.parts.filter((p) => p.part.id === "3705" && p.stop)[0].key, keyOf(m, "4019", 0)];
  assert.deepEqual(clutchStops(r), [[-69, [arm, post]], [64, [arm, keyOf(m, "3713", 0)]]]);
  assert.deepEqual(sweptPairs(r), [[arm, gear].sort()]);
});

test("the motion sweep finds a crank that only hits while turning", SKIP, () => {
  const m = f.threeGearTrain((s) => {
    s.beam("6632", [-3, -0.5, 2.25], "+x", { axis: "z", label: "crank" });
    s.on("3705", [-5, -0.5, 1.5], "z");
  });
  const crank = f.labelled(m, "crank");
  const r = check(m);
  assert.deepEqual(codes(r).filter((c) => c === "collision"), []);
  const hit = findings(r, "error").filter((x) => x.code === "sweep-collision");
  assert.ok(hit.length > 0, "expected a sweep collision");
  assert.ok(hit.every((x) => x.parts.some((p) => p.id === crank.key)));
  assert.match(hit[0].message, / when motor \S+ \(58120c01\) is at \d+\.\d degrees$/);
});

const sweepHits = (r: Report): Finding[] => findings(r, "error").filter((x) => x.code === "sweep-collision");

test("a bar hanging free on the end axle of a turning arm is carried level and clears the post", SKIP, () => {
  const { m, bar } = f.armWithBar("down");
  const r = check(m);
  assert.deepEqual(codes(r), []);
  const k = motionIn(r);
  assert.deepEqual(k.bodies.find((b) => b.parts.includes(bar.key))!.parts, [bar.key]);
});

test("a bar carried level is still checked against what it passes", SKIP, () => {
  const { m, bar, post } = f.armWithBar("up");
  const r = check(m);
  assert.deepEqual(codes(r).filter((c) => c === "collision"), []);
  const hit = sweepHits(r);
  assert.equal(hit.length, 1);
  assert.deepEqual(hit[0].parts.map((p) => p.id).sort(), [bar.key, post.key].sort());
});

test("a bar fixed rigidly to the turning arm turns with it into the post", SKIP, () => {
  const { m, bar, post } = f.armWithBar("rigid");
  const r = check(m);
  assert.deepEqual(codes(r).filter((c) => c === "collision"), []);
  const k = motionIn(r);
  assert.equal(bodyOf(k, bar.key), bodyOf(k, keyOf(m, "6632", 0)));
  assert.ok(sweepHits(r).some((x) => x.parts.some((p) => p.id === bar.key) && x.parts.some((p) => p.id === post.key)));
});

test("meshing gears in bearings on a turning group turn with it and stay in mesh, never hung level", SKIP, () => {
  const { m, wheel, gears } = f.carriedGears();
  const r = check(m, "kinematics");
  assert.deepEqual(codes(r), []);
  const [train] = motionIn(r).trains;
  const { carries } = shaftOf(train, wheel.key);
  assert.ok(gears.every((g) => carries.includes(g.key)), JSON.stringify(carries));
});

test("two offset pins make one body; one pin leaves a joint that turns", SKIP, () => {
  const two = motionIn(check(f.twoPins(), "kinematics"));
  assert.equal(two.bodies.length, 1);
  assert.equal(two.joints.length, 0);
  const one = motionIn(check(f.onePin(), "kinematics"));
  assert.equal(one.bodies.length, 2, "the pin goes with one of the beams");
  assert.equal(one.joints.length, 1);
  assert.ok(one.joints.every((j) => j.kind === "revolute" && !j.friction));
});

test("two beams joined only by two gear shafts in round holes are one group, and the shafts' gears still turn; a sprocket's shaft stays its own group too, and bare shafts join the beams", SKIP, () => {
  const geared = f.wallsOnShafts(true);
  const r = check(geared.m);
  assert.deepEqual(codes(r), []);
  const k = motionIn(r);
  assert.equal(bodyOf(k, geared.walls[0].key), bodyOf(k, geared.walls[1].key));
  const [train] = k.trains;
  assert.equal(train.locked, false);
  const out = shaftOf(train, geared.shafts[1].key);
  assert.ok(Math.abs(out.ratio - 3) < 1e-6, `ratio ${out.ratio}`);
  const bare = f.wallsOnShafts(false);
  const b = motionIn(check(bare.m, "kinematics"));
  assert.equal(bodyOf(b, bare.shafts[1].key), bodyOf(b, bare.walls[0].key));
  assert.equal(bodyOf(b, bare.walls[1].key), bodyOf(b, bare.walls[0].key));
  const chain = f.wallsOnShafts(false, (s) => s.on("57519", [0, 2, 1.5], "z"));
  const c = motionIn(check(chain.m, "kinematics"));
  assert.notEqual(bodyOf(c, chain.shafts[1].key), bodyOf(c, chain.walls[0].key));
});

test("three beams pinned pairwise on three lines are one group, and so is a truss whose diagonal pins to both chords; without the diagonal it stays a four-bar", SKIP, () => {
  for (const { m, bars } of [f.pinTriangle(), f.truss(true)]) {
    const r = check(m);
    assert.deepEqual(codes(r), [], m.name);
    const k = motionIn(r);
    assert.equal(k.bodies.length, 1, m.name);
    assert.ok(bars.every((b) => bodyOf(k, b.key) === bodyOf(k, bars[0].key)), m.name);
  }
  const open = f.truss(false);
  const k = motionIn(check(open.m, "kinematics"));
  assert.equal(new Set(open.bars.map((b) => bodyOf(k, b.key))).size, 4);
});

test("two bars side by side on the same two pins hold a four-bar no more than one does", SKIP, () => {
  for (const sides of [[1], [1, -1]]) {
    const { m, bars } = f.doubledBar(sides);
    const k = motionIn(check(m, "kinematics"));
    assert.equal(new Set(bars.map((b) => bodyOf(k, b.key))).size, 4, `${sides.length} bar(s) on the left`);
  }
});

test("a friction pin is noted on its joint", SKIP, () => {
  const s = new Sketch("friction");
  s.beam("32524", [0, 0, 0], "+x");
  s.on("2780", [2, 0, 0.5], "z");
  s.beam("32524", [0, 0, 1], "+x");
  const m = f.built(s);
  assert.ok(motionIn(check(m, "kinematics")).joints.every((j) => j.friction));
  const hub = new Sketch("hub");
  hub.beam("32524", [0, 0, 0], "+x");
  hub.part("15100", { end0: [3, 0, 0] }, { axis: "+z" });
  const { joints } = motionIn(check(f.built(hub), "kinematics"));
  assert.deepEqual(joints.map((j) => j.friction), [true], "the pin of a connector hub");
});

test("a gear free to spin on a bare axle is a warning", SKIP, () => {
  const s = new Sketch("free");
  f.shaft(s, s.beam("32524", [0, 0, 0], "+x", { axis: "y" }).hole(3), "x187");
  const m = f.built(s);
  assert.ok(codes(check(m, "kinematics"), "warning").includes("free-spin"));
});

test("structure warns about single pins, one-sided gears and motors, and only warns", SKIP, () => {
  const r = check(f.threeGearTrain(), "structure");
  assert.deepEqual(codes(r), []);
  const warned = codes(r, "warning");
  assert.ok(warned.includes("motor-mount"));
  assert.ok(warned.includes("gear-mount"));
  assert.ok(codes(check(f.onePin(), "structure"), "warning").includes("single-pin"));
});

test("a piece longer than a stud that one stud holds is a warning, above or below it, and a 1 x 1 or one on two studs is none", SKIP, () => {
  type Laid = [id: string, cell: [number, number], level: number];
  const base: Laid[] = [["3020", [0, 0], 0], ["3020", [0, 0], 1]];
  const held = (...bricks: Laid[]): string[][] => {
    const s = new Sketch("studs");
    for (const [id, cell, level] of bricks) s.brick(id, cell, level);
    const all = check(f.built(s), "structure").checks.flatMap((c) => c.findings).filter((x) => x.code === "single-stud");
    assert.ok(all.every((x) => x.severity === "warning"));
    return all.map((x) => x.parts.map((p) => p.part));
  };
  assert.deepEqual(held(...base, ["3710", [3, 0], 2]), [["3710", "3020"]], "a plate 1 x 4 on one stud");
  assert.deepEqual(held(["3710", [3, 0], 0], ["3020", [0, 0], 1], ["3020", [0, 0], 2]), [["3710", "3020"]], "the same under one");
  assert.deepEqual(held(...base, ["3710", [2, 0], 2]), [], "on two studs");
  assert.deepEqual(held(...base, ["3024", [3, 0], 2]), [], "a plate 1 x 1");
});

test("a slope whose name tells of a pin is no pin", SKIP, () => {
  const s = new Sketch("roof");
  s.brick("3020", [0, 0], 0);
  s.brick("3040", [0, 0], 1);
  s.brick("3040", [2, 0], 1);
  s.brick("3024", [0, 0], 4);
  const said = check(f.built(s), "structure").checks.flatMap((c) => c.findings).map((x) => x.code);
  assert.deepEqual(said.filter((code) => code === "single-pin" || code === "loose-pin"), []);
});

test("a frame that can fold, a pin in one part and a motor that drives nothing are named, never errors", SKIP, () => {
  const said = (m: Model, only: CheckName, code: string): string[][] => {
    const all = check(m, only).checks.flatMap((c) => c.findings).filter((x) => x.code === code);
    assert.ok(all.length <= 1 && all.every((x) => x.severity === "info"), `${code}: one info for all`);
    return all.map((x) => x.parts.map((p) => m.flat().find((q) => q.key === p.id)!.label ?? p.part));
  };
  const open = f.truss(false);
  assert.deepEqual(said(open.m, "kinematics", "can-fold"), [["upper"]], "one group, by its largest part");
  const [{ held, parts }, ...others] = motionIn(check(open.m, "kinematics")).freedoms;
  assert.deepEqual([held, others.length, open.bars.map((b) => parts.includes(b.key))], ["friction", 0, [false, true, true, true]], "the bars that turn against the first");
  assert.deepEqual(said(f.truss(true).m, "kinematics", "can-fold"), [], "braced by its diagonal");
  const powered = f.truss(true, (s) => {
    for (const z of [1, -1]) s.on("2780", [0, 0.5, z], "y");
    s.on("58121c01", [0, 1, 0], "y", { front: "-y", up: "+x" });
    s.on("3705", [0, 0, 0], "y");
  });
  assert.deepEqual(said(powered.m, "kinematics", "can-fold"), [], "the braced frame with a motor in one of its bars");
  assert.deepEqual(said(f.armWithBar("down").m, "kinematics", "can-fold"), [], "an arm a motor turns and the bar that hangs on it");
  assert.deepEqual(said(f.actuatorArm({ drive: "58121c01" }).m, "kinematics", "can-fold"), [], "an arm a motor lifts through an actuator");
  assert.deepEqual(said(f.floating(), "kinematics", "can-fold"), [], "a brick joined to nothing");
  const mounted = new Sketch("mounted");
  mounted.beam("32524", [0, 0, 0], "+x", { label: "mount" });
  mounted.on("2780", [2, 0, 0.5], "z");
  mounted.on("58121c01", [3, 0, 1], "z", { up: "+y", front: "-z" });
  mounted.on("3705", [3, 0, 0], "z");
  assert.deepEqual(said(f.built(mounted), "kinematics", "can-fold"), [], "a motor held by one pin and by its own axle in a bearing");
  assert.deepEqual(said(f.onePin(), "structure", "loose-pin"), [], "a pin in two beams");
  assert.deepEqual(said(f.side(), "structure", "loose-pin"), [["2780"]]);
  assert.deepEqual(said(f.threeGearTrain(), "kinematics", "idle-train"), [["motor"]], "its last axle carries a gear");
  assert.deepEqual(said(f.armWithBar("rigid").m, "kinematics", "idle-train"), [], "its last axle carries an arm");
  const lifting = new Sketch("lifting");
  lifting.on("58121c01", [0, 0, 0], "z", { up: "+y", front: "-z" });
  lifting.on("3705", [0, 0, -1], "z");
  lifting.part("61927c01", { [getPart("61927c01").actuator!.input]: [0, 0, -2.5] }, { axis: "z", extension: 0 });
  assert.deepEqual(said(f.built(lifting), "kinematics", "idle-train"), [], "its axle turns an actuator's input");
});

test("a gear between two bearings is supported wherever the axle's middle lies", SKIP, () => {
  const s = new Sketch("bearings");
  for (const z of [0, -3]) s.beam("3702", [0, 0, z], "+x");
  s.on("3707", [0, 0, -3.5], "z");
  s.on("3647", [0, 0, -1.5], "z");
  const m = f.built(s);
  assert.ok(!codes(check(m, "structure"), "warning").includes("gear-mount"));
});

test("what is pinned to a gear is no bearing of it", SKIP, () => {
  const s = new Sketch("pinned-gear", { stepLimit: null });
  for (const z of [0, -1]) s.beam("3702", [0, 0, z], "+x");
  s.on("3707", [0, 0, 0.5], "z");
  s.on("3649", [0, 0, 1.5], "z", { label: "gear" });
  for (const x of [-0.5, 0.5]) s.on("2780", [x, -1.5, 2], "z");
  s.beam("32524", [-1.5, -1.5, 2.5], "+x", { axis: "z" });
  // A triangle on that beam: no two of its beams are held by more than one pin.
  s.on("2780", [4.5, -1.5, 3], "z");
  s.beam("32316", [4.5, -1.5, 3.5], "-y", { axis: "z" });
  s.on("6558", [1.5, -1.5, 3.5], "z");
  s.beam("32524", [1.5, -1.5, 4.5], [4.5, -5.5, 4.5], { axis: "z" });
  s.on("2780", [4.5, -5.5, 4], "z");
  const m = f.built(s);
  const warned = findings(check(m, "structure"), "warning").filter((x) => x.code === "gear-mount");
  assert.deepEqual(warned.map((x) => x.parts[0].id), [f.labelled(m, "gear").key]);
});

test("structure warns about a long unsupported axle span", SKIP, () => {
  const s = new Sketch("span");
  for (const z of [0, -7]) s.beam("32524", [0, 0, z], "+x");
  s.on("3707", [0, 0, -3.5], "z");
  const m = f.built(s);
  assert.ok(codes(check(m, "structure"), "warning").some((c) => c === "axle-span"));
});

test("an axle at exactly the longest span is no warning, however the model is turned, and one a hair over it is", SKIP, () => {
  for (let turn = 0; turn < 360; turn += 15) for (const [studs, warned] of [[6, false], [6.0005, true]] as [number, boolean][]) {
    const s = new Sketch("limit");
    s.at([0, 0, 0], { rotate: ["x", turn] }, () => {
      for (const z of [0, -studs]) s.beam("32524", [0, 0, z], "+x");
      s.on("3707", [0, 0, -studs / 2], "z");
    });
    s.step("limit");
    assert.equal(codes(check(s.build(), "structure"), "warning").includes("axle-span"), warned, `${studs} studs at ${turn} degrees`);
  }
});

test("a shock absorber pinned at both ends is no cantilever, and one pinned at one end is one", SKIP, () => {
  const reaching = (ends: number[]): Finding[] => {
    const s = new Sketch("shock");
    s.part("731c05", { hole0: [0, 5.5, 0], hole1: [0, 0, 0] }, { axis: "z" });
    for (const y of ends) {
      s.on("2780", [0, y, 0.5], "z");
      s.beam("32523", [0, y, 1], "+x");
    }
    return findings(check(f.built(s), "structure"), "warning").filter((x) => x.code === "cantilever");
  };
  assert.deepEqual(reaching([5.5, 0]).map((x) => x.message), []);
  const [found, ...more] = reaching([5.5]);
  assert.deepEqual([found.parts.map((p) => p.part), more.length], [["731c05"], 0]);
  assert.match(found.message, /reaches 120 LDU beyond its outermost connection$/);
});

test("a wheel on its axle is no cantilever, however large and however it is turned, and a beam held at its end is one", SKIP, () => {
  const reaching = (turn: number, draw: (s: Sketch) => void): string[] => {
    const s = new Sketch("wheel");
    s.at([0, 0, 0], { rotate: ["y", turn] }, () => {
      s.beam("32316", [0, 0, 1], "+x", { hole: 2 });
      draw(s);
    });
    return findings(check(f.built(s), "structure"), "warning").filter((x) => x.code === "cantilever").flatMap((x) => x.parts.map((p) => p.part));
  };
  for (const [wheel, turn] of [["3739c01", 0], ["86652c01", 0], ["86652c01", 23]] as const) assert.deepEqual(reaching(turn, (s) => {
    s.on("3706", [0, 0, 0], "z");
    s.on(wheel, [0, 0, -1], "-z");
  }), [], `${wheel} turned ${turn}`);
  assert.deepEqual(reaching(0, (s) => {
    s.on("2780", [0, 0, 0.5], "z");
    s.beam("32524", [0, 0, 0], "+x");
  }), ["32524"]);
});

// The walls of beams the structure check names.
const wallsIn = (m: Model): Finding[] => findings(check(m, "structure"), "warning").filter((x) => x.code === "beam-wall");
const coverIn = (m: Model): string[] => wallsIn(m).map((x) => / would cover: ([^;]+);/.exec(x.message)![1]);

test("a wall of beams that fewer, larger parts would cover is a warning with those parts", SKIP, () => {
  const twelve = (s: Sketch): void => wall(s, "32523", 12);
  for (const degrees of [0, 30]) for (const axis of ["y", "x"] as const) {
    const [found, ...more] = wallsIn(walled((s) => s.at([0, 0, 0], { rotate: [axis, degrees] }, () => twelve(s))));
    assert.match(found?.message ?? "", /^12 beams side by side from p\d+ \(32523\) on make a wall that 2 parts would cover: 15458 x1, 32523 x1; 24 pins hold it$/, `turned ${degrees} about ${axis}`);
    assert.deepEqual([more, found.parts.map((p) => p.part)], [[], Array(12).fill("32523")]);
  }
  assert.deepEqual(coverIn(walled((s) => {
    twelve(s);
    s.at([5, 0, 0], {}, () => twelve(s));
  })), ["15458 x1, 32523 x1", "15458 x1, 32523 x1"], "two walls, one behind the other");
  const silent: Record<string, (s: Sketch) => void> = {
    "four beams of 15 holes, which nothing larger replaces": (s) => wall(s, "32278", 4),
    "a stud between them": (s) => wall(s, "32523", 12, { apart: 2 }),
    "stairs that share two holes from step to step": (s) => wall(s, "32523", 12, { rise: 1 }),
    "half a stud higher from one to the next": (s) => wall(s, "32316", 12, { rise: 0.5 }),
    "two beams wide": (s) => wall(s, "32278", 2),
    "half as thick": (s) => wall(s, "6632", 12),
  };
  for (const [what, draw] of Object.entries(silent)) assert.deepEqual(wallsIn(walled(draw)), [], what);
});

test("every fixture model and test rig is without a wall of beams", SKIP, async () => {
  const builds: [string, () => Model][] = [];
  for (const dir of readdirSync(FIXTURE_WORKSPACE.modelsDir).map((name) => join(FIXTURE_WORKSPACE.modelsDir, name))) {
    const module = (await import(join(dir, "model.ts"))) as ModelModule;
    builds.push([dir, module.default], ...Object.entries(module.poses ?? {}).map(([pose, build]): [string, () => Model] => [`${dir} ${pose}`, build]));
  }
  // What a rig that cannot be drawn without arguments is drawn with.
  const given: Record<string, unknown[]> = {
    camBeside: ["beam"], camFarPawl: ["+z"], camFloat: [[0, 90, 90]], camGeared: [90], camRow: [2], hose: ["hose"], slipCrank: [150], slipPinion: ["slip gear"],
    boxedBattery: [2], deadPoint: [60, 1], housedReceiver: [true], ring3: [10], sequential: [0], shifter: [0, 10], sprungAxle: [1], wheelDrive: ["58121c01", ["x187"]],
  };
  const parts = ["house", "trackOnFrame", "treadOn", "treadRound", "wheelsAt"]; // what draws into a sketch or gives more than a model
  const rigs = join(APP, "test/fixtures/rigs");
  for (const file of readdirSync(rigs)) for (const [name, make] of Object.entries((await import(join(rigs, file))) as Record<string, unknown>)) {
    if (typeof make !== "function" || parts.includes(name)) continue;
    assert.ok(make.length === 0 || name in given, `${name} takes arguments: name them here, or say that it is no rig`);
    builds.push([name, () => make(...(given[name] ?? [])) as Model]);
  }
  assert.ok(builds.length > 40, String(builds.length));
  for (const [name, build] of builds) assert.deepEqual(beamWalls(new ModelView(toModelJson(build()))).map((x) => x.message), [], name);
});

// Runs in a workspace whose inventory is these rows of part, count and source, in black or with a BrickLink colour before the count, and whose catalog sets the parts `aside` aside.
function withStock(rows: string[], run: () => void, aside: string[] = []): void {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-stock-"));
  const before = process.env[WORKSPACE_ENV];
  try {
    for (const name of ["brickineer.json", "inventory", "catalog"]) cpSync(join(FIXTURE_WORKSPACE.dir, name), join(dir, name), { recursive: true });
    writeFileSync(join(dir, "inventory/inventory.csv"), ["part_id,color_id,color,name,qty,source", ...rows.map((row) => row.split(",")).map(([id, ...rest]) => [id, rest.length === 3 ? rest[0] : "11", "A colour", "A part", ...rest.slice(-2)].join(",")), ""].join("\n"));
    const catalog = join(dir, "catalog/catalog.json");
    const { parts, ...rest } = JSON.parse(readFileSync(catalog, "utf8")) as { parts: CatalogPart[] };
    writeFileSync(catalog, JSON.stringify({ ...rest, parts: parts.map((p) => (aside.includes(p.id) ? { ...p, verification: { ...p.verification, status: "failed" } } : p)) }));
    process.env[WORKSPACE_ENV] = dir;
    run();
  } finally {
    process.env[WORKSPACE_ENV] = before;
    rmSync(dir, { recursive: true });
  }
}

test("a wall's warning names only parts the model may use", SKIP, () => {
  const owned = (draw: (s: Sketch) => void = () => {}): string[] => coverIn(walled((s) => {
    wall(s, "32523", 12);
    draw(s);
  }, {}));
  const second = (s: Sketch): void => s.at([5, 0, 0], {}, () => wall(s, "32523", 12));
  withStock(["32523,12,scan"], () => assert.deepEqual(owned(), [], "no panel and no long beam"));
  withStock(["32523,12,scan", "15458,1,scan"], () => {
    assert.deepEqual(owned(), ["15458 x1, 32523 x1"], "one panel, and one of the wall's own beams");
    assert.deepEqual(owned((s) => s.beam("15458", [10, 0, 0], "+x")), [], "the model names the panel elsewhere");
  });
  withStock(["32523,24,scan", "15458,1,scan"], () => assert.deepEqual(owned(second), ["15458 x1, 32523 x1"], "one panel for two walls"));
  withStock(["32523,12,scan", "15458,1,estimate"], () => assert.deepEqual(owned(), [], "a panel that is only estimated"));
  withStock([], () => assert.deepEqual(coverIn(walled((s) => wall(s, "32523", 12))), ["71709 x1, 32316 x3"], "a model that may buy, without a panel that is set aside"), ["15458"]);
});

test("model.json carries parts, connections, joints, steps and step text", SKIP, () => {
  checkRoundTrip();
});

const CLI = fileURLToPath(new URL("../../bin/brickineer.ts", import.meta.url));
// A workspace whose out/ no other test file writes: links to everything else of the fixture's.
const LINKED = mkdtempSync(join(tmpdir(), "brickineer-checks-"));
for (const name of ["brickineer.json", "settings.json", "inventory", "catalog", "models"]) symlinkSync(join(FIXTURE_WORKSPACE.dir, name), join(LINKED, name));
after(() => rmSync(LINKED, { recursive: true, force: true }));
const OUT = join(LINKED, "out");
const runCheck = (...args: string[]) => spawnSync(process.execPath, [CLI, "check", ...args], { encoding: "utf8", env: { ...process.env, [WORKSPACE_ENV]: LINKED } });

// Runs `brickineer check <model>` and reads the report.json it writes.
function brickineerCheck(model: string, ...args: string[]): { status: number | null; stdout: string; reports: Report[] } {
  const file = join(OUT, basename(model), "report.json");
  rmSync(file, { force: true });
  const run = runCheck(model, ...args);
  return { status: run.status, stdout: run.stdout, reports: JSON.parse(readFileSync(file, "utf8")) as Report[] };
}

test("brickineer check prints the short report, writes report.json and exits 0 on a clean model", SKIP, () => {
  const { status, stdout, reports } = brickineerCheck("rolling-chassis");
  assert.equal(status, 0);
  assert.match(stdout, /^rolling-chassis: PASSES, 0 errors, 0 warnings\. 78 parts, /);
  assert.ok(stdout.endsWith(`\nFull report: ${join(OUT, "rolling-chassis/report.json")}\n`), stdout);
  assert.equal(reports.length, 1);
  assert.deepEqual(reports[0].checks.map((c) => c.check), ["inventory", "connection", "collision", "kinematics", "structure", "stability"]);
  assert.ok(existsSync(join(OUT, "rolling-chassis/model.json")));
});

test("brickineer check --only runs one check", SKIP, () => {
  const { stdout, reports } = brickineerCheck("rolling-chassis", "--only", "structure");
  assert.deepEqual(reports.map((r) => r.checks.map((c) => c.check)), [["structure"]]);
  assert.match(stdout, /^rolling-chassis: PASSES \(only structure checked\), /);
});

test("checkModule checks the default build and every pose, each pose's report labelled and in its own folder", SKIP, async () => {
  const out = mkdtempSync(join(tmpdir(), "brickineer-poses-"));
  const { reports, left } = await checkModule("posed", posed, { out });
  assert.deepEqual([reports.map((r) => [r.pose, r.ok]), left], [[[undefined, true], ["loose", false], ["again", true]], []]);
  assert.ok(!("pose" in reports[0]));
  assert.deepEqual(Object.keys(reports[1]).slice(0, 2), ["model", "pose"]);
  assert.ok(findings(reports[1], "error").some((x) => x.code === "floating"));
  for (const dir of ["posed", "posed-loose", "posed-again"]) assert.ok(existsSync(join(out, dir, "model.json")), dir);
  assert.deepEqual(JSON.parse(readFileSync(join(out, "posed/report.json"), "utf8")), JSON.parse(JSON.stringify(reports)));
  const one = (await checkModule("posed", posed, { out, pose: "loose" })).reports;
  assert.deepEqual(one.map((r) => r.pose), ["loose"]);
  await assert.rejects(checkModule("posed", posed, { out, pose: "lifted" }), /no pose lifted; poses: loose, again/);
  rmSync(out, { recursive: true });
});

test("poses wait until the default build has no error", SKIP, async () => {
  const out = mkdtempSync(join(tmpdir(), "brickineer-poses-"));
  const poses = { open: f.twoPins, shut: f.onePin };
  const names = ({ reports }: Checked): (string | undefined)[] => reports.map((r) => r.pose);
  const faulty = await checkModule("faulty", { default: f.realCollision, poses }, { out });
  assert.deepEqual([names(faulty), faulty.left, faulty.models.length], [[undefined], ["open", "shut"], 1]);
  assert.equal((JSON.parse(readFileSync(faulty.file, "utf8")) as Report[]).length, 1);
  assert.ok(shortReport(faulty.reports, faulty.models, faulty.file, faulty.left).endsWith(`\nFull report: ${faulty.file}\nposes not checked: open, shut. They wait until this build has no error but missing parts; a fault only a pose shows comes in that round.`));
  // One plate more than there are, lying on each other.
  const { limit } = partLimit(getPart("3036"));
  const piled = (): Model => {
    const s = new Sketch("piled", { stepLimit: null });
    for (let level = 0; level <= limit; level += 1) s.brick("3036", [0, 0], level);
    return f.built(s);
  };
  const short = await checkModule("short", { default: piled, poses }, { out });
  assert.deepEqual(findings(short.reports[0], "error").map((x) => x.code), ["shortfall"]);
  assert.deepEqual([names(short), short.left], [[undefined, "open", "shut"], []]);
  const asked = await checkModule("faulty", { default: f.realCollision, poses }, { out, pose: "shut" });
  assert.deepEqual([names(asked), asked.left], [["shut"], []]);
  const fails = (): Model => {
    throw new Error("no such beam");
  };
  const thrown = await checkModule("faulty", { default: f.realCollision, poses: { ...poses, broken: fails } }, { out });
  assert.deepEqual([names(thrown), thrown.left], [[undefined, "broken"], ["open", "shut"]]);
  assert.match(findings(thrown.reports[1], "error")[0].message, /no such beam/);
  const unbuilt = await checkModule("faulty", { default: fails, poses }, { out });
  assert.deepEqual([names(unbuilt), unbuilt.left], [[undefined], ["open", "shut"]]);
  rmSync(out, { recursive: true });
});

test("a pose is read with the default build: a servo's travel counts from there, unless that does not build", SKIP, async () => {
  const out = mkdtempSync(join(tmpdir(), "brickineer-poses-"));
  const middle = (): Model => carriage({ racks: 1, servo: true });
  const poses = { middle, other: (): Model => carriage({ racks: 1, servo: true, at: -0.4 }), far: (): Model => carriage({ racks: 1, servo: true, at: 1.6 }) };
  const ranged = async (first: () => Model): Promise<Finding[]> => (await checkModule("servo", { default: first, poses }, { out, pose: "far", only: "kinematics" })).reports.flatMap((r) => findings(r, "warning")).filter((x) => x.code === "servo-range");
  assert.match((await ranged(middle))[0].message, /would stand -?180 degrees from its middle here/);
  assert.deepEqual(await ranged(() => {
    throw new Error("no such beam");
  }), []);
  rmSync(out, { recursive: true });
});

test("model.json records an actuator's extension, and checkModule checks a pose at another extension", async () => {
  const out = mkdtempSync(join(tmpdir(), "brickineer-poses-"));
  const build = (extension: number) => (): Model => {
    const s = new Sketch("actuator");
    s.on("61927c01", [0, 0, 0], "z", { extension });
    return f.built(s);
  };
  const module = { default: build(100), poses: { retracted: build(0) } };
  const reports = [...(await checkModule("actuator", module, { out, only: "connection" })).reports, ...(await checkModule("actuator", module, { out, pose: "retracted", only: "connection" })).reports];
  assert.deepEqual(reports.map((r) => r.pose), [undefined, "retracted", "retracted"]);
  const json = (dir: string): ModelJson => JSON.parse(readFileSync(join(out, dir, "model.json"), "utf8")) as ModelJson;
  assert.equal(json("actuator").parts[0].extension, 100);
  assert.equal(json("actuator-retracted").parts[0].extension, 0);
  const rodHole = (dir: string): Vec3 => new ModelView(json(dir)).part("p0#62274c01").catalog.connectors.find((c) => c.name === "hole0")!.mid;
  assert.deepEqual([rodHole("actuator"), rodHole("actuator-retracted")], [[0, 0, 290], [0, 0, 190]]);
  rmSync(out, { recursive: true });
});

test("model.json records a universal joint's bend", () => {
  const s = new Sketch("joints");
  s.on("9244c01", [0, 0, 0], "z", { bend: [20, 0] });
  s.on("9244c01", [3, 0, 0], "z");
  const json = toModelJson(f.built(s));
  assert.deepEqual(json.parts[0].bend, [20, 0]);
  assert.ok(!("bend" in json.parts[1]));
  const view = new ModelView(json);
  const axis = (id: string): Vec3 => view.part(`${id}#3712`).catalog.connectors.find((c) => c.name === "axlehole1")!.axis;
  const want = mulVec(rotationAbout([1, 0, 0], 20), [0, 0, -1]);
  assert.ok(Math.hypot(...subVec(axis("p0"), want)) < 1e-9, `bent axlehole1 axis ${axis("p0")}`);
  assert.deepEqual(axis("p1"), [0, 0, -1]);
});

test("checkModule gives a module without poses one unlabelled report, as runChecks and writeOutputs do", SKIP, async () => {
  const out = mkdtempSync(join(tmpdir(), "brickineer-poses-"));
  const { reports } = await checkModule("plain", { default: f.twoPins }, { out });
  const expected = runChecks(toModelJson(f.twoPins()));
  writeOutputs(join(out, "plain"), expected);
  rmSync(out, { recursive: true });
  assert.equal(reports.length, 1);
  assert.deepEqual(reports[0], expected);
});

test("brickineer check --pose reports that pose alone and fails on an unknown pose", SKIP, () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-poses-"));
  try {
    const model = join(dir, "posed");
    mkdirSync(model);
    writeFileSync(join(model, "model.ts"), `export { default, poses } from ${JSON.stringify(pathToFileURL(join(APP, "test/fixtures/posed.ts")).href)};\n`);
    const { status, stdout, reports } = brickineerCheck(model, "--pose", "again", "--only", "inventory");
    assert.equal(status, 0);
    assert.deepEqual(reports.map((r) => r.pose), ["again"]);
    assert.match(stdout, /, pose again: PASSES /);
    assert.equal(runCheck(model, "--pose", "lifted").status, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Parts at positions and turns of their own, in LDU: only what the checks make of them is under test.
const parts = (name: string, ...list: [id: string, position: Vec3, rotation?: Mat3][]): ModelJson =>
  toModelJson(Model.fromPlacements(name, [{ text: name, items: list.map(([id, position, rotation = IDENTITY]) => ({ part: getPart(id), color: 71, position, rotation })) }]));

// Two gears on crossing axes. Gear b is turned by `phase` degrees about its own axis, then by `turn` about y.
const crossed = (a: string, b: string, offsetA: Vec3, offsetB: Vec3, turn = 90, phase = 0): ModelView =>
  new ModelView(parts("crossed", [a, offsetA], [b, offsetB, mulMat(rotationAbout([0, 1, 0], turn), rotationAbout([0, 0, 1], phase))]));

// Turns of the second of two meshing gears per turn of the first, each about an axis through its centre, as the network couples them.
function ratioOf(view: ModelView, [first, second]: [string, string], axisA: Vec3, axisB: Vec3): number {
  const { terms } = networkOf(view, false).couplings.find((c) => c.parts[0] === first && c.parts[1] === second)!;
  const moves = (id: string, axis: Vec3): number => terms(() => STILL).filter((x) => x.part === id)
    .reduce((sum, { at, force, moment }) => sum + dot(force, cross(axis, subVec(at, gearsOf(view).gears.find((g) => g.part.id === id)!.centre))) + dot(moment, axis), 0);
  return -moves(first, axisA) / moves(second, axisB);
}

test("bevel gears mesh on crossing axes at the seat for their teeth, with ratio and sense from the contact", () => {
  const view = crossed("6589", "32198", [0, 0, -27], [17, 0, 0]);
  const { meshes } = findMeshes(gearsOf(view).gears);
  assert.equal(meshes.length, 1);
  assert.equal(meshes[0].kind, "bevel");
  const k = ratioOf(view, ["p0", "p1"], [0, 0, 1], [1, 0, 0]);
  assert.ok(Math.abs(Math.abs(k) - 12 / 20) < 1e-9, `ratio ${k}`);
  const other = crossed("6589", "32198", [0, 0, -27], [-17, 0, 0], -90);
  assert.ok(Math.abs(ratioOf(other, ["p0", "p1"], [0, 0, 1], [1, 0, 0]) + k) < 1e-9, "the far side turns the other way");
});

test("bevel gears off their seat are a near miss", () => {
  const { meshes, nearMisses } = findMeshes(gearsOf(crossed("6589", "32198", [0, 0, -30], [17, 0, 0])).gears);
  assert.equal(meshes.length, 0);
  assert.equal(nearMisses.length, 1);
});

// Gear a centred at the origin on the z axis, its teeth towards the axis crossing at z = seatA; gear b on the line along x through the crossing, its centre seatB from it, its teeth towards it, turned by `phase` degrees.
const TEETH_TOWARDS_Z: Record<string, number> = { "6589": 1, "32198": -1, "87407": -1, "32270": 1, "65413": 1, "32269": 1, "32498": 1, "3650a": 1, "3647": 1, "4019": 1, x187: 1 };
function seated(a: string, b: string, seatA: number, seatB: number, phase = 0): ModelView {
  const mid = (id: string): Vec3 => boreOf(getPart(id).connectors)!.mid;
  const rotA = TEETH_TOWARDS_Z[a] > 0 ? IDENTITY : rotationAbout([0, 1, 0], 180);
  const s = -TEETH_TOWARDS_Z[b];
  const rotB = mulMat([0, 0, s, 0, 1, 0, -s, 0, 0], rotationAbout([0, 0, 1], phase));
  return new ModelView(parts("seated", [a, subVec([0, 0, 0], mulVec(rotA, mid(a))), rotA], [b, subVec([seatB, 0, seatA], mulVec(rotB, mid(b))), rotB]));
}

const collisionsOf = (view: ModelView): Finding[] => checkCollision(view, builtZones(view)).findings;

// Seats from the axis crossing to the middle of each bore: the partner's pitch radius, plus 5 LDU for a double bevel bored through, less 5 LDU for 87407, whose bore runs on through a hub on its toothed side.
for (const [a, b, seatA, seatB] of [["6589", "6589", 15, 15], ["6589", "32198", 25, 15], ["32198", "32198", 25, 25], ["32269", "32269", 30, 30], ["6589", "32269", 25, 20], ["6589", "32498", 45, 20], ["32198", "32498", 45, 30], ["32269", "32498", 50, 30], ["6589", "87407", 25, 10], ["32198", "87407", 25, 20], ["32270", "65413", 40, 15]] as const) {
  test(`bevel ${a} and ${b} mesh at seats ${seatA} and ${seatB} with no collision in any tooth phase`, SKIP, () => {
    for (const phase of [0, 0.25, 0.5, 0.75].map((q) => (q * 360) / getPart(b).gear!.teeth!)) {
      const view = seated(a, b, seatA, seatB, phase);
      const { meshes, nearMisses } = findMeshes(gearsOf(view).gears);
      assert.deepEqual([meshes.length, nearMisses.length, meshes[0].kind], [1, 0, "bevel"]);
      assert.deepEqual(collisionsOf(view), []);
    }
  });
}

test("a double bevel gear whose bore ends inside it meshes on both its faces", () => {
  for (const turn of [90, -90]) {
    const { meshes, nearMisses } = findMeshes(gearsOf(crossed("32270", "65413", [0, 0, -40], [20, 0, 0], turn)).gears);
    assert.deepEqual([meshes.map((x) => x.kind), nearMisses.length], [["bevel"], 0], `turned ${turn}`);
  }
});

test("a differential's ring meshes its pinion without a collision", SKIP, () => {
  const cage = rotationAbout([0, 1, 0], 90); // its shafts along x, its ring towards +x
  const pair = new ModelView(parts("ring-pinion", ["62821b", [0, 0, 0], cage], ["32269", [0, 0, 40]]));
  assert.deepEqual(collisionsOf(pair), []);
  const inside = (axis: Vec3, x: number, y: number, rotation: Mat3): [string, Vec3, Mat3] => ["6589", subVec([x, y, 0], mulVec(rotation, boreOf(getPart("6589").connectors)!.mid)), rotation];
  const sides = [-1, 1].map((s) => inside([s, 0, 0], 15 * s, 0, rotationAbout([0, 1, 0], -90 * s)));
  const planet = inside([0, 1, 0], 0, -15, rotationAbout([1, 0, 0], -90));
  const whole = new ModelView(parts("differential", ["62821b", [0, 0, 0], cage], ["32269", [0, 0, 40]], ...sides, planet));
  const { gears, unmodelled } = gearsOf(whole);
  assert.deepEqual([gears.length, unmodelled.length], [5, 0]);
  const { meshes, nearMisses } = findMeshes(gears);
  assert.deepEqual([meshes.map((m) => `${m.kind} ${m.a.part.id} ${m.b.part.id}`), nearMisses], [["bevel p0 p1", "bevel p2 p4", "bevel p3 p4"], []], "the ring meshes the pinion alone, the bevels inside the case each other");
  assert.ok(Math.abs(Math.abs(ratioOf(whole, ["p0", "p1"], [1, 0, 0], [0, 0, 1])) - 28 / 20) < 1e-9);
});

for (const [name, view, turned] of [
  ["32198 turned away", (): ModelView => crossed("6589", "32198", [0, 0, -27], [13, 0, 0], -90), ["32198"]],
  ["87407 turned away", (): ModelView => crossed("6589", "87407", [0, 0, -27], [10, 0, 0], -90), ["87407"]],
  ["two 6589 both turned away", (): ModelView => crossed("6589", "6589", [0, 0, 13], [13, 0, 0]), ["6589", "6589"]],
] as const) {
  test(`a bevel gear at its seat with its teeth turned away is an error that names it: ${name}`, SKIP, () => {
    const { meshes, nearMisses } = findMeshes(gearsOf(view()).gears);
    assert.deepEqual([meshes.length, nearMisses.length], [0, 1]);
    assert.deepEqual(nearMisses[0].away.map((g) => g.part.part), turned);
    const errors = findings(runChecks(view().json, { only: "kinematics" }), "error").filter((x) => x.code.startsWith("gear-"));
    assert.deepEqual(errors.map((x) => x.code), ["gear-facing"]);
    const named = nearMisses[0].away.map((g) => `${g.part.id} (${g.part.part})`).join(" and ");
    assert.ok(errors[0].message.includes(`the teeth of ${named} look away from the axis crossing`), errors[0].message);
  });
}

test("a gear whose teeth the catalog has not measured is refused with the command to run", () => {
  for (const id of ["6589", "4716"]) {
    const view = new ModelView(parts("unmeasured", [id, [0, 0, 0]]));
    const { teeth, type } = view.parts[0].catalog.gear!;
    view.parts[0].catalog = { ...view.parts[0].catalog, gear: { teeth, type } };
    assert.throws(() => gearsOf(view), new RegExp(`\\(${id}\\): the catalog does not hold this gear's measured teeth; run brickineer catalog build`));
  }
});

test("a bevel gear whose mesh shows no toothed face is left out of the meshes and reported as unmodelled", SKIP, () => {
  const json = parts("faceless", ["69761", [0, 0, 0]]);
  const { gears, unmodelled } = gearsOf(new ModelView(json));
  assert.deepEqual([gears.length, unmodelled.map((p) => p.part)], [0, ["69761"]]);
  assert.deepEqual(codes(runChecks(json, { only: "kinematics" }), "warning").filter((c) => c === "unmodelled"), ["unmodelled"]);
});

test("a gear whose tooth count the catalog lacks is reported as unmodelled", SKIP, () => {
  assert.equal(getPart("32072").gear!.teeth, null);
  const named = findings(runChecks(parts("knob", ["32072", [0, 0, 0]]), { only: "kinematics" }), "warning").filter((x) => x.code === "unmodelled");
  assert.deepEqual(named.map((x) => x.parts[0].part), ["32072"]);
});

test("bevel gears pushed 3 LDU into each other are a near miss and a collision", SKIP, () => {
  const view = seated("6589", "32198", 22, 12);
  const { meshes, nearMisses } = findMeshes(gearsOf(view).gears);
  assert.deepEqual([meshes.length, nearMisses.length], [0, 1]);
  assert.equal(nearMisses[0].expected, 25);
  assert.deepEqual(collisionsOf(view).map((x) => x.code), ["collision"]);
});

test("two gears whose shafts are to cross are told which of the two is off its seat, or how far the shafts pass each other", SKIP, () => {
  const off = (z: number, x: number, lift: number): string[] => {
    const s = new Sketch("crossing", { stepLimit: null });
    s.on("32269", [0, 0, z], "z");
    s.on("32269", [x, lift, 0], "x");
    return findings(check(f.built(s), "kinematics"), "error").filter((x) => x.code === "gear-distance").flatMap((x) => [x.message, x.fix]);
  };
  assert.deepEqual(off(1.5, 1.5, 0), []);
  assert.deepEqual(off(1.5, 1.65, 0), ["p1 (32269) stands 1.650 studs from where its shaft crosses that of p0 (32269), and meshes at 1.500", "Move p1 (32269) along its shaft to 1.500 studs from the crossing."]);
  assert.deepEqual(off(1.65, 1.5, 0), ["p0 (32269) stands 1.650 studs from where its shaft crosses that of p1 (32269), and meshes at 1.500", "Move p0 (32269) along its shaft to 1.500 studs from the crossing."]);
  assert.deepEqual(off(1.5, 1.5, 0.2), ["the shafts of gears p0 (32269) and p1 (32269) pass 0.200 studs beside each other, and have to cross", "Move one shaft by 0.200 studs, so that the two lines meet."]);
});

test("a bevel mesh exempts only its tooth contact, not an overlap elsewhere on the pair", () => {
  const view = seated("6589", "32198", 25, 15);
  const keep = builtZones(view)(view.parts[0], view.parts[1]);
  assert.equal(keep([12.9, 0, 2]), false, "the contact between the pitch cones is exempt");
  assert.equal(keep([0, 0, 2]), true, "the bore of the 12 tooth gear is not");
  assert.equal(keep([-12.9, 0, 2]), true, "the far side of the 12 tooth gear is not");
});

for (const spur of ["3647", "4019", "x187"]) {
  test(`spur ${spur} on the 3650a crown meshes at its pitch radius above the crown centre with no collision`, SKIP, () => {
    const r = (getPart(spur).gear!.teeth! * 20) / 16;
    for (const phase of [0, 0.5].map((q) => (q * 360) / getPart(spur).gear!.teeth!)) {
      const view = seated("3650a", spur, r, 30, phase);
      const { meshes } = findMeshes(gearsOf(view).gears);
      assert.deepEqual(meshes.map((x) => x.kind), ["crown"]);
      assert.deepEqual(collisionsOf(view), []);
    }
    const deep = seated("3650a", spur, r - 3, 30);
    assert.equal(findMeshes(gearsOf(deep).gears).nearMisses.length, 1);
    assert.deepEqual(collisionsOf(deep).map((x) => x.code), ["collision"]);
  });
}

test("a spur gear and a bevel gear on crossing axes do not mesh", () => {
  const { meshes, nearMisses } = findMeshes(gearsOf(crossed("4019", "32198", [0, 0, 15], [10, 0, 0])).gears);
  assert.deepEqual([meshes.length, nearMisses.length], [0, 0]);
});

// The gear `id` on a vertical axis `r` LDU from the turntable axis, level with the ring's tooth band, turned by `phase` degrees; the turntable turned by `ring` degrees.
function besideRing(r: number, phase = 0, id = "3647", ring = 0): ModelView {
  const rot = mulMat([1, 0, 0, 0, 0, -1, 0, 1, 0], rotationAbout([0, 0, 1], phase));
  return new ModelView(parts("ring", ["48452cx1", [0, 0, 0], rotationAbout([0, 1, 0], ring)], [id, subVec([r, -20.5, 0], mulVec(rot, boreOf(getPart(id).connectors)!.mid)), rot]));
}

test("the turntable's 56 tooth ring meshes an 8 tooth gear at 80 LDU with no collision in any tooth phase", SKIP, () => {
  for (const phase of [0, 11.25, 22.5, 33.75]) {
    const view = besideRing(80, phase);
    const { meshes, nearMisses } = findMeshes(gearsOf(view).gears);
    assert.deepEqual([meshes.length, nearMisses.length], [1, 0]);
    assert.deepEqual([meshes[0].a.teeth, meshes[0].b.teeth].sort((x, y) => x - y), [8, 56]);
    assert.deepEqual(collisionsOf(view), []);
  }
});

test("the turntable's ring and a pinion at the rule's distance never collide, at any angle of either", SKIP, () => {
  const eighths = [0, 1, 2, 3, 4, 5, 6, 7].map((n) => n / 8);
  const colliding = ["3647", "4019", "32269", "76019", "3649"].map((id) => {
    const z = getPart(id).gear!.teeth!;
    const views = eighths.flatMap((p) => eighths.map((r) => besideRing((56 + z) * 1.25, (p * 360) / z, id, (r * 360) / 56)));
    return [id, views.filter((view) => collisionsOf(view).length > 0).length];
  });
  assert.deepEqual(colliding, [["3647", 0], ["4019", 0], ["32269", 0], ["76019", 0], ["3649", 0]]);
});

test("a turntable set at an angle carries its upper holes and stays in mesh", SKIP, () => {
  const turntable = getPart("48452cx1");
  const upright: Mat3 = [1, 0, 0, 0, 0, -1, 0, 1, 0]; // the pinion's bore along y
  const pinion = { part: getPart("3647"), rotation: upright, position: subVec([80, -20.5, 0], mulVec(upright, boreOf(getPart("3647").connectors)!.mid)), color: 71 };
  const at = (degrees: number): Model => Model.fromPlacements("slewed", [{ text: "Turntable", items: [{ part: partBent(turntable, [0, degrees]), rotation: IDENTITY, position: [0, 0, 0], color: 71 }, pinion] }]);
  const lines = (m: Model): string[] => ["48452", "48168"].map((file) => toMpd(m).split("\n").find((l) => l.endsWith(` ${file}.dat`))!);
  const drawn = lines(at(0));
  for (const teeth of [0, 1, 7]) {
    const degrees = (teeth * 360) / 56;
    const m = at(degrees);
    const json = toModelJson(m);
    assert.deepEqual(json.parts[0].bend, [0, degrees]);
    const view = new ModelView(json);
    for (const [id, turn] of [["p0", IDENTITY], ["p0#48168", rotationAbout([0, 1, 0], degrees)]] as const) {
      const holes = view.part(id).catalog.connectors.filter((c) => c.type === "pin-hole");
      assert.ok(holes.length > 0, id);
      for (const c of holes) {
        const built = connectorOf(turntable, c.name);
        for (const [is, was] of [[c.mid, built.mid], [c.axis, built.axis]]) assert.ok(Math.hypot(...subVec(is, mulVec(turn, was))) < 1e-9, `${id} ${c.name} at ${degrees} degrees`);
      }
    }
    const { meshes, nearMisses } = findMeshes(gearsOf(view).gears);
    assert.deepEqual([meshes.length, nearMisses.length], [1, 0], `${teeth} teeth`);
    assert.deepEqual(collisionsOf(view), [], `${teeth} teeth`);
    const [base, top] = lines(m);
    assert.equal(base, drawn[0]);
    const turned = top.split(" ").slice(5, 14).map(Number);
    rotationAbout([0, 1, 0], degrees).forEach((v, i) => assert.ok(Math.abs(v - turned[i]) < 1e-6, `${top} at ${degrees} degrees`));
  }
  assert.throws(() => partBent(turntable, [10, 0]), /48452cx1 turns about its y axis alone/);
});

// A motor's 8 tooth gear on the turntable ring, 4 studs from its axis and level with its teeth, with a pin in a hole of the turntable's top body. The base is fixed to nothing. Short: on a 2L axle, with the turntable turned so that its top body faces away from the motor.
function ringTrain(short = false): { json: ModelJson; brick: string; motor: string; base: string; top: string; pin: string } {
  const s = new Sketch("ring-train");
  s.beam("3703", [-7, -0.5, 0], "+x", { label: "brick" });
  s.brick("58120c01", [-4, -5.5], 0, { label: "motor" });
  s.on(short ? "32062" : "3705", [-3, 1.5, short ? 0.5 : 1.5], "z");
  s.on("3647", [-3, 1.5, short ? 0.5 : 1], "z");
  const turntable = s.on("48452cx1", [-7, 1.5, short ? 0.5 - 1.025 : 1 + 1.025], "x", { up: short ? "+z" : "-z", front: short ? "+y" : "-y", label: "turntable" });
  s.on("2780", turntable.hole("hole7", 0.5), "+x", { label: "pin" });
  const m = f.built(s);
  const [brick, motor, base, pin] = ["brick", "motor", "turntable", "pin"].map((l) => f.labelled(m, l).key);
  return { json: toModelJson(m), brick, motor, base, top: `${base}#48168`, pin };
}

test("a motor's 8 tooth gear on the turntable ring turns the top body 7:1, carrying what is pinned to it", SKIP, () => {
  const { json, base, top, pin } = ringTrain();
  const r = runChecks(json, { only: "kinematics" });
  assert.deepEqual(codes(r, "warning"), []);
  const k = motionIn(r);
  assert.deepEqual(k.meshes.map((x) => x.teeth), [[8, 56]]);
  const ring = shaftOf(k.trains[0], top);
  assert.ok(Math.abs(ring.ratio - 7) < 1e-6, `ratio ${ring.ratio}`);
  assert.deepEqual([...ring.parts, ...ring.carries], [top, pin]);
  assert.ok(k.trains[0].shafts.every((o) => !o.parts.includes(base) && !o.carries.includes(base)));
  assert.notEqual(bodyOf(k, base), bodyOf(k, top));
  const indexOf = bodyIndex(json);
  const [motion] = motionOf(json, indexOf, []);
  assert.deepEqual(motion.bodies[slowest(motion)].parts, [indexOf.get(top), indexOf.get(pin)]);
});

// The body of a train's slowest shaft.
const slowest = (t: MotionTrain): number => t.shafts.reduce((a, b) => (b.ratio > a.ratio ? b : a)).body;

// Each part's and each body's id to an instance index, as the viewer keys them.
const bodyIndex = (json: ModelJson): Map<string, number> => new Map(new ModelView(json).parts.map((p, i) => [p.id, i]));

// The short ring train with its turntable axis vertical, standing on the turntable's top body or on the motor.
function standingRing(on: "turntable" | "motor"): ReturnType<typeof ringTrain> {
  const r = ringTrain(true);
  const turn = rotationAbout([1, 0, 0], on === "turntable" ? 90 : -90);
  r.json.parts = r.json.parts.map((p) => ({ ...p, rotation: mulMat(turn, p.rotation), position: mulVec(turn, p.position) }));
  r.json.joints = r.json.joints.map((j) => ({ ...j, point: mulVec(turn, j.point), axis: mulVec(turn, j.axis) }));
  return r;
}

const isIdentity = (m: Matrix4): boolean => m.elements.every((v, k) => Math.abs(v - new Matrix4().elements[k]) < 1e-9);

test("the viewer keeps the turntable still when it stands on the table, and turns the motor's side against it", SKIP, () => {
  const { json, motor, base, top, pin } = standingRing("turntable");
  assert.deepEqual(tableParts(new ModelView(json)).map((p) => p.id), [top]);
  const indexOf = bodyIndex(json);
  const [t] = motionOf(json, indexOf, []);
  assert.notEqual(t.ground, null);
  const { parts, turn } = t.bodies[t.ground!];
  const ring = turn!;
  assert.deepEqual(parts, [indexOf.get(top), indexOf.get(pin)]);
  assert.ok(t.bodies.every((b) => !b.parts.includes(indexOf.get(base)!)), "the base does not turn with the ring");
  const { moved, rest } = trainPose(t, 30 / ring.per);
  assert.ok(isIdentity(moved[t.ground!].matrix));
  const expected = new Matrix4().makeTranslation(...ring.point).multiply(new Matrix4().makeRotationAxis(new Vector3(...ring.axis), (-30 * Math.PI) / 180)).multiply(new Matrix4().makeTranslation(...(ring.point.map((v) => -v) as Vec3)));
  assert.ok(rest.elements.every((v, k) => Math.abs(v - expected.elements[k]) < 1e-9));
  const at = new Vector3(...json.parts.find((p) => p.id === motor)!.position);
  assert.ok(at.clone().applyMatrix4(rest).distanceTo(at) > 10);
});

test("the viewer keeps the motor's side still when it stands on the table", SKIP, () => {
  const { json, motor } = standingRing("motor");
  assert.deepEqual(tableParts(new ModelView(json)).map((p) => p.id), [motor]);
  const [t] = motionOf(json, bodyIndex(json), []);
  assert.equal(t.ground, null);
  const ring = t.bodies[slowest(t)].turn!;
  const { moved, rest } = trainPose(t, 30 / ring.per);
  assert.ok(isIdentity(rest));
  const turned = new Matrix4().makeTranslation(...ring.point).multiply(new Matrix4().makeRotationAxis(new Vector3(...ring.axis), (30 * Math.PI) / 180)).multiply(new Matrix4().makeTranslation(...(ring.point.map((v) => -v) as Vec3)));
  assert.ok(moved[slowest(t)].matrix.elements.every((v, k) => Math.abs(v - turned.elements[k]) < 1e-9));
});

test("in the viewer a strand and its hung part follow the body carrying the strand's start, and stay with the still parts otherwise", SKIP, () => {
  const { json, motor, pin } = standingRing("motor");
  json.parts.push({ id: "weight", part: "3700", color: 4, rotation: IDENTITY, position: [0, -200, 0] });
  json.connections.push({ a: { part: "weight", connector: "hole0" }, b: { part: pin, connector: "end1" }, relation: "hung" });
  const indexOf = bodyIndex(json);
  const strands = [pin, motor].map((id) => ({ colour: 0, points: [], start: indexOf.get(id)! }));
  const [t] = motionOf(json, indexOf, strands);
  const ring = t.bodies[slowest(t)];
  assert.deepEqual(t.bodies.map((b) => b.strands), t.bodies.map((b) => (b === ring ? [0] : [])));
  assert.ok([pin, "weight"].every((id) => ring.parts.includes(indexOf.get(id)!)), "both go with the ring");
  assert.deepEqual(t.reels, []);
});

test("the motion sweep turns the turntable's top body into the motor and the pin it carries into the brick", SKIP, () => {
  const { json, brick, motor, top, pin } = ringTrain();
  const hit = sweepHits(runChecks(json, { only: "kinematics" }));
  assert.deepEqual(hit.map((x) => x.parts.map((p) => p.id).sort()), [[top, motor].sort(), [pin, brick].sort()]);
});

test("a turntable is one part in the BOM and two bodies in the checks, each holding its own connectors", SKIP, () => {
  const s = new Sketch("bodies");
  const drawn = s.on("48452cx1", [0, 0, 0], "x", { up: "+y", front: "+z", label: "turntable" });
  for (const h of ["hole0", "hole3"]) s.on("2780", drawn.hole(h, -0.5), "x");
  const m = f.built(s);
  const turntable = f.labelled(m, "turntable");
  const json = toModelJson(m);
  const view = new ModelView(json);
  assert.deepEqual(view.parts.filter((p) => p.record === turntable.key).map((p) => [p.id, piecesOf(p.catalog).map((x) => x.file)]), [[turntable.key, ["48452"]], [`${turntable.key}#48168`, ["48168"]]]);
  assert.deepEqual(view.connections.map((c) => [c.a.part, c.b.part].find((id) => id.startsWith(turntable.key))), [`${turntable.key}#48168`, turntable.key]);
  assert.deepEqual(view.joins.map((c) => [c.a, c.b]), [[{ part: turntable.key, connector: "cyl0" }, { part: `${turntable.key}#48168`, connector: "cyl1" }]]);
  assert.equal(view.part(`${turntable.key}#48168`).catalog.gear?.teeth, 56);
  assert.equal(view.part(turntable.key).catalog.gear, undefined);
  const r = runChecks(json);
  assert.equal(data<{ bom: { part: string; needed: number }[] }>(r, "inventory").bom.find((l) => l.part === "48452cx1")!.needed, 1);
  assert.deepEqual(codes(r).filter((c) => c === "floating" || c === "collision"), []);
});

test("the two bodies of a turntable have their own centres of mass", SKIP, () => {
  const [base, top] = new ModelView(parts("masses", ["48452cx1", [0, 0, 0]])).parts.map((p) => massOf(p.catalog));
  assert.notDeepEqual(base.centre, top.centre);
  assert.ok(Math.abs(base.centre[1] - top.centre[1]) > 10, `${base.centre} ${top.centre}`);
});

test("the bodies of a part share its catalog mass by their solids, in the checks as in the playable copy", SKIP, () => {
  const part = getPart("61927c01");
  assert.equal(part.mass, undefined);
  const bodies = (): PartView[] => new ModelView(parts("masses", ["61927c01", [0, 0, 0]])).parts;
  const byVolume = bodies().map((p) => massOf(p.catalog).grams);
  try {
    part.mass = { grams: 30, source: "test" };
    const own = bodies().map((p) => massOf(p.catalog));
    assert.deepEqual(own.map((m) => m.source), ["catalog", "catalog"]);
    near(own[0].grams + own[1].grams, 30, 1e-9);
    near(own[0].grams / own[1].grams, byVolume[0] / byVolume[1], 1e-9);
    assert.deepEqual(bodies().map((p) => massOf(drawnAt(p).own).grams), own.map((m) => m.grams));
  } finally {
    delete part.mass;
  }
});

test("an actuator is one part in the BOM and two bodies in the checks, joined by a slide", SKIP, () => {
  const s = new Sketch("actuator");
  const drawn = s.on("61927c01", [0, 0, 0], "z", { extension: 40, label: "actuator" });
  for (const h of ["hole1", "hole0"]) s.on("2780", drawn.hole(h, -0.5), "x");
  const m = f.built(s);
  const actuator = f.labelled(m, "actuator");
  const json = toModelJson(m);
  const view = new ModelView(json);
  const rod = `${actuator.key}#62274c01`;
  assert.deepEqual(view.parts.filter((p) => p.record === actuator.key).map((p) => p.id), [actuator.key, rod]);
  assert.deepEqual(piecesOf(view.part(rod).catalog).map((x) => [x.file, x.position[2]]), [["62274c01", 210]]);
  assert.deepEqual(view.connections.map((c) => [c.b.part, c.b.connector]), [[actuator.key, "hole1"], [rod, "hole0"]]);
  assert.deepEqual(view.joins.map((c) => [c.a, c.b, view.jointOf(c)]), [[{ part: actuator.key, connector: "cyl1" }, { part: rod, connector: "cyl2" }, "slide"]]);
  assert.equal(view.part(actuator.key).catalog.actuator?.input, "axlehole0");
  assert.equal(view.part(rod).catalog.actuator, undefined);
  const r = runChecks(json);
  assert.equal(data<{ bom: { part: string; needed: number }[] }>(r, "inventory").bom.find((l) => l.part === "61927c01")!.needed, 1);
  assert.deepEqual(codes(r).filter((c) => c === "floating" || c === "collision"), []);
});

// An XL-motor facing the front and an axle in its output, on the line through the origin. The axle ends at z 3.
function outputAxle(s: Sketch): void {
  s.on("58121c01", [0, 0, -0.5], "z", { up: "+y", front: "+z", label: "motor" });
  s.on("3705", [0, 0, 1], "z", { label: "near" });
}

test("a shock absorber is two bodies in the checks, joined by a slide, at rest unless it states an extension", SKIP, () => {
  const shock = (options: { extension?: number }): ModelJson => toModelJson(Model.fromPlacements("shock", [{ text: "x", items: [{ part: partFor("731c05", options), color: 71, rotation: IDENTITY, position: [0, 0, 0] }] }]));
  const view = new ModelView(shock({}));
  assert.deepEqual([view.json.parts[0].extension, view.parts.map((p) => p.id), view.joins.map((c) => view.jointOf(c))], [15, ["p0", "p0#4254"], ["slide"]]);
  const pressed = new ModelView(shock({ extension: 5 }));
  assert.deepEqual([view, pressed].map((v) => v.part("p0#4254").catalog.connectors[0].mid[1]), [110, 100]);
  assert.deepEqual(codes(runChecks(view.json)), []);
  const alone = runChecks(view.json, { only: "kinematics" });
  assert.deepEqual(codes(alone, "warning"), []);
  assert.deepEqual(motionIn(alone).joints.map((j) => [j.kind, j.bodies]), [["cylindrical", ["p0", "p0#4254"]]], "the motion check moves it");
});

test("a motor on an actuator's input reports the extension speed", SKIP, () => {
  const { m, actuator, axle } = f.actuatorArm({ drive: "58121c01" });
  const [train] = motionIn(check(m, "kinematics")).trains;
  assert.equal(train.actuators.length, 1);
  assert.equal(train.actuators[0].part, actuator.key);
  near(train.actuators[0].mmPerSecond, ((220 / 60) * 100 * 0.4) / 27, 1e-6, "mm/s");
  near(train.actuators[0].mmPerSecond, 5.432, 1e-3, "mm/s");
  near(train.actuators[0].secondsPerStroke, 7.364, 1e-3, "s");
  assert.ok(train.shafts.every((o) => !o.parts.includes(actuator.key) && !o.carries.includes(actuator.key)));
  assert.ok(train.shafts.find((o) => o.terminal)!.parts.includes(axle!.key));
  assert.ok(train.moves.includes(`${actuator.key}#62274c01`), train.moves.join(" "));
  // A housing that nothing holds turns along with the input, and the rod stays where it is.
  const s = new Sketch("actuator-drive");
  outputAxle(s);
  s.on("61927c01", [0, 0, 2.5], "z", { up: "+y", front: "-z", extension: 0, label: "actuator" });
  assert.deepEqual(motionIn(check(f.built(s), "kinematics")).trains[0].actuators, []);
});

// An XL-motor, an axle in its output, a straight universal joint on that axle and an axle in the joint's far yoke, with what `more` draws.
function universalTrain(more: (s: Sketch) => void): { m: Model; motor: Placed; joint: Placed; far: Placed } {
  const s = new Sketch("joint");
  outputAxle(s);
  s.on("9244c01", [0, 0, 4], "-z", { label: "joint" });
  s.on("3705", [0, 0, 7], "z", { label: "far" });
  more(s);
  const m = f.built(s);
  return { m, motor: f.labelled(m, "motor"), joint: f.labelled(m, "joint"), far: f.labelled(m, "far") };
}

test("a straight universal joint couples two shafts 1:1 and no longer warns", SKIP, () => {
  const { m, joint, far } = universalTrain((s) => s.beam("32278", [-7, 0, 8.5], "+x"));
  const r = check(m, "kinematics");
  const k = motionIn(r);
  assert.notEqual(bodyOf(k, joint.key), bodyOf(k, `${joint.key}#3712`));
  assert.deepEqual(k.joints.filter((j) => j.kind === "universal").map((j) => j.bodies), [[bodyOf(k, joint.key), bodyOf(k, `${joint.key}#3712`)]]);
  const output = shaftOf(k.trains[0], far.key);
  assert.deepEqual(output.parts, [`${joint.key}#3712`, far.key]);
  assert.ok(Math.abs(output.ratio - 1) < 1e-6, `ratio ${output.ratio}`);
  assert.equal(output.direction, "same");
  assert.deepEqual(codes(r, "warning").filter((c) => c === "unmodelled"), []);
  // Nothing but the shaft holds the motor. Held to the liftarm, it would make a straight shaft one body.
  assert.deepEqual(codes(r), ["loose-drive"]);
});

test("a universal joint whose far yoke a frame holds off its line locks the train, naming the joint", SKIP, () => {
  // A liftarm on the far axle, held by an axle in one of the motor's face holes beside its output.
  const { m, joint, motor } = universalTrain((s) => {
    s.beam("60483", [0, 0, 6.5], "+x");
    s.on("3707", [1, 0, 3], "z");
  });
  const locked = findings(check(m, "kinematics"), "error").filter((x) => x.code === "locked");
  assert.equal(locked.length, 1);
  for (const p of [motor, joint]) assert.ok(locked[0].message.includes(`${p.key} (${p.part.id})`), locked[0].message);
});

test("a universal joint turns a yoke its body holds by nothing else: an empty far yoke, and a free shaft between two joints, with and without a motor", SKIP, () => {
  const yoke = new Sketch("yoke");
  outputAxle(yoke);
  yoke.on("9244c01", [0, 0, 4], "z");
  assert.deepEqual(codes(check(f.built(yoke), "kinematics")), []);
  for (const driven of [true, false]) {
    const { m, middle } = cardan(driven);
    const r = check(m, "kinematics");
    assert.deepEqual(codes(r), driven ? ["loose-drive"] : [], `driven ${driven}`); // nothing but the shaft holds the motor
    const k = motionIn(r);
    const own = bodyOf(k, middle.key);
    const yokes = k.joints.filter((j) => j.bodies.includes(own)).flatMap((j) => j.bodies.filter((b) => b !== own));
    assert.equal(yokes.length, 2, `driven ${driven}: the middle shaft is held by its two yokes alone`);
    assert.ok(yokes.every((y) => k.joints.some((j) => j.kind === "universal" && j.bodies.includes(y))), `driven ${driven}: and turns between the joints`);
    assert.equal(k.trains.some((t) => t.shafts.some((o) => o.parts.includes(middle.key))), driven);
  }
});

test("a gripper shaft through a universal joint in the elbow, and the racks it drives, are no collision", SKIP, () => {
  const r = check(elbowGripper());
  assert.deepEqual(findings(r, "error").map((x) => x.message), []);
});

// A shaft from an XL-motor, or from a liftarm's round hole, through a universal joint, a free middle axle and a second joint to an axle in a liftarm's round hole, as a drive shaft or a steering column runs.
function cardan(driven: boolean): { m: Model; middle: Placed } {
  const s = new Sketch("cardan");
  if (driven) outputAxle(s);
  else {
    s.beam("32278", [-7, 0, 0], "+x");
    s.on("3705", [0, 0, 1], "z");
  }
  for (const z of [4, 10]) s.on("9244c01", [0, 0, z], "z");
  s.on("3705", [0, 0, 7], "z", { label: "middle" });
  s.on("3705", [0, 0, 13], "z");
  s.beam("32278", [-7, 0, 14], "+x");
  const m = f.built(s);
  return { m, middle: f.labelled(m, "middle") };
}

test("a frame, an arm and an actuator between them stay movable against each other", SKIP, () => {
  const { m, ground, arm, actuator } = f.actuatorArm({ drive: "58121c01" });
  const r = check(m);
  const k = motionIn(r);
  const ids = [ground.key, arm.key, actuator.key, `${actuator.key}#62274c01`].map((id) => bodyOf(k, id));
  assert.equal(new Set(ids).size, 4, `bodies ${ids}`);
  assert.deepEqual(k.joints.filter((j) => j.kind === "prismatic" && ids.includes(j.bodies[0])).map((j) => j.bodies), [[ids[2], ids[3]]]);
  const still = motionIn(check(f.actuatorArm().m, "kinematics"));
  assert.equal(still.bodies.length, 1, "nothing in its input: the actuator keeps its extension and holds the arm");
  assert.deepEqual(codes(r), []);
});

// The poses of the one motor of a model, with the model as the checks see it.
function posesOf(json: ModelJson): { view: ModelView; at: number[]; pose: (id: string, k: number) => ReturnType<typeof movedBy> } {
  const view = new ModelView(json);
  const { drivers, analysis: { mech } } = solveMotion(view);
  assert.equal(drivers.length, 1);
  const [{ at, states }] = drivers[0].runs;
  const base = mech.bodyOf(drivers[0].id);
  return { view, at, pose: (id, k) => movedBy(view.part(id), against(states[k].moves[base], states[k].moves[mech.bodyOf(id)])) };
}

// How far a point stands off a line, LDU.
const offLine = (p: Vec3, point: Vec3, axis: Vec3): number => Math.hypot(...cross(subVec(p, point), axis));

test("two equal actuators side by side drive one arm", SKIP, () => {
  const alike = f.actuatorArm({ drive: "58121c01", second: "alike" });
  const r = check(alike.m);
  const [train] = motionIn(r).trains;
  assert.deepEqual(train.actuators.map((a) => a.part).sort(), [alike.actuator.key, alike.second!.key].sort());
  for (const { stroke } of train.actuators) for (const [k, end] of stroke.entries()) near(end, 100 * k, 0.01, "extension");
  assert.ok(train.moves.includes(alike.arm.key));
  assert.deepEqual(codes(r), []);
});

test("two actuators whose inputs turn opposite ways are locked, and both are named", SKIP, () => {
  const { m, actuator, second, motor } = f.actuatorArm({ drive: "58121c01", second: "opposite" });
  const r = check(m);
  assert.deepEqual(codes(r), ["locked"]);
  const [{ message, parts: named }] = findings(r, "error");
  for (const a of [actuator, second!]) assert.ok(message.includes(a.key), message);
  assert.deepEqual(named.slice(0, 2).map((p) => p.id).sort(), [actuator.key, second!.key].sort(), "the actuators first");
  assert.ok(named.some((p) => p.id === motor!.key), message);
});

test("an actuator on the arm that the motor does not drive locks the one it does, for a motor and a servo", SKIP, () => {
  for (const drive of ["58121c01", "99498c01"] as const) {
    const { m, actuator, second, motor } = f.actuatorArm({ drive, second: "idle" });
    const r = check(m, "kinematics");
    assert.deepEqual(codes(r), ["locked"], drive);
    const named = findings(r, "error")[0].parts.map((p) => p.id);
    assert.ok(named.includes(motor!.key) && named.includes(actuator.key) && !named.includes(second!.key), `${drive}: ${named}`);
  }
});

test("a gear turning in a bearing on a housing rides on it: at every pose it turns about the moved housing's input", SKIP, () => {
  const { m, second } = f.actuatorArm({ drive: "58121c01", second: "alike" });
  const { view, at, pose } = posesOf(toModelJson(m));
  const hole = connectorOf(getPart("61927c01"), "axlehole0");
  const input = (k: number): { point: Vec3; axis: Vec3 } => {
    const housing = pose(second!.key, k);
    return { point: worldPoint(housing, hole.mid), axis: mulVec(housing.rotation, hole.axis) };
  };
  const built = at.indexOf(0);
  const seat = view.connections.find((c) => [c.a, c.b].some((e) => e.part === second!.key && e.connector === "axlehole0"))!;
  const axle = view.part(seat.a.part === second!.key ? seat.b.part : seat.a.part);
  for (const k of at.keys()) {
    const { point, axis } = input(k);
    const placed = pose(axle.id, k);
    assert.ok(Math.hypot(...cross(mulVec(placed.rotation, connectorOf(axle.catalog, "axle0").axis), axis)) < 1e-4, `${at[k]}: the axle stays along the moved input`);
    near(offLine(placed.position, point, axis), 0, 1e-2, "the axle stays on the moved input's line");
  }
  assert.ok(Math.max(...[...at.keys()].map((k) => Math.hypot(...subVec(input(k).point, input(built).point)))) > 1, "the housing moves");
});

test("what is hinged on the arm swings with it", SKIP, () => {
  const { m, arm, hinged } = f.actuatorArm({ drive: "58121c01", hinged: true });
  const r = check(m);
  const [train] = motionIn(r).trains;
  assert.ok(train.shafts.every((o) => !o.parts.includes(hinged!.key) && !o.carries.includes(hinged!.key)));
  const { at, pose } = posesOf(toModelJson(m));
  const own = pose(arm.key, at.indexOf(0));
  for (const k of at.keys()) {
    const move = against({ rotation: own.rotation, shift: own.position }, { rotation: IDENTITY, shift: [0, 0, 0] });
    const [a, h] = [pose(arm.key, k), pose(hinged!.key, k)];
    const seen = against({ rotation: a.rotation, shift: a.position }, { rotation: h.rotation, shift: h.position });
    const before = movePoint(move, hinged!.position);
    assert.ok(Math.hypot(...subVec(seen.shift, before)) < 1e-2, `${at[k]}: ${seen.shift}, not ${before}`);
  }
  assert.deepEqual(codes(r), []);
});

test("an obstacle the arm reaches only near full extension is a sweep collision that names the motor's position", SKIP, () => {
  const { m, arm } = f.actuatorArm({ drive: "58121c01", obstacle: true });
  const r = check(m);
  const brick = f.labelled(m, "obstacle").key;
  assert.deepEqual(codes(r).filter((c) => c === "collision"), []);
  const swept = findings(r, "error").filter((x) => x.code === "sweep-collision");
  assert.equal(swept.length, 1);
  assert.deepEqual(swept[0].parts.map((p) => p.id).sort(), [arm.key, brick].sort());
  near(Number(/ is at (-?[\d.]+) degrees$/.exec(swept[0].message)![1]), -4246, 60, swept[0].message);
});

test("the far half of a universal joint turns about the cross's centre to follow the tilting input", SKIP, () => {
  const { m, actuator, joint } = f.actuatorArm({ drive: "58121c01" });
  const json = toModelJson(m);
  const r = runChecks(json);
  const { view, at, pose } = posesOf(json);
  const far = view.part(`${joint!.key}#62520`);
  const input0 = worldPoint(actuator, connectorOf(actuator.part, "axlehole0").mid);
  const [yoke, hole] = [connectorOf(far.catalog, "axlehole1"), connectorOf(actuator.part, "axlehole0")];
  let tilted = 0;
  for (const k of at.keys()) {
    const turned = pose(far.id, k);
    const [point, axis] = [worldPoint(turned, yoke.mid), mulVec(turned.rotation, yoke.axis)];
    const input = worldPoint(pose(actuator.key, k), hole.mid);
    near(offLine(pose(joint!.key, k).position, point, axis), 0, 1e-2, "the cross's centre");
    near(offLine(input, point, axis), 0, 1e-2, "the input");
    tilted = Math.max(tilted, Math.hypot(...subVec(input, input0)));
  }
  assert.ok(tilted > 1);
  assert.deepEqual(findings(r, "error").filter((x) => x.parts.some((p) => p.id === joint!.key) && x.parts.some((p) => p.id === far.id)), []);
});

test("a drive axle held short of the depth rule over the stroke is a warning, and one that leaves the input an error", SKIP, () => {
  const { m, actuator, axle } = f.actuatorArm({ drive: "58121c01", seat: 0.75 });
  const json = toModelJson(m);
  const r = runChecks(json, { only: "kinematics" });
  assert.deepEqual(codes(r).filter((c) => c === "fit-slips"), []);
  const slips = findings(r, "warning").filter((x) => x.code === "fit-slips");
  const [input] = slips.filter((x) => x.parts[0].id === axle!.key && x.parts[1].id === actuator.key);
  const held = Number(/holds only ([\d.]+) of 15\.0 LDU in /.exec(input.message)![1]);
  assert.ok(held < 15 && held > 0, input.message);
  // An axle 1 LDU deep is joined to nothing, so the connection is stated.
  const out = f.actuatorArm({ drive: "58121c01", seat: 0.05 });
  const barely = toModelJson(out.m);
  barely.connections.push({ a: { part: out.axle!.key, connector: "axle0" }, b: { part: out.actuator.key, connector: "axlehole0" }, relation: "mate" });
  const leaves = findings(runChecks(barely, { only: "kinematics" }), "error").filter((x) => x.code === "fit-slips");
  assert.deepEqual(leaves.map((x) => x.message.replace(/ when .*/, "")), [`the axle ${out.axle!.key} (${out.axle!.part.id}) leaves ${out.actuator.key} (61927c01)`]);
});

test("a servo on the input moves the actuators only as far as its travel turns the screw", SKIP, () => {
  const { m, extension } = f.actuatorArm({ drive: "99498c01" });
  const r = check(m);
  const [{ actuators: [{ stroke }] }] = motionIn(r).trains;
  const reach = (90 / 360) * (100 / 27);
  near(stroke[0], extension - reach, 0.01);
  near(stroke[1], extension + reach, 0.01);
  assert.deepEqual(codes(r), []);
});

test("an 8 tooth gear drives the 60 tooth turntable at 85 LDU", SKIP, () => {
  for (const phase of [0, 11.25, 22.5, 33.75]) {
    const rot = mulMat([1, 0, 0, 0, 0, -1, 0, 1, 0], rotationAbout([0, 0, 1], phase)); // the pinion's bore along y
    const view = new ModelView(parts("ring60", ["18938", [0, 0, 0]], ["3647", subVec([85, 0, 0], mulVec(rot, boreOf(getPart("3647").connectors)!.mid)), rot]));
    const { gears, unmodelled } = gearsOf(view);
    const { meshes, nearMisses } = findMeshes(gears);
    assert.deepEqual([unmodelled.length, meshes.map((m) => [m.kind, m.a.teeth, m.b.teeth]), nearMisses.length], [0, [["spur", 60, 8]], 0]);
    assert.ok(Math.abs(Math.abs(ratioOf(view, [meshes[0].a.part.id, meshes[0].b.part.id], meshes[0].a.line.axis, meshes[0].b.line.axis)) - 60 / 8) < 1e-9);
    assert.deepEqual(collisionsOf(view), [], `at ${phase} degrees`);
  }
});

test("an 8 tooth gear 4 LDU too far from the turntable ring is a near miss", () => {
  const { meshes, nearMisses } = findMeshes(gearsOf(besideRing(84)).gears);
  assert.deepEqual([meshes.length, nearMisses.length], [0, 1]);
  assert.equal(nearMisses[0].expected, 80);
});

test("a worm stands from its wheel as the gear its own thread is sized like: 12 teeth for the short worm, 8 for the long ones", SKIP, () => {
  for (const [worm, spacedAs] of [["27938", 12], ["4716", 8], ["32905", 8]] as const) for (const wheel of ["3647", "32270", "32269", "x187", "3649", "32498"]) {
    const z = getPart(wheel).gear!.teeth!;
    for (const phase of [0, 0.25, 0.5, 0.75].map((q) => (q * 360) / z)) {
      const view = crossed(worm, wheel, [0, 0, 0], [0, (z + spacedAs) * 1.25, 0], 90, phase);
      const { meshes, nearMisses } = findMeshes(gearsOf(view).gears);
      assert.deepEqual([meshes.map((x) => x.kind), nearMisses.length], [["worm"], 0], `${worm} on ${wheel}`);
      assert.deepEqual(collisionsOf(view), [], `${worm} on ${wheel} at ${phase} degrees`);
    }
  }
  const { meshes, nearMisses } = findMeshes(gearsOf(crossed("27938", "32269", [0, 0, 0], [0, 35, 0])).gears);
  assert.deepEqual([meshes.length, nearMisses.map((x) => x.expected)], [0, [40]]);
});

// Two gears on parallel axes, gear b `x` and `y` LDU from gear a.
const sideBySide = (a: string, b: string, x: number, y = 0): Report => runChecks(parts("side-by-side", [a, [0, 0, 0]], [b, [x, y, 0]]), { only: "kinematics" });

test("a spur pair up to 1.6 LDU wide is a mesh with a warning, wider or over 1 LDU tight an error", SKIP, () => {
  const verdict = (r: Report): [number, string[]] => [motionIn(r).meshes.length, [...codes(r), ...codes(r, "warning")].filter((c) => c === "gear-distance" || c === "wide-mesh")];
  for (const [a, b, x, y] of [["4019", "4019", 40, 10], ["4019", "x187", 40, 32], ["32269", "x187", 40, 40]] as const) {
    const r = sideBySide(a, b, x, y);
    assert.deepEqual(verdict(r), [1, ["wide-mesh"]], `${a} and ${b}`);
    const [wide] = findings(r, "warning").filter((c) => c.code === "wide-mesh");
    const rule = (getPart(a).gear!.teeth! + getPart(b).gear!.teeth!) * 1.25;
    assert.ok(wide.message.includes(`${(Math.hypot(x, y) - rule).toFixed(2)} LDU`), wide.message);
  }
  assert.deepEqual(verdict(sideBySide("4019", "4019", 40.9)), [1, []]);
  for (const x of [41.7, 38.9]) assert.deepEqual(verdict(sideBySide("4019", "4019", x)), [0, ["gear-distance"]], `${x}`);
});

test("a pair at exactly the tolerance meshes without a finding at every height", SKIP, () => {
  // The gear findings of two gears, the second `up` studs above the first on the same or a crossing line, with the number of meshes.
  const verdict = (first: string, y: number, second: string, up: number, axes: ["z", "z" | "x"] | ["+y", "-x"] = ["z", "z"], side = 0): string => {
    const s = new Sketch("pair");
    s.on(first, [2, y, 0.5], axes[0]);
    s.on(second, [2 + side, y + up, 0.5], axes[1]);
    s.step("");
    const r = check(s.build(), "kinematics");
    return [motionIn(r).meshes.length, ...[...codes(r), ...codes(r, "warning")].filter((c) => /^(gear|wide)-/.test(c))].join(" ");
  };
  for (let level = 0; level < 60; level += 1) for (const way of [1, -1]) {
    const y = 0.4 * level + 0.7;
    assert.equal(verdict("3647", y, "32270", way * 1.2), "1", `8 and 12 teeth, 3 plates, at ${y}`);
    assert.equal(verdict("32269", y, "x187", way * 2.8), "1", `20 and 24 teeth, 7 plates, at ${y}`);
    assert.equal(verdict("32270", y, "4716", way * 1.2, ["z", "x"]), "1", `a worm 3 plates from 12 teeth, at ${y}`);
  }
  for (let level = 0; level < 60; level += 1) {
    const y = 0.4 * level + 0.7;
    assert.equal(verdict("6589", y, "32198", -1.2, ["+y", "-x"], 0.75), "1", `a bevel gear 3 plates from the crossing, 1.25 by the rule, at ${y}`);
  }
  assert.deepEqual([verdict("3647", 0.7, "32270", 1.1999), verdict("32269", 0.7, "x187", 2.8001), verdict("32270", 0.7, "4716", 1.1999, ["z", "x"]), verdict("6589", 0.7, "32198", -1.1999, ["+y", "-x"], 0.75)], ["0 gear-distance", "1 wide-mesh", "0 gear-distance", "0 gear-distance"], "a hair over");
});

test("a worm draws its wheel's teeth by one tooth a turn, against the axis it turns right-handed about", () => {
  const view = crossed("4716", "x187", [0, 0, 0], [0, 40, 0]);
  const { meshes } = findMeshes(gearsOf(view).gears);
  assert.equal(meshes.length, 1);
  // The wheel lies below the worm, so its teeth at the thread move towards -z where it turns right-handed about +x.
  assert.ok(Math.abs(ratioOf(view, [meshes[0].a.part.id, meshes[0].b.part.id], [0, 0, 1], [1, 0, 0]) - 1 / 24) < 1e-9);
});

test("little stock left is one line, the scarcest first, and a kind of which two are owned is not in it", () => {
  const stock = (counts: Record<string, number>): Report =>
    runChecks(parts("stock", ...Object.entries(counts).flatMap(([id, n], row) => Array.from({ length: n }, (_, i): [string, Vec3] => [id, [60 * i, 0, 100 * row]]))), { only: "inventory" });
  const low = (r: Report): Finding[] => findings(r, "info").filter((x) => x.code === "stock-low");
  assert.deepEqual(["3649", "3647", "32269", "4716", "4019", "76019", "6589"].map((id) => partLimit(getPart(id)).limit), [7, 7, 3, 4, 6, 2, 5], "what the fixture may use");

  // 3 of the 4 worms are used, 4 of the 6 gears 4019, both gears 76019, and one more 6589 than there is.
  const r = stock({ "3647": 6, "4716": 2, "32905": 1, "32269": 3, "3649": 7, "4019": 4, "76019": 2, "6589": 6 });
  assert.deepEqual(low(r), [{
    severity: "info", code: "stock-low", message: "little is left of 4 kinds of part: 3649 0 of 7, 32269 0 of 3, 3647 1 of 7, 32905 1 of 4",
    parts: [], fix: "Plan further parts from kinds of which more are left.",
  }]);
  const left = data<{ bom: { part: string; left: number }[] }>(r, "inventory").bom;
  assert.deepEqual(left.map((l) => [l.part, l.left]), [["32269", 0], ["32905", 1], ["3647", 1], ["3649", 0], ["4019", 2], ["6589", 0], ["76019", 0]]);
  assert.match(low(stock({ "3649": 7 }))[0].message, /^little is left of 1 kind of part: 3649 0 of 7$/);
  assert.deepEqual(low(stock({ "3649": 5 })), []);

  const [many] = low(stock(Object.fromEntries(["32034", "63869", "32269", "32198", "32498", "32072", "6542a", "4716", "87083", "6589", "44294", "4019", "3647", "3649"].map((id) => [id, partLimit(getPart(id)).limit]))));
  assert.match(many.message, /^little is left of 14 kinds of part: 3647 0 of 7, 3649 0 of 7, (\w+ 0 of \d, ){9}\w+ 0 of 3 and 2 more$/);
});

test("the kinds of which a model takes more than half of an estimated count are named to be counted first", () => {
  withStock(["3713,10,estimate", "2780,20,estimate", "3647,4,scan", "4716,3,scan", "32905,3,estimate", "6589,2,estimate"], () => {
    const counts = { "3713": 6, "2780": 10, "3647": 4, "4716": 2, "32905": 2, "6589": 2 };
    const r = runChecks(parts("rough", ...Object.entries(counts).flatMap(([id, n], row) => Array.from({ length: n }, (_, i): [string, Vec3] => [id, [60 * i, 0, 100 * row]]))), { only: "inventory" });
    assert.deepEqual(findings(r, "info").filter((x) => x.code === "count-first"), [{
      severity: "info", code: "count-first", message: "3 kinds of part to count before the build, because the model uses more than 50% of an estimated count: 32905 4 of 6, 3713 6 of 10, 6589 2 of 2",
      parts: [], fix: "Count them and record what there is with the scan-inventory skill.",
    }]);
  });
  withStock(["3713,10,scan"], () => assert.deepEqual(findings(runChecks(parts("sure", ["3713", [0, 0, 0]]), { only: "inventory" }), "info"), []));
});

test("a cable's run goes from where it leaves its part to the nearest socket it fits, and says when its length is not measured", SKIP, () => {
  // The motor's cable leaves at 0 -23.5 115.6 and the receiver's at 100 -11.5 127.5; the receiver's sockets are at 80 and 120 -23.5 116, the battery box's at 400 -11.5 127.9.
  const [motor, receiver, box]: [string, Vec3][] = [["58120c01", [0, 0, 0]], ["58123c01", [100, -21.5, 87.5]], ["58119c01", [440, 60.5, 136.4]]];
  const [[said], ...more] = [cableRuns(new ModelView(parts("cables", motor, receiver, box)))];
  assert.deepEqual([said.severity, said.code, more], ["info", "cable-run", []]);
  assert.equal(said.message, "cables to bridge in a straight line, length not measured: p1 (58123c01) 300 LDU to p2 (58119c01); p0 (58120c01) 80 LDU to p1 (58123c01)");
  const messages = (list: [string, Vec3, Mat3?][], cable?: typeof cableOf): string[] => cableRuns(new ModelView(parts("cables", ...list)), cable).map((x) => x.message.replace("cables to bridge in a straight line, length not measured: ", ""));

  const measured: typeof cableOf = (part) => (part.motor ? { ...cableOf(part)!, cm: 27 } : cableOf(part));
  assert.deepEqual(messages([motor, receiver, box], measured), ["cables to bridge in a straight line: p1 (58123c01) 300 LDU to p2 (58119c01), length not measured; p0 (58120c01) 80 LDU of 675 to p1 (58123c01)"]);
  const turned: [string, Vec3, Mat3] = ["58120c01", [400, 12, 27.9], rotationAbout([0, 1, 0], 180)];
  assert.deepEqual(messages([turned, box]), ["p0 (58120c01) 216 LDU to p1 (58119c01)"], "a motor turned round, its cable leaving to the back");

  assert.deepEqual(messages([motor, receiver, ["58123c01", [100, -21.5, 187.5]]]), ["p1 (58123c01) finds no socket; p2 (58123c01) finds no socket; p0 (58120c01) 80 LDU to p1 (58123c01)"], "a receiver takes its power from no other receiver");
  assert.deepEqual(messages([motor]), ["p0 (58120c01) finds no socket"]);
  assert.deepEqual(messages([box]), [], "nothing has a cable");
  const seven = messages([box, ...Array.from({ length: 7 }, (_, i): [string, Vec3] => ["58120c01", [400, 12, 11.9 - 100 * (i + 1)]])])[0];
  assert.equal(seven, "p7 (58120c01) 700 LDU to p0 (58119c01); p6 (58120c01) 600 LDU to p0 (58119c01); p5 (58120c01) 500 LDU to p0 (58119c01); and 4 more");

  const inCheck = check(f.threeGearTrain(), "structure");
  assert.deepEqual([findings(inCheck, "info").filter((x) => x.code === "cable-run").map((x) => x.message), codes(inCheck)], [["cables to bridge in a straight line, length not measured: p1 (58120c01) finds no socket"], []], "the structure check says it");
});

// What the structure check says of cables as errors, on a model or its json.
const shutIn = (m: Model | ModelJson): Finding[] => findings(runChecks("connections" in m && "joints" in m ? m : toModelJson(m as Model), { only: "structure" }), "error");
// A model moved and turned as a whole, with the parts of a label moved by themselves before.
function shifted(m: Model, label: string, by: Vec3, turn = 0, all: Vec3 = [0, 0, 0]): ModelJson {
  const json = toModelJson(m);
  const r = rotationAbout([0, 1, 0], turn);
  return { ...json, parts: json.parts.map((p) => ({ ...p, rotation: mulMat(r, p.rotation), position: addVec(mulVec(r, p.label === label ? addVec(p.position, by) : p.position), all) })) };
}

test("a cable whose motor stands in a closed house is an error that names what stands before it", SKIP, () => {
  const model = housedMotor();
  const [said, ...more] = shutIn(model);
  assert.deepEqual([said?.code, more], ["cable-shut-in", []]);
  const motorId = f.labelled(model, "motor-body").key;
  assert.equal(said.parts[0].id, motorId);
  assert.match(said.message, new RegExp(`^the cable of ${motorId} \\(58120c01\\) has no way to a socket: where it leaves, at [-\\d. ]+, is shut in on every side for a cable 3\\.5 LDU thick$`));
  const wall = model.flat().find((p) => p.key === said.parts[1].id)!;
  assert.ok(wall.label!.startsWith("wall") && wall.position[2] > 160, `the back wall, not ${wall.label} at ${wall.position}`);
  assert.ok(said.fix.includes(`${wall.key} (${wall.part.id})`) && /1 stud wide and 1 plate high/.test(said.fix), said.fix);

  assert.deepEqual(shutIn(housedMotor({ holes: true })).map((x) => x.code), ["cable-shut-in"], "a plug passes no pin hole");
  assert.deepEqual(shutIn(housedMotor({ gap: [[-1, -9], [0, -9]] })), [], "two cells left out of the back wall");
});

test("a gap as wide as the cable is thick lets it out wherever it lies on the grid, and none does not", SKIP, () => {
  const model = housedMotor();
  for (const turn of [0, 30, 45]) for (const all of [[0, 0, 0], [0.25, 0.4, 0.6], [0.5, 0.5, 0.5], [0.8, 0.1, 0.35]] as Vec3[]) {
    const where = `turned ${turn}, moved ${all}`;
    assert.deepEqual(shutIn(shifted(model, "door", [3.5, 0, 0], turn, all)).map((x) => x.message), [], `a slit of 3.5 LDU, ${where}`);
    assert.deepEqual(shutIn(shifted(model, "door", [0, 0, 0], turn, all)).map((x) => x.code), ["cable-shut-in"], `closed, ${where}`);
  }
  assert.deepEqual(shutIn(shifted(model, "door", [1, 0, 0])).map((x) => x.code), ["cable-shut-in"], "a slit of 1 LDU");
});

test("a gap that opens onto the motor's flat back lets no cable out, one behind the cable does", SKIP, () => {
  const cells: [number, number][] = [[-1, -7], [0, -7]];
  assert.deepEqual(shutIn(housedMotor({ back: 0, gap: cells })).map((x) => x.code), ["cable-shut-in"]);
  assert.deepEqual(shutIn(housedMotor({ back: 0, above: cells })), []);
});

test("a cable reaches a socket in the same closed house, and one in a house it stands outside of not", SKIP, () => {
  const inside = housedReceiver(true);
  const [motorIn, receiver] = ["motor-body", "receiver"].map((l) => f.labelled(inside, l).key);
  assert.deepEqual(shutIn(inside).map((x) => x.parts[0].id), [receiver], `only the receiver's own, not ${motorIn}'s`);

  const outside = housedReceiver(false);
  const [motorOut, shut] = ["motor-body", "receiver"].map((l) => f.labelled(outside, l).key);
  const said = shutIn(outside);
  assert.deepEqual(said.map((x) => x.parts[0].id).sort(), [motorOut, shut].sort());
  assert.match(said.find((x) => x.parts[0].id === motorOut)!.message, new RegExp(`: the nearest socket it fits, on ${shut} \\(58123c01\\) at [-\\d. ]+, is shut in on every side `));
});

test("a socket close behind a lid or a wall is not reached through it", SKIP, () => {
  const labels = (m: Model, found: Finding[]): string[] => found.map((x) => m.flat().find((p) => p.key === x.parts[0].id)!.label!);
  const shut = (m: Model): string[] => labels(m, shutIn(m));
  const gap: [number, number][] = [[-1, -9], [0, -9]];
  for (const lid of [1, 2]) {
    assert.deepEqual(shut(housedMotor({ receiver: "on the lid", lid })), ["motor-body"], `a receiver on a lid of ${lid}`);
    assert.deepEqual(shut(housedMotor({ receiver: "on the lid", lid, gap })), [], `the same with a gap, a lid of ${lid}`);
    const boxed = boxedBattery(lid);
    const found = shutIn(boxed);
    assert.deepEqual(labels(boxed, found), ["motor-body"], `a battery box under a lid of ${lid}`);
    assert.match(found[0].message, new RegExp(`: the nearest socket it fits, on ${f.labelled(boxed, "battery-box").key} \\(58119c01\\) at `));
  }
  assert.deepEqual(shut(housedMotor({ receiver: "behind the wall" })).sort(), ["motor-body", "receiver"], "a receiver's own cable leaves on the side of its sockets, here against the wall");
});

test("a cable that is free in one pose and shut in in another is an error of that pose alone", SKIP, async () => {
  const out = mkdtempSync(join(tmpdir(), "brickineer-cable-"));
  try {
    const { reports } = await checkModule("housed", { default: () => housedMotor({ gap: [[-1, -9], [0, -9]] }), poses: { shut: () => housedMotor() } }, { only: "structure", out });
    assert.deepEqual(reports.map((r) => codes(r)), [[], ["cable-shut-in"]]);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test("every cable is a ribbon of one section that begins at the back of its part, and none is shut in by its own part", SKIP, () => {
  // Where the ribbon begins, LDU in the part's frame. The XL and the servo motor's leaves upwards.
  const starts: Record<string, Vec3> = { "58120c01": [0, -23.5, 115.6], "58121c01": [0, -41.2, 107.1], "99499c01": [0, 0, 129.6], "99498c01": [0, -62.8, 136.1], "58123c01": [0, 10, 40] };
  for (const [id, start] of Object.entries(starts)) {
    const ribbon = ribbonOf(getPart(id))!;
    ribbon.start.forEach((v, i) => near(v, start[i], 0.1, id));
    near(ribbon.thick, 3.5, 0.01, id);
    near(ribbon.wide, 10.92, 0.01, id);
    assert.ok(ribbon.way[2] > 0.7, `${id} leads ${ribbon.way}`);
    assert.deepEqual(shutIn(parts(id, [id, [0, 0, 0]])), [], id);
  }
  assert.equal(ribbonOf(getPart("58119c01")), null, "the battery box has none");
});
