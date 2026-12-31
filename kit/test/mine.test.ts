import { test } from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { toMpd } from "../../engine/src/dsl/ldraw-output.ts";
import type { Model } from "../../engine/src/dsl/model.ts";
import { Sketch } from "../../engine/src/sketch/sketch.ts";
import { footOf, instancesOf } from "../knowledge/recognise/classes.ts";
import type { Instance, Value } from "../knowledge/recognise/classes.ts";
import { buildSnapshot } from "../../engine/src/catalog/build.ts";
import { fullSources } from "../../engine/src/catalog/full-library.ts";
import { getPart, loadCatalog, partLibrary } from "../../engine/src/catalog/load.ts";
import { worldBox } from "../../engine/src/checks/overlap.ts";
import { parseCatalogSnapshot, parseImport } from "../../engine/src/catalog/library.ts";
import type { ImportPart } from "../../engine/src/catalog/library.ts";
import type { PartData } from "../../engine/src/catalog/types.ts";
import { laidOver, miningCatalog, miningSnapshot } from "../../engine/src/knowledge/mine/catalog.ts";
import { catalogueIn, coloursIn, requireCatalogue } from "../../engine/src/knowledge/mine/colours.ts";
import type { CatalogueFiles } from "../../engine/src/knowledge/mine/colours.ts";
import { fetchSets, readIndex } from "../../engine/src/knowledge/mine/fetch.ts";
import { seenParts, sharesOf } from "../looks/shares.ts";
import type { Shares } from "../../engine/src/knowledge/mine/shapes.ts";
import { mineSets, sample, writeKnowledge, writeMined } from "../../engine/src/knowledge/mine/mine.ts";
import { factsOf } from "../knowledge/recognise/parameters.ts";
import { askNumbers, failures, partsOf, PROOF, sharedGerman, writeParts } from "../../engine/src/knowledge/mine/parts.ts";
import type { PartName, PartsFound, PartsInput } from "../../engine/src/knowledge/mine/parts.ts";
import { readSet } from "../../engine/src/knowledge/mine/read.ts";
import { sceneOf } from "../knowledge/recognise/shafts.ts";
import { knowledge, sentence } from "../../engine/src/knowledge/load.ts";
import { lookupGears } from "../motion/offsets.ts";
import { IDENTITY } from "../../engine/src/math.ts";
import { APP, WORKSPACE_ENV } from "../../engine/src/paths.ts";
import { cam } from "../../test/fixtures/rigs/cam.ts";
import { corner } from "../../test/fixtures/rigs/corner.ts";
import { differential } from "../../test/fixtures/rigs/differential.ts";
import { engine } from "../../test/fixtures/rigs/engine.ts";
import { gearbox } from "../../test/fixtures/rigs/gearbox.ts";
import { longActuator } from "../../test/fixtures/rigs/long-actuator.ts";
import { steering } from "../../test/fixtures/rigs/steering.ts";
import { stepper } from "../../test/fixtures/rigs/stepper.ts";
import { filesUnder, ownFolder } from "../../test/fixtures/ldraw.ts";
import { actuatorArm, built } from "../../test/fixtures/models.ts";
import { fixtureSnapshot, NO_FULL_LIBRARY, NO_GEOMETRY } from "../../test/fixtures/workspace.ts";

const SKIP = { skip: NO_GEOMETRY };
const OPEN = "0 !LICENSE Redistributable under CCAL version 2.0 : see CAreadme.txt";
const CLOSED = "0 !LICENSE Free for non-commercial use.";

function folder(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "mine-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return ownFolder(dir);
}

// A model's file with an open licence line in every section.
const licensed = (model: Model): string => toMpd(model).replace(/^0 FILE .*$/gm, (line) => `${line}\n${OPEN}`);

// The mechanisms a model is named as, written to a file and read back.
function named(t: TestContext, model: Model): Instance[] {
  const file = join(folder(t), "9001-1.mpd");
  writeFileSync(file, licensed(model));
  const { set, left, read } = readSet(file);
  assert.deepEqual([set, left], ["9001-1", []]);
  return instancesOf(set, sceneOf(read!.view, read!.net));
}
const only = (all: Instance[], ...classes: string[]): Instance => {
  const own = all.filter((i) => classes.includes(i.class));
  assert.equal(own.length, 1, `${classes.join(", ")} among ${all.map((i) => i.class).join(", ")}`);
  return own[0];
};
const valuesOf = (i: Instance, of: Value["of"]): (string | number)[] => i.values.filter((v) => v.of === of).map((v) => v.value);

// A linear actuator with something in its input and nothing at its rod.
function pusher(part: "61927c01" | "92693c01" | "40918c01"): Model {
  const s = new Sketch("pusher", { stepLimit: null });
  if (part === "92693c01") {
    s.on("3647", [0, 0, 0], "z");
    s.part(part, { axle0: [0, 0, 0] }, { axis: "z", extension: 0 });
  } else {
    s.on("3705", [0, 0, 0], "z");
    s.part(part, { axlehole0: [0, 0, 1.5] }, { axis: "z", extension: 0 });
  }
  return built(s);
}

test("the rigs are named as what they are", SKIP, (t) => {
  // Lengths in studs, as the rigs' own sources state them.
  const axle = only(named(t, differential()), "open-differential");
  assert.deepEqual([valuesOf(axle, "pinionToAxle"), valuesOf(axle, "firstBearing")], [[2], [2, 2]]);

  const box = only(named(t, gearbox()), "two-speed-gearbox", "function-selector", "clutch-gear-and-driving-ring");
  assert.equal(box.class, "two-speed-gearbox");
  assert.deepEqual([valuesOf(box, "joinerOfRing"), valuesOf(box, "clutchGearToRing"), valuesOf(box, "ringToBearing"), valuesOf(box, "catchToRing")], [["6538b"], [1.5, 1.5], [4, 4], [3]], "the catch's hole stands 2 from the ring and its origin 1 further");

  const front = only(named(t, steering()), "rack-and-pinion", "parallel-steering", "ackermann-steering");
  assert.equal(front.class, "parallel-steering");
  assert.deepEqual([valuesOf(front, "steeringArm"), valuesOf(front, "kingpins"), valuesOf(front, "rimToKingpin"), valuesOf(front, "armDirection")], [[2, 2], [16], [3.25, 3.25], ["straight fore and aft", "straight fore and aft"]], "a rim's origin lies half a stud beside the middle of its hole");

  for (const [part, name] of [["61927c01", "large-linear-actuator"], ["92693c01", "mini-linear-actuator"], ["40918c01", "extra-long-linear-actuator"]] as const) assert.deepEqual(named(t, pusher(part)).map((i) => i.class), [name], part);

  const sprung = only(named(t, corner()), "double-wishbone", "trailing-or-swing-arm", "spring-selection");
  assert.equal(sprung.class, "double-wishbone");
  assert.deepEqual([valuesOf(sprung, "springToPivot"), valuesOf(sprung, "pivotToHub")], [[4], [5]]);
});

// A worm on a 24 tooth gear, its axle in a frame of two beams. The round middle of an axle 99008 turns in the first beam, or a loose beam stands on a plain axle before it.
function wormDrive(axle: "99008" | "3706"): Model {
  const s = new Sketch("worm", { stepLimit: null });
  s.on("4716", [0, 0, 0], "x");
  s.on("3648", [0, -2, 0], "z");
  if (axle === "99008") s.part("99008", { axle0: [0, 0, 0], end0: [1.5, 0, 0] });
  else {
    s.on("3706", [1, 0, 0], "x");
    s.on("18654", [1.5, 0, 0], "x");
  }
  const first = axle === "99008" ? 1.5 : 2.5;
  for (const x of [first, first + 1]) s.beam("32316", [x, 0, 0], "+z", { axis: "x" });
  for (const z of [1, 4]) s.on("2780", [first + 0.5, 0, z], "x");
  return built(s);
}

test("a hole bears what is round of an axle, and a beam that hangs on the shaft alone bears nothing", SKIP, (t) => {
  const toBearing = (axle: "99008" | "3706"): unknown => valuesOf(only(named(t, wormDrive(axle)), "worm-drive-long-worm"), "wormToBearing");
  assert.deepEqual([toBearing("99008"), toBearing("3706")], [[1.5], [2.5]]);
});

test("a crank is measured from the axis of its shaft, and a rod to its own ball", SKIP, (t) => {
  const own = only(named(t, engine()), "slider-crank");
  assert.deepEqual([valuesOf(own, "crankRadius"), valuesOf(own, "pistonRod")], [[0.5, 0.5], [2, 2]]);
});

