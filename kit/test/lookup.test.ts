import { after, test } from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { categoryOf } from "../parts/category.ts";
import { gearsOnShafts } from "../motion/gear-facts.ts";
import { findMeshes } from "../motion/gears.ts";
import { chainOffsets, crossings, meshOffsets, wormOffsets } from "../motion/offsets.ts";
import type { ChainOffset, GridRow } from "../motion/offsets.ts";
import { RACK_LINE, RACK_WIDE, rackOffsOf } from "../motion/rack.ts";
import { gearsOf, SPUR_LIKE } from "../motion/teeth.ts";
import { COLOURS } from "../looks/colours.ts";
import { limitOf } from "../parts/limits.ts";
import { STUD } from "../parts/measures.ts";
import { boreOf } from "../../engine/src/catalog/gears.ts";
import { cableOf, ribbonOf, socketsOf, stallMost } from "../../engine/src/catalog/limits.ts";
import { catalogPart, getPart, loadCatalog, usable } from "../../engine/src/catalog/load.ts";
import type { CatalogConnector, CatalogPart } from "../../engine/src/catalog/types.ts";
import { findCollisions } from "../../engine/src/checks/collision.ts";
import { checkInventory, partLimits } from "../../engine/src/checks/inventory.ts";
import type { BomLine } from "../../engine/src/checks/inventory.ts";
import { networkOf } from "../../engine/src/checks/mechanism/network.ts";
import { builtZones } from "../../engine/src/checks/mechanism/zones.ts";
import type { MotionReport } from "../../engine/src/checks/motion.ts";
import type { CheckName } from "../../engine/src/checks/report.ts";
import { runChecks } from "../../engine/src/checks/run.ts";
import { ModelView } from "../../engine/src/checks/view.ts";
import { toModelJson } from "../../engine/src/dsl/export.ts";
import { Model } from "../../engine/src/dsl/model.ts";
import type { PartAt, Placed } from "../../engine/src/dsl/model.ts";
import { worldConnector } from "../../engine/src/dsl/seat.ts";
import { inWords, knowledge, known, sentence } from "../../engine/src/knowledge/load.ts";
import { kit } from "../../engine/src/kit.ts";
import { frameOf, mulMat, mulVec, scaleVec, subVec, transpose } from "../../engine/src/math.ts";
import type { Vec3 } from "../../engine/src/math.ts";
import { factLines } from "../../engine/src/lookup/knowledge.ts";
import { lookup, MAX_ANSWER } from "../../engine/src/lookup/lookup.ts";
import { APP, WORKSPACE_ENV, workspacePaths } from "../../engine/src/paths.ts";
import { partsCard } from "../../engine/src/sketch/card.ts";
import { factsOf, factText, joining, standing } from "../../engine/src/sketch/facts.ts";
import type { Fact } from "../../engine/src/sketch/facts.ts";
import { cardOf } from "../../engine/src/sketch/mechanisms/card.ts";
import { MECHANISMS } from "../mechanisms/index.ts";
import { Sketch } from "../../engine/src/sketch/sketch.ts";
import type { Dir, Point, Ref } from "../../engine/src/sketch/sketch.ts";
import { flip, heading, toLdu, toStuds } from "../../engine/src/sketch/units.ts";
import { linkApp } from "../../engine/src/doctor.ts";
import { covered } from "../../test/fixtures/rigs/covered.ts";
import { sequential } from "../../test/fixtures/rigs/sequential.ts";
import type { Layout } from "../../test/fixtures/rigs/sequential.ts";
import { copyWorkspace, FIXTURE_WORKSPACE, NO_GEOMETRY, NO_STOCK } from "../../test/fixtures/workspace.ts";
import { buildRollingChassis } from "../../test/fixtures/workspace/models/rolling-chassis/model.ts";

const own = workspacePaths(mkdtempSync(join(tmpdir(), "brickineer-lookup-")));
after(() => rmSync(own.dir, { recursive: true, force: true }));

const GRIDS: GridRow[] = ["bricks", "plates", "beams"];

// The meshes and near misses of what is drawn, as the gear check reads them: kind and how far beyond the rule it is wide.
function meshed(draw: (s: Sketch) => void): unknown {
  const s = new Sketch("pair");
  draw(s);
  s.step("");
  const model = s.build();
  assert.deepEqual(model.faults, []);
  const { meshes, nearMisses } = findMeshes(gearsOf(new ModelView(toModelJson(model))).gears);
  return [meshes.map((m) => [m.kind, m.wide]), nearMisses.length];
}
const mesh = (kind: string): unknown => [[[kind, undefined]], 0];

test("every offset look-up gives is a mesh the gear check accepts, without a warning", () => {
  const limit = partLimits();
  const spurs = gearsOnShafts([...loadCatalog().values()].filter((p) => usable(p) && limit(p).limit > 0)).filter((g) => SPUR_LIKE.has(g.type));
  assert.ok(spurs.length > 10);
  // A gear on an upright shaft, its teeth in the plane y 0; the turntable by the middle of its toothed ring.
  const upright = (s: Sketch, id: string, [x, z]: [number, number]): void => {
    const y = -20.5 / 20;
    if (getPart(id).joint?.kind === "turntable") s.part(id, { hole4: [x - 2, y, z], hole10: [x + 2, y, z] }, { up: "+y" });
    else s.on(id, [x, 0, z], "+y");
  };
  let pairs = 0;
  for (const [n, a] of spurs.entries()) for (const b of spurs.slice(n)) for (const grid of GRIDS) for (const { across, up, off } of meshOffsets(a.teeth, b.teeth, grid)) {
    const what = `${a.part.part} and ${b.part.part} in ${grid}, ${across} across and ${up} up`;
    assert.ok(Math.abs(Math.hypot(across, up) - (a.teeth + b.teeth) / 16 - off) < 0.001, what);
    assert.deepEqual(meshed((s) => {
      upright(s, a.part.part, [0, 0]);
      upright(s, b.part.part, [across, 0 - up]);
    }), mesh("spur"), what);
    pairs += 1;
  }
  assert.ok(pairs > 200, String(pairs));

  const at = (a: number, b: number, grid: GridRow): number[][] => meshOffsets(a, b, grid).map((o) => [o.across, o.up, o.off]);
  assert.deepEqual(at(8, 24, "bricks"), [[2, 0, 0], [0, 2, 0], [2, 0.4, 0.04]]);
  assert.deepEqual(at(24, 40, "bricks"), [[4, 0, 0], [0, 4, 0], [4, 0.4, 0.02]]);
  assert.deepEqual(at(24, 40, "beams"), [[4, 0, 0], [4, 0.5, 0.031], [3.5, 2, 0.031]]);
  assert.deepEqual(at(8, 40, "bricks"), [[1, 2.8, -0.027], [3, 0, 0], [3, 0.4, 0.027]]);
  assert.deepEqual([at(20, 20, "bricks"), at(20, 20, "beams")], [[], [[2.5, 0, 0], [2, 1.5, 0], [2.5, 0.5, 0.05]]]);
  assert.deepEqual([at(20, 24, "bricks"), at(8, 12, "bricks")], [[[0, 2.8, 0.05]], [[0, 1.2, -0.05], [1, 0.8, 0.031]]], "one of each pair off by the whole tolerance");

  // Gears on shafts at a right angle: a worm beside its wheel, and gears whose shafts cross.
  const gears = gearsOnShafts([...loadCatalog().values()].filter(usable));
  const [worms, wheels] = [gears.filter((g) => g.type === "worm"), spurs.filter((g) => !getPart(g.part.part).joint)];
  for (const worm of worms) for (const wheel of wheels) for (const grid of ["bricks", "beams"] as const) for (const { across, up } of wormOffsets(worm, wheel, grid)) {
    assert.deepEqual(meshed((s) => {
      s.on(worm.part.part, [across, up, 0], across > 0 ? "y" : "x");
      s.on(wheel.part.part, [0, 0, 0], "z");
    }), mesh("worm"), `${worm.part.part} and ${wheel.part.part} in ${grid}, ${across} across and ${up} up`);
    pairs += 1;
  }
  // Studs along a gear's shaft from the middle of its teeth, which the look-up gives, to that of its bore, which `on` puts at a point.
  const beside = (id: string): number => {
    const { gear, connectors } = getPart(id);
    return gear!.centre ? toStuds(subVec(boreOf(connectors)!.mid, gear!.centre)).reduce((sum, v) => sum + v, 0) : 0;
  };
  const teeth = [...new Set(gears.map((g) => g.teeth))];
  const kinds = new Set<string>();
  for (const a of teeth) for (const b of teeth) for (const { kind, seats: [one, other] } of crossings(a, b)) {
    if ([one, other].some((seat) => getPart(seat.id).gear?.turnsOn)) continue; // the ring of a turntable, which `on` does not put on a shaft
    assert.deepEqual(meshed((s) => {
      s.on(one.id, [0, one.from + beside(one.id), 0], one.end === "+" ? "-y" : "+y");
      s.on(other.id, [other.from + beside(other.id), 0, 0], other.end === "+" ? "-x" : "+x");
    }), mesh(kind), JSON.stringify([one, other]));
    kinds.add(kind);
  }
  assert.deepEqual([...kinds].sort(), ["bevel", "crown"]);
});

