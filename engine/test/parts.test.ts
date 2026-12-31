import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { getPart, loadCatalog } from "../src/catalog/load.ts";
import { runChecks } from "../src/checks/run.ts";
import { wallsOf } from "../src/checks/structure.ts";
import { ModelView } from "../src/checks/view.ts";
import { toModelJson } from "../src/dsl/export.ts";
import { worldPoint } from "../src/dsl/placement.ts";
import { kit, useKit } from "../src/kit.ts";
import type { PartIs } from "../src/kit.ts";
import type { Ref, Sketch } from "../src/sketch/sketch.ts";
import { modelOf, viewOf } from "./slats.ts";

test("a start without a kit is refused, and so is a second one", () => {
  const start = `const { kit } = await import(${JSON.stringify(new URL("../src/kit.ts", import.meta.url).href)}); kit();`;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", start], { encoding: "utf8" });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /no kit is registered: start through entry\//);
  const first = kit();
  assert.throws(() => useKit({ ...first, folder: "/another" }), /a kit is registered already: .*test-kit/);
  assert.equal(kit(), first);
});

test("a slat's holes lie a unit of 25 apart, whatever the real kit's unit is", () => {
  let slat!: Ref;
  const model = modelOf((s) => {
    slat = s.beam("slat5", [0, 0, 0], "+x");
  });
  assert.deepEqual([0, 1, 2, 3, 4].map((n) => slat.hole(n)), [[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0], [4, 0, 0]]);
  const [placed] = model.parts;
  assert.deepEqual(placed.part.connectors.map((c) => Math.round(worldPoint(placed, c.mid)[0])), [0, 25, 50, 75, 100]);
});

// Three slats side by side on two more, each held by two plugs.
function wall(s: Sketch): void {
  const across = [0, 4].map((x) => s.beam("slat5", [x, 0, 0.5], "+y"));
  for (const y of [0, 1, 2]) {
    const slat = s.beam("slat5", [0, y, 0], "+x");
    for (const post of across) s.join([slat, post], { pins: 1 });
  }
}

test("what a part is comes from the kit's answer and from no name the engine reads", (t) => {
  const model = modelOf(wall);
  const report = () => runChecks(toModelJson(model)).checks.map(({ check, findings }) => ({ check, findings: check === "inventory" ? [] : findings }));
  const walls = (): number[] => wallsOf(new ModelView(toModelJson(model))).map((w) => w.beams.length);
  const before = report();
  assert.deepEqual(before.flatMap((c) => c.findings).filter((f) => f.severity === "error"), []);
  assert.deepEqual(walls(), [3]);

  const names = [...loadCatalog().values()].map((p) => p.name);
  t.after(() => [...loadCatalog().values()].forEach((p, n) => (p.name = names[n])));
  for (const [id, name] of [["slat5", "Technic Bush"], ["plug", "Technic Beam 1 x 5"], ["rod4", "Wheel 30 x 14"]]) getPart(id).name = name;
  assert.deepEqual(report(), before);

  const { parts } = kit();
  const { is } = parts;
  t.after(() => (parts.is = is));
  parts.is = (part): PartIs => ({ ...is(part), bar: false });
  assert.deepEqual(walls(), []);
});

test("a strut and a pin are the kit's to choose", () => {
  const view = viewOf((s) => {
    const strut = s.strut([0, 0, 0], [3, 0, 0]);
    s.join([strut, s.beam("slat5", [0, 0, 0.5], "+x")]);
  });
  assert.deepEqual(view.parts.map((p) => p.part), ["slat5", "slat5", "plug", "plug"]);
  assert.deepEqual(runChecks(view.json).checks.flatMap((c) => c.findings).filter((f) => f.severity !== "info"), []);
});