// A swing arm of two beams, each hinged on the frame, and an axle through both ends that carries the shock absorber. Each beam has a wheel of its own, or the axle carries both wheels.
function twoBeamArm(oneAxle: boolean): Model {
  const s = new Sketch("arm", { stepLimit: null });
  for (const x of [-1, 1]) s.beam("32524", [x, 0, 0], "+y", { axis: "x" });
  s.beam("32523", [0, 4, 0], "+y", { axis: "x" });
  for (const y of [5, 6]) s.on("6558", [0, y, 0], "x");
  s.on("3706", [0, 0, 0], "x");
  s.on("4519", [0, 3, 0], "x");
  for (const side of [-1, 1]) {
    s.beam("32316", [2 * side, 0, 0], "+z", { axis: "x" });
    if (!oneAxle) s.on("3749", [2.5 * side, 0, 3], side < 0 ? "-x" : "+x");
    s.on("3482", [3 * side, 0, oneAxle ? 4 : 3], "x");
  }
  s.on(oneAxle ? "3708" : "3706", [0, 0, 4], "x");
  s.part("731c04", { hole0: [0, 3, 0], hole1: [0, 0, 4] }, { axis: "x" });
  return built(s);
}

const armOf = (t: TestContext, oneAxle: boolean): unknown => {
  const own = only(named(t, twoBeamArm(oneAxle)), "double-wishbone", "trailing-or-swing-arm", "spring-selection");
  return [own.class, valuesOf(own, "springToPivot"), valuesOf(own, "pivotToHub")];
};

test("the other half of a swing arm is no hub", SKIP, (t) => {
  assert.deepEqual(armOf(t, false), ["trailing-or-swing-arm", [4], [3]]);
});

test("two halves of an arm on one pivot and one wheel axle are no double wishbone", SKIP, (t) => {
  assert.deepEqual(armOf(t, true), ["trailing-or-swing-arm", [4], [4]]);
});

// A rack along x with a wheel hinged on either end, whose axle runs along x or z.
function rackWithWheels(axle: "x" | "z"): Model {
  const s = new Sketch("rack", { stepLimit: null });
  s.part("87761", { hole0: [-3, 0, 0], hole1: [3, 0, 0] }, { up: "+y" });
  s.on("3705", [0, 1.3, -1], "z");
  s.on("94925", [0, 1.3, 0], "z");
  for (const z of [-1.5, -2.5]) s.beam("32316", [0, 1.3, z], "+y", { axis: "z" });
  for (const y of [2.3, 5.3]) s.on("2780", [0, y, -2], "z");
  for (const side of [-1, 1]) {
    s.on("3673", [3 * side, -0.5, 0], "y");
    const [cross, middle, wheel] = axle === "x" ? [[3 * side, -1, 1], [4 * side, -1, 1], [5 * side, -1, 1]] as const : [[4 * side, -1, 0], [4 * side, -1, 1], [4 * side, -1, 2]] as const;
    s.part("6536", { hole0: [3 * side, -1, 0], axlehole0: [...cross] });
    s.on("3705", [...middle], axle);
    s.on("3482", [...wheel], axle);
  }
  return built(s);
}

test("a rack steers two wheels whose axles lie on one line along it, and no wheels behind each other", SKIP, (t) => {
  const classOf = (axle: "x" | "z"): string => only(named(t, rackWithWheels(axle)), "rack-and-pinion", "parallel-steering", "ackermann-steering").class;
  assert.deepEqual([classOf("x"), classOf("z")], ["parallel-steering", "rack-and-pinion"]);
});

test("a pinion stands over a rack as high as `lookup gears` prints", SKIP, (t) => {
  const plate = new Sketch("plate", { stepLimit: null });
  plate.brick("3743", [0, 0], 0);
  plate.on("3647", [2, 1.1, 0.5], "z");
  plate.on("3705", [2, 1.1, 0], "z");
  for (const [model, rack, teeth, of] of [[built(plate), "3743", 8, "pinionOverUnderside"], [rackWithWheels("x"), "87761", 16, "pinionOverAxleHoles"]] as const) {
    const own = only(named(t, model), "rack-and-pinion", "parallel-steering");
    const printed = Number(new RegExp(`^- ${rack} [^:]*: \\([^,]+,([\\d.]+),`, "m").exec(lookupGears([`${teeth}:rack`])!.join("\n"))![1]);
    const [mined] = valuesOf(own, of) as number[];
    assert.ok(Math.abs(mined - printed) <= 0.075, `${rack}: ${mined} mined, ${printed} printed, to within 0.075`);
  }
  const over = (teeth: string): string => {
    const [f] = factsOf(["1-1", "2-1"].map((set) => seen(set, { of: "pinionOverUnderside", key: ["3743", teeth], value: 1.1 })));
    return sentence(f, "en", []);
  };
  assert.equal(over("8"), "The axis of an 8 tooth pinion runs 1.1 studs above the underside of rack 3743.");
  assert.deepEqual(["11", "12", "18", "80"].map((n) => /of (an?) /.exec(over(n))![1]), ["an", "a", "an", "an"]);
});

test("the height of a pinion is told from a place its rack has", SKIP, () => {
  // Every rack: from its underside on studs, from the middle of its axle holes when they lie level, from nothing else.
  const feet = Object.fromEntries([...loadCatalog().values()].filter((p) => p.gear?.rack).map((p) => [p.id, footOf(p)]));
  const [under, holes] = [{ of: "pinionOverUnderside", at: -8 }, { of: "pinionOverAxleHoles", at: 0 }];
  assert.deepEqual(feet, { "3743": under, "18942": holes, "64781": holes, "87761": holes, "6574": null, "6592": null });
  assert.equal(worldBox(getPart("3743"), { rotation: IDENTITY, position: [0, 0, 0] }).max[1], 8, "the underside of its mesh");
  const raised = structuredClone(getPart("64781"));
  for (const c of raised.connectors) if (c.type === "axle-hole") c.mid = [c.mid[0], -4, c.mid[2]];
  assert.deepEqual(footOf(raised), { of: "pinionOverAxleHoles", at: 4 });
  raised.connectors.find((c) => c.type === "axle-hole")!.mid[1] = 0;
  assert.equal(footOf(raised), null, "holes at two heights are no one place");

  // The facts of the app name the place, and it lies where the look-up has the rack's y 0.
  const told = knowledge().facts.filter((f) => f.id.endsWith("-pinion-to-rack"));
  assert.deepEqual(told.map((f) => [f.parts[0], sentence(f, "en"), sentence(f, "de")]), [
    ["18942", "The axis of a 12 tooth pinion runs 2 studs above the middle of the axle holes in rack 18942.", "Die Achse eines Zahnrads mit 12 Zähnen läuft 2 Noppen über der Mitte der Achslöcher in Zahnstange 18942."],
    ["3743", "The axis of an 8 tooth pinion runs 1.1 studs above the underside of rack 3743.", "Die Achse eines Zahnrads mit 8 Zähnen läuft 1,1 Noppen über der Unterseite von Zahnstange 3743."],
    ["64781", "The axis of a 12 tooth pinion runs 1 stud above the middle of the axle holes in rack 64781.", "Die Achse eines Zahnrads mit 12 Zähnen läuft 1 Noppe über der Mitte der Achslöcher in Zahnstange 64781."],
    ["87761", "The axis of a 12 tooth pinion runs 1 stud above the middle of the axle holes in rack 87761.", "Die Achse eines Zahnrads mit 12 Zähnen läuft 1 Noppe über der Mitte der Achslöcher in Zahnstange 87761."],
  ]);
});

// A differential with two wheels on either half shaft.
function twinWheels(): Model {
  const s = new Sketch("twins", { stepLimit: null });
  s.part("62821b", { hole0: [-1.25, 0, 0], hole1: [1.25, 0, 0] }, { up: "+y" });
  for (const side of [-1, 1]) {
    s.on("3706", [3.5 * side, 0, 0], "x");
    s.on("6589", [0.75 * side, 0, 0], side < 0 ? "-x" : "+x");
  }
  for (const x of [-5.5, -4.5, 4.5, 5.5]) s.on("3482", [x, 0, 0], "x");
  return built(s);
}

test("of twin wheels the outer rims are measured", SKIP, (t) => {
  assert.deepEqual(valuesOf(only(named(t, twinWheels()), "open-differential"), "rimToRim"), [11]);
});

// A tread round two sprockets, over a beam `below` their axles.
function belt(below: number): Model {
  const s = new Sketch("belt", { stepLimit: null });
  for (const x of [0, 15]) s.on("57519", [x, 0, 0], "z");
  s.tread([0, 0, 0], [15, 0, 0]);
  s.beam("32316", [5, -below, 0], "+x", { axis: "z" });
  return built(s);
}

