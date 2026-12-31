// `node entry/doctor.ts doctor` with the options of its form in entry/usage.ts, or with --help, which bin/brickineer runs for the doctor command: it works before the npm packages are installed and the app's own are linked, so it loads neither until a repair has done both.
import { join } from "node:path";
import { parseArgs } from "node:util";
import { defaultActions, defaultProbes, doctorCommand, familyWarnings } from "../engine/src/doctor.ts";
import type { FixActions, Probes } from "../engine/src/doctor.ts";
import { allowSlowConnections } from "../engine/src/library/retry.ts";
import { APP } from "../engine/src/paths.ts";
import { formsOf } from "./usage.ts";

// The files, and folders of them, that decide a catalog entry: how one is built, what the build asks of the kit, and the facts it takes figures and their sources from.
const SOURCES = [
  "engine/src/catalog/", "engine/src/dsl/compat.ts", "engine/src/knowledge/load.ts",
  "kit/joints/table.ts", "kit/motion/teeth.ts", "kit/parts/behaviour.ts", "kit/parts/card.ts", "kit/parts/flexible.ts", "kit/parts/friction.ts", "kit/parts/gear-title.ts", "kit/parts/known-geometry.ts",
  "kit/knowledge/facts/", "kit/knowledge/sources.json", "kit/knowledge/trials.json",
].map((name): Probes["sources"][number] => [name, join(APP, name)]);

const catalogBuild: FixActions["catalogBuild"] = async (ws) => {
  await import("./register.ts");
  const { writeCatalog } = await import("../engine/src/catalog/build.ts");
  const { catalog, warnings } = await writeCatalog(ws);
  return familyWarnings(catalog, warnings);
};

allowSlowConnections();
try {
  const { values } = parseArgs({ args: process.argv.slice(3), options: { help: { type: "boolean", default: false }, fix: { type: "boolean", default: false }, json: { type: "boolean", default: false }, quiet: { type: "boolean", default: false } } });
  if (values.help) console.log(formsOf("doctor", undefined));
  else process.exitCode = await doctorCommand(values, defaultProbes(APP, SOURCES), defaultActions(catalogBuild));
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
}
