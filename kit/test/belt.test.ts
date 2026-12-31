// A part bent between two others: a round belt that turns one pulley by another, and a hose, which holds nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { catalogPart, loadCatalog } from "../../engine/src/catalog/load.ts";
import { meshOf } from "../../engine/src/catalog/voxels.ts";
import { checkInventory, wantedList } from "../../engine/src/checks/inventory.ts";
import type { BomLine } from "../../engine/src/checks/inventory.ts";
import { pullOn } from "../../engine/src/checks/loads.ts";
import { solveMotion } from "../../engine/src/checks/mechanism/sweep.ts";
import { checkMotion } from "../../engine/src/checks/motion.ts";
import type { MotionReport } from "../../engine/src/checks/motion.ts";
import type { Finding } from "../../engine/src/checks/report.ts";
import { runChecks } from "../../engine/src/checks/run.ts";
import { shortReport } from "../../engine/src/checks/short.ts";
import { ModelView } from "../../engine/src/checks/view.ts";
import { toModelJson } from "../../engine/src/dsl/export.ts";
import type { ModelJson } from "../../engine/src/dsl/export.ts";
import type { Model } from "../../engine/src/dsl/model.ts";
import { lookup } from "../../engine/src/lookup/lookup.ts";
import { LDU_MM, length, subVec } from "../../engine/src/math.ts";
import type { Vec3 } from "../../engine/src/math.ts";
import { combine } from "../../engine/src/shortfall/page.ts";
import { Sketch } from "../../engine/src/sketch/sketch.ts";
import { BELTS } from "../parts/flexible.ts";
import { near } from "../../test/fixtures/assert.ts";
import { built } from "../../test/fixtures/models.ts";
import { belt, hose } from "../../test/fixtures/rigs/belt.ts";
import { gearbox } from "../../test/fixtures/rigs/gearbox.ts";
import { NO_GEOMETRY } from "../../test/fixtures/workspace.ts";

const SKIP = { skip: NO_GEOMETRY };

const viewOf = (m: Model): ModelView => new ModelView(toModelJson(m));

function moved(m: Model): { view: ModelView; findings: Finding[]; report: MotionReport } {
  const view = viewOf(m);
  const { findings, data } = checkMotion(view);
  return { view, findings, report: data as MotionReport };
}
const codes = (findings: Finding[], severity: Finding["severity"] = "error"): string[] => findings.filter((f) => f.severity === severity).map((f) => f.code);

test("a belt turns the second pulley the same way, slower by its groove, and crossed the other way", SKIP, () => {
  // The middle of x90, 1.5 mm thick, runs 0.75 mm outside the bottoms of the grooves, which lie 27.5 and 42.5 LDU from the shafts.
  const middle = (groove: number): number => groove + 0.75 / LDU_MM;
  for (const [options, ratio, direction] of [
    [{}, 1, "same"], [{ crossed: true }, 1, "opposite"], [{ second: "3736", apart: 4 }, middle(42.5) / middle(27.5), "same"], [{ second: "3736", apart: 4, crossed: true }, middle(42.5) / middle(27.5), "opposite"],
  ] as const) {
    const { findings, report: { trains: [{ travel, shafts }] } } = moved(belt(options));
    assert.deepEqual([codes(findings), travel], [[], null], JSON.stringify(options));
    near(shafts[1].ratio, ratio, 1e-6);
    assert.equal(shafts[1].direction, direction);
  }
});

test("a belt slips when what it drives meets a stop", SKIP, () => {
  const { findings, report: { trains: [train] } } = moved(belt({ motor: true, load: "stopped" }));
  assert.deepEqual(codes(findings), []);
  for (const end of train.ends) assert.match(end!, /^p6 \(6632\) meets p\d+ \(3713\), where the x90 from p3 to p5 slips$/);
  assert.deepEqual(train.shafts.map((s) => s.slips), [[], ["x90 from p3 to p5"]]);
  const [first] = findings.filter((f) => f.code === "clutch-stop");
  assert.match(first.message, /^the joint past the x90 from p3 to p5 turns -?\d+ degrees from the built pose until /);
});

test("a load behind a belt is told as spared while the belt slips", SKIP, () => {
  // An 8 tooth gear behind the belt turns one of 40, whose shaft would take 5 times the 15 N·cm of the motor.
  const { findings } = moved(belt({ motor: true, load: "none", apart: 4, more: (s) => {
    s.on("3647", [1, -0.5, 2], "z");
    s.on("3705", [4, -0.5, 1.5], "z");
    s.on("3649", [4, -0.5, 2], "z");
    s.beam("6632", [4, -0.5, 3.25], "+y", { axis: "z" });
  } }));
  const [load] = findings.filter((f) => f.code === "shaft-load");
  assert.match(load.message, /from about 50, unless the x90 from p3 to p5 slips first, whose torque is not measured$/);
  assert.ok(load.parts.some((p) => p.id === "x90 from p3 to p5" && p.part === "x90"));
});

