import { test } from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stallMost } from "../../engine/src/catalog/limits.ts";
import { getPart, loadCatalog } from "../../engine/src/catalog/load.ts";
import { coverage } from "../../engine/src/knowledge/coverage.ts";
import { fact, knowledge, known, knownIfAny, sentence, sourceOf } from "../../engine/src/knowledge/load.ts";
import type { Knowledge } from "../../engine/src/knowledge/load.ts";
import type { Language } from "../../engine/src/settings.ts";
import { provenBy, statusOf } from "../../engine/src/knowledge/status.ts";
import type { Trial } from "../../engine/src/knowledge/types.ts";
import { MECHANISMS } from "../mechanisms/index.ts";
import { limitOf } from "../parts/limits.ts";
import { restingOn } from "../../engine/src/sketch/mechanisms/define.ts";

type Json = Record<string, unknown>;

const CLASS: Json = { id: "slip-stage", group: "gears", name: { en: "Slip stage", de: "Rutschstufe" }, does: { en: "Slips." }, parts: ["60c01"] };
const SOURCE: Json = { id: "bench-page", title: "A page", url: "https://example.com/", licence: null, read: "by hand", take: "Numbers." };
const SET: Json = { set: "42083-1", name: "A set", year: 2018, files: [{ url: "https://example.com/42083-1.mpd", authors: ["A. Author"], licence: "CC BY 4.0" }] };
const FACT: Json = {
  id: "slip-torque", class: "slip-stage", parts: ["60c01"], kind: "limit", text: { en: "Slips at: {value}.", de: "Rutscht bei: {value}." }, unit: "N·cm",
  evidence: [{ source: "bench-page", at: "table 2", basis: "measured", value: [3.9, 4.7] }, { source: "bench-page", at: "introduction", basis: "stated", value: 2.5 }],
};
const SEEN: Json = { hits: 3, of: 4, sets: ["42083-1", "8880-1"], exceptions: [{ value: "3.61", sets: ["42083-1"] }] };
const TRIAL: Json = { id: "first-reading", date: "2026-12-01", what: "reading", subject: "60c01", outcome: "held", mechanisms: [], facts: ["slip-torque"], readings: [{ fact: "slip-torque", value: 4.1 }], report: "#1" };

// A knowledge folder with one valid record of each kind, the files in `over` in place of its own.
function folder(t: TestContext, over: Record<string, Json[]> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "knowledge-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "facts"));
  const files = { "classes.json": [CLASS], "facts/gears.json": [FACT], "sources.json": [SOURCE], "mined-sets.json": [SET, { ...SET, set: "8880-1" }], "trials.json": [TRIAL], ...over };
  for (const [name, records] of Object.entries(files)) writeFileSync(join(dir, name), JSON.stringify(records));
  return dir;
}

test("every fact, class, source and trial in the app is well formed", () => {
  const { classes } = knowledge();
  assert.equal(classes.length, 87);
  for (const c of classes) assert.ok(c.name.en !== "" && c.does.en !== "", c.id);
});

// The classes no source states anything for.
const WITHOUT_A_FACT = [
  "adder-and-subtractor",
  "escapement",
  "scotch-yoke",
  "cam-and-follower",
  "studded-and-studless-hybrid",
  "layered-beam",
  "gear-separation-load",
  "chassis-torsion",
  "cantilever",
  "pivot-under-load",
  "counterweight-and-footprint",
  "submodel-joint",
];

