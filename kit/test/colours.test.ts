import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { categoryOf } from "../parts/category.ts";
import { colourFrom, COLOURS, coloursOf, existsIn, lotColour, plainColour, usualColour } from "../looks/colours.ts";
import { COLOURS as COLOUR_TABLE } from "../../engine/src/catalog/ldraw.ts";
import { catalogPart, partLibrary } from "../../engine/src/catalog/load.ts";
import type { CatalogPart, Seen } from "../../engine/src/catalog/types.ts";
import { toModelJson } from "../../engine/src/dsl/export.ts";
import type { PartRecord } from "../../engine/src/dsl/export.ts";
import { toMpd } from "../../engine/src/dsl/ldraw-output.ts";
import type { Fault, Model } from "../../engine/src/dsl/model.ts";
import { hullDrive, hullFrames, receiverDeck } from "../modules/tracked-hull.ts";
import { WORKSPACE_ENV, workspacePaths } from "../../engine/src/paths.ts";
import { LANGUAGES } from "../../engine/src/settings.ts";
import type { Role, Scheme } from "../../engine/src/sketch/colour.ts";
import { battery, motor } from "../mechanisms/index.ts";
import { rect, Sketch } from "../../engine/src/sketch/sketch.ts";
import type { Look } from "../../engine/src/sketch/sketch.ts";
import { copyWorkspace, NO_GEOMETRY } from "../../test/fixtures/workspace.ts";

// The colours of LDraw's own table by code: the name in lower case with spaces, and whether it is transparent.
const ldrawColours = (): Map<number, { name: string; clear: boolean }> => new Map([...partLibrary().text(COLOUR_TABLE)!.matchAll(/^0 !COLOUR (\S+)\s+CODE\s+(\d+)(.*)$/gm)].map(([, name, code, rest]) => [Number(code), { name: name.toLowerCase().replaceAll("_", " "), clear: /\bALPHA\b/.test(rest) }]));

// BrickLink's numbers of common lots, with LDraw's code of the colour each counts as.
const CONFIRMED: Record<string, number> = { 1: 15, 2: 19, 3: 14, 4: 25, 5: 4, 7: 1, 9: 71, 86: 71, 10: 72, 85: 72, 11: 0, 63: 272, 69: 28, 115: 297, 156: 322 };

test("every colour of the table stands in LDraw's under its code, and no number twice", { skip: NO_GEOMETRY }, () => {
  const ldraw = ldrawColours();
  const other: Record<string, string> = { // LDraw's name where it is not ours
    clear: "trans clear", "transparent blue": "trans dark blue", "transparent black": "trans brown", "flat silver": "pearl silver", "dark purple": "medium lilac", "blue violet": "bright blue violet",
    "pearl sand blue": "metallic blue", "transparent black 2023": "trans black", "royal blue": "blue violet", "light purple": "bright reddish lilac", "rose pink": "light pink", "light orange": "spud orange",
    "satin white": "opal trans clear", "glitter clear": "glitter trans clear", "flat dark gold": "pearl yellow", umber: "umber brown", "transparent light bright green": "trans bright light green",
  };
  assert.equal(COLOURS.length, 135);
  for (const { code, name, clear } of COLOURS) assert.deepEqual(ldraw.get(code), { name: other[name.en] ?? name.en.replace(/^satin transparent /, "opal trans ").replace(/^(glitter )?transparent /, "$1trans "), clear: clear === true }, name.en);
  for (const own of [COLOURS.map((c) => c.code), COLOURS.map((c) => c.bricklink), COLOURS.map((c) => c.name.en), COLOURS.map((c) => c.name.de)]) assert.equal(new Set<unknown>(own).size, COLOURS.length);
  assert.deepEqual(COLOURS.filter((c) => plainColour(c.code) !== c.code).map((c) => [c.name.en, plainColour(c.code)]), [
    ["flat silver", 71], ["light grey", 71], ["dark grey", 72], ["metallic silver", 71], ["pearl dark grey", 72], ["chrome silver", 71], ["very light grey", 71],
  ], "the finishes and the old greys that count as another colour in what sets show");
  for (const [bricklink, code] of Object.entries(CONFIRMED)) assert.equal(lotColour(bricklink)?.code, code, bricklink);
  assert.deepEqual([colourFrom.code(4)?.name.en, colourFrom.code(179)?.name.en, colourFrom.bricklink("95")?.code, colourFrom.code(9999), colourFrom.code(315), colourFrom.bricklink("0"), colourFrom.bricklink("")], ["red", "flat silver", 179, null, null, null, null]);
});