const CHAINED: Record<number, string> = { 16: "4019", 24: "x187", 40: "3649" };

// Lays the chain round two gears at an offset, drawn as the answer says, without a fault.
function laid(a: number, b: number, grid: GridRow, { across, up, links, shift, turns }: ChainOffset): void {
  const upright = grid === "plates";
  const k = 1 + shift / Math.hypot(across, up);
  const second: Point = upright ? [across * k, 0, 0 - up * k] : [across * k, up * k, 0];
  const s = new Sketch("chain");
  const gear = (id: string, at: Point, turn: number): Ref => s.at(at, { rotate: [(upright ? "y" : "z") satisfies Dir, turn] }, () => s.on(id, [0, 0, 0], upright ? "+y" : "+z"));
  s.chain(gear(CHAINED[a], [0, 0, 0], turns[0]), gear(CHAINED[b], second, turns[1]), { links });
  s.step("");
  const model = s.build();
  assert.deepEqual([model.faults, model.flat().length], [[], links + 2], `${a}:${b} in ${grid}, ${across} across and ${up} up`);
}

test("a chain look-up gives is laid by the sketch without a fault", () => {
  for (const a of [16, 24, 40]) for (const b of [16, 24, 40]) for (const grid of GRIDS) {
    assert.ok(chainOffsets(a, b, grid).length > 0, `${a}:${b} in ${grid}`);
    for (const o of chainOffsets(a, b, grid).slice(0, 6)) laid(a, b, grid, o);
  }

  // Across, up, links, shift and the two turns, to the figures given.
  const figures: [number, number, GridRow, ...number[]][] = [
    [16, 40, "bricks", 3, 2.8, 25, 0.008, -13.23, -6.48], [16, 40, "bricks", 5, 2, 28, 0, -11.95, 8.3],
    [24, 40, "bricks", 6, 2, 32, -0.005, -4.06, 4.94], [16, 40, "beams", 11, 1.5, 42, -0.004, 19.01, -5.74],
  ];
  for (const [a, b, grid, across, up, links, shift, ...turns] of figures) {
    const o = chainOffsets(a, b, grid).find((x) => x.across === across && x.up === up);
    const near = (v: number, wanted: number, within: number): boolean => Math.abs(v - wanted) <= within;
    assert.ok(o?.links === links && near(o.shift, shift, 0.0006) && turns.every((t, n) => near(o.turns[n], t, 0.006)), `${a}:${b} in ${grid}: ${JSON.stringify(o)}`);
  }
  for (const teeth of [16, 24, 40]) for (const grid of GRIDS) for (let n = 1; 0.8 * n <= 16; n += 1) {
    const [d, clear] = [Number((0.8 * n).toFixed(1)), 0.8 * n > teeth / 8 + 0.3];
    const o = chainOffsets(teeth, teeth, grid).find((x) => x.across === d && x.up === 0);
    if (clear && d % (grid === "beams" ? 0.5 : 1) === 0) assert.deepEqual([o?.shift, o?.links, o?.turns], [0, teeth / 2 + 2 * n, [0, 0]], `${teeth} at ${d} in ${grid}`);
  }
});

test("asked for a distance, the look-up names the places of a chain nearest to it, and the sketch lays each without a fault", async () => {
  // The places nearest to 30 studs at which a chain laid by the sketch closes, in each grid, with their links. Without a distance the look-up ends at 16.
  const nearest = [
    "29 and 7.6: 89; 23 and 19.2: 89; 25 and 17.2: 90; 15 and 26.4: 90; 30 and 4.8: 90; 21 and 20.8: 88",
    "27 and 13: 89; 29 and 9: 90; 27 and 12: 88; 27 and 11: 87; 29 and 3: 87; 25 and 15: 87",
    "26.5 and 14: 89; 27 and 13: 89; 29 and 7.5: 89; 25 and 16.5: 89; 29 and 9: 90; 28.5 and 10.5: 90",
  ];
  const answer = await lookup(["gears", "16:40", "30"]);
  const [mesh, chain] = answer.split(/^A chain round .*: links, .* The 6 nearest to 30 apart:$/m);
  assert.ok(mesh.includes("Parallel shafts 3.5 apart") && chain !== undefined, answer);
  const places = [...chain.matchAll(/^- [^:]+: (.*)$/gm)].map(([, list]) => list.split("; ").map((place): ChainOffset => {
    const [across, up, links, shift, ...turns] = /^(\S+) and (\S+): (\d+), (\S+), (\S+) and (\S+)$/.exec(place)!.slice(1).map(Number);
    return { across, up, links, shift, turns: turns as [number, number] };
  }));
  assert.deepEqual(places.map((list) => list.map((o) => `${o.across} and ${o.up}: ${o.links}`).join("; ")), nearest);
  for (const [n, grid] of GRIDS.entries()) for (const o of places[n]) laid(16, 40, grid, o);

  // Two equal gears level with each other close at every whole number of links of 0.8 studs, neither turned.
  for (const [teeth, far] of [[24, 28], [40, 100]]) for (const grid of GRIDS) {
    const level: ChainOffset = { across: far, up: 0, links: teeth / 2 + (2 * far) / 0.8, shift: 0, turns: [0, 0] };
    laid(teeth, teeth, grid, level);
    assert.deepEqual(chainOffsets(teeth, teeth, grid, far)[0], level, `${teeth}:${teeth} in ${grid}`);
  }

  // Any two gears at any distance, in one answer; two that take no chain keep theirs, with the gears that do.
  const counts = [...new Set(gearsOnShafts([...loadCatalog().values()]).map((g) => g.teeth))];
  for (const a of counts) for (const b of counts) for (const near of ["0.5", "15.93", "100"]) {
    if (a === 1 && b === 1) continue;
    const found = await lookup(["gears", `${a}:${b}`, near]);
    assert.ok(found.length <= MAX_ANSWER && !/do not fit/.test(found), `${a}:${b} ${near}: ${found}`);
  }
  assert.equal(await lookup(["gears", "8:24", "5"]), `${await lookup(["gears", "8:24"])}\nNo chain runs round them: only gears of 16, 24, 40 teeth take one`);
  for (const far of ["0", "101"]) await assert.rejects(lookup(["gears", "16:40", far]), new RegExp(`more than 0 and at most 100 studs apart, not ${far}$`));
});

test("a bevel gear whose two ends stand differently from the crossing is given by both, on the parts card too", { skip: NO_GEOMETRY }, async () => {
  assert.match(await lookup(["gears", "12:28"]), /32270 at 2 and 65413 \(\+ end\) at 1\.25; 32270 at 2 and 65413 \(- end\) at 0\.75/);
  const ws = workspacePaths(join(own.dir, "bevels"));
  copyWorkspace(ws.dir, NO_STOCK);
  mkdirSync(ws.inventoryDir);
  writeFileSync(ws.inventoryLotsCsv, "part_id,color_id,color,name,qty,source\n32270,11,Black,Technic Gear 12 Tooth Double Bevel,1,counted\n65413,85,Dark Bluish Gray,Differential Gear,1,counted\n");
  process.env[WORKSPACE_ENV] = ws.dir;
  try {
    assert.match(partsCard(false), /^ {2}- 32270 with 65413: 2 and 1\.25 by its \+ end or 0\.75 by its - end$/m);
  } finally {
    process.env[WORKSPACE_ENV] = FIXTURE_WORKSPACE.dir;
  }
});

test("a crossing pair of two equal tooth counts is told once", async () => {
  for (const teeth of ["24:24", "12:12", "20:20"]) {
    const pairs = /^Shafts whose lines cross .*?: (.*)$/m.exec(await lookup(["gears", teeth]))![1].split("; ");
    const told = pairs.map((pair) => pair.split(" and ").sort().join(" and "));
    assert.deepEqual(told.filter((pair, n) => told.indexOf(pair) !== n), [], teeth);
  }
});

