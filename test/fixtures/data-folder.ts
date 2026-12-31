// The app's data folder of a test process and of every process it starts: a temporary one, so that nothing a test stores reaches the checkout's own. It links whole the folders nothing is ever stored in, and one by one the LDraw files, the BrickNet file and the kept solids, whose stores rename a new file into place; the rest of the checkout's data is not in it. A process that a test starts keeps its test's, which BRICKINEER_TEST_DATA names; any other folder in CLAUDE_PLUGIN_DATA is left alone. Imported before engine/src/paths.ts, which reads that variable once.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const WHOLE = ["blender", "ldcad-shadow", "ldraw-complete"];
const BY_FILE = ["bricknet", "library/geometry", "solids"];

// A folder of its own for every folder in `from`, with a link to each file.
function linkFiles(from: string, to: string): void {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    const [own, link] = [join(from, entry.name), join(to, entry.name)];
    if (entry.isDirectory()) linkFiles(own, link);
    else symlinkSync(own, link);
  }
}

const { CLAUDE_PLUGIN_DATA: named, BRICKINEER_TEST_DATA: made } = process.env;
if (!named || named !== made) {
  const own = join(import.meta.dirname, "../../data");
  const dir = mkdtempSync(join(tmpdir(), "brickineer-data-"));
  process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "data"));
  for (const name of WHOLE) if (existsSync(join(own, name))) symlinkSync(join(own, name), join(dir, "data", name));
  for (const name of BY_FILE) if (existsSync(join(own, name))) linkFiles(join(own, name), join(dir, "data", name));
  process.env.CLAUDE_PLUGIN_DATA = process.env.BRICKINEER_TEST_DATA = dir;
}
