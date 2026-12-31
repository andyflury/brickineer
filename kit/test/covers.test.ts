// What is drawn inside `cover`: the body of a model, which changes nothing of its frame.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getPart } from "../../engine/src/catalog/load.ts";
import type { BomLine } from "../../engine/src/checks/inventory.ts";
import { checkModule, runChecks } from "../../engine/src/checks/run.ts";
import type { ModelModule } from "../../engine/src/checks/run.ts";
import { shortReport } from "../../engine/src/checks/short.ts";
import { toModelJson } from "../../engine/src/dsl/export.ts";
import { toMpd } from "../../engine/src/dsl/ldraw-output.ts";
import type { Fault, Model, Placed } from "../../engine/src/dsl/model.ts";
import { WORKSPACE_ENV, workspacePaths } from "../../engine/src/paths.ts";
import { rect, Sketch } from "../../engine/src/sketch/sketch.ts";
import type { Dir, Point, Ref, SketchOptions } from "../../engine/src/sketch/sketch.ts";
import { covered, SCHEME } from "../../test/fixtures/rigs/covered.ts";
import { copyWorkspace, NO_GEOMETRY } from "../../test/fixtures/workspace.ts";

const root = mkdtempSync(join(tmpdir(), "brickineer-covers-"));
after(() => rmSync(root, { recursive: true, force: true }));
const skip = NO_GEOMETRY;

// The parts of a build by number, place, turn and colour, in any order.
const standing = (parts: Placed[]): string[] => parts.map((p) => [p.part.id, p.color, ...[...p.position, ...p.rotation].map((v) => v.toFixed(3))].join(" ")).sort();
const frameOf = (m: Model): Placed[] => m.flat().filter((p) => !p.cover);
const real = (m: Model): Fault[] => m.faults.filter((f) => !f.note);

// Runs with an inventory of these counts and no other part.
function owning<T>(stock: Record<string, number>, run: () => T): T {
  const dir = mkdtempSync(join(root, "ws-"));
  copyWorkspace(dir);
  writeFileSync(workspacePaths(dir).inventoryLotsCsv, ["part_id,color_id,color,name,qty,source", ...Object.entries(stock).map(([id, n]) => `${id},11,Black,${getPart(id).name},${n},scan`), ""].join("\n"));
  const before = process.env[WORKSPACE_ENV];
  process.env[WORKSPACE_ENV] = dir;
  try {
    return run();
  } finally {
    process.env[WORKSPACE_ENV] = before;
  }
}

// A shed whose covers are drawn first and name the plates and the beam its frame would choose. A bay with a layer and a strut stands in it once and once more as a cover, and an axle's cross is left open, for which a cover has a slanted hole.
function shed(options: SketchOptions = {}): Model {
  const bay = new Sketch("bay");
  bay.layer(rect(0, 0, 4, 4), 0, { kind: "plate", label: "bay floor" });
  bay.strut([0, 5, 0], [10, 5, 0], { label: "bay beam" });
  bay.step("Bay");
  const s = new Sketch("shed", { scheme: SCHEME, stepLimit: null, ...options });
  s.cover(() => {
    for (const k of [0, 2]) s.brick("3020", [0, k], 5, { label: "cap" });
    s.strut([0, 12, 0], [10, 12, 0], { label: "cap beam" });
    s.layer(rect(0, 0, 8, 4), 6, { kind: "plate", label: "cap roof" });
    s.place(bay, [30, 0, 10], { label: "cap bay" });
    s.step("Covers");
  });
  s.layer(rect(0, 0, 8, 4), 0, { kind: "plate", layers: 2, label: "floor" });
  s.strut([0, 8, 0], [10, 8, 0], { label: "beam" });
  s.place(bay, [30, 0, 0], { label: "bay" });
  s.beam("32316", [0, 15, 0], "+x", { axis: "z", label: "bearing" });
  s.on("3705", [2, 15, 0], "z", { label: "axle" });
  s.cover(() => s.at([2, 15, 1], { rotate: ["z", 20] }, () => s.beam("60483", [0, 0, 0], "+x", { axis: "z", label: "cap lever" })));
  s.step("Frame");
  return s.build();
}