test("every class has a fact but those listed here, and every fact reads as one sentence in each language it has", () => {
  const { classes, facts } = knowledge();
  const about = new Set(facts.map((f) => f.class));
  assert.deepEqual(classes.filter((c) => !about.has(c.id)).map((c) => c.id), WITHOUT_A_FACT);
  const german = new Set(classes.filter((c) => c.name.de !== undefined).map((c) => c.id));
  assert.deepEqual(facts.filter((f) => german.has(f.class!) && f.text.de === undefined).map((f) => f.id), [], "a class with a German name has German facts");
  for (const f of facts) for (const language of Object.keys(f.text) as Language[]) {
    const words = sentence(f, language);
    const at = `${f.id}, ${language}: ${words}`;
    assert.match(words, /^[^\n]*\.$/, `a full stop and no line break: ${at}`);
    assert.doesNotMatch(words, /[.!?]\s/, `one sentence: ${at}`);
    assert.ok(words.length <= 240, `${words.length} characters: ${at}`);
    if (f.unit !== null) assert.ok(f.text[language]!.includes("{value}"), `its number: ${at}`);
  }
});

test("a fact without a source's place, with an unknown class or twice is refused by name", (t) => {
  assert.equal(knowledge(folder(t)).facts.length, 1);
  const facts = (over: Json): Record<string, Json[]> => ({ "facts/gears.json": [{ ...FACT, ...over }] });
  const evidence = (over: Json) => facts({ evidence: [{ source: "bench-page", at: "table 2", basis: "measured", value: 4, ...over }] });
  assert.equal(knowledge(folder(t, evidence({ basis: "sets", at: undefined, seen: SEEN }))).facts.length, 1, "the sets are the place");
  const seen = (over: Json) => evidence({ basis: "sets", at: undefined, seen: { ...SEEN, ...over } });
  const plain = (over: Json) => facts({ unit: null, text: { en: "Slips." }, evidence: [{ source: "bench-page", at: "table 2", basis: "stated" }], ...over });
  assert.equal(knowledge(folder(t, { ...plain({}), "trials.json": [] })).facts.length, 1, "a sentence without a number");
  const trial = (over: Json): Record<string, Json[]> => ({ "trials.json": [{ ...TRIAL, ...over }] });
  // What is refused, the files that hold it, and the file, id and field the refusal names.
  const cases: [string, Record<string, Json[]>, string][] = [
    ["an unknown kind", facts({ kind: "guess" }), "facts/gears.json slip-torque.kind"],
    ["an unknown basis", evidence({ basis: "heard" }), "facts/gears.json slip-torque.evidence[0].basis"],
    ["an unknown unit", facts({ unit: "Nm" }), "facts/gears.json slip-torque.unit"],
    ["an unknown key", facts({ status: "confirmed" }), "facts/gears.json slip-torque.status"],
    ["an unknown key further in", evidence({ page: 3 }), "facts/gears.json slip-torque.evidence[0].page"],
    ["an id that is not in kebab-case", facts({ id: "Slip_Torque" }), "facts/gears.json Slip_Torque.id"],
    ["an id twice in one file", { "sources.json": [SOURCE, SOURCE] }, "sources.json bench-page.id"],
    ["an id twice over two files", { "facts/parts.json": [{ ...FACT, class: null }] }, "facts/parts.json slip-torque.id"],
    ["a mined fact under the id of one written by hand", { "mined.json": [FACT] }, "mined.json slip-torque.id"],
    ["a class that does not exist", facts({ class: "slip" }), "facts/gears.json slip-torque.class"],
    ["a source that does not exist", evidence({ source: "nowhere" }), "facts/gears.json slip-torque.evidence[0].source"],
    ["a missing place", evidence({ at: undefined }), "facts/gears.json slip-torque.evidence[0].at"],
    ["an empty place in a source", evidence({ at: "" }), "facts/gears.json slip-torque.evidence[0].at"],
    ["a set that does not exist", seen({ sets: ["42083-1", "8881-1"] }), "facts/gears.json slip-torque.evidence[0].seen.sets"],
    ["an exception from a set that does not exist", seen({ exceptions: [{ value: "3", sets: ["8881-1"] }] }), "facts/gears.json slip-torque.evidence[0].seen.exceptions[0].sets"],
    ["what one set shows", seen({ sets: ["42083-1"] }), "facts/gears.json slip-torque.evidence[0].seen.sets"],
    ["what one set shows, named twice", seen({ sets: ["42083-1", "42083-1"] }), "facts/gears.json slip-torque.evidence[0].seen.sets"],
    ["more hits than there are", seen({ hits: 5 }), "facts/gears.json slip-torque.evidence[0].seen.hits"],
    ["a sentence without a number and without a source", { ...plain({ evidence: [] }), "trials.json": [] }, "facts/gears.json slip-torque.evidence"],
    ["a trial on a day that does not exist", trial({ date: "2026-13-45" }), "trials.json first-reading.date"],
    ["a trial on the 30th of February", trial({ date: "2026-02-30" }), "trials.json first-reading.date"],
    ["an unknown kind of trial", trial({ what: "guess" }), "trials.json first-reading.what"],
    ["an unknown outcome", trial({ outcome: "holds" }), "trials.json first-reading.outcome"],
    ["a trial of a fact that does not exist", trial({ facts: ["slip"] }), "trials.json first-reading.facts"],
    ["a reading of a fact that does not exist", trial({ readings: [{ fact: "slip", value: 4 }] }), "trials.json first-reading.readings[0].fact"],
    ["a missing English text", facts({ text: { de: "Rutscht bei: {value}." } }), "facts/gears.json slip-torque.text.en"],
    ["what sets show on another basis", evidence({ seen: SEEN }), "facts/gears.json slip-torque.evidence[0].seen"],
    ["the basis sets without what they show", evidence({ basis: "sets" }), "facts/gears.json slip-torque.evidence[0].seen"],
    ["a value without a unit", plain({ evidence: FACT.evidence }), "facts/gears.json slip-torque.evidence[0].value"],
    ["a reading of a fact without a unit", plain({}), "trials.json first-reading.readings[0].value"],
    ["{value} in a text without a unit", { ...plain({ text: FACT.text }), "trials.json": [] }, "facts/gears.json slip-torque.text.en"],
    ["ß in a German text", facts({ text: { en: "Slips at: {value}.", de: "Größe: {value}." } }), "facts/gears.json slip-torque.text.de"],
  ];
  for (const [what, files, where] of cases) {
    const dir = folder(t, files);
    assert.throws(() => knowledge(dir), (e: Error) => e.message.startsWith(`${join(dir, where)}: `) || assert.fail(`${what}: ${e.message}`), what);
  }
  assert.throws(() => knowledge(folder(t, trial({ outcome: "holds" }))), /trials\.json first-reading\.outcome: must be one of held, failed, not "holds"$/, "the refused value is named");
});