test("a part is answered with its facts, also one design refuses, and no answer is over 2,000 characters", { skip: NO_GEOMETRY }, async () => {
  const limit = partLimits();
  for (const p of loadCatalog().values()) {
    const answer = await lookup(["part", p.id]);
    assert.ok(answer.length <= MAX_ANSWER, `${p.id}: ${answer.length}`);
    assert.ok(answer.includes(`${p.id} ${p.name}: a design may use ${limit(p).limit}`), answer);
    for (const f of factsOf(p)) assert.ok(answer.includes(factText(f)), `${p.id} leaves out ${f.name}`);
  }
  const motor = await lookup(["part", "58120c01"]);
  for (const said of ["2x6", "output axlehole0, 405 rpm, stalls at 11 Ncm", "axlehole0 (1,1.5,5.5)", "box -0.45..2.45 2.95 6", "15 N·cm", "its cable leaves at (1,2.68,0.22), length not measured"]) assert.ok(motor.includes(said), `${said} in ${motor}`);
  assert.match(await lookup(["part", "99498c01"]), /output axlehole0, 125 rpm, surely gives 12\.8 N·cm, its stall torque not measured, turns 90 degrees each way/);
  assert.match(await lookup(["part", "9244c01"]), /not measured; 62520c01 comes apart at 40/);
  assert.match(await lookup(["part", "8168"]), / end: axle 3\.5\n/);
  assert.match(await lookup(["part", "32209"]), / end: axle 1 \+ axle 4, 5\.5 long\n/);

  assert.match(await lookup(["part", "64391"]), /\n- mirror image: 64683$/);
  assert.doesNotMatch(await lookup(["part", "15458"]), /mirror image/, "a panel that is its own");

  assert.match(await lookup(["part", "2780"]), /; seated in 146 of 183 sets; by Rebrickable it exists in black \(40 sets\)\n/);
  assert.match(await lookup(["part", "15458"]), /; by Rebrickable it exists in black \(20 sets\), white \(9\), dark bluish grey \(8\) and 2 more colours\n/);
  assert.match(await lookup(["part", "32073"]), /; sets show it in light bluish grey 85, yellow 34, black 9 and 1 more\n/, "without a source");
  assert.doesNotMatch(await lookup(["part", "3001"]), /sets show|exists in/, "a part whose colours the catalog does not say");

  const shifter = await lookup(["part", "35188"]);
  assert.match(shifter, /\n- box .*\nA sequential gearbox [^]*: leave out one clutch gear\.$/, "the gearbox round it, whole");

  // Of several parts the lines that do not fit are counted, and the parts they are about are named.
  const several = ["58119c01", "3649", "99498c01", "64178", "58120c01"];
  const all = await lookup(["part", ...several]);
  assert.ok(all.length <= MAX_ANSWER);
  const [, left] = /\n(\d+) more lines do not fit[^\n]*$/.exec(all)!;
  assert.equal(all.split("\n").length - 1 + Number(left), 1 + several.reduce((n, id) => n + 1 + factsOf(getPart(id)).length + kit().motion.flatMap((k) => k.says?.(getPart(id), standing(getPart(id))) ?? []).length, 0) + factLines(several).length);
  const whole = async (id: string): Promise<boolean> => (await lookup(["part", id])).split("\n").slice(1, -factLines([id]).length || undefined).every((line) => all.includes(line));
  const missing = [];
  for (const id of several.slice(1)) if (!(await whole(id))) missing.push(id);
  assert.ok(missing.length > 1 && all.endsWith(` more lines do not fit; ask again for ${missing.join(", ")}`), all);
  const many = await lookup(["part", ...Array.from({ length: 300 }, () => several).flat(), ...[...loadCatalog().keys()].slice(0, 150)]);
  assert.ok(many.length <= MAX_ANSWER && / more lines do not fit; ask again for \S+, .* and \d+ more$/.test(many), many);
  assert.match(await lookup(["part", "58119c01"]), / more lines do not fit; ask for less at once$/, "a part asked for alone is not named again");

  // Parts that design refuses: one on studs, three gears, a rack, one that slides, both joiners of a driving ring and one without a mesh.
  copyWorkspace(own.dir);
  const catalog = JSON.parse(readFileSync(own.catalogJson, "utf8")) as { parts: CatalogPart[] };
  const refused: Record<string, Partial<CatalogPart>> = Object.fromEntries(["30503", "3647", "6589", "32072", "3743", "61927c01", "18948", "26287", "3705"].map((id) => [id, { verification: { ...catalogPart(id).verification, status: "failed", findings: ["mesh inside a bore"] } }]));
  refused["3705"] = { ldraw: [], connectors: [], verification: { ...catalogPart("3705").verification, status: "unusable", findings: ["no LDraw mapping"] } };
  writeFileSync(own.catalogJson, JSON.stringify({ ...catalog, parts: catalog.parts.map((p) => ({ ...p, ...refused[p.id] })) }));
  process.env[WORKSPACE_ENV] = own.dir;
  try {
    for (const id of ["30503", "3647", "6589", "32072", "3743", "61927c01", "18948", "26287"]) assert.match(await lookup(["part", id]), new RegExp(`part ${id} .* cannot be used in a design: catalog status failed, mesh inside a bore[^]*box `));
    assert.match(await lookup(["part", "3705"]), /catalog status unusable, no LDraw mapping/);
    // The teeth of a gear or a rack are those it has in use, and no check follows a knob wheel either way.
    assert.match(await lookup(["part", "3647"]), /\n- 8 teeth\n/);
    assert.match(await lookup(["part", "6589"]), /\n- 12 teeth\n- toothed side at its - end\n/);
    assert.match(await lookup(["part", "3743"]), /\n- rack, 10 teeth in a row of 4\n/);
    assert.match(await lookup(["part", "32072"]), /\n- no check follows its teeth\n/);
    assert.match(await lookup(["part", "18947"]), /\n- slides on no joiner of the catalog, detents at /);
    assert.match(await lookup(["part", "35188"]), /\n- box .*$/, "no gearbox without a joiner");
  } finally {
    process.env[WORKSPACE_ENV] = FIXTURE_WORKSPACE.dir;
  }

  const counts = [...new Set(gearsOnShafts([...loadCatalog().values()]).map((g) => g.teeth))];
  for (const a of counts) for (const b of counts) {
    if (a === 1 && b === 1) continue;
    const answer = await lookup(["gears", `${a}:${b}`]);
    assert.ok(answer.length <= MAX_ANSWER && !/do not fit/.test(answer), `${a}:${b}: ${answer}`);
  }
  const run = (...args: string[]) => spawnSync(process.execPath, [join(APP, "bin/brickineer.ts"), "lookup", ...args], { encoding: "utf8" });
  const right = run("part", "58120c01");
  assert.deepEqual([right.stdout, right.status], [`${motor}\n`, 0]);
  const forms = (text: string): number | undefined => text.match(/^ {2}brickineer lookup .*/gm)?.length;
  const wrong = run("part", "3705", "--model", "rolling-chassis");
  assert.deepEqual([wrong.status, wrong.stdout, forms(wrong.stderr)], [1, "", 6]);
  const model = "rolling-chassis";
  const wrongs: [words: string[], options?: { model: string }][] = [[[]], [["gears"]], [["gears", "8-24"]], [["gears", "8:24", "x"]], [["part"]], [["mechanism", "motor", "{}", "x"]], [["mechanism", "motor"], { model }], [["coverage", "gears"]], [["colours", "red"]], [["holes", model]], [["holes", model, "x", "0..4"]], [["holes", model, "x 0..4"], { model }]];
  for (const [words, options] of wrongs) await assert.rejects(lookup(words, options), (e: Error) => forms(e.message) === 6, words.join(" "));
  await assert.rejects(lookup(["gears", "8:13"]), /no gear of the catalog has 13 teeth; there are 1, 6, 8, 12, .* a worm counting as 1/);
  await assert.rejects(lookup(["part", "nothing"]), /part nothing is not in the catalog/);
});

const pointOf = (text: string): Point => text.split(",").map(Number) as Point;

