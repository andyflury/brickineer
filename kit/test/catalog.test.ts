import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildCatalog, buildSnapshot, inventoryRows, posesOf, serialiseCatalog } from "../../engine/src/catalog/build.ts";
import type { CatalogSnapshot, LibraryPart } from "../../engine/src/catalog/library.ts";
import { fullSources, makeGeometry } from "../../engine/src/catalog/full-library.ts";
import { getPart, loadCatalog, partLibrary } from "../../engine/src/catalog/load.ts";
import { partFor } from "../../engine/src/dsl/model.ts";
import { DERIVED } from "../../engine/src/catalog/derive.ts";
import { OVERRIDES } from "../parts/behaviour.ts";
import { FLEXIBLE } from "../parts/flexible.ts";
import { importDocument } from "../../engine/src/import/import.ts";
import { parseLdraw } from "../../engine/src/import/parse.ts";
import { rebuildInventory } from "../../engine/src/inventory/rebuild.ts";
import { partsCard } from "../../engine/src/sketch/card.ts";
import { rect } from "../../engine/src/sketch/cells.ts";
import { Sketch } from "../../engine/src/sketch/sketch.ts";
import { CONNECTOR_TYPES } from "../../engine/src/catalog/connectors.ts";
import { forEachTriangle } from "../../engine/src/catalog/geometry.ts";
import { Library, refOf } from "../../engine/src/catalog/ldraw.ts";
import { gearFromTitle } from "../parts/gear-title.ts";
import { mirrorPartners } from "../../engine/src/catalog/mirrors.ts";
import { pinFriction } from "../parts/friction.ts";
import { unlikeShapes } from "../../engine/src/catalog/mapping.ts";
import { APP, WORKSPACE_ENV, workspacePaths } from "../../engine/src/paths.ts";
import { GEOMETRY_ROOT, missingFiles, packGeometry, storedSources, storeGeometry } from "../../engine/src/catalog/geometry-file.ts";
import { piecesOf } from "../../engine/src/catalog/pieces.ts";
import type { CatalogPart, PartData, Seen } from "../../engine/src/catalog/types.ts";
import { known } from "../../engine/src/knowledge/load.ts";
import { dot, length } from "../../engine/src/math.ts";
import type { Vec3 } from "../../engine/src/math.ts";
import { lookup } from "../../engine/src/lookup/lookup.ts";
import { sheetTitle } from "../../engine/src/render/render.ts";
import { FETCH, FIXTURE_WORKSPACE, fixtureSnapshot, NO_BRICKNET, NO_FULL_LIBRARY, NO_GEOMETRY } from "../../test/fixtures/workspace.ts";

const snapshot = (parts: Partial<LibraryPart>[]): CatalogSnapshot => ({
  version: 7, createdAt: "2026-11-13 00:00:00", licence: "CC BY-SA 4.0", parts: parts.map((p) => ({ id: "", revision: 1, name: "", nameDe: null, by: "person", data: {}, ...p })),
});

const parts = [...loadCatalog().values()];

test("covers every inventory part", () => {
  const owned = inventoryRows().map((r) => r.id).sort();
  assert.ok(owned.length > 0);
  assert.deepEqual(parts.filter((p) => p.source === "inventory").map((p) => p.id).sort(), owned);
});

test("parts the inventory lacks come from the library, each under its own LDraw number", () => {
  const ids = ["27938", "6573", "65414", "6542b", "60656", "58118"];
  const names = new Map(fixtureSnapshot().parts.map((p) => [p.id, p.name]));
  assert.deepEqual(
    ids.map((id) => getPart(id)).map((p) => ({ id: p.id, name: p.name, source: p.source, method: p.mapping.method, ldraw: p.ldraw })),
    ids.map((id) => ({ id, name: names.get(id), source: "shared", method: "direct", ldraw: [id] })),
  );
});

test("every override names a part of the fixture workspace's catalog", () => {
  assert.deepEqual(Object.keys(OVERRIDES).filter((id) => !loadCatalog().has(id)), ["19482c01", "2797c02"], "the two pumps, which the fixture snapshot lacks");
});

test("every part has LDraw geometry and connectors with a verification status", () => {
  for (const p of parts) {
    assert.ok(p.ldraw.length > 0, p.id);
    assert.equal(p.connectors.length > 0, !Object.hasOwn(FLEXIBLE, p.id), p.id);
    assert.ok(["complete", "reviewed", "unverified", "partial"].includes(p.verification.status), p.id);
    assert.equal(p.verification.findings, undefined, p.id);
  }
});

test("connector names are unique and axes are unit and perpendicular to ref", () => {
  for (const p of parts) {
    assert.equal(new Set(p.connectors.map((c) => c.name)).size, p.connectors.length, p.id);
    for (const c of p.connectors) {
      if (c.type === "generic") continue;
      assert.ok(Math.abs(Math.hypot(...c.axis) - 1) < 1e-2, `${p.id} ${c.name} axis`);
      assert.ok(Math.abs(c.axis[0] * c.ref[0] + c.axis[1] * c.ref[1] + c.axis[2] * c.ref[2]) < 1e-2, `${p.id} ${c.name} ref`);
    }
  }
});

test("the parts with recorded discrepancies are the only partial ones", () => {
  const partial = parts.filter((p) => p.verification.status === "partial").map((p) => p.id).sort();
  assert.deepEqual(partial, ["18948", "2637", "2739a", "2739b", "32173", "3665", "3943a", "6611", "71427c01", "92693c01"]);
  assert.equal(loadCatalog().get("3943a")?.verification.discrepancies.length, 2);
});

test("BrickNet agreement promotes an unreviewed part, and a disagreeing one stays unverified", () => {
  const promoted = loadCatalog().get("60484");
  assert.equal(promoted?.verification.status, "reviewed");
  assert.equal(promoted?.verification.review, null);
  assert.equal(promoted?.verification.bricknet.result, "agree");
  const wedge = loadCatalog().get("54384");
  assert.equal(wedge?.verification.status, "unverified");
  assert.equal(wedge?.verification.bricknet.result, "disagree");
  assert.ok(wedge?.verification.bricknet.discrepancies.some((d) => d.startsWith("antistud")));
  const said = (id: string): string[] => [loadCatalog().get(id)!.verification.status, loadCatalog().get(id)!.verification.bricknet.result];
  for (const id of ["2851", "5996", "6574"]) assert.deepEqual(said(id), ["reviewed", "agree"], `${id}, which has ball joints`);
  assert.deepEqual(said("32019"), ["unverified", "absent"], "a tyre, of which there is nothing to compare");
  assert.deepEqual(said("30395"), ["unverified", "disagree"], "a hook whose ball the catalog lacks");
});

test("the connector sheet of a part draws every connector type in a colour of its own", () => {
  const [, table] = /const COLOURS = \{([^}]*)\}/.exec(readFileSync(join(APP, "engine/src/render/page.js"), "utf8"))!;
  const colours = new Map([...table.matchAll(/"?([a-z-]+)"?: "(#[0-9a-f]{6})"/g)].map((m) => [m[1], m[2]]));
  assert.deepEqual([...colours.keys()].sort(), [...CONNECTOR_TYPES].sort());
  assert.equal(new Set(colours.values()).size, CONNECTOR_TYPES.length);
});

test("other-cyl connectors keep their group", () => {
  const joint = loadCatalog().get("9244c01");
  assert.ok(joint?.connectors.some((c) => c.type === "other-cyl" && c.group === "uniJnt"));
  const beam = loadCatalog().get("32524");
  assert.ok(beam?.connectors.some((c) => c.group === "craneArmW20"));
});