test("a licence without the place that states it is refused", (t) => {
  const source = (licence: unknown) => folder(t, { "sources.json": [{ ...SOURCE, licence }] });
  const licence = { name: "CC BY 4.0", at: "foot of the page" };
  assert.deepEqual(knowledge(source(licence)).sources[0].licence, licence);
  const dir = source({ name: "CC BY 4.0" });
  assert.throws(() => knowledge(dir), (e: Error) => e.message.startsWith(`${join(dir, "sources.json bench-page.licence.at")}: `));
  assert.throws(() => knowledge(source("CC BY 4.0")), /sources\.json bench-page\.licence: must be an object/);
});

test("a number nobody measured is null and reads as not measured", () => {
  const f = fact("clutch-76019-slip-torque");
  assert.equal(known(f.id), null);
  assert.equal(sentence(f, "en"), "Torque at which clutch gear 76019 slips: not measured.");
  assert.equal(sentence(f, "de"), "Drehmoment, bei dem die Rutschkupplung 76019 rutscht: nicht gemessen.");
  assert.throws(() => sentence({ ...f, text: { en: f.text.en } }, "de"), /clutch-76019-slip-torque has no text in de/);
  assert.throws(() => fact("clutch-76019"), /clutch-76019 is not a fact/);
  assert.throws(() => sourceOf(f.id, "low"), /clutch-76019-slip-torque has no number/);
  assert.deepEqual([knownIfAny(f.id), knownIfAny("clutch-3705-slip-torque")], [null, null], "also for a part the base says nothing about");
});