test("a tread stands on the ground, and a conveyor belt of its links is none", SKIP, (t) => {
  const tread = only(named(t, belt(0)), "tread-drive");
  assert.deepEqual([valuesOf(tread, "treadLinks"), valuesOf(tread, "treadSpan")], [[30], [15]]);
  assert.deepEqual(named(t, belt(8)).map((i) => i.class), []);
});

// A half shaft whose outer cup is drawn 2 LDU beside its ball.
function halfShaft(): Model {
  const s = new Sketch("half shaft", { stepLimit: null });
  s.part("92906", { cvcup0: [0, 0, 0], axle0: [1.75, 0, 0] });
  s.part("32494", { cvball0: [0, 0, 0], axlehole0: [-1.75, 0, 0] });
  s.on("3705", [-3.25, 0, 0], "x");
  s.part("32494", { cvball0: [-6.5, 0, 0], axlehole0: [-4.75, 0, 0] });
  s.part("92909", { cvcup0: [-6.6, 0, 0], axlehole0: [-7.45, 0, 0] });
  return built(s);
}

test("a shaft joint drawn beside its cup counts, and its shaft is measured between its own balls", SKIP, (t) => {
  const own = only(named(t, halfShaft()), "constant-velocity-joint");
  assert.deepEqual([valuesOf(own, "jointsOnOneShaft"), own.parts.length], [[6.5], 5]);
});

const seen = (set: string, value: Value): Instance => ({ set, class: "open-differential", key: "p1", parts: ["p1"], values: [value] });
const bearing = (set: string, value: number): Instance => seen(set, { of: "firstBearing", key: ["62821b"], value });
const span = (set: string, value: number): Instance => seen(set, { of: "halfShaftSpan", key: [], value });

test("a value of one set is no rule, two sets make one, and another value is its exception", () => {
  assert.deepEqual(factsOf([bearing("1-1", 2), bearing("1-1", 2), bearing("1-1", 2)]), []);
  const [fact, ...more] = factsOf([bearing("10-1", 2), bearing("9-1", 2.04), bearing("9-1", 2), bearing("9-1", 3.5), bearing("3-1", 2), bearing("3-1", 4)]);
  assert.deepEqual(more, []);
  assert.deepEqual([fact.id, fact.kind, fact.unit, fact.parts], ["open-differential-62821b-first-bearing", "rule", "studs", ["62821b"]]);
  assert.deepEqual(fact.evidence, [{ source: "ldraw-omr", basis: "sets", value: 2, seen: { hits: 4, of: 6, sets: ["3-1", "9-1", "10-1"], exceptions: [{ value: "3.5", sets: ["9-1"] }, { value: "4", sets: ["3-1"] }] } }]);
  assert.equal(sentence(fact, "en", []), "The first bearing of a half shaft stands 2 studs from the middle of differential 62821b.");
  // A word is a value like a number.
  const joiner = (set: string, value: string): Instance => seen(set, { of: "joinerOfRing", key: ["18947"], value });
  const [slides] = factsOf([joiner("1-1", "18948"), joiner("2-1", "18948"), joiner("2-1", "26287")]);
  assert.deepEqual([sentence(slides, "de", []), slides.parts, slides.evidence[0].seen!.exceptions], ["Schaltring 18947 gleitet auf Verbinder 18948.", ["18947", "18948"], [{ value: "26287", sets: ["2-1"] }]]);
});

test("booms on the long actuator leave the facts of the others as they are", SKIP, (t) => {
  const inSets = (model: Model, ...sets: string[]): Instance[] => {
    const own = only(named(t, model), "actuator-boom");
    return sets.map((set) => ({ ...own, set }));
  };
  const others = inSets(actuatorArm({ drive: "58121c01" }).m, "1-1", "2-1");
  const long = inSets(longActuator(), "3-1", "4-1");
  const before = factsOf(others);
  assert.deepEqual(before.map((f) => [f.id, f.parts, f.evidence[0].value]), [["actuator-boom-pivot-to-base-pin", [], 13], ["actuator-boom-pivot-to-rod-pin", [], 8]]);
  assert.equal(long.length, 2);
  assert.deepEqual(factsOf([...others, ...long]), before);
});

test("a value seven of eight sets show is a rule, unless more than a third of them show another too", () => {
  const sets = (n: number, value: number): Instance[] => Array.from({ length: n }, (_, i) => span(`${i + 1}-1`, value));
  const told = (all: Instance[]): unknown => factsOf(all).map((f) => [f.kind, f.evidence[0].value, f.evidence[0].seen!.exceptions]);
  assert.deepEqual(told([...sets(7, 3), span("8-1", 5)]), [["rule", 3, [{ value: "5", sets: ["8-1"] }]]]);
  assert.deepEqual(told([...sets(6, 3), span("7-1", 5)]), [], "six of seven are too few, and one set shows no end of a range");
  assert.deepEqual(told([...sets(6, 3), ...sets(2, 4)]), [["rule", 3, [{ value: "4", sets: ["1-1", "2-1"] }]]]);
  assert.deepEqual(told([...sets(6, 3), ...sets(3, 4)]), [["range", [3, 4], []]]);
});

test("a range with less than three fifths of the instances inside, or with ends three times apart, is no fact, and a rule stays one", () => {
  const spans = (...values: number[]): Instance[] => values.map((v, i) => span(`${i + 1}-1`, v));
  const told = (all: Instance[]): unknown => factsOf(all).map((f) => [f.kind, f.evidence[0].value]);
  assert.deepEqual(told(spans(3, 3, 4, 4, 8, 9)), [["range", [3, 4]]]);
  assert.deepEqual(told(spans(3, 3, 4, 4, 8, 9, 10)), [], "four of seven inside");
  assert.deepEqual(told(spans(2, 2, 5.9, 5.9)), [["range", [2, 5.9]]]);
  assert.deepEqual(told(spans(2, 2, 6, 6)), []);
  assert.deepEqual(told([...spans(3, 3), ...[5, 6, 7, 8].map((v) => span("1-1", v))]), [["rule", 3]], "two of six instances, but every set");
});

test("a range runs between the values two sets show, and a drawn angle makes no fact", SKIP, (t) => {
  assert.deepEqual(factsOf([span("1-1", 3), span("2-1", 3), span("3-1", 8)]), [], "one value two sets show is no range");
  const [fact] = factsOf([span("1-1", 1), span("1-1", 4), span("2-1", 4), span("3-1", 5), span("2-1", 8), span("3-1", 8.03), span("3-1", 18)]);
  assert.deepEqual([fact.id, fact.kind, fact.evidence[0].value], ["open-differential-half-shaft-bearings", "range", [4, 8]]);
  const { hits, of, sets, exceptions } = fact.evidence[0].seen!;
  assert.deepEqual([hits, of, sets, exceptions.map((x) => x.value)], [5, 7, ["1-1", "2-1", "3-1"], ["1", "18"]]);
  // The corner's shaft joints are bent and its spring is pressed: neither is a value of it.
  const values = named(t, corner()).flatMap((i) => i.values.map((v) => v.of));
  assert.deepEqual([...new Set(values)].sort(), ["jointsOnOneShaft", "pivotToHub", "springToPivot"]);
});

// A main model of beams, with a submodel in a section of its own and a part drawn in the file.
const beams = (licence: { sub: string[]; drawing: string[] }): string => [
  "0 FILE 9002-1.ldr", "0 Main", OPEN, "1 71 0 0 0 1 0 0 0 1 0 0 0 1 32316.dat", "1 71 0 40 0 1 0 0 0 1 0 0 0 1 32524.dat", "1 16 0 80 0 1 0 0 0 1 0 0 0 1 sub.ldr", "0 STEP",
  "0 FILE sub.ldr", "0 Sub", ...licence.sub, "1 71 0 0 0 1 0 0 0 1 0 0 0 1 40490.dat", "0 STEP",
  "0 FILE 32524.dat", "0 A cube of its author", "0 !LDRAW_ORG Unofficial_Part", ...licence.drawing, "4 16 0 0 0 999 0 0 999 999 0 0 999 0",
].join("\n");

