import { test } from "node:test";
import assert from "node:assert/strict";
import { cableOf } from "../../engine/src/catalog/limits.ts";
import { catalogPart } from "../../engine/src/catalog/load.ts";
import { boundsOf } from "../../engine/src/catalog/voxels.ts";
import { worldBox } from "../../engine/src/checks/overlap.ts";
import { worldPoint } from "../../engine/src/dsl/placement.ts";
import { motor, MOTORS } from "../mechanisms/motor.ts";
import type { MotorKind, MotorOptions } from "../mechanisms/motor.ts";
import { rect, Sketch } from "../../engine/src/sketch/sketch.ts";
import type { Point } from "../../engine/src/sketch/sketch.ts";
import { toStuds } from "../../engine/src/sketch/units.ts";
import { alone } from "../../test/fixtures/alone.ts";
import { NO_GEOMETRY } from "../../test/fixtures/workspace.ts";

const KINDS = Object.keys(MOTORS) as MotorKind[];
const TURNS = { "+z": 0, "+x": 90, "-z": 180, "-x": 270 } as const; // of a frame whose +z points that way
const DIRS = Object.keys(TURNS) as (keyof typeof TURNS)[];
const AT: Point = [1, 3.9, -2]; // level 8

test("every motor and the crank builds in every direction, on the floor and on what the caller builds", { skip: NO_GEOMETRY }, () => {
  let built = 0;
  for (const kind of KINDS) for (const dir of DIRS) for (const floor of [2, null]) {
    const { faults, findings } = alone((s) => {
      // A crank that names no function is a loose part, and one that names a function has to turn something.
      const hand = kind === "crank";
      const { out } = motor(s, { kind, at: AT, dir, floor, ...(hand ? { function: "Arm" } : {}) });
      s.at([AT[0], 0, AT[2]], { turn: TURNS[dir] }, () => {
        if (floor === null) s.layer(rect(-2, out.held - 1, 4, 1), 2, { layers: 2 });
        s.on("3705", [0, AT[1], 2 - out.into], "z", { label: "shaft" });
        if (hand) s.part("60483", { axlehole0: [0, AT[1], 1.5] }, { axis: "+z", front: "+y", label: "arm" });
      });
    });
    const what = `${kind} ${dir} on ${floor}`;
    assert.deepEqual(faults, [], what);
    assert.deepEqual(findings.filter((f) => f.severity !== "info").map((f) => `${f.code}: ${f.message}`.replace(/:.*/, "")), kind === "servo" ? ["part-status"] : [], `${what}: ${findings.map((f) => f.message).join("\n")}`);
    built += 1;
  }
  assert.equal(built, 40);
});

test("a crank over a base it turns into is reported by the motion check", { skip: NO_GEOMETRY }, () => {
  const hits = (y: number): string[] => {
    const { faults, findings } = alone((s) => {
      motor(s, { kind: "crank", at: [0, y, 0], dir: "+z", function: "Arm" });
      s.on("3705", [0, y, 1], "z");
      s.part("60483", { axlehole0: [0, y, 1.5] }, { axis: "+z", front: "+y" });
    });
    assert.deepEqual(faults, []);
    return findings.filter((f) => f.severity === "error").map((f) => `${f.code} ${f.parts.some((p) => p.part === MOTORS.crank)}`);
  };
  assert.deepEqual([...new Set(hits(3.1))], ["sweep-collision true"]);
  assert.deepEqual(hits(3.5), []);

  // Its declaration and its refusal say what the arm takes, and no place is promised to work.
  const reach = toStuds(boundsOf(catalogPart(MOTORS.crank)).max)[2] * -1;
  assert.ok(reach > 2 && reach <= 2.5, String(reach));
  assert.match(motor.declaration.options.kind.says, /crank, whose arm reaches 2\.5 round its shaft$/);
  for (const [y, why] of [[0.7, "too low"], [2, "off the grid"]] as const) {
    const s = new Sketch("low");
    motor(s, { kind: "crank", at: [0, y, 0], dir: "+z" });
    const [{ message, fix }] = s.build().faults;
    assert.ok(message.includes(why), message);
    assert.match(fix, /^The nearest its bricks can stand at: \(0, 1\.[59], 0\).* Its arm also needs 2\.5 studs free round the shaft\.$/);
  }
});

test("a motor is held against its bricks also while no shaft holds it", { skip: NO_GEOMETRY }, () => {
  for (const kind of KINDS) if (kind !== "crank") {
    const { findings } = alone((s) => motor(s, { kind, at: AT, dir: "+z" }));
    assert.deepEqual(findings.filter((f) => ["can-fold", "loose", "motor-mount", "single-pin"].includes(f.code)).map((f) => f.message), [], kind);
  }
});

