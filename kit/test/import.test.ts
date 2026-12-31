import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { getPart, loadCatalog } from "../../engine/src/catalog/load.ts";
import type { CatalogPart } from "../../engine/src/catalog/types.ts";
import { checkModule, runChecks } from "../../engine/src/checks/run.ts";
import type { ModelModule } from "../../engine/src/checks/run.ts";
import type { Report } from "../../engine/src/checks/report.ts";
import { toModelJson } from "../../engine/src/dsl/export.ts";
import { pieceLines, toMpd } from "../../engine/src/dsl/ldraw-output.ts";
import { Model, partFor } from "../../engine/src/dsl/model.ts";
import type { End, PartOptions, Placed } from "../../engine/src/dsl/model.ts";
import type { Placement } from "../../engine/src/dsl/placement.ts";
import { joined, worldConnector } from "../../engine/src/dsl/seat.ts";
import { importDocument, MAX_BYTES, readImport, writeImport } from "../../engine/src/import/import.ts";
import type { Imported } from "../../engine/src/import/import.ts";
import { mapRefs, partIndex } from "../../engine/src/import/map.ts";
import { ImportError, parseLdraw } from "../../engine/src/import/parse.ts";
import type { LdrawRef } from "../../engine/src/import/parse.ts";
import { IDENTITY, mulMat, rotationAbout, transpose, unit } from "../../engine/src/math.ts";
import type { Mat3, Vec3 } from "../../engine/src/math.ts";
import { APP, WORKSPACE_ENV } from "../../engine/src/paths.ts";
import { smallModels } from "../../test/fixtures/small-models.ts";
import { FIXTURE_WORKSPACE, NO_GEOMETRY } from "../../test/fixtures/workspace.ts";

const SMALL = join(APP, "test/fixtures/import/small.mpd");

const NESTED = `0 FILE main.ldr
0 Main model
0 Author: Someone
1 16 0 0 0 1 0 0 0 1 0 0 0 1 a.ldr
0 STEP
0 STEP
1 4 10 20 30 0 0 1 0 1 0 -1 0 0 3023.dat
2 24 0 0 0 10 0 0
3 16 0 0 0 1 0 0 0 1 0
0 ROTSTEP 0 0 0 ABS
0 NOFILE
0 FILE a.ldr
1 2 0 -8 0 1 0 0 0 1 0 0 0 1 B.LDR
1 1 0 0 0 1 0 0 0 1 0 0 0 1 3023.dat
0 NOFILE
0 FILE b.ldr
1 16 0 0 0 1 0 0 0 1 0 0 0 1 3023.dat
0 STEP
1 16 0 -8 0 1 0 0 0 1 0 0 0 1 3023.dat
0 NOFILE
`;

test("parsing reads files, steps and transforms, and leaves out lines of types 2 to 5", () => {
  const doc = parseLdraw(NESTED, "x.mpd");
  assert.equal(doc.main, "main.ldr");
  assert.deepEqual([...doc.files.keys()], ["main.ldr", "a.ldr", "b.ldr"]);
  const main = doc.files.get("main.ldr")!;
  assert.equal(main.title, "Main model");
  assert.equal(main.author, "Someone");
  assert.deepEqual(main.steps.map((s) => s.map((r) => r.file)), [["a.ldr"], ["3023.dat"]]);
  const plate = main.steps[1][0];
  assert.deepEqual(plate, { line: 7, color: 4, position: [10, 20, 30], rotation: [0, 0, 1, 0, 1, 0, -1, 0, 0], file: "3023.dat" });
  assert.deepEqual(doc.files.get("a.ldr")!.steps.map((s) => s.map((r) => r.file)), [["b.ldr", "3023.dat"]]);
  assert.equal(doc.files.get("b.ldr")!.steps.length, 2);
  assert.equal(parseLdraw("1 4 0 0 0 1 0 0 0 1 0 0 0 1 3023.dat\n", "plain.ldr").main, "plain.ldr");
  assert.throws(() => parseLdraw("1 4 0 0 x 1 0 0 0 1 0 0 0 1 3023.dat\n", "m.ldr"), /not a number/);
});