test("the frame is the same with its covers and without them, also when a cover takes the bricks its layers would", { skip }, () => {
  const same = (m: Model): void => {
    assert.ok(m.flat().some((p) => p.cover));
    assert.deepEqual(standing(frameOf(m)), standing(m.bare!.flat()));
    assert.ok(m.bare!.flat().every((p) => !p.cover));
  };
  for (const m of [covered(), covered({ arm: 45 })]) same(m);

  const parts = { "32316": 1, "3705": 1, "60483": 1 };
  // Enough plates and beams for the frame, and none for the covers.
  const scarce = owning({ ...parts, "3020": 10, "32525": 2 }, () => {
    const m = shed();
    const { bom } = runChecks(toModelJson(m), { only: "inventory" }).checks[0].data as { bom: BomLine[] };
    const alone = runChecks(toModelJson(m.bare!), { only: "inventory" });
    return { m, short: bom.filter((l) => l.shortfall > 0).map((l) => l.part), alone: alone.errors };
  });
  same(scarce.m);
  assert.deepEqual([real(scarce.m.bare!), scarce.alone], [[], 0], "the frame lacks nothing");
  assert.ok(scarce.m.bare!.flat().filter((p) => p.part.id === "3020").length === 10);
  assert.deepEqual(real(scarce.m).map((f) => f.label), ["cap beam", "cap roof"], "what is short is the cover");
  assert.ok(scarce.short.includes("3020"), scarce.short.join());

  // Another beam for the covers' struts, and too little for the frame itself, whose layers stay open alike.
  same(owning({ ...parts, "3020": 30, "32525": 2, "41239": 9 }, () => {
    const m = shed();
    assert.deepEqual(m.flat().filter((p) => p.label === "cap beam" || p.label === "beam").map((p) => p.part.id), ["41239", "32525"]);
    return m;
  }));
  const open = owning({ ...parts, "3020": 7, "3024": 5 }, () => shed());
  same(open);
  assert.ok(real(open.bare!).length > 0);
  for (const f of real(open.bare!)) assert.ok(open.faults.some((g) => g.label === f.label && g.line === f.line), `${f.label} is a fault of the whole too`);
  same(owning({ ...parts, "3020": 7, "3024": 5 }, () => shed({ buy: true })));
});

test("a cover is marked on every part it becomes", { skip }, () => {
  const draw = (cover: (s: Sketch, of: () => void) => void): Model => {
    const leaf = new Sketch("leaf");
    leaf.brick("3001", [0, 0], 0, { label: "leaf" });
    leaf.string([[0, 5, 0], [0, 6, 0]]);
    leaf.step("Leaf");
    const door = new Sketch("door");
    door.place(leaf, [0, 0, 0], { mirror: "x" });
    door.brick("3001", [0, 0], 3, { label: "door" });
    cover(door, () => door.brick("3001", [0, 0], 6, { label: "door cover" }));
    door.step("Door");
    const s = new Sketch("house", { scheme: SCHEME });
    s.brick("3001", [0, 0], 0, { label: "wall" });
    s.place(door, [0, 0, 20], { mirror: "z", label: "frame door" });
    s.string([[1, 5, 0], [1, 6, 0]]);
    s.step("Frame");
    cover(s, () => {
      s.place(door, [20, 0, 20], { mirror: "x", label: "cover door" });
      s.layer(rect(0, 6, 8, 4), 0, { label: "layer" });
      s.join([s.beam("32316", [40, 1, 0], "+x"), s.beam("32316", [40, 1, 1], "+x")], { label: "pin" });
      s.strut([40, 9, 0], [44, 9, 0], { label: "strut" });
      s.chain(s.on("x187", [40, 20, 0], "z", { up: "+y" }), s.on("x187", [48, 20, 0], "z", { up: "+y" }), { label: "chain" });
      s.string([[2, 5, 0], [2, 6, 0]]);
      s.step("Covers");
    });
    return s.build();
  };
  const [marked, plain] = [draw((s, of) => s.cover(of)), draw((_, of) => of())];
  assert.deepEqual([...real(marked), ...real(plain)], []);
  const json = toModelJson(marked);
  assert.deepEqual(json.parts.filter((p) => !p.cover).map((p) => p.label), ["wall", "door", "leaf"]);
  for (const label of ["layer[1]", "pin[1]", "strut", "chain[1]", "door cover", "door", "leaf"]) assert.ok(json.parts.some((p) => p.cover && p.label === label), label);
  assert.deepEqual(json.parts.length, toModelJson(plain).parts.length);
  assert.deepEqual(json.strands.map((t) => t.cover === true).sort(), [false, false, true, true]);
  assert.deepEqual(toModelJson(marked.bare!).parts.map((p) => p.label), ["wall", "door", "leaf"]);
  assert.equal(toModelJson(marked.bare!).strands.length, 2);
  assert.equal(marked.bare!.steps.length, 1, "a step of covers alone is left out");
  assert.equal(toMpd(marked), toMpd(plain), "the .mpd says nothing of covers");
  assert.ok(toModelJson(plain).parts.every((p) => !("cover" in p)) && plain.bare === null);
});

