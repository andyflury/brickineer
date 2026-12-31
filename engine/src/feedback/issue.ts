// `brickineer feedback draft`: one structured GitHub issue from a build's findings, the model's newest design retro and its check report, written to <workspace>/out/feedback/ for the feedback skill to show and file.
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Report } from "../checks/report.ts";
import { screeningNote, screenText } from "../community/screen.ts";
import type { PersonalData } from "../community/screen.ts";
import { fact, knowledge, sentence } from "../knowledge/load.ts";
import { APP, workspace } from "../paths.ts";
import { readSource } from "../source.ts";
import type { WorkspacePaths } from "../paths.ts";

const FINDING_TAGS = ["part", "model", "module", "check", "skill", "fact"] as const;
export type FindingTag = (typeof FINDING_TAGS)[number];
const BUILD_OUTCOMES = ["complete", "partial", "failed", "none"] as const; // none: nothing was built, and the report is about what the screen showed

export interface Finding {
  tag: FindingTag;
  step?: string;
  text: string;
  evidence: string;
  partsUsedInstead?: string;
  fact?: string; // with the tag `fact` and only with it: the id of a fact in the kit's knowledge/
  readings?: number[]; // what was measured of that fact, in its unit
  unit?: string;
}

// What the skill writes, in English, from the family's notes and photos.
export interface Findings {
  model: string; // the model folder's name
  build: (typeof BUILD_OUTCOMES)[number];
  reached?: string; // how far the build got, e.g. "step 23 of 61" or "finished model"; required of a build
  summary: string; // one or two sentences
  record?: string; // the build record's path in the workspace, e.g. wiki/builds/bulldozer-2026-11-13.md; required of a build
  worked: string[];
  findings: Finding[];
}

export interface IssueContext {
  appVersion: string;
  catalogSnapshot: string | null; // the catalog snapshot version the model was checked against
  remixOf: string | null; // the library model it was fetched from
  retro: { file: string; markdown: string } | null;
  report: Report | null;
  labels: string[];
  workspace: string; // the workspace's folder, which the issue does not name
}

export interface Draft {
  title: string;
  labels: string[];
  body: string;
  warnings: PersonalData[]; // personal data the body may hold
}

const str = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";

// Refuses a finding tagged `fact` without a fact there is, and readings that are not in the fact's unit.
function checkFact({ tag, fact: id, readings, unit }: Finding, at: string): void {
  const read = readings !== undefined || unit !== undefined;
  if (tag !== "fact") {
    if (id !== undefined || read) throw new Error(`${at}: only a finding tagged fact has a fact, readings and a unit`);
    return;
  }
  const about = knowledge().facts.find((f) => f.id === id);
  if (about === undefined) throw new Error(`${at}: fact must be the id of a fact in the app's kit/knowledge/, not ${JSON.stringify(id)}`);
  if (!read) return;
  if (!Array.isArray(readings) || readings.length === 0 || !readings.every((r) => Number.isFinite(r) && r > 0)) throw new Error(`${at}: readings must be a list of numbers above 0`);
  if (about.unit === null) throw new Error(`${at}: ${about.id} has no number to read: ${sentence(about, "en")}`);
  if (unit !== about.unit) throw new Error(`${at}: readings of ${about.id} must be in ${about.unit}: ${sentence(about, "en")}`);
}

export function parseFindings(value: unknown): Findings {
  const f = value as Partial<Findings> | null;
  if (typeof f !== "object" || f === null) throw new Error("findings: not a JSON object");
  for (const key of ["model", "summary"] as const) if (!str(f[key])) throw new Error(`findings: ${key} must be a non-empty string`);
  if (!(BUILD_OUTCOMES as readonly unknown[]).includes(f.build)) throw new Error(`findings: build must be one of ${BUILD_OUTCOMES.join(", ")}`);
  if (f.build !== "none") for (const key of ["reached", "record"] as const) if (!str(f[key])) throw new Error(`findings: ${key} must be a non-empty string`);
  if (!Array.isArray(f.worked) || !f.worked.every(str)) throw new Error("findings: worked must be a list of strings");
  if (!Array.isArray(f.findings)) throw new Error("findings: findings must be a list");
  f.findings.forEach((x, i) => {
    if (!(FINDING_TAGS as readonly unknown[]).includes(x?.tag)) throw new Error(`findings[${i}]: tag must be one of ${FINDING_TAGS.join(", ")}`);
    if (!str(x.text) || !str(x.evidence)) throw new Error(`findings[${i}]: text and evidence must be non-empty strings`);
    checkFact(x, `findings[${i}]`);
  });
  return f as Findings;
}