test("known parts keep their connector sets", () => {
  const count = (id: string, type: string): number => loadCatalog().get(id)?.connectors.filter((c) => c.type === type).length ?? -1;
  assert.equal(count("32524", "pin-hole"), 7);
  assert.equal(count("2780", "pin"), 2);
  assert.equal(count("3749", "pin"), 1);
  assert.equal(count("3749", "axle"), 1);
  assert.equal(count("3649", "axle-hole"), 5);
  assert.equal(count("3649", "pin-hole"), 12);
  assert.equal(count("58119c01", "pin-hole"), 21);
  assert.equal(count("62821b", "pin-hole"), 2);
});

test("a belt is usable without an end, and only a string places it", () => {
  for (const id of ["x71", "x90"]) {
    const part = getPart(id);
    assert.deepEqual([part.verification.status, part.verification.findings, part.connectors], ["reviewed", undefined, []]);
    const s = new Sketch("placed");
    const calls = [() => s.brick(id, [0, 0], 0), () => s.beam(id, [0, 0, 0], "+x"), () => s.on(id, [0, 0, 0], "z"), () => s.part(id, { hole0: [0, 0, 0] }), () => s.tread(["57519", [0, 0, 0]], [id, [9, 0, 0]])];
    for (const call of calls) call();
    s.step("");
    const model = s.build();
    assert.deepEqual([model.parts.length, model.faults.length], [0, calls.length], id);
    for (const f of model.faults) assert.deepEqual([f.message, f.fix], [`${id} is bent to run between others and has no place of its own`, "State it with `string` and `of`."]);
    // An imported file that draws one leaves it out, as it does not say what it runs between.
    const { skipped, model: imported } = importDocument(parseLdraw(`0 FILE a.ldr\n0 Name: a.ldr\n1 0 0 0 0 1 0 0 0 1 0 0 0 1 ${part.ldraw[0]}.dat\n1 0 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat\n0 STEP\n0 NOFILE\n`, "a"), { skipUnknown: true });
    assert.deepEqual([skipped.map((x) => x.ldraw), imported.parts.map((p) => p.part.id)], [[part.ldraw[0]], ["3001"]]);
  }
});

const NO_BUILD = { skip: NO_GEOMETRY || NO_BRICKNET }; // what a catalog build reads

test("the linear actuator splits into body and rod from its LDraw pieces", { skip: NO_GEOMETRY }, () => {
  const actuator = getPart("61927c01");
  assert.deepEqual(actuator.bodies?.map((b) => b.pieces.map((p) => [p.file, p.colour, p.rotation, p.position])), [
    [["47157", 25, [0, 1, 0, -1, 0, 0, 0, 0, 1], [0, 0, 0]], ["62271c01", 16, [1, 0, 0, 0, 1, 0, 0, 0, 1], [0, 0, 0]]],
    [["62274c01", 72, [1, 0, 0, 0, 1, 0, 0, 0, 1], [0, 0, 270]]],
  ]);
  assert.deepEqual(actuator.slide, { axis: [0, 0, 1], travel: 100, at: 100 });
  const onBody = (k: number) => actuator.connectors.filter((c) => c.body === k).map((c) => c.name).sort();
  assert.deepEqual([onBody(0), onBody(1)], [["axlehole0", "axlehole2", "cyl0", "cyl1", "hole1"], ["axlehole1", "cyl2", "hole0"]]);
  const lines = partLibrary().lines("61927-f2.dat")!.filter((l) => l.startsWith("1 ")).map((l) => l.trim().split(/\s+/));
  assert.deepEqual(piecesOf(actuator).map((p) => [p.file, p.colour, ...p.position, ...p.rotation]).sort(), lines.map((t) => [t[14].replace(/\.dat$/, ""), ...t.slice(1, 14).map(Number)]).sort());
  assert.equal(actuator.actuator?.advanceLdu, 100 / 27);
  assert.equal(actuator.connectors.find((c) => c.name === actuator.actuator?.input)?.body, 0);

  // The long one is mapped to its retracted pose.
  const long = getPart("40918c01");
  assert.deepEqual(long.ldraw, ["40918-f1"]);
  assert.deepEqual(long.bodies?.map((b) => b.pieces.map((p) => [p.file, p.position])), [[["47157", [0, 0, 0]], ["u9487c01", [0, 0, 0]]], [["62274c02", [0, 0, 250]]]]);
  assert.deepEqual(long.slide, { axis: [0, 0, 1], travel: 160, at: 0 });
  assert.deepEqual(long.connectors.filter((c) => c.body === 1).map((c) => c.name).sort(), ["axlehole1", "hole0"]);
  assert.equal(long.connectors.find((c) => c.name === long.actuator?.input)?.body, 0);
});

test("a universal joint splits into its two yokes, the cross with the first", () => {
  for (const [id, yoke, cross, z] of [["9244c01", "3712", "3326", 30], ["9244ac01", "575", "3326a", 30], ["62520c01", "62520", "62519", 0]] as const) {
    const joint = getPart(id);
    assert.deepEqual(joint.bodies?.map((b) => b.pieces.map((p) => [p.file, p.position[2]])), [[[yoke, -z || 0], [cross, 0]], [[yoke, z]]], id);
    assert.deepEqual(joint.connectors.map((c) => [c.name, c.body]), [["axlehole0", 0], ["axlehole1", 1], ["clip0", 0], ["clip1", 1], ["cyl0", 0], ["cyl1", 0]], id);
  }
});

test("the turntable keeps its bodies and connectors", () => {
  const turntable = getPart("48452cx1");
  assert.deepEqual(turntable.connectors.map((c) => [c.name, c.mid, c.body]), [["cyl0",[0,-22.5,0],0],["cyl1",[0,-22.5,0],1],["hole0",[-40,-40,-20],1],["hole1",[-40,-40,0],1],["hole2",[-40,-40,20],1],["hole3",[-40,0,-20],0],["hole4",[-40,0,0],0],["hole5",[-40,0,20],0],["hole6",[40,-40,-20],1],["hole7",[40,-40,0],1],["hole8",[40,-40,20],1],["hole9",[40,0,-20],0],["hole10",[40,0,0],0],["hole11",[40,0,20],0]]);
  assert.deepEqual(piecesOf(turntable), [
    { file: "48452", colour: 16, rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], position: [0, 0, 0] },
    { file: "48168", colour: 16, rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], position: [0, 0, 0] },
  ]);
});

test("all five shock absorbers of 6.5 studs split into cylinder and rod and slide 15 LDU", () => {
  for (const [id, coil] of [["731c04", "22977"], ["731c05", "70038"], ["731c06", "71953"], ["731c07", "90033"], ["731c08", "90026"]]) {
    const shock = getPart(id);
    assert.deepEqual(shock.bodies?.map((b) => b.pieces.map((p) => p.file).sort()), [["4255", coil].sort(), ["4254"]], id);
    assert.deepEqual(shock.connectors.map((c) => [c.name, c.body]), [["hole0", 0], ["hole1", 1]], id);
    assert.deepEqual(shock.slide, { axis: [0, 1, 0], travel: 15, at: 15 }, id);
    const apart = (extension?: number): number => {
      const [a, b] = partFor(id, { extension }).connectors;
      return b.mid[1] - a.mid[1];
    };
    assert.deepEqual([apart(), apart(15), apart(0)], [110, 110, 95], `${id} at rest without an extension`);
  }
});