// Line 3 is rounded, lines 4, 5 and 9 are scaled and line 6 is mirrored; lines 7 and 8 refer to parts drawn in the file.
const ROUGH = `0 FILE rough.ldr
0 Rough model
1 4 0 0 0 0 1 0 -0.795 0 0.612 0.612 0 0.795 32316.dat
1 0 0 0 0 1 0 0 0 2.4 0 0 0 1 71533k03.dat
1 0 0 9 0 1 0 0 0 2.4 0 0 0 1 71533k03.dat
1 1 40 0 0 -1 0 0 0 1 0 0 0 1 3713.dat
1 2 80 0 0 1 0 0 0 1 0 0 0 1 1234 - 3023.dat
1 2 120 0 0 1 0 0 0 1 0 0 0 1 plate.ldr
1 2 160 0 0 1 0 0 0 1.2 0 0 0 1 group.ldr
0 FILE 1234 - 3023.dat
0 Plate 1 x 2
0 !LDRAW_ORG Unofficial_Part
1 16 0 4 0 6 0 0 0 1 0 0 0 -6 4-4cyli.dat
1 16 0 4 0 x 0 0 0 1 0 0 0 -6 4-4cyli.dat
0 FILE plate.ldr
0 Plate 1 x 2, drawn by hand
0 !LDRAW_ORG Unofficial_Part
1 16 0 4 0 6 0 0 0 1 0 0 0 6 4-4cyli.dat
0 FILE group.ldr
1 16 0 0 0 1 0 0 0 1 0 0 0 1 3023.dat
1 16 0 8 0 1 0 0 0 1 0 0 0 1 inner.ldr
0 FILE inner.ldr
1 16 0 0 0 1 0 0 0 1 0 0 0 1 3023.dat
1 16 0 8 0 1 0 0 0 1 0 0 0 1 3023.dat
`;

const only = (transform: string): LdrawRef => parseLdraw(`1 4 ${transform} 3023.dat\n`, "m.ldr").files.get("m.ldr")!.steps[0][0];

test("a rounded rotation is read as the exact one, and a scaled or mirrored line keeps its transform and says so", () => {
  const refs = parseLdraw(ROUGH, "x.mpd").files.get("rough.ldr")!.steps[0];
  assert.deepEqual(refs.map((r) => r.fault), [undefined, "scaled", "scaled", "mirrored", undefined, undefined, "scaled"]);
  assert.deepEqual(refs[1].rotation, [1, 0, 0, 0, 2.4, 0, 0, 0, 1]);
  assert.deepEqual(refs[3].rotation, [-1, 0, 0, 0, 1, 0, 0, 0, 1]);
  const [rounded] = refs;
  mulMat(rounded.rotation, transpose(rounded.rotation)).forEach((v, i) => assert.ok(Math.abs(v - IDENTITY[i]) < 1e-12, `entry ${i} of the product is ${v}`));
  [0, 1, 0, -0.795, 0, 0.612, 0.612, 0, 0.795].forEach((v, i) => assert.ok(Math.abs(v - rounded.rotation[i]) < 0.005, `entry ${i} moved from ${v} to ${rounded.rotation[i]}`));
  assert.deepEqual(only("1 2 3 0 0 -1 0 1 0 1 0 0"), { line: 1, color: 4, position: [1, 2, 3], rotation: [0, 0, -1, 0, 1, 0, 1, 0, 0], file: "3023.dat" });
  assert.equal(only("0 0 0 -0.706 -0.711 0.035 -0.706 0.703 0.035 -0.049 0.049 -0.999").fault, undefined);
  assert.equal(only("0 0 0 1 0 0 0 1.06 0 0 0 1").fault, "scaled");
});

test("a part drawn inside the file is read as the part its number names, not as a submodel", () => {
  const doc = parseLdraw(ROUGH, "x.mpd");
  assert.equal(doc.main, "rough.ldr");
  assert.deepEqual([...doc.files.keys()], ["rough.ldr", "group.ldr", "inner.ldr"]);
  const { model, skipped } = importDocument(doc, { language: "en", skipUnknown: true });
  assert.deepEqual(model.flat().map((p) => p.part.id), ["32316", "3023"]);
  assert.deepEqual(skipped.filter((u) => !u.fault), [{ ldraw: "plate.ldr", count: 1, lines: [8] }]);
  const drawings = ROUGH.slice(ROUGH.indexOf("0 FILE 1234"), ROUGH.indexOf("0 FILE group.ldr"));
  assert.throws(() => parseLdraw(drawings, "x.mpd"), /holds no model/);
  assert.equal(parseLdraw(`${drawings}${NESTED}`, "x.mpd").main, "main.ldr");
});

test("scaled and mirrored lines stop the import with their reason, and are left out and counted when unknown parts are skipped", () => {
  const doc = parseLdraw(ROUGH, "x.mpd");
  assert.throws(() => importDocument(doc, { language: "en" }), (e: unknown) => {
    assert.ok(e instanceof ImportError);
    for (const s of ["71533k03, scaled (2x, lines 4, 5)", "3713, mirrored (1x, line 6)", "plate.ldr (1x, line 8)", "group.ldr, scaled, a submodel of 3 parts (1x, line 9)", "--skip-unknown"]) assert.ok(e.message.includes(s), `${s} in: ${e.message}`);
    return true;
  });
  assert.deepEqual(importDocument(doc, { language: "en", skipUnknown: true }).skipped, [
    { ldraw: "71533k03", count: 2, lines: [4, 5], fault: "scaled" },
    { ldraw: "3713", count: 1, lines: [6], fault: "mirrored" },
    { ldraw: "plate.ldr", count: 1, lines: [8] },
    { ldraw: "group.ldr", count: 1, lines: [9], fault: "scaled", holds: 3 },
  ]);

  const loop = "0 FILE a.ldr\n1 4 0 0 0 1 0 0 0 1 0 0 0 1 3023.dat\n1 4 0 0 0 1 0 0 0 2 0 0 0 1 3023.dat\n1 16 0 0 0 1 0 0 0 2 0 0 0 1 a.ldr\n";
  const { model, skipped } = importDocument(parseLdraw(loop, "x.mpd"), { language: "en", skipUnknown: true });
  assert.equal(model.flat().length, 1, "a scaled line of the file itself is left out, not followed");
  assert.deepEqual(skipped, [{ ldraw: "3023", count: 1, lines: [3], fault: "scaled" }, { ldraw: "a.ldr", count: 1, lines: [4], fault: "scaled", holds: 2 }]);
});