test("the look-up says where a pinion's shaft runs over a rack, and the motion check finds the two in mesh there and no further off than it says", { skip: NO_GEOMETRY }, async () => {
  const racks = [...loadCatalog().values()].filter((p) => usable(p) && p.gear?.rack);
  assert.deepEqual(racks.map((p) => p.id).sort(), ["18942", "3743", "64781", "6574", "6592", "87761"]);
  const spurs = new Map(gearsOnShafts([...loadCatalog().values()].filter(usable)).filter((g) => SPUR_LIKE.has(g.type) && !getPart(g.part.part).gear!.turnsOn).map((g) => [g.teeth, g.part.part])); // no ring of a turntable, which `on` does not put on a shaft
  assert.ok(spurs.size > 6, String(spurs.size));
  const said = new Map<string, number>();
  const named = new Map<number, string>(); // those that do not run on a rack, by teeth
  for (const [teeth, gear] of spurs) {
    const answer = await lookup(["gears", `${teeth}:rack`]);
    assert.ok(answer.length <= MAX_ANSWER && !/do not fit/.test(answer), answer);
    assert.ok(Math.abs(Number(/^\d+:rack: a turn of the gear moves the rack ([\d.]+)\. /.exec(answer)![1]) - teeth * 0.4) < 1e-9, answer);
    const [within, wide] = /to within ([\d.]+) up or down, and up to ([\d.]+) higher with a warning, /.exec(answer)!.slice(1).map(Number);
    assert.deepEqual([within, wide], [RACK_LINE / STUD, RACK_WIDE / STUD]);
    // The gears of that many teeth, those that run on a rack before those that do not.
    const [, runs, idle = ""] = /\nOn a rack run ([\w, ]+)(?:; not (.*))?\.\n/.exec(answer)!;
    const alike = gearsOnShafts([...loadCatalog().values()].filter(usable)).filter((g) => g.teeth === teeth);
    assert.deepEqual([...runs.split(", "), ...idle.split(", ").filter(Boolean).map((x) => x.split(" ")[0])].sort(), alike.map((g) => g.part.part).sort(), answer);
    named.set(teeth, idle);
    for (const rack of racks) {
      const { id } = rack;
      const [from, to] = new RegExp(`^- ${id} .*: \\((.*)\\)\\.\\.\\((.*)\\)$`, "m").exec(answer)!.slice(1).map(pointOf);
      said.set(`${teeth} on ${id}`, from[1]);
      const ends = joining(rack);
      const read = ([x, y, z]: Point, own = gear): number[] => {
        const s = new Sketch("rack");
        if (id === "3743") s.brick(id, [0, 0], 0);
        else s.part(id, Object.fromEntries([ends[0], ends.at(-1)!].map((c) => [c.name, toStuds(c.mid)])), { up: "+y" });
        s.on(own, [x, y, z], "z");
        s.step("");
        const model = s.build();
        assert.deepEqual(model.faults, []);
        const view = new ModelView(toModelJson(model));
        return [networkOf(view, false).couplings.filter((c) => c.kind === "rack").length, rackOffsOf(view).length];
      };
      const what = `${gear} over ${id}`;
      for (const end of [from, to]) assert.deepEqual(read(end), [1, 0], what);
      const middle = from.map((v, i) => (v + to[i]) / 2) as Point;
      for (const up of [-within + 0.001, 0, within - 0.001]) assert.deepEqual(read([middle[0], middle[1] + up, middle[2]]), [1, 0], `${what}, ${up}`);
      for (const up of [within + 0.001, wide - 0.001]) assert.deepEqual(read([middle[0], middle[1] + up, middle[2]]), [1, 1], `${what}, ${up}`);
      for (const up of [-within - 0.001, wide + 0.001]) assert.deepEqual(read([middle[0], middle[1] + up, middle[2]]), [0, 1], `${what}, ${up}`);
      assert.deepEqual(read([to[0] + 0.1, to[1], to[2]]), [0, 0], `${what}, past the last tooth`);
      for (const { part: { part: other } } of alike.filter((g) => !getPart(g.part.part).gear!.turnsOn)) assert.deepEqual(read(middle, other), [runs.split(", ").includes(other) ? 1 : 0, 0], `${other} over ${id}`);
    }
  }
  assert.deepEqual(["8 on 87761", "12 on 87761", "8 on 3743", "8 on 18942", "8 on 64781", "8 on 6574", "8 on 6592"].map((k) => said.get(k)), [0.75, 1, 1.075, 1.75, 0.75, 0.675, 0.6]);
  assert.deepEqual([8, 12, 20, 24].map((n) => named.get(n)), ["", "6589 (bevel)", "32198 (bevel), 87407 (bevel)", "3650a (crown), 3650b (crown)"]);
  await assert.rejects(lookup(["gears", "1:rack"]), /^Error: no gear of 1 teeth runs on a rack$/);
  await assert.rejects(lookup(["gears", "13:rack"]), /no gear of the catalog has 13 teeth/);
  await assert.rejects(lookup(["gears", "8:rack", "5"]), /lookup answers these questions/);
});

