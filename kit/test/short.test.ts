import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cableOf } from "../../engine/src/catalog/limits.ts";
import { cableRuns } from "../../engine/src/checks/cables.ts";
import { moved, solveMotion } from "../../engine/src/checks/mechanism/sweep.ts";
import { checkReport, fullReport } from "../../engine/src/checks/report.ts";
import type { Finding, Report } from "../../engine/src/checks/report.ts";
import { checkModel, checkModule, runChecks } from "../../engine/src/checks/run.ts";
import { MAX_LINES, shortReport } from "../../engine/src/checks/short.ts";
import { typeFindings } from "../../engine/src/checks/types.ts";
import { ModelView } from "../../engine/src/checks/view.ts";
import { getPart } from "../../engine/src/catalog/load.ts";
import { toModelJson } from "../../engine/src/dsl/export.ts";
import type { ModelJson } from "../../engine/src/dsl/export.ts";
import { toMpd } from "../../engine/src/dsl/ldraw-output.ts";
import { Model } from "../../engine/src/dsl/model.ts";
import type { PartAt } from "../../engine/src/dsl/model.ts";
import { IDENTITY, rotationAbout } from "../../engine/src/math.ts";
import type { ModelModule } from "../../engine/src/checks/run.ts";
import type { Mat3, Vec3 } from "../../engine/src/math.ts";
import { APP } from "../../engine/src/paths.ts";
import { Sketch } from "../../engine/src/sketch/sketch.ts";
import { actuatorArm, bindingLinkage, built, threeGearTrain, twoPins } from "../../test/fixtures/models.ts";
import { cam } from "../../test/fixtures/rigs/cam.ts";
import { carriage } from "../../test/fixtures/rigs/carriage.ts";
import { elbowGripper } from "../../test/fixtures/rigs/elbow-gripper.ts";
import { gearbox } from "../../test/fixtures/rigs/gearbox.ts";
import { longActuator } from "../../test/fixtures/rigs/long-actuator.ts";
import { recoil } from "../../test/fixtures/rigs/recoil.ts";
import { sequential } from "../../test/fixtures/rigs/sequential.ts";
import { subtractor } from "../../test/fixtures/rigs/subtractor.ts";
import { wheel } from "../../test/fixtures/rigs/wheel.ts";
import { smallModels } from "../../test/fixtures/small-models.ts";
import { wall, walled } from "../../test/fixtures/wall.ts";
import { FIXTURE_WORKSPACE, NO_GEOMETRY } from "../../test/fixtures/workspace.ts";

const SKIP = { skip: NO_GEOMETRY };
const ALONG_Z = rotationAbout([0, 1, 0], 90); // turns a pin, drawn along x, with its end0 to the back

const at = (id: string, position: Vec3, label: string, line: number, rotation: Mat3 = IDENTITY): PartAt => ({ part: getPart(id), color: 71, rotation, position, label, line });
const model = (...items: PartAt[]): Model => Model.fromPlacements("small", [{ text: "All of it", items }]);
const json = (...items: PartAt[]): ModelJson => toModelJson(model(...items));

const findings = (r: Report): Finding[] => r.checks.flatMap((c) => c.findings);
const fixOf = (r: Report, code: string): string => findings(r).find((f) => f.code === code)!.fix;
const tally = (codes: string[]): Record<string, number> => Object.fromEntries([...new Set(codes)].sort().map((c) => [c, codes.filter((x) => x === c).length]));

// The short report's lines by build: a build's verdict stands at the start of a line and names the model and its pose.
function sections(text: string, reports: Report[]): string[][] {
  const lines = text.split("\n");
  const starts = reports.map((r) => lines.findIndex((l) => l.startsWith(`${r.model}${r.pose === undefined ? "" : `, pose ${r.pose}`}: `)));
  return starts.map((from, i) => lines.slice(from, starts[i + 1] ?? lines.length));
}

// How many findings a build's section says each code has, those it only counts included.
function counted(lines: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const l of lines) {
    const further = /^ {2}only in the full report: (.*)$/.exec(l);
    for (const m of further ? further[1].matchAll(/([a-z-]+) (\d+)/g) : [...l.matchAll(/^ {2}([a-z-]+) (\d+)(?=[: ])/g)]) if (m[1] !== "train") out[m[1]] = Number(m[2]);
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
}

// Of the notes, those that tell most: what turns with all that travels with it and which way, what slides, and which cable goes where.
const TOLD: Record<string, RegExp[]> = {
  "tracked-vehicle": [
    /"Kette" runs cw from the front, turns track-loop@6\/rear:\d+ \(57519\) with 4 more parts at 81 rpm \(5:1\) cw from the front, turns track-loop@6\/front:/m,
    /^ {2}cable-run 1: cables to bridge in a straight line, length not measured: [^;]+ 7\.35 studs to [^;]+; [^;]+; [^;]+\. Fix: /m,
  ],
  gripper: [
    /"Elbow" runs cw from the right, turns forearm@0\/forearm beam:\d+ \(41239\) with 89 more parts at 3\.3 rpm \(120:1\) ccw from the front, the motor turning from -\d+ to \d+ degrees$/m,
    /"Grip" runs cw from the right, slides .* and 1 more part that moves, the motor turning from -90 to 90 degrees$/m,
  ],
  wheel: [/"Wheel" runs cw from the front, turns arm:\d+ \(6632\) with 5 more parts at 135 rpm \(3:1\) ccw from the front$/m],
};