test("a file up to 50 MB is read, and a larger one is refused before it is", () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-import-"));
  try {
    const drawn = join(dir, "drawn.ldr");
    writeFileSync(drawn, `1 4 0 0 0 1 0 0 0 1 0 0 0 1 3023.dat\n${"2 24 0 0 0 10 0 0\n".repeat(350_000)}`);
    assert.equal(readImport(drawn, { language: "en" }).model.flat().length, 1);
    const huge = join(dir, "huge.ldr");
    writeFileSync(huge, "");
    truncateSync(huge, MAX_BYTES + 1);
    assert.throws(() => readImport(huge, { language: "en" }), (e: unknown) => e instanceof ImportError && /over 50 MB/.test(e.message));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an imported document keeps its submodels, resolves inherited colours and numbers its steps per file", () => {
  const { model, title, author } = importDocument(parseLdraw(NESTED, "x.mpd"), { language: "de" });
  assert.equal(model.name, "main");
  assert.equal(title, "Main model");
  assert.equal(author, "Someone");
  assert.deepEqual(model.steps.map((s) => s.text), ["Schritt 1", "Schritt 2"]);
  const flat = model.flat();
  assert.deepEqual(flat.map((p) => [p.key, p.part.id, p.color]), [
    ["p0", "3023", 4], ["a@0/p0", "3023", 1], ["a@0/b@0/p0", "3023", 2], ["a@0/b@0/p1", "3023", 2],
  ]);
  assert.deepEqual(flat.find((p) => p.key === "a@0/b@0/p1")!.position, [0, -16, 0]);
  assert.deepEqual(model.instances[0].model.instances[0].model.steps.map((s) => s.text), ["Schritt 1", "Schritt 2"]);
  assert.throws(() => importDocument(parseLdraw("0 FILE a.ldr\n1 16 0 0 0 1 0 0 0 1 0 0 0 1 b.ldr\n0 FILE b.ldr\n1 16 0 0 0 1 0 0 0 1 0 0 0 1 a.ldr\n", "x.mpd")), /contains itself/);
});

test("submodels without parts count towards the limit, and one of them changes nothing in the model", () => {
  const at = "1 16 0 0 0 1 0 0 0 1 0 0 0 1";
  const levels = Array.from({ length: 14 }, (_, i) => `0 FILE l${i}.ldr\n${at} l${i + 1}.ldr\n${at} l${i + 1}.ldr\n0 NOFILE\n`).join("");
  assert.throws(() => importDocument(parseLdraw(`${levels}0 FILE l14.ldr\n0 NOFILE\n`, "x.mpd")), /over 5000 parts/);
  const { model } = importDocument(parseLdraw(`0 FILE main.ldr\n${at} 3023.dat\n0 STEP\n${at} empty.ldr\n0 STEP\n1 16 0 -8 0 1 0 0 0 1 0 0 0 1 3023.dat\n0 NOFILE\n0 FILE empty.ldr\n0 NOFILE\n`, "x.mpd"));
  assert.equal(model.steps.length, 3);
});

test("an imported submodel holds its own connections, and the model only those between its submodels and parts", () => {
  const { model } = importDocument(parseLdraw(NESTED, "x.mpd"), { language: "en" });
  const a = model.instances[0].model;
  const b = a.instances[0].model;
  const ends = (m: Model): string[] => [...new Set(m.connections.map((c) => `${c.a.part} on ${c.b.part}`))];
  assert.deepEqual([ends(model), ends(a), ends(b)], [[], ["p0 on b@0/p0"], ["p1 on p0"]]);
  assert.deepEqual([...new Set(model.flatConnections().map((c) => `${c.a.part} on ${c.b.part}`))].sort(), ["a@0/b@0/p1 on a@0/b@0/p0", "a@0/p0 on a@0/b@0/p0"]);
});

const ref = (file: string, line: number, position: Vec3 = [0, 0, 0], rotation: Mat3 = IDENTITY): LdrawRef => ({ line, color: 1, position, rotation, file });

