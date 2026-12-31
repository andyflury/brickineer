import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Report } from "../engine/src/checks/report.ts";
import { BUILD_COMPLETE, draftIssue, isBuilt, parseFindings, retroProposals, writeDraft } from "../engine/src/feedback/issue.ts";
import type { Findings } from "../engine/src/feedback/issue.ts";
import { fact, sentence } from "../engine/src/knowledge/load.ts";
import { APP, workspacePaths } from "../engine/src/paths.ts";
import { writeSource } from "../engine/src/source.ts";

const FINDINGS: Findings = {
  model: "bulldozer",
  build: "partial",
  reached: "step 23 of 61",
  summary: "The left track jumps off its sprocket in tight turns; the build stopped at the blade.",
  record: "wiki/builds/bulldozer-2026-11-13.md",
  worked: ["The gearbox turned smoothly by hand."],
  findings: [
    { tag: "part", step: "12", text: "Tread links pop off the large sprocket under load", evidence: "Photo 2 shows the loop lifted off two teeth; it happened in 3 of 5 turns.", partsUsedInstead: "none" },
    { tag: "check", text: "No check warned about the slack tread loop", evidence: "check passes with 0 warnings on the treads check." },
  ],
};

const RETRO = `# Retro bulldozer 2026-11-10

## 8. Wiki

Nothing.

## 9. Proposals

1. Add a tread tension check. (Checks 1, medium)
2. Document the sprocket spacing. (Wiki 2, small)

## Afterword

Not part of the proposals.
`;

const REPORT = {
  model: "bulldozer", ok: true, errors: 0, warnings: 1, catalogSnapshot: 4,
  checks: [{ check: "treads", errors: 0, warnings: 1, data: null, findings: [{ severity: "warning", code: "slack", message: "loop slack 0.4 LDU", parts: [], fix: "" }] }],
} as unknown as Report;

