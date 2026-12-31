// What every test of the engine starts with: the test-kit, and a data folder and a workspace of the process's own, with the test-kit's drawings as the geometry file of snapshot 1 and 20 of each of its parts. Whatever data folder and workspace the environment names is left alone.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const own = mkdtempSync(join(tmpdir(), "brickineer-engine-"));
process.on("exit", () => rmSync(own, { recursive: true, force: true }));
process.env.CLAUDE_PLUGIN_DATA = own;

// paths.ts reads the variable once, so everything that leads to it is imported after it is set.
const { useKit } = await import("../src/kit.ts");
const { GEOMETRY_ROOT, packGeometry, storeGeometry } = await import("../src/catalog/geometry-file.ts");
const { folderSource } = await import("../src/catalog/ldraw.ts");
const { serialiseLots } = await import("../src/inventory/rebuild.ts");
const { WORKSPACE_ENV, workspacePaths } = await import("../src/paths.ts");
const { testKit } = await import("../../test-kit/index.ts");
const { catalogParts } = await import("../../test-kit/parts.ts");

useKit(testKit);

const drawings = folderSource(join(testKit.folder, "drawings"));
const ldraw = Object.fromEntries([...drawings.keys()].map((key) => [key, drawings.text(key)]));
storeGeometry(1, packGeometry({ snapshot: 1, ldrawRelease: "none", shadowCommit: "none", ldraw, shadow: {}, keywords: {}, notices: {} }), GEOMETRY_ROOT);

const ws = workspacePaths(join(own, "workspace"));
process.env[WORKSPACE_ENV] = ws.dir;
const parts = catalogParts();
for (const dir of [ws.inventoryDir, join(ws.dir, "catalog")]) mkdirSync(dir, { recursive: true });
writeFileSync(ws.marker, JSON.stringify({ workspace: 1 }));
writeFileSync(ws.catalogJson, JSON.stringify({ snapshot: { version: 1, createdAt: "2026-01-01" }, parts }));
writeFileSync(ws.inventoryLotsCsv, serialiseLots(parts.map(({ id, name }) => ({ part_id: id, color_id: "1", color: "Chalk", name, qty: 20, source: "counted" }))));