test("mapping finds parts by LDraw id, BrickLink id and equivalence, and parts of several LDraw files at one transform", () => {
  const catalog = [...loadCatalog().values()];
  const index = partIndex(catalog);
  const ids = (refs: LdrawRef[]): string[] => mapRefs(refs, catalog, index).parts.map((p) => p.part.id);
  assert.deepEqual(ids([ref("3023b.dat", 1), ref("3023.dat", 2), ref("parts/3709b.dat", 3), ref("3709.dat", 4)]), ["3023", "3023", "3709", "3709"]);
  const wheel = mapRefs([ref("56145.dat", 1), ref("2780.dat", 2), ref("44309.dat", 3)], catalog, index);
  assert.deepEqual(wheel.parts.map((p) => [p.part.id, p.refs.map((r) => r.line)]), [["56145c01", [1, 3]], ["2780", [2]]]);
  const apart = mapRefs([ref("56145.dat", 1), ref("44309.dat", 2, [0, -8, 0])], catalog, index);
  assert.ok(!apart.parts.some((p) => p.part.id === "56145c01"));

  const fake = (id: string, ldraw: string, equivalentTo?: string[]): CatalogPart => ({ ...getPart("3023"), id, ldraw: [ldraw], ...(equivalentTo ? { equivalentTo } : {}) });
  const own = [fake("100a", "100a", ["100b"]), fake("200", "200x")];
  assert.deepEqual(mapRefs([ref("100b.dat", 1), ref("200.dat", 2), ref("300.dat", 3)], own, partIndex(own)).parts.map((p) => p.part.id), ["100a", "200"]);
});

test("a piece that bears its part's own number is not read as the whole part", () => {
  const index = partIndex(loadCatalog().values());
  assert.deepEqual(["92693c01", "92693c01-f2"].map((id) => index.get(id)?.id), [undefined, "92693c01"], "LDraw's 92693c01 is the body alone");
});

test("unknown parts stop the import with their id, count and lines, unless they are skipped", () => {
  const text = "1 4 0 0 0 1 0 0 0 1 0 0 0 1 3023.dat\n1 4 0 -8 0 1 0 0 0 1 0 0 0 1 99999.dat\n1 4 0 -16 0 1 0 0 0 1 0 0 0 1 99999.dat\n";
  assert.throws(() => importDocument(parseLdraw(text, "m.ldr"), { language: "en" }), (e: unknown) => e instanceof ImportError && /99999 \(2x, lines 2, 3\)/.test(e.message));
  const { model, skipped } = importDocument(parseLdraw(text, "m.ldr"), { language: "en", skipUnknown: true });
  assert.equal(model.flat().length, 1);
  assert.deepEqual(skipped, [{ ldraw: "99999", count: 2, lines: [2, 3] }]);
});

const ASKEW: Placement = { rotation: rotationAbout(unit([1, 2, 3]), 40), position: [100, -40, 20] };
// The lines of a part drawn as its pieces, in colour 4.
const drawn = (id: string, pose: PartOptions = {}, { rotation, position }: Placement = ASKEW): string[] => pieceLines(partFor(id, pose), 4, rotation, position);
const read = (lines: string[], skipUnknown = false): Imported => importDocument(parseLdraw(`${lines.join("\n")}\n`, "m.ldr"), { language: "en", skipUnknown });
const fileOf = (line: string): string => line.split(" ").at(-1)!;
// The line with its piece turned about the piece's own z axis and moved, or stretched along the piece's own y axis.
const redrawn = (line: string, { turn = 0, move = [0, 0, 0], stretch = 1 }: { turn?: number; move?: Vec3; stretch?: number }): string => {
  const t = line.split(" ");
  const n = t.slice(2, 14).map(Number);
  const rotation = mulMat(mulMat(n.slice(3) as Mat3, rotationAbout([0, 0, 1], turn)), [1, 0, 0, 0, stretch, 0, 0, 0, 1]);
  return [t[0], t[1], ...move.map((v, i) => n[i] + v), ...rotation, t[14]].join(" ");
};
const near = (a: readonly number[], b: readonly number[], within: number, of: string): void => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= within, `${of}: ${a.join(" ")} against ${b.join(" ")}`));