test("a closed model section and a rejected id are left out by name, and a part drawn in a closed section keeps its place and gives nothing else", SKIP, (t) => {
  const dir = folder(t);
  const file = join(dir, "9002-1.mpd");
  const read = (text: string): ReturnType<typeof readSet> => {
    writeFileSync(file, text);
    return readSet(file);
  };
  const parts = (r: ReturnType<typeof readSet>): unknown => r.read?.view.parts.map((p) => [p.part, p.position]);
  const open = read(beams({ sub: [OPEN], drawing: [OPEN] }));
  assert.deepEqual([open.left, parts(open)], [[], [["32316", [0, 0, 0]], ["32524", [0, 40, 0]], ["40490", [0, 80, 0]]]]);

  const closed = read(beams({ sub: [OPEN, CLOSED], drawing: [CLOSED] }));
  assert.deepEqual(closed.left, [{ what: "sub.ldr", count: 1, why: "a licence line of it is not open: Free for non-commercial use." }]);
  assert.deepEqual(parts(closed), [["32316", [0, 0, 0]], ["32524", [0, 40, 0]]]);
  assert.deepEqual(read(beams({ sub: [], drawing: [] })).left, [{ what: "sub.ldr", count: 1, why: "it has no licence line" }]);
  assert.deepEqual(read(beams({ sub: [CLOSED, OPEN], drawing: [OPEN] })).left, closed.left, "the reason names the line that is not open");
  for (const wording of ["CC BY-ND 4.0", "CC BY-SA-NC 4.0", "CC BY 4.0 NC", "CC BY 4.0, non-commercial use only", "Not licensed under CC BY 4.0", "Non-CCAL, all rights reserved"]) {
    assert.deepEqual(read(beams({ sub: [`0 !LICENSE ${wording}`], drawing: [OPEN] })).left, [{ what: "sub.ldr", count: 1, why: `a licence line of it is not open: ${wording}` }]);
  }
  const drawn = closed.read!.view.parts[1].catalog;
  assert.equal(drawn, open.read!.view.parts[1].catalog, "the library's part, not the drawing");
  assert.ok(!JSON.stringify(closed.read!.view.json).includes("999") && !/cube/.test(drawn.ldrawTitle));

  const whole = read(beams({ sub: [OPEN], drawing: [OPEN] }).replace(OPEN, CLOSED));
  assert.deepEqual([whole.read, whole.left], [null, [{ what: "9002-1.mpd", count: 1, why: "a licence line of it is not open: Free for non-commercial use." }]]);

  // Two sets of one differential give facts; a refused one is named and not among them.
  const [sets, own] = [join(dir, "sets"), join(dir, "knowledge")];
  for (const d of [sets, own]) mkdirSync(d);
  for (const n of [1, 2]) writeFileSync(join(sets, `900${n}-1.mpd`), licensed(differential()));
  writeFileSync(join(own, "rejected.json"), "[]");
  const id = "open-differential-62821b-first-bearing";
  const before = mineSets(sets, own);
  assert.ok(before.facts.some((f) => f.id === id));
  writeFileSync(join(own, "rejected.json"), JSON.stringify([{ id, why: "said by the frame" }]));
  const after = mineSets(sets, own);
  assert.deepEqual([after.rejected, after.facts.length], [[id], before.facts.length - 1]);
  writeFileSync(join(own, "rejected.json"), JSON.stringify([{ id }]));
  assert.throws(() => mineSets(sets, own), /rejected\.json\[0\]: needs an id and why it is refused/);
});

test("a closed section gives nothing to the looks", SKIP, (t) => {
  const file = join(folder(t), "9002-1.mpd");
  const shares = (sub: string[], section = true): Shares => {
    const wall = [0, 1, 2].map((i) => `1 4 0 ${60 * i} -40 1 0 0 0 1 0 0 0 1 64782.dat`);
    const text = beams({ sub, drawing: [OPEN] }).replace("0 Sub", ["0 Sub", ...wall].join("\n"));
    writeFileSync(file, section ? text : text.replace(/^1 16 .* sub\.ldr\n/m, ""));
    return sharesOf(seenParts(readSet(file).read!.doc, partLibrary()));
  };
  assert.ok(shares([OPEN]).panels > 0.5, "an open wall of panels is seen");
  assert.deepEqual(shares([CLOSED]), shares([OPEN], false));
  assert.equal(shares([CLOSED]).panels, 0);
});

test("mining the same files twice writes the same bytes, and another seed draws another sample", SKIP, (t) => {
  const dir = folder(t);
  const set = (n: number): string => `900${n}-1`;
  const models = [differential(), differential(), gearbox(), corner()];
  models.forEach((m, i) => {
    mkdirSync(join(dir, set(i + 1)));
    writeFileSync(join(dir, set(i + 1), "model.mpd"), licensed(m));
  });
  const index = { sets: models.map((_, i) => ({ set: set(i + 1), name: `Rig ${i + 1}`, year: 2026, files: [{ file: `${set(i + 1)}/model.mpd`, url: `https://example.com/${i + 1}.mpd`, authors: ["A. Page [(a.page@example.com)]", "page@example.com", "A. Page (www.example.com/a)", "Allard van Efferen (rabbitdesign.nl)", "LDCad"] }] })), missing: [] };
  writeFileSync(join(dir, "index.json"), JSON.stringify(index));
  const run = (name: string): Record<string, string> => {
    const out = join(dir, name);
    mkdirSync(join(out, "facts"), { recursive: true });
    writeFileSync(join(out, "rejected.json"), "[]");
    const mined = mineSets(dir, out);
    writeMined(mined, out);
    writeKnowledge(mined, out);
    return Object.fromEntries(filesUnder(out).map((f) => [f, readFileSync(join(out, f), "utf8")]));
  };
  const first = run("first");
  assert.deepEqual(run("second"), first);
  assert.deepEqual(Object.keys(first), ["instances.json", "left-out.json", "mined-sets.json", "mined.json", "rejected.json", "seats.json"]);

  // Every connector another part can be seated on, with the sets that do it.
  const seats = JSON.parse(first["seats.json"]) as { part: string; sets: string[]; connectors: { type: string; sets: string[] }[] }[];
  const cage = seats.find((s) => s.part === "62821b")!;
  assert.deepEqual([cage.sets, cage.connectors.map((c) => [c.type, c.sets])], [["9001-1", "9002-1"], [["pin-hole", ["9001-1", "9002-1"]], ["pin-hole", ["9001-1", "9002-1"]]]]);
  assert.deepEqual(seats.find((s) => s.part === "6589")!.connectors.map((c) => c.type), ["axle-hole"], "nothing fits the plain collar of the bevel gear");

  // What is written is read by the app's reader, with the authors of each file, without an address and without the program that wrote it.
  for (const name of ["classes.json", "sources.json"]) writeFileSync(join(dir, "first", name), readFileSync(join(import.meta.dirname, "../knowledge", name)));
  writeFileSync(join(dir, "first", "trials.json"), "[]");
  const { facts, sets } = knowledge(join(dir, "first"));
  assert.ok(facts.length > 0);
  assert.deepEqual(facts.map((f) => f.id), facts.map((f) => f.id).sort());
  assert.deepEqual(sets[0].files, [{ url: "https://example.com/1.mpd", authors: ["Brickineer", "A. Page", "Allard van Efferen [aefferen]"], licence: OPEN.slice("0 !LICENSE ".length) }]);

  const [one] = mineSets(dir, join(dir, "first")).instances;
  assert.deepEqual(one.parts[0], { part: "62821b", position: [0, 0, 0], rotation: IDENTITY }, "told from its key part");
  const many = Array.from({ length: 60 }, (_, i) => ({ ...one, set: `${i + 1}-1`, class: i < 3 ? "worm-drive-long-worm" : one.class }));
  const drawn = (seed: number): string[] => sample(many, 10, seed).map((i) => i.set);
  assert.deepEqual(drawn(1), drawn(1));
  assert.notDeepEqual(drawn(1), drawn(2));
  for (const seed of [1, 2, 3]) {
    const own = sample(many, 10, seed);
    assert.equal(own.length, 10);
    assert.ok(own.filter((i) => i.class === "worm-drive-long-worm").length >= 2, "two of every class that has two");
  }
});

test("parts entered by hand lie over the published snapshot", (t) => {
  const dir = folder(t);
  const snapshot = fixtureSnapshot();
  const [first, second] = snapshot.parts;
  for (const version of [1, 2]) writeFileSync(join(dir, `${version}.json`), JSON.stringify({ ...snapshot, version, parts: [first, second] }));
  const entries = join(dir, "entries.json");
  assert.deepEqual(miningSnapshot(dir, entries).parts, [first, second], "without entries the snapshot as it is");
  const review = { outcome: "corrected", note: "entered", by: "agent" } as const;
  const entry = (id: string): object => ({ id, name: "Entered", nameDe: null, by: "agent", data: { review } });
  writeFileSync(entries, JSON.stringify({ parts: [entry(second.id), entry("new-1")] }));
  const laid = miningSnapshot(dir, entries);
  assert.equal(laid.version, 2, "the newest");
  assert.deepEqual(laid.parts.map((p) => [p.id, p.data.review?.note]), [[first.id, first.data.review?.note], [second.id, "entered"], ["new-1", "entered"]]);
  writeFileSync(entries, JSON.stringify({ parts: [{ ...entry("new-1"), by: "nobody" }] }));
  assert.throws(() => miningSnapshot(dir, entries), /new-1 by/);
  assert.throws(() => miningSnapshot(join(dir, "none")), /no catalog snapshot is downloaded/);
});

