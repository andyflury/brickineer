// What a designer's turn may not have changed of a model with a body.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { linkApp } from "../../engine/src/doctor.ts";
import { getPart } from "../../engine/src/catalog/load.ts";
import { partLimits } from "../../engine/src/checks/inventory.ts";
import { runChecks } from "../../engine/src/checks/run.ts";
import { compareTurn } from "../../engine/src/checks/turns.ts";
import type { Built, Turn } from "../../engine/src/checks/turns.ts";
import { toModelJson } from "../../engine/src/dsl/export.ts";
import type { Model } from "../../engine/src/dsl/model.ts";
import { APP, WORKSPACE_ENV } from "../../engine/src/paths.ts";
import { rect, Sketch } from "../../engine/src/sketch/sketch.ts";
import type { SketchOptions } from "../../engine/src/sketch/sketch.ts";
import { covered, SCHEME } from "../../test/fixtures/rigs/covered.ts";
import type { Covered } from "../../test/fixtures/rigs/covered.ts";
import { copyWorkspace, NO_GEOMETRY } from "../../test/fixtures/workspace.ts";

const skip = NO_GEOMETRY;
const UP = 45; // degrees the arm stands turned in the pose

// The fixture as it is built, and in its pose.
const builds = (options: Covered = {}, pose: Covered = options): Built[] => [{ pose: null, whole: covered(options) }, { pose: "up", whole: covered({ ...pose, arm: UP }) }];
const differs = (before: Built[], after: Built[], turn: Turn): string[] => compareTurn(before, after, turn).differs;
const errors = (m: Model): string[] => runChecks(toModelJson(m)).checks.flatMap((c) => c.findings.filter((f) => f.severity === "error").map((f) => f.code));

// Each of the lines names what its pattern says, and there are no others.
function named(lines: string[], ...patterns: RegExp[]): void {
  assert.equal(lines.length, patterns.length, lines.join("\n"));
  patterns.forEach((p, i) => assert.match(lines[i], p));
}

const [NONE, ALL] = skip ? [[], []] : [builds({ covers: "none" }), builds()];

test("the body designer's turn may change no part and no movement of the frame", { skip }, () => {
  assert.deepEqual(errors(ALL[0].whole), []);
  assert.deepEqual(compareTurn(NONE, ALL, "body"), { differs: [], says: [] });
  assert.deepEqual(differs(ALL, builds({ covers: "roof moved" }), "body"), [], "a cover may go elsewhere");

  const turn = (options: Covered): string[] => {
    assert.deepEqual(differs(NONE, builds({}, options), "body").filter((l) => !l.startsWith("pose up: ")), [], "a difference of the pose is told as one");
    return differs(NONE, [{ pose: null, whole: covered(options) }, ALL[1]], "body");
  };
  const deck = (x: number): string => `deck:\\d+ \\(3020\\) at \\(${x}, 2\\.4, 0\\)`;
  named(turn({ frame: "deck gone" }), new RegExp(`^frame parts gone, moved or turned \\(1\\): ${deck(6)}$`));
  named(turn({ frame: "deck moved" }), new RegExp(`^frame parts gone, moved or turned \\(1\\): ${deck(6)}$`), new RegExp(`^frame parts new, moved or turned \\(1\\): ${deck(5)}$`));
  for (const frame of ["deck gone", "deck moved"] as const) assert.deepEqual(errors(covered({ frame })), [], "the check passes it");
  named(turn({ frame: "deck painted" }), /^frame parts in another colour or role \(1\): deck/);
  named(turn({ frame: "gears exchanged" }), /^frame parts gone, moved or turned \(2\): pinion.* \(3647\).*wheel.* \(x187\)/, /^frame parts new, moved or turned \(2\): pinion.* \(x187\).*wheel.* \(3647\)/);
  for (const [frame, part] of [["no stop", "tie"], ["no function", "motor"]] as const) named(turn({ frame }), new RegExp(`^frame parts with another extension, bend, end stop, function, role or guide \\(1\\): ${part}:`));

  named(turn({ lock: true }), /^movements the covers take away or hold otherwise: pinion.* with 2 more, driven by motor/, /^movements only with the covers: wheel.* with 1 more, friction$/, /^motor:\d+ \(58120c01\) "Swing", lock: free without the covers, locked with them$/);
  named(turn({ covers: "axle in the way" }), /^covers hit on the way \(\d\): .*(arm:\d+ \(32271\) and axle:|axle:\d+ \(3705\) and arm:)/);
});