test("a part of the frame that depends on a cover is a fault without it", { skip }, () => {
  const s = new Sketch("tied", { scheme: SCHEME });
  const [hood, cord] = s.cover(() => {
    const beam = s.beam("32316", [0, 10, 0], "+x", { label: "hood" });
    return [beam, s.string([[beam, "hole0"], [0, 5, 0]], { label: "cord" })];
  });
  const gear = s.cover(() => s.on("x187", [40, 20, 0], "z", { up: "+y", label: "cover gear" }));
  s.hang("3700", "hole0", cord, { label: "hook" });
  s.part("87761", { hole0: [0, 0, 0], hole1: [6, 0, 0] }, { up: "+y", guide: { by: hood, along: "+x" }, label: "rack" });
  s.chain(gear, s.on("x187", [48, 20, 0], "z", { up: "+y" }), { label: "chain" });
  s.string([[0, 3, 0], [0, 4, 0]], { to: hood, label: "tie" });
  s.join([hood, s.beam("32316", [0, 10, 1], "+x", { label: "rail" })], { pins: 1, label: "peg" });
  s.brick("3001", [10, 0], 0, { label: "beside" });
  s.step("All");
  const m = s.build();
  assert.deepEqual(real(m), []);
  assert.deepEqual(real(m.bare!).map((f) => [f.label, f.message]), [
    ["hook", "it depends on cord, which is a cover"], ["rack", "it depends on hood, which is a cover"], ["chain", "it depends on cover gear, which is a cover"], ["tie", "it depends on hood, which is a cover"], ["peg", "it depends on hood, which is a cover"],
  ]);
  assert.deepEqual(m.bare!.flat().map((p) => p.label), ["x187", "rail", "beside"]);
});

test("a cover keeps its mark in a mirrored submodel, a submodel and a string in it too, and in a cover drawn inside another", { skip }, () => {
  const leaf = new Sketch("leaf");
  leaf.brick("3001", [0, 0], 0, { label: "leaf" });
  leaf.step("Leaf");
  const door = new Sketch("door");
  door.brick("3001", [0, 0], 3, { label: "door" });
  door.cover(() => {
    door.place(leaf, [0, 2, 0]);
    door.string([[0, 9, 0], [0, 10, 0]]);
  });
  door.step("Door");
  const s = new Sketch("house", { scheme: SCHEME });
  s.place(door, [0, 0, 0], { mirror: "x" });
  s.cover(() => {
    s.cover(() => s.brick("3001", [20, 0], 0, { label: "inner" }));
    s.brick("3001", [20, 0], 3, { label: "outer" });
  });
  s.step("House");
  const { parts, strands } = toModelJson(s.build());
  assert.deepEqual(parts.map((p) => [p.label, p.cover === true]).sort(), [["door", false], ["inner", true], ["leaf", true], ["outer", true]]);
  assert.deepEqual(strands.map((t) => t.cover), [true]);
});

