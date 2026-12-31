// Runs the checks on a model.json or on a model's builds and writes their files.
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { toModelJson } from "../dsl/export.ts";
import { faultText } from "../dsl/finished.ts";
import { toMpd } from "../dsl/ldraw-output.ts";
import type { Fault, Model } from "../dsl/model.ts";
import { hasOrder } from "../order/orders.ts";
import { APP, configuredWorkspace, lineOutside, modelDir, mpdBeside, raisedInside, toolkit, workspace } from "../paths.ts";
import { catalogVersion } from "../catalog/load.ts";
import { checkCollision } from "./collision.ts";
import { checkConnection } from "./connection.ts";
import { checkInventory, wantedList } from "./inventory.ts";
import { builtZones } from "./mechanism/zones.ts";
import { checkMotion } from "./motion.ts";
import { checkReport, CHECKS, dataOf, fullReport, totals } from "./report.ts";
import type { CheckName, CheckReport, Finding, Report } from "./report.ts";
import { shortReport } from "./short.ts";
import { checkStability } from "./stability.ts";
import type { Found } from "./stored.ts";
import { checkStructure } from "./structure.ts";
import { typeFindings } from "./types.ts";
import { ModelView } from "./view.ts";
import type { ModelJson } from "../dsl/export.ts";

const RUNNERS: Record<CheckName, (view: ModelView, builds: ModelView[]) => CheckReport> = {
  inventory: checkInventory,
  connection: checkConnection,
  collision: (view) => checkCollision(view, builtZones(view)),
  kinematics: checkMotion,
  structure: checkStructure,
  stability: checkStability,
};

export function isCheck(name: string): name is CheckName {
  return (CHECKS as readonly string[]).includes(name);
}

export interface RunOptions {
  only?: CheckName;
  builds?: ModelView[]; // of all builds of the model, the first one first; the one made from the checked json is read, not made again
}

export function runChecks(json: ModelJson, { only, builds = [] }: RunOptions = {}): Report {
  const built = builds.find((b) => b.json === json);
  const view = built ?? new ModelView(json);
  const names: readonly CheckName[] = only ? [only] : CHECKS;
  return { ...fullReport(json.name, names.map((n) => RUNNERS[n](view, built ? builds : [view]))), catalogSnapshot: catalogVersion() };
}

// A fault of the model's building: an error, or an info for a note.
const faultFinding = (f: Fault): Finding => ({
  severity: f.note ? "info" : "error", code: f.note ? "build-note" : "build",
  message: faultText(f), parts: [], fix: f.fix,
});

// The report of a build that threw, which never reached model.json. `said`: further findings on the build.
function buildFailure(model: string, e: unknown, said: Finding[]): Report {
  const [message, stack] = e instanceof Error ? [e.message, e.stack] : [String(e), undefined];
  const fix = raisedInside(stack, ...toolkit()) ? "The toolkit failed on this call. Correct the call if it is wrong, else report it with the feedback skill." : "Fix the generator at that line.";
  const finding = faultFinding({ label: "model.ts", line: lineOutside(stack, ...toolkit()), message, fix });
  return fullReport(model, [checkReport("build", [finding, ...said], null)]);
}

// What a models/<name>/model.ts exports: its default build, and optional further poses of the same model by name. Nothing checks the rest while it loads, so what shows it does.
export interface ModelModule {
  default: () => Model;
  poses?: Record<string, () => Model>;
  title?: string;
  description?: string;
  functions?: string[];
  language?: unknown; // see isLanguage
  view?: unknown; // see modelView
}

const TRACE_FRAMES = 200; // kept of an error's stack while a model is built, so that the line of model.ts is among them however deep in the toolkit it was raised

// Builds a model with stack traces that long.
function traced(build: () => Model): Model {
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = TRACE_FRAMES;
  try {
    return build();
  } finally {
    Error.stackTraceLimit = limit;
  }
}

type Build = [pose: string | undefined, build: () => Model];