// The section of a retro headed "Proposals" (or "Vorschläge"), up to the next heading of the same or a higher level.
export function retroProposals(markdown: string): string | null {
  const lines = markdown.split("\n");
  const start = lines.findIndex((l) => /^#{1,6}\s+(?:\d+\.\s*)?(?:\*\*)?(?:proposals|vorschläge)\b/i.test(l));
  if (start === -1) return null;
  const level = /^#+/.exec(lines[start])![0].length;
  const end = lines.findIndex((l, i) => i > start && /^#+\s/.test(l) && /^#+/.exec(l)![0].length <= level);
  const body = lines.slice(start + 1, end === -1 ? undefined : end).join("\n").trim();
  return body === "" ? null : body;
}

// The labels of the issue template a report is filed under: the bug one where nothing was built, else the build-problem one.
function templateLabels(build: Findings["build"]): string[] {
  const m = /^labels:\s*\[([^\]]*)\]/m.exec(readFileSync(join(APP, `.github/ISSUE_TEMPLATE/${build === "none" ? "bug" : "build-problem"}.yml`), "utf8"));
  return m ? m[1].split(",").map((s) => s.trim()).filter((s) => s !== "") : [];
}

function checkSummary(report: Report): string {
  const lines = report.checks.map((c) => `- ${c.check}: ${c.errors} errors, ${c.warnings} warnings`);
  const notable = report.checks.flatMap((c) => c.findings.filter((f) => f.severity !== "info").map((f) => `  - ${c.check} ${f.severity}: ${f.message}`)).slice(0, 20);
  return [`${report.ok ? "Passes" : "Fails"} with ${report.errors} errors and ${report.warnings} warnings.`, "", ...lines, ...(notable.length > 0 ? ["", "Findings:", "", ...notable] : [])].join("\n");
}

function median(values: number[]): number {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[middle] : Number(((sorted[middle - 1] + sorted[middle]) / 2).toPrecision(12));
}

const escaped = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// The text with the workspace's folder as [workspace], the app's as [app] and the home folder as ~, wherever one stands as it is, with its links resolved or in a file URL.
function withoutFolders(text: string, workspaceDir: string): string {
  const folders = ([[workspaceDir, "[workspace]"], [APP, "[app]"], [homedir(), "~"]] as const).flatMap(([dir, shown]) =>
    [dir, existsSync(dir) ? realpathSync(dir) : dir].flatMap((d) => [d, pathToFileURL(d).pathname]).filter((d) => d.length > 1).map((d) => [d, shown] as const));
  return folders.toSorted(([a], [b]) => b.length - a.length).reduce((t, [dir, shown]) => t.replace(new RegExp(`${escaped(dir)}(?![\\p{L}\\p{N}_-])`, "gu"), () => shown), text);
}

export function draftIssue(findings: Findings, context: IssueContext): Draft {
  const clean = (text: string): string => withoutFolders(text, context.workspace);
  const first = findings.findings.slice(0, 1).map((f) => clean(f.text).replace(/\s+/g, " ").slice(0, 80))[0];
  const title = `${findings.model}: ${first ?? `${findings.build} build, no problems`}`;
  const sections = [
    ["Summary", findings.summary],
    ["Model and versions", [
      `- Model: ${findings.model}${context.remixOf ? ` (fetched from library model ${context.remixOf})` : ""}`,
      `- Build: ${findings.build}${findings.reached ? `, ${findings.reached}` : ""}`,
      `- App version: ${context.appVersion}`,
      `- Catalog snapshot: ${context.catalogSnapshot ?? "not recorded"}`,
      ...(findings.record ? [`- Build record: ${findings.record} in the family's workspace (not public)`] : []),
    ].join("\n")],
    ["What worked", findings.worked.length > 0 ? findings.worked.map((w) => `- ${w}`).join("\n") : "Nothing reported."],
    ["Findings", findings.findings.length === 0 ? "None." : findings.findings.map((f, i) => [
      `${i + 1}. **${f.tag}**${f.fact ? ` \`${f.fact}\`` : ""}${f.step ? ` (step ${f.step})` : ""}: ${f.text}`,
      `   - Evidence: ${f.evidence}`,
      ...(f.partsUsedInstead ? [`   - Parts used instead: ${f.partsUsedInstead}`] : []),
      ...(f.fact ? [`   - Fact: ${sentence(fact(f.fact), "en")}`] : []),
      ...(f.readings ? [`   - Readings in ${f.unit}: ${f.readings.join(", ")}; median ${median(f.readings)}`] : []),
    ].join("\n")).join("\n")],
    ["Check report", context.report ? checkSummary(context.report) : "Not attached."],
    ["Design retro proposals", context.retro ? `From \`${context.retro.file}\`:\n\n${retroProposals(context.retro.markdown) ?? "The retro has no Proposals section."}` : "No design retro for this model."],
    ["Photos", "Photos stay with the family. The findings above describe what they show."],
  ];
  const body = clean(`${sections.map(([h, b]) => `## ${h}\n\n${b}`).join("\n\n")}\n`);
  return { title, labels: context.labels, body, warnings: screenText("issue", body) };
}

// The files of a model in a folder, named <model>-<YYYY-MM-DD>[-N].md, sorted; none when there is no such folder.
function datedFiles(dir: string, model: string): string[] {
  const pattern = new RegExp(`^${escaped(model)}-\\d{4}-\\d{2}-\\d{2}(?:-\\d+)?\\.md$`);
  return existsSync(dir) ? readdirSync(dir).filter((f) => pattern.test(f)).sort() : [];
}

export const BUILD_COMPLETE = "Build: complete"; // the line of a build record that says the model was finished on real bricks

// Whether a build record of the model holds the line of a complete build.
export function isBuilt(ws: WorkspacePaths, model: string): boolean {
  const dir = join(ws.wikiDir, "builds");
  return datedFiles(dir, model).some((f) => readFileSync(join(dir, f), "utf8").split(/\r?\n/).some((line) => line.trimEnd() === BUILD_COMPLETE));
}

// The newest retro of a model in <workspace>/retros/.
function newestRetro(ws: WorkspacePaths, model: string): { file: string; markdown: string } | null {
  const name = datedFiles(ws.retrosDir, model).at(-1);
  return name === undefined ? null : { file: `retros/${name}`, markdown: readFileSync(join(ws.retrosDir, name), "utf8") };
}

export interface DraftOptions {
  findingsFile: string;
  checkFile?: string; // the report.json of `brickineer check <model>`, whose first report, the default build's, is taken
  appVersion: string;
  today?: string; // YYYY-MM-DD
  ws?: WorkspacePaths; // default the active workspace
}

export interface DraftResult extends Omit<Draft, "body"> {
  screening: string | null; // what no warnings mean; null where there are some
  bodyFile: string;
  retro: string | null;
}

// Writes <workspace>/out/feedback/<model>-<date>.md (the body) and .json (title and labels).
export function writeDraft(options: DraftOptions): DraftResult {
  const ws = options.ws ?? workspace();
  const findings = parseFindings(JSON.parse(readFileSync(options.findingsFile, "utf8")));
  const modelDir = join(ws.modelsDir, findings.model);
  if (!existsSync(modelDir)) throw new Error(`no model ${findings.model} in ${ws.modelsDir}`);
  const catalog = existsSync(ws.catalogJson) ? (JSON.parse(readFileSync(ws.catalogJson, "utf8")) as { snapshot?: { version?: unknown } }) : {};
  const report = options.checkFile ? (JSON.parse(readFileSync(options.checkFile, "utf8")) as Report[])[0] : null;
  const snapshot = report?.catalogSnapshot ?? catalog.snapshot?.version; // the check's snapshot, else the workspace catalog's
  const retro = newestRetro(ws, findings.model);
  const draft = draftIssue(findings, {
    appVersion: options.appVersion,
    catalogSnapshot: typeof snapshot === "number" ? String(snapshot) : null,
    remixOf: readSource(modelDir)?.remixOf ?? null,
    retro,
    report,
    labels: templateLabels(findings.build),
    workspace: ws.dir,
  });
  const dir = join(ws.outDir, "feedback");
  mkdirSync(dir, { recursive: true });
  const base = join(dir, `${findings.model}-${options.today ?? new Date().toISOString().slice(0, 10)}`);
  writeFileSync(`${base}.md`, draft.body);
  writeFileSync(`${base}.json`, `${JSON.stringify({ title: draft.title, labels: draft.labels }, null, 1)}\n`);
  return { title: draft.title, labels: draft.labels, warnings: draft.warnings, screening: screeningNote(draft.warnings), bodyFile: `${base}.md`, retro: retro?.file ?? null };
}
