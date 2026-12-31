import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkModule } from "../../engine/src/checks/run.ts";
import { toModelJson } from "../../engine/src/dsl/export.ts";
import type { Fault, Model } from "../../engine/src/dsl/model.ts";
import { lineOutside } from "../../engine/src/paths.ts";
import { mechanism } from "../../engine/src/sketch/mechanisms/define.ts";
import type { Range } from "../../engine/src/sketch/mechanisms/define.ts";
import { MECHANISMS, motor } from "../mechanisms/index.ts";
import { rect, Sketch } from "../../engine/src/sketch/sketch.ts";
import type { Look, Point, Ref } from "../../engine/src/sketch/sketch.ts";
import { Refusal } from "../../engine/src/sketch/units.ts";
import { NO_GEOMETRY } from "../../test/fixtures/workspace.ts";

const out = mkdtempSync(join(tmpdir(), "brickineer-mechanisms-"));
after(() => rmSync(out, { recursive: true, force: true }));

// What a sketch builds: its faults, and its parts and steps without the lines they were drawn from.
function built(draw: (s: Sketch) => void): { faults: Fault[]; model: unknown } {
  const s = new Sketch("model", { stepLimit: null });
  draw(s);
  s.step("last");
  const model: Model = s.build();
  return { faults: model.faults, model: JSON.parse(JSON.stringify(toModelJson(model), (key, value: unknown) => (key === "line" ? undefined : value))) };
}

// Values outside a range, each with what its refusal has to name.
function outside(range: Range): [value: unknown, named: (string | number)[]][] {
  switch (range.kind) {
    case "choice": return [["nothing of the kind", [...range.of]], [null, [...range.of]]];
    case "number": return [
      [range.to + 1, [range.to]], [range.from - 1, [range.from]], ["many", [range.from, range.to]],
      ...(range.whole ? [[range.from + 0.6, [range.from + 1]] as [unknown, number[]]] : []), ...(range.none === undefined ? [[null, [range.from, range.to]] as [unknown, number[]]] : []),
    ];
    case "text": return [[5, ["text"]], [null, ["text"]]];
    case "point": return [[1], [1, 2, 3, 4], "here", null, Array(range.of).fill("1")].map((value) => [value, [range.of === 2 ? "[x, z]" : "[x, y, z]"]]);
  }
}

test("an unknown option, a missing one and a value outside its range are refused by name with what there is", { skip: NO_GEOMETRY }, () => {
  for (const m of MECHANISMS) {
    const { name, options, sample: valid } = m.declaration;
    const refused = (call: unknown): Fault => {
      const { faults } = built((s) => m(s, call as Look));
      assert.equal(faults.length, 1, JSON.stringify([call, faults]));
      assert.equal(faults[0].label, name);
      return faults[0];
    };
    const unknown = refused({ ...valid, swich: "+x" });
    assert.equal(unknown.message, `${name} has no option swich`);
    assert.equal(unknown.fix, `It has ${[...Object.keys(options), "color", "label"].join(", ")}.`);
    for (const [key, { range, says, ...rest }] of Object.entries(options)) {
      if ("required" in rest) {
        const { [key]: _, ...without } = valid;
        for (const call of [without, { ...valid, [key]: undefined }]) assert.equal(refused(call).message, `${name} needs ${key}: ${says}`);
      }
      for (const [value, named] of outside(range)) {
        const { message, fix } = refused({ ...valid, [key]: value });
        assert.ok(message.startsWith(`${key} is ${JSON.stringify(value)}`), message);
        for (const n of named) assert.ok(fix.includes(String(n)), `${key} ${JSON.stringify(value)}: ${n} in ${fix}`);
      }
    }
    for (const none of [undefined, {}]) assert.match(refused(none).message, new RegExp(`^${name} needs `));
  }
});

interface HalfwayOptions extends Look {
  how: "throws" | "faults" | "places";
}