test("a cover that holds up what falls back on a cam is named", { skip }, () => {
  // A rod on the crest of a cam, and a bush on it 10 LDU over the rod's guide.
  const lifted = (collar: boolean): Built[] => {
    const s = new Sketch("lifted", { scheme: SCHEME, buy: true, stepLimit: null });
    const base = s.beam("32525", [-3, 0, -1], "+x", { axis: "z" });
    for (const [x, side] of [[1, "+z"], [3, "-z"]] as const) s.join([base, s.beam("32526", [x, 4, 0], "-y", { axis: "z", up: side })]);
    s.on("3706", [0, 0, 1.5], "z");
    s.part("6575", { axlehole1: [0, 0, 3] }, { axis: "z", up: "-y", label: "cam" });
    s.beam("6632", [0, 0, 3.75], "-y", { axis: "z", function: "Turn" });
    s.part("64179", { hole8: [1, 4, 1], hole12: [3, 4, 1] }, { axis: "z", label: "guide" });
    for (const x of [1, 3]) s.on("2780", [x, 4, 0.5], "z");
    s.on("3706", [0, 4.925, 3], "y", { label: "rod" });
    if (collar) s.cover(() => s.on("3713", [0, 5.5, 3], "y", { label: "collar" }));
    s.step("Lifted");
    return [{ pose: null, whole: s.build() }];
  };
  assert.deepEqual(errors(lifted(true)[0].whole).filter((c) => c.startsWith("sweep")), []);
  named(differs(lifted(false), lifted(true), "body"), /^covers hit on the way \(1\): collar:\d+ \(3713\) and guide:\d+ \(64179\)$/);
});

test("a string and a guide of the frame that differ are named", { skip }, () => {
  const rail = (guided: boolean, end: number, cover = false): Built[] => {
    const s = new Sketch("rail", { scheme: SCHEME, buy: true });
    const floor = s.brick("3001", [0, 0], 0);
    s.part("87761", { hole0: [0, 3, 0], hole1: [6, 3, 0] }, { up: "+y", label: "rack", ...(guided ? { guide: { by: floor, along: "+x" } } : {}) });
    const cord = (): unknown => s.string([[0, 9, 0], [0, end, 0]], { label: "cord" });
    if (cover) s.cover(cord);
    else cord();
    s.step("Rail");
    return [{ pose: null, whole: s.build() }];
  };
  assert.deepEqual(differs(rail(true, 12), rail(true, 12), "body"), []);
  named(differs(rail(true, 12), rail(false, 12), "body"), /^frame parts with another .* guide \(1\): rack/);
  named(differs(rail(true, 12), rail(true, 13), "body"), /^strings of the frame gone, new, run otherwise or in another colour \(1\)$/);
  named(differs(rail(true, 12, true), rail(true, 13, true), "frame"), /^strings of the covers gone, new/);
});

test("a pawl of the frame that is one no more, holds the other way or holds another gear is named, and so is a winch that goes the other way", { skip }, () => {
  const winch = (free: "+z" | "-z" | null, on = 0): Built[] => {
    const s = new Sketch("winch", { scheme: SCHEME, buy: true });
    s.beam("41239", [-6, 0, 0], "+x", { axis: "z" });
    s.on("3707", [0, 0, 1], "z");
    const gears = [1, 3].map((z) => s.on("32269", [0, 0, z], "z"));
    s.beam("41677", [0, 0, -1.25], "+y", { axis: "z", label: "handle", function: "Winch" });
    s.on("3707", [1.5, 0, 2], "z", { label: "pawl", ...(free ? { works: { as: "pawl", on: gears[on], free } } : {}) });
    s.step("Winch");
    return [{ pose: null, whole: s.build() }];
  };
  assert.deepEqual(differs(winch("+z"), winch("+z"), "body"), []);
  const restated = /^frame parts with another extension, bend, end stop, function, role or guide \(1\): pawl/;
  for (const other of [winch(null), winch("-z"), winch("+z", 1)]) named(differs(winch("+z"), other, "body"), restated);
  const told = (after: Built[]): string[] => differs(winch("+z"), after, "frame").filter((l) => l.startsWith("Winch: "));
  assert.deepEqual([told(winch(null)), told(winch("-z"))], [["Winch: travel was no end ccw from the front, held the other and is no end"], ["Winch: travel was no end ccw from the front, held the other and is no end cw from the front, held the other"]]);
});