test("the short report counts exactly the findings of the full one, by code, and stays within 45 lines", SKIP, async () => {
  assert.equal(MAX_LINES, 45);
  const rigs: [string, ModelModule][] = [["gripper", { default: elbowGripper }], ["posed", { default: twoPins, poses: { again: twoPins } }]];
  for (const [target, module] of [...await smallModels(), ...rigs]) {
    const { reports, models, file } = await checkModule(target, module);
    const text = shortReport(reports, models, file);
    const builds = sections(text, reports);
    assert.deepEqual(counted(builds[0]), tally(findings(reports[0]).map((f) => f.code)), target);
    reports.forEach((r, i) => {
      assert.ok(builds[i].length <= MAX_LINES, `${target} build ${i}: ${builds[i].length} lines`);
      assert.match(builds[i][0], new RegExp(`: ${r.ok ? "PASSES" : "FAILS"}, ${r.errors} errors?, ${r.warnings} warnings?(, \\d+ parts? of \\d+ kinds? to buy)?\\. \\d+ parts, .* studs wide, .* high, [\\d.]+ g${i === 0 ? "; \\d+% pins, \\d+ functions?, 0 beams in walls \\(official sets: at most 20\\)" : ""}\\.`));
      const repeated = Number(/ (\d+) findings? as in the builds above\.$/.exec(builds[i][0])?.[1] ?? 0);
      assert.equal(Object.values(counted(builds[i])).reduce((a, b) => a + b, repeated), findings(r).length, `${target} build ${i}`);
    });
    for (const told of TOLD[target] ?? []) assert.match(text, told, target);
    assert.doesNotMatch(text, / LDU(?!\^)/, target);
    assert.ok(text.endsWith(`\nFull report: ${file}`), target);
  }
});

test("of six cables the three longest are named and the rest counted", SKIP, () => {
  const s = new Sketch("motors", { stepLimit: null });
  for (let n = 0; n < 6; n += 1) s.brick("58120c01", [0, 6 * n], 0);
  const m = toModelJson(built(s));
  assert.match(shortReport([runChecks(m)], [m], "report.json"), /^ {2}cable-run 1: cables to bridge in a straight line, length not measured: [^;]+; [^;]+; [^;]+; and 3 more\. Fix: /m);
});

test("the verdict names the pins, the functions and the beams in walls, once for all poses", SKIP, async () => {
  const { reports, models, file } = await checkModule("wheel", { default: wheel });
  assert.match(shortReport(reports, models, file), /^wheel: PASSES, .* high, [\d.]+ g; 0% pins, 1 function, 0 beams in walls \(official sets: at most 20\)\./);
  const told = (id: string, beams: number): string[][] => {
    const m = toModelJson(walled((s) => wall(s, id, beams)));
    const report = runChecks(m, { only: "structure" });
    const builds = [report, { ...report, pose: "same" }];
    return sections(shortReport(builds, [m, m], "report.json"), builds);
  };
  const [[twelve], [again]] = told("32523", 12);
  assert.match(twelve, /, 1 warning\. 38 parts, .* high; 63% pins, 0 functions, 12 beams in walls \(official sets: at most 20\)\.$/);
  assert.match(again, /^walled, pose same: PASSES .*, 1 warning\. 38 parts, .* high\. \d+ findings? as in the builds above\.$/);
  const [four] = told("32278", 4);
  assert.match(four[0], /\. 14 parts, .* high; 57% pins, 0 functions, 4 beams in walls \(official sets: at most 20\)\.$/);
  assert.doesNotMatch(four.join("\n"), /beam-wall/);
});

test("a report with more findings and codes than lines counts what it leaves out", () => {
  const finding = (code: string, i: number): Finding => ({ severity: "error", code, message: `fault ${i}`, parts: [], fix: "Mend it." });
  const letters = (i: number): string => String.fromCharCode(97 + Math.floor(i / 26), 97 + (i % 26));
  const many = [...Array.from({ length: 300 }, (_, i) => finding("collision", i)), ...Array.from({ length: 60 }, (_, i) => finding(`kind-${letters(i)}`, i))];
  for (const list of [many, many.slice(0, 300)]) {
    const report = fullReport("small", [checkReport("connection", list, null)]);
    const lines = shortReport([report], [null], "report.json").split("\n");
    assert.ok(lines.length <= MAX_LINES, `${lines.length} lines`);
    assert.deepEqual(counted(lines), tally(list.map((f) => f.code)));
  }
});