test("the miner's catalog holds what the files name, each number under the part it stands for, and a part with derived holes too", { skip: NO_FULL_LIBRARY || NO_GEOMETRY }, (t) => {
  const dir = folder(t);
  const line = (part: string): string => `1 71 0 0 0 1 0 0 0 1 0 0 0 1 ${part}.dat`;
  writeFileSync(join(dir, "9003-1.mpd"), ["0 FILE 9003-1.ldr", "0 Main", OPEN, line("32316"), line("3005p01"), line("53178"), line("58120"), line("no-such-part")].join("\n"));
  const snapshot = fixtureSnapshot();
  const { catalog: { parts } } = miningCatalog([join(dir, "9003-1.mpd")], join(dir, "ws"), { ...snapshot, parts: snapshot.parts.filter((p) => p.id === "32316" || p.id === "58120c01") });
  assert.deepEqual(parts.map((p) => p.id).sort(), ["3005", "32316", "53178", "58120c01"]);
  assert.deepEqual(["3005", "58120c01"].map((id) => parts.find((p) => p.id === id)!.equivalentTo), [["3005p01"], ["58120"]], "a print is its part, a motor drawn without its cable the motor");
  assert.equal(parts.find((p) => p.id === "53178")!.verification.status, "unverified");
});

const line = (part: string, x = 0, colour = 71): string => `1 ${colour} ${x} 0 0 1 0 0 0 1 0 0 0 1 ${part}.dat`;

// What the miner finds in one set file each of these texts, on a snapshot of the fixture's parts of these ids.
function minedParts(t: TestContext, files: string[], ids: string[]): Omit<PartsInput, "names"> & { mined: ReturnType<typeof mineSets> } {
  const dir = folder(t);
  const [sets, own, ws] = ["sets", "knowledge", "ws"].map((name) => join(dir, name));
  for (const d of [sets, own]) mkdirSync(d);
  writeFileSync(join(own, "rejected.json"), "[]");
  const paths = files.map((text, i) => join(sets, `900${i + 1}-1.mpd`));
  files.forEach((text, i) => writeFileSync(paths[i], text));
  const snapshot = fixtureSnapshot();
  const latest = { ...snapshot, parts: snapshot.parts.filter((p) => ids.includes(p.id)) };
  assert.equal(latest.parts.length, ids.length, "the fixture snapshot holds every part asked for");
  const env = process.env[WORKSPACE_ENV];
  try {
    const built = miningCatalog(paths, ws, latest);
    process.env[WORKSPACE_ENV] = ws;
    return { latest, entered: [], built, mined: mineSets(sets, own), full: fullSources() };
  } finally {
    process.env[WORKSPACE_ENV] = env;
  }
}
const setOf = (...parts: string[]): string => ["0 FILE main.ldr", "0 Main", OPEN, ...parts.map((p, i) => line(p, 400 * i))].join("\n");
const partIn = (found: PartsFound, id: string): ImportPart => found.parts.find((p) => p.id === id)!;
const whyOut = (found: PartsFound, ldraw: string): string | undefined => found.open.find((o) => o.ldraw === ldraw)?.why;
const byHand = (ldraw: string, id: string): PartName => ({ ldraw, id, name: `Part ${id}`, nameDe: `Teil ${id}`, from: "by hand" });
const NO_MINING = { skip: NO_FULL_LIBRARY || NO_GEOMETRY };

test("a mould variant joins the part it equals and one with other holes does not", NO_MINING, (t) => {
  // LDraw's keywords name 15100 for the pin 65487 and 32209 for the axle 59426, whose stop is another.
  const input = minedParts(t, [1, 2].map(() => setOf("65487", "59426", "74695")), ["15100", "32209", "60483"]);
  const found = partsOf({ ...input, names: ["65487", "59426", "74695"].map((id) => byHand(id, id)) });
  const before = input.latest.parts.find((p) => p.id === "15100")!.data.equivalentTo ?? [];
  assert.deepEqual(partIn(found, "15100").data.equivalentTo, [...before, "65487"]);
  assert.equal(whyOut(found, "65487"), "a mould variant of 15100, among whose equivalents it is");
  assert.ok(partIn(found, "60483").data.equivalentTo!.includes("74695"), "LDraw draws 74695 as an alias of 60483");
  const axle = partIn(found, "59426");
  assert.deepEqual([axle.name, axle.nameDe, axle.by, axle.data.mapping?.ldraw, axle.data.equivalentTo], ["Part 59426", "Teil 59426", "agent", ["59426"], undefined]);
  assert.equal(found.parts.some((p) => p.id === "32209"), false, "no set uses it and nothing of it is new");
});

test("a set with a cam or a knob wheel and a part the library lacks is read to the end, and the part is listed", NO_MINING, (t) => {
  const beside = (model: Model): string => licensed(model).replace(OPEN, `${OPEN}\n${line("4143", 400)}`);
  const used = new Set([cam(), stepper()].flatMap((m) => m.flat().map((p) => p.part.id)));
  const input = minedParts(t, [beside(cam()), beside(stepper())], fixtureSnapshot().parts.map((p) => p.id).filter((id) => used.has(id)));
  assert.deepEqual([input.mined.files, input.mined.leftOut], [2, []]);
  assert.deepEqual(["6575", "32072", "4143"].map((id) => input.mined.seats.find((s) => s.part === id)?.sets), [["9001-1"], ["9002-1"], ["9001-1", "9002-1"]]);
  assert.equal(whyOut(partsOf({ ...input, names: [] }), "4143"), "no certain BrickLink number: not asked for");
});

test("an LDraw number is not taken for a BrickLink number", NO_MINING, (t) => {
  const input = minedParts(t, [1, 2].map(() => setOf("32005", "2739a", "3650c", "3648a", "4143", "18575", "6143")), ["2739b", "2739a", "3650b", "x187", "32269", "3941"]);
  const names = [byHand("3650c", "x999"), byHand("3648a", "x187"), byHand("18575", "32269"), { ldraw: "6143", id: null, from: "Rebrickable knows none" }];
  const found = partsOf({ ...input, names });
  assert.deepEqual(found.parts.map((p) => p.id), ["2739a", "2739b", "x999"], "32005 is BrickLink's 2739b, beside 2739a");
  assert.deepEqual(["2739a", "2739b"].map((id) => partIn(found, id).data.seen?.sets), [2, 2]);
  assert.ok(!JSON.stringify([found.parts.map((p) => p.data.equivalentTo), found.open]).includes("32005"));
  const variant = partIn(found, "x999").data;
  assert.deepEqual([variant.mapping?.ldraw, variant.equivalentTo], [["3650c"], ["3650b"]], "a variant with two different numbers is a part of its own");
  assert.equal(whyOut(found, "3648a"), "BrickLink's x187 by its number, but not by its connectors");
  assert.equal(whyOut(found, "18575"), "BrickLink's 32269, which the library has in another drawing");
  assert.equal(whyOut(found, "6143"), "no certain BrickLink number: Rebrickable knows none");
  assert.deepEqual([whyOut(found, "4143"), found.unasked], ["no certain BrickLink number: not asked for", ["4143"]]);
  assert.equal(whyOut(partsOf({ ...input, names: [byHand("3650c", "x999"), byHand("4143", "x999")] }), "4143"), "BrickLink's x999, as which LDraw's 3650c stands");
});

test("the colours sets show of a part are counted by set, and grey is grey", NO_MINING, (t) => {
  const set = (...colours: number[]): string => ["0 FILE main.ldr", "0 Main", OPEN, ...colours.map((c, i) => line("32316", 400 * i, c))].join("\n");
  const input = minedParts(t, [set(4, 4, 7), set(71, 0), set(256, 14)], ["32316"]); // 7: the old light grey, 256: rubber black
  const colours = [[0, 2], [71, 2], [4, 1], [14, 1]];
  assert.deepEqual(input.mined.seats.find((s) => s.part === "32316")!.colours, colours);
  const { seen } = partIn(partsOf({ ...input, names: [] }), "32316").data;
  assert.deepEqual([seen!.sets, seen!.colours], [3, colours]);
});