// A model of one step, in its default build alone.
const drawn = (draw: (s: Sketch) => void, options: SketchOptions = {}): Built[] => {
  const s = new Sketch("drawn", { scheme: SCHEME, stepLimit: null, ...options });
  draw(s);
  s.step("All");
  return [{ pose: null, whole: s.build() }];
};

test("a frame part turned on the spot, a string in another colour or to another part and a guide by another part or along another line are named", () => {
  const turned = (front: "+x" | "+y"): Built[] => drawn((s) => s.part("32524", { hole3: [0, 0, 0] }, { axis: "+z", front }));
  named(differs(turned("+y"), turned("+x"), "body"), /^frame parts gone, moved or turned \(1\): 32524/, /^frame parts new, moved or turned \(1\): 32524/);

  const cord = (to: 0 | 1, color: number): Built[] => drawn((s) => {
    const beams = [0, 3].map((z) => s.beam("32524", [0, 0, z], "+x", { axis: "z" }));
    s.string([[0, 6, 0], [0, 9, 0]], { to: beams[to], color });
  });
  for (const other of [cord(0, 14), cord(1, 4)]) named(differs(cord(0, 4), other, "body"), /^strings of the frame gone, new, run otherwise or in another colour \(1\)$/);

  const guided = (by: 0 | 1, along: "+x" | "+y"): Built[] => drawn((s) => {
    const floors = [0, 10].map((x) => s.brick("3001", [x, 0], 0));
    s.part("87761", { hole0: [0, 3, 0], hole1: [6, 3, 0] }, { up: "+y", label: "rack", guide: { by: floors[by], along } });
  });
  for (const other of [guided(1, "+x"), guided(0, "+y")]) named(differs(guided(0, "+x"), other, "body"), /^frame parts with another .* guide \(1\): rack/);
});

test("a belt of the frame exchanged for another is told", { skip }, () => {
  const belted = (of: string, options: { crossed?: boolean; color?: number } = {}, cover = false): Built[] => drawn((s) => {
    const [a, b] = [0, 3].map((x) => s.on("4185", [x, 0, 0], "z"));
    const run = (): unknown => s.string([[a, "axlehole0"]], { to: b, of, ...options });
    if (cover) s.cover(run);
    else run();
  });
  assert.deepEqual(differs(belted("x90"), belted("x90"), "body"), []);
  // Also where the other runs on the very same line, which these two miss by the thickness of their bands.
  const same = belted("x90");
  same[0].whole.strands[0].part = "x71";
  named(differs(belted("x90"), same, "body"), /^strings of the frame gone/);
  for (const other of [belted("x71"), belted("x90", { crossed: true }), belted("x90", { color: 14 })]) named(differs(belted("x90"), other, "body"), /^strings of the frame gone, new, run otherwise or in another colour \(1\)$/);
  // Black is what it has without a word, and is its own once it is said.
  named(differs(belted("x90"), belted("x90", { color: 0 }), "body"), /^strings of the frame gone/);
  assert.match(differs(belted("x90", {}, true), belted("x71", {}, true), "frame")[0], /^strings of the covers gone/);
});

test("a fault of the build without covers is named after the mechanism designer's turn", { skip }, () => {
  const floor = (bad: boolean): Built[] => drawn((s) => {
    s.brick("3001", [0, 0], 0);
    if (bad) s.part("71709", {}, { label: "bad" });
  });
  named(differs(floor(false), floor(true), "frame"), /^errors without covers \(1\): .*bad.*connector points/);
});

test("a colour that became the part's own and what is stated of a cover are named", { skip }, () => {
  const painted = (color: number | undefined, cover: boolean): Built[] => drawn((s) => {
    s.brick("3001", [0, 0], 0);
    const deck = (): unknown => s.brick("3020", [0, 0], 3, { label: "deck", color });
    if (cover) s.cover(deck);
    else deck();
  });
  named(differs(painted(undefined, false), painted(72, false), "body"), /^frame parts in another colour or role \(1\): deck/);
  named(differs(painted(undefined, true), painted(72, true), "frame"), /^covers in another colour or role \(1\): deck/);
  const stating = (states: { stop?: boolean; function?: string }): Built[] => drawn((s) => {
    s.brick("3001", [0, 0], 0);
    s.cover(() => s.brick("3020", [0, 0], 3, { label: "hood", ...states }));
  });
  for (const states of [{ stop: true }, { function: "Open" }]) named(differs(stating({}), stating(states), "frame"), /^covers with another extension, bend, end stop, function, role or guide \(1\): hood/);
});