// The default build and every pose, or only the pose named.
function buildsOf(name: string, module: ModelModule, pose: string | undefined): Build[] {
  const poses = module.poses ?? {};
  if (pose === undefined) return [[undefined, module.default], ...Object.entries(poses)];
  if (!Object.hasOwn(poses, pose)) throw new Error(`${name} has no pose ${pose}; poses: ${Object.keys(poses).join(", ") || "none"}`);
  return [[pose, poses[pose]]];
}

const buildName = (name: string, pose: string | undefined): string => (pose === undefined ? name : `${name}-${pose}`);

export const FETCHED_CODE = "model.ts.fetched"; // a stranger's model.ts until the parent says that it may run, a name nothing loads

// The model.ts of a model's name or folder.
export function modelFile(target: string): string {
  const dir = modelDir(target);
  const file = join(dir, "model.ts");
  if (existsSync(file)) return file;
  const fetched = join(dir, FETCHED_CODE);
  if (existsSync(fetched)) throw new Error(`the code of ${basename(dir)} is a stranger's and may not run yet; once the parent has said yes, rename ${fetched} to model.ts`);
  throw new Error(`no model at ${file}`);
}

const TOOLKIT = "brickineer/sketch/sketch.ts"; // as a model.ts imports it

// Refuses a model.ts whose import of the toolkit leads to another copy of the app, whose sketch layer would then build it, or, in the active workspace, nowhere.
function refuseForeign(file: string): void {
  let leads: string | null = null;
  try {
    leads = realpathSync(createRequire(file).resolve(TOOLKIT));
  } catch { /* nowhere */ }
  if (leads?.startsWith(realpathSync(APP) + sep)) return;
  const own = configuredWorkspace();
  if (leads === null && !(own !== null && existsSync(own) && realpathSync(file).startsWith(realpathSync(own) + sep))) return;
  throw new Error(`${file} ${leads === null ? "finds no toolkit to import" : `imports the toolkit of another copy of the app, ${leads}`}: run brickineer doctor --fix, which links the active workspace to ${APP}`);
}

// The module of a model.ts, whose code runs.
export async function loadModel(file: string): Promise<ModelModule> {
  refuseForeign(file);
  return (await import(pathToFileURL(file).href)) as ModelModule;
}

// A build without its covers, itself where it has none.
export const bareOf = (model: Model): Model => model.bare ?? model;

// A model by its name or folder, built in each pose named, or by default where none is; `all`: by default and in every pose.
export async function buildModel(target: string, poses: string[], all: boolean): Promise<{ name: string; builds: { pose: string | null; model: Model }[] }> {
  const file = modelFile(target);
  const name = basename(dirname(file));
  const module = await loadModel(file);
  const asked = poses.length > 0 ? poses.flatMap((p) => buildsOf(name, module, p)) : buildsOf(name, module, undefined).slice(0, all ? undefined : 1);
  return { name, builds: asked.map(([pose, build]) => ({ pose: pose ?? null, model: traced(build) })) };
}

export interface Checked {
  reports: Report[]; // of the default build, then of every pose checked
  models: (ModelJson | null)[]; // of each report, null where the build threw
  left: string[]; // the poses not checked, because the default build has an error
  file: string; // report.json, which holds the reports
}

export interface CheckOptions {
  only?: CheckName;
  pose?: string;
  bare?: boolean; // every build without its covers
  out?: string; // default the workspace's out/
  say?: (line: string) => void; // told of each build before it is checked
}

// A build of a module, read once for every check; `thrown` where it does not build.
type Made = { pose: string | undefined } & ({ model: Model; view: ModelView } | { model: null; thrown: unknown });

function make([pose, build]: Build): Made {
  let model: Model;
  let json: ModelJson;
  try {
    model = traced(build);
    json = { ...toModelJson(model), catalogSnapshot: catalogVersion() };
  } catch (thrown) {
    return { pose, model: null, thrown };
  }
  return { pose, model, view: new ModelView(json) };
}