test("an old grey is a colour of its own, and its lots count as the new grey", () => {
  assert.deepEqual(["9", "10"].map((id) => [colourFrom.bricklink(id)?.code, lotColour(id)?.code]), [[7, 71], [8, 72]]);
  assert.deepEqual(["5", "999"].map((id) => lotColour(id)?.name.en ?? null), ["red", null]);
});

// A part of the catalog as sets show it.
const shown = (id: string, seen: Partial<Seen>): CatalogPart => {
  const part = catalogPart(id);
  return { ...part, verification: { ...part.verification, seen: { ...part.verification.seen!, ...seen } } };
};

test("a pin has the colour most sets give it, and a beam none", () => {
  assert.deepEqual(["2780", "6558", "32073"].map((id) => usualColour(catalogPart(id))), [0, 1, 71]);
  const half = { sets: 10, colours: [[4, 5], [0, 4]] } satisfies Partial<Seen>;
  assert.equal(usualColour(shown("2780", half)), 4, "half of the sets are enough");
  assert.equal(usualColour(shown("2780", { ...half, sets: 11 })), null);
  for (const id of ["32316", "15458", "3001", "3020", "32173"]) assert.equal(usualColour(shown(id, half)), null, `${id} ${catalogPart(id).name}`);
  assert.equal(usualColour(shown("2780", { colours: undefined })), null, "a snapshot that does not say");
});

test("a part four sets use has no usual colour", () => {
  assert.deepEqual([4, 5].map((sets) => usualColour(shown("2780", { sets, colours: [[0, sets]] }))), [null, 0]);
});

test("a part exists in the colours its source lists, and what sets alone show rules none out", () => {
  const [pin, axle, brick] = ["2780", "32073", "3001"].map(catalogPart);
  assert.deepEqual([0, 71, 256].map((colour) => existsIn(pin, colour)), [true, false, false], "sets show the pin in light bluish grey, and rubber black is a colour of its own");
  assert.deepEqual([14, 179, 4].map((colour) => existsIn(axle, colour)), [true, true, null], "silver counts as the grey it is seen as");
  assert.equal(existsIn(brick, 14), null);
  assert.deepEqual([pin, axle, brick].map(coloursOf), [{ source: "Rebrickable", in: [[0, 40]] }, { source: null, in: [[71, 85], [14, 34], [0, 9], [5, 1]] }, null]);
  assert.equal(coloursOf(shown("32073", { colours: [] })), null, "sets that show it in none");
});

const DOZER: Scheme = { body: 14, frame: 72, accent: 4 };

// The colour of every part whose label begins with one, and whether it is wanted in it.
const painted = (parts: PartRecord[], label: string): [number, boolean][] => {
  const own = parts.filter((p) => p.label === label || p.label?.startsWith(`${label}[`));
  assert.ok(own.length > 0, label);
  return [...new Set(own.map((p) => JSON.stringify([p.color, p.own === true])))].map((t) => JSON.parse(t) as [number, boolean]);
};