test("a part whose LDraw file was moved enters under the file it moved to", NO_MINING, (t) => {
  const input = minedParts(t, [1, 2].map(() => setOf("2838c01")), []);
  assert.equal(input.full.library.read("2838c01.dat")!.title, "~Moved to 74569p01");
  const found = partsOf({ ...input, names: [byHand("2838c01", "2838c01")] });
  assert.deepEqual(partIn(found, "2838c01").data.mapping, { ldraw: ["74569p01"], method: "hand", confidence: "high", note: "LDraw's 74569p01" });
  const { catalog } = buildSnapshot(laidOver(input.latest, found.parts), input.full);
  assert.equal(catalog.parts[0].ldrawTitle, input.full.library.read("74569p01.dat")!.title);
});

test("a part one set uses stays out", NO_MINING, (t) => {
  // A pin in the third hole of a beam in two sets, and in its first in one of them.
  const pinned = (first: boolean): string => {
    const s = new Sketch("pinned", { stepLimit: null });
    s.beam("32316", [0, 0, 0], "+x", { axis: "z" });
    for (const x of first ? [0, 2] : [2]) s.on("2780", [x, 0, 0.5], "z");
    return licensed(built(s));
  };
  const input = minedParts(t, [pinned(true).replace(OPEN, `${OPEN}\n${line("4143", 400)}`), pinned(false)], ["32316", "2780"]);
  const found = partsOf({ ...input, names: [byHand("4143", "4143"), { id: "32316", nameDe: "Balken 5", from: "by hand" }] });
  assert.deepEqual([found.parts.map((p) => p.id), found.open, found.unasked], [["2780", "32316"], [{ ldraw: "4143", title: "Technic Gear 14 Tooth Bevel", sets: 1, why: "fewer than two sets use it" }], []]);
  const { sets, of, by, joining, open } = partIn(found, "32316").data.seen!;
  assert.deepEqual([sets, of, by, joining, open.length], [2, 2, ["9001-1", "9002-1"], 6, 5], "one set confirms no hole, and nothing sits on the group a crane arm slides in");
  assert.deepEqual(partIn(found, "2780").data.seen!.open.map((c) => c.type).sort(), ["bar-hole", "pin"], "the pin's other end and its bore are free");
  assert.equal(partIn(found, "32316").nameDe, input.latest.parts.find((p) => p.id === "32316")!.nameDe ?? "Balken 5", "a name by hand fills a gap alone");
});

test("no new part has the German name of another part", () => {
  const snapshot = fixtureSnapshot();
  const called = (id: string, nameDe: string | null) => ({ ...snapshot.parts[0], id, nameDe });
  const parts = [called("a", "Pin"), called("b", "Pin"), called("c", "Achse 2"), called("d", "Achse 2"), called("e", null), called("f", null), called("g", "Nabe")];
  assert.deepEqual(sharedGerman({ ...snapshot, parts }, { ...snapshot, parts: parts.slice(0, 3) }), ["Achse 2: c, d"], "what two parts of the library share is not new");
});

// Rebrickable in memory: the parts by the LDraw file they name, in the shape its parts list sends.
function rebrickable(parts: Record<string, { BrickLink?: string[]; LDraw: string[] }[]>, first: Record<string, Response[]> = {}) {
  const [asked, waits]: [string[], number[]] = [[], []];
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    assert.equal(`${url.origin}${url.pathname}`, "https://rebrickable.com/api/v3/lego/parts/");
    assert.equal(url.searchParams.get("inc_part_details"), "1");
    assert.equal(new Headers(init?.headers).get("authorization"), "key secret");
    const id = url.searchParams.get("ldraw_id")!;
    asked.push(id);
    const results = (parts[id] ?? []).map((external_ids, i) => ({ part_num: `rb${i}`, name: `Technic Part ${id}`, part_cat_id: 53, part_url: "https://rebrickable.com/parts/x/", part_img_url: null, prints: [], molds: [], alternates: [], external_ids, print_of: null }));
    return first[id]?.shift() ?? Response.json({ count: results.length, next: null, previous: null, results });
  }) as typeof globalThis.fetch;
  return { client: { apiKey: "secret", fetch, sleep: async (ms: number) => void waits.push(ms) }, asked, waits };
}

test("a number is asked for once, one after the other, and each answer is written down before the next question", async (t) => {
  const file = join(folder(t), "numbers.json");
  const written = (): PartName[] => JSON.parse(readFileSync(file, "utf8")) as PartName[];
  writeFileSync(file, JSON.stringify([{ ldraw: "4143", nameDe: "Kegelrad 14 Zähne", from: "a Claude run" }]));
  const site = rebrickable({ "4143": [{ BrickLink: ["4143"], LDraw: ["4143"] }], "3650c": [{ BrickLink: ["3650b", "3650"], LDraw: ["3650b", "3650c"] }], "2850": [{ LDraw: ["2850"] }], "32002": [{ BrickLink: ["32002"], LDraw: ["32002"] }, { BrickLink: ["32002a"], LDraw: ["32002"] }] }, { "3650c": [new Response("", { status: 429, headers: { "retry-after": "3" } })], "61904": [new Response("", { status: 401 })] });
  await assert.rejects(askNumbers(["4143", "3650c", "2850", "32002", "u1", "61904", "2712"], site.client, file), (e: Error) => /LDraw part 61904: Rebrickable refused the key/.test(e.message) && !e.message.includes("secret"));
  assert.deepEqual([site.asked, site.waits], [["4143", "3650c", "3650c", "2850", "32002", "u1", "61904"], [3000]]);
  assert.deepEqual(written(), [
    { ldraw: "4143", nameDe: "Kegelrad 14 Zähne", from: "a Claude run; Rebrickable", id: "4143", name: "Technic Part 4143" },
    { ldraw: "3650c", id: "3650b", name: "Technic Part 3650c", from: "Rebrickable" },
    { ldraw: "2850", id: null, name: "Technic Part 2850", from: "Rebrickable's rb0 has no BrickLink number" },
    { ldraw: "32002", id: null, name: null, from: "Rebrickable has 2 parts for it: rb0 (LDraw 32002), rb1 (LDraw 32002)" },
    { ldraw: "u1", id: null, name: null, from: "Rebrickable has no part for it" },
  ]);
  for (const [wrong, why] of [[{ ldraw: "1", id: "1" }, /does not say where it comes from/], [{ from: "x" }, /names no part/], [{ ldraw: "4143", from: "x" }, /LDraw part 4143 stands there twice/], [{ ldraw: "1", id: 5, from: "x" }, /is no text/]] as const) {
    writeFileSync(file, JSON.stringify([{ ldraw: "4143", from: "x" }, wrong]));
    await assert.rejects(askNumbers([], site.client, file), why);
  }
});

test("a part Rebrickable has no number for is recorded with its reason and the run goes on, and a refused key or a quota ends it", async (t) => {
  const file = join(folder(t), "numbers.json");
  const written = (): PartName[] => JSON.parse(readFileSync(file, "utf8")) as PartName[];
  const refused = (status: number, detail: string, headers = {}): Response => Response.json({ detail }, { status, headers });
  const many = Array.from({ length: 9 }, (_, i) => ({ LDraw: [`61409p0${i}`] }));
  const site = rebrickable(
    { "61409": [{ BrickLink: ["61409"], LDraw: ["61409a", "61409b"] }], "2569": many, "4085c": [{ BrickLink: ["#?"], LDraw: ["4085c"] }], "3704": [{ BrickLink: ["3704"], LDraw: ["3704"] }] },
    { "766c01": [refused(404, "Not found.")], "3704": [refused(429, "Request was throttled.", { "retry-after": "7" }), refused(503, "")] },
  );
  const asked = ["61409", "2569", "none", "766c01", "4085c", "3704"];
  await askNumbers(asked, site.client, file);
  assert.deepEqual([site.asked, site.waits], [[...asked, "3704", "3704"], [7000, 2000]], "only what can pass is asked again");
  assert.deepEqual(written().map((n) => [n.ldraw, n.id, n.from]), [
    ["61409", null, "Rebrickable answered with other parts: rb0 (LDraw 61409a, 61409b)"],
    ["2569", null, "Rebrickable answered with other parts: rb0 (LDraw 61409p00), rb1 (LDraw 61409p01), rb2 (LDraw 61409p02) and 6 more"],
    ["none", null, "Rebrickable has no part for it"],
    ["766c01", null, "Rebrickable answered HTTP 404: Not found."],
    ["4085c", null, "Rebrickable's rb0 has the BrickLink number [\"#?\"]"],
    ["3704", "3704", "Rebrickable"],
  ]);
  for (const [answer, why] of [[refused(401, "Invalid token secret."), /^LDraw part 1: Rebrickable refused the key \(HTTP 401: Invalid token …\.\)/], [refused(429, "Daily limit reached.", { "retry-after": "3600" }), /^LDraw part 1: Rebrickable answered HTTP 429: Daily limit reached\. It asks for a wait of 3600 seconds$/]] as const) {
    const ends = rebrickable({}, { "1": [answer] });
    await assert.rejects(askNumbers(["1", "2"], ends.client, file), (e: Error) => why.test(e.message) && !e.message.includes("secret"));
    assert.deepEqual([ends.asked, ends.waits, written().length], [["1"], [], 6], "nothing more is asked, and what was answered stays");
  }
});