// A mechanism that closes a step with the caller's open parts in it, draws on and then refuses, by itself or by a call of its own that is refused, or does not.
const halfway = mechanism<HalfwayOptions, { top: Point; foot: Ref }>({
  name: "halfway", does: "stops halfway", options: { how: { range: { kind: "choice", of: ["throws", "faults", "places"] }, says: "how it ends", required: true } },
  ports: { top: "its top", foot: "its foot" }, cannot: "stand", classes: [], rests: [], sample: { how: "places" },
}, (s, { how }, label) => {
  const foot = s.brick("3001", [8, 8], 0, { label: `${label}-foot` });
  s.step("inside");
  s.layer(rect(8, 4, 2, 2), 0, { label: `${label}-layer` });
  const open = s.beam("32316", [0, 9, 0], "+x", { label: `${label}-beam` });
  if (how === "throws") throw new Refusal("it stops halfway", "Go on.");
  if (how === "faults") {
    s.on("2780", open.hole(77), "z", { label: `${label}-pin` });
    s.brick("nothing", [0, 0], 0);
  }
  return { top: [0, 9, 0], foot };
}, (point, part) => ({ top: point(), foot: part() }));

test("a refused mechanism leaves nothing behind, and what builds on its ports depends on it", { skip: NO_GEOMETRY }, () => {
  const before = (s: Sketch): void => {
    s.brick("3003", [0, 0], 0, { label: "first" });
    s.step("before");
    s.brick("3003", [2, 0], 0, { label: "open" });
    s.brick("nothing", [0, 0], 0, { label: "own" });
  };
  const rest = (s: Sketch): void => {
    s.brick("3003", [4, 0], 0, { label: "open" });
    s.layer(rect(0, 4, 4, 2), 0);
    s.brick("3003", [6, 0], 0, { label: "halfway-foot" });
  };
  const wanted = built((s) => {
    before(s);
    rest(s);
  });
  assert.equal(wanted.faults.length, 1, "the caller's own");
  const causes = {
    throws: ["it stops halfway", "Go on."],
    faults: ["halfway-beam: 32316 has no hole 77", /^Its hole row counts 0 to 4/],
  } as const;
  for (const how of ["throws", "faults"] as const) {
    let line: number | undefined;
    const { faults, model } = built((s) => {
      before(s);
      [line] = [lineOutside(new Error().stack, "engine/src"), halfway(s, { how })];
      rest(s);
    });
    assert.deepEqual(model, wanted.model, how);
    const own = faults.filter((f) => f.label !== "own");
    assert.deepEqual(own.map((f) => [f.label, f.line, f.message]), [["halfway", line, causes[how][0]]], how);
    assert.match(own[0].fix, new RegExp(causes[how][1]));
    assert.deepEqual(faults.filter((f) => f.label === "own").map((f) => f.message), wanted.faults.map((f) => f.message));
  }

  // The turns: a part the mechanism took a point of may still turn to join what is drawn beside it, also one of a submodel.
  const turned = (within: boolean, refused: boolean): unknown => built((s) => {
    const arm = new Sketch("arm");
    let beam = (within ? arm : s).part("32524", { hole0: [0, 0, 0] }, { label: "beam" });
    arm.on("2780", [0.5, 0, 0], "x");
    arm.step("arm");
    if (within) beam = s.place(arm, [0, 0, 0]).of(beam);
    else s.on("2780", [0.5, 0, 0], "x");
    if (refused) Sketch.whole(s, "taker", {}, () => {
      beam.hole(3);
      throw new Refusal("it stops halfway", "Go on.");
    }, () => undefined);
  }).model;
  for (const within of [false, true]) assert.deepEqual(turned(within, true), turned(within, false), within ? "of a submodel" : "of the sketch");

  // The labels: what comes after a refused one is named as if it had not been called.
  const named = (calls: HalfwayOptions[]): (string | undefined)[] => {
    const s = new Sketch("labels", { stepLimit: null });
    for (const call of calls) s.at([0, 0, 0], {}, () => halfway(s, call));
    s.step("last");
    return s.build().parts.map((p) => p.label);
  };
  const [places, throws]: HalfwayOptions[] = [{ how: "places" }, { how: "throws" }];
  assert.deepEqual(named([throws, places]), named([places]));
  assert.ok(named([places])[0] === "halfway-foot" && named([places, throws, { how: "places", label: "other" }]).includes("other-foot"));

  // What builds on its ports, also by a number made of one, and another mechanism.
  const { faults } = built((s) => {
    const { top, foot } = halfway(s, { how: "throws" });
    s.on("2780", top, "z", { label: "pin" });
    s.on("2780", [top[0] + 1, 0, 0], "z", { label: "beside" });
    s.on("2780", foot.hole(0), "z", { label: "in" });
    s.join([foot, s.beam("32316", [0, 20, 0], "+x", { label: "beam" })], { label: "both" });
    const { out, body, cable } = motor(s, { kind: "M", at: top, dir: "+z" });
    motor(s, { kind: "M", at: [0, top[1] + 2, 0], dir: "+z", label: "next" });
    s.on("3705", out.at, "z", { label: "shaft" });
    s.on("3705", cable!, "z", { label: "at-cable" });
    s.on("3705", body.hole(0), "z", { label: "at-body" });
  });
  const depends = (label: string, on: string): [string, string] => [label, `it depends on ${on}, which could not be placed`];
  assert.deepEqual(faults.map((f) => [f.label, f.message.replace(/(could not be placed): .*/, "$1")]), [
    ["halfway", "it stops halfway"], depends("pin", "halfway"), ["beside", "it depends on a part that could not be placed"], depends("in", "halfway"), depends("both", "halfway"),
    depends("motor", "halfway"), ["next", "it depends on a part that could not be placed"], depends("shaft", "motor"), depends("at-cable", "motor"), depends("at-body", "motor"),
  ]);

  // Of a refused mechanism with no part among its ports a number is known as lost too.
  const never = mechanism<Look, { top: Point }>({ name: "never", does: "refuses", options: {}, ports: { top: "its top" }, cannot: "stand", classes: [], rests: [], sample: {} }, () => {
    throw new Refusal("it never stands", "Leave it out.");
  }, (point) => ({ top: point() }));
  assert.deepEqual(built((s) => s.on("2780", [never(s, {}).top[0] + 1, 0, 0], "z", { label: "beside" })).faults.map((f) => f.message), ["it never stands", "it depends on a part that could not be placed: never"]);

  // In a frame that has no place it is left out with the rest, under one name.
  const lost = built((s) => s.at([NaN, 0, 0], {}, () => {
    s.brick("3003", [0, 0], 0, { label: "brick" });
    halfway(s, { how: "places" });
  }));
  assert.deepEqual(lost.faults.map((f) => /left out: (.*)$/.exec(f.message)?.[1]), ["brick, halfway"]);
});