test("a part has the colour of its role, a pin its usual one, and the rest the frame's", { skip: NO_GEOMETRY }, () => {
  const side = new Sketch("side");
  side.brick("3001", [0, 0], 0, { color: "body", label: "cheek" });
  side.brick("3001", [0, 0], 3, { label: "wall" });
  side.layer(rect(0, 0, 4, 2), 6, { kind: "plate", color: "accent", label: "lid" });
  side.step("Side");
  const s = new Sketch("dozer", { scheme: DOZER });
  const looks: [label: string, said: number | Role | undefined, color: number, own: boolean][] = [
    ["number", 25, 25, true], ["frame's number", 72, 72, true], ["body", "body", 14, true], ["accent", "accent", 4, true], ["frame", "frame", 72, false], ["nothing", undefined, 72, false],
  ];
  looks.forEach(([label, color], n) => s.brick("3001", [0, 3 * n], 0, { color, label }));
  s.on("2780", [20, 1, 0], "z", { label: "pin" });
  s.on("2780", [20, 1, 3], "z", { color: "accent", label: "red pin" });
  s.on("32073", [20, 3, 0], "z", { label: "axle" });
  s.on("4019", [20, 5, 0], "z", { label: "gear" });
  s.layer(rect(6, 0, 6, 4), 0, { color: "body", label: "wall" });
  s.layer(rect(6, 6, 6, 4), 0, { label: "floor" });
  for (const [z, color, label] of [[0, undefined, "tie"], [4, "accent", "red tie"]] as const) s.join([s.beam("32316", [30, 1, z], "+x"), s.beam("32316", [30, 1, z + 1], "+x")], { color, label });
  for (const [z, color, label] of [[0, undefined, "chain"], [4, "body", "body chain"]] as const) s.chain(s.on("x187", [40, 5, z], "z", { up: "+y" }), s.on("x187", [48, 5, z], "z", { up: "+y" }), { color, label });
  s.tread([60, 2, 0], [75, 2, 0], { label: "tread" });
  s.string([[0, 9, 0], [0, 12, 0]]);
  s.string([[1, 9, 0], [1, 12, 0]], { color: "accent" });
  s.place(side, [0, 0, 30]);
  s.place(side, [20, 0, 30], { mirror: "x" });
  s.step("All of it");
  const model = s.build();
  assert.deepEqual(model.faults.filter((f) => !f.note), []);
  const json = toModelJson(model);
  assert.deepEqual(json.scheme, DOZER);
  for (const [label, , color, own] of looks) assert.deepEqual(painted(json.parts, label), [[color, own]], label);
  const others: Record<string, [number, boolean]> = {
    pin: [0, false], "red pin": [4, true], axle: [71, false], gear: [72, false], floor: [72, false], tie: [0, false], "red tie": [4, true], chain: [0, false], "body chain": [14, true], tread: [0, false],
  };
  for (const [label, look] of Object.entries(others)) assert.deepEqual(painted(json.parts, label), [look], label);
  assert.deepEqual(json.strands.map((t) => t.color), [0, 4]);
  // The two halves of the mirrored pair.
  assert.equal(new Set(json.parts.filter((p) => p.label === "cheek").map((p) => p.id.split("/")[0])).size, 2);
  assert.deepEqual(painted(json.parts, "cheek"), [[14, true]]);
  assert.deepEqual(painted(json.parts, "lid"), [[4, true]]);
  assert.deepEqual(painted(json.parts, "wall").sort(), [[14, true], [72, false]], "the layer of the model and the brick of the sides");
  assert.doesNotMatch(toMpd(model), /scheme|own|body/);
});

// A model of one brick for each look.
const built = (scheme: Scheme | undefined, ...looks: Look[]): { faults: Fault[]; model: Model } => {
  const s = new Sketch("dozer", { scheme });
  looks.forEach((look, n) => s.brick("3001", [0, 3 * n], 0, look));
  s.step("Bricks");
  const model = s.build();
  return { faults: model.faults, model };
};

test("without a scheme a colour LDraw lacks is refused with its part and line, and with one a colour the kit's table lacks", { skip: NO_GEOMETRY }, () => {
  const advice = "take LDraw's code of a colour, such as those `brickineer lookup colours` names.";
  const lacking: [label: string, code: number][] = [["none", 9999], ["no number", NaN], ["half", 4.5], ["below", -1]];
  const pearlWhite = 183; // LDraw's, and none of the kit's table
  assert.equal(colourFrom.code(pearlWhite), null);
  for (const [scheme, usual, refused, says, fix] of [
    [undefined, 71, lacking, (code: number) => `LDraw has no colour ${code}`, `Leave the colour out or ${advice}`],
    [DOZER, 72, [...lacking, ["pearl white", pearlWhite]], (code: number) => `colour ${code} is none of the table, so no list could name it`, `Leave the colour out, give a role, or ${advice}`],
  ] as [Scheme | undefined, number, typeof lacking, (code: number) => string, string][]) {
    const { faults, model } = built(scheme, ...lacking.map(([label, color]) => ({ label, color })), { color: pearlWhite, label: "pearl white" }, { color: 0 });
    assert.deepEqual(faults.map((f) => [f.label, f.message, f.fix]), refused.map(([label, code]) => [label, says(code), fix]));
    assert.ok(faults.every((f) => typeof f.line === "number"));
    assert.deepEqual(model.parts.map((p) => p.color), [usual, usual, usual, usual, scheme ? usual : pearlWhite, 0]);
  }
  const s = new Sketch("string");
  s.string([[0, 9, 0], [0, 12, 0]], { color: 9999 });
  s.step("String");
  assert.deepEqual(s.build().faults.map((f) => [f.label, f.message]), [["string", "LDraw has no colour 9999"]]);
});