test("what is to buy stands in the verdict and on a line of its own, once for all poses", SKIP, () => {
  // Bevel gears, of which 4 are counted, pins, of which 94 are estimated and 70 may be used, and a gear nobody owns.
  const lacking = (bevels: number, buy: boolean, pose?: string): { report: Report; json: ModelJson } => {
    const row = (id: string, n: number): PartAt[] => Array.from({ length: n }, (_, i) => at(id, [80 * i, 0, 0], id, 1));
    const m = toModelJson(Model.fromPlacements("small", [{ text: "All of it", items: [...row("2780", 71), ...row("27938", 1), ...row("32198", bevels)] }], buy ? { buy } : {}));
    return { report: { ...runChecks(m, { only: "inventory" }), ...(pose === undefined ? {} : { pose }) }, json: m };
  };
  const builds = [lacking(7, true), lacking(7, true, "same"), lacking(6, true, "other")];
  const text = shortReport(builds.map((b) => b.report), builds.map((b) => b.json), "report.json");
  const [whole, same, other] = sections(text, builds.map((b) => b.report));
  const HEAD = "TO BUY, id x count, * count yours first, you may have enough: ";
  assert.match(whole[0], /: PASSES \(only inventory checked\), 0 errors, \d+ warnings?, 5 parts of 3 kinds to buy\. 79 parts, /);
  assert.match(whole[1], /^Parts are label:line/);
  assert.equal(whole[2], `${HEAD}32198 x3, 2780 x1*, 27938 x1`);
  assert.doesNotMatch(same.join("\n"), /to buy/i);
  assert.match(other[0], /, 4 parts of 3 kinds to buy\./);
  assert.equal(other[1], `${HEAD}32198 x2, 2780 x1*, 27938 x1`);
  const { report, json: owned } = lacking(7, false);
  assert.doesNotMatch(shortReport([report], [owned], "report.json"), /TO BUY|to buy/);

  // The list is whole, and a full report has room for it, also where poses were not checked.
  const bom = Array.from({ length: 80 }, (_, i) => ({ part: String(50000 + i), countedAs: String(50000 + i), colour: null, shortfall: 1, recount: false, look: false, absent: null }));
  const faults = Array.from({ length: 60 }, (_, i): Finding => ({ severity: (["error", "warning", "info"] as const)[i % 3], code: `kind-${i % 3}`, message: `fault ${i}`, parts: [], fix: `Mend it ${i}.` }));
  const lines = shortReport([fullReport("small", [checkReport("inventory", [], { bom, buy: true }), checkReport("connection", faults, null)])], [null], "report.json", ["raised"]).split("\n");
  assert.equal(lines.length, MAX_LINES);
  assert.equal(lines[2], `${HEAD}${bom.map((l) => `${l.part} x1`).join(", ")}`);
});

test("what is to buy in a colour names it, with a mark where the family may have it and one where it does not exist", () => {
  const list = (lines: [part: string, colour: number | null, shortfall: number, recount: boolean, look: boolean, absent?: string][]): string[] => {
    const bom = lines.map(([part, colour, shortfall, recount, look, absent = null]) => ({ part, countedAs: part, colour, shortfall, recount, look, absent }));
    return shortReport([fullReport("small", [checkReport("inventory", [], { bom, buy: true })])], [null], "report.json").split("\n");
  };
  const [verdict, , line] = list([["15458", 14, 5, false, false], ["2780", null, 12, false, false], ["3020", 14, 3, false, true], ["3020", null, 2, true, false], ["3022", 9999, 1, true, true]]);
  assert.match(verdict, /, 23 parts of 4 kinds to buy\./);
  assert.equal(line, "TO BUY, id x count, * count or look for yours first, you may have enough: 2780 x12, 15458 x5 yellow, 3020 x3 yellow*, 3020 x2*, 3022 x1 LDraw colour 9999*");
  assert.equal(list([["2780", null, 1, true, false]])[2], "TO BUY, id x count, * count yours first, you may have enough: 2780 x1*");
  const marked = (...by: [string, string]): string => list([["3020", 14, 3, false, true, by[0]], ["3022", 14, 2, false, false, by[1]], ["15458", 14, 1, false, false]])[2];
  assert.equal(marked("Rebrickable", "Rebrickable"), "TO BUY, id x count, * count or look for yours first, you may have enough, ? by Rebrickable no set has it in this colour: 3020 x3 yellow*?, 3022 x2 yellow?, 15458 x1 yellow");
  assert.match(marked("Brick Almanac", "Rebrickable"), /, \? by Brick Almanac or Rebrickable no set has it in this colour: 3020 /);
});

