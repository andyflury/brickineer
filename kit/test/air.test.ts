// Pneumatics: a cylinder moves its load by itself, through its stroke, and hoses say where its air comes from.
import { test } from "node:test";
import assert from "node:assert/strict";
import { catalogPart, loadCatalog } from "../../engine/src/catalog/load.ts";
import { checkInventory } from "../../engine/src/checks/inventory.ts";
import type { BomLine } from "../../engine/src/checks/inventory.ts";
import { checkMotion } from "../../engine/src/checks/motion.ts";
import type { MotionReport } from "../../engine/src/checks/motion.ts";
import type { Finding } from "../../engine/src/checks/report.ts";
import { runChecks } from "../../engine/src/checks/run.ts";
import { shortReport } from "../../engine/src/checks/short.ts";
import { ModelView } from "../../engine/src/checks/view.ts";
import { toModelJson } from "../../engine/src/dsl/export.ts";
import type { Model } from "../../engine/src/dsl/model.ts";
import { lookup } from "../../engine/src/lookup/lookup.ts";
import { Sketch } from "../../engine/src/sketch/sketch.ts";
import { near } from "../../test/fixtures/assert.ts";
import { built } from "../../test/fixtures/models.ts";
import { air, HOSES } from "../../test/fixtures/rigs/air.ts";
import type { AirOptions } from "../../test/fixtures/rigs/air.ts";
import { NO_GEOMETRY } from "../../test/fixtures/workspace.ts";

const SKIP = { skip: NO_GEOMETRY };
const STROKE = 38; // LDU of 19475c01


interface Checked {
  view: ModelView;
  findings: Finding[];
  report: MotionReport;
  id(label: string): string;
}

function checked(m: Model, functions: Record<string, string> = {}): Checked {
  const json = toModelJson(m);
  for (const p of json.parts) p.function ??= functions[p.label ?? ""];
  const view = new ModelView(json);
  const { findings, data } = checkMotion(view);
  return { view, findings, report: data as MotionReport, id: (label) => view.parts.find((p) => p.label === label)!.id };
}
const codes = (findings: Finding[], severity: Finding["severity"] = "error"): string[] => findings.filter((f) => f.severity === severity).map((f) => f.code);
const open = (options: AirOptions): Finding[] => checked(air(options)).findings.filter((f) => f.code === "air-open");

test("a cylinder lifts an arm by 19.9 degrees over its stroke of 38 LDU, and nothing about it is loose", SKIP, () => {
  for (const extension of [0, 19, STROKE]) {
    const { findings, report, id } = checked(air({ extension }));
    assert.deepEqual([codes(findings), codes(findings, "warning")], [[], []], String(extension));
    const [{ push, hand, noLoadRpm, unit, travel, ends, shafts, moved }, ...others] = report.trains;
    assert.deepEqual([others.length, push, hand, noLoadRpm, unit, shafts], [0, "air in cylinder", false, 0, "LDU", []]);
    near(travel![0], -extension, 0.01);
    near(travel![1], STROKE - extension, 0.01);
    assert.deepEqual(ends, [0, 1].map(() => `the cylinder's stroke at ${id("cylinder")} (19475c01)`));
    // Seen from the brick, on which the cylinder itself swings too.
    assert.deepEqual(moved.map((m) => [m.part, m.how]), [[id("arm"), "swings"]]);
    near(moved[0].by, 19.9, 0.05);
    assert.deepEqual([report.loads, report.freedoms.map((f) => [f.held, f.drive])], [[], [["driven", id("cylinder")]]]);
  }
});