test("a differential says which gears drive its ring and which stand inside, and where, and the gear check finds each in mesh", { skip: NO_GEOMETRY }, async () => {
  const answer = await lookup(["part", "62821b"]);
  assert.match(answer, /^- three equal bevel gears stand in it, one on spindle0 and one on each half shaft along z, each gear's middle this far from \(0,0,0\) and the end named towards it: 6589 \(- end\) 0\.75$/m);
  const drives = /^- its ring is driven .*?towards it: (.*)$/m.exec(answer)!;
  const pinions = drives[1].split("; ").flatMap((group) => {
    const [, teeth, at, list] = /^(\d+) teeth at \((.*?)\): (.*)$/.exec(group)!;
    return list.split(", ").map((one) => {
      const [, id, end, from] = /^(\S+)(?: \(([+-]) end\))? ([\d.]+)$/.exec(one)!;
      return { teeth: Number(teeth), at: pointOf(at), id, end, from: Number(from) };
    });
  });
  const by = (id: string): unknown => pinions.filter((p) => p.id === id).map(({ at, end, from }) => [at, end, from]);
  assert.deepEqual([by("32198"), by("32269"), by("6589")], [[[[0, 0, 0], "+", 1.75]], [[[0, 0, 0], undefined, 2]], [[[0, 0, -0.5], "-", 1.75]]]);
  for (const { id, teeth, at: [x, y, z], end, from } of pinions) {
    assert.equal(getPart(id).gear!.teeth, teeth);
    const s = new Sketch("driven");
    s.part("62821b", { hole0: [0, 0, 1.25], hole1: [0, 0, -1.25] }, { up: "+y", axis: "z" });
    s.on(id, [x + from, y, z], end === "+" ? "-x" : "+x");
    s.on("6589", [0, 0.75, 0], "+y");
    for (const side of [1, -1]) s.on("6589", [0, 0, 0.75 * side], side > 0 ? "+z" : "-z");
    s.step("");
    const model = s.build();
    const view = new ModelView(toModelJson(model));
    const { meshes, nearMisses } = findMeshes(gearsOf(view).gears);
    assert.deepEqual([model.faults, meshes.map((m) => m.kind), nearMisses], [[], ["bevel", "bevel", "bevel"], []], id);
    assert.deepEqual(findCollisions(view, builtZones(view)).map((c) => c.message), [], id);
    const [low, high] = [Math.min(teeth, 28), Math.max(teeth, 28)];
    for (const pair of [`${low}:${high}`, `${high}:${low}`]) assert.match(await lookup(["gears", pair]), /^Differential 62821b has a bevel ring of 28 teeth: `lookup part 62821b` says where the gear that drives it stands$/m);
  }
  assert.doesNotMatch(await lookup(["gears", "8:28"]), /62821b/, "8 teeth have no bevel gear");

  // The rings of 6573 are spur gears, which no bevel gear drives, and the same three gears stand inside.
  const spur = await lookup(["part", "6573"]);
  assert.match(spur, /^- three equal bevel gears stand in it, one on spindle0 and one on each half shaft along z, each gear's middle this far from \(0,0,0\) and the end named towards it: 6589 \(- end\) 0\.75$/m);
  assert.doesNotMatch(spur, /its ring is driven/);
  const s = new Sketch("spur differential", { buy: true });
  s.part("6573", { hole0: [0, 0, 1.5], hole1: [0, 0, -1.5] }, { up: "-y", axis: "z" });
  s.on("6589", [0, 0.75, 0], "+y");
  for (const side of [1, -1]) s.on("6589", [0, 0, 0.75 * side], side > 0 ? "+z" : "-z");
  s.step("");
  const model = s.build();
  const view = new ModelView(toModelJson(model));
  const { meshes, nearMisses } = findMeshes(gearsOf(view).gears);
  assert.deepEqual([model.faults, meshes.map((m) => m.kind), nearMisses, findCollisions(view, builtZones(view)).map((c) => c.message)], [[], ["bevel", "bevel"], [], []]);
});

test("a worm and its gear are told from the worm, whichever is named first", async () => {
  for (const pair of ["1:8", "8:1"]) assert.match(await lookup(["gears", pair]), new RegExp(`^${pair}: 8 turns of the worm make 1 of the gear, and the gear does not turn the worm\\. Lengths are in studs\\.$`, "m"), pair);
});

test("a universal joint says which way a bend moves its far half, and it moves there", { skip: NO_GEOMETRY }, async () => {
  for (const id of ["62520c01", "9244c01", "9244ac01"]) {
    assert.match(await lookup(["part", id]), /^- placed with `up`, bend: \[a, b\] moves the end of half 2 by a degrees that way, to own \+y, then by b to own \+x; without `up` own x and y may lie either way across the shaft$/m);
    for (const dir of ["+x", "-x", "+z", "-z"] as const) for (const bend of [[20, 0], [0, 20]] as const) {
      const s = new Sketch("bent");
      s.on(id, [0, 0, 0], dir, { up: "+y", bend: [...bend] });
      s.step("");
      const [p] = s.build().parts;
      const end = toStuds(worldConnector(p, p.part.connectors.find((c) => c.name === "axlehole1")!).mid);
      const long = Math.hypot(...end);
      const own = bend[0] > 0 ? [0, 1, 0] : flip(mulVec(p.rotation, [1, 0, 0]));
      const towards = end.reduce((sum, v, i) => sum + v * own[i], 0);
      assert.ok(Math.abs(towards / long - Math.sin((20 * Math.PI) / 180)) < 1e-6, `${id} ${dir} [${bend}]: ${end}`);
    }
  }
});

test("a driving ring, its joiner, its clutch gears and its catch say how they stand to each other", { skip: NO_GEOMETRY }, async () => {
  const both = "cavity for a driving ring's dogs at its - end (0,0,-0.5), 0.4 deep, and at its + end (0,0,0.5), 0.4 deep; they turn it from 0.15 inside";
  const one = "cavity for a driving ring's dogs at its - end (0,0,-0.5), 0.55 deep; they turn it from 0.15 inside";
  const said: Record<string, string> = {
    "18947": "slides on joiner 18948, 26287, detents at -0.5, 0, 0.5 from the joiner's middle; dogs on its end faces (0,0,-1.4) and (0,0,1.4); groove round z at (0,0,0), radius 0.6..0.9, 0.5 wide",
    "6539": "slides on joiner 6538b, detents at -0.5, 0, 0.5 from the joiner's middle; dogs on its end faces (0,0,-1) and (0,0,1); groove round z at (0,0,0), radius 0.65..1, 0.5 wide",
    "18948": "driving ring 18947 slides on it", "26287": "driving ring 18947 slides on it", "6538b": "driving ring 6539 slides on it",
    "18946": both, "35185": both, "2471": both, "81346": both, "6542a": one, "6542b": one, "3590": one.replace("(0,0,-0.5)", "(0,0,-1.5)"),
    "6641": "its tip (0,0,2.15) rides in a driving ring's groove",
    "35188": "its tips (1.23,0,0), (0,-1.23,-0.5), (-1.23,0,0), (0,1.23,0.5) ride in the grooves of the driving rings round it, each ring by the tip that points to it",
  };
  for (const [id, line] of Object.entries(said)) {
    const answer = await lookup(["part", id]);
    assert.ok(answer.split("\n").includes(`- ${line}`), `${line} in\n${answer}`);
  }
  assert.match(await lookup(["part", "3590"]), /^- 12 teeth, their middle and so the gear's at \(0,0,0\); `on` puts that of hole0 at its point\n[^]*^- z: hole0 \(0,0,-0\.5\)$/m);
  const generations = `- ${sentence(knowledge().facts.find((f) => f.id === "driving-ring-generations")!, "en")}`;
  const parts = ["18947", "6539", "18946", "35185", "2471", "81346", "6542a", "6542b", "3590"];
  for (const id of [...Object.keys(said), "3649"]) assert.equal((await lookup(["part", id])).split("\n").includes(generations), parts.includes(id), `${id}: a ring and a clutch gear say that the generations do not mix`);
  assert.deepEqual([...loadCatalog().values()].filter((p) => factsOf(p).some((f) => /\bjoiner\b|\bdriving rings?\b/.test(factText(f)))).map((p) => p.id).sort(), Object.keys(said).sort(), "and no other part says so");
});

test("a sequential gearbox placed from what the look-up says of its shifter has the gears it says, in every pose", { skip: NO_GEOMETRY }, async () => {
  const answer = await lookup(["part", "35188"]);
  const read = (pattern: RegExp): string[] => {
    const found = pattern.exec(answer);
    assert.ok(found, `${pattern} in\n${answer}`);
    return found.slice(1);
  };
  const line = (before: string): [number, number] => read(new RegExp(`${before} at \\((-?[\\d.]+), (-?[\\d.]+)\\)`)).map(Number) as [number, number];
  const list = (text: string): number[] => text.split(/, | and /).map(Number);
  const pairs = (text: string): number[][] => [...text.matchAll(/(\d+) for (\d+)/g)].map(([, a, b]) => [Number(a), Number(b)]);
  const [onA, onB] = read(/by gear 0 to 3: A ([-\d., ]+); B ([-\d., ]+)\. With axis "\+z" the signs change\./).map(list);
  const layout: Layout = {
    a: line("- A"), b: line(", B"), input: line("- Input shaft"), output: line("- Output shaft"), rings: [onA, onB],
    beside: Number(read(/, and ([\d.]+) to either side a clutch gear /)[0]), axis: read(/s\.part\("35188", \{ axlehole0: \[0, 0, z\] \}, \{ axis: "([+-]z)", up: "\+y" \}\)/)[0] as Layout["axis"],
  };
  assert.ok(answer.includes('In a frame at S turned by ["z", -90 * gear]:'), answer);
  assert.equal(read(/ the shifter: joiner (\S+) /)[0], "26287", "first the joiner a shaft in one piece runs through, as in the rig");
  assert.deepEqual([...read(/ that turns free: (.*)\.$/m)[0].matchAll(/(\S+) \((\d+)/g)].map(([, id, teeth]) => [id, Number(teeth)]), [["18946", 16], ["35185", 20], ["81346", 20], ["2471", 24]]);
  const ratios = list(read(/ the reductions are ([\d., and]+)\.$/m)[0]);
  assert.deepEqual([ratios.length, ratios.toSorted((a, b) => b - a)], [4, ratios], "each gear is faster than the one before it");

  const GEARS = [0, 1, 2, 3] as const;
  const views = (of: Layout): ModelView[] => GEARS.map((gear) => new ModelView(toModelJson(sequential(gear, { layout: of }))));
  const errorsOf = (builds: ModelView[], only?: CheckName): string[][] => builds.map(({ json }) => runChecks(json, { builds, only }).checks.flatMap((c) => c.findings).filter((f) => f.severity === "error").map((f) => f.code));
  const builds = views(layout);
  assert.deepEqual(errorsOf(builds), [[], [], [], []]);
  for (const [gear, view] of builds.entries()) {
    const { trains } = runChecks(view.json, { only: "kinematics", builds }).checks[0].data as MotionReport;
    const arm = view.parts.find((p) => p.label === "output arm")!.id;
    const out = trains.find((t) => t.function === "Drive")!.shafts.find((x) => x.parts.includes(arm))!;
    assert.ok(Math.abs(Math.abs(out.ratio) - ratios[gear]) < 0.005, `gear ${gear}: ${out.ratio}`);
  }

  // The gears in mesh are those the answer names, and every pair it names meshes at the distance it gives.
  const [near] = read(/a gear on it for each clutch gear, by teeth: (.*?)\./);
  const [apart, far] = read(/With shafts ([\d.]+) apart (.*?)\./);
  const [fixedA, outA, fixedB, outB, plus, minus] = read(/on A (\d+) teeth fixed, with (\d+) on it; on B (\d+) with (\d+)\. With (\d+) at \+[\d.]+ and (\d+) at -/).map(Number);
  const partner = (teeth: number): number[] => pairs(near).find(([, clutch]) => clutch === teeth)!;
  const said = [partner(plus), partner(plus), partner(minus), partner(minus), [fixedA, outA], [fixedB, outB]].map((p) => p.toSorted((a, b) => a - b).join(":")).sort();
  assert.deepEqual(findMeshes(gearsOf(builds[0]).gears).meshes.map(({ a, b }) => [a.teeth, b.teeth].sort((x, y) => x - y).join(":")).sort(), said);
  for (const [text, distance] of [[near, 2], [far, Number(apart)]] as const) {
    assert.deepEqual(pairs(text).map(([, clutch]) => clutch), [16, 20, 24], text);
    for (const [a, b] of pairs(text)) assert.ok(meshOffsets(a, b, "beams").some((o) => o.up === 0 && o.across === distance && o.off === 0), `${a}:${b} at ${distance}`);
  }

  // The shifter the other way round takes the rings to the other side, and a ring on the wrong side stands in a lobe.
  const turned = onA.map((z) => -z);
  assert.deepEqual(errorsOf(views({ ...layout, axis: "+z", rings: [turned, onB.map((z) => -z)] })), [[], [], [], []]);
  assert.deepEqual(errorsOf(views({ ...layout, rings: [turned, onB] }), "collision").map((codes) => codes.includes("collision")), [false, true, false, true]);
});

test("a part's own facts stand in its answer with status and source, and no rule of a class does", { skip: NO_GEOMETRY }, async () => {
  const linesOf = async (id: string): Promise<string[]> => (await lookup(["part", id])).split("\n");
  const said: [string, string][] = [
    ["58119c01", "- Current for which the fuse of battery box 8881 is rated: 0.75 A. (untested, Philohome)"],
    ["58119c01", "- A stalled L motor, or two stalled M motors on one box, opens the fuse of battery box 8881, and the model stands still until the fuse has cooled. (untested, stated by Philohome)"],
    ["76019", "- Torque at which clutch gear 76019 slips: not measured. (untested)"],
    ["4716", `- ${sentence(knowledge().facts.find((f) => f.id === "worm-efficiency")!, "en")} (untested, stated by Sariel, roughly measured in a forum)`],
    ["61927c01", "- Linear actuator 61927c01 goes from fully retracted to fully extended in 27 turns of its input. (confirmed, read on a real part)"],
    ["61927c01", "- one turn of axlehole0 moves it 0.19"],
    ["40918c01", "- one turn of axlehole0 moves it 0.15 to 0.19, derived"],
    ["40918c01", "- Linear actuator 40918c01 goes from fully retracted to fully extended in 42.9 to 53.1 turns of its input. (untested, derived by Brickineer)"],
    ["61927c01", "- Force with which linear actuator 61927c01 pushes when an M motor drives it: 34 N. (untested, stated in a forum)"],
  ];
  for (const [id, line] of said) assert.ok((await linesOf(id)).includes(line), `${line} in\n${(await linesOf(id)).join("\n")}`);
  assert.doesNotMatch((await linesOf("4716")).join("\n"), /cannot turn/, "a rule of its class");

  // Every part a fact names: what is a limit or without a class stands there, as a sentence or as a number of the part's own lines, and nothing else does.
  const { facts } = knowledge();
  const cut: string[] = [];
  for (const id of new Set(facts.flatMap((f) => f.parts).filter((p) => loadCatalog().has(p)))) {
    const lines = await linesOf(id);
    const answer = lines.join("\n");
    assert.ok(answer.length <= MAX_ANSWER, `${id}: ${answer.length}`);
    const own = factsOf(catalogPart(id)).map(factText).join("\n");
    assert.ok(own.split("\n").every((text) => answer.includes(text)), `${id} keeps its own lines`);
    if (/ more lines do not fit/.test(answer)) cut.push(id);
    for (const f of facts.filter((x) => x.parts.includes(id))) {
      const stands = lines.some((line) => line.startsWith(`- ${sentence(f, "en")} (`));
      if (f.class !== null && f.kind !== "limit") assert.ok(!stands, `${id} says ${f.id}`);
      else if (!stands && !(cut.includes(id) && f.parts[0] !== id)) assert.ok(own.includes(known(f.id) === null ? inWords(null, "en") : String(known(f.id)!.low)), `${id} leaves out ${f.id}`);
    }
  }
  assert.deepEqual(cut, ["58119c01"], "the motors measured on the battery box");
});

// What a look-up, that of colours unless `words` name another, answers in a workspace with the fixture catalog, changed by `change`, and these lots, or the fixture's.
async function answerWith(t: TestContext, { lots, change = (p) => p, words = ["colours"] }: { lots?: string[]; change?: (part: CatalogPart) => CatalogPart; words?: string[] }): Promise<string[]> {
  const ws = workspacePaths(mkdtempSync(join(tmpdir(), "brickineer-colours-")));
  t.after(() => rmSync(ws.dir, { recursive: true, force: true }));
  copyWorkspace(ws.dir);
  const catalog = JSON.parse(readFileSync(ws.catalogJson, "utf8")) as { parts: CatalogPart[] };
  writeFileSync(ws.catalogJson, JSON.stringify({ ...catalog, parts: catalog.parts.map(change) }));
  if (lots) writeFileSync(ws.inventoryLotsCsv, ["part_id,color_id,color,name,qty,source", ...lots].join("\n") + "\n");
  process.env[WORKSPACE_ENV] = ws.dir;
  try {
    const answer = await lookup(words);
    assert.ok(answer.length <= MAX_ANSWER, String(answer.length));
    return answer.split("\n");
  } finally {
    process.env[WORKSPACE_ENV] = FIXTURE_WORKSPACE.dir;
  }
}

test("the look-up of colours adds the stock by colour and the panels that exist in each", async (t) => {
  const [body, stock, panels] = await answerWith(t, {});
  assert.equal(body, "a body of owned parts: red (4)");
  assert.match(stock, /^Beams, panels, bricks and plates a design may use, by the colour of their lots: red \d+, .*\bblue \d+.*\. A lot from a photo has one representative colour, so its parts may be of others\.$/);
  const count = [...loadCatalog().values()].filter((p) => usable(p) && categoryOf(p.name) === "panels").length;
  assert.equal(panels, `By Rebrickable, of ${count} panels 3 exist in black (0), 2 in white (15), 2 in dark bluish grey (72), 2 in red (4), 2 in yellow (14), 1 in olive green (330). Of ${count - 3} of them no source lists the colours.`);

  // Of an estimate three quarters, both kinds of a grey as one, a pin and a part the catalog lacks not at all.
  const lots = ["3001,11,Black,Brick 2 x 4,41,estimate", "3001,9,Light Gray,Brick 2 x 4,7,scan", "3020,86,Light Bluish Gray,Plate 2 x 4,5,set", "3001,47,Dark Pink,Brick 2 x 4,9,scan", "32316,5,Red,Technic Beam 5,6,counted", "2780,7,Blue,Technic Pin,99,scan", "no-such,3,Yellow,Brick,99,scan"];
  assert.match((await answerWith(t, { lots }))[1], /: black 30, light bluish grey 12, dark pink 9, red 6\. /);

  const unknown = await answerWith(t, { change: ({ colours: _, verification: { seen, ...verification }, ...p }) => ({ ...p, verification: { ...verification, ...(seen && { seen: { sets: seen.sets, of: seen.of, by: seen.by } }) } }) });
  assert.deepEqual(unknown, [body, stock, "The catalog does not say in which colours a panel exists."]);

  // Of panels that sets alone show, only the colours sets show: no old grey and no finish that counts as one of them.
  const [, , shown] = await answerWith(t, { change: ({ colours: _, ...p }) => p });
  assert.equal(shown, `By official sets, of ${count} panels 2 exist in black (0), 2 in white (15), 2 in dark bluish grey (72), 2 in red (4), 2 in orange (25), 2 in yellow (14), 2 in lime (27), 2 in bright green (10), 2 in green (2), 2 in dark azure (321), 1 in bright light orange (191), 1 in blue (1), 1 in medium blue (73), 1 in dark blue (272), 1 in medium azure (322). Of ${count} of them no source lists the colours.`);

  // Beside panels with a source one that sets alone show, and the old greys of a source, which no scheme may name.
  const [, , mixed] = await answerWith(t, { change: ({ colours, ...p }) => ({ ...p, ...(p.id === "64391" ? {} : p.id === "15458" ? { colours: { source: "Rebrickable", in: [[7, 9], [0, 6], [8, 2]] } } : colours && { colours }) }) });
  assert.match(mixed, new RegExp(`^By Rebrickable or official sets, of ${count} panels \\d+ exist in black \\(0\\), .* Of ${count - 2} of them no source lists the colours\\.$`));
  assert.doesNotMatch(mixed, /in (light|dark) grey|\((7|8)\)/);

  // Every panel in as many colours as the panels of the whole library have together.
  const all = COLOURS.slice(0, 68).map(({ code }): [number, number] => [code, 1]);
  const [, , many] = await answerWith(t, { change: (p) => (categoryOf(p.name) === "panels" ? { ...p, colours: { source: "Rebrickable", in: all } } : p) });
  assert.equal(many.match(/ in [a-z ]+ \(\d+\)/g)?.length, 24);
  assert.match(many, new RegExp(`^By Rebrickable, of ${count} panels ${count} exist in black \\(0\\), .* and 42 more colours\\.$`), "and every panel has a source");
});

test("the colour of an owned body is the best-stocked that is neither black nor grey", async (t) => {
  const lots = ["3001,11,Black,Brick 2 x 4,40,scan", "3001,12,Trans-Clear,Brick 2 x 4,35,scan", "3001,86,Light Bluish Gray,Brick 2 x 4,30,scan", "3001,77,Pearl Dark Gray,Brick 2 x 4,28,scan", "3001,999,No Such,Brick 2 x 4,25,scan", "3001,5,Red,Brick 2 x 4,20,scan", "3001,3,Yellow,Brick 2 x 4,10,scan"];
  assert.equal((await answerWith(t, { lots }))[0], "a body of owned parts: red (4)", "nor transparent, nor a grey finish, nor one no scheme can name");
  assert.equal((await answerWith(t, { lots: [...lots, "3001,47,Dark Pink,Brick 2 x 4,25,scan"] }))[0], "a body of owned parts: dark pink (5)");
  for (const [number, name] of [["66", "Pearl Light Gray"], ["119", "Pearl Very Light Gray"], ["99", "Very Light Bluish Gray"]]) {
    assert.equal((await answerWith(t, { lots: [`32524,${number},${name},Technic Beam 7,40,scan`, "32524,5,Red,Technic Beam 7,10,scan"] }))[0], "a body of owned parts: red (4)", name);
  }
  assert.equal((await answerWith(t, { lots: lots.filter((l) => /Black|Gray/.test(l)) }))[0], "a body of owned parts: none, the stock has such parts in no colour of a scheme but black and grey");
  for (const none of [[], ["71427c01,5,Red,Electric 9V Mini-Motor,1,counted"]]) assert.equal((await answerWith(t, { lots: none }))[0], "a body of owned parts: none, the stock has no such parts");
});

// A model folder whose model.ts is the call of a fixture, and its path.
function folderOf(name: string, fixture: string, call: string): string {
  const dir = join(own.dir, "rigs", name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "model.ts"), `import { ${call.split("(")[0]} } from ${JSON.stringify(pathToFileURL(join(APP, "test/fixtures", fixture)).href)};\nexport default () => ${call};\n`);
  return dir;
}

interface Named { part: string; type: "pin-hole" | "axle-hole" | "stud"; way: string; at: Point } // part: "label:line (part number)"

// The holes and studs an answer names, each point of a run by itself.
function holesIn(answer: string): Named[] {
  const types = { holes: "pin-hole", "cross holes": "axle-hole", studs: "stud" } as const;
  return [...answer.matchAll(/^([^(\n]+ \(\S+\)) (holes|cross holes|studs) (\S+): (.*)$/gm)].flatMap(([, part, kind, way, points]) =>
    [...points.matchAll(/\(([^)]*)\)(?:\.\.\(([^)]*)\) x(\d+))?/g)].flatMap(([, from, to, n]) => {
      const [a, b] = [from, to ?? from].map(pointOf);
      return Array.from({ length: Number(n ?? 1) }, (_, i): Named => ({ part, type: types[kind as keyof typeof types], way, at: a.map((v, k) => v + (i * (b[k] - v)) / Math.max(1, Number(n ?? 1) - 1)) as Point }));
    }));
}
const notShown = (answer: string): number => Number(/\n(\d+) more holes and studs do not fit; ask for a smaller box$/.exec(answer)?.[1] ?? 0);

test("the free holes of a model are those no part sits in", { skip: NO_GEOMETRY }, async () => {
  const dir = folderOf("covered", "rigs/covered.ts", "covered()");
  const holes = async (box: string): Promise<string> => {
    const answer = await lookup(["holes", dir, box]);
    assert.ok(answer.length <= MAX_ANSWER, `${box}: ${answer.length}`);
    return answer;
  };
  // Slice by slice until every answer is whole; the edges lie between the places of a model on half studs.
  const named: Named[] = [];
  for (let x = -9.13; x < 9; x += 0.5) for (const y of ["-40..-3.97", "-3.97..0.93", "0.93..40"]) {
    const answer = await holes(`x ${x.toFixed(2)}..${(x + 0.5).toFixed(2)}, y ${y}`);
    assert.equal(notShown(answer), 0, answer);
    named.push(...holesIn(answer));
  }

  const model = covered();
  const parts = model.flat();
  const connections = model.flatConnections();
  const nameOf = (p: Placed): string => `${p.label}:${p.line} (${p.part.id})`;
  const wayOf = (p: Placed, c: CatalogConnector): string => { const v = flip(mulVec(p.rotation, c.axis)); const n = v.findIndex((u) => Math.abs(u) > 0.999); return c.type === "stud" ? `${v[n] > 0 ? "+" : "-"}${"xyz"[n]}` : "xyz"[n]; };
  const text = ({ part, type, way, at }: Named): string => `${part} ${type} ${way} ${at.map((v) => (Math.round(v * 100) / 100 || 0).toFixed(2)).join()}`;
  const all = parts.flatMap((p) => p.part.connectors.flatMap((c) => (c.type === "pin-hole" || c.type === "axle-hole" || c.type === "stud" ? [{ p, c, name: text({ part: nameOf(p), type: c.type, way: wayOf(p, c), at: toStuds(worldConnector(p, c).mid) }) }] : [])));
  const taken = all.filter(({ p, c }) => connections.some(({ a, b }) => [a, b].some((e) => e.part === p.key && e.connector === c.name)));
  assert.ok(taken.length > 100);
  assert.deepEqual(named.map(text).sort(), all.filter((h) => !taken.includes(h)).map((h) => h.name).sort(), "every one but those a part sits in");
  for (const label of ["hood", "roof", "arm panel", "wall", "deck"]) assert.ok(named.some((h) => h.part.replace(/[[:].*/, "") === label), `${label} has free ones, covers too`);

  // What goes into each: a pin, an axle or a brick, laid with the middle of its connector on the place the answer gives.
  const plugs = { "pin-hole": ["2780", "pin"], "axle-hole": ["3705", "axle"], stud: ["3005", "anti-stud"] } as const;
  const put = named.map(({ type, way, at }, n): PartAt => {
    const [id, end] = plugs[type];
    const part = getPart(id);
    const own = part.connectors.find((c) => c.type === end)!;
    const target = heading(way as Dir).dir;
    const across = (v: Vec3): Vec3 => (Math.abs(v[0]) > 0.9 ? [0, 1, 0] : [1, 0, 0]);
    const rotation = mulMat(frameOf(target, across(target)), transpose(frameOf(own.axis, across(own.axis))));
    const [from, to] = type === "stud" ? [own.base, subVec(toLdu(at), scaleVec(target, 2))] : [own.mid, toLdu(at)]; // a stud is 4 LDU high
    return { part, color: 0, rotation, position: subVec(to, mulVec(rotation, from)), label: `plug ${n}` };
  });
  const filled = Model.fromPlacements("filled", [{ text: "", items: [...parts.map(({ part, color, rotation, position, label, line }) => ({ part, color, rotation, position, label, line })), ...put] }]);
  const byKey = new Map(filled.flat().map((p) => [p.key, p]));
  const joins = new Map<string, Set<string>>();
  for (const { a, b } of filled.connections) for (const [e, o] of [[a, b], [b, a]].map((ends) => ends.map((x) => byKey.get(x.part)!))) if (e.label!.startsWith("plug ")) joins.set(e.label!, (joins.get(e.label!) ?? new Set()).add(nameOf(o)));
  named.forEach((h, n) => assert.ok(joins.get(`plug ${n}`)?.has(h.part), `${text(h)} takes no ${plugs[h.type][0]}`));

  // A box of the whole model says how many it leaves out, and names what the others name.
  const whole = await holes("x -100..100");
  assert.match(whole, /^The holes and studs of covered that nothing sits in, by their middles, in studs\. What stands before one may still shut it in\.\n/);
  assert.ok(notShown(whole) > 0);
  assert.equal(holesIn(whole).length + notShown(whole), named.length);
  assert.match(whole, /: \([^)]*\)\.\.\([^)]*\) x\d+/, "a row by its ends");
  assert.match(await holes("y 100..101"), /\nnone in this box$/);
});

test("a hole that runs through another one is taken with it, a hole a string starts in is taken, and a model with faults says so", { skip: NO_GEOMETRY }, async () => {
  const save = (name: string, lines: string[]): string => {
    const at = join(own.dir, "rigs", name);
    mkdirSync(at, { recursive: true });
    writeFileSync(join(at, "model.ts"), ['import { Sketch } from "brickineer/sketch/sketch.ts";', "export default () => {", `const s = new Sketch("${name}");`, ...lines, 's.step("All");', "return s.build();", "};", ""].join("\n"));
    return at;
  };
  linkApp(own.dir, APP);
  // Panel 64782 has a hole of the whole length behind each hole of its short sides.
  const { mid, axis } = getPart("64782").connectors.find((c) => c.name === "hole0")!;
  const point = toStuds(mid);
  const names = async (at: string): Promise<string[]> => holesIn(await lookup(["holes", at, "y -100..100"])).map((h) => `${h.part.replace(/:\d+/, "")} ${h.at.map((v) => Math.round(v * 100) / 100 || 0).join()}`);
  const at = (name: string): string => `panel (64782) ${toStuds(getPart("64782").connectors.find((c) => c.name === name)!.mid).map((v) => Math.round(v * 100) / 100 || 0).join()}`;
  const panel = `s.part("64782", { hole0: ${JSON.stringify(point)} }, { up: "+y", front: "+z", label: "panel" });`;
  assert.ok(axis.some((v) => Math.abs(v) > 0.999));
  const open = await names(save("panel", [panel]));
  assert.ok(open.includes(at("hole0")) && open.includes(at("hole14")));
  const pinned = await names(save("pinned", [panel, `s.on("2780", ${JSON.stringify(point)}, ${JSON.stringify(flip(axis))}, { label: "pin" });`]));
  assert.ok(!pinned.includes(at("hole0")) && !pinned.includes(at("hole14")), pinned.join("\n"));
  assert.ok(pinned.includes(at("hole1")));
  const beam = 'const beam = s.beam("32316", [0, 0, 0], "+x", { axis: "z", label: "beam" });';
  const free = (await names(save("beam", [beam]))).length;
  const tied = await names(save("tied", [beam, 's.string([[beam, "hole2"], [2, -5, 0]]);']));
  assert.deepEqual([free, tied.length, tied.includes("beam (32316) 2,0,0")], [5, 4, false]);

  const faulty = save("faulty", ['s.beam("32316", [0, 0, 0], "+x", { label: "beam" });', 's.on("nothing", [0, 5, 0], "z");']);
  const said = await lookup(["holes", faulty, "x 0..9"]);
  assert.match(said, /\nThe model has 1 fault, which `check` names; these are the holes of what is placed\.\nbeam:\d+ \(32316\) holes /);
  for (const box of ["", "x", "x 4..1", "x 1..2, x 3..4", "w 1..2", "x 1-2"]) await assert.rejects(lookup(["holes", faulty, box]), /is no box: write one such as "x 4\.\.14, y 5\.\.10, z -4\.\.4", in studs, from the lower to the higher; an axis left out is open/, box);
});

test("lookup coverage prints every class, uncut", async () => {
  const lines = (await lookup(["coverage"])).split("\n");
  const { classes } = knowledge();
  assert.deepEqual(lines.map((line) => line.split(":")[0]), classes.map((c) => c.id));
  assert.ok(lines.join("\n").length > MAX_ANSWER);
  for (const row of [/^chain-drive: open; facts \d+ untested$/, /^slip-clutch-stage: open; facts \d+ untested, 1 not measured$/, /^large-linear-actuator: facts \d+ untested, 1 confirmed; sets \d+$/, /^motor-mount: facts \d+ untested; motor unproven$/]) assert.ok(lines.some((line) => row.test(line)), `${row} in\n${lines.join("\n")}`);
  await assert.rejects(lookup(["coverage"], { model: "rolling-chassis" }), /lookup answers these questions/);
});

test("limits, cable exits and sockets are those of the parts, and a universal joint nobody measured says so", { skip: NO_GEOMETRY }, () => {
  const limits = (...ids: string[]): unknown[] => ids.map((id) => limitOf(catalogPart(id))?.ncm);
  assert.deepEqual(limits("3706", "87083", "32062", "99008"), [50, 50, 50, 50], "axles, also with a stop at an end or in the middle");
  assert.deepEqual(limits("3649", "3647", "10928", "62520c01"), [200, 40, 40, 40]);
  assert.deepEqual(limits("3749", "43093", "6538c", "87761", "76019", "x187", "2780"), Array(7).fill(undefined), "a pin, a connector, a rack and gears without a measured torque");
  assert.equal(catalogPart("62520c01").joint?.kind, "universal", "its own number comes before its kind");
  for (const id of ["9244c01", "9244ac01"]) {
    const { ncm, gives } = limitOf(catalogPart(id))!;
    assert.deepEqual([ncm, gives], [null, "not measured; 62520c01 comes apart at 40"]);
  }
  assert.deepEqual(["58120c01", "99499c01", "58121c01", "99498c01"].map((id) => stallMost(catalogPart(id))), [15, 22, 40, null], "nobody measured the servo's");
  const exits = { "58120c01": [0, -23.5, 115.6], "58121c01": [0, -41.22, 107.02], "99499c01": [0, 0, 129.6], "99498c01": [0, -62.84, 136.02], "58123c01": [0, 10, 40] };
  for (const [id, exit] of Object.entries(exits)) {
    const cable = cableOf(catalogPart(id))!;
    cable.exit.forEach((v, i) => assert.ok(Math.abs(v - exit[i]) < 0.01, `${id}: ${cable.exit}`));
    assert.equal(cable.cm, null, id);
    assert.deepEqual(cable.exit, ribbonOf(catalogPart(id))!.start, `${id}: one answer to where a cable leaves`);
  }
  assert.equal(cableOf(catalogPart("58119c01")), null);
  assert.deepEqual(socketsOf(catalogPart("58119c01")), [[-40, -72, -8.5]]);
  assert.deepEqual(socketsOf(catalogPart("58123c01")), [[-20, -2, 28.5], [20, -2, 28.5]]);
  assert.deepEqual(socketsOf(catalogPart("58120c01")), [], "the socket on the plug at the end of its cable is none");
  const named = (id: string): Fact["name"][] => factsOf(catalogPart(id)).map((f) => f.name);
  assert.ok(named("58120c01").includes("cable") && named("58120c01").includes("stall most") && named("3706").includes("limit"));
});

test("the room of a mechanism is told of an empty stock too", { skip: NO_GEOMETRY }, async (t) => {
  const words = ["mechanism", "motor", JSON.stringify({ kind: "crank", at: [0, 2.7, 0], dir: "+x" })];
  const answer = await answerWith(t, { lots: [], words });
  assert.ok(answer.includes("room: x -2..1, y 0.8..5.1, z -2..2"), answer.join("\n"));
  assert.ok(answer.some((line) => /^- 33299 .*: takes 1, 0 left, too few$/.test(line)));
});

test("a mechanism is looked up by name, with options and beside a model, in 2,000 characters", { skip: NO_GEOMETRY }, async () => {
  const fits = async (words: string[], model?: string): Promise<string> => {
    const answer = await lookup(["mechanism", ...words], { model });
    assert.ok(answer.length <= MAX_ANSWER && !/do not fit/.test(answer), `${words.join(" ")}: ${answer.length}\n${answer}`);
    return answer;
  };
  const all = await fits([]);
  for (const m of MECHANISMS) {
    const { name, does, ports } = m.declaration;
    assert.ok(all.includes(`${name}: ${does}`), all);
    assert.equal(await fits([name]), `${cardOf([m])}\n  - color, label: as every call takes them; the labels of its parts begin with its own`, "the words of the parts card");
    const built = await fits([name, JSON.stringify(m.declaration.sample)]);
    for (const key of Object.keys(ports)) assert.match(built, new RegExp(`^- ${key}: \\S`, "m"));
  }

  const options = JSON.stringify({ kind: "M", at: [0, 3.9, 0], dir: "+x" });
  const own = await fits(["motor", options]);
  for (const line of ["room: x -6..1, y 0.8..5.35, z -2..2", "- out: at (0, 3.9, 0), dir +x, held 1, into 1", "- cable: (-5.78, 5.08, 0)", "- cells: x -6..1 z -2..2", "- top: 11", "- body: motor-body"]) assert.ok(own.split("\n").includes(line), `${line} in\n${own}`);
  // Two bricks apart: what a servo's ports give, and a list of cells as one rectangle.
  assert.match(await fits(["motor", JSON.stringify({ kind: "servo", at: [0, 3.9, 0], dir: "-z" })]), /^- cells: x -2\.\.2 z -2\.\.7$/m);

  // What is left is the count a design may use, less what the model uses as the inventory check counts it.
  const limit = partLimits();
  const { bom } = checkInventory(new ModelView(toModelJson(buildRollingChassis()))).data as { bom: BomLine[] };
  const partsOf = (answer: string): [string, number, number][] => [...answer.matchAll(/^- (\S+) .*: takes (\d+), (\d+) left/gm)].map(([, id, takes, left]) => [id, Number(takes), Number(left)]);
  const beside = partsOf(await fits(["motor", options], "rolling-chassis"));
  assert.deepEqual(partsOf(own).map(([id, takes]) => [id, takes]), beside.map(([id, takes]) => [id, takes]));
  assert.deepEqual(partsOf(own).filter(([id]) => ["58120c01", "2780"].includes(id)), [["2780", 2, limit(getPart("2780")).limit], ["58120c01", 1, limit(getPart("58120c01")).limit]]);
  for (const [n, [id, , left]] of partsOf(own).entries()) {
    assert.equal(left, limit(getPart(id)).limit, id);
    assert.equal(beside[n][2], Math.max(0, left - (bom.find((l) => l.part === id)?.needed ?? 0)), id);
  }
  assert.ok(beside.some(([, , left], n) => left < partsOf(own)[n][2]));
  assert.match(await fits(["motor", JSON.stringify({ kind: "L", at: [0, 3.9, 0], dir: "+x" })], "rolling-chassis"), /99499c01 .*: takes 1, 1 left/);
  // Beside a model that buys by colour: black and yellow pins are one kind, and those it buys are not gone from the stock.
  const folder = mkdtempSync(join(tmpdir(), "brickineer-coloured-"));
  try {
    writeFileSync(join(folder, "model.ts"), `import { Sketch } from ${JSON.stringify(join(APP, "engine/src/sketch/sketch.ts"))};
export default () => {
  const s = new Sketch("pins", { buy: true, scheme: { body: 14, frame: 72, accent: 4 } });
  [0, 0, 0, 14, 14, undefined].forEach((color, i) => s.on("2780", [4 * i, 0, 0], "z", { color }));
  s.step("Pins");
  return s.build();
};
`);
    assert.deepEqual(partsOf(await fits(["motor", options], folder)).find(([id]) => id === "2780"), ["2780", 2, limit(getPart("2780")).limit - 4], "the fixture has no yellow pin");
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }

  const run = (...args: string[]) => spawnSync(process.execPath, [join(APP, "bin/brickineer.ts"), "lookup", "mechanism", ...args], { encoding: "utf8" });
  const printed = run("motor", options, "--model", "rolling-chassis");
  assert.deepEqual([printed.stdout, printed.status], [`${await lookup(["mechanism", "motor", options], { model: "rolling-chassis" })}\n`, 0], printed.stderr);
  const refusals: [string[], RegExp][] = [
    [["motor", '{"kind":"M","at":[0,4,0],"dir":"+x"}'], /^the output at \(0, 4, 0\) is off the grid\nThe nearest that work: \(0, 3\.9, 0\) and \(0, 4\.3, 0\)/],
    [["motor", '{"kind":"M","swich":1}'], /^motor has no option swich\nIt has kind, at, /],
    [["motor", "{kind: M}"], /^the options of motor are no JSON object: \{kind: M\}/], [["motor", "3"], /^the options of motor are no JSON object: 3/],
    [["motr"], /^there is no mechanism motr; there are motor/], [["motor", options, "--model", "nothing"], /no model at .*nothing/],
  ];
  for (const [args, said] of refusals) {
    const { status, stdout, stderr } = run(...args);
    assert.deepEqual([status, stdout], [1, ""], args.join(" "));
    assert.match(stderr, said);
  }
});