test("every mechanism returns the ports it declares, no more and no fewer", { skip: NO_GEOMETRY }, () => {
  for (const m of MECHANISMS) {
    const { name, sample, ports } = m.declaration;
    const s = new Sketch("ports");
    for (const [what, call] of [["placed", sample], ["refused", {}]] as const) assert.deepEqual(Object.keys(m(s, call)).sort(), Object.keys(ports).sort(), `${name}, ${what}`);
  }
});

// The value a default's text gives, when it is one of the option's range and not words.
function valueOf(range: Range, text: string): string | number | undefined {
  if (range.kind === "choice") return range.of.find((v) => String(v) === text);
  return range.kind === "number" && /^-?[\d.]+$/.test(text) ? Number(text) : undefined;
}

test("an option left out builds what its default says", { skip: NO_GEOMETRY }, () => {
  for (const m of MECHANISMS) {
    const { name, options, sample } = m.declaration;
    let compared = 0;
    for (const [key, option] of Object.entries(options)) {
      if (!("default" in option)) continue;
      const value = valueOf(option.range, option.default);
      if (value === undefined) continue;
      const { [key]: _, ...without } = sample;
      const [left, given] = [without, { ...without, [key]: value }].map((call) => built((s) => m(s, call)));
      assert.deepEqual([left.faults, given.faults], [[], []], `${name} ${key}`);
      assert.deepEqual(left.model, given.model, `${name} without ${key} and with ${value}`);
      compared += 1;
    }
    assert.ok(compared > 0, name);
  }
});

test("a mechanism's parts carry the line of the model that called it", { skip: NO_GEOMETRY }, async () => {
  for (const m of MECHANISMS) {
    let line: number | undefined;
    const { models: [json] } = await checkModule("lines", { default: () => {
      const s = new Sketch("lines", { stepLimit: null });
      [line] = [lineOutside(new Error().stack, "engine/src"), m(s, m.declaration.sample)];
      s.step("last");
      return s.build();
    } }, { only: "inventory", out });
    assert.ok(line !== undefined && json!.parts.length > 3);
    assert.deepEqual([...new Set(json!.parts.map((p) => p.line))], [line], m.declaration.name);
  }
});