test("a fact with two sources spans both, and a reading replaces them", (t) => {
  const read = (trials: Json[]): Knowledge => knowledge(folder(t, { "trials.json": trials }));
  const sources = read([]);
  assert.deepEqual(known("slip-torque", sources), { low: 2.5, high: 4.7, unit: "N·cm", bases: ["measured", "stated"] });
  assert.equal(sentence(sources.facts[0], "en", sources.trials), "Slips at: 2.5 to 4.7 N·cm.");
  assert.equal(sentence(sources.facts[0], "de", sources.trials), "Rutscht bei: 2,5 bis 4,7 N·cm.");
  assert.deepEqual([sourceOf("slip-torque", "low", sources), sourceOf("slip-torque", "high", sources)], ["A page, introduction", "A page, table 2"]);
  const one = read([TRIAL]);
  assert.equal(sourceOf("slip-torque", "low", one), "read on a real part, 2026-12-01, #1");
  assert.deepEqual(known("slip-torque", one), { low: 4.1, high: 4.1, unit: "N·cm", bases: ["measured"] });
  assert.equal(sentence(one.facts[0], "en", one.trials), "Slips at: 4.1 N·cm.");
  const two = read([TRIAL, { ...TRIAL, id: "second-reading", readings: [{ fact: "slip-torque", value: [3.6, 4] }] }]);
  assert.deepEqual(known("slip-torque", two), { low: 3.6, high: 4.1, unit: "N·cm", bases: ["measured"] });
});

test("what must move takes the low torque and what must survive the high one", () => {
  const motor = getPart("58120c01");
  assert.deepEqual([motor.motor?.stallTorqueNcm, stallMost(motor)], [11, 15]);
  const { low, high } = known("gear-8-teeth-torque")!;
  assert.deepEqual([low, high, limitOf(getPart("3647"))?.ncm], [40, 60, 40]);
});

test("the latest trial decides a fact's status, also through a mechanism that rests on it", () => {
  const f = fact("clutch-76019-slip-torque");
  const build = (date: string, outcome: Trial["outcome"], over: Partial<Trial> = {}): Trial =>
    ({ id: `build-${date}`, date, what: "build", subject: "a-model", outcome, mechanisms: ["slip-drive"], facts: [], readings: [], report: "#1", ...over });
  const restingOn = (id: string): string[] => (id === f.id ? ["slip-drive"] : []);
  const held = build("2027-01-10", "held");
  const failed = build("2027-02-10", "failed");
  const again = build("2027-03-10", "held");
  const status = (trials: Trial[]) => statusOf(f, trials, restingOn);
  assert.deepEqual([status([]), status([held]), status([held, failed]), status([held, failed, again])], ["untested", "confirmed", "failed", "confirmed"]);
  assert.equal(status([again, failed]), "confirmed", "the date decides, not the place in the list");
  assert.equal(status([held, { ...failed, date: held.date }]), "failed", "the later entry decides within a day");
  assert.equal(statusOf(f, [held], () => []), "untested", "a mechanism that does not rest on the fact says nothing about it");
  assert.equal(statusOf(f, [{ ...failed, mechanisms: [], facts: [f.id] }], () => []), "failed");
  assert.equal(statusOf(f, [{ ...held, mechanisms: [], readings: [{ fact: f.id, value: 4 }] }], () => []), "confirmed");
  assert.deepEqual([provenBy("slip-drive", []), provenBy("slip-drive", [held]), provenBy("slip-drive", [held, failed]), provenBy("other", [held])], ["unproven", "proven", "unproven", "unproven"]);
  assert.equal(provenBy("slip-drive", [{ ...held, what: "reading" }]), "unproven", "a reading proves no mechanism");
});

