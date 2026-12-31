import { test } from "node:test";
import assert from "node:assert/strict";
import { socketsOf } from "../../engine/src/catalog/limits.ts";
import { boxesTouch, worldBox } from "../../engine/src/checks/overlap.ts";
import { connectorOf, Model } from "../../engine/src/dsl/model.ts";
import type { PartAt } from "../../engine/src/dsl/model.ts";
import { worldPoint } from "../../engine/src/dsl/placement.ts";
import { addVec, subVec } from "../../engine/src/math.ts";
import type { Vec3 } from "../../engine/src/math.ts";
import { battery } from "../mechanisms/battery.ts";
import type { BatteryOptions, BatteryPorts } from "../mechanisms/battery.ts";
import { minus, rect, Sketch } from "../../engine/src/sketch/sketch.ts";
import type { Cells, Point } from "../../engine/src/sketch/sketch.ts";
import { show, toLdu, toStuds } from "../../engine/src/sketch/units.ts";
import { alone } from "../../test/fixtures/alone.ts";
import { NO_GEOMETRY } from "../../test/fixtures/workspace.ts";

const BOX = "58119c01";
const PIN = "32556";
const COLLAR: Vec3 = [-10, 0, 0]; // the middle of the pin's collar, LDU in its own frame
// Every way the box stands or lies, each on its grid: its 11 studs run along x or along z.
const WAYS: BatteryOptions[] = [
  { at: [2.5, -1] }, { at: [2.5, -1], switch: "+z" }, { at: [2.5, -1], switch: "-z" },
  { at: [-1, 2.5], long: "z" }, { at: [-1, 2.5], switch: "+x" }, { at: [-1, 2.5], switch: "-x" },
];

function built(options: BatteryOptions): { ports: BatteryPorts; parts: PartAt[] } {
  const s = new Sketch("battery", { stepLimit: null });
  const ports = battery(s, options);
  s.step("");
  const { faults, parts } = s.build();
  assert.deepEqual(faults, [], JSON.stringify(options));
  return { ports, parts };
}

// The parts the box is joined to, found anew from where the parts given stand.
function joinedToBox(parts: PartAt[]): string[] {
  const model = Model.fromPlacements("again", [{ text: "", items: parts }]);
  const box = model.parts.find((p) => p.part.id === BOX)!.key;
  return model.connections.filter(({ a, b }) => a.part === box || b.part === box).map(({ a, b }) => model.parts.find((p) => p.key === (a.part === box ? b : a).part)!.part.id);
}

// The way its 11 studs run.
const runs = ({ switch: face, long }: BatteryOptions): "x" | "z" => long ?? (face?.[1] === "x" ? "z" : "x");
const keys = (cells: Cells): string[] => cells.map(([i, k]) => `${i},${k}`).sort();

// How far parts reach along x, y or z.
function edges(parts: PartAt[], n: 0 | 1 | 2): [number, number] {
  const all = parts.map((p) => worldBox(p.part, p)).flatMap(({ min, max }) => [toStuds(min)[n], toStuds(max)[n]]);
  return [Math.min(...all), Math.max(...all)];
}

// The rectangle of cells over which parts stand.
function cellsUnder(parts: PartAt[]): Cells {
  const [[x, x2], [z, z2]] = ([0, 2] as const).map((n) => edges(parts, n)).map(([lo, hi]) => [Math.floor(lo + 0.05), Math.ceil(hi - 0.05)]);
  return rect(x, z, x2 - x, z2 - z);
}

test("the battery box stands or lies between its holders whichever way its switch faces", { skip: NO_GEOMETRY }, () => {
  let count = 0;
  for (const options of WAYS) {
    const what = JSON.stringify(options);
    const { faults, findings } = alone((s) => battery(s, options));
    assert.deepEqual(faults, [], what);
    assert.deepEqual(findings.filter((f) => f.severity !== "info").map((f) => f.message), [], what);
    count += 1;
  }
  assert.equal(count, 6);
});