test("a universal joint, a shock absorber, an actuator and a turntable drawn as their pieces come back as one part in their pose", () => {
  const poses: [id: string, pose: PartOptions][] = [
    ["62520c01", { bend: [20, 10] }], ["62520c01", {}], ["9244c01", { bend: [-15, 5] }], ["731c05", { extension: 5 }], ["61927c01", { extension: 40 }], ["92693c01", { extension: 12.5 }],
    ["48452cx1", { bend: [0, 90] }], ["48452cx1", {}],
  ];
  for (const [id, pose] of poses) {
    for (const lines of [drawn(id, pose), drawn(id, pose).reverse()]) {
      const { model, skipped, assumed } = read(["1 4 0 500 0 1 0 0 0 1 0 0 0 1 3023.dat", ...lines]);
      const of = `${id} ${JSON.stringify(pose)} from ${lines.map(fileOf).join(" ")}`;
      assert.deepEqual([model.parts.map((p) => p.part.id), skipped, assumed], [["3023", id], [], []], of);
      const [, p] = model.parts;
      assert.equal(p.color, 4, of);
      assert.equal(p.part.slide?.at, partFor(id, pose).slide?.at, of);
      // Every connector stands where the drawn part has it; a universal joint may be read from its other yoke, which changes their names.
      const world = (at: Placement, part: CatalogPart): Vec3[] => part.connectors.filter((c) => c.group === null).map((c) => worldConnector({ ...at }, c).mid).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      world(p, p.part).forEach((v, i) => near(v, world(ASKEW, partFor(id, pose))[i], 0.01, of));
      if (lines[0] !== drawn(id, pose)[0]) continue;
      near(p.position, ASKEW.position, 1e-3, of);
      near(p.rotation, ASKEW.rotation, 1e-5, of);
      assert.deepEqual(p.part.bend, pose.bend, of);
    }
  }
  const [bush, ...rest] = drawn("61927c01", { extension: 40 });
  assert.deepEqual(read([redrawn(bush, { turn: 71 }), ...rest]).model.parts.map((p) => p.part.id), ["61927c01"], "an actuator's input turns in its body");
  const [cylinder, coil, rod] = drawn("731c05", { extension: 5 }, { rotation: IDENTITY, position: [0, 0, 0] });
  const extension = (move: Vec3): number[] => read([cylinder, coil, redrawn(rod, { move })], true).model.parts.map((p) => p.part.slide!.at);
  assert.deepEqual([[0.8, 0, 0], [1.2, 0, 0], [0, -5.9, 0], [0, -6.1, 0], [0, 10.9, 0], [0, 11.1, 0]].map((move) => extension(move as Vec3)), [[5], [], [0], [], [15], []], "a rod off its line or beyond its travel is another part's");
  const two = [...drawn("731c05", { extension: 5 }), ...drawn("731c05", { extension: 9 }, { ...ASKEW, position: [140, -40, 20] })];
  assert.deepEqual(read([two[0], two[3], two[1], two[4], two[5], two[2]]).model.parts.map((p) => [p.part.id, p.part.slide!.at]), [["731c05", 5], ["731c05", 9]], "each piece belongs to its own neighbour");
});

test("a yoke without its partner stays unknown, and a joint twisted by 20 degrees is not put together", () => {
  const left = (lines: string[]): [string[], string[]] => {
    const { model, skipped } = read(lines, true);
    return [model.parts.map((p) => p.part.id), skipped.map((u) => `${u.count}x ${u.ldraw}`)];
  };
  const [yoke, cross, far] = drawn("62520c01", { bend: [20, 10] });
  assert.deepEqual(left([yoke]), [[], ["1x 62520"]]);
  assert.deepEqual(left([yoke, cross]), [[], ["1x 62520", "1x 62519"]]);
  assert.deepEqual(left([yoke, cross, redrawn(far, { turn: 20 })]), [[], ["2x 62520", "1x 62519"]]);
  assert.deepEqual(left([yoke, cross, redrawn(far, { turn: 14 })]), [["62520c01"], []]);
  assert.deepEqual(left([yoke, cross, redrawn(far, { turn: 180 })]), [["62520c01"], []], "a yoke is the same half a turn round");
  assert.deepEqual(left([yoke, cross, redrawn(far, { move: [1.2, 0, 0] })]), [[], ["2x 62520", "1x 62519"]]);
  assert.deepEqual(left([yoke, far]), [["62520c01"], []], "the cross is not missed");
  assert.throws(() => read([yoke, cross]), /62520 \(1x, line 1\)/);
});

test("a spring whose coil is not named is taken as the first of its kind and said so", () => {
  const [cylinder, coil, rod] = drawn("731c05", { extension: 5 }, { rotation: IDENTITY, position: [0, 0, 0] });
  const taken = (lines: string[]): unknown[] => {
    const { model, skipped, assumed } = read(lines, true);
    return [model.parts.map((p) => p.part.id), skipped.map((u) => u.ldraw), assumed];
  };
  assert.deepEqual(taken([cylinder, coil, rod]), [["731c05"], [], []]);
  assert.deepEqual(taken([cylinder, rod]), [["731c04"], [], [{ part: "731c04", count: 1 }]]);
  assert.deepEqual(taken([cylinder, redrawn(coil, { move: [0, -14, 0] }), rod]), [["731c05"], [], []], "a coil drawn with the rod");
  assert.deepEqual(taken([cylinder, redrawn(coil, { stretch: 0.9 }), rod]), [["731c05"], [], []], "a coil drawn pressed together");
  assert.deepEqual(taken([cylinder, redrawn(coil, { move: [40, 0, 0] }), rod]), [["731c04"], ["70038"], [{ part: "731c04", count: 1 }]], "the coil of another part");
});