test("a strut of a submodel that stands as a cover alone is chosen after the frame", { skip }, () => {
  const bay = new Sketch("bay");
  bay.strut([0, 5, 0], [10, 5, 0], { label: "bay beam" });
  bay.step("Bay");
  owning({ "41239": 3, "3001": 1 }, () => {
    const s = new Sketch("hall", { scheme: SCHEME });
    s.brick("3001", [0, 0], 0);
    s.cover(() => s.place(bay, [0, 0, 0]));
    s.step("Hall");
    const m = s.build();
    assert.deepEqual([m.flat().filter((p) => p.label === "bay beam").map((p) => p.part.id), real(m)], [["41239"], []]);
  });
});

test("a part of the frame that depends on a part of a submodel placed as a cover is a fault without it", { skip }, () => {
  const door = new Sketch("door");
  const beam = door.beam("32316", [0, 0, 0], "+x", { label: "door" });
  door.step("Door");
  const s = new Sketch("house", { scheme: SCHEME });
  s.brick("3001", [0, 0], 0);
  const placed = s.cover(() => s.place(door, [0, 10, 0], { label: "cap" }));
  s.string([[0, 3, 0], [0, 4, 0]], { to: placed.of(beam), label: "tie" });
  s.step("House");
  assert.deepEqual(real(s.build().bare!).map((f) => [f.label, f.message]), [["tie", "it depends on cap/door, which is a cover"]]);
});

test("a cover that takes a point of the frame turns none of it, and is told where the frame does not lay it so", { skip }, () => {
  // An L beam that the pin at its short leg turns down, whose leg points up as it is drawn first; with `up` nothing about it is open.
  const frame = (s: Sketch, up?: Dir): Ref => {
    const leg = s.beam("32526", [0, 0, 0], "+x", { label: "leg", up });
    for (const at of [[0, 0, 0.5], [4, -2, 0.5]] as Point[]) s.on("2780", at, "z", { label: "pin" });
    return leg;
  };
  const takes: [string, (s: Sketch, leg: Ref) => void][] = [
    ["a cover takes its hole6 where the frame does not lay it", (s, leg) => void s.on("2780", leg.hole("hole6"), "z", { label: "cap" })],
    ["a cover takes its hole6 where the frame does not lay it", (s, leg) => void s.string([[leg, "hole6"], [9, 9, 9]], { label: "cord" })],
    ["a cover is joined to it where the frame does not lay it", (s, leg) => s.join([leg, s.beam("32524", [0, 0, -1], "+x", { label: "hood" })])],
    ["", (s, leg) => void s.on("2780", leg.hole(0), "z", { label: "cap" })],
  ];
  const draw = (within: boolean, take: (s: Sketch, leg: Ref) => void, covering: boolean, up?: Dir): Model => {
    const s = new Sketch("model", { scheme: SCHEME, stepLimit: null });
    const arm = new Sketch("arm");
    let leg = frame(within ? arm : s, up);
    if (within) {
      arm.step("Arm");
      leg = s.place(arm, [4, 0, 0], { mirror: "x" }).of(leg);
    } else s.brick("3001", [20, 20], 0);
    if (covering) s.cover(() => take(s, leg));
    s.step("All");
    return s.build();
  };
  for (const within of [false, true]) for (const [message, take] of takes) {
    const [m, alone] = [draw(within, take, true), draw(within, take, false)];
    assert.deepEqual(standing(frameOf(m)), standing(alone.flat()), message);
    assert.deepEqual(standing(m.bare!.flat()), standing(alone.flat()), message);
    assert.deepEqual(real(m).map((f) => f.message), message ? [message] : []);
    assert.equal(real(m).every((f) => f.label === (within ? "arm/leg" : "leg") && f.line !== undefined), true);
    assert.deepEqual([real(m.bare!), real(alone)], [[], []]);
    assert.deepEqual(real(draw(within, take, true, "+z")).map((f) => f.message), [], "with its way round given");
  }
});