test("racks, rings, catches, dogs and a differential's spindle carry their measured data", () => {
  const rack = { along: [1, 0, 0], normal: [0, -1, 0], pitchLdu: 8 };
  assert.deepEqual(getPart("3743").gear, { teeth: 10, type: "rack", rack: { at: [0, -3.5, 0], ...rack, length: 80 } });
  assert.deepEqual(getPart("87761").gear, { teeth: 8, type: "rack", rack: { at: [0, -5, 0], ...rack, length: 64 } });
  const { note: _, ...ring } = getPart("6539").ring!;
  assert.deepEqual(ring, {
    dogs: [{ face: [0, 0, 20], axis: [0, 0, 1] }, { face: [0, 0, -20], axis: [0, 0, -1] }],
    groove: { at: [0, 0, 0], axis: [0, 0, 1], inner: 13, outer: 20, width: 10 }, detents: [-10, 0, 10],
  });
  assert.deepEqual(getPart("6641").catch?.tips, [[0, 0, -43]]);
  for (const id of ["6542a", "6542b"]) assert.deepEqual(getPart(id).clutch?.dogs, [{ face: [0, 0, 10], axis: [0, 0, 1], depth: 11 }], id);
  assert.equal(getPart("32494").bendLimit?.degrees, 25);
  const cage = getPart("62821b");
  const turns = { teeth: 28, type: "bevel", turnsOn: "hole1", centre: [0, 0, 25] };
  assert.deepEqual([cage.gear, cage.differential?.ringGears], [{ ...turns, faces: [{ at: 20, towards: -1 }] }, [turns]]);
  assert.deepEqual(cage.connectors.map((c) => c.name), ["hole0", "hole1", "spindle0"]);
  const spindle = cage.connectors[2];
  assert.deepEqual([spindle.type, spindle.gender, spindle.base, spindle.mid, spindle.axis, spindle.length, spindle.secs], ["spindle", "M", [0, -20, 0], [0, -15, 0], [0, 1, 0], 10, "R 3 10"]);
});

test("cylinders, pneumatic switches, pulleys, knob wheels and a cam carry their measured data, and the catalog holds none of it", { skip: NO_GEOMETRY }, () => {
  const mid = (id: string, name: string): string => getPart(id).connectors.find((c) => c.name === name && c.type === "bar")!.mid.join(" ");
  const air = Object.fromEntries(Object.entries(OVERRIDES).flatMap(([id, { air: a }]) => (!a || "pumps" in a || "joins" in a ? [] : [[id, ("ports" in a ? a.ports : [a.valve.inlet, ...a.valve.outlets]).map((name) => mid(id, name))]])));
  assert.deepEqual(air, {
    "19475c01": ["0 -60 -18", "0 -10 -18"], "2793c01": ["0 -96 -28", "0 0 -28"], "47224c01": ["0 -96 -28", "0 0 -28"], // the port at the rod's end, the one at the foot
    "4694c01": ["17 26 6", "17 15 0", "17 37 0"], "4694bc01": ["17 0 -24", "17 -11 -30", "17 11 -30"], "4694cc01": ["18 0 -24", "18 -11 -30", "18 11 -30"], bb0874: ["0 0 45", "0 -20 45", "0 20 45"], // the middle one, those beside it
  });
  const corners = (id: string): Vec3[] => {
    const out: Vec3[] = [];
    for (const file of getPart(id).ldraw) forEachTriangle(partLibrary(), `${file}.dat`, (a, b, c) => out.push(a, b, c));
    return out;
  };
  const furthest = (list: Vec3[]): number => Math.round(list.reduce((r, [x, y]) => Math.max(r, Math.hypot(x, y)), 0) * 100) / 100;
  // The gasket on the rod fills the tube.
  for (const [id, gasket] of [["19475c01", "u9338"], ["2793c01", "2806"], ["47224c01", "2806"]]) {
    const out: number[] = [];
    forEachTriangle(partLibrary(), `${gasket}.dat`, (a, b, c) => out.push(...[a, b, c].map(([x, , z]) => Math.hypot(x, z))));
    const own = OVERRIDES[id].air!;
    assert.equal(Math.round(Math.max(...out) * 100) / 100, "bore" in own && own.bore, id);
  }
  for (const [id, radius] of [["4185", 27.5], ["3736", 42.5]] as const) {
    const { note: _, ...groove } = OVERRIDES[id].groove!;
    assert.deepEqual(groove, { at: [0, 0, 0], axis: [0, 0, 1], radius }, id);
    assert.equal(furthest(corners(id).filter(([, , z]) => Math.abs(z) < 2)), radius, `${id}: nothing of it stands further out in the groove's plane`);
  }
  for (const id of ["32072", "5405"]) {
    const { at, reach } = OVERRIDES[id].knobs!;
    const mesh = corners(id);
    assert.deepEqual([at.length, reach, furthest(mesh)], [4, 30, 30], id);
    for (const knob of at) assert.equal(Math.round(Math.max(...mesh.map((v) => dot(v, knob) / length(knob)))), 30, `${id}: a knob reaches out at ${knob.join(" ")}`);
  }
  for (const [id, { cam }] of Object.entries(OVERRIDES)) if (cam) assert.deepEqual(cam.bores, getPart(id).connectors.map((c) => c.name), `${id}: every hole of it takes a shaft`);
  for (const p of parts) for (const key of ["air", "groove", "knobs", "cam"]) assert.ok(!(key in p), `${p.id} ${key}`);
});

test("a three-stud driving ring, its clutch gears and a second universal joint carry their measured data", () => {
  const { note: _, ...ring } = getPart("18947").ring!;
  assert.deepEqual(ring, {
    dogs: [{ face: [0, 0, 28], axis: [0, 0, 1] }, { face: [0, 0, -28], axis: [0, 0, -1] }],
    groove: { at: [0, 0, 0], axis: [0, 0, 1], inner: 12, outer: 18, width: 10 }, detents: [-10, 0, 10],
  });
  for (const id of ["18946", "35185", "2471"]) {
    const { note: __, ...clutch } = getPart(id).clutch!;
    assert.deepEqual(clutch, { freeSpin: true, dogs: [{ face: [0, 0, 10], axis: [0, 0, 1], depth: 8 }, { face: [0, 0, -10], axis: [0, 0, -1], depth: 8 }] }, id);
  }
  assert.deepEqual(getPart("3590").clutch?.dogs, [{ face: [0, 0, 30], axis: [0, 0, 1], depth: 11 }], "on its long end alone");
  assert.deepEqual(getPart("3590").gear, { teeth: 12, type: "spur", centre: [0, 0, 0] }, "its teeth beside the middle of its bore");
  const { joint, bendLimit } = getPart("62520c01");
  assert.deepEqual([joint?.kind, joint?.bodies, bendLimit?.degrees], ["universal", ["axlehole0", "axlehole1"], 65]);
});