test("a section's licence is read, and one with a second, closed line is closed", () => {
  const line = "1 4 0 0 0 1 0 0 0 1 0 0 0 1 3023.dat";
  const CCAL = "0 !LICENSE Redistributable under CCAL version 2.0 : see CAreadme.txt";
  const licence = (...lines: string[]): unknown[] => {
    const file = parseLdraw(["0 FILE m.ldr", ...lines, line, "0 FILE other.ldr", "0 !LICENSE All rights reserved", line, ""].join("\n"), "x.mpd").files.get("m.ldr")!;
    return [file.licence, file.closed];
  };
  assert.deepEqual(licence(CCAL), ["Redistributable under CCAL version 2.0 : see CAreadme.txt", false]);
  assert.deepEqual(licence("0 !LICENSE Licensed under CC BY 4.0 : see CAreadme.txt"), ["Licensed under CC BY 4.0 : see CAreadme.txt", false]);
  assert.deepEqual(licence(CCAL, "0 !LICENSE Free for non-commercial use."), ["Free for non-commercial use.", true]);
  assert.deepEqual(licence("0 !LICENSE Free for non-commercial use.", CCAL), ["Free for non-commercial use.", true], "the line that is not open");
  assert.deepEqual(licence("0 !LICENSE Licensed under CC BY 2.0 and CC BY 4.0 : see CAreadme.txt"), ["Licensed under CC BY 2.0 and CC BY 4.0 : see CAreadme.txt", false]);
  assert.deepEqual(licence("0 !LICENSE CC BY 4.0 NC"), ["CC BY 4.0 NC", true], "a line counts as a whole");
  assert.deepEqual(licence("0 !LICENSE CC BY-NC 4.0"), ["CC BY-NC 4.0", true]);
  assert.deepEqual(licence(), [null, true]);
});

const at = (key: string, id: string, position: Vec3, rotation: Mat3 = IDENTITY): Placed => ({ key, part: getPart(id), color: 0, position, rotation });
// The connections found between the parts, each as the earlier part's connector and the later one's, a part by its key in `parts`.
const pairs = (parts: Placed[]): string[] => {
  const m = Model.fromPlacements("pairs", [{ text: "", items: parts }]);
  const name = (e: End): string => `${parts[m.parts.findIndex((p) => p.key === e.part)].key}.${e.connector}`;
  return m.connections.map((c) => `${name(c.b)}-${name(c.a)}`);
};

test("parts written with rounded rotations connect like exactly placed ones", () => {
  const connections = (k: number): number => {
    const turned = `${k} ${-k} 0 ${k} ${k} 0 0 0 1 3023.dat`;
    return importDocument(parseLdraw(`1 4 0 0 0 ${turned}\n1 4 ${8 * k} ${-8 * k} 0 ${turned}\n`, "m.ldr"), { language: "en" }).model.flatConnections().length;
  };
  assert.ok(connections(Math.SQRT1_2) > 0);
  assert.equal(connections(0.707), connections(Math.SQRT1_2));
});

const PIN_UP = rotationAbout([0, 0, 1], -90); // 2780's end1 up

test("coinciding connectors: a pin in a hole, an axle through two beams, a stud on an anti-stud, and near misses outside tolerance", () => {
  const beam = at("beam", "32524", [0, 0, 0]);
  const pin = (y: number, rotation = PIN_UP): Placed => at("pin", "2780", [0, y, -60], rotation);
  assert.deepEqual(pairs([beam, pin(-10)]), ["beam.hole0-pin.end0"]);
  assert.deepEqual(pairs([beam, at("pin", "2780", [0.6, -10, -60], PIN_UP)]), [], "0.6 LDU off the line");
  assert.deepEqual(pairs([beam, pin(-10, rotationAbout([0, 0, 1], -91.5))]), [], "1.5 degrees off the axis");
  assert.deepEqual(pairs([beam, pin(-10, rotationAbout([0, 0, 1], -90.8))]), ["beam.hole0-pin.end0"], "0.8 degrees off the axis");
  assert.deepEqual(pairs([beam, pin(-23)]), [], "end0 overlaps the hole by 7 of 18 LDU");
  assert.deepEqual(pairs([beam, pin(-19)]), ["beam.hole0-pin.end0"], "end0 overlaps the hole by 11 of 18 LDU");

  const upper = at("upper", "32524", [0, -20, 0]);
  const axle = at("axle", "3705", [0, -10, 0], rotationAbout([0, 0, 1], 90));
  assert.deepEqual(pairs([beam, upper, axle]), ["beam.hole3-axle.axle0", "upper.hole3-axle.axle0"]);

  const [low, high] = [at("low", "3023", [0, 0, 0]), at("high", "3023", [0, -8, 0])];
  assert.deepEqual(pairs([low, high]).sort(), ["low.stud0-high.antistud0", "low.stud1-high.antistud1"]);
  assert.deepEqual(pairs([low, at("lifted", "3023", [0, -8.6, 0])]), [], "0.6 LDU above the studs");
  const [stud] = low.part.connectors.filter((c) => c.type === "stud");
  const [anti] = high.part.connectors.filter((c) => c.type === "anti-stud");
  assert.equal(joined(worldConnector(low, stud), worldConnector(high, anti)), true);
});