test("each finding shows its own fix, left out where the line above has the same", () => {
  const fault = (line: number, fix: string): Finding => ({ severity: "error", code: "build", message: `beam (line ${line}): it falls between two holes`, parts: [], fix });
  const report = fullReport("small", [checkReport("build", [fault(3, "Move it to 1."), fault(4, "Move it to 2."), fault(5, "Move it to 1."), fault(6, "Move it to 1.")], null)]);
  const lines = shortReport([report], [null], "report.json").split("\n");
  assert.deepEqual(lines.slice(lines.indexOf("ERRORS") + 1, -1), [
    "  build 4: beam (line 3): it falls between two holes. Fix: Move it to 1.",
    "    beam (line 4): it falls between two holes. Fix: Move it to 2.",
    "    beam (line 5): it falls between two holes. Fix: Move it to 1.",
    "    beam (line 6): it falls between two holes",
  ]);
});

test("a loose part's fix names the move that seats it", SKIP, () => {
  const brick = at("3701", [0, 0, 0], "brick", 3);
  const small = json(brick, at("2780", [6, 10, -10], "pin", 4, ALONG_Z));
  const report = runChecks(small);
  assert.match(fixOf(report, "floating"), /^Move it by \(-0\.3, 0, 0\) studs: that seats end0 of p1 \(2780\) in hole1 of p0 \(3701\)\.$/);
  assert.match(shortReport([report], [small], "report.json"), /floating 1: .*Move it by \(-0\.3, 0, 0\) studs: that seats end0 of pin:4 \(2780\) in hole1 of brick:3 \(3701\)\./);
  assert.ok(!findings(runChecks(json(brick, at("2780", [0, 10, -10], "pin", 4, ALONG_Z)), { only: "connection" })).some((f) => f.code === "floating"), "moved so, the pin is joined");

  const far = runChecks(json(brick, at("2780", [200, 10, -10], "pin", 4, ALONG_Z)), { only: "connection" });
  assert.match(fixOf(far, "floating"), /^No move of less than 2\.5 studs seats/);
});

test("a pin less than half in its hole and a part that runs into another are told the move that seats them", SKIP, () => {
  const shallow = runChecks(json(at("3701", [0, 0, 0], "brick", 3), at("2780", [0, 10, -23], "pin", 4, ALONG_Z)), { only: "connection" });
  assert.match(fixOf(shallow, "undeclared"), /^Move p1 by \(0, 0, -0\.65\) studs: that seats end0 of p1 \(2780\) in hole1 of p0 \(3701\)\.$/);

  const low = (y: number): Report => runChecks(json(at("3001", [0, 0, 0], "lower", 3), at("3001", [0, y, 0], "upper", 4)), { only: "collision" });
  assert.match(fixOf(low(-19), "collision"), /^Move p1 by \(0, 0\.25, 0\) studs: that seats \w+ of p1 \(3001\) in \w+ of p0 \(3001\)\./);
  assert.doesNotMatch(fixOf(low(-14), "collision"), /that seats/, "10 LDU off a seat is no near miss");
});

test("a part is shown by its label and line, else by its key", SKIP, () => {
  const { label: _, line: __, ...unnamed } = at("2780", [200, 10, -10], "pin", 4, ALONG_Z);
  const small = json(at("3701", [0, 0, 0], "brick", 3), at("2780", [100, 10, -10], "pin", 4, ALONG_Z), unnamed);
  const text = shortReport([runChecks(small)], [small], "report.json");
  assert.match(text, /not connected to the main assembly of 1: pin:4 \(2780\)/);
  assert.match(text, /not connected to the main assembly of 1: p2 \(2780\)/);
  assert.doesNotMatch(text, /p1 \(2780\)/);
});

test("a pose prints only what is new in it", SKIP, () => {
  const shallow = [at("3701", [0, 0, 0], "brick", 3), at("2780", [0, 10, -23], "short", 4, ALONG_Z)];
  const builds = [json(...shallow, at("2780", [20, 10, -10], "pin", 5, ALONG_Z)), json(...shallow, at("2780", [20, 10, -23], "pin", 5, ALONG_Z))];
  const reports = [runChecks(builds[0], { only: "connection" }), { ...runChecks(builds[1], { only: "connection" }), pose: "out" }];
  const text = shortReport(reports, builds, "report.json");
  const [first, pose] = sections(text, reports);
  assert.ok(first.some((l) => l.includes("undeclared 1: 2780 end0 reaches less than half into 3701 hole1")), first.join("\n"));
  assert.ok(pose.some((l) => l.includes("undeclared 1: 2780 end0 reaches less than half into 3701 hole2")), pose.join("\n"));
  assert.ok(!pose.some((l) => l.includes("reaches less than half into 3701 hole1")), "the pin that is short in both builds is told once");
  assert.match(pose[0], /^small, pose out: FAILS .* 2 warnings\..* 1 finding as in the builds above\.$/);
  assert.deepEqual(pose.filter((l) => first.includes(l)), ["ERRORS", "WARNINGS"]);
  assert.equal(text.split("\n").filter((l) => l.startsWith("Full report: ")).length, 1);
});

