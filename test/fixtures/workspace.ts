// The fixture workspace every test runs against: a copy of an inventory, its catalog, the catalog snapshot it is built from and the models the tests build. `npm test` imports this module first.
import "./data-folder.ts";
import "../../entry/register.ts";
import { cpSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { APP, FULL_LDRAW, FULL_SHADOW, LOCAL, WORKSPACE_ENV, workspacePaths } from "../../engine/src/paths.ts";
import { BRICKNET_FILE } from "../../engine/src/catalog/bricknet.ts";
import { missingFiles } from "../../engine/src/catalog/geometry-file.ts";
import { loadCatalog } from "../../engine/src/catalog/load.ts";
import { parseCatalogSnapshot } from "../../engine/src/catalog/library.ts";
import type { CatalogSnapshot } from "../../engine/src/catalog/library.ts";

if (LOCAL !== process.env.CLAUDE_PLUGIN_DATA) throw new Error("engine/src/paths.ts was read before the tests' data folder was set; run a test with --import ./test/fixtures/workspace.ts");

export const FIXTURE_WORKSPACE = workspacePaths(join(APP, "test/fixtures/workspace"));
export const FIXTURE_SNAPSHOT = join(APP, "test/fixtures/catalog/snapshot-1.json"); // the fixture catalog is built from it
// Builds the fixture catalog and downloads what it is built from and drawn from, run in the app folder.
export const FETCH = "CLAUDE_PLUGIN_OPTION_WORKSPACE=$PWD/test/fixtures/workspace node bin/brickineer.ts catalog build --snapshot test/fixtures/catalog/snapshot-1.json";
export const fixtureSnapshot = (): CatalogSnapshot => parseCatalogSnapshot(JSON.parse(readFileSync(FIXTURE_SNAPSHOT, "utf8")), 1);
process.env[WORKSPACE_ENV] = FIXTURE_WORKSPACE.dir;

export const NO_STOCK = ["brickineer.json", "settings.json", "catalog"]; // what a copy without the inventory holds
// Copies these files and folders of a workspace, the fixtures' or the one in `from`, into the folder `dir`.
export function copyWorkspace(dir: string, names = [...NO_STOCK, "inventory"], from = FIXTURE_WORKSPACE.dir): void {
  for (const name of names) cpSync(join(from, name), join(dir, name), { recursive: true });
}

// Why a test that needs what the fixture catalog's parts are drawn from is skipped: a file of it is not on this computer. False when all are; one that is here and cannot be read is an error.
export const NO_GEOMETRY: string | false = missingFiles(1, [...loadCatalog().values()].flatMap((p) => p.ldraw)).length > 0 && `no LDraw files of the fixture catalog; get them with ${FETCH}`;
// The same for the BrickNet data, which a catalog build reads.
export const NO_BRICKNET: string | false = !existsSync(BRICKNET_FILE) && `no BrickNet data; get it with ${FETCH}`;
// The same for the whole LDraw library and the shadow library, which only a maintainer keeps.
export const NO_FULL_LIBRARY: string | false = (!existsSync(FULL_LDRAW) || !existsSync(FULL_SHADOW)) && "no whole LDraw library and shadow library, which only a maintainer keeps";