test("the drafted issue holds the summary, versions, what worked, tagged findings with evidence, the check report and the newest retro's proposals", () => {
  const dir = mkdtempSync(join(tmpdir(), "feedback-"));
  try {
    const ws = workspacePaths(dir);
    mkdirSync(join(ws.modelsDir, "bulldozer"), { recursive: true });
    writeSource(join(ws.modelsDir, "bulldozer"), { remixOf: "planierraupe" });
    mkdirSync(ws.retrosDir);
    writeFileSync(join(ws.retrosDir, "bulldozer-2026-11-01.md"), "# Old\n\n## Proposals\n\n1. Outdated.\n");
    writeFileSync(join(ws.retrosDir, "bulldozer-2026-11-10.md"), RETRO);
    writeFileSync(join(dir, "findings.json"), JSON.stringify(FINDINGS));
    writeFileSync(join(dir, "check.json"), JSON.stringify([REPORT]));

    const result = writeDraft({ findingsFile: join(dir, "findings.json"), checkFile: join(dir, "check.json"), appVersion: "0.1.0", today: "2026-11-13", ws });
    assert.equal(result.title, "bulldozer: Tread links pop off the large sprocket under load");
    assert.deepEqual(result.labels, ["build-problem"]);
    assert.equal(result.retro, "retros/bulldozer-2026-11-10.md");
    assert.equal(result.bodyFile, join(ws.outDir, "feedback/bulldozer-2026-11-13.md"));
    assert.deepEqual(JSON.parse(readFileSync(join(ws.outDir, "feedback/bulldozer-2026-11-13.json"), "utf8")), { title: result.title, labels: ["build-problem"] });

    const body = readFileSync(result.bodyFile, "utf8");
    assert.deepEqual([...body.matchAll(/^## (.+)$/gm)].map((m) => m[1]), ["Summary", "Model and versions", "What worked", "Findings", "Check report", "Design retro proposals", "Photos"]);
    assert.match(body, /- Model: bulldozer \(fetched from library model planierraupe\)/);
    assert.match(body, /- Build: partial, step 23 of 61/);
    assert.match(body, /- App version: 0\.1\.0/);
    assert.match(body, /- Catalog snapshot: 4/);
    assert.match(body, /1\. \*\*part\*\* \(step 12\): Tread links pop off.*\n {3}- Evidence: Photo 2 shows.*\n {3}- Parts used instead: none/);
    assert.match(body, /2\. \*\*check\*\*: No check warned/);
    assert.match(body, /- treads: 0 errors, 1 warnings\n\nFindings:\n\n {2}- treads warning: loop slack 0\.4 LDU/);
    assert.match(body, /From `retros\/bulldozer-2026-11-10\.md`:\n\n1\. Add a tread tension check\. \(Checks 1, medium\)\n2\. Document the sprocket spacing\. \(Wiki 2, small\)\n\n## Photos/);
    assert.doesNotMatch(body, /Outdated|Afterword/);
    assert.deepEqual(result.warnings, []);
    assert.match(result.screening ?? "", /knows common first names only/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a drafted issue flags personal data, and a model without a retro says so", () => {
  const dir = mkdtempSync(join(tmpdir(), "feedback-"));
  try {
    const ws = workspacePaths(dir);
    mkdirSync(join(ws.modelsDir, "bulldozer"), { recursive: true });
    writeFileSync(join(dir, "findings.json"), JSON.stringify({ ...FINDINGS, summary: "Emma built it; write to family@example.com." }));
    const result = writeDraft({ findingsFile: join(dir, "findings.json"), appVersion: "0.1.0", today: "2026-11-13", ws });
    assert.deepEqual(result.warnings.map((w) => w.kind).sort(), ["email", "name"]);
    assert.equal(result.screening, null);
    const body = readFileSync(result.bodyFile, "utf8");
    assert.match(body, /## Check report\n\nNot attached\./);
    assert.match(body, /## Design retro proposals\n\nNo design retro for this model\./);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a drafted issue names no folder of the family's computer", () => {
  const dir = mkdtempSync(join(tmpdir(), "feedback é "));
  try {
    const ws = workspacePaths(dir);
    mkdirSync(join(ws.modelsDir, "bulldozer"), { recursive: true });
    const model = join(ws.modelsDir, "bulldozer/model.ts");
    const message = `Cannot find module '${join(ws.modelsDir, "bulldozer/frame.ts")}' imported from ${pathToFileURL(model).href}; see ${join(APP, "engine")}, ${join(homedir(), "notes")} and ${homedir()}2`;
    const report = { ...REPORT, checks: [{ ...REPORT.checks[0], findings: [{ severity: "error", message }] }] };
    writeFileSync(join(dir, "check.json"), JSON.stringify([report]));
    writeFileSync(join(dir, "findings.json"), JSON.stringify({ ...FINDINGS, findings: [{ tag: "check", text: `${model} does not load, ${homedir()}/notes`, evidence: "x" }] }));
    const result = writeDraft({ findingsFile: join(dir, "findings.json"), checkFile: join(dir, "check.json"), appVersion: "0.1.0", today: "2026-11-13", ws });
    const body = readFileSync(result.bodyFile, "utf8");
    assert.equal(result.title, "bulldozer: [workspace]/models/bulldozer/model.ts does not load, ~/notes");
    assert.ok(body.includes(`Cannot find module '[workspace]/models/bulldozer/frame.ts' imported from file://[workspace]/models/bulldozer/model.ts; see [app]/engine, ~/notes and ${homedir()}2`), body);
    for (const folder of [dir, pathToFileURL(dir).pathname, APP]) assert.ok(!body.includes(folder), folder);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("findings are refused without a known tag, evidence or build outcome", () => {
  assert.throws(() => parseFindings({ ...FINDINGS, build: "done" }), /build must be one of complete, partial, failed/);
  assert.throws(() => parseFindings({ ...FINDINGS, findings: [{ tag: "viewer", text: "x", evidence: "y" }] }), /tag must be one of part, model, module, check, skill, fact/);
  assert.throws(() => parseFindings({ ...FINDINGS, findings: [{ tag: "part", text: "x", evidence: "" }] }), /text and evidence/);
  assert.deepEqual(parseFindings({ ...FINDINGS, findings: [] }).findings, []);
});

test("a finding about a fact carries its readings and their median, and an unknown fact or another unit is refused", () => {
  const id = "cable-58120c01-length";
  const says = sentence(fact(id), "en");
  const finding = { tag: "fact", fact: id, text: "The M motor's cable was measured", evidence: "A ruler along the stretched cable, three times." };
  const findings = (over: object): unknown => ({ ...FINDINGS, findings: [{ ...finding, ...over }] });
  const body = (over: object): string =>
    draftIssue(parseFindings(findings(over)), { appVersion: "0.1.0", catalogSnapshot: null, remixOf: null, retro: null, report: null, labels: [], workspace: "/workspace" }).body;

  const drafted = body({ readings: [9.5, 10.5, 10], unit: "cm" });
  assert.ok(drafted.includes(`1. **fact** \`${id}\`: The M motor's cable was measured\n   - Evidence: A ruler along the stretched cable, three times.\n   - Fact: ${says}\n   - Readings in cm: 9.5, 10.5, 10; median 10\n`), drafted);
  assert.match(body({ readings: [20.4, 20.1, 20.2, 19], unit: "cm" }), /Readings in cm: 20\.4, 20\.1, 20\.2, 19; median 20\.15\n/);
  assert.doesNotMatch(body({}), /Readings/);

  const refusal = (over: object): string => {
    try {
      parseFindings(findings(over));
    } catch (e) {
      return (e as Error).message;
    }
    return "accepted";
  };
  assert.match(refusal({ fact: "cable-1-length" }), /^findings\[0\]: .*"cable-1-length"/);
  assert.match(refusal({ fact: undefined }), /^findings\[0\]: fact must be/);
  for (const unit of ["mm", undefined]) assert.equal(refusal({ readings: [205], unit }), `findings[0]: readings of ${id} must be in cm: ${says}`);
  for (const readings of [[], ["20"], [null], 20, undefined, [0], [20, -3]]) assert.match(refusal({ readings, unit: "cm" }), /^findings\[0\]: readings must be a list of numbers above 0/);
  assert.equal(refusal({ fact: "worm-holds-load", readings: [3], unit: "N" }), `findings[0]: worm-holds-load has no number to read: ${sentence(fact("worm-holds-load"), "en")}`);
  assert.match(refusal({ tag: "part", readings: [20], unit: "cm" }), /^findings\[0\]: only a finding tagged fact/);
});

test("a report without a build needs neither how far it got nor a record, and carries the bug template's label; a build needs its record and carries the build-problem template's", () => {
  const dir = mkdtempSync(join(tmpdir(), "feedback-"));
  try {
    const ws = workspacePaths(dir);
    mkdirSync(join(ws.modelsDir, "bulldozer"), { recursive: true });
    const { record, ...unrecorded } = FINDINGS;
    const draft = (findings: object): { labels: string[]; body: string } => {
      writeFileSync(join(dir, "findings.json"), JSON.stringify(findings));
      const { labels, bodyFile } = writeDraft({ findingsFile: join(dir, "findings.json"), appVersion: "0.1.0", today: "2026-11-13", ws });
      return { labels, body: readFileSync(bodyFile, "utf8") };
    };
    const { labels, body } = draft({ ...unrecorded, build: "none", reached: "playable copy" });
    assert.deepEqual(labels, ["bug"]);
    assert.match(body, /- Build: none, playable copy\n/);
    assert.doesNotMatch(body, /Build record/);
    const { reached, ...unreached } = unrecorded;
    assert.match(draft({ ...unreached, build: "none" }).body, /- Build: none\n/);
    for (const build of ["complete", "partial", "failed"]) {
      const built = draft({ ...unrecorded, build, record });
      assert.deepEqual(built.labels, ["build-problem"]);
      assert.match(built.body, /- Build record: wiki\/builds\/bulldozer-2026-11-13\.md in the family's workspace \(not public\)/);
      assert.match(built.body, new RegExp(`- Build: ${build}, ${reached}\\n`));
      assert.throws(() => draft({ ...unrecorded, build }), /record must be a non-empty string/);
      assert.throws(() => draft({ ...unreached, build, record }), /reached must be a non-empty string/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a model is built once a record of it holds the line of a complete build, which the skill writes", () => {
  const dir = mkdtempSync(join(tmpdir(), "feedback-"));
  try {
    const ws = workspacePaths(dir);
    const record = (name: string, text: string): void => writeFileSync(join(ws.wikiDir, "builds", name), text);
    assert.equal(isBuilt(ws, "crane"), false);
    mkdirSync(join(ws.wikiDir, "builds"), { recursive: true });
    record("crane-big-2026-12-01.md", "# Build\n\nBuild: complete\n");
    record("crane-2026-12-01.md", "# Build\n\nThe family finished the model.\n");
    record("crane-2026-12-02.md", "# Build\n\nBuild: stopped\n");
    record("crane-2026-12-03.md", "# Build\n\nBuild: failed\n\nNot yet Build: complete\nBuild: completely wrong\n");
    assert.equal(isBuilt(ws, "crane"), false);
    record("crane-2026-12-03-2.md", "# Build\r\n\r\nBuild: complete\r\n\r\nStep 61 of 61.\r\n");
    assert.equal(isBuilt(ws, "crane"), true);
    const skill = readFileSync(join(APP, ".claude/skills/feedback/SKILL.md"), "utf8");
    for (const line of [BUILD_COMPLETE, "Build: stopped", "Build: failed"]) assert.ok(skill.includes(`\`${line}\``), line);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a retro's proposals are found under a numbered or German heading", () => {
  assert.equal(retroProposals("## 9. Vorschläge\n\n1. Mehr Zahnräder.\n"), "1. Mehr Zahnräder.");
  assert.equal(retroProposals("## Timeline\n\nx\n"), null);
});