// The three gear train with an arm on its slow axle, turned by `degrees`, that meets a post, the bush on it and two bricks as it comes round.
const armAmongParts = (degrees = 0): ModelJson => toModelJson(threeGearTrain((s) => {
  s.at([1, -0.5, 2.25], { rotate: ["z", degrees] }, () => s.beam("32449", [0, 0, 0], "-y", { axis: "z", label: "arm" }));
  s.on("3705", [4, -0.5, 1.5], "z", { label: "post" });
  s.on("3713", [4, -0.5, 2.25], "z", { label: "bush" });
  for (const [i, label] of [[0, "left brick"], [2, "right brick"]] as const) s.brick("3003", [i, 2], 6, { label });
}));

test("collisions of a sweep are one line per part that is hit", SKIP, () => {
  const json = armAmongParts();
  const report = runChecks(json, { only: "kinematics" });
  const swept = findings(report).filter((f) => f.code === "sweep-collision");
  assert.equal(swept.length, 4);
  const worst = swept.reduce((a, b) => (b.volume! > a.volume! ? b : a));
  const by = json.parts.find((p) => p.id === worst.parts.find((q) => json.parts.find((x) => x.id === q.id)!.label !== "arm")!.id)!;
  const lines = shortReport([report], [json], "report.json").split("\n").filter((l) => / hit by | overlap by /.test(l));
  assert.equal(lines.length, 1, lines.join("\n"));
  assert.match(lines[0], /^ {2}sweep-collision 4: arm:\d+ \(32449\) is hit by 4 parts, worst by (.+):\d+ \((\w+)\) with [\d.]+ LDU\^3 at \(.*\) when motor motor:\d+ \(58120c01\) is at [\d.]+ degrees; also .+, .+, .+\. Fix: Give the moving part clearance/);
  assert.ok(lines[0].includes(`worst by ${by.label}:${by.line} (${by.part}) with ${worst.volume} LDU^3 at `), lines[0]);
});

test("a pose repeats no pair an earlier build has", SKIP, () => {
  const builds = [armAmongParts(), armAmongParts(30)];
  const reports = [runChecks(builds[0], { only: "kinematics" }), { ...runChecks(builds[1], { only: "kinematics" }), pose: "turned" }];
  const [before, after] = reports.map((r) => findings(r).filter((f) => f.code === "sweep-collision"));
  assert.equal(after.length, 4);
  assert.ok(after.every((f) => before.every((g) => g.message !== f.message)), "every hit is at another angle");
  const [, pose] = sections(shortReport(reports, builds, "report.json"), reports);
  assert.ok(!pose.some((l) => l.includes("sweep-collision")), pose.join("\n"));
  assert.match(pose[0], new RegExp(` ${findings(reports[1]).length} findings as in the builds above\\.$`));
});

test("a pose does not repeat what comes to rest on what in an earlier build", SKIP, () => {
  // At another angle in either build.
  const fallen = [10, 12].map((collar) => toModelJson(cam({ follower: "bare rod", crest: true, collar })));
  const told = fallen.map((json, i) => ({ ...runChecks(json, { only: "kinematics" }), ...(i > 0 ? { pose: "higher" } : {}) }));
  const [first, second] = told.map((r) => findings(r).filter((f) => f.code === "falls-short").map((f) => f.message));
  assert.ok(first.length === 1 && second.length === 1 && first[0] !== second[0], [...first, ...second].join("\n"));
  assert.ok(!sections(shortReport(told, fallen, "report.json"), told)[1].some((l) => l.includes("falls-short")));
});

// The findings of a sweep as one report gives them.
function sweptLines(...hits: [a: string, b: string, more: Partial<Finding>][]): string[] {
  const list = hits.map(([a, b, more]): Finding => ({ severity: "error", code: "sweep-collision", message: `${a} (1) and ${b} (2) overlap by ${more.volume} LDU^3 at 0 0 0 when motor p0 (3) is at 5.0 degrees`, parts: [{ id: a, part: "1" }, { id: b, part: "2" }], fix: "Give it room.", location: [0, 0, 0], ...more }));
  const lines = shortReport([fullReport("small", [checkReport("kinematics", list, null)])], [null], "report.json").split("\n");
  return lines.slice(lines.indexOf("ERRORS") + 1, -1);
}

