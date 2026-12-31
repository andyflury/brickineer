import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { deflateSync, inflateSync } from "node:zlib";
import { packGeometry, readGeometry, storeGeometry } from "../../engine/src/catalog/geometry-file.ts";
import { getPart } from "../../engine/src/catalog/load.ts";
import type { CatalogPart } from "../../engine/src/catalog/types.ts";
import { CELL, meshOf, SOLID_RULES, solidName, solidOf } from "../../engine/src/catalog/voxels.ts";
import type { PartMesh, VoxelGrid } from "../../engine/src/catalog/voxels.ts";
import { loadModel } from "../../engine/src/checks/run.ts";
import { ModelView } from "../../engine/src/checks/view.ts";
import { toModelJson } from "../../engine/src/dsl/export.ts";
import { rotationAbout } from "../../engine/src/math.ts";
import { APP, DATA, SOLIDS } from "../../engine/src/paths.ts";
import { filesUnder, ownFolder } from "../../test/fixtures/ldraw.ts";
import { FIXTURE_WORKSPACE, NO_GEOMETRY } from "../../test/fixtures/workspace.ts";

const SKIP = { skip: NO_GEOMETRY };

const nameOf = (part: CatalogPart, cell = CELL): string => solidName(SOLID_RULES, cell, meshOf(part).triangles);
const digestOf = (grid: VoxelGrid): string => createHash("sha256").update(grid.cells).digest("hex");