// The views of a module's poses, those that do not build left out, for what reads the motion of its default build.
export const posesOf = ({ poses = {} }: Pick<ModelModule, "poses">): ModelView[] => Object.entries(poses).map(make).flatMap((m) => (m.model ? [m.view] : []));

// Writes the report.json of a folder and returns its path.
function writeReports(dir: string, reports: Report[]): string {
  const file = join(dir, "report.json");
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, `${JSON.stringify(reports, null, 1)}\n`);
  return file;
}

// Checks a module's default build and, once that has no error but missing parts, every pose, or only the pose named. A checked build's model.json and outputs go to out/<name>, or out/<name>-<pose> for a pose, whose report carries `pose`, and the reports to out/<name>/report.json. Without covers <name>-bare stands in place of <name>, the reports carry `bare`, and the .mpd, which holds the covers, is not compared. A build that throws is reported as a build failure at once.
// `source`: the module's model.ts, whose types are checked, and whose .mpd is compared, with the default build unless only one check runs. Of a model that may buy, every build has to keep the pieces of that .mpd.
export async function checkModule(name: string, module: ModelModule, options: CheckOptions = {}, source?: string): Promise<Checked> {
  const out = options.out ?? workspace().outDir;
  const asked = buildsOf(name, module, options.pose).map(([pose]) => pose);
  const types = options.pose === undefined && options.only === undefined && source !== undefined ? typeFindings(source) : []; // by a process of its own, beside the checks
  const folder = options.bare ? `${name}-bare` : name;
  const made = buildsOf(name, module, undefined).map(([pose, build]) => make([pose, options.bare ? () => bareOf(build()) : build]));
  const builds = made[0].model ? made.flatMap((m) => (m.model ? [m.view] : [])) : []; // without its first build a pose is read as a model of its own
  const check = async (m: Made, n: number, of: number): Promise<{ report: Report; json: ModelJson | null }> => {
    const { pose } = m;
    options.say?.(`checking ${buildName(folder, pose)}, build ${n} of ${of}`);
    const whole = pose === undefined && options.only === undefined ? source : undefined;
    if (!m.model) return { report: labelled(buildFailure(name, m.thrown, whole === undefined ? [] : await types), pose, options.bare), json: null };
    const { json } = m.view;
    const dir = join(out, buildName(folder, pose));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "model.json"), `${JSON.stringify(json, null, 1)}\n`);
    const report = runChecks(json, { only: options.only, builds });
    writeOutputs(dir, report);
    const said = whole === undefined ? [] : await types;
    if (whole !== undefined && !options.bare) said.push(...mpdFindings(whole, m.model));
    const lost = source === undefined ? null : keepsNothing(source, m.model);
    if (lost !== null) said.unshift(faultFinding(lost));
    const mpd = source !== undefined && m.model.buy && !options.bare ? mpdBeside(source) : null;
    // A piece that hangs loose may be a kept one whose support has moved.
    if (mpd !== null && existsSync(mpd) && !hasOrder(name)) for (const f of report.checks.flatMap((c) => c.findings)) if (f.code === "floating") f.fix += ` Or, only before parts are ordered, delete ${basename(mpd)}, so that its layers are laid anew.`;
    return { report: labelled(withBuild(report, [...m.model.faults.map(faultFinding), ...said]), pose, options.bare), json };
  };
  const [first, ...poses] = made.filter((m) => asked.includes(m.pose));
  const checked = [await check(first, 1, asked.length)];
  const waits = options.pose === undefined && checked[0].report.checks.some((c) => c.check !== "inventory" && c.errors > 0);
  const next = poses.filter((m) => !waits || !m.model);
  for (const [i, m] of next.entries()) checked.push(await check(m, i + 2, next.length + 1));
  const reports = checked.map((c) => c.report);
  const file = writeReports(join(out, folder), reports);
  return { reports, models: checked.map((c) => c.json), left: waits ? poses.flatMap((m) => (m.model ? [m.pose!] : [])) : [], file };
}