test("the part in most pairs of a sweep takes its line first, teeth count after volumes, and what is left over is counted", () => {
  const cut: Partial<Finding> = { volume: undefined, message: "the teeth of p5 (1) cut 0.9 mm into p3 (2) at 0 0 0 when motor p0 (3) is at 5.0 degrees" };
  assert.deepEqual(sweptLines(["p1", "p2", { volume: 20 }], ["p3", "p4", { volume: 13 }], ["p3", "p5", cut], ["p3", "p6", { volume: 30 }], ["p3", "p7", { volume: 14 }], ["p3", "p8", { volume: 15 }]), [
    "  sweep-collision 6: p3 is hit by 5 parts, worst by p6 with 30 LDU^3 at (0, 0, 0) when motor p0 (3) is at 5.0 degrees; also p4, p5, p7 and 1 more. Fix: Give it room.",
    "    p1 (1) and p2 (2) overlap by 20 LDU^3 at (0, 0, 0) when motor p0 (3) is at 5.0 degrees",
  ]);
  assert.match(sweptLines(["p3", "p5", cut], ["p3", "p9", { ...cut, message: cut.message!.replace("0.9", "1.2") }])[0], /^ {2}sweep-collision 2: p3 is hit by 2 parts, worst by p9 with teeth 1\.2 mm deep at \(0, 0, 0\) when motor p0 \(3\) is at 5\.0 degrees; also p5\. /);
});

test("a hand's line gives the ratio and no speed, and what a hand pushes is told in studs", SKIP, () => {
  const json = toModelJson(threeGearTrain((s) => s.beam("6632", [-3, -0.5, 2.25], "+x", { axis: "z", function: "By hand", label: "crank" })));
  const lines = (j: ModelJson): string[] => shortReport([runChecks(j, { only: "kinematics" })], [j], "report.json").split("\n");
  assert.ok(lines(json).some((l) => /^ {4}hand on crank:\d+ \(6632\) "By hand" turned c?cw from the front, turns .* \([\d.]+:1\) c?cw from the front$/.test(l) && !l.includes("rpm")), lines(json).join("\n"));
  const pushed = lines(toModelJson(carriage({ hand: true })));
  assert.ok(pushed.some((l) => /hand on carriage:\d+ \(\w+\) "push" pushes \d+ parts, the hand moving from -2 to 2 studs$/.test(l)), pushed.join("\n"));
});

// The lines of a model's motors and hands in its short report.
function driveLines(m: Model): string[] {
  const j = toModelJson(m);
  const lines = shortReport([runChecks(j, { only: "kinematics" })], [j], "report.json").split("\n");
  return lines.slice(lines.indexOf("NOTES")).filter((l) => /^ {2}(?:train \d+:| ) (?:motor|hand on) /.test(l));
}

const lineOf = (lines: string[], does: string): string => lines.find((l) => l.includes(`"${does}"`))!;

test("a drive's line says which way its outputs turn, so the two motors of a subtractor read differently", SKIP, () => {
  const lines = driveLines(subtractor());
  const ways = (does: string): string[] => ["left", "right"].map((side) => new RegExp(`turns ${side} wheel:\\d+ \\(4185\\) with 2 more parts at 202\\.5 rpm \\(2:1\\) (c?cw) from the front`).exec(lineOf(lines, does))?.[1] ?? lineOf(lines, does));
  const [drive, steer] = [ways("Drive"), ways("Steer")];
  for (const way of [...drive, ...steer]) assert.match(way, /^c?cw$/);
  assert.equal(drive[0], drive[1], "the drive motor turns both wheels one way");
  assert.notEqual(steer[0], steer[1], "the steering motor turns them against each other");
  assert.match(lineOf(lines, "Drive"), / "Drive" runs c?cw from the front, turns /);
  assert.match(lineOf(lines, "Steer"), / "Steer" runs c?cw from the right, turns /);
});

test("a drive's line names what it slides and swings and how far", SKIP, async () => {
  const [line] = driveLines(recoil());
  const slid = /, slides barrel:\d+ \(40490\) by ([\d.]+) studs/.exec(line);
  assert.ok(slid, line);
  assert.ok(Math.abs(Number(slid[1]) - 2) <= 0.05, line);
  assert.doesNotMatch(line, /rod:/);

  // The crank's pin is drawn over its shaft, and goes to the right while the motor goes on.
  const { analysis: { mech }, drivers: [d] } = solveMotion(new ModelView(toModelJson(recoil())));
  const pin = mech.net.view.parts.find((p) => p.label === "crank pin")!;
  const [{ at: turned, states }] = d.runs;
  assert.ok(moved(pin, states[turned.findIndex((v) => v > 0)].moves[mech.bodyOf(pin.id)]).position[0] > pin.position[0]);
  assert.match(line, / runs cw from the front, turns crank:\d+ \(60483\) with 2 more parts at 405 rpm \(1:1\) cw from the front, /);

  // An actuator that lies still and pushes nothing has its own phrase alone.
  const s = new Sketch("ram", { stepLimit: null });
  s.beam("32278", [-2.5, -1, -2], "+x", { axis: "z" });
  s.part("99499c01", { axlehole0: [-2.5, 0, 0] }, { axis: "x", front: "+x", up: "+y", function: "Push" });
  s.on("2780", [-2.5, -1, -1.5], "z");
  s.on("3705", [-1, 0, 0], "x");
  s.part("61927c01", { axlehole0: [0.5, 0, 0], hole0: [12, 0, 0] }, { axis: "+x", up: "+y", label: "ram" });
  s.on("6558", [-0.5, -1, -1], "z");
  s.on("4519", [0.5, -1, -1], "z");
  assert.match(driveLines(built(s))[0], / "Push" runs c?cw from the right, moves actuator ram:\d+ \(61927c01\) at 9\.6 mm\/s, the motor turning from /);

  assert.match(lineOf(driveLines(elbowGripper()), "Grip"), /"Grip" runs cw from the right, slides .* by 2\.5 studs, slides .* by 2\.5 studs, slides .* by 2\.5 studs and 1 more part that moves, the motor turning from -90 to 90 degrees$/);

  assert.match(driveLines(bindingLinkage())[0], /, turns crank:\d+ \(32184\) with 2 more parts at 405 rpm \(1:1\) ccw from the front, swings rocker:\d+ \(32524\) by 47 degrees, the motor turning from /);
});