test("a cover's layer and strut laid of other pieces fill the same cells and reach the same ends after the mechanism designer's turn, and a changed one is named", { skip }, () => {
  interface Hut { extra?: boolean; walls?: number; color?: "body" | "accent"; label?: string; high?: number; axis?: "z" | "y"; framed?: boolean; cap?: "brick" | "plate" }
  const longest = partLimits()(getPart("32525")).limit; // of the shortest beam that reaches 10 holes
  const hut = ({ extra = false, walls = 16, color = "body", label = "side", high = 12, axis = "z", framed = false, cap = "plate" }: Hut): Built[] => {
    const wing = new Sketch("wing");
    wing.strut([0, 0, 0], [10, 0, 0], { label: "wing beam" });
    wing.step("Wing");
    return drawn((s) => {
      s.layer(rect(0, 0, 16, 8), 0, { kind: "plate", label: "floor" });
      if (extra) {
        s.layer(rect(0, 4, 16, 2), 1, { layers: 4, label: "side" });
        for (let n = 0; n < longest; n += 1) s.beam("32525", [0, 30, n], "+x", { axis: "z", label: "taken" });
      }
      const wall = (): void => s.layer(rect(0, 0, walls, 2), 1, { layers: 4, label, color });
      if (framed) wall();
      s.cover(() => {
        if (!framed) wall();
        s.layer(rect(0, 0, 16, 2), 13, { kind: cap, label: "cap" });
        const beam = s.strut([0, high, 0], [10, high, 0], { label: "ridge", axis });
        s.string([[0, 20, 0], [0, 21, 0]], { to: beam });
        s.place(wing, [0, 15, 0], { mirror: "x" });
      });
    });
  };
  const ids = ([{ whole }]: Built[], label: string): string[] => whole.flat().filter((p) => p.label?.startsWith(label) && p.cover).map((p) => p.part.id);
  const [before, after] = [hut({}), hut({ extra: true })];
  for (const label of ["side", "ridge", "wing beam"]) assert.notDeepEqual(ids(before, label), ids(after, label), `${label} is of other parts`);
  const lines = (options: Hut): string[] => differs(before, hut({ extra: true, ...options }), "frame").filter((l) => !l.startsWith("errors without covers"));
  const { says } = compareTurn(before, after, "frame");
  assert.deepEqual(lines({}), []);
  assert.match(says[0], /^covers laid of other pieces or beams, where they were \(\d+\): .*side/);
  const framed = hut({ framed: true });
  const covering = compareTurn(framed, after, "frame");
  assert.deepEqual(covering.differs.filter((l) => !l.startsWith("errors")), [], "a layer of the frame that is a cover now");
  assert.ok(covering.says.includes(`frame parts that are covers now (${framed[0].whole.flat().filter((p) => p.label?.startsWith("side")).length})`), covering.says.join("\n"));

  const [gone, fresh] = [/^covers gone, moved or turned \(\d+\): /, /^covers new, moved or turned \(\d+\): /].map((r) => r.source);
  for (const [options, what] of [[{ walls: 15 }, "side"], [{ color: "accent" }, "side"], [{ label: "front" }, "(?:side|front)"], [{ cap: "brick" }, "cap"], [{ high: 13 }, "ridge"], [{ axis: "y" }, "ridge"]] as const) {
    const [first, second] = lines(options);
    assert.match(first ?? "", new RegExp(`${gone}${what}`), JSON.stringify(options));
    if (!("walls" in options)) assert.match(second ?? "", new RegExp(`${fresh}${what}`), JSON.stringify(options));
  }
  // The body designer's turn compares the frame's pieces themselves.
  assert.match(differs(framed, hut({ framed: true, extra: true }), "body").join("\n"), /^frame parts gone, moved or turned \(\d+\): side/m);
});

