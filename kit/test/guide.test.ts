import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { categoryOf, isElectric } from "../parts/category.ts";
import { CHAIN, TREAD } from "../motion/track.ts";
import { STUD } from "../parts/measures.ts";
import { getPart, loadCatalog, usable } from "../../engine/src/catalog/load.ts";
import type { CatalogPart, PartColours } from "../../engine/src/catalog/types.ts";
import { checkCollision } from "../../engine/src/checks/collision.ts";
import { findMeshes } from "../motion/gears.ts";
import { gearsOf, SPUR_LIKE } from "../motion/teeth.ts";
import { checkInventory, countedAs } from "../../engine/src/checks/inventory.ts";
import type { BomLine } from "../../engine/src/checks/inventory.ts";
import { against, solveMotion } from "../../engine/src/checks/mechanism/sweep.ts";
import { builtZones } from "../../engine/src/checks/mechanism/zones.ts";
import { checkModel } from "../../engine/src/checks/run.ts";
import { ModelView } from "../../engine/src/checks/view.ts";
import { toModelJson } from "../../engine/src/dsl/export.ts";
import { AXIS_DEGREES, LINE_TOLERANCE } from "../../engine/src/dsl/seat.ts";
import { IDENTITY } from "../../engine/src/math.ts";
import { knowledge } from "../../engine/src/knowledge/load.ts";
import { provenBy } from "../../engine/src/knowledge/status.ts";
import type { Trial } from "../../engine/src/knowledge/types.ts";
import { APP, WORKSPACE_ENV, workspacePaths } from "../../engine/src/paths.ts";
import { BODY_CARD_MOST, bodyCard, DESCRIBED_LEAST, MECHANISMS_MOST, PARTS_CARD_MOST, partsCard, TO_BUY_MOST } from "../../engine/src/sketch/card.ts";
import { factsOf, factText } from "../../engine/src/sketch/facts.ts";
import { cardOf } from "../../engine/src/sketch/mechanisms/card.ts";
import { rangeText } from "../../engine/src/sketch/mechanisms/define.ts";
import type { Option } from "../../engine/src/sketch/mechanisms/define.ts";
import * as mechanisms from "../mechanisms/index.ts";
import * as layer from "../../engine/src/sketch/sketch.ts";
import type { Dir, Point } from "../../engine/src/sketch/sketch.ts";
import { linkApp } from "../../engine/src/doctor.ts";
import { labelled, threeGearTrain } from "../../test/fixtures/models.ts";
import { statedModel } from "../../test/fixtures/stated.ts";
import { copyWorkspace, NO_GEOMETRY, NO_STOCK } from "../../test/fixtures/workspace.ts";

const GUIDE = readFileSync(join(APP, "kit/AUTHORING.md"), "utf8");
const [, EXAMPLE] = /```ts\n([^]*?)```/.exec(GUIDE)!;
const WORDS = GUIDE.replace(EXAMPLE, "");

// A workspace of its own, like the fixtures' but with one owned part set aside.
const ASIDE = "30503";
const WS = workspacePaths(mkdtempSync(join(tmpdir(), "brickineer-guide-")));
after(() => rmSync(WS.dir, { recursive: true, force: true }));
copyWorkspace(WS.dir);
const catalog = JSON.parse(readFileSync(WS.catalogJson, "utf8")) as { parts: { id: string; verification: object }[] };
for (const p of catalog.parts) if (p.id === ASIDE) p.verification = { ...p.verification, status: "failed", findings: ["mesh inside a bore"] };
writeFileSync(WS.catalogJson, JSON.stringify(catalog));
process.env[WORKSPACE_ENV] = WS.dir;