test("a speed nobody measured is a range that says derived", SKIP, () => {
  assert.match(driveLines(longActuator())[0], / "Lift" runs [^,]+, swings arm:\d+ \(40490\) by \d+ degrees, moves actuator actuator:\d+ \(40918c01\) at 7\.8 to 9\.7 mm\/s, derived, the motor turning from -15445 to 0 degrees at the faster end, derived$/);
  assert.match(driveLines(actuatorArm({ drive: "58121c01" }).m)[0], /moves actuator actuator:\d+ \(61927c01\) at 5\.4 mm\/s, the motor turning from /);
});

test("a gearbox's line names its output in every gear and no shaft that idles", SKIP, () => {
  for (const [gear, ratio] of [[0, 1.67], [1, 1.33], [2, 1], [3, 0.8]] as const) {
    const line = lineOf(driveLines(sequential(gear)), "Drive");
    assert.match(line, new RegExp(`turns output arm:\\d+ \\(6632\\) with 3 more parts \\(${ratio}:1\\)`), `gear ${gear}`);
    assert.doesNotMatch(line, /(?:16|20) on [AB]:|joiner [AB]:|ring [AB]:/, `gear ${gear}`);
  }
  // With nothing on its output a gearbox has the last shaft of the gear that is in.
  assert.match(driveLines(gearbox("high"))[0], / runs cw from the front, turns ring:\d+ \(6539\) with 5 more parts at 390 rpm \(1:1\) ccw from the front$/);
  assert.match(driveLines(gearbox("low"))[0], / runs cw from the front, turns ring:\d+ \(6539\) with 5 more parts at 234 rpm \(1\.67:1\) cw from the front$/);
});

test("what an axle holds in a hole is told in studs on both sides", () => {
  const held: Finding = { severity: "warning", code: "fit-slips", message: "the axle p1 (4519) holds only 12.3 of 15.0 LDU in p2 (9244c01)", parts: [], fix: "Seat it deeper." };
  assert.match(shortReport([fullReport("small", [checkReport("kinematics", [held], null)])], [null], "report.json"), /holds only 0\.615 of 0\.75 studs in p2/);
});

test("both ends of a range are told in studs, each with its unit", () => {
  const told = (message: string): string => {
    const found: Finding = { severity: "warning", code: "spring-short", message, parts: [], fix: "Free it." };
    return /spring-short 1: (.*)\. Fix:/.exec(shortReport([fullReport("small", [checkReport("kinematics", [found], null)])], [null], "report.json"))![1];
  };
  assert.equal(told("p1 (731c05) was followed only from -5.0 to 4.0 LDU of its -10.0 to 5.0 LDU: it binds"), "p1 (731c05) was followed only from -0.25 studs to 0.2 studs of its -0.5 studs to 0.25 studs: it binds");
  assert.equal(told("the hand on p1 (3743) moves only from -30 to 40 LDU"), "the hand on p1 (3743) moves only from -1.5 studs to 2 studs");
  assert.equal(told("the hand on p1 (6632) moves only from -30 to 40 degrees and 4 LDU"), "the hand on p1 (6632) moves only from -30 to 40 degrees and 0.2 studs");
});

test("a cable's run is in studs, with and without a measured length", SKIP, () => {
  // The battery box's socket is at -40 -72 -8.5, and the motor's cable leaves 316 LDU beside it.
  const small = json(at("58119c01", [0, 0, 0], "box", 3), at("58121c01", [276, -30.78, -115.52], "motor", 4));
  const lineWith = (cm: number | null): string => {
    const report = fullReport("small", [checkReport("structure", cableRuns(new ModelView(small), (part) => (part.motor ? { ...cableOf(part)!, cm } : null)), null)]);
    return shortReport([report], [small], "report.json").split("\n").find((l) => l.startsWith("  cable-run 1: "))!;
  };
  assert.ok(lineWith(null).startsWith("  cable-run 1: cables to bridge in a straight line, length not measured: motor:4 (58121c01) 15.8 studs to box:3 (58119c01). Fix: "), lineWith(null));
  assert.ok(lineWith(21.6).startsWith("  cable-run 1: cables to bridge in a straight line: motor:4 (58121c01) 15.8 of 27 studs to box:3 (58119c01). Fix: "), lineWith(21.6));
});