// Checks a model by its name or folder, with `short` the short report, and stores what a full check found. A workspace without a catalog and a model of another toolkit are refused before the model is loaded; a model.ts that does not load is reported as a build that throws.
export async function checkModel(target: string, options: Omit<CheckOptions, "out"> = {}): Promise<Checked & { short: string }> {
  const file = modelFile(target);
  catalogVersion();
  refuseForeign(file);
  const full = options.only === undefined && options.pose === undefined && !options.bare;
  const stored = full ? await import("./stored.ts") : null;
  stored?.beginCheck(file);
  let module: ModelModule;
  try {
    module = await loadModel(file);
  } catch (e) {
    const fail = (): never => {
      throw e;
    };
    module = { default: fail, poses: options.pose === undefined ? {} : { [options.pose]: fail } };
  }
  const checked = await checkModule(basename(dirname(file)), module, options, file);
  const short = shortReport(checked.reports, checked.models, checked.file, checked.left);
  if (checked.left.length === 0) stored?.storeCheck(file, dirname(checked.file), { reports: checked.reports, short }, options.say);
  return { ...checked, short };
}

// What a full check of a model finds as the model is now: what the last one stored where nothing it read has changed, else what one finds now.
export async function currentCheck(target: string, say: (line: string) => void): Promise<Found> {
  const file = modelFile(target);
  const name = basename(dirname(file));
  const dir = join(workspace().outDir, name);
  const { storedCheck } = await import("./stored.ts");
  const found = await storedCheck(file, dir);
  if (found === null) return checkModel(target, { say });
  say(`nothing ${name} was checked with has changed since its last full check, whose result is used`);
  for (const report of found.reports) writeOutputs(join(workspace().outDir, buildName(name, report.pose)), report);
  writeReports(dir, found.reports);
  return found;
}

// The fault of a model that may buy and does not keep the pieces of the .mpd beside its model.ts, because no function of that file was on the stack when it was built.
export function keepsNothing(file: string, model: Model): Fault | null {
  if (!model.buy || model.keeps === mpdBeside(realpathSync(file))) return null;
  return { message: `the model may buy and would choose its pieces anew after an order: nothing shows that ${basename(dirname(file))}/model.ts builds it`, fix: "Let model.ts itself call what builds it: export default () => make()." };
}

// Whether the .mpd beside a model.ts is what the model builds; null without one.
export function isWritten(file: string, model: Model): boolean | null {
  const mpd = mpdBeside(file);
  return existsSync(mpd) ? readFileSync(mpd, "utf8") === toMpd(model) : null;
}

// Says when it is not.
function mpdFindings(file: string, model: Model): Finding[] {
  if (isWritten(file, model) !== false) return [];
  return [{ severity: "info", code: "mpd-differs", message: `${basename(mpdBeside(file))} is not what model.ts builds: the model or the stock has changed since the file was written`, parts: [], fix: `Run node ${file} to write it again.${model.buy ? ` Layers and struts asked for the same keep the pieces it holds${hasOrder(basename(dirname(file))) ? "." : "; before parts are ordered, delete it first to choose every piece anew."}` : ""}` }];
}

// The report with what the build itself says as its first check.
function withBuild(report: Report, findings: Finding[]): Report {
  if (findings.length === 0) return report;
  return { ...report, ...totals([checkReport("build", findings, null), ...report.checks]) };
}

const labelled = ({ model, ...rest }: Report, pose: string | undefined, bare = false): Report => ({ model, ...(bare ? { bare: true } : {}), ...(pose === undefined ? {} : { pose }), ...rest });

// Writes the wanted list beside model.json when the inventory check ran, and its path into the report.
export function writeOutputs(dir: string, report: Report): void {
  mkdirSync(dir, { recursive: true });
  const data = dataOf(report, "inventory");
  if (!data) return;
  const short = data.bom.some((l) => l.shortfall > 0);
  const path = join(dir, "wanted.xml");
  rmSync(path, { force: true });
  if (short) writeFileSync(path, wantedList(data.bom));
  data.wantedList = short ? path : null;
}