test("the parts official gearboxes, steering and turntables are recognised by carry their teeth, dogs, sockets and joints", () => {
  const shape = (id: string, type: string): unknown[] => getPart(id).connectors.filter((c) => c.type === type).map(({ name: _, source: __, body: ___, ...c }) => c);
  const { note: _, ...clutch } = getPart("81346").clutch!;
  assert.deepEqual(clutch, { freeSpin: true, dogs: [{ face: [0, 0, 10], axis: [0, 0, 1], depth: 8 }, { face: [0, 0, -10], axis: [0, 0, -1], depth: 8 }] });
  assert.deepEqual(getPart("35188").catch?.tips, [[24.6, 0, 0], [0, 24.6, 10], [-24.6, 0, 0], [0, -24.6, -10]], "3 LDU inside each lobe's end, as the tip of 6641");

  const cage = getPart("6573");
  const large = { teeth: 24, type: "spur", turnsOn: "hole1", centre: [0, 0, 30] };
  assert.deepEqual([cage.gear, cage.differential?.ringGears], [large, [large, { teeth: 16, type: "spur", turnsOn: "hole0", centre: [0, 0, -30] }]]);
  assert.deepEqual(cage.connectors.map((c) => c.name), ["hole0", "hole1", "spindle0"]);
  assert.deepEqual(shape("6573", "spindle"), [{ type: "spindle", base: [0, 20, 0], mid: [0, 16, 0], axis: [0, -1, 0], ref: [1, 0, 0], length: 8, gender: "M", through: false, secs: "R 4 8", group: null }]);
  for (const [id, teeth] of [["18938", 60], ["99010", 28]] as const) assert.deepEqual(getPart(id).gear, { teeth, type: "spur", turnsOn: "cyl0", centre: [0, 0, 0] }, id);

  const half = (type: string, group: string, at: number[] = [0, 0, 0], ref: number[] = [1, 0, 0]): unknown[] => [{ type, base: at, mid: at, axis: [0, 0, 1], ref, length: 0, gender: type === "cv-ball" ? "M" : "F", through: true, secs: "", group }];
  for (const id of ["52730", "4192"]) assert.deepEqual(shape(id, "cv-cup"), half("cv-cup", "cv8"), id);
  for (const id of ["52731", "77590"]) assert.deepEqual([shape(id, "cv-ball"), shape(id, "generic")], [half("cv-ball", "cv8"), []], id);
  assert.deepEqual(shape("35189", "cv-cup"), half("cv-cup", "cv4.8", [0, 0, 30], [0, 1, 0]));
  assert.deepEqual(shape("35189", "other-cyl"), [{ type: "other-cyl", base: [0, 0, 0], mid: [0, 0, 18], axis: [0, 0, 1], ref: [1, 0, 0], length: 36, gender: "M", through: false, secs: "R 14 8 R 10 18 R 9 6 _L 10 4", group: null }], "the steps of hub 92909");
  assert.equal(getPart("52731").bendLimit?.degrees, 40);

  assert.deepEqual(shape("26287", "other-cyl"), [{ type: "other-cyl", base: [0, 0, -30], mid: [0, 0, 0], axis: [0, 0, 1], ref: [1, 0, 0], length: 60, gender: "M", through: true, secs: "A 9 60", group: "drivingRing2" }]);
  assert.ok(shape("23801", "other-cyl").length === 1);
  assert.deepEqual(shape("65766", "other-cyl"), shape("23801", "other-cyl"), "two forms of one wheel bearing");

  const row = (id: string): unknown => getPart(id).gear;
  const rack = (teeth: number, at: number[]): unknown => ({ teeth, type: "rack", rack: { at, along: [1, 0, 0], normal: [0, -1, 0], pitchLdu: 8, length: 8 * teeth } });
  assert.deepEqual(["64781", "18942", "6592", "6574"].map(row), [rack(22, [0, -5, 0]), rack(32, [12, -25, 0]), rack(20, [0, -2, 0]), rack(6, [0, -3.5, 0])]);

  const link = getPart("2739a");
  assert.deepEqual(link.connectors.map((c) => [c.name, c.mid]), [["towsocket0", [0, 0, 0]], ["towsocket1", [0, 0, 100]]]);
  assert.deepEqual(link.verification.discrepancies, ["no connector at primitive 2739a:axle-hole@0 0 9.6"]);

  const jack = getPart("92693c01");
  assert.deepEqual(jack.bodies?.map((b) => b.pieces.map((p) => [p.file, p.position[2]])), [[["92693c01", 0], ["92695", 30]], [["92696", 180]]]);
  assert.deepEqual([jack.joint?.kind, jack.slide], ["slide", { axis: [0, 0, 1], travel: 60, at: 60 }]);
  const input = jack.connectors.find((c) => c.name === jack.actuator?.input)!;
  assert.deepEqual([input.type, input.body, input.mid, input.axis, input.length], ["axle", 0, [0, 0, 20], [0, 0, -1], 20]);
  assert.equal(jack.actuator?.advanceLdu, 60 / 19.9);
});

test("towballs, their sockets and constant-velocity joints are connectors of their own", () => {
  const own = (id: string): unknown[] => getPart(id).connectors.filter((c) => ["towball", "towball-socket", "cv-ball", "cv-cup", "generic"].includes(c.type)).map((c) => [c.name, c.type, c.gender, c.mid, c.group]);
  assert.deepEqual(own("6628"), [["towball0", "towball", "M", [-10, 0, 0], null]]);
  assert.deepEqual(own("2739b"), [["towsocket0", "towball-socket", "F", [0, 0, 0], null], ["towsocket1", "towball-socket", "F", [0, 0, 100], null]]);
  assert.deepEqual(own("2736"), [["towball0", "towball", "M", [-12, 0, 0], null]]);
  assert.deepEqual(own("57515"), [["towsocket0", "towball-socket", "F", [0, 0, -100], null]]);
  assert.deepEqual(own("11949"), [["towball0", "towball", "M", [-40, 0, 0], null], ["towball1", "towball", "M", [40, 0, 0], null]]);
  assert.deepEqual(own("32494"), [["cvball0", "cv-ball", "M", [0, 0, 0], "cv4.8"]]);
  assert.deepEqual(own("92906"), [["cvcup0", "cv-cup", "F", [0, 0, 0], "cv4.8"]]);
  assert.deepEqual(own("92909"), [["cvcup0", "cv-cup", "F", [0, 0, 30], "cv4.8"]]);
  // Across the slots of a cup and the pins of a ball, which run along x in 92909 and along y in the other two.
  const across = (id: string): unknown => getPart(id).connectors.find((c) => c.type.startsWith("cv-"))!.ref;
  assert.deepEqual(["32494", "92906", "92909"].map(across), [[1, 0, 0], [1, 0, 0], [0, 1, 0]]);
  assert.deepEqual(own("5996"), [["towsocket0", "towball-socket", "F", [0, 0, 0], null], ["towsocket1", "towball-socket", "F", [0, 0, 140], null]], "one of its sockets is a mirrored reference");
  assert.deepEqual(own("22484"), [["towball0", "towball", "M", [0, 0, -10], null]], "a ball two files describe is one");
  const cup = getPart("92906");
  assert.deepEqual([cup.verification.status, cup.connectors.map((c) => c.name)], ["reviewed", ["axle0", "cvcup0", "end0"]]);
  assert.deepEqual([cup.connectors[2].type, cup.connectors[2].mid, cup.connectors[2].axis], ["pin", [0, 0, -16], [0, 0, -1]]);
});

test("gear data comes from titles and overrides", () => {
  assert.deepEqual(gearFromTitle("Technic Gear 24 Tooth Crown Type 1"), { teeth: 24, type: "crown" });
  assert.equal(gearFromTitle("Technic Beam 7"), null);
  assert.deepEqual(gearFromTitle("Technic Gear 24 Tooth Clutch"), { teeth: 24, type: "clutch" });
  assert.deepEqual(gearFromTitle("Technic Gear 16 Tooth with Clutch"), { teeth: 16, type: "spur" });
  const printed = getPart("32523pb11"); // a beam whose print shows a gear
  assert.match(printed.ldrawTitle, / with .*Tooth Gear.* Pattern/);
  assert.deepEqual([gearFromTitle(printed.ldrawTitle), printed.gear], [null, undefined]);
  assert.deepEqual(gearFromTitle("Technic Gear 24 Tooth with Sticker"), { teeth: 24, type: "spur" });
  assert.equal(loadCatalog().get("3647")?.gear?.teeth, 8);
  assert.equal(loadCatalog().get("3743")?.gear?.teeth, 10);
});