test("a beam in the way of the arm ends the stroke", SKIP, () => {
  const stopped = checked(air({ beam: "stop" }));
  assert.deepEqual(codes(stopped.findings), []);
  const [{ travel, ends }] = stopped.report.trains;
  assert.equal(ends[1], `${stopped.id("arm")} (32524) meets ${stopped.id("beam")} (32523), where the push stops`);
  assert.ok(travel![1] > 15 && travel![1] < 25, String(travel![1]));
  // One that is not marked as a stop is in the way, and the whole stroke is followed.
  const { findings, report, id } = checked(air({ beam: "plain" }));
  const met = findings.filter((f) => f.code === "sweep-collision");
  assert.ok(met.some((f) => f.parts.some((p) => p.id === id("beam")) && f.message.includes(`when the air in cylinder ${id("cylinder")} (19475c01) is at `)), met.map((f) => f.message).join("\n"));
  near(report.trains[0].travel![1], STROKE, 0.01);
});

test("two cylinders move one arm together, side by side or apart, and the shorter way ends both", SKIP, () => {
  const beside = checked(air({ second: "beside" }));
  assert.deepEqual(codes(beside.findings), []);
  assert.deepEqual(beside.report.trains.map((t) => [t.driver, t.travel!.map(Math.round).map(Math.abs)]), [[beside.id("cylinder"), [0, STROKE]], [beside.id("second"), [0, STROKE]]]);
  const apart = checked(air({ second: "apart", extension: 10 }));
  assert.deepEqual(codes(apart.findings), []);
  for (const { ends, moved } of apart.report.trains) {
    assert.deepEqual(ends, [`the cylinder's stroke at ${apart.id("cylinder")} (19475c01)`, `the cylinder's stroke at ${apart.id("second")} (19475c01)`]);
    assert.deepEqual(moved.map((m) => m.part), [apart.id("arm")], "neither cylinder is told as a load of the other");
  }
});

test("a cylinder whose ends are held by one part cannot move", SKIP, () => {
  const s = new Sketch("held", { stepLimit: null, buy: true });
  s.beam("3703", [-7, -0.5, 0], "+x");
  for (const x of [-2, 2]) s.on("3673", [x, -0.5, 0.5], "z");
  s.part("19475c01", { hole1: [-2, -0.5, 1], hole0: [2, -0.5, 1] }, { axis: "z" });
  const [locked, ...others] = checked(built(s)).findings.filter((f) => f.severity === "error");
  assert.deepEqual([others, locked.code], [[], "locked"]);
  assert.match(locked.message, /^the air in cylinder p3 \(19475c01\) cannot move: the joints around p\d/);
  assert.equal(locked.fix, "Hold each of its ends by one round pin, and let what it moves turn or slide.");
});

test("a linkage that ends the stroke before the cylinder does is an error, as behind a motor", SKIP, () => {
  // An arm of 3 studs 2 from the foot: the two pins of the cylinder come 5 studs apart at most, 22 LDU of its stroke.
  const s = new Sketch("short", { stepLimit: null, buy: true });
  s.beam("3703", [-7, -0.5, 0], "+x");
  const out = 4.4; // studs, at 10 LDU
  const x = (out ** 2 + 2 ** 2 - 3 ** 2) / 4;
  const y = Math.sqrt(out ** 2 - x ** 2) - 0.5;
  s.on("3673", [0, -0.5, 0.5], "z");
  s.on("32556", [2, -0.5, 1], "z");
  s.part("19475c01", { hole1: [0, -0.5, 1], hole0: [x, y, 1] }, { axis: "z", extension: 10 });
  s.on("3673", [x, y, 1.5], "z");
  s.beam("32316", [2, -0.5, 2], [x, y, 2], { axis: "z" });
  const { findings, report } = checked(built(s));
  const [bound, ...others] = findings.filter((f) => f.code === "binds");
  assert.deepEqual([others, bound.severity], [[], "error"]);
  assert.match(bound.message, /^the air in cylinder p3 \(19475c01\) moves only from -10 to 12 LDU: the joint of .* binds$/);
  near(report.trains[0].travel![1], 12, 0.5);
});