test("without LDraw's files a model without a scheme is built, and only a colour that is no whole number of 0 or more is refused", () => {
  const env = process.env[WORKSPACE_ENV];
  const dir = mkdtempSync(join(tmpdir(), "brickineer-colours-"));
  try {
    copyWorkspace(dir);
    const { catalogJson } = workspacePaths(dir);
    writeFileSync(catalogJson, JSON.stringify({ ...JSON.parse(readFileSync(catalogJson, "utf8")), snapshot: { version: 999_999, createdAt: "" } }));
    process.env[WORKSPACE_ENV] = dir;
    const { faults, model } = built(undefined, { color: 14 }, { color: 9999 }, { color: 4.5 }, { color: -1 }, { color: NaN });
    assert.deepEqual(faults.map((f) => f.message), ["LDraw has no colour 4.5", "LDraw has no colour -1", "LDraw has no colour NaN"]);
    assert.deepEqual(model.parts.map((p) => p.color), [14, 9999, 71, 71, 71]);
  } finally {
    process.env[WORKSPACE_ENV] = env;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a role without a scheme, a scheme in a submodel and an old grey with one are faults", { skip: NO_GEOMETRY }, () => {
  const role = built(undefined, { color: "body", label: "hood" }, { color: 7 }, { color: 14 });
  assert.deepEqual(role.faults.map((f) => [f.label, f.message]), [["hood", "it has the role body, and its model states no scheme"]]);
  assert.match(role.faults[0].fix, /`scheme` on the model's sketch/);
  assert.equal(typeof role.faults[0].line, "number");
  assert.deepEqual(role.model.parts.map((p) => p.color), [71, 7, 14], "an old grey is no fault without a scheme");
  assert.ok(!("scheme" in toModelJson(role.model)) && toModelJson(role.model).parts.every((p) => !("own" in p)));

  const number = built(DOZER, { color: 7, label: "old grey" }, { color: 71 }, { color: 330 });
  assert.deepEqual(number.faults.map((f) => [f.label, f.message, f.fix]), [
    ["old grey", "colour 7 is light grey, which the stock counts as light bluish grey", "Take 71."],
  ]);
  assert.deepEqual(number.model.parts.map((p) => p.color), [72, 71, 330]);
  assert.deepEqual(built(DOZER, { color: "hood" as Role }).faults.map((f) => f.message), ['"hood" is no role']);

  // What one line draws is one fault, whether a layer, pins or a string.
  const s = new Sketch("many");
  for (const n of [0, 1, 2]) s.brick("3001", [0, 3 * n], 0, { color: "accent", label: "lamp" });
  s.layer(rect(6, 0, 8, 8), 0, { color: "body", label: "wall" });
  s.string([[0, 9, 0], [0, 12, 0]], { color: "frame" });
  s.step("Many");
  const many = s.build().faults;
  assert.deepEqual(many.map((f) => f.label), ["lamp", "wall", "string"]);
  assert.equal(many[0].message, "it has the role accent, and its model states no scheme (and 2 more of this line)");

  const { accent: _, ...two } = DOZER;
  for (const [scheme, named] of [
    [{ ...DOZER, body: 9999 }, "the body colour 9999, which is none of the table"], [{ ...DOZER, body: 7 }, "the body colour 7, which is light grey, which the stock counts as light bluish grey"], [two as Scheme, "no accent colour"],
  ] as const) {
    const { faults } = built(scheme, { color: "body" }, { color: "accent" });
    assert.equal(faults.length, 1, named);
    assert.ok(faults[0].message.includes(named), faults[0].message);
    assert.equal(faults[0].fix, "Give body, frame and accent one LDraw code each, such as those `brickineer lookup colours` names.");
  }
  assert.deepEqual(built({ ...DOZER, body: 330 }, { color: "body" }).faults, []);

  const blade = new Sketch("blade", { scheme: DOZER });
  blade.brick("3001", [0, 0], 0);
  blade.step("Blade");
  for (const scheme of [undefined, DOZER]) {
    const whole = new Sketch("dozer", { scheme });
    whole.place(blade, [0, 0, 0]);
    whole.step("Whole");
    const { faults, instances } = whole.build();
    assert.deepEqual(faults.map((f) => [f.message, f.fix]), [["blade states a scheme of its own", "State the scheme on the model's sketch alone."]]);
    assert.equal(instances.length, 0);
  }
});

test("what the toolkit draws itself takes the colours of a scheme", { skip: NO_GEOMETRY }, () => {
  const scheme: Scheme = { body: 27, frame: 19, accent: 25 }; // none that the toolkit's own code names
  const NAMES = /\b(black|white|gr[ae]y|red|yellow|blue|green|tan|(schwarz|weiss|grau|rot|gelb|blau|grün)(e[mnrs]?)?)\b/i;
  const texts = (m: Model): string[] => [...m.steps.map((t) => t.text), ...m.instances.flatMap((i) => texts(i.model))];
  const places = (m: Model): unknown[] => m.flat().map((p) => [p.part.id, p.rotation, p.position, p.label]);
  const both = (draw: (s: Sketch) => void): [plain: Model, schemed: Model] => {
    const [plain, schemed] = [undefined, scheme].map((given) => {
      const s = new Sketch("own", { scheme: given, stepLimit: null });
      draw(s);
      const model = s.build();
      assert.deepEqual(model.faults, []);
      return model;
    });
    assert.deepEqual(places(schemed), places(plain));
    return [plain, schemed];
  };
  const byScheme = (m: Model): void => {
    for (const { part, color, own, label } of m.flat()) {
      assert.equal(own, undefined, `${part.id} ${label}`);
      const strand = ["3711", "57518"].includes(part.id);
      assert.equal(color, strand ? 0 : usualColour(part) ?? scheme.frame, `${part.id} ${label}`);
      if (["bricks", "plates"].includes(categoryOf(part.name))) assert.equal(color, scheme.frame, part.id);
    }
  };
  for (const language of LANGUAGES) {
    const [plain, schemed] = both((s) => {
      hullFrames(s, language);
      hullDrive(s, language);
      receiverDeck(s, language, [-6, -2], 270, "Receiver");
    });
    byScheme(schemed);
    assert.deepEqual(new Set(plain.flat().map((p) => p.color)), new Set([0, 1, 4, 14, 71, 72]));
    const changed = new Set(texts(plain).filter((t) => !texts(schemed).includes(t)));
    assert.equal(changed.size, 6, [...changed].join("\n"));
    for (const t of changed) assert.match(t, NAMES);
    assert.deepEqual(texts(schemed).filter((t) => NAMES.test(t)), []);
    assert.equal(texts(schemed).length, texts(plain).length);
  }
  const pinsOf = (m: Model): [number, boolean][] => [...new Set(m.parts.filter((p) => p.label?.endsWith("-pin") || p.label?.includes("-pin#")).map((p) => JSON.stringify([p.part.id, p.color, p.own === true])))].map((t) => (JSON.parse(t) as [string, number, boolean]).slice(1) as [number, boolean]);
  const [plainBox, box] = both((s) => {
    battery(s, { at: [0.5, 0] });
    s.step("Box");
  });
  byScheme(box);
  assert.deepEqual(pinsOf(plainBox), [[7, false]]);
  for (const [pins, without, withOne] of [[undefined, [0, false], [usualColour(catalogPart("2780")), false]], [4, [4, false], [4, true]]] as const) {
    const [plain, schemed] = both((s) => {
      motor(s, { kind: "L", at: [0, 3.9, 0], dir: "+z", ...(pins === undefined ? {} : { pins }) });
      s.step("Motor");
    });
    assert.deepEqual([pinsOf(plain), pinsOf(schemed)], [[without], [withOne]]);
    if (pins === undefined) byScheme(schemed);
  }
});