test("an axle one stud deep in a three-stud axle joiner is connected, and one less deep is not", () => {
  const joiner = at("joiner", "26287", [0, 0, 0]); // its axle hole runs from z -30 to 30
  const axle = (depth: number): Placed => at("axle", "3705", [0, 0, 70 - depth], rotationAbout([0, 1, 0], 90));
  assert.deepEqual(pairs([joiner, axle(20)]), ["joiner.axlehole0-axle.axle0"]);
  assert.deepEqual(pairs([joiner, axle(19)]), []);
  const post = at("post", "62462", [0, 0, 0]); // its round hole runs from x -20 to 20
  const along = (depth: number): Placed => at("axle", "3705", [60 - depth, 0, 0]);
  assert.deepEqual(pairs([post, along(20.1)]), ["post.hole0-axle.axle0"]);
  assert.deepEqual(pairs([post, along(20)]), [], "a round hole still needs half its length");
});

test("connectors are joined at more than half of the shorter one", () => {
  const beam = at("beam", "32524", [0, 0, 0]); // hole0 runs from y -10 to 10
  assert.equal(beam.part.connectors.find((c) => c.name === "hole0")!.length, 20);
  const axle = (depth: number): Placed => at("axle", "3705", [0, 50 - depth, -60], rotationAbout([0, 0, 1], 90)); // 80 LDU long, its upper end `depth` below the hole's lower mouth
  assert.deepEqual(pairs([beam, axle(10)]), []);
  assert.deepEqual(pairs([beam, axle(10.1)]), ["beam.hole0-axle.axle0"]);
});

// Measured differences between each model and its import: the crane's weight hangs on a string and another holds its boom, and an LDraw file holds strings only as lines; and the wheel may buy a part, which no LDraw file says.
const EXPECTED: Record<string, Record<string, number>> = {
  "rolling-chassis": {},
  "tracked-vehicle": {},
  crane: { "connection/error/floating": 1, "kinematics/warning/loose": 2 },
  wheel: { "inventory/error/shortfall": 1 },
};

const findings = (r: Report): Map<string, number> => {
  const out = new Map<string, number>();
  for (const c of r.checks) for (const f of c.findings) if (f.severity !== "info") out.set(`${c.check}/${f.severity}/${f.code}`, (out.get(`${c.check}/${f.severity}/${f.code}`) ?? 0) + 1);
  return out;
};

for (const name of Object.keys(EXPECTED)) {
  test(`round trip: ${name}.mpd imports with every part placed, every declared mate inferred and the measured check findings`, { skip: NO_GEOMETRY }, async () => {
    const generated = new Map(await smallModels()).get(name)!.default();
    const imported = importDocument(parseLdraw(toMpd(generated), `${name}.mpd`), { language: "en" }).model;
    const [g, m] = [generated.flat(), imported.flat()];
    assert.equal(m.length, g.length);
    const same = (a: Placed, b: Placed): boolean => a.part.id === b.part.id && a.color === b.color
      && a.position.every((v, i) => Math.abs(v - b.position[i]) < 1e-3) && a.rotation.every((v, i) => Math.abs(v - b.rotation[i]) < 1e-5);
    const free = new Set(m);
    const image = new Map<string, string>();
    for (const p of g) {
      const q = [...free].find((x) => same(p, x));
      assert.ok(q, `${p.key} (${p.part.id}) has no imported part at its placement`);
      free.delete(q);
      image.set(p.key, q.key);
    }
    const pair = (a: string, b: string): string => [a, b].sort().join("|");
    const inferred = new Set(imported.flatConnections().map((c) => pair(`${c.a.part}.${c.a.connector}`, `${c.b.part}.${c.b.connector}`)));
    const missing = generated.flatConnections().filter((c) => c.relation === "mate")
      .filter((c) => !inferred.has(pair(`${image.get(c.a.part)}.${c.a.connector}`, `${image.get(c.b.part)}.${c.b.connector}`)));
    assert.deepEqual(missing, []);

    const [before, after] = [findings(runChecks(toModelJson(generated))), findings(runChecks(toModelJson(imported)))];
    const diff: Record<string, number> = {};
    for (const k of new Set([...before.keys(), ...after.keys()])) {
      const d = (after.get(k) ?? 0) - (before.get(k) ?? 0);
      if (d !== 0) diff[k] = d;
    }
    assert.deepEqual(diff, EXPECTED[name]);
  });
}