test("four pins free the battery box", { skip: NO_GEOMETRY }, () => {
  for (const options of WAYS) {
    const what = JSON.stringify(options);
    const { parts, ports } = built(options);
    assert.deepEqual(joinedToBox(parts), [PIN, PIN, PIN, PIN], what);
    assert.deepEqual(joinedToBox(parts.filter((p) => p.part.id !== PIN)), [], what);

    // Pulled outward by a stud, each pin is out of the box and still in its holder, over the cells to keep free. Its collar does not hold it back: it stands outside the holder.
    const box = parts.find((p) => p.part.id === BOX)!;
    const n = runs(options) === "z" ? 2 : 0;
    const pulled = parts.map((p) => {
      if (p.part.id !== PIN) return p;
      const middle = toStuds(p.position)[n];
      const out: Point = [0, 0, 0];
      out[n] = Math.sign(middle - toStuds(box.position)[n]);
      assert.ok(out[n] * (toStuds(worldPoint(p, COLLAR))[n] - middle) > 0.4, `${what}: the collar of a pin stands between its holder and the box`);
      return { ...p, position: addVec(p.position, toLdu(out)) };
    });
    assert.deepEqual(joinedToBox(pulled), [], what);
    const holders = parts.filter((p) => ["3701", "3894"].includes(p.part.id)).map((p) => worldBox(p.part, p));
    for (const pin of pulled) if (pin.part.id === PIN) {
      const box = worldBox(pin.part, pin);
      const beyond = keys(minus(cellsUnder([pin]), ports.cells));
      assert.ok(beyond.length > 0 && beyond.every((c) => keys(ports.keep).includes(c)), `${what}: ${beyond}`);
      assert.ok(holders.some((h) => boxesTouch(h, box)), `${what}: still in its holder`);
    }
  }
});

test("a battery holder's ports say where its switch and its socket are and which cells it takes", { skip: NO_GEOMETRY }, () => {
  for (const options of WAYS) for (const floor of [2, 5]) {
    const what = `${JSON.stringify(options)} on ${floor}`;
    const { ports, parts } = built({ ...options, floor });
    const near = (a: Point, b: Point): void => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 0.01, `${what}: ${show(a)} and ${show(b)}`));
    const box = parts.find((p) => p.part.id === BOX)!;
    near(ports.switch, toStuds(worldPoint(box, connectorOf(box.part, "hole10").mid)));
    assert.equal(ports.sockets.length, 1);
    near(ports.sockets[0], toStuds(worldPoint(box, socketsOf(box.part)[0])));
    // The switch and the socket lie on the side that is asked for, and the box's middle where it is placed.
    const face = options.switch ?? "+y";
    const [axis, sign] = ["xyz".indexOf(face[1]), Number(`${face[0]}1`)];
    for (const p of [ports.switch, ports.sockets[0]]) assert.ok(sign * subVec(p, toStuds(box.position))[axis] > 3, `${what}: ${show(p)}`);
    near(toStuds(box.position), [options.at[0], toStuds(box.position)[1], options.at[1]]);

    const held = parts.filter((p) => p.part.id !== PIN);
    assert.deepEqual(keys(ports.cells), keys(cellsUnder(held)), what);
    assert.deepEqual(keys(minus(ports.keep, ports.cells)), keys(ports.keep), what);
    const [low, high] = edges(held, 1);
    assert.ok(Math.abs(low - 0.4 * floor) < 0.01, `${what}: its pillars stand on ${low}`);
    assert.ok(0.4 * ports.top >= high && 0.4 * (ports.top - 1) < high, `${what}: ${high} and level ${ports.top}`);
  }
});

test("a battery box off the grid or asked to run a way it cannot is refused with what works", { skip: NO_GEOMETRY }, () => {
  const refused = (options: BatteryOptions): string => {
    const s = new Sketch("off");
    battery(s, options);
    s.step("");
    const { faults, parts } = s.build();
    assert.deepEqual([faults.length, parts.length], [1, 0], JSON.stringify(options));
    return `${faults[0].message}. ${faults[0].fix}`;
  };
  const placesOf = (said: string): [number, number][] => [...said.slice(said.indexOf("nearest")).matchAll(/\((-?[\d.]+), (-?[\d.]+)\)/g)].map(([, x, z]) => [Number(x), Number(z)]);
  const cases: [BatteryOptions, [number, number][]][] = [
    [{ at: [0, 0] }, [[-0.5, 0], [0.5, 0]]],
    [{ at: [0.4, 3.2] }, [[0.5, 3]]],
    [{ at: [0.5, 0.5] }, [[0.5, 0], [0.5, 1]]],
    [{ at: [0.5, 0], long: "z" }, [[0, -0.5], [1, -0.5], [0, 0.5], [1, 0.5]]],
    [{ at: [2, -3], switch: "-x" }, [[2, -3.5], [2, -2.5]]],
    [{ at: [2, -3], switch: "+z" }, [[1.5, -3], [2.5, -3]]],
  ];
  for (const [options, places] of cases) {
    const said = refused(options);
    assert.match(said, new RegExp(`off the grid of a box that runs along ${runs(options)}`));
    assert.deepEqual(placesOf(said), places, said);
    for (const at of places) built({ ...options, at });
  }
  assert.match(refused({ at: [0, 0.5], switch: "+x", long: "x" }), /faces \+x runs along z, not x\. .*long "z".*\+y, \+z or -z/);
  assert.match(refused({ at: [0.5, 0], switch: "-z", long: "z" }), /faces -z runs along x, not z\. .*long "x".*\+y, \+x or -x/);
  built({ at: [0, 0.5], switch: "+x", long: "z" });
});