test("a worm's spacing and a bevel gear's toothed faces are measured on its mesh", () => {
  const both = [{ at: -10, towards: -1 }, { at: 10, towards: 1 }];
  const faces = parts.filter((p) => p.gear?.faces).map((p) => [p.id, p.gear!.faces]);
  assert.deepEqual(Object.fromEntries(faces), {
    "6589": [{ at: 7, towards: 1 }],
    "32198": [{ at: -7, towards: -1 }],
    "87407": [{ at: -10, towards: -1 }],
    "62821b": [{ at: 20, towards: -1 }],
    "32270": both,
    "32269": both,
    "32498": both,
    "35185": both,
    "46372": both,
    "65413": both,
    "69761": [],
    "69762": [],
  });
  const spacedAs = parts.filter((p) => p.gear?.spacedAs !== undefined).map((p) => [p.id, p.gear!.spacedAs]);
  assert.deepEqual(Object.fromEntries(spacedAs), { "4716": 8, "32905": 8, "27938": 12 });
  const measured = new Set([...faces, ...spacedAs].map(([id]) => id));
  assert.deepEqual(parts.filter((p) => ["bevel", "double-bevel", "worm"].includes(p.gear?.type ?? "") && !measured.has(p.id)).map((p) => p.id), []);
});

test("pin friction reads titles and names", () => {
  assert.equal(pinFriction("Technic Pin with Friction and Slots", "Technic Pin with Friction Ridges"), "friction");
  assert.equal(pinFriction("Technic Pin", "Technic Pin without Friction Ridges"), "frictionless");
  assert.equal(pinFriction("Technic Beam 7", "Technic Liftarm"), null);
  assert.equal(pinFriction("Technic Pin with Friction with Perpendicular Pin Hole Type 1", "Technic Pin Connector Hub with 1 Pin with Friction Ridges Lengthwise"), "friction");
  assert.equal(pinFriction("Technic Pin Long with Pin Hole Type 1", "Technic Pin Connector Hub with 2 Pins with Friction Ridges Lengthwise"), "friction");
  assert.equal(pinFriction("Technic Cross Block  1 x  3 (Pin/Pin/Pin) with  2 Pins", "Technic Pin Connector Hub Perpendicular 3L with 2 Pins"), null, "a connector whose names say nothing of friction");
  const parts = [...loadCatalog().values()];
  assert.deepEqual(parts.filter((p) => p.pinFriction && !p.connectors.some((c) => c.type === "pin")).map((p) => p.id), [], "parts of the catalog with a friction and no pin end");
  assert.deepEqual(["15100", "87082"].map((id) => getPart(id).pinFriction), ["friction", "friction"]);
});

test("motors name an output connector that exists", () => {
  for (const id of ["58120c01", "58121c01", "99499c01"]) {
    const p = loadCatalog().get(id);
    assert.ok(p?.motor);
    assert.ok(p.connectors.some((c) => c.name === p.motor?.output));
    assert.ok(p.motor.stallTorqueNcm > 0 && p.motor.stallCurrentA > p.motor.noLoadCurrentA);
  }
});

test("motor, actuator and joint figures come from the facts and are the ones in use", () => {
  const motors: Record<string, number[]> = { "58120c01": [405, 0.065, 11, 0.85], "99499c01": [390, 0.12, 18, 1.3], "58121c01": [220, 0.08, 40, 1.8], "99498c01": [125, 0.1, 12.8, 0.9] };
  for (const [id, figures] of Object.entries(motors)) {
    const { noLoadRpm, noLoadCurrentA, stallTorqueNcm, stallCurrentA } = getPart(id).motor!;
    assert.deepEqual([noLoadRpm, noLoadCurrentA, stallTorqueNcm, stallCurrentA], figures, id);
    assert.deepEqual(["no-load-speed", "no-load-current", "stall-torque", "stall-current"].map((n) => known(`motor-${id}-${n}`)?.low), figures, id);
  }
  assert.deepEqual([...Object.keys(motors).map((id) => getPart(id).motor!.travelDegrees), known("motor-99498c01-travel")?.low], [undefined, undefined, undefined, 90, 90]);
  // Nobody counted the turns of the long one, so its advance is a range.
  for (const [id, travel, turns, most] of [["61927c01", 100, 27, null], ["92693c01", 60, 19.9, null], ["40918c01", 160, 42.9, 53.1]] as const) {
    assert.deepEqual([getPart(id).actuator?.advanceLdu, known(`actuator-${id}-turns`)?.low], [travel / turns, turns], id);
    assert.deepEqual(getPart(id).actuator?.derived, most === null ? undefined : { slowest: travel / most }, id);
  }
  for (const [id, degrees] of [["32494", 25], ["52731", 40], ["62520c01", 65]] as const) {
    assert.deepEqual([getPart(id).bendLimit?.degrees, known(`bend-limit-${id}`)?.low], [degrees, degrees], id);
  }
});

// Why a test that builds every slide is skipped: a drawing of one is not on this computer, without which its part is built without one.
const NO_POSES: string | false = missingFiles(1, posesOf([...loadCatalog().keys()])).length > 0 && `no drawings of the slides; get them with ${FETCH}`;

test("catalog.json matches a fresh build", { skip: NO_BUILD.skip || NO_POSES }, () => {
  const { catalog, errors } = buildCatalog(inventoryRows(), fixtureSnapshot(), storedSources(1));
  assert.deepEqual(errors, []);
  assert.equal(serialiseCatalog(catalog), readFileSync(FIXTURE_WORKSPACE.catalogJson, "utf8"));
});

test("kit/parts/behaviour.ts adds connectors of the app's own types only, and may remove any", NO_BUILD, () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-own-"));
  try {
    const ws = workspacePaths(dir);
    mkdirSync(ws.inventoryDir, { recursive: true });
    writeFileSync(ws.inventoryByPartCsv, "part_id,name,qty\n3673,Technic Pin without Friction Ridges,1\n");
    const [first] = getPart("3673").connectors.filter((c) => c.type === "pin").map(({ name: _, source: __, ...c }) => c);
    const built = (type: "pin" | "spindle") => {
      OVERRIDES["3673"] = { connectors: { remove: [{ type: "pin", near: first.mid }], add: [{ ...first, type }] } };
      const { catalog, errors } = buildCatalog(inventoryRows(ws), snapshot([]), storedSources(1));
      return { errors, connectors: catalog.parts.find((p) => p.id === "3673")!.connectors };
    };
    assert.deepEqual(built("pin").errors, ["3673: kit/parts/behaviour.ts adds a connector of type pin, which belongs in the library data"]);
    const { errors, connectors } = built("spindle");
    assert.deepEqual(errors, []);
    assert.deepEqual(connectors.filter((c) => c.source === "override").map((c) => [c.name, c.mid]), [["spindle0", first.mid]]);
  } finally {
    delete OVERRIDES["3673"];
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the two halves of a pair of panels name each other", () => {
  const imageOf = (id: string): string | undefined => loadCatalog().get(id)!.mirrorOf;
  const panels = [["64391", "64683"], ["11946", "11947"], ["87080", "87086"]];
  const wedgePlates = [["3585", "3586"], ["3933b", "3934b"], ["3935", "3936"], ["48205", "48208"], ["54383", "54384"]];
  for (const [a, b] of [...panels, ...wedgePlates]) assert.deepEqual([imageOf(a), imageOf(b)], [b, a]);
  assert.equal(imageOf("15458"), undefined, "its own mirror image");
  assert.equal(imageOf("64681"), "64393", "a fairing like 64391 but no image of it");
  for (const { id, mirrorOf } of parts) if (mirrorOf !== undefined) assert.equal(imageOf(mirrorOf), id);
});