const written = new Map<string, string[]>();
// The cards as `brickineer parts-card` writes them, with --buy or without: the parts card, and with --body the body card.
function cards(...flags: ("--buy" | "--body")[]): string[] {
  const key = flags.join();
  if (!written.has(key)) {
    const run = spawnSync(process.execPath, [join(APP, "bin/brickineer.ts"), "parts-card", ...flags], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    const files = run.stdout.trim().split("\n");
    assert.deepEqual(files, ["parts-card.md", ...(flags.includes("--body") ? ["body-card.md"] : [])].map((f) => join(WS.dir, "catalog", f)));
    written.set(key, files.map((f) => readFileSync(f, "utf8")));
  }
  return written.get(key)!;
}
const card = (...flags: "--buy"[]): string => cards(...flags)[0];

// What the inventory check says of a model of so many of each part.
function bom(counts: [string, number][]): BomLine[] {
  const parts = counts.flatMap(([part, n]) => Array.from({ length: n }, (_, i) => ({ id: `${part}-${i}`, part, color: 0, rotation: IDENTITY, position: [0, 0, 0] as [number, number, number] })));
  return (checkInventory(new ModelView({ name: "all", parts, connections: [], strands: [], joints: [], steps: [] })).data as { bom: BomLine[] }).bom;
}

test("the guide fits 8,000 characters and its example passes every check", { skip: NO_GEOMETRY }, async () => {
  assert.ok(GUIDE.length <= 8000, `${GUIDE.length} characters`);
  linkApp(WS.dir, APP);
  writeFileSync(join(WS.dir, "package.json"), JSON.stringify({ type: "module" }));
  writeFileSync(join(WS.dir, "tsconfig.json"), JSON.stringify({ extends: join(APP, "tsconfig.json"), compilerOptions: { typeRoots: [join(APP, "node_modules/@types")] }, include: ["models"] }));
  const dir = join(WS.modelsDir, "example");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "model.ts"), EXAMPLE);
  const { reports } = await checkModel(dir);
  assert.deepEqual(reports.map((r) => r.pose), [undefined, "left"]);
  for (const r of reports) assert.deepEqual(r.checks.flatMap((c) => c.findings).filter((f) => f.severity !== "info" || f.code === "build-note").map((f) => `${f.code}: ${f.message}`), []);
  const saved = spawnSync(process.execPath, [join(dir, "model.ts")], { encoding: "utf8" });
  assert.equal(saved.status, 0, saved.stderr);
  assert.ok(existsSync(join(dir, "example.mpd")));
});

test("the guide's figure for what is joined is the seat rule's, and what it says of a part hung on an axle is what the motion check does", { skip: NO_GEOMETRY }, () => {
  const [, off, degrees] = /joins up to ([\d.]+) and (\d+) degree off its hole's line/.exec(WORDS)!;
  assert.deepEqual([Number(off) * STUD, Number(degrees)], [LINE_TOLERANCE, AXIS_DEGREES]);
  assert.match(WORDS, /A part hung on an axle swings unless cross holes hold it to its carrier\./);
  // A beam on an axle in the turning 40 tooth gear, the axle in a cross hole of the gear or in a round one, and the beam on it by a round hole or by a cross hole: whether it hangs level at every position, or turns with the gear at every one.
  const hangs = (x: number, y: number, beam: string): string => {
    const m = threeGearTrain((s) => {
      s.on("3705", [x, y, 2.5], "z");
      s.beam(beam, [x, y, 3.5], "-y", { label: "hung" });
    });
    const view = new ModelView(toModelJson(m));
    const { drivers: [{ id, runs: [{ states }] }], analysis: { mech } } = solveMotion(view);
    const [base, wheel, hung] = [id, labelled(m, "wheel").key, labelled(m, "hung").key].map((p) => mech.bodyOf(p));
    const still = (of: number, to: number): boolean => states.every(({ moves }) => against(moves[to], moves[of]).rotation.every((v, i) => Math.abs(v - IDENTITY[i]) < 1e-3));
    return still(hung, base) ? "level" : still(hung, wheel) ? "turns" : "neither";
  };
  assert.deepEqual([hangs(2, -0.5, "32316"), hangs(1.5, -2, "32316"), hangs(2, -0.5, "60483")], ["level", "level", "turns"]);
});