test("brickineer import writes source.mpd, model.ts and SOURCE.md, and the hand-written fixture passes its checks", { skip: NO_GEOMETRY }, async () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-import-"));
  const previous = process.env[WORKSPACE_ENV];
  try {
    for (const f of ["brickineer.json", "settings.json", "catalog/catalog.json", "inventory/inventory.csv", "inventory/inventory-by-part.csv"]) {
      mkdirSync(join(dir, f, ".."), { recursive: true });
      copyFileSync(join(FIXTURE_WORKSPACE.dir, f), join(dir, f));
    }
    mkdirSync(join(dir, "node_modules"));
    symlinkSync(APP, join(dir, "node_modules/brickineer"), "dir");
    process.env[WORKSPACE_ENV] = dir;
    const { dir: modelDir, imported } = writeImport(SMALL, { name: "small", sourceUrl: "https://example.org/small", licence: "CC BY 4.0" });
    assert.equal(modelDir, join(dir, "models/small"));
    assert.equal(imported.model.flat().length, 9);
    assert.equal(readFileSync(join(modelDir, "source.mpd"), "utf8"), readFileSync(SMALL, "utf8"));
    const source = readFileSync(join(modelDir, "SOURCE.md"), "utf8");
    for (const s of ["small.mpd", "Test Author", "https://example.org/small", "CC BY 4.0"]) assert.ok(source.includes(s), s);
    assert.throws(() => writeImport(SMALL, { name: "small" }), /exists already/);
    assert.throws(() => writeImport(SMALL, { name: "Small Frame" }), /model name/);

    const coloured = join(dir, "coloured.mpd");
    const plate = (colour: string, x: number): string => `1 ${colour} ${x} 0 0 1 0 0 0 1 0 0 0 1 3023.dat\n`;
    writeFileSync(coloured, `0 FILE coloured.ldr\n${plate("0x2FF8800", 0)}${plate("4", 100)}${plate("1.5", 200)}${plate("16", 300)}${plate("0x2ff8800", 400)}0 NOFILE\n`);
    assert.throws(() => writeImport(coloured, { name: "coloured" }), /0x2FF8800 \(2x, lines 2, 6\); 1\.5 \(1x, line 4\)\./);
    assert.equal(existsSync(join(dir, "models/coloured")), false);
    assert.equal(readImport(coloured).model.flat().length, 5, "a model imported before still builds");

    const rough = join(dir, "rough.mpd");
    const unknown = Array.from({ length: 60 }, (_, i) => `1 4 0 0 0 1 0 0 0 1 0 0 0 1 unknown${i}.dat\n`).join("");
    const spring = drawn("731c05").filter((line) => fileOf(line) !== "70038.dat").map((line) => `${line}\n`).join("");
    writeFileSync(rough, ROUGH.replace("0 FILE 1234 - 3023.dat\n", (section) => `${unknown}${spring}${section}`));
    assert.throws(() => writeImport(rough, { name: "rough" }), /unknown59 \(1x, line 69\)/);
    assert.equal(existsSync(join(dir, "models/rough")), false);
    const run = spawnSync(process.execPath, [join(APP, "bin/brickineer.ts"), "import", rough, "--name", "rough", "--skip-unknown"], { encoding: "utf8" });
    for (const s of ["71533k03, scaled (2x, lines 4, 5)", "3713, mirrored (1x, line 6)", "group.ldr, scaled, a submodel of 3 parts (1x, line 9)", "unknown59 (1x, line 69)"]) assert.ok(run.stderr.includes(`left out ${s}\n`), `${s} in: ${run.stderr}`);
    assert.ok(run.stderr.includes("took 731c04 for 1 shock absorber whose spring the file does not name\n"), run.stderr);
    const left = readFileSync(join(dir, "models/rough/SOURCE.md"), "utf8");
    for (const s of ["71533k03, scaled (2x); ", "3713, mirrored (1x); ", "group.ldr, scaled, a submodel of 3 parts (1x); ", "unknown59 (1x)", "- assumed: 731c04 (1x)\n"]) assert.ok(left.includes(s), `${s} in: ${left}`);

    const module = (await import(pathToFileURL(join(modelDir, "model.ts")).href)) as ModelModule & { title: string; language: string; functions: string[] };
    assert.equal(module.title, "Small frame");
    assert.deepEqual(module.functions, []);
    const [report] = (await checkModule("small", module, { out: join(dir, "out") })).reports;
    assert.equal(report.ok, true, JSON.stringify(report.checks.flatMap((c) => c.findings.filter((f) => f.severity === "error"))));
    const model = module.default();
    assert.equal(module.language, "de");
    assert.deepEqual(model.steps.map((s) => s.text), ["Schritt 1", "Schritt 2", "Schritt 3"]);
    assert.deepEqual(model.instances.map((i) => [i.name, i.model.name]), [["frame@0", "frame"], ["frame-2@1", "frame-2"]]);
    assert.deepEqual(model.flatConnections().map((c) => c.relation), Array(9).fill("mate"));
  } finally {
    if (previous === undefined) delete process.env[WORKSPACE_ENV];
    else process.env[WORKSPACE_ENV] = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});