test("a belt too short and one too long for its pulleys are told the distance that fits", SKIP, () => {
  const told = (options: Parameters<typeof belt>[0]): Finding[] => moved(belt(options)).findings.filter((f) => f.code === "belt-length");
  // Round two grooves of 11 mm radius the way is 2 * pi * 11 mm and twice the distance: 69.1 and 48 mm at 3 studs.
  assert.deepEqual(told({}), []);
  const [short, ...one] = told({ of: "x71" });
  assert.deepEqual([one, short.severity, short.parts.map((p) => p.part)], [[], "warning", ["4185", "4185"]]);
  assert.match(short.message, /^belt x71 has 117 mm to go round p\d \(4185\) and p\d \(4185\), 3 studs apart, and reaches 63 when it is stretched by a third$/);
  assert.equal(short.fix, "It fits these two at no distance. At this distance x90 fits.");
  // x90 reaches 4/3 * pi * 33 = 138.2 mm, which 4.32 studs take; at rest its inside is at least pi * 31.5 = 99 mm, which 1.87 studs take.
  const [far] = told({ apart: 5 });
  assert.deepEqual([far.severity, far.fix], ["warning", "Set their shafts 4.32 studs apart or less."]);
  const [loose, ...more] = told({ apart: 1 });
  assert.deepEqual([more, loose.severity], [[], "error"]);
  assert.match(loose.message, /has 85 mm to go round .*, 1 stud apart, less than its own 99, so it hangs loose$/);
  assert.match(loose.fix, /^Set their shafts 1\.86 studs apart or more\./);
});

test("the line of a belt keeps its distance from both shafts and is as long as its way", SKIP, () => {
  for (const crossed of [false, true]) {
    const [{ points, closed }] = viewOf(belt({ second: "3736", apart: 4, crossed })).bent;
    assert.deepEqual([closed, points[0].map((v) => v.toFixed(3))], [true, points.at(-1)!.map((v) => v.toFixed(3))]);
    const off = (x: number): number => Math.min(...points.map(([px, py]) => Math.hypot(px - x * 20, py - 10)));
    near(off(-3), 27.5 + 1.875, 0.01);
    near(off(1), 42.5 + 1.875, 0.01);
    assert.ok(points.every((p) => Math.abs(p[2] + 20) < 1e-6), "in the plane of the grooves");
    const [a, b] = [27.5 + 1.875, 42.5 + 1.875];
    const lean = Math.asin((crossed ? a + b : b - a) / 80);
    const way = 2 * 80 * Math.cos(lean) + (crossed ? (a + b) * (Math.PI + 2 * lean) : a * (Math.PI - 2 * lean) + b * (Math.PI + 2 * lean));
    const long = points.slice(1).reduce((sum, p, i) => sum + length(subVec(p, points[i] as Vec3)), 0);
    assert.ok(long < way && long > 0.99 * way, `${long} of ${way}`);
  }
});

test("the belts are as thick as LDraw draws them", SKIP, () => {
  for (const id of ["x71", "x90"]) {
    const { triangles } = meshOf(catalogPart(id));
    const out = Array.from({ length: triangles.length / 3 }, (_, i) => [triangles[3 * i], triangles[3 * i + 1], triangles[3 * i + 2]]);
    const [thin] = [0, 1, 2].map((k) => ({ k, size: Math.max(...out.map((p) => p[k])) - Math.min(...out.map((p) => p[k])) })).sort((x, y) => x.size - y.size);
    near(thin.size, BELTS[id].thick, 0.3);
  }
});

test("a belt is on the parts list and on the buy list", SKIP, () => {
  const bomOf = (m: Model): BomLine[] => checkInventory(viewOf(m)).data.bom;
  const own = belt();
  const line = bomOf(own).find((l) => l.part === "x90")!;
  assert.deepEqual([line.name, line.needed, line.shortfall], ["Technic Rubber Belt Large [33mm ID] [Round Cross Section]", 1, 1]);
  const { data } = checkInventory(viewOf(own));
  assert.match(wantedList(data.bom), /<ITEMID>x90<\/ITEMID><MINQTY>1</);
  assert.equal(data.partCount, own.flat().length + 1);
  const json = toModelJson(own);
  assert.match(shortReport([runChecks(json, { only: "inventory" })], [json], "report.json"), /to buy\. 8 parts, [^]*\nTO BUY, .* x90 x1/);

  // Without a buy list it is a shortfall like any other, which names the belt.
  const { findings } = checkInventory(new ModelView({ ...json, buy: undefined }));
  const [short] = findings.filter((f) => f.code === "shortfall" && f.parts[0].part === "x90");
  assert.deepEqual([short.severity, short.parts], ["error", [{ id: "x90 from p2 to p5", part: "x90" }]]);

  // In a colour of its own it is wanted in that.
  const s = new Sketch("coloured", { buy: true, scheme: { body: 4, frame: 72, accent: 14 } });
  const [a, b] = [0, 3].map((x) => s.on("4185", [x, 0, 0], "z"));
  s.string([[a, "axlehole0"]], { to: b, of: "x90", color: "accent" });
  assert.deepEqual(bomOf(built(s)).filter((l) => l.part === "x90").map((l) => [l.colour, l.shortfall]), [[14, 1]]);

  // A hose has a line with its length, and nobody lacks it.
  const tied = bomOf(hose("hose")).filter((l) => l.part === "5102");
  const [{ points }] = viewOf(hose("hose")).bent;
  const cm = Math.ceil(points.slice(1).reduce((sum, p, i) => sum + length(subVec(p, points[i])), 0) * LDU_MM / 10);
  assert.deepEqual(tied.map((l) => [l.name, l.cut, l.needed, l.shortfall]), [[`Pneumatic hose, ${cm} cm`, cm, 1, 0]]);
  assert.deepEqual(combine([{ name: "hose", bom: tied }]), []);
});