test("the guide names every call of the sketch and every state a part can carry", { skip: NO_GEOMETRY }, () => {
  const calls = (of: { prototype: object }): string[] => Object.getOwnPropertyNames(of.prototype).filter((n) => n !== "constructor");
  const named = (code: RegExp): boolean => code.test(WORDS);
  assert.ok(calls(layer.Sketch).length > 15);
  assert.deepEqual(calls(layer.Sketch).filter((n) => !named(new RegExp(`\`s\\.${n}\\(`))), ["cover"], "calls of Sketch, but the one of the body designer alone");
  assert.deepEqual([...calls(layer.Ref), ...calls(layer.SubRef)].filter((n) => !named(new RegExp(`\`\\w+\\.${n}\\(`))), [], "calls of Ref and SubRef");
  assert.deepEqual(Object.keys(layer).filter((n) => /^[a-z]/.test(n) && !GUIDE.includes(`${n}(`)), [], "functions of the layer");

  const model = statedModel();
  const json = toModelJson(model);
  const own = (o: object, plain: string[]): string[] => Object.keys(o).filter((k) => !plain.includes(k));
  const states = new Set([
    ...json.parts.flatMap((p) => own(p, ["id", "part", "rotation", "position", "line"]).map((k) => (k === "bend" && getPart(p.part).joint?.kind === "turntable" ? "angle" : k))),
    ...json.connections.flatMap((c) => own(c, ["a", "b", "relation"]).map((k) => (k === "slide" ? "guide" : k))),
    ...own(json, ["name", "parts", "connections", "strands", "joints", "steps"]),
    ...(model.instances.some((i) => i.model.title !== undefined) ? ["title"] : []),
    ...(model.instances.some((i) => i.model.steps.some((s) => s.parts.length > 10)) ? ["stepLimit"] : []),
  ]);
  assert.deepEqual([...states].sort(), ["angle", "bend", "buy", "color", "extension", "function", "grams", "guide", "label", "stepLimit", "stop", "title"]);
  assert.deepEqual([...states].filter((k) => !named(new RegExp(`\`${k}\\b`))), [], "states");
});

test("the card lists every usable part and no other, with the count the inventory check allows", { skip: NO_GEOMETRY }, () => {
  const listed = [...card().slice(card().indexOf("\n## Bricks")).matchAll(/(?:^- |^| \| )(\S+) x(\d+)(?= )/gm)].map(([, id, n]): [string, number] => [id, Number(n)]);
  assert.equal(new Set(listed.map(([id]) => id)).size, listed.length, "each part once");
  const once = [...new Map(listed.map((l) => [countedAs(getPart(l[0])), l])).values()];
  assert.ok(once.length < listed.length, "equivalents share a count");
  assert.deepEqual(bom(once).filter((l) => l.shortfall > 0), [], "the counts may be used");
  assert.deepEqual(bom(once.map(([id, n]) => [id, n + 1])).filter((l) => l.shortfall !== 1), [], "one more may not");
  assert.match(card(), /^- 3743 x\d+ .* \| rack, 10 teeth in a row of 4 \| /m);
  assert.match(card(), /^- 99498c01 x\d+ .* rpm, surely gives 12\.8 N·cm, its stall torque not measured, turns 90 degrees each way \| /m);
  const left = [...loadCatalog().values()].filter((p) => !listed.some(([id]) => id === p.id));
  assert.ok(left.some((p) => p.id === ASIDE) && listed.length > 100);
  assert.deepEqual(bom(left.filter(usable).map((p) => [p.id, 1])).filter((l) => l.shortfall !== 1), [], "of a usable part it leaves out not one may be used");
});

test("the card sends to the look-up for the parts of a gearbox with a driving ring, a differential and a universal joint", { skip: NO_GEOMETRY }, () => {
  assert.deepEqual([...card().matchAll(/^- (\S+) x\d.* \| lookup part$/gm)].map(([, id]) => id).sort(), ["18948", "62821b", "6539", "6542a", "6542b", "6641", "9244ac01", "9244c01"]);
});

// The card's section on the ready mechanisms, its last one.
const readySection = (): string => card().slice(card().indexOf("\n## Ready mechanisms\n") + 1).trimEnd();