test("a cylinder with an open port is told so", SKIP, () => {
  assert.deepEqual(open({}), []);
  const [one, ...more] = open({ hoses: HOSES.slice(0, 2) });
  assert.deepEqual([more, one.severity], [[], "warning"]);
  assert.match(one.message, /^no hose reaches p\d+ \(19475c01\) at bar1, which pushes its rod out$/);
  // Without any hose, and without one from the tank.
  assert.deepEqual(open({ hoses: [] }).map((f) => f.message.replace(/ p\d+/, "")), [
    "no hose reaches (19475c01) at bar0, which pulls its rod in, nor at bar1, which pushes its rod out", "no hoses lead from a pump or a tank to the inlet bar2 of (4694c01)",
  ]);
  assert.deepEqual(open({ hoses: HOSES.slice(1) }).map((f) => f.parts[0].part), ["4694c01"]);
});

test("air comes through a T-piece and another switch", SKIP, () => {
  const fed = (last: string): string[] => {
    const s = new Sketch("fed", { stepLimit: null, buy: true });
    const at = (part: string, x: number) => s.part(part, { bar0: [x, 10, 0] }, {});
    const [tank, tee, first, second] = [at("67c01", 0), at("4697b", 10), at("4694c01", 20), at("4694c01", 30)];
    for (const [from, a, to, b] of [[tank, "bar0", tee, "bar0"], [tee, "bar2", first, "bar2"], [first, last, second, "bar2"]] as const) s.string([[from, a]], { to: [to, b], of: "5102" });
    return checked(built(s)).findings.filter((f) => f.code === "air-open").map((f) => f.parts[0].id);
  };
  assert.deepEqual(fed("bar3"), []);
  assert.deepEqual(fed("bar2"), ["p3"], "from its inlet a switch gives nothing on");
});

test("two hoses on one connector are told once for each such connector, and a T-piece with one hose on each of its own is not", SKIP, () => {
  const shared = (m: Model): Finding[] => checked(m).findings.filter((f) => f.code === "hoses-share");
  assert.deepEqual(shared(air()), []);
  // Both ports of the cylinder on the inlet that the tank feeds: every port is reached and the switch is fed.
  const wrong = air({ hoses: [HOSES[0], ["switch", "bar2", "cylinder", "bar0"], ["switch", "bar2", "cylinder", "bar1"]] });
  const { findings, id } = checked(wrong);
  assert.deepEqual([codes(findings), codes(findings, "warning")], [[], ["hoses-share"]]);
  const [one] = shared(wrong);
  assert.equal(one.message, `3 hoses end on bar2 of ${id("switch")} (4694c01), which takes one`);
  assert.deepEqual(one.parts, [{ id: id("switch"), part: "4694c01", connector: "bar2" }]);

  // A tank on a T-piece that feeds two switches, by the connectors of the T-piece they hang on; `past`: the first hose is led past a connector of the T-piece that another ends on.
  const branched = (first: string, second: string, past = false): string[] => {
    const s = new Sketch("branched", { stepLimit: null, buy: true });
    const at = (part: string, x: number) => s.part(part, { bar0: [x, 10, 0] }, {});
    const [tank, tee, one, two] = [at("67c01", 0), at("4697b", 10), at("4694c01", 20), at("4694c01", 30)];
    s.string([[tank, "bar0"], ...(past ? [[tee, "bar1"] as [typeof tee, string]] : [])], { to: [tee, "bar0"], of: "5102" });
    s.string([[tee, first]], { to: [one, "bar2"], of: "5102" });
    s.string([[tee, second]], { to: [two, "bar2"], of: "5102" });
    return shared(built(s)).map((f) => f.message);
  };
  assert.deepEqual(branched("bar1", "bar2"), []);
  assert.deepEqual(branched("bar1", "bar2", true), [], "a hose does not end where it only passes");
  assert.deepEqual(branched("bar2", "bar2"), ["2 hoses end on bar2 of p1 (4697b), which takes one"]);
});

