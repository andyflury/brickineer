import { test } from "node:test";
import assert from "node:assert/strict";
import { Library } from "../../engine/src/catalog/ldraw.ts";
import { ModelView } from "../../engine/src/checks/view.ts";
import { toModelJson } from "../../engine/src/dsl/export.ts";
import { parseLdraw } from "../../engine/src/import/parse.ts";
import { looksOf, panelPairs, panelsHeld, seenParts, sharesOf } from "../looks/shares.ts";
import type { Shares } from "../../engine/src/knowledge/mine/shapes.ts";
import { Sketch } from "../../engine/src/sketch/sketch.ts";


// The six faces of a box about the origin, LDU.
function box(title: string, width: number, height: number, depth: number): string {
  const [x, y, z] = [width / 2, height / 2, depth / 2];
  const faces = [-1, 1].flatMap((s) => [
    [s * x, -y, -z, s * x, y, -z, s * x, y, z, s * x, -y, z],
    [-x, s * y, -z, x, s * y, -z, x, s * y, z, -x, s * y, z],
    [-x, -y, s * z, x, -y, s * z, x, y, s * z, -x, y, s * z],
  ]);
  return [`0 ${title}`, ...faces.map((f) => `4 16 ${f.join(" ")}`)].join("\n");
}

const line = (file: string, colour: number, [x, y, z]: number[]): string => `1 ${colour} ${x} ${y} ${z} 1 0 0 0 1 0 0 0 1 ${file}`;

const FILES: Record<string, string> = {
  "ldconfig.ldr": "0 !COLOUR Red CODE 4 VALUE #B40000 EDGE #333333\n0 !COLOUR Trans_Red CODE 36 VALUE #C91A09 EDGE #660000 ALPHA 128",
  "parts/1.dat": box("Brick  2 x  4", 80, 48, 40),
  "parts/2.dat": box("Technic Panel  4 x  2", 80, 48, 4),
  "parts/3.dat": "0 Technic Panel  4 x  2 Flat\n4 16 -40 0 -20 40 0 -20 40 0 20 -40 0 20",
  "parts/4.dat": `0 ~Moved to 1\n${line("1.dat", 16, [0, 0, 0])}`,
  "parts/5.dat": box("~Technic Hose Segment", 80, 48, 4),
  "parts/6.dat": box("Technic Beam  2 Bent", 80, 48, 40),
};
const LIBRARY = new Library({ keys: () => Object.keys(FILES), text: (key) => FILES[key] });

const seen = (...lines: string[]) => seenParts(parseLdraw(lines.join("\n"), "model.ldr"), LIBRARY);

test("a panel in front of bricks takes their place in the shares, and what is seen from below alone counts nowhere", () => {
  // At 4 LDU a point the brick shows 20 x 12 points in front and behind, 10 x 12 on each side and 20 x 10 from above; the panel before it takes the 240 in front and shows 1 x 12 on each side and 20 x 1 from above.
  const brick = line("1.dat", 4, [0, 0, 0]);
  const panel = line("2.dat", 14, [0, 0, -30]);
  assert.deepEqual(seen(brick).map((p) => [p.kind, p.colour, p.seen]), [["brick", 4, 920]]);
  assert.deepEqual(seen(brick, panel).map((p) => [p.kind, p.colour, p.seen]), [["brick", 4, 680], ["panel", 14, 284]]);
  const shares = sharesOf(seen(brick, panel));
  assert.deepEqual(shares, { shaped: 284 / 964, panels: 284 / 964, bricks: 680 / 964, body: 680 / 964, neutral: 0, accent: 284 / 964, covered: 1, lamps: 0 });

  const under = seen(brick, panel, line("3.dat", 71, [0, 30, 0]));
  assert.deepEqual([under[2].kind, under[2].seen], ["panel", 0]);
  assert.deepEqual(sharesOf(under), shares);
});