const LISTS = catalogueIn(join(APP, "test/fixtures/rebrickable"));

// Rebrickable's files with further parts in inventory 1.
function holding(t: TestContext, ...rows: [number: string, colour: number][]): CatalogueFiles {
  const file = join(folder(t), "inventory_parts.csv");
  writeFileSync(file, readFileSync(LISTS.inventoryParts, "utf8") + rows.map(([number, colour]) => `1,${number},${colour},1,False,https://example.invalid/x.jpg\n`).join(""));
  return { ...LISTS, inventoryParts: file };
}

// The files written with this line end, whichever the checkout has.
function endingIn(t: TestContext, end: string): CatalogueFiles {
  const files = catalogueIn(folder(t));
  for (const key of Object.keys(LISTS) as (keyof CatalogueFiles)[]) writeFileSync(files[key], readFileSync(LISTS[key], "utf8").split(/\r?\n/).join(end));
  return files;
}

const known = (id: string, data: PartData = {}) => ({ id, data });
const BEAM = [[313, 2], [0, 1], [38, 1], [57, 1]];

test("a vendor's colour is matched by BrickLink's number and never by its own id", async () => {
  const { byId } = await coloursIn([known("32316")], LISTS);
  assert.deepEqual(byId.get("32316"), { source: "Rebrickable", in: BEAM }, "its 57 is LDraw's 38, its 182 is 57, and two of its colours with one BrickLink number are one");
});

test("the catalogue files are read with either line end, and a wrong header or row is refused with its line", async (t) => {
  for (const end of ["\n", "\r\n"]) {
    const files = endingIn(t, end);
    const { byId, report } = await coloursIn([known("2780"), known("32316")], files);
    assert.deepEqual([[...byId.values()].map((own) => own.in), report.rowsWithoutInventory], [[[[0, 2], [1, 1]], BEAM], 1], JSON.stringify(end));
    for (const key of Object.keys(LISTS) as (keyof CatalogueFiles)[]) {
      const text = readFileSync(files[key], "utf8");
      const lines = text.split(end); // the last is empty
      const refused = async (wrong: string, why: string): Promise<void> => {
        writeFileSync(files[key], wrong);
        await assert.rejects(coloursIn([known("32316")], files), (e: Error) => e.message === `${files[key]}: ${why}`, `${key} ${JSON.stringify(end)}`);
      };
      for (const wrong of [text.replace(",", ",more,"), ""]) await refused(wrong, `line 1 is not the header ${lines[0]}`);
      await refused(`${text}wrong${end}`, `line ${lines.length} is not a row of ${lines[0]}`);
      writeFileSync(files[key], text);
    }
  }
});

test("a set counts once in all its versions, a spare counts, and a minifigure does not", async () => {
  const { byId, report } = await coloursIn([known("2780"), known("32316")], LISTS);
  assert.deepEqual([...byId].map(([id, own]) => [id, own.in]), [["2780", [[0, 2], [1, 1]]], ["32316", BEAM]], "no yellow, which a minifigure alone has");
  assert.deepEqual([report.parts, report.pairs], [2, 6]);
});

test("a row whose inventory is not in the list is passed over and counted", async () => {
  const { byId, report } = await coloursIn([known("32316")], LISTS);
  assert.deepEqual([byId.get("32316")!.in.some(([code]) => code === 4), report.rowsWithoutInventory], [false, 1]);
});

test("what the set files show and the vendor does not is named, a finish as its plain colour", async (t) => {
  const seen = (...colours: [number, number][]): PartData => ({ seen: { sets: 5, of: 9, by: [], joining: 0, open: [], colours } });
  const parts = [known("2706", seen([4, 5])), known("32316", seen([71, 3], [0, 2], [14, 1]))];
  const named = async (files: CatalogueFiles): Promise<unknown> => (await coloursIn(parts, files)).report.contradicted;
  assert.deepEqual(await named(LISTS), [{ id: "32316", colour: 71, sets: 3 }, { id: "32316", colour: 14, sets: 1 }], "and a part without colours is not");
  assert.deepEqual(await named(holding(t, ["32316", 7])), [{ id: "32316", colour: 14, sets: 1 }], "the old light grey counts as the new one");
});

test("a part counts as each of Rebrickable's that bears its BrickLink number, and a number of another part is a doubt", async (t) => {
  const files = holding(t, ["76019", 0]);
  const { byId, report } = await coloursIn(["2780", "76019", "314", "no-such"].map((id) => known(id)), files);
  assert.deepEqual([...byId].map(([id, own]) => [id, own.in]), [["2780", [[0, 2], [1, 1]]]], "61332 counts for 2780, and 4459, which bears it as another vendor's number, does not");
  assert.deepEqual(report.without, [{ id: "76019", why: "Rebrickable's 76019 is BrickLink's 60c01" }, { id: "314", why: "no set holds it" }, { id: "no-such", why: "Rebrickable names no part for BrickLink's no-such" }]);
  const byHand = await coloursIn([known("76019", { rebrickable: "76019" }), known("2780", { rebrickable: "4459" })], files);
  assert.deepEqual([...byHand.byId].map(([id, own]) => [id, own.in]), [["76019", [[0, 1]]], ["2780", [[0, 2], [1, 1], [4, 1]]]], "a number entered by hand is no doubt, and counts beside the others");
});

test("a colour the table lacks is left out and named", async (t) => {
  const run = async (files: CatalogueFiles): Promise<[unknown, unknown, string[]]> => {
    const { byId, report } = await coloursIn([known("32316")], files);
    return [byId.get("32316")!.in, report.unlisted, failures({ differs: [], colours: report })];
  };
  const glitter = { name: "Glitter Test", bricklink: [], ldraw: [], parts: 1 };
  assert.deepEqual(await run(LISTS), [BEAM, [glitter], []], "one without a number does not fail the run");
  assert.deepEqual(await run(holding(t, ["32316", 2000])), [BEAM, [glitter, { name: "Test Teal", bricklink: ["9998"], ldraw: [9999], parts: 1 }], ["the table of colours lacks Test Teal (BrickLink 9998, LDraw 9999): enter them and run the command again"]]);
  const { report } = await coloursIn([known("314")], holding(t, ["314", 1098]));
  assert.deepEqual(report.without, [{ id: "314", why: "sets hold it only in colours the table lacks" }]);
  await assert.rejects(run(holding(t, ["32316", 3000])), /names Rebrickable's colour 3000, which .*colors\.csv lacks: download the catalogue files anew, all on one day$/);
});

test("without Rebrickable's catalogue files the command is refused with where they come from", async (t) => {
  const dir = folder(t);
  const run = spawnSync(process.execPath, [join(APP, "bin/brickineer.ts"), "knowledge", "mine"], { encoding: "utf8", env: { ...process.env, CLAUDE_PLUGIN_DATA: dir } });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /these are missing: .*rebrickable\/inventories\.csv, .*\/inventory_parts\.csv, .*\/part_mappings\.csv, .*\/colors\.csv, .*\/color_mappings\.csv\. Download them by hand from https:\/\/rebrickable\.com\/downloads\/, see "Mining official sets" in .*docs\/MAINTAINING\.md/);
  assert.deepEqual(filesUnder(dir), [], "nothing is mined");
  requireCatalogue(LISTS);
  assert.throws(() => requireCatalogue({ ...LISTS, colours: join(dir, "colors.csv") }), new RegExp(`these are missing: ${join(dir, "colors.csv")}\\. `));
});