test("a cover in a submodel turns no part of the frame, whether the submodel is placed as a cover or draws it as one", { skip }, () => {
  for (const drawn of [false, true]) {
    const lever = new Sketch("lever");
    const beam = (): unknown => lever.beam("60483", [0, 0, 0], "+x", { axis: "z", label: "cap lever" });
    if (drawn) lever.cover(beam);
    else beam();
    lever.brick("3001", [20, 20], 0);
    lever.step("Lever");
    const s = new Sketch("shaft", { scheme: SCHEME, stepLimit: null });
    s.beam("32316", [0, 15, 0], "+x", { axis: "z" });
    s.on("3705", [2, 15, 0], "z", { label: "axle" });
    const place = (): unknown => s.at([2, 15, 1], { rotate: ["z", 20] }, () => s.place(lever, [0, 0, 0]));
    if (drawn) place();
    else s.cover(place);
    s.step("Shaft");
    const m = s.build();
    assert.deepEqual(standing(frameOf(m)), standing(m.bare!.flat()), drawn ? "drawn as a cover" : "placed as one");
  }
});

test("a cover in a model without a scheme is a fault", () => {
  const s = new Sketch("plain");
  s.brick("3001", [0, 0], 0);
  s.cover(() => {
    s.brick("3001", [0, 0], 3, { label: "hood" });
    s.brick("3001", [0, 0], 6, { label: "top" });
  });
  s.step("Bricks");
  const m = s.build();
  assert.deepEqual(m.faults.map((f) => [f.label, f.message, f.fix]), [["hood", "hood is a cover, and the model states no scheme", "State the colours of CONCEPT.md as `scheme` on the model's sketch."]]);
  assert.equal(typeof m.faults[0].line, "number");
});

test("a fault of a cover is none of the frame", { skip }, () => {
  const s = new Sketch("faulty", { scheme: SCHEME });
  s.brick("3001", [0, 0], 0);
  s.step("Frame");
  s.cover(() => {
    s.part("71709", {}, { label: "panel" });
    s.brick("3001", [0, 0], 3);
  });
  const m = s.build();
  assert.deepEqual([real(m).length, real(m.bare!)], [2, []]);
});

test("a model without covers is built once", { skip }, () => {
  const s = new Sketch("once", { scheme: SCHEME });
  s.brick("3001", [0, 0], 0);
  s.step("Brick");
  assert.equal(s.build().bare, null);
});

test("a check without covers says so, has a folder of its own and passes over the .mpd", { skip }, async () => {
  const out = join(root, "out");
  const file = join(mkdtempSync(join(root, "model-")), "model.ts");
  const module: ModelModule = { default: () => covered({ lock: true }), poses: { up: () => covered({ arm: 45, frame: "loose brick" }) } };
  writeFileSync(file, "export {};\n");
  writeFileSync(join(file, "..", `${file.split("/").at(-2)}.mpd`), "0 other\n");
  const bare = await checkModule("covered", module, { out, bare: true });
  assert.deepEqual(bare.reports.map((r) => [r.bare, r.pose, r.ok]), [[true, undefined, true], [true, "up", false]]);
  assert.ok(bare.models.every((j) => j!.parts.every((p) => !p.cover)));
  assert.equal(bare.file, join(out, "covered-bare/report.json"));
  for (const f of ["covered-bare/model.json", "covered-bare-up/model.json"]) assert.ok(existsSync(join(out, f)), f);
  assert.ok(!existsSync(join(out, "covered")));
  assert.match(shortReport(bare.reports, bare.models, bare.file), /^covered without covers: PASSES.*[^]*^covered without covers, pose up: FAILS/m);
  const codes = async (options: { bare?: boolean }): Promise<string[]> => (await checkModule("covered", module, { out, ...options }, file)).reports.flatMap((r) => r.checks.flatMap((c) => c.findings.map((f) => f.code)));
  assert.ok((await codes({})).includes("mpd-differs") && (await codes({})).includes("locked"));
  assert.ok(!(await codes({ bare: true })).includes("mpd-differs"));
});