test("the air drives and no hand does: a function on the cylinder names it", SKIP, () => {
  const model = air({ name: "Lift" });
  const { findings, report, id } = checked(model);
  assert.deepEqual([codes(findings), codes(findings, "warning")], [[], []]);
  assert.deepEqual(report.trains.map((t) => [t.driver, t.function, t.hand]), [[id("cylinder"), "Lift", false]]);
  const json = toModelJson(model);
  assert.match(shortReport([runChecks(json, { only: "kinematics" })], [json], "report.json"), /train 1: air in cylinder cylinder:\d+ \(19475c01\) "Lift" pushes 4 parts, swings arm:\d+ \(32524\) by 20 degrees, the slide moving from 0 to 1\.9 studs\n/);
  // A hand on the arm takes the cylinder along, as it takes a motor along.
  const byHand = checked(air(), { arm: "Lift" });
  assert.deepEqual([codes(byHand.findings), byHand.report.trains.map((t) => [t.driver, t.hand])], [[], [[byHand.id("cylinder"), false], [byHand.id("arm"), true]]]);
  near(byHand.report.trains[1].travel![1] - byHand.report.trains[1].travel![0], 19.9, 0.1);
});

test("a hose is on the parts list with its length", SKIP, () => {
  const { bom } = checkInventory(new ModelView(toModelJson(air()))).data as { bom: BomLine[] };
  const hoses = bom.filter((l) => l.part === "5102");
  assert.equal(hoses.reduce((n, l) => n + l.needed, 0), HOSES.length);
  for (const l of hoses) assert.deepEqual([l.name, l.shortfall, l.cut! > 0], [`Pneumatic hose, ${l.cut} cm`, 0, true]);
});

test("the short report names the hose to cut, once for all poses with the same, and says nothing where none is cut", SKIP, () => {
  const linesOf = (...models: Model[]): string[] => {
    const all = models.map(toModelJson);
    return shortReport(all.map((json, i) => ({ ...runChecks(json, { only: "inventory" }), ...(i === 0 ? {} : { pose: `p${i}` }) })), all, "report.json").split("\n").filter((l) => l.startsWith("TO CUT"));
  };
  const { bom } = checkInventory(new ModelView(toModelJson(air()))).data as { bom: BomLine[] };
  const lengths = bom.filter((l) => l.part === "5102").flatMap((l) => Array.from({ length: l.needed }, () => l.cut!));
  assert.equal(new Set(lengths).size > 1, true, "of several lengths");
  const line = `TO CUT from what the family has, not counted in the stock: Pneumatic hose, ${lengths.reduce((a, b) => a + b)} cm in 3 pieces`;
  assert.deepEqual(linesOf(air()), [line]);
  assert.deepEqual(linesOf(air(), air()), [line]);
  assert.match(linesOf(air({ hoses: HOSES.slice(0, 1) }))[0], /: Pneumatic hose, \d+ cm in 1 piece$/);
  assert.deepEqual(linesOf(air({ hoses: [] })), []);
});

test("the strokes of a pump for one of the cylinder are told, and refuse nothing", SKIP, () => {
  // The fixture catalog lacks the hand pump: the tank stands in for it under its number.
  const number = "2797c02";
  assert.equal(loadCatalog().get(number), undefined);
  loadCatalog().set(number, { ...catalogPart("67c01"), id: number });
  try {
    const { findings, id } = checked(air({ source: number }));
    assert.deepEqual([codes(findings), codes(findings, "warning")], [[], []]);
    // A bore of 8 LDU and 38 of stroke against 15 and 60.
    assert.deepEqual(findings.filter((f) => f.code === "pump-strokes").map((f) => [f.severity, f.message]), [["info", `about 0.2 strokes of ${id("tank")} (2797c02) move ${id("cylinder")} (19475c01) through its stroke once, without load`]]);
  } finally {
    loadCatalog().delete(number);
  }
  assert.deepEqual(checked(air()).findings.filter((f) => f.code === "pump-strokes"), [], "a tank has no strokes");
});