test("what the library would import and publish is written with its geometry file, and the same again", NO_MINING, async (t) => {
  const { mined, built, latest: bare } = minedParts(t, [1, 2].map(() => setOf("4143", "32316")), ["32316", "2780", "3941"]);
  const dir = folder(t);
  const site = rebrickable({ "4143": [{ BrickLink: ["4143"], LDraw: ["4143"] }] });
  const old: PartData["colours"] = { source: "Rebrickable", in: [[4, 1]] };
  const library = (coloursOf: (id: string) => PartData["colours"]) => ({ ...bare, parts: bare.parts.map((p) => ({ ...p, data: { ...p.data, colours: coloursOf(p.id) } })) });
  const run = async (client: typeof site.client | null, latest = library(() => old)): Promise<[Awaited<ReturnType<typeof writeParts>>, Record<string, Buffer>]> => {
    const report = await writeParts(mined, built, { client, files: LISTS, latest, entered: [], dir, geometryRoot: join(dir, "geometry") });
    return [report, Object.fromEntries(filesUnder(dir).map((f) => [f, readFileSync(join(dir, f))]))];
  };
  const [none] = await run(null);
  assert.deepEqual([none.toImport, none.added, none.unasked, site.asked], [3, 0, 1, []], "without a client nothing is asked");
  const [report, files] = await run(site.client);
  assert.deepEqual([report.toImport, report.added, report.unasked, report.parts, report.setAside, report.differs], [4, 1, 0, 4, [], []]);
  assert.deepEqual(report.numberless, []);
  assert.deepEqual(Object.keys(files), [`geometry/${PROOF}.json.gz`, "numbers.json", "parts-open.json", "parts.json", "snapshot.json"]);
  const parts = parseImport(JSON.parse(files["parts.json"].toString()), "parts.json");
  const snapshot = parseCatalogSnapshot(JSON.parse(files["snapshot.json"].toString()), PROOF);
  assert.deepEqual(snapshot.parts.map((p) => [p.id, p.data]), parts.map((p) => [p.id, p.data]).sort());
  assert.deepEqual(parts.map((p) => [p.id, p.data.colours?.in]), [["2780", [[0, 2], [1, 1]]], ["32316", BEAM], ["3941", undefined], ["4143", undefined]], "a part no set file uses comes in when its colours change or go");
  assert.deepEqual([await run(site.client), site.asked], [[report, files], ["4143"]], "and nothing is asked for again");
  const [settled] = await run(null, library((id) => snapshot.parts.find((p) => p.id === id)!.data.colours));
  assert.deepEqual([settled.toImport, settled.colours], [2, report.colours], "a part whose colours stay is not imported for them");

  writeFileSync(join(dir, "numbers.json"), "[]");
  const [without] = await run(rebrickable({ "4143": [{ LDraw: ["4143a"] }] }).client);
  assert.deepEqual([without.added, without.unasked, without.numberless], [0, 0, ["4143 Technic Gear 14 Tooth Bevel: Rebrickable answered with other parts: rb0 (LDraw 4143a)"]]);
});

// The site in memory: two pages of sets and a page and files for each Technic one, in the shape library.ldraw.org sends.
function site(first: Record<string, (() => Response)[]> = {}) {
  const asked: string[] = [];
  const waits: number[] = [];
  const row = (id: number, number: string, name: string, theme: string, year: number): string =>
    `<tr wire:key="x.table.records.${id}">${Object.entries({ number, name, "theme.name": theme, year, models_count: 1 }).map(([k, v]) => `<td wire:key="x.table.record.${id}.column.${k}" class="cell"><span>${v}</span></td>`).join("")}</tr>`;
  const media = "https://library.ldraw.org/media/omr_models";
  const model = (id: number, file: string, name: string): string => `<button wire:click="openModal(${id})" wire:key="model-tile-${id}">\n<div class="font-bold bg-gray-200 p-2 text-left">\n${name}\n</div>\n<img class="object-scale-down" src="${media}/${id}/${file}.png?v=17" alt="x"></button>`;
  const entry = (name: string, author: string): string => `<div class="flex flex-col rounded border">\n<div class="font-bold bg-gray-200 p-2">\n${name}\n</div>\n<div class="p-2">\n<span class="font-bold pr-2">Author:</span>${author}\n</div></div>`;
  const pages: Record<string, string> = {
    "omr/sets?page=1": `<table>${row(7, "9001-1", "Test &amp; Rig", "Technic &gt; Expert Builder", 1999)}${row(8, "300-1", "A House", "Town", 1978)}</table>`,
    "omr/sets?page=2": `<table>${row(9, "9002-1", "Second Rig", "Technic", 2001)}</table>`,
    "omr/sets?page=3": "<table></table>",
    "omr/sets/7": model(70, "9001-1", "Main Model") + model(71, "9001-1_Truck", "Truck") + entry("Main Model", "Ann Author [ann]") + entry("Truck", "Bo Builder"),
    "omr/sets/9": model(90, "9002-1", "Main Model") + entry("Main Model", "Ann Author [ann]"),
    "media/omr_models/70/9001-1.mpd": "0 FILE a.ldr\n",
    "media/omr_models/90/9002-1.mpd": "0 FILE b.ldr\n",
  };
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const path = String(input).slice("https://library.ldraw.org/".length);
    assert.ok(String(input).startsWith("https://library.ldraw.org/") && init?.headers === undefined, "no header names anybody");
    asked.push(path);
    const next = first[path]?.shift();
    if (next) return next();
    return path in pages ? new Response(pages[path]) : new Response("<html>", { status: 404 });
  }) as typeof globalThis.fetch;
  return { io: { fetch, sleep: async (ms: number) => void waits.push(ms) }, asked, waits };
}

test("sets are fetched one at a time, a 404 is noted, a 429 waits and a file that is there is not asked for", async (t) => {
  t.mock.method(console, "error", () => {});
  const dir = folder(t);
  const limited = site({ "omr/sets/9": [() => new Response("", { status: 429, headers: { "retry-after": "7" } })] });
  const got = await fetchSets(limited.io, dir);
  const truck = "https://library.ldraw.org/media/omr_models/71/9001-1_Truck.mpd";
  assert.deepEqual(got, { sets: 2, files: 2, fetched: 2, missing: [truck], stopped: null });
  assert.deepEqual(limited.asked, ["omr/sets?page=1", "omr/sets?page=2", "omr/sets?page=3", "omr/sets/7", "media/omr_models/70/9001-1.mpd", "media/omr_models/71/9001-1_Truck.mpd", "omr/sets/9", "omr/sets/9", "media/omr_models/90/9002-1.mpd"]);
  assert.deepEqual(limited.waits, [3000, 3000, 3000, 3000, 3000, 3000, 7000, 3000], "a pause between two requests, and the wait a 429 names");
  assert.deepEqual(readIndex(dir)!.sets, [
    { set: "9001-1", name: "Test & Rig", year: 1999, files: [{ file: "9001-1/9001-1.mpd", url: "https://library.ldraw.org/media/omr_models/70/9001-1.mpd", authors: ["Ann Author [ann]"] }] },
    { set: "9002-1", name: "Second Rig", year: 2001, files: [{ file: "9002-1/9002-1.mpd", url: "https://library.ldraw.org/media/omr_models/90/9002-1.mpd", authors: ["Ann Author [ann]"] }] },
  ]);
  assert.equal(readFileSync(join(dir, "9001-1/9001-1.mpd"), "utf8"), "0 FILE a.ldr\n");

  const again = site();
  assert.deepEqual([(await fetchSets(again.io, dir)).fetched, again.asked.filter((a) => /900[12]-1\.mpd$/.test(a))], [0, []]);

  // A server that stays down is asked three times; the run ends with its reason and keeps what the index named.
  const down = site({ "omr/sets/9": Array(3).fill(() => new Response("", { status: 503 })) });
  rmSync(join(dir, "9001-1"), { recursive: true });
  const stopped = await fetchSets(down.io, dir);
  assert.match(stopped.stopped!, /HTTP 503/);
  assert.equal(down.asked.filter((a) => a === "omr/sets/9").length, 3);
  assert.deepEqual(readIndex(dir)!.sets.map((s) => s.set), ["9001-1", "9002-1"]);
  assert.ok(existsSync(join(dir, "9001-1/9001-1.mpd")));

  const web = site({ "media/omr_models/70/9001-1.mpd": [() => new Response("<!DOCTYPE html>")] });
  rmSync(join(dir, "9001-1"), { recursive: true });
  const index = readIndex(dir)!.sets;
  assert.match((await fetchSets(web.io, dir)).stopped!, /not an LDraw file/);
  assert.ok(!existsSync(join(dir, "9001-1/9001-1.mpd")));
  assert.deepEqual(readIndex(dir)!.sets, index, "a set the run did not read to its end stays as the earlier index has it");

  const fresh = folder(t);
  const second = site({ "media/omr_models/71/9001-1_Truck.mpd": [() => new Response("<!DOCTYPE html>")] });
  await fetchSets(second.io, fresh);
  assert.deepEqual(readIndex(fresh)!.sets.map((s) => [s.set, s.files.length]), [["9001-1", 1]], "without an earlier entry the files it got are kept");
});
