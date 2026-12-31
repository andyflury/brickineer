import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { linkApp } from "../../engine/src/doctor.ts";
import type { ModelModule } from "../../engine/src/checks/run.ts";
import { finishedBuild } from "../../engine/src/dsl/finished.ts";
import { APP, WORKSPACE_ENV, workspacePaths } from "../../engine/src/paths.ts";
import { writeShortfall } from "../../engine/src/shortfall/page.ts";
import { bakeModel } from "../../engine/src/community/bake.ts";
import { saveMpd } from "../../engine/src/sketch/sketch.ts";
import { writeViewer } from "../../engine/src/viewer/build.ts";
import { writeLibrary } from "../../engine/src/viewer/library.ts";
import { filesUnder, ownFolder } from "../../test/fixtures/ldraw.ts";
import { NO_PICTURES } from "../../test/fixtures/part-pictures.ts";
import { copyWorkspace, NO_GEOMETRY } from "../../test/fixtures/workspace.ts";

// A workspace whose one model has a part that cannot be placed.
const root = ownFolder(mkdtempSync(join(tmpdir(), "brickineer-finished-")));
after(() => rmSync(root, { recursive: true, force: true }));
const ws = workspacePaths(root);
copyWorkspace(root);
linkApp(root, APP);
process.env[WORKSPACE_ENV] = root;

function writeModel(dir: string): string {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "model.ts"), `import { Sketch } from ${JSON.stringify(pathToFileURL(join(APP, "engine/src/sketch/sketch.ts")).href)};
export const language = "en";
export const title = "Wall";
export const description = "A wall.";
export default () => {
  const s = new Sketch("wall");
  s.brick("3001", [0, 0], 0);
  s.brick("no-such-part", [0, 0], 3, { label: "top" });
  s.step("Lay the wall");
  return s.build();
};
`);
  return dir;
}
const wall = writeModel(join(ws.modelsDir, "wall"));
const FAULT = "wall is not finished, it has 1 fault:\n  top (line 8): part no-such-part is not in the catalog";
const out = join(root, "made");

const NONE_LEFT = `no model can be shown, so the library stays as it was:\nwall: ${FAULT}`;
const library = (): Promise<unknown> => writeLibrary(join(root, "library"), NO_PICTURES);
const COMMANDS: [name: string, run: () => Promise<unknown>, message?: string][] = [
  ["shortfall", () => writeShortfall(["wall"], { pictures: NO_PICTURES, out })],
  ["viewer", () => writeViewer("wall", join(out, "wall.html"))],
  ["library", library, NONE_LEFT],
  ["share", () => bakeModel(wall, join(root, "baked"), { appVersion: "test", author: "A", licence: "CC BY-SA 4.0" })],
];
for (const [name, run, message = FAULT] of COMMANDS) {
  test(`${name} refuses a model with a fault by its name`, { skip: NO_GEOMETRY }, async () => {
    await assert.rejects(run(), { message });
    assert.deepEqual(["made", "library", "baked"].flatMap((folder) => filesUnder(join(root, folder))), [], "no file is written");
  });
}

test("the library keeps its pages whole when no model can be shown", { skip: NO_GEOMETRY }, async () => {
  const old = join(root, "library/models");
  mkdirSync(old, { recursive: true });
  writeFileSync(join(old, "crane.html"), "old page");
  await assert.rejects(library(), { message: NONE_LEFT });
  assert.deepEqual([readdirSync(join(root, "library")), readdirSync(old)], [["models"], ["crane.html"]]);
});

test("a model.ts writes no .mpd of a model with a fault, and a note is no fault", async () => {
  const { default: build } = (await import(pathToFileURL(join(wall, "model.ts")).href)) as ModelModule;
  const model = build();
  assert.throws(() => saveMpd(model, pathToFileURL(join(wall, "model.ts")).href), { message: FAULT });
  assert.ok(!existsSync(join(wall, "wall.mpd")));
  model.faults.splice(0, 1, { label: "wall", message: "it leaves out 2 cells", fix: "Nothing to do.", note: true });
  assert.equal(finishedBuild({ default: () => model }, "wall"), model);
});

test("a model whose generator throws is refused by its name", () => {
  assert.throws(() => finishedBuild({ default: () => { throw new Error("no fit"); } }, "cart"), { message: "cart does not build: no fit" });
});