// Runs a test with a folder of its own.
async function withFolder(run: (dir: string) => void | Promise<void>): Promise<void> {
  const dir = ownFolder(mkdtempSync(join(tmpdir(), "brickineer-solids-")));
  try {
    await run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// The output of a script run as its own process with `dir` as the app's local folder.
const runWith = (dir: string, args: string[]): string =>
  execFileSync(process.execPath, args, { cwd: APP, encoding: "utf8", env: { ...process.env, CLAUDE_PLUGIN_DATA: dir }, maxBuffer: 256 * 1024 * 1024 });

test("a test and the processes it starts keep solids in a folder of their own, never in the checkout's", () => {
  assert.equal(SOLIDS, join(process.env.CLAUDE_PLUGIN_DATA!, "data/solids"));
  const checkout = join(APP, "data");
  if (existsSync(checkout)) assert.match(relative(realpathSync(checkout), realpathSync(DATA)), /^\.\.\//);
});

test("every part of the fixture models has the same cells with its solid made and with it read", SKIP, () => withFolder(async (dir) => {
  const meshes = new Map<string, PartMesh>();
  for (const name of readdirSync(FIXTURE_WORKSPACE.modelsDir)) {
    const { default: build, poses = {} } = await loadModel(join(FIXTURE_WORKSPACE.modelsDir, name, "model.ts"));
    for (const make of [build, ...Object.values(poses)]) for (const { catalog } of new ModelView(toModelJson(make())).parts) meshes.set(nameOf(catalog), meshOf(catalog));
  }
  assert.ok(meshes.size > 30, String(meshes.size));
  const all = (): string[] => [...meshes.values()].map((mesh) => {
    const grid = solidOf(mesh, dir);
    return [grid.nx, grid.ny, grid.nz, digestOf(grid)].join(" ");
  });
  const written = (): string[] => filesUnder(dir).map((f) => `${f} ${statSync(join(dir, f), { bigint: true }).mtimeNs}`);
  const made = all();
  const first = written();
  assert.deepEqual(filesUnder(dir).sort(), [...meshes.keys()].sort(), "the first pass keeps every solid");
  assert.deepEqual(all(), made, "the cells are the same");
  assert.deepEqual(written(), first, "the second pass writes none");
}));

test("another mesh is another solid", SKIP, () => withFolder((dir) => {
  const { triangles } = meshOf(getPart("3647"));
  const name = solidName(SOLID_RULES, CELL, triangles);
  assert.match(name, /^[0-9a-f]{64}$/);
  assert.equal(solidName(SOLID_RULES, CELL, [...triangles]), name, "the same triangles have the same name");
  assert.notEqual(solidName(SOLID_RULES, CELL, [triangles[0] + 0.1, ...triangles.slice(1)]), name, "a corner moved");
  assert.notEqual(solidName(SOLID_RULES, 0.25, triangles), name, "another cell");
  assert.notEqual(solidName(SOLID_RULES + 1, CELL, triangles), name, "other rules");
  const turned = (degrees: number): CatalogPart => ({ ...getPart("3647"), bodies: [{ pieces: [{ file: "3647", colour: 16, rotation: rotationAbout([0, 0, 1], degrees), position: [0, 0, 0] }] }] });
  assert.equal(nameOf(turned(0)), name);
  assert.notEqual(nameOf(turned(10)), name, "a piece turned");
  const cabled = getPart("58120c01");
  assert.notEqual(nameOf(cabled), nameOf({ ...cabled, flexible: undefined }), "a flexible piece left out");

  const geometry = join(dir, "data/library/geometry");
  const file = "parts/3647.dat";
  const g = readGeometry(1);
  const store = (text: string): string => storeGeometry(1, packGeometry({ ...g, ldraw: { ...g.ldraw, [file]: text } }), geometry);
  const script = `import ${JSON.stringify(pathToFileURL(join(APP, "entry/register.ts")).href)};
import { voxelsOf } from ${JSON.stringify(pathToFileURL(join(APP, "engine/src/catalog/voxels.ts")).href)};
import { getPart } from ${JSON.stringify(pathToFileURL(join(APP, "engine/src/catalog/load.ts")).href)};
const g = voxelsOf(getPart("3647"));
console.log([g.nx, g.ny, g.nz, Buffer.from(g.cells).toString("base64")].join(" "));`;
  const grid = (): string => runWith(dir, ["--input-type=module", "-e", script]);
  const kept = (): string[] => filesUnder(join(dir, "data/solids"));
  store(g.ldraw[file]);
  const sound = grid();
  assert.deepEqual(kept(), [name]);
  store(`${g.ldraw[file]}\r\n3 16 9 9 -5 9 9 5 9.4 9 5\r\n`); // a sliver between two teeth, inside the gear's bounds
  const altered = grid();
  assert.equal(kept().length, 2);
  rmSync(join(dir, "data/solids"), { recursive: true });
  assert.ok(grid() === altered, "the old solid in the folder changes nothing");
  assert.ok(altered.split(" ").slice(0, 3).join() === sound.split(" ").slice(0, 3).join() && altered !== sound, "the altered mesh fills other cells of a grid of the same size");
}));

test("a damaged solid is made again and replaced", SKIP, () => withFolder((dir) => {
  const mesh = meshOf(getPart("3001"));
  const file = join(dir, "solids", solidName(SOLID_RULES, CELL, mesh.triangles));
  const { cells } = solidOf(mesh, join(dir, "solids"));
  const sound = readFileSync(file);
  assert.deepEqual(inflateSync(sound), Buffer.from(cells));
  const changed = (at: number): Buffer => Buffer.from(sound.map((b, i) => (i === at ? b ^ 1 : b)));
  const damaged: Record<string, Uint8Array> = {
    "an empty file": Buffer.alloc(0),
    "a cut file": sound.subarray(0, sound.length / 2),
    "a file cut by one byte": sound.subarray(0, -1),
    "its first byte changed": changed(0),
    "a byte in the middle changed": changed(sound.length >> 1),
    "its last byte changed": changed(sound.length - 1),
    "a sound file with too few cells": deflateSync(cells.subarray(1), { level: 1 }),
    "a sound file with too many cells": deflateSync(Buffer.concat([cells, cells]), { level: 1 }),
  };
  for (const [what, bytes] of Object.entries(damaged)) {
    writeFileSync(file, bytes);
    assert.ok(Buffer.from(solidOf(mesh, join(dir, "solids")).cells).equals(cells), `${what}: the cells are the mesh's`);
    assert.ok(readFileSync(file).equals(sound), `${what}: the file is replaced`);
  }
  assert.deepEqual(filesUnder(dir).length, 1, "no other file is left");
  writeFileSync(join(dir, "file"), "");
  assert.ok(Buffer.from(solidOf(mesh, join(dir, "file/solids")).cells).equals(cells), "a folder that cannot be written keeps nothing");
}));

test("how solids are made is recorded with its number", SKIP, () => withFolder((dir) => {
  const digests = Object.fromEntries(["3001", "3706", "57518"].map((id) => [id, digestOf(solidOf(meshOf(getPart(id)), dir))]));
  assert.deepEqual({ rules: SOLID_RULES, digests }, {
    rules: 1,
    digests: {
      3001: "1750da82c228f42f67d485d4a0e67611c64cc38b87405a42016a2f65b1f79eda",
      3706: "149e596f7cbc65e9f54d14e59178a43323771d4da6e4540da1cf5e728ca8915e",
      57518: "0afeafedb1cc2c8cc1488bbc5fddcac37a49ce772c7bdbf0c5edaba945264c44",
    },
  }, "the rules that make solids give other cells: raise SOLID_RULES in engine/src/catalog/voxels.ts, so that no kept solid is read, and record its number and the new digests here");
}));