test("a motor's ports say where its shaft and its cable leave and which cells it takes", { skip: NO_GEOMETRY }, () => {
  for (const kind of KINDS) for (const dir of DIRS) {
    const s = new Sketch("ports", { stepLimit: null });
    const { out, cable, cells, top } = motor(s, { kind, at: AT, dir });
    s.step("");
    const model = s.build();
    const body = model.parts.find((p) => p.label === "motor-body")!;
    const near = (a: Point, b: Point): void => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 0.01, `${kind} ${dir}: ${a} and ${b}`));
    const exit = cableOf(body.part)?.exit;
    assert.equal(cable === null, exit === undefined, kind);
    if (cable && exit) near(cable, toStuds(worldPoint(body, exit)));
    // The shaft leaves through a hole half a stud inside the face, towards the bricks.
    near(toStuds(worldPoint(body, body.part.connectors.find((c) => c.name === "axlehole0")!.mid)), out.at.map((v, i) => v - ("xyz"[i] === dir[1] ? Number(`${dir[0]}0.5`) : 0)) as Point);
    const boxes = model.parts.map((p) => ({ p, box: worldBox(p.part, p) }));
    const over = (n: 0 | 2): [number, number] => {
      const all = boxes.flatMap(({ box }) => [toStuds(box.min)[n], toStuds(box.max)[n]]);
      return [Math.floor(Math.min(...all) + 0.05), Math.ceil(Math.max(...all) - 0.05)];
    };
    const [[x, x2], [z, z2]] = [over(0), over(2)];
    assert.deepEqual(cells.map(([i, k]) => `${i},${k}`).sort(), rect(x, z, x2 - x, z2 - z).map(([i, k]) => `${i},${k}`).sort(), `${kind} ${dir}`);
    const bricks = boxes.filter(({ p }) => p.part.id === "3701").map(({ box }) => toStuds(box.min)[1]);
    assert.ok(Math.abs(Math.max(...bricks) - 0.2 - 0.4 * top) < 0.05, `${kind}: ${bricks} and ${top}`);
  }
});

test("an output off the grid or too low is refused with the nearest places that work", { skip: NO_GEOMETRY }, () => {
  const refused = (options: Partial<MotorOptions>): string => {
    const s = new Sketch("off");
    motor(s, { kind: "M", at: AT, dir: "+z", ...options });
    const { faults, parts } = s.build();
    assert.deepEqual([faults.length, parts.length], [1, 0], JSON.stringify(options));
    return `${faults[0].message}. ${faults[0].fix}`;
  };
  assert.match(refused({ at: [1, 4, -2] }), /\(1, 4, -2\) is off the grid.*\(1, 3\.9, -2\) and \(1, 4\.3, -2\)/);
  assert.match(refused({ at: [1.4, 3.9, -2.2] }), /off the grid.*: \(1, 3\.9, -2\):/);
  assert.match(refused({ at: [1.4, 3.9, -2], floor: null }), /off the grid.*: \(1, 3\.9, -2\):/);
  const lowest: Record<MotorKind, number> = { M: 2.3, L: 3.1, XL: 3.5, servo: 2.7, crank: 1.5 };
  const said: Partial<Record<MotorKind, string[]>> = { servo: ["part-status"], crank: ["loose"] };
  for (const kind of KINDS) {
    const y = lowest[kind];
    assert.match(refused({ kind, at: [1, 0.7, -2] }), new RegExp(`too low.*\\(1, ${y}, -2\\)`), kind);
    assert.match(refused({ kind, at: [1, 0.8, -2] }), new RegExp(`off the grid.*: \\(1, ${y}, -2\\):`), "never a place that is too low");
    // One level up, over the studs of a plate. A crank that names no function is a loose part; what its arm needs is told above.
    const { faults, findings } = alone((s) => {
      s.brick("3958", [-2, -6], 2);
      const { out } = motor(s, { kind, at: [1, y + 0.4, -2], dir: "+z", floor: 3 });
      s.on("3705", [1, y + 0.4, -out.into], "z");
    });
    assert.deepEqual(faults, [], kind);
    assert.deepEqual(findings.filter((f) => f.severity !== "info").map((f) => f.code), said[kind] ?? [], `${kind}: ${findings.map((f) => f.message).join("\n")}`);
  }
  // Hung on what the caller builds, a motor may lie at any height, but a servo's bricks are held apart by plates.
  for (const kind of KINDS) {
    const s = new Sketch("hung");
    motor(s, { kind, at: [0, 0, 0], dir: "+z", floor: null });
    s.step("");
    assert.deepEqual(s.build().faults.map((f) => f.message), kind === "servo" ? ["the output at (0, 0, 0) is off the grid"] : [], kind);
  }
});