test("a hose tied to a part that moves free does not hold it: the part is `loose`", SKIP, () => {
  const loose = (tied: Parameters<typeof hose>[0]): number => codes(moved(hose(tied)).findings, "warning").filter((c) => c === "loose").length;
  // The cylinder swings on its pin; its rod the air holds.
  assert.deepEqual([loose("none"), loose("hose"), loose("string")], [1, 1, 0]);
});

test("a belt that turns nothing puts no load on its shaft", SKIP, () => {
  // A bush on the shaft of the gear that is not engaged. A string from it is a load; a part bent from it to the frame is none. The record says it, because every part from which the sketch bends one is a load itself.
  const json = toModelJson(gearbox("high", (s) => s.string([[s.on("3713", [2, 2, 5], "z", { label: "bush" }), "axlehole0"], [2, 0, 5]])));
  const [string] = json.strands;
  const pullOnSecond = (strands: ModelJson["strands"]): number | undefined => {
    const view = new ModelView({ ...json, strands });
    const { analysis, drivers: [{ train }] } = solveMotion(view);
    return pullOn(train!, analysis).get(view.parts.find((p) => p.label === "second shaft")!.id);
  };
  near(pullOnSecond([string])!, 40 / 24, 1e-3);
  assert.equal(pullOnSecond([{ ...string, start: null, part: "5102", ends: [string.start!, { part: "p0", connector: "hole0" }] }]), undefined);
  assert.equal(pullOnSecond([]), undefined);
});

test("a string that names the connector it ends at runs there", () => {
  const [{ points, to, start }] = toModelJson(hose("string")).strands;
  assert.deepEqual([points.length, to, start], [2, "p3", { part: "p1", connector: "bar1" }]);
});

test("a belt in a mirrored submodel, and one from there to a part outside, run round their pulleys", SKIP, () => {
  const side = new Sketch("side");
  const inner = [0, 3].map((x) => side.on("4185", [x, 0, 1], "z"));
  side.string([[inner[0], "axlehole0"]], { to: inner[1], of: "x90" });
  side.step("Side");
  const s = new Sketch("whole", { buy: true });
  const placed = s.place(side, [10, 0, 0], { mirror: "x" });
  const own = s.on("4185", [7, 3, 1], "z");
  s.string([[own, "axlehole0"]], { to: placed.of(inner[1]), of: "x90", crossed: true });
  const { bent } = viewOf(built(s));
  assert.deepEqual(bent.map(({ ends, crossed }) => [ends.map((e) => e.part), crossed]), [[["p0", "side-mirror@0/p1"], true], [["side-mirror@0/p0", "side-mirror@0/p1"], undefined]]);
  const view = viewOf(built(s, "Again"));
  for (const { points, ends } of bent) for (const e of ends) {
    const { position: [x, y] } = view.part(e.part);
    near(Math.min(...points.map((p) => Math.hypot(p[0] - x, p[1] - y))), 27.5 + 1.875, 0.01);
  }
  assert.deepEqual(codes(checkMotion(view).findings.filter((f) => f.code.startsWith("belt"))), []);
});

test("a designer learns of a belt where a pulley or a belt is looked up", SKIP, async () => {
  for (const id of ["4185", "3736", "x71", "x90"]) {
    const says = (await lookup(["part", id])).split("\n").find((line) => line.startsWith("- A belt turns"))!;
    assert.match(says, /`s\.string\(\[\[driver, "axlehole0"\]\], \{ to: driven, of: "x90" \}\)`; `crossed: true` turns it the other way\. 4185 turns 3736 at 1\.51:1\./, id);
    assert.match(says, /It slips at a stop\. The check cannot say what force it carries: keep heavy loads behind gears\.$/, id);
  }
  assert.doesNotMatch(await lookup(["part", "3713"]), /belt/i);
  // Without a belt in the catalog there is none to tell of.
  const own = ["x71", "x90"].map((id) => [id, catalogPart(id)] as const);
  for (const [id] of own) loadCatalog().delete(id);
  try {
    assert.doesNotMatch(await lookup(["part", "4185"]), /A belt turns/);
  } finally {
    for (const [id, part] of own) loadCatalog().set(id, part);
  }
});
