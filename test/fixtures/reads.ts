// Writes every file and folder this process looks at through node:fs or loads as a module to the file that BRICKINEER_TEST_READS names, one JSON string a line. Imported before anything else of the app.
import fs from "node:fs";
import { registerHooks, syncBuiltinESMExports } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const seen = new Set<string>();
const note = (path: unknown): void => {
  if (typeof path === "string") seen.add(resolve(path));
  else if (path instanceof URL) seen.add(fileURLToPath(path));
};
const { writeFileSync } = fs;
for (const name of ["readFileSync", "readdirSync", "existsSync", "statSync", "lstatSync", "openSync", "createReadStream", "readFile", "opendirSync"] as const) {
  const real = fs[name] as (...args: unknown[]) => unknown;
  (fs as unknown as Record<string, unknown>)[name] = (...args: unknown[]) => {
    note(args[0]);
    return real(...args);
  };
}
syncBuiltinESMExports();
registerHooks({ load: (url, context, next) => {
  if (url.startsWith("file:")) note(new URL(url));
  return next(url, context);
} });
process.on("exit", () => writeFileSync(process.env.BRICKINEER_TEST_READS!, [...seen].map((path) => `${JSON.stringify(path)}\n`).join("")));