test("of two parts that fit as well the first by id is the mirror image, in whatever order the parts come", { skip: NO_GEOMETRY }, () => {
  const [one, other] = ["64391", "64683"].map((id) => loadCatalog().get(id)!);
  const three = [one, { ...other, id: "64683b" }, other];
  for (const order of [three, three.toReversed()]) assert.deepEqual([...mirrorPartners(order, partLibrary())].sort(), [["64391", "64683"], ["64683", "64391"]]);
});

test("a library part names no part outside the library as its mirror image, and two parts outside it name each other", NO_BUILD, () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-halves-"));
  try {
    const ws = workspacePaths(dir);
    mkdirSync(ws.inventoryDir, { recursive: true });
    writeFileSync(ws.inventoryByPartCsv, "part_id,name,qty\n64391,Fairing 4,1\n64683,Fairing 3,1\n");
    const images = (library: string[]): unknown => {
      const { catalog, errors } = buildCatalog(inventoryRows(ws), snapshot(library.map((id) => ({ id, name: "Fairing" }))), storedSources(1));
      assert.deepEqual(errors, []);
      return catalog.parts.map((p) => [p.id, p.mirrorOf]);
    };
    const pair = [["64391", "64683"], ["64683", "64391"]];
    assert.deepEqual(images([]), pair);
    assert.deepEqual(images(["64391", "64683"]), pair);
    assert.deepEqual(images(["64391"]), [["64391", undefined], ["64683", undefined]]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("every part of the fixture snapshot is in the fixture catalog with its German name, and the catalog records the snapshot", () => {
  const library = fixtureSnapshot();
  assert.ok(library.parts.length > 700);
  for (const p of library.parts) assert.equal(loadCatalog().get(p.id)?.nameDe, p.nameDe ?? undefined, p.id);
  const catalog = JSON.parse(readFileSync(FIXTURE_WORKSPACE.catalogJson, "utf8")) as { snapshot: unknown; sources: { library: string } };
  assert.deepEqual(catalog.snapshot, { version: 1, createdAt: library.createdAt });
  assert.equal(catalog.sources.library, "Brickineer parts library, catalog snapshot 1 (CC BY-SA 4.0)");
});

test("the catalog carries the colours of the snapshot and none where it names none", () => {
  assert.deepEqual(getPart("2780").colours, { source: "Rebrickable", in: [[0, 40]] });
  const axle = getPart("32073");
  assert.equal("colours" in axle, false);
  assert.deepEqual(axle.verification.seen?.colours, [[71, 85], [14, 34], [0, 9], [5, 1]], "what official sets show stands apart");
  const library = fixtureSnapshot();
  for (const p of library.parts) assert.deepEqual(getPart(p.id).colours, p.data.colours, p.id);
  assert.deepEqual(library.parts.filter((p) => p.data.colours).map((p) => p.id), ["15458", "2780", "64391", "6558", "71709"]);
});

test("a part whose name and shape title agree in no word has been looked at, but for twelve", () => {
  const sameInOtherWords = ["6536", "60484", "32523", "32316", "32524", "40490", "2744", "32311", "32494", "35188", "51739", "5780"];
  const unlike = unlikeShapes(parts);
  assert.deepEqual(unlike.map((p) => p.id).sort(), sameInOtherWords.sort(), unlike.map((p) => `${p.id}: ${p.name} / ${p.ldrawTitle}`).join("\n"));
});

test("a library part the inventory lacks is in the catalog with its data, whatever its status", NO_BUILD, () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-shared-"));
  try {
    const ws = workspacePaths(dir);
    mkdirSync(ws.inventoryDir, { recursive: true });
    writeFileSync(ws.inventoryByPartCsv, "part_id,name,qty\n3647,Technic Gear 8 Tooth,4\n");
    const review = { outcome: "ok", note: "Checked", by: "agent" } as const;
    const { catalog, errors } = buildCatalog(inventoryRows(ws), snapshot([{ id: "4019", name: "Technic Gear 16 Tooth", nameDe: "Zahnrad 16" }, { id: "3647", name: "Technic Gear 8 Tooth" }, { id: "32324", name: "Technic Brick 4 x 4 Open Center", data: { mapping: { ldraw: ["32324"], method: "hand", confidence: "high", note: "LDraw's own number" } } }, { id: "3713", name: "Technic Bush", data: { review } }]), storedSources(1));
    assert.deepEqual(errors, []);
    const byId = new Map(catalog.parts.map((p) => [p.id, p]));
    assert.deepEqual(["4019", "3647", "32324", "3713"].map((id) => byId.get(id)?.source), ["shared", "inventory", "shared", "shared"]);
    assert.equal(byId.get("4019")!.verification.status, "complete");
    assert.equal(byId.get("4019")!.nameDe, "Zahnrad 16");
    assert.equal(byId.get("4019")!.sprocket?.teeth, 8, "behaviour comes from kit/parts/behaviour.ts");
    assert.equal(byId.get("32324")!.verification.status, "unverified");
    assert.deepEqual(byId.get("3713")!.verification.review, review);
    assert.deepEqual(catalog.snapshot, { version: 7, createdAt: "2026-11-13 00:00:00" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a part the snapshot lacks whose own LDraw file its slide does not fit is set aside, and the build finishes", NO_BUILD, () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-slide-"));
  try {
    const ws = workspacePaths(dir);
    mkdirSync(ws.inventoryDir, { recursive: true });
    writeFileSync(ws.inventoryByPartCsv, "part_id,name,qty\n92693c01,Technic Linear Actuator Mini,1\n3647,Technic Gear 8 Tooth,1\n");
    const { catalog, errors } = buildCatalog(inventoryRows(ws), snapshot([]), storedSources(1));
    assert.deepEqual(errors, []);
    const [jack, gear] = catalog.parts;
    assert.deepEqual([jack.ldraw, jack.verification.status, gear.verification.status], [["92693c01"], "unusable", "complete"], "LDraw's 92693c01 is the body alone");
    assert.equal(jack.verification.findings![0], "92693c01: the mapped file 92693c01 is neither of the poses 92693c01-f1 and 92693c01-f2");
    const mapping = { ldraw: ["92693c01"], method: "hand", confidence: "high" as const, note: "" };
    assert.deepEqual(buildCatalog(inventoryRows(ws), snapshot([{ id: "92693c01", name: jack.name, data: { mapping } }]), storedSources(1)).errors, [jack.verification.findings![0]], "library data that does not apply fails the build");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a library part is checked under its library name, whatever the inventory calls it", NO_BUILD, () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-name-"));
  try {
    const ws = workspacePaths(dir);
    mkdirSync(ws.inventoryDir, { recursive: true });
    writeFileSync(ws.inventoryByPartCsv, "part_id,name,qty\n32001,Technic Plate 2 x 6 [5 Holes],1\n");
    const { catalog, errors } = buildCatalog(inventoryRows(ws), snapshot([{ id: "32001", name: "Technic Plate 2 x 6 with 5 Holes" }]), storedSources(1));
    assert.deepEqual(errors, []);
    const plate = catalog.parts.find((p) => p.id === "32001")!;
    assert.equal(plate.name, "Technic Plate 2 x 6 with 5 Holes");
    assert.equal(plate.verification.status, "complete");
    assert.equal(plate.verification.rule, "technic plate 2x6");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("what a part is follows from its library name, so a strut, a layer and the parts card take a part the inventory calls otherwise", NO_BUILD, () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-renamed-"));
  const env = process.env[WORKSPACE_ENV];
  const lots = [["32316", "Technic Beam 1 x 5 Thick"], ["3701", "Technic Brick 1 x 4 [3 Pin Holes]"], ["3001", "Brick, 2 x 4"], ["32324", "Technic Brick 4 x 4 with 2 x 2 Opening"]];
  try {
    const ws = workspacePaths(dir);
    for (const folder of [ws.inventoryDir, join(dir, "catalog")]) mkdirSync(folder, { recursive: true });
    writeFileSync(ws.marker, "{}");
    writeFileSync(ws.settingsJson, "{}");
    writeFileSync(ws.inventoryLotsCsv, ["part_id,color_id,color,name,qty,source", ...lots.map(([id, name]) => `${id},11,Black,"${name}",9,set`), ""].join("\n"));
    rebuildInventory(ws.inventoryDir);
    const library = fixtureSnapshot().parts.filter((p) => lots.some(([id]) => id === p.id));
    const { catalog, errors } = buildCatalog(inventoryRows(ws), { ...fixtureSnapshot(), parts: library }, storedSources(1));
    assert.deepEqual(errors, []);
    writeFileSync(ws.catalogJson, serialiseCatalog(catalog));
    process.env[WORKSPACE_ENV] = dir;
    assert.deepEqual(lots.map(([id]) => getPart(id).name), ["Technic Liftarm Thick 1 x 5", "Technic Brick 1 x 4 with Holes", "Brick 2 x 4", "Technic Brick 4 x 4 with 2 x 2 Opening"], "a part the library lacks keeps the inventory's name");
    const drawn = (draw: (s: Sketch) => void): unknown[] => {
      const s = new Sketch("renamed");
      draw(s);
      s.step("");
      const { parts, faults } = s.build();
      return [parts.map((p) => p.part.id), faults.map((f) => f.message)];
    };
    assert.deepEqual(drawn((s) => s.strut([0, 0, 0], [4, 0, 0], { axis: "z" })), [["32316"], []]);
    assert.deepEqual(drawn((s) => s.strut([0, 0, 0], [2, 0, 0], { axis: "z", brick: true })), [["3701"], []]);
    assert.deepEqual(drawn((s) => s.layer(rect(0, 0, 4, 2), 0)), [["3001"], []]);
    const card = partsCard(false);
    for (const section of [/^## Bricks: .*\n3001 x9 /m, /^## Bricks with a row of holes: .*\n- 3701 x9 /m, /^## Straight beams: .*\n32316 x9 5$/m]) assert.match(card, section);
  } finally {
    process.env[WORKSPACE_ENV] = env;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the parts' LDraw files are those of the snapshot the catalog names; without them, or a snapshot, the command to run is named", () => {
  const env = process.env[WORKSPACE_ENV];
  const dir = mkdtempSync(join(tmpdir(), "brickineer-files-"));
  const active = (name: string, catalog: unknown): void => {
    const ws = workspacePaths(join(dir, name));
    mkdirSync(join(ws.dir, "catalog"), { recursive: true });
    writeFileSync(ws.marker, "{}");
    writeFileSync(ws.catalogJson, JSON.stringify(catalog));
    process.env[WORKSPACE_ENV] = ws.dir;
  };
  try {
    active("none", { parts: [] });
    for (const read of [loadCatalog, partLibrary]) assert.throws(read, { message: "the workspace's catalog names no catalog snapshot; run brickineer catalog build" });
    active("absent", { snapshot: { version: 999_999, createdAt: "" }, parts: [] });
    assert.throws(() => partLibrary(), { message: "the LDraw files of catalog snapshot 999999 are not on this computer; run brickineer catalog build" });
  } finally {
    process.env[WORKSPACE_ENV] = env;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a review records who made it", () => {
  assert.equal(loadCatalog().get("3711")?.verification.review?.by, "person");
  assert.equal(loadCatalog().get("2817")?.verification.review?.by, "agent");
});

test("a part that fails its checks is set aside with its findings, and design refuses it", NO_BUILD, () => {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-aside-"));
  const env = process.env[WORKSPACE_ENV];
  try {
    const ws = workspacePaths(dir);
    mkdirSync(ws.inventoryDir, { recursive: true });
    writeFileSync(ws.marker, "{}");
    writeFileSync(ws.inventoryByPartCsv, "part_id,name,qty\n6614,Technic Beam Special 1 x 5 x 3,1\n32172,Technic Pin Connector Block 3 x 3 x 1,1\n8168,Technic Axle 3.5 with Stop,1\n18946,Technic Gear 16 Tooth with Clutch on Both Sides,1\n3647,Technic Gear 8 Tooth,1\n");
    const { catalog, errors } = buildCatalog(inventoryRows(ws), snapshot([]), storedSources(1));
    assert.deepEqual(errors, []);
    const byId = new Map(catalog.parts.map((p) => [p.id, p]));
    const beam = byId.get("6614")!;
    assert.equal(beam.verification.status, "derived");
    assert.equal(beam.verification.findings, undefined);
    const derived = beam.connectors.filter((c) => c.source.startsWith(DERIVED));
    assert.deepEqual(derived.map((c) => [c.type, c.mid.join(" "), c.length]), [["pin-hole", "-20 0 0", 20], ["pin-hole", "20 0 0", 20]]);
    assert.equal(byId.get("32172")!.verification.status, "failed");
    assert.match(byId.get("32172")!.verification.findings!.join(), /^mesh inside bore 32172:pin-hole@/);
    assert.equal(byId.get("8168")!.verification.status, "unusable");
    assert.deepEqual(byId.get("8168")!.verification.findings, ["no usable connectors"]);
    assert.equal(byId.get("18946")!.verification.rule, "gear with round centre bore");
    assert.equal(byId.get("3647")!.verification.status, "complete");

    mkdirSync(join(dir, "catalog"), { recursive: true });
    writeFileSync(ws.catalogJson, serialiseCatalog(catalog));
    process.env[WORKSPACE_ENV] = dir;
    assert.throws(() => getPart("6614"), /^Error: part 6614 .* cannot be used in a design: catalog status derived, its connectors are derived from LDraw hole primitives and not yet reviewed/);
    assert.throws(() => getPart("32172"), /catalog status failed, mesh inside bore 32172:pin-hole@/);
    assert.throws(() => getPart("8168"), /catalog status unusable, no usable connectors/);
    assert.equal(getPart("3647").id, "3647");
  } finally {
    process.env[WORKSPACE_ENV] = env;
    rmSync(dir, { recursive: true, force: true });
  }
});

// Bracket 53178, whose two holes for a pin are derived, built alone with its data in a workspace that is then the active one.
async function withBracket(run: (built: (data: PartData) => CatalogPart) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-seen-"));
  const env = process.env[WORKSPACE_ENV];
  const full = fullSources();
  const bracket = { id: "53178", name: "Technic Pneumatic Cylinder Bracket" };
  storeGeometry(7, packGeometry(makeGeometry(snapshot([bracket]), full)), GEOMETRY_ROOT);
  let n = 0;
  try {
    await run((data) => {
      const ws = workspacePaths(join(dir, String((n += 1))));
      for (const folder of [ws.inventoryDir, join(ws.dir, "catalog")]) mkdirSync(folder, { recursive: true });
      writeFileSync(ws.marker, "{}");
      writeFileSync(join(ws.dir, "settings.json"), "{}");
      writeFileSync(ws.inventoryByPartCsv, "part_id,name,qty\n53178,Technic Pneumatic Cylinder Bracket,1\n");
      writeFileSync(ws.inventoryLotsCsv, "part_id,color_id,color,name,qty,source\n53178,11,Black,Technic Pneumatic Cylinder Bracket,1,scan\n");
      const { catalog, errors } = buildCatalog(inventoryRows(ws), snapshot([{ ...bracket, data }]), full);
      assert.deepEqual(errors, []);
      writeFileSync(ws.catalogJson, serialiseCatalog(catalog));
      process.env[WORKSPACE_ENV] = ws.dir;
      return catalog.parts[0];
    });
  } finally {
    process.env[WORKSPACE_ENV] = env;
    rmSync(dir, { recursive: true, force: true });
  }
}
const NO_BRACKET = { skip: NO_FULL_LIBRARY || NO_BRICKNET };
const seenBy = (over: Partial<Seen> = {}): Seen => ({ sets: 5, of: 183, by: ["42039-1", "42083-1"], joining: 7, open: [], ...over });

test("sets that seat a part on every connector confirm it, a derived hole included", NO_BRACKET, () => withBracket(async (built) => {
  const open: Seen["open"] = [{ type: "pin-hole", mid: [0, -5, 40.4] }];
  const first = async (): Promise<string> => (await lookup(["part", "53178"])).split("\n")[1];

  const half = built({ seen: seenBy({ open }) });
  assert.deepEqual([half.connectors.length, half.verification.status], [7, "derived"], "one derived hole that no two sets use");
  assert.throws(() => getPart("53178"), /catalog status derived/);
  assert.match(await first(), /catalog status derived.*; seated in 5 of 183 sets$/);

  for (const by of [[], ["42039-1"]]) {
    assert.equal(built({ seen: seenBy({ sets: by.length, by, joining: 0 }) }).verification.status, "derived", `confirmed by ${by.length} sets, with nothing open`);
    assert.throws(() => getPart("53178"), /catalog status derived/);
  }

  assert.equal(built({ seen: seenBy({ by: ["42039-1", "42039-1"] }) }).verification.status, "derived", "one set named twice is one set");

  const whole = built({ seen: seenBy() });
  assert.deepEqual([whole.verification.status, whole.verification.seen], ["confirmed", { sets: 5, of: 183, by: ["42039-1", "42083-1"] }]);
  assert.equal(getPart("53178").id, "53178");
  assert.match(await first(), /^53178 .*; confirmed by official sets 42039-1, 42083-1, not by a person$/);
  assert.equal(sheetTitle(whole), "53178 (53178) Technic Pneumatic Cylinder Bracket [confirmed by official sets 42039-1, 42083-1, not by a person]");
  assert.equal(built({ seen: seenBy({ open: [{ type: "axle-hole", mid: [0, -5, -20] }] }) }).verification.status, "confirmed", "of a derived part the derived holes count");
  assert.equal(getPart("53178").id, "53178");
  assert.match(await first(), /; confirmed by official sets 42039-1, 42083-1, not by a person$/);

  const review = { outcome: "ok", note: "Two pin holes", by: "person" } as const;
  const reviewed = built({ seen: seenBy(), review });
  assert.equal(reviewed.verification.status, "reviewed");
  assert.match(sheetTitle(reviewed), / \[ok by person, seated in 5 of 183 sets\]$/);
  assert.match(await first(), /; seated in 5 of 183 sets$/);
}));

test("an app update takes no part away that the sets made usable", NO_BRACKET, () => withBracket(async (built) => {
  try {
    const spindle = { type: "spindle", base: [0, 0, 0], mid: [0, 0, 0], axis: [1, 0, 0], ref: [0, 1, 0], length: 10, gender: "M", through: false, secs: "R 3 10", group: null } as const;
    OVERRIDES["53178"] = { connectors: { add: [{ ...spindle, base: [...spindle.base], mid: [...spindle.mid], axis: [...spindle.axis], ref: [...spindle.ref] }] } };
    const patched = built({ seen: seenBy() });
    assert.deepEqual([patched.connectors.length, patched.verification.status], [8, "unverified"], "nobody knows the added connector");
    assert.equal(getPart("53178").id, "53178");
  } finally {
    delete OVERRIDES["53178"];
  }
  assert.equal(built({ seen: seenBy({ joining: 6 }) }).verification.status, "unverified", "a hole derived since the sets were counted");
  assert.equal(getPart("53178").id, "53178");
}));

test("the holes across a cylinder's foot belong to the half that holds them", NO_BRACKET, () => {
  const { catalog, errors, warnings } = buildSnapshot(snapshot([{ id: "2793c01", name: "Pneumatic Cylinder with 2 Inlets Medium (48mm) with Black Top" }, { id: "47224c01", name: "Pneumatic Cylinder with 2 Inlets and Rounded End Medium (48mm)" }]), fullSources());
  assert.deepEqual([errors, warnings, catalog.parts.length], [[], [], 2]);
  for (const p of catalog.parts) {
    const holes = p.connectors.filter((c) => c.type === "pin-hole").map((c) => [c.mid.join(" "), c.source, c.body]);
    assert.deepEqual(holes, [["-10 0 0", "derived:peghole.dat", 0], ["0 -120 0", "connhole.dat", 1], ["10 0 0", "derived:peghole.dat", 0]], p.id);
    assert.ok(p.connectors.every((c) => c.body !== undefined), p.id);
    assert.deepEqual(p.slide, { axis: [0, -1, 0], travel: 68, at: 0 }, p.id);
  }
});

test("a derived hole whose two mouths are of two pieces is left out of a part with bodies, and the finding names them", NO_BRACKET, () => {
  const full = fullSources();
  const half = (side: 1 | -1): string => `0 Half\n1 16 ${side * 10} 0 0 0 ${-side} 0 ${-side} 0 0 0 0 ${side} peghole.dat\n1 16 0 ${side * 30} 0 1 0 0 0 1 0 0 0 1 stud.dat\n`;
  const placed = (file: string): string => `1 16 0 0 0 1 0 0 0 1 0 0 0 1 ${file}.dat\n`;
  const own: Record<string, string> = { "parts/halves.dat": `0 Halves\n${placed("half1")}${placed("half2")}`, "parts/half1.dat": half(-1), "parts/half2.dat": half(1) };
  const library = new Library({ keys: () => [...full.library.keys(), ...Object.keys(own)], text: (key) => own[key] ?? full.library.text(refOf(key))! });
  try {
    OVERRIDES.halves = { joint: { kind: "turntable", bodies: ["stud0", "stud1"], note: "" } };
    const { catalog, errors } = buildSnapshot(snapshot([{ id: "halves", name: "Halves" }]), { ...full, library, known: library });
    assert.deepEqual(errors, []);
    const [{ connectors, verification }] = catalog.parts;
    assert.deepEqual(connectors.map((c) => [c.name, c.body]), [["stud0", 0], ["stud1", 1]]);
    assert.deepEqual([verification.status, verification.findings], ["failed", ["no connector at primitive halves:pin-hole@-10 0 0", "no connector at primitive halves:pin-hole@10 0 0"]]);
  } finally {
    delete OVERRIDES.halves;
  }
});

test("the small pump, which the fixture snapshot lacks, builds with the slide of its two drawings", NO_BRACKET, () => {
  const { catalog: { parts: [pump] }, errors, warnings } = buildSnapshot(snapshot([{ id: "19482c01", name: "Pneumatic Pump 1 x 6 with Stepped Inlet" }]), fullSources());
  assert.deepEqual([errors, warnings, pump.verification.status, pump.slide], [[], [], "unverified", { axis: [0, -1, 0], travel: 40, at: 0 }]);
  assert.deepEqual(pump.connectors.map((c) => [c.name, c.mid.join(" "), c.body]), [["bar0", "0 -10 -18", 0], ["cyl0", "0 -54 0", 0], ["hole0", "0 -100 0", 1], ["hole1", "0 0 0", 0]]);
});