test("the fix for an open port names that port and an outlet of the model's own switch that no hose is on", SKIP, () => {
  const unreached = (m: Model): string => checked(m).findings.find((f) => f.message.startsWith("no hose reaches"))!.fix;
  const fixOf = (hoses: AirOptions["hoses"]): string => unreached(air({ hoses }));
  const beside = (...valve: string[]): string => {
    const s = new Sketch("beside", { stepLimit: null, buy: true });
    s.part("19475c01", { hole1: [0, 0, 0] }, { axis: "z", up: "+y", extension: 0 });
    for (const id of valve) s.part(id, { hole0: [10, 0, 0] }, { axis: "z", up: "+y" });
    s.step("");
    return unreached(built(s));
  };
  const [feed, pulls, pushes] = HOSES;
  assert.match(fixOf([feed, pulls]), /from an outlet of p\d+ \(4694c01\): `s\.string\(\[\[switch, "bar3"\]\], \{ to: \[cylinder, "bar1"\], of: "5102" \}\)`/);
  assert.match(fixOf([feed, pushes]), /\[\[switch, "bar1"\]\], \{ to: \[cylinder, "bar0"\]/);
  for (const valve of ["4694bc01", "4694cc01", "bb0874"]) assert.match(beside(valve), new RegExp(`from an outlet of p\\d+ \\(${valve}\\): \`s\\.string\\(\\[\\[switch, "bar0"\\]\\], \\{ to: \\[cylinder, "bar0"\\]`));
  assert.match(beside(), /^State one from an outlet of a switch: `s\.string\(\[\[switch, outlet\]\], \{ to: \[cylinder, "bar0"\]/, "a model without a switch");
});

test("a designer learns of the air where a pneumatic part is looked up", SKIP, async () => {
  for (const [id, ports] of [["19475c01", "bar0 (0,3,0.9) pulls the rod in, bar1 (0,0.5,0.9) pushes it out"], ["47224c01", "bar0 (0,4.8,1.4) pulls the rod in, bar1 (0,0,1.4) pushes it out"], ["4694c01", "in at bar2 (1.35,1.5,0.7), out at bar1 (1.35,2.05,1) or bar3 (1.35,0.95,1)"], ["4694bc01", "in at bar1 (0.85,0,1.2), out at bar0 (0.85,0.55,1.5) or bar2 (0.85,-0.55,1.5)"], ["4694cc01", "in at bar1 (0.9,0,1.2), out at bar0 (0.9,0.55,1.5) or bar2 (0.9,-0.55,1.5)"], ["bb0874", "in at bar1 (0,0,-2.25), out at bar0 (0,1,-2.25) or bar2 (0,-1,-2.25)"], ["67c01", "bar0 (-1.38,0.62,1) and bar1 (5.38,0.62,1) are joined"], ["4697b", "bar0 (0,0,0.6) and bar1 (0,0,-0.6) and bar2 (0,-0.6,0) are joined"]] as const) {
    const says = (await lookup(["part", id])).split("\n").find((line) => line.startsWith("- Air: "))!;
    assert.ok(says.startsWith(`- Air: ${ports}. `), says);
    const outlet = /out at (\S+) \S+ or/.exec(ports)?.[1]; // of a valve its own first one
    assert.ok(says.includes(`${outlet ? "Hose" : "Hose from an outlet of the valve"}: \`s.string([[valve, ${outlet ? `"${outlet}"` : "outlet"}]], { to: [cylinder, "bar0"], of: "5102" })\`.`), says);
    assert.match(says, /The check follows the travel, its ends and what it meets, not force or speed\.$/);
    assert.ok(says.length <= 352, String(says.length)); // 350 characters after "- "
  }
  assert.doesNotMatch(await lookup(["part", "61927c01"]), /- Air: /);
});