// A models/<name>/ folder with its model.ts under a tsconfig.json of its own; `use` gets the folder.
async function withModel(name: string, source: string, use: (dir: string) => Promise<void>): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), "brickineer-short-"));
  try {
    const dir = join(root, "models", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(root, "package.json"), JSON.stringify({ type: "module" }));
    writeFileSync(join(root, "tsconfig.json"), JSON.stringify({ extends: join(APP, "tsconfig.json"), compilerOptions: { typeRoots: [join(APP, "node_modules/@types")] }, include: ["models"] }));
    writeFileSync(join(dir, "model.ts"), source);
    await use(dir);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(join(FIXTURE_WORKSPACE.outDir, name), { recursive: true, force: true });
  }
}

const SOURCE = `import { getPart } from "${APP}/engine/src/catalog/load.ts";
import { Model } from "${APP}/engine/src/dsl/model.ts";
export default (): Model => Model.fromPlacements("small", [{ text: "A brick", items: [{ part: getPart("3001"), color: 4, rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], position: [0, 0, 0] }] }]);
`;

test("a model with a type error passes its checks and says so", SKIP, async () => {
  await withModel("small-types", `${SOURCE}export const studs: number = "four";\n`, async (dir) => {
    const { reports, models, file } = await checkModel(dir);
    assert.equal(reports[0].ok, true);
    assert.equal(reports[0].checks[0].check, "build");
    const [types] = reports[0].checks[0].findings;
    assert.deepEqual([types.severity, types.code], ["warning", "types"]);
    assert.match(types.message, /^model\.ts:4: Type 'string' is not assignable to type 'number'\. \(TS2322\)$/);
    assert.match(shortReport(reports, models, file), /PASSES, 0 errors, 1 warning\.[^]*\n {2}types 1: model\.ts:4: /);
    const only = await checkModel(dir, { only: "structure" });
    assert.deepEqual(only.reports[0].checks.map((c) => c.check), ["structure"]);
  });
  await withModel("small-clean", SOURCE, async (dir) => {
    const typesOf = async (): Promise<string[]> => findings((await checkModel(dir)).reports[0]).filter((f) => f.code === "types").map((f) => f.message);
    assert.deepEqual(await typesOf(), []);
    writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({ extends: join(APP, "tsconfig.json"), compilerOptions: { types: ["absent"] }, include: ["."] }));
    assert.match((await typesOf()).join("\n"), /^the types were not checked: error TS2688: Cannot find type definition file for 'absent'\.$/);
    writeFileSync(join(dir, "tsconfig.json"), "{");
    assert.match((await typesOf()).join("\n"), /^the types were not checked: tsconfig\.json\(1,2\): error TS1005: '}' expected\.$/);
  });
});

test("a model's types are checked whatever stands in another model's files", SKIP, async () => {
  await withModel("small-types", "export const studs: number = \"four\";\n", async (dir) => {
    const half = join(dir, "../half-written");
    mkdirSync(half);
    writeFileSync(join(half, "model.ts"), "export const y = ;\n");
    assert.deepEqual((await typeFindings(join(dir, "model.ts"))).map((f) => f.message), ["model.ts:1: Type 'string' is not assignable to type 'number'. (TS2322)"]);
    assert.match((await typeFindings(join(half, "model.ts")))[0].message, /^model\.ts:1: Expression expected\. \(TS1109\)$/);
  });
});

test("a model whose .mpd is out of date says so", SKIP, async () => {
  await withModel("small-stale", SOURCE, async (dir) => {
    const mpd = join(dir, "small-stale.mpd");
    const built = Model.fromPlacements("small", [{ text: "A brick", items: [{ part: getPart("3001"), color: 4, rotation: IDENTITY, position: [0, 0, 0] }] }]);
    const differs = async (): Promise<Finding[]> => findings((await checkModel(dir)).reports[0]).filter((f) => f.code === "mpd-differs");
    assert.deepEqual(await differs(), [], "no .mpd, nothing to compare");
    writeFileSync(mpd, toMpd(built).replace("A brick", "Another brick"));
    const [stale] = await differs();
    assert.equal(stale.severity, "info");
    const { reports, models, file } = await checkModel(dir);
    assert.equal(reports[0].ok, true);
    assert.match(shortReport(reports, models, file), /\nNOTES\n(?:.*\n)* {2}mpd-differs 1: small-stale\.mpd is not what model\.ts builds/);
    writeFileSync(mpd, toMpd(built));
    assert.deepEqual(await differs(), []);
  });
});