test("covers that hang on the frame by one pin or weigh more than what bears them change no movement", { skip }, () => {
  const turn = (draw: (s: Sketch, cover: (of: () => void) => void) => void): string[] => {
    const [before, after] = [false, true].map((covers): Built[] => {
      const s = new Sketch("arm", { scheme: SCHEME, buy: true, stepLimit: null });
      draw(s, (of) => covers && s.cover(of));
      s.step("Arm");
      return [{ pose: null, whole: s.build() }];
    });
    assert.ok(after[0].whole.bare);
    return differs(before, after, "body");
  };
  // A flap turns with the pin of the frame it hangs on, drawn before the frame or after it.
  for (const first of [true, false]) assert.deepEqual(turn((s, cover) => {
    const flap = (): void => cover(() => s.beam("32525", [1, 0, 1], "+y", { axis: "z" }));
    if (first) flap();
    s.on("2780", [1, 0, 0.5], "z");
    s.beam("32524", [0, 0, 0], "+x", { axis: "z" });
    if (!first) flap();
  }), []);
  // The arm a hand turns is lighter than its base, and heavier with its cover.
  assert.deepEqual(turn((s, cover) => {
    s.beam("32525", [0, 0, 0], "+x", { axis: "z" });
    s.on("4519", [0, 0, 0.5], "z", { function: "Turn" });
    s.part("32271", { axlehole0: [0, 0, 1], hole5: [6, 0, 1] }, { axis: "+z" });
    cover(() => {
      for (const x of [2, 6]) s.on("2780", [x, 0, 1.5], "z");
      s.part("71709", { hole3: [2, 0, 2], hole11: [6, 0, 2] }, { axis: "+z" });
    });
  }), []);
});

test("a turn that takes away a cover in the way is taken", { skip }, () => {
  for (const way of [{ lock: true }, { covers: "axle in the way" }] as const) assert.deepEqual(differs(builds(way), ALL, "body"), []);
});

test("a cover on what moves goes with it in every pose", { skip }, () => {
  for (const turn of ["body", "frame"] as const) assert.deepEqual(differs(ALL, builds(), turn), [], turn);
  assert.deepEqual(errors(ALL[1].whole), []);
  const still = builds({ covers: "arm panel by numbers" });
  assert.deepEqual(errors(still[0].whole), [], "the default build does not tell");
  assert.ok(errors(still[1].whole).includes("floating"));

  named(differs(ALL, builds({}, { frame: "deck moved" }), "body"), /^pose up: frame parts gone, moved or turned \(1\): deck/, /^pose up: frame parts new, moved or turned \(1\): deck/);
  named(differs(ALL, builds({}, { covers: "roof moved" }), "frame"), /^pose up: covers gone, moved or turned \(\d\): roof/, /^pose up: covers new, moved or turned \(\d\): roof/);
});

test("a pose, `buy` or a scheme that comes, goes or changes is named", { skip }, () => {
  const brick = (options: SketchOptions, ...poses: string[]): Built[] => [null, ...poses].map((pose) => {
    const s = new Sketch("brick", options);
    s.brick("3001", [0, 0], 0);
    s.step("Brick");
    return { pose, whole: s.build() };
  });
  const scheme = { ...SCHEME, frame: 71 }; // the brick's colour without one
  for (const turn of ["body", "frame"] as const) {
    assert.deepEqual(differs(brick({ scheme, buy: true }, "up"), brick({ scheme, buy: true }, "up"), turn), []);
    named(differs(brick({ scheme }, "up", "down"), brick({ scheme }, "up", "far"), turn), /^pose down is gone$/, /^pose far is new$/);
    named(differs(brick({ scheme }), brick({ scheme, buy: true }), turn), /^buy was false and is true$/);
    named(differs(brick({ scheme, buy: true }), brick({ scheme }), turn), /^buy was true and is false$/);
    named(differs(brick({}), brick({ scheme }), turn), /^the scheme was none and is body 14, frame 71, accent 4$/);
    named(differs(brick({ scheme }), brick({}), turn), /^the scheme was body 14, frame 71, accent 4 and is none$/);
    named(differs(brick({ scheme }), brick({ scheme: { ...scheme, body: 4 } }), turn), /^the scheme was body 14, .* and is body 4, /);
  }
});