test("the parts card ends with every ready mechanism, its options with their ranges and defaults, its ports and what it cannot do, as declared", { skip: NO_GEOMETRY }, () => {
  const section = readySection();
  assert.deepEqual(section.match(/^## .*$/gm), ["## Ready mechanisms"], "the last section");
  const [, path] = /`brickineer\/(.*?)`/.exec(section)!;
  const { exports } = JSON.parse(readFileSync(join(APP, "package.json"), "utf8")) as { exports: Record<string, string> };
  assert.ok(existsSync(join(APP, exports[`./${path}`])) && WORDS.concat(EXAMPLE).includes(path), path);
  assert.match(section, /`brickineer lookup mechanism <name> '<options as JSON>' --model <model>`/);
  const entries = section.split(/\n(?=- )/).slice(1).map((entry) => entry.split("\n"));
  assert.equal(entries.length, mechanisms.MECHANISMS.length);
  for (const [n, { declaration: { name, does, options, ports, cannot } }] of mechanisms.MECHANISMS.entries()) {
    const [head, ...lines] = entries[n];
    assert.equal((mechanisms as Record<string, unknown>)[name], mechanisms.MECHANISMS[n], `${name} is imported by its name`);
    assert.equal(head, `- \`${name}(s, {...})\`, ${provenBy(name, knowledge().trials)} on bricks: ${does}`);
    assert.deepEqual(lines.slice(0, -2), Object.entries<Option>(options).map(([key, option]) => `  - ${key}, ${"required" in option ? "required" : `default ${option.default}`}: ${option.says}; ${rangeText(option.range)}`), name);
    assert.equal(lines.at(-2), `  - Returns ${Object.entries(ports).map(([key, says]) => `\`${key}\`: ${says}`).join("; ")}`);
    assert.equal(lines.at(-1), `  - Cannot: ${cannot}`);
  }
  const held: Trial = { id: "a-build", date: "2027-01-10", what: "build", subject: "a-model", outcome: "held", mechanisms: ["motor"], facts: [], readings: [], report: "#1" };
  assert.match(cardOf([mechanisms.motor], [held]), /^- `motor\(s, \{\.\.\.\}\)`, proven on bricks: /);
});

test("the parts card fits 22,000 characters and its list of mechanisms 1,700", { skip: NO_GEOMETRY }, () => {
  assert.deepEqual([PARTS_CARD_MOST, MECHANISMS_MOST], [22_000, 1_700]);
  assert.ok(card().length <= PARTS_CARD_MOST, `the card has ${card().length} characters`);
  assert.ok(readySection().length <= MECHANISMS_MOST, `the list has ${readySection().length} characters`);
});

test("the index of parts to buy holds every usable part the stock lacks, in at most 22,000 characters", { skip: NO_GEOMETRY }, () => {
  assert.equal(TO_BUY_MOST, 22_000);
  // The index at the end of a card: its heading, and by kind each part's id with the rest of its name.
  const indexOf = (text: string): { heading: string; kinds: [string, [string, string][]][] } => {
    const section = text.slice(text.indexOf("\n## To buy: ") + 1).trimEnd();
    assert.ok(section.length <= TO_BUY_MOST, `the index has ${section.length} characters`);
    const [heading, ...lines] = section.split("\n");
    return { heading, kinds: lines.map((line) => {
      const [, kind, parts] = /^- (\S+): (.*)$/.exec(line)!;
      return [kind, parts.split("; ").map((p): [string, string] => [p.split(" ")[0], p.split(" ").slice(1).join(" ")])];
    }) };
  };
  const idsOf = (kinds: [string, [string, string][]][]): string[] => kinds.flatMap(([, parts]) => parts.map(([id]) => id));
  // Every unprinted part design may use, of which the inventory check allows none and which stands on studs, has a hole, pin, axle or ball, or is a driving ring or the link of a chain.
  const seats = new Set(["pin-hole", "axle-hole", "pin", "axle", "ball", "socket", "towball", "towball-socket", "cv-ball", "cv-cup", "spindle"]);
  const lacking = (): string[] => [...loadCatalog().values()].filter((p) => usable(p) && !/ (Print|Pattern)\b/.test(p.name) && bom([[p.id, 1]])[0].shortfall === 1
    && (p.ring || p.id === CHAIN || p.connectors.some((c) => seats.has(c.type) || (c.type === "anti-stud" && c.axis[1] < -0.999)))).map((p) => p.id);
  const sorted = (list: string[]): string[] => [...list].sort((a, b) => a.localeCompare(b));

  const text = card("--buy");
  assert.ok(text.startsWith(`${card()}\n## To buy: `), "the card without --buy, then the index");
  const { heading, kinds } = indexOf(text);
  assert.deepEqual(sorted(idsOf(kinds)), sorted(lacking()));
  for (const id of ["18947", "41896c01", "86652c01"]) assert.ok(idsOf(kinds).includes(id), id);
  assert.deepEqual(kinds.map(([kind]) => kind), sorted(kinds.map(([kind]) => kind)));
  for (const [kind, parts] of kinds) assert.deepEqual(parts.map(([id]) => id), sorted(parts.map(([id]) => id)), kind);
  assert.deepEqual(kinds.flatMap(([, parts]) => parts.filter(([, name]) => name === "")), [], "every part has its name");
  assert.deepEqual(kinds.find(([kind]) => kind === "Universal"), ["Universal", [["62520c01", "Joint 3L"]]]);
  assert.match(heading, /^## To buy: a design may use none of these from the stock\. `lookup part <id>` gives shape and holes\. /);

  // A family that owns nothing.
  const own = workspacePaths(join(WS.dir, "nothing"));
  copyWorkspace(own.dir, NO_STOCK, WS.dir);
  const { parts: all, ...others } = JSON.parse(readFileSync(own.catalogJson, "utf8")) as { parts: CatalogPart[] };
  const ranked = all.map((p, n) => ({ ...p, verification: { ...p.verification, seen: { sets: all.length - n, of: all.length, by: [] } } })); // every part in some set, the first of the catalog in the most
  writeFileSync(own.catalogJson, JSON.stringify({ ...others, parts: ranked }));
  mkdirSync(own.inventoryDir);
  writeFileSync(own.inventoryLotsCsv, "part_id,color_id,color,name,qty,source\n");
  process.env[WORKSPACE_ENV] = own.dir;
  try {
    const text = partsCard(true);
    const index = indexOf(text);
    const before = text.slice(0, text.indexOf("\n## To buy: "));
    const described = lacking().filter((id) => !idsOf(index.kinds).includes(id));
    assert.equal(described.length, DESCRIBED_LEAST);
    const body = before.slice(before.search(/\n## (?!Shafts)/), before.indexOf("\n## Ready mechanisms"));
    assert.equal([...body.matchAll(/(?:^- |^| \| )(\d\S*|x\d+)(?= )/gm)].map(([, id]) => id).filter((id) => described.includes(id)).length, DESCRIBED_LEAST, "each described once");
    assert.doesNotMatch(body, /(?:^- |^| \| )\w+ x\d+ /m, "none has a count");
    const seen = (id: string): number => getPart(id).verification.seen?.sets ?? 0;
    const least = Math.min(...described.map(seen));
    assert.deepEqual(described.filter((id) => isElectric(getPart(id).name)), []);
    assert.deepEqual(idsOf(index.kinds).filter((id) => seen(id) > least && !isElectric(getPart(id).name) && !described.some((d) => countedAs(getPart(d)) === countedAs(getPart(id)))), [], "no part official sets use more is left to the index");
    assert.match(before, /One without a count is to buy/);
    assert.deepEqual(sorted([...idsOf(index.kinds), ...described]), sorted(lacking()));
    assert.doesNotMatch(partsCard(false), /^## (?!Ready mechanisms)/m, "without --buy an empty stock gives nothing");
    assert.ok(!idsOf(index.kinds).includes(ASIDE), "a part that is set aside is not for sale");
    for (const id of [CHAIN, TREAD]) assert.ok(idsOf(index.kinds).includes(id) || described.includes(id), id);
    assert.deepEqual(index.kinds.filter(([, parts]) => parts.length > 1 && parts.every(([, name]) => name === "")).map(([kind]) => kind), ["Panel"], "the longest line gives up its names");
    assert.match(index.heading, /`lookup part <id>` gives shape and holes, and the name /);
  } finally {
    process.env[WORKSPACE_ENV] = WS.dir;
  }
});

test("the body card gives every usable panel its size, smooth side, partner and colours", { skip: NO_GEOMETRY }, () => {
  const panels = [...loadCatalog().values()].filter((p) => usable(p) && categoryOf(p.name) === "panels");
  assert.ok(panels.length > 70);
  const text = cards("--buy", "--body")[1];
  const lineOf = (from: string, id: string): string => {
    const lines = from.split("\n").filter((l) => l.startsWith(`- ${id} `));
    assert.equal(lines.length, 1, `${id} has one line`);
    return lines[0];
  };
  assert.equal(text.match(/^- /gm)!.length, panels.length, "and no other part has one");
  for (const p of panels) {
    const line = lineOf(text, p.id);
    for (const name of ["box", "connectors", "cells"]) for (const f of factsOf(p).filter((x) => x.name === name)) assert.ok(`${line} | `.includes(` | ${factText(f)} | `), `${name} in ${line}`);
    const partner = / \| mirror (\S+) \| /.exec(line)?.[1];
    assert.equal(partner, p.mirrorOf);
    if (partner) assert.match(lineOf(text, partner), new RegExp(` \\| mirror ${p.id} \\| `));
  }
  const coloursIn = (from: string): (string | undefined)[][] => [...from.matchAll(/^- (\S+) .* \| ((?:seen )?in [\d ]+)$/gm)].map(([, id, colours]) => [id, colours]).sort();
  assert.deepEqual(coloursIn(text), [["15458", "in 0 15 72 4 14"], ["64391", "in 0 4 15 14 330"], ["71709", "in 0 72"]], "and of no other panel anything is known");
  const smooth = (id: string): string | undefined => / \| smooth (\S+)/.exec(lineOf(text, id))?.[1];
  assert.deepEqual(["64391", "64683", "15458", "64782", "71709"].map(smooth), ["-x", "+x", "+y", "+y", "+y"]);
  assert.deepEqual(["18945", "6613", "2744", "4412", "61070"].map(smooth), Array(5).fill(undefined), "alike from both sides, or nearly");
  assert.equal(BODY_CARD_MOST, 22_000);
  assert.ok(text.length <= BODY_CARD_MOST, `the card has ${text.length} characters`);

  const head = text.slice(0, text.indexOf("\n- "));
  assert.match(head, /In a model that may buy, a part of the body or of the accent is wanted in its colour, so the counts of the parts card, which are over all colours, may not cover it; in one that may not, they hold in any colour\./);
  assert.match(head, / \| in, the colours it exists in by Rebrickable, the most frequent first; seen in, those official sets show it in, where Rebrickable shows no set with it: it may exist in others too\.$/m);
  assert.match(head, /Colours are LDraw's codes: 0 black, 15 white, 72 dark bluish grey, 4 red, 14 yellow, 330 olive green\. By Rebrickable no set has a panel in a colour that its `in` leaves out\.$/m, "those that stand on a line and no other");

  // The fixture's stock has no panel.
  const owned = cards("--body")[1];
  assert.doesNotMatch(owned, /^- /m);
  assert.match(owned, /^The stock has no panel\. /m);
  assert.match(owned, /in one that may not, they hold in any colour\./);

  // A stock with a panel and one of two that count together, and a catalog in which colours are known of the named panels alone.
  const { parts, ...rest } = JSON.parse(readFileSync(WS.catalogJson, "utf8")) as { parts: CatalogPart[] };
  const cardWith = (name: string, buy: boolean, known: Record<string, { seen?: CatalogPart["verification"]["seen"]; colours?: PartColours }>): string => {
    const own = workspacePaths(join(WS.dir, name));
    copyWorkspace(own.dir, NO_STOCK, WS.dir);
    writeFileSync(own.catalogJson, JSON.stringify({ ...rest, parts: parts.map(({ colours: _, verification: { seen: __, ...verification }, ...p }) => {
      const { seen, colours } = known[p.id] ?? {};
      return { ...p, ...(colours && { colours }), verification: { ...verification, ...(seen && { seen }) }, ...(p.id === "71709" ? { equivalentTo: ["15458"] } : {}) };
    }) }));
    mkdirSync(own.inventoryDir);
    writeFileSync(own.inventoryLotsCsv, "part_id,color_id,color,name,qty,source\n64683,3,Yellow,Fairing,4,estimate\n71709,3,Yellow,Panel,2,counted\n15458,3,Yellow,Panel,1,counted\n");
    process.env[WORKSPACE_ENV] = own.dir;
    try {
      return bodyCard(buy);
    } finally {
      process.env[WORKSPACE_ENV] = WS.dir;
    }
  };
  const stocked = cardWith("two-panels", false, {});
  assert.deepEqual([...stocked.matchAll(/^- (.*?) \| /gm)].map(([, lead]) => lead), ["15458 x3 (together with 71709) 3 x 11 x 1", "64683 x3 Fairing # 3 Small Smooth Long, Side A", "71709 x3 (together with 15458) 3 x 7 x 1"]);
  assert.match(stocked, /The catalog does not say in which colours a panel exists\./);
  assert.doesNotMatch(stocked, / \| (seen )?in\b|Rebrickable/);
  assert.match(cardWith("to-buy", true, {}), /^- 64391 Fairing /m, "a panel to buy has no count");

  const { seen } = parts.find((p) => p.id === "64391")!.verification;
  const shown = cardWith("shown", true, { "64391": { seen } });
  assert.deepEqual(coloursIn(shown), [["64391", "seen in 0 4 15 25 27 14 72 73 2 10 321 322"]]);
  assert.match(shown, / \| seen in, the colours official sets show it in, the most frequent first: it may exist in others too\.$/m);
  assert.doesNotMatch(shown, /\| in,|leaves out|null/, "without a source nothing is said of `in`");

  const grey = cardWith("old-greys", true, { "64391": { colours: { source: "Rebrickable", in: [[7, 9], [0, 6], [8, 2]] } }, "71709": { colours: { source: "Rebrickable", in: [[8, 1]] } } });
  assert.deepEqual(coloursIn(grey), [["64391", "in 0"]]);
  assert.match(grey, /^- 71709 .* \| in none$/m);
  assert.match(grey, /Colours are LDraw's codes: 0 black\. By Rebrickable no set has a panel in a colour that its `in` leaves out, but for 7 light grey and 8 dark grey, which a model with a scheme may not take\.$/m);

  const both = cardWith("two-sources", true, { "64391": { seen }, "15458": { colours: { source: "Brick Almanac", in: [[15, 2]] } }, "71709": { colours: { source: "Rebrickable", in: [[0, 6]] } } });
  assert.deepEqual(coloursIn(both).map(([id, colours]) => [id, colours?.replace(/ \d.*/, "")]), [["15458", "in"], ["64391", "seen in"], ["71709", "in"]]);
  assert.match(both, /By Brick Almanac or Rebrickable no set has a panel in a colour /);
});

test("the parts card is the same with `--body` and without", { skip: NO_GEOMETRY }, () => {
  assert.equal(cards("--body")[0], card());
  assert.equal(cards("--buy", "--body")[0], card("--buy"));
});

test("the card counts equivalents once where it adds counts up", { skip: NO_GEOMETRY }, () => {
  // One 16 tooth clutch gear, listed under both its numbers, and bricks 3003 with a twin.
  const own = workspacePaths(join(WS.dir, "one-gear"));
  copyWorkspace(own.dir, NO_STOCK, WS.dir);
  const { parts, ...rest } = JSON.parse(readFileSync(own.catalogJson, "utf8")) as { parts: CatalogPart[] };
  const twins = parts.flatMap((p) => (p.id === "3003" ? [{ ...p, equivalentTo: ["3003-twin"] }, { ...p, id: "3003-twin", equivalentTo: ["3003"] }] : [p]));
  writeFileSync(own.catalogJson, JSON.stringify({ ...rest, parts: twins }));
  mkdirSync(own.inventoryDir);
  writeFileSync(own.inventoryLotsCsv, "part_id,color_id,color,name,qty,source\n6542a,10,Dark Gray,Technic Gear 16 Tooth with Clutch,1,counted\n3647,85,Dark Bluish Gray,Technic Gear 8 Tooth,2,counted\n3003,5,Red,Brick 2 x 2,5,counted\n");
  process.env[WORKSPACE_ENV] = own.dir;
  try {
    const text = partsCard(false);
    assert.match(text, /6542a x1 .*\(together with 6542b\)/);
    assert.deepEqual([...text.matchAll(/^ {2}- (\d+) with (.*)$/gm)].map(([, a, b]) => [a, b]), [["8", "8: 1, 16: 1.5"]], "one 16 tooth gear has no second to mesh with");
    assert.match(text, /3003 x5 \(together with 3003-twin\)/);
    assert.match(text, /## Bricks: .* Together they cover 20 cells/);
  } finally {
    process.env[WORKSPACE_ENV] = WS.dir;
  }
});

test("the card's gear distances are the ones the gear check accepts", { skip: NO_GEOMETRY }, () => {
  const line = (start: string): string => card().split("\n").find((l) => l.startsWith(`- ${start}`))!;
  // The rows under a line: a gear, its partner and the distances between them.
  const rows = (start: string): [string, string, number[]][] => {
    const below = card().split(`${line(start)}\n`)[1].split("\n");
    return below.slice(0, below.findIndex((l) => !l.startsWith("  "))).flatMap((l) => {
      const [, a, partners] = /^ {2}- (\S+) with (.*)$/.exec(l)!;
      return pairsIn(partners).map(([b, d]): [string, string, number[]] => [a, b, d]);
    });
  };
  const pairsIn = (text: string): [string, number[]][] => [...text.matchAll(/(\w+): ([\d.]+)(?: and ([\d.]+))?(?=[,. ]|$)/g)].map(([, b, d, e]) => [b, [d, e].filter((v) => v !== undefined).map(Number)]);
  const gears = [...card().matchAll(/^- (\S+) x\d.*?\| (\d+) teeth/gm)].map(([, id, teeth]) => ({ id, teeth, spur: SPUR_LIKE.has(getPart(id).gear?.type ?? "") }));
  const withTeeth = (teeth: string): string[] => gears.filter((g) => g.spur && g.teeth === teeth).map((g) => g.id);
  const toothedEnd = (id: string): string | undefined => new RegExp(`^- ${id} x.*toothed side at its ([+-]) end`, "m").exec(card())?.[1];
  const plane = Number(/round y in the plane y ([\d.]+)/.exec(card())![1]);

  // A gear with its middle at a point and its + end that way; the turntable by its toothed ring.
  const put = (s: layer.Sketch, id: string, at: Point, axis: "+x" | "-x" | "+y" | "-y" | "+z" | "-z"): void => {
    if (getPart(id).joint?.kind !== "turntable") {
      s.on(id, at, axis);
      return;
    }
    const n = "xyz".indexOf(axis[1]);
    const hole = (side: number): Point => at.map((v, i) => v + (i === n ? -plane : i === (n + 1) % 3 ? side : 0)) as Point;
    s.part(id, { hole4: hole(-2), hole10: hole(2) }, { up: axis satisfies Dir });
  };
  let pairs = 0;
  const meshed = (kind: string, what: string, draw: (s: layer.Sketch) => void): void => {
    const s = new layer.Sketch("pair");
    draw(s);
    s.step("");
    const model = s.build();
    assert.deepEqual(model.faults, [], what);
    const view = new ModelView(toModelJson(model));
    const { meshes, nearMisses } = findMeshes(gearsOf(view).gears);
    assert.deepEqual([meshes.map((m) => [m.kind, m.wide]), nearMisses.length], [[[kind, undefined]], 0], what);
    assert.deepEqual(checkCollision(view, builtZones(view)).findings.map((f) => f.message), [], what);
    pairs += 1;
  };
  for (const [a, b, [d]] of rows("Parallel")) for (const x of withTeeth(a)) for (const y of withTeeth(b)) {
    meshed("spur", `${x} and ${y} at ${d}`, (s) => {
      put(s, x, [0, 0, 0], "+y");
      put(s, y, [d, 0, 0], "+y");
    });
  }
  const [, worms, wheels] = /^- Worm (.*?), its shaft .*? teeth: (.*?)\. /.exec(line("Worm"))!;
  for (const worm of worms.split(", ")) for (const [teeth, [d]] of pairsIn(wheels)) for (const y of withTeeth(teeth)) {
    meshed("worm", `${worm} and ${y} at ${d}`, (s) => {
      put(s, worm, [0, 0, d], "+x");
      put(s, y, [0, 0, 0], "+y");
    });
  }
  for (const [a, b, [d, e]] of rows("Bevel")) {
    meshed("bevel", `${a} at ${d} and ${b} at ${e}`, (s) => {
      put(s, a, [0, 0, d], toothedEnd(a) === "+" ? "-z" : "+z");
      put(s, b, [e, 0, 0], toothedEnd(b) === "+" ? "-x" : "+x");
    });
  }
  const [, crown, end, spurs] = /^- Crown gear (\S+), toothed at its ([+-]) end, .*? of the gear: (.*)$/.exec(line("Crown"))!;
  for (const [teeth, [d, e]] of pairsIn(spurs)) for (const y of withTeeth(teeth)) {
    meshed("crown", `${crown} at ${d} and ${y} at ${e}`, (s) => {
      put(s, crown, [0, d, 0], end === "+" ? "-y" : "+y");
      put(s, y, [e, 0, 0], "+x");
    });
  }
  assert.ok(pairs > 100, String(pairs));

  const chain = new layer.Sketch("chain");
  const apart = Number(/multiple of ([\d.]+) apart/.exec(line("A chain"))![1]);
  const tread = Number(/multiple of ([\d.]+) apart/.exec(line("A tread"))![1]);
  gears.filter((g) => g.spur && new RegExp(`^- ${g.id} x.*takes chain`, "m").test(card())).forEach(({ id }, n) => {
    for (const k of [7, 8]) chain.chain(chain.on(id, [0, 20 * n, 4 * k], "z"), chain.on(id, [k * apart, 20 * n, 4 * k], "z"));
  });
  assert.match(line("A tread"), / Any other place or wheel closes or not, which `tread` says, with the turns$/);
  for (const id of ["57519", "57520"]) for (const k of [8, 9]) assert.deepEqual(chain.tread([id, [0, -20, 4 * k]], [id, [k * tread, -20, 4 * k]]).turns, [0, 0], `${id}, ${k * tread} apart`);
  const between = chain.tread([0, -30, 0], [10.5 * tread, -30, 0]);
  assert.ok(between.links > 0 && between.turns[1] !== 0, "another place that closes, with a turn");
  chain.step("");
  assert.deepEqual(chain.build().faults, []);
});