test("a part has the colour of the line that places its section, a hose hides and counts nowhere, and a lamp is transparent", () => {
  const model = (hose: string, piece: string): string[] => [
    "0 FILE main.ldr", "0 Main", line("4.dat", 256, [0, 0, 0]), line("sub.ldr", 36, [0, 0, 100]), line(hose, 1, [0, 0, -30]), line("no-such.dat", 4, [0, 0, 0]),
    "0 FILE sub.ldr", "0 Sub", line("6.dat", 16, [0, 0, 0]),
    `0 FILE ${hose}`, "0 Hose", line(piece, 16, [0, 0, 0]),
  ];
  const told = (parts: ReturnType<typeof seen>) => parts.map((p) => [p.title, p.kind, p.colour, p.clear, p.seen]);
  const [brick, beam] = [["Brick  2 x  4", "brick", 0, false], ["Technic Beam  2 Bent", "beam", 36, true]];
  // The brick shows its two sides and its top, the beam its two sides, its top and its back.
  assert.deepEqual(told(seen(...model("hose-1.ldr", "5.dat"))), [[...brick, 440], [...beam, 680]]);
  assert.deepEqual(told(seen(...model("propeller.ldr", "2.dat"))), [[...brick, 440], [...beam, 680], ["Technic Panel  4 x  2", "panel", 1, false, 284]], "a section with a part in it is no hose, whatever its name");
  const { shaped, lamps, body, neutral } = sharesOf(seen(...model("hose-1.ldr", "5.dat")));
  assert.deepEqual([shaped, lamps, body, neutral], [680 / 1120, 1, 680 / 1120, 440 / 1120], "a bent beam is shaped");
});

test("a pair of panels is counted once, with how many the model has of either, and a panel that is its own image and a wedge plate are none", () => {
  const s = new Sketch("panels", { buy: true });
  for (const [i, id] of ["64391", "64683", "64391", "11946", "87086", "87080", "15458"].entries()) s.part(id, { hole0: [20 * i, 0, 0] });
  s.brick("3585", [0, 20], 0);
  s.step("");
  const view = new ModelView(toModelJson(s.build()));
  assert.equal(view.parts.length, 8);
  assert.deepEqual(panelPairs(view), [[1, 2], [0, 1], [1, 1]]);
});

test("a panel is held by the pins and axles in it, and one with a single hole is not counted", () => {
  const s = new Sketch("held", { buy: true });
  for (const z of [0, 20]) s.part("15458", { hole4: [0, 0, z], hole11: [6, 0, z] }, { axis: "z", label: `panel ${z}` });
  for (const x of [0, 6]) s.on("2780", [x, 0, 0.5], "z");
  s.part("89679", { axlehole0: [0, 20, 0] });
  s.on("3705", [0, 20, 0], "z");
  s.step("");
  const m = s.build();
  assert.deepEqual(m.faults, []);
  assert.deepEqual(panelsHeld(new ModelView(toModelJson(m))), [2, 0]);
});

test("the span of a share holds four of five sets, that of the bricks every one, and each set outside is named by its value", () => {
  const plain: Shares = { shaped: 0.8, panels: 0.2, bricks: 0.1, body: 0.4, neutral: 0.4, accent: 0.1, covered: 0.9, lamps: 1 };
  const sets = Array.from({ length: 11 }, (_, i) => ({ set: `${i + 1}-1`, shares: { ...plain, panels: i / 10, bricks: i / 10, lamps: i }, held: [2, 3, i], pairs: [[i, i], [8, i < 2 ? 10 - i : 8]] as [number, number][] }));
  const facts = new Map(looksOf(sets).map((f) => [f.id, f]));
  const told = (id: string): unknown => {
    const { value, seen: s } = facts.get(id)!.evidence[0];
    return [facts.get(id)!.kind, value, s!.hits, s!.of, s!.exceptions];
  };
  assert.deepEqual(told("panel-share"), ["range", [0.1, 0.9], 9, 11, [{ value: "0", sets: ["1-1"] }, { value: "1", sets: ["11-1"] }]]);
  assert.deepEqual(told("brick-share"), ["range", [0, 1], 11, 11, []]);
  assert.deepEqual(told("lamps-transparent"), ["rule", undefined, 10, 11, [{ value: "0", sets: ["1-1"] }]]);
  assert.deepEqual(told("panel-fasteners"), ["rule", undefined, 31, 33, [{ value: "0", sets: ["1-1"] }, { value: "1", sets: ["2-1"] }]]);
  assert.deepEqual(told("panel-pairs"), ["rule", undefined, 20, 22, [{ value: "8:9", sets: ["2-1"] }, { value: "8:10", sets: ["1-1"] }]]);
  assert.deepEqual(looksOf(sets.slice(0, 1)), [], "one set makes no fact");
});