test("the mechanism designer's turn may change no cover and no function", { skip }, () => {
  const turn = (options: Covered): { differs: string[]; says: string[] } => compareTurn(ALL, builds(options), "frame");
  assert.deepEqual(turn({}), { differs: [], says: [] });
  const moved = turn({ frame: "deck moved" });
  assert.deepEqual(moved.differs, [], "the frame may change");
  named(moved.says, /^frame parts gone \(1\): deck:\d+ \(3020\) at \(6, 2\.4, 0\)$/, /^frame parts new \(1\): deck:\d+ \(3020\) at \(5, 2\.4, 0\)$/);
  named(turn({ frame: "deck painted" }).says, /^frame parts in another colour or role \(1\): deck/);

  const both = (l: string[]): RegExp[] => [...l, ...l.map((x) => `pose up: ${x}`)].map((x) => new RegExp(`^${x}`));
  named(turn({ covers: "roof moved" }).differs, ...both(["covers gone, moved or turned \\(\\d\\): roof", "covers new, moved or turned \\(\\d\\): roof"]));
  named(turn({ covers: "roof painted" }).differs, ...both(["covers in another colour or role \\(\\d\\): roof"]));
  named(turn({ frame: "gears exchanged" }).differs, /^Swing: ratios was 1:1, 3:1 and is 0\.333:1, 1:1; load was .* N·cm and is .* N·cm$/);
  named(turn({ frame: "no function" }).differs, /^Swing is gone: speed 405 rpm, travel no end, lock free, /, /^a drive without a function is new: speed 405 rpm/);
  named(turn({ frame: "loose brick" }).differs, /^errors without covers \(1\): floating loose:\d+ \(3001\)$/);
  // What a cover locks is no change of the frame's.
  assert.deepEqual(compareTurn(builds({ lock: true }), builds({ lock: true, frame: "deck moved" }), "frame").differs, []);
});

test("a frame part that is marked as a cover where it stands is no difference", { skip }, () => {
  assert.deepEqual(compareTurn(ALL, builds({ frame: "deck a cover" }), "frame"), { differs: [], says: ["frame parts that are covers now (1)"] });
});

test("compare holds a model against a copy of its folder and ends with 1 when something differs", { skip }, () => {
  const root = mkdtempSync(join(tmpdir(), "brickineer-turns-"));
  after(() => rmSync(root, { recursive: true, force: true }));
  copyWorkspace(root);
  linkApp(root, APP);
  const save = (folder: string, options: Covered): void => {
    mkdirSync(join(root, folder), { recursive: true });
    writeFileSync(join(root, folder, "model.ts"), `import { covered } from ${JSON.stringify(pathToFileURL(join(APP, "test/fixtures/rigs/covered.ts")).href)};\nexport default () => covered(${JSON.stringify(options)});\nexport const poses = { up: () => covered(${JSON.stringify({ ...options, arm: UP })}) };\n`);
  };
  save("models/digger", {});
  save("before/digger", { covers: "none" });
  save("before/other", {});
  const run = (...args: string[]): { status: number | null; out: string } => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [join(APP, "bin/brickineer.ts"), ...args], { encoding: "utf8", env: { ...process.env, [WORKSPACE_ENV]: root } });
    return { status, out: `${stdout}${stderr}` };
  };
  assert.deepEqual(run("compare", "digger", join(root, "before/digger"), "--turn", "body"), { status: 0, out: "nothing differs that may not\n" });
  const refused = run("compare", "digger", join(root, "before/digger"), "--turn", "frame");
  assert.equal(refused.status, 1);
  assert.match(refused.out, /^DIFFERS\n {2}covers new, moved or turned \(12\): .*; .* and 6 more\n {2}pose up: covers new, moved or turned \(12\): /);
  assert.match(run("compare", "digger", join(root, "before/other"), "--turn", "body").out, /other is no copy of digger with its name kept/);
  assert.match(run("compare", "digger", join(root, "models/digger"), "--turn", "body").out, /is the model itself/);
  assert.match(run("compare", "digger", join(root, "before/digger")).out, /^usage:/);
  const bare = run("check", "digger", "--bare");
  assert.match(bare.out, /^covered without covers: PASSES/);
  assert.match(bare.out, /out\/digger-bare\/report\.json$/m);
  assert.match(run("render", join(root, "x.mpd"), "--out", root, "--bare").out, /a model file does not say what its covers are/);
});