test("every mechanism names classes and facts that exist, none rests on a failed one, and every trial names mechanisms that exist", () => {
  const { classes, trials } = knowledge();
  const names = MECHANISMS.map((m) => m.declaration.name);
  for (const { declaration: { name, classes: builds, rests } } of MECHANISMS) {
    for (const id of builds) assert.ok(classes.some((c) => c.id === id), `${name} names the class ${id}`);
    for (const id of rests) assert.notEqual(statusOf(fact(id), trials, restingOn), "failed", `${name} rests on ${id}`);
  }
  for (const t of trials) for (const m of t.mechanisms) assert.ok(names.includes(m), `${t.id} names the mechanism ${m}`);
});

test("coverage lists every class once and calls one open that has neither a mined fact nor a ready mechanism", (t) => {
  const { classes, facts } = knowledge();
  const rows = coverage();
  assert.deepEqual(rows.map((r) => r.class), classes.map((c) => c.id));
  const row = (id: string) => rows.find((r) => r.class === id)!;
  assert.deepEqual([row("chain-drive").open, row("motor-mount").open, row("open-differential").open], [true, false, false]);
  assert.deepEqual([row("motor-mount").sets, row("motor-mount").mechanisms], [0, [{ name: "motor", proven: "unproven" }]]);
  assert.equal(rows.flatMap((r) => Object.values(r.facts)).reduce((sum, n) => sum + n, 0), facts.filter((f) => f.class !== null).length);

  const mined = (id: string, sets: string[]): Json => ({ ...FACT, id, evidence: [{ source: "bench-page", basis: "sets", value: 2, seen: { ...SEEN, sets } }] });
  const own = coverage(knowledge(folder(t, {
    "classes.json": [CLASS, { ...CLASS, id: "bare-class" }],
    "facts/gears.json": [FACT, { ...FACT, id: "nobody-measured", evidence: [] }, { ...FACT, id: "plain-sentence", text: { en: "Slips." }, unit: null, evidence: [{ source: "bench-page", at: "table 2", basis: "stated" }] }],
    "mined-sets.json": ["42083-1", "8880-1", "8881-1"].map((set) => ({ ...SET, set })),
    "mined.json": [mined("first-mined", ["42083-1", "8880-1"]), mined("second-mined", ["42083-1", "8881-1"])],
  })));
  assert.deepEqual(own, [
    { class: "slip-stage", facts: { untested: 4, confirmed: 1, failed: 0 }, notMeasured: 1, sets: 3, mechanisms: [], open: false },
    { class: "bare-class", facts: { untested: 0, confirmed: 0, failed: 0 }, notMeasured: 0, sets: 0, mechanisms: [], open: true },
  ]);
});

const NOT_YET_IN_THE_CATALOG = ["61904", "62531", "x89"]; // the bracket of a linear actuator, which a mined fact names, a curved panel, and the middle one of the three round belts

test("no e-mail address stands in the knowledge base", () => {
  assert.doesNotMatch(JSON.stringify(knowledge()), /\w@\w/);
});

test("every class that lists the clutch gears of 16 and 20 teeth lists the one of 24", () => {
  const listing = knowledge().classes.filter((c) => ["18946", "35185"].every((id) => c.parts.includes(id)));
  assert.deepEqual(listing.map((c) => [c.id, c.parts.includes("2471")]), [["clutch-gear-and-driving-ring", true], ["two-speed-gearbox", true], ["four-speed-gearbox", true]]);
});

test("every part a class or a fact names is in the catalog", () => {
  const { classes, facts } = knowledge();
  const named = new Set([...classes, ...facts].flatMap((x) => x.parts));
  assert.deepEqual([...named].filter((id) => !loadCatalog().has(id)).sort(), NOT_YET_IN_THE_CATALOG);
});
