// Checks the types of a model's folder with the TypeScript compiler.
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { APP } from "../paths.ts";
import type { Finding } from "./report.ts";

const TSC = join(APP, "node_modules/typescript/bin/tsc");
export const TYPES = "types"; // the code of its findings
const LOCATED = /^(.+?)\((\d+),\d+\): error (TS\d+): (.*)$/;

const finding = (message: string, fix: string): Finding => ({ severity: "warning", code: TYPES, message, parts: [], fix });

function nearestConfig(dir: string): string | null {
  const file = join(dir, "tsconfig.json");
  if (existsSync(file)) return file;
  return dirname(dir) === dir ? null : nearestConfig(dirname(dir));
}

// What the compiler says of a project, its paths as seen from `cwd`, its exit code 0 where it finds nothing, and why it could not run.
const compile = (config: string, cwd: string): Promise<{ status: number | null; failed?: string; stdout: string; stderr: string }> => new Promise((done) => {
  execFile(process.execPath, [TSC, "--noEmit", "--pretty", "false", "--project", config], { cwd }, (e, stdout, stderr) =>
    done({ status: e === null ? 0 : typeof e.code === "number" ? e.code : null, failed: e !== null && typeof e.code !== "number" ? e.message : undefined, stdout, stderr }));
});

// What the compiler says of the files of `folder` alone and of what they import, under the options of a tsconfig.json: a syntax error in any file of a project keeps it from looking at the types of all others.
async function compileFolder(folder: string, options: string): ReturnType<typeof compile> {
  const dir = mkdtempSync(join(tmpdir(), "brickineer-types-"));
  try {
    const config = join(dir, "tsconfig.json");
    writeFileSync(config, JSON.stringify({ extends: options, compilerOptions: { typeRoots: [join(APP, "node_modules/@types")] }, include: [folder] })); // by default they are looked for beside this file
    return await compile(config, dirname(options));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// The type errors in the folder of `file`, a model.ts, under the nearest tsconfig.json above it; errors elsewhere are left out. One finding says so when the types could not be checked, as where that file is wrong.
export async function typeFindings(file: string): Promise<Finding[]> {
  const folder = realpathSync(dirname(resolve(file)));
  const config = nearestConfig(folder);
  if (config === null) return [finding(`the types were not checked: no tsconfig.json above ${folder}`, "Keep the model in a workspace's models/.")];
  const run = await compileFolder(folder, config);
  const lines = run.stdout.split("\n");
  const located = lines.flatMap((l) => {
    const m = LOCATED.exec(l);
    return m ? [{ path: resolve(dirname(config), m[1]), line: m[2], code: m[3], text: m[4] }] : [];
  });
  const wrong = lines.find((l) => /\.json\(\d/.test(l)); // of a tsconfig.json, whose options then do not count
  if (run.status !== 0 && (located.length === 0 || wrong !== undefined)) {
    const reason = [run.failed, wrong, ...lines, ...run.stderr.split("\n")].find((l) => l?.trim());
    return [finding(`the types were not checked: ${reason ?? "tsc failed"}`, "Run brickineer doctor --fix if a package is missing.")];
  }
  return located.filter((e) => e.path.startsWith(folder + sep))
    .map((e) => finding(`${relative(folder, e.path)}:${e.line}: ${e.text} (${e.code})`, "Correct the line: the model runs without its types being right, and may then not build what the line says."));
}
