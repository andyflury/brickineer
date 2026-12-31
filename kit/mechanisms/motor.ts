// A motor or a hand crank, held in Technic bricks that bear the shaft it turns.
import { cableOf } from "@brickineer/engine/catalog/limits.ts";
import { getPart } from "@brickineer/engine/catalog/load.ts";
import { worldBox } from "@brickineer/engine/checks/overlap.ts";
import { connectorOf } from "@brickineer/engine/dsl/model.ts";
import { worldPoint } from "@brickineer/engine/dsl/placement.ts";
import type { Placement } from "@brickineer/engine/dsl/placement.ts";
import { mulVec, subVec } from "@brickineer/engine/math.ts";
import { rect } from "@brickineer/engine/sketch/cells.ts";
import type { Cells } from "@brickineer/engine/sketch/cells.ts";
import { orientations } from "@brickineer/engine/sketch/orient.ts";
import type { Look, Ref, Sketch } from "@brickineer/engine/sketch/sketch.ts";
import { heading, Refusal, show, toLdu, toStuds } from "@brickineer/engine/sketch/units.ts";
import type { Dir, Point } from "@brickineer/engine/sketch/units.ts";
import { mechanism } from "@brickineer/engine/sketch/mechanisms/define.ts";
import { STUD } from "../parts/measures.ts";
import { PINS } from "../parts/pins.ts";
import { cellsOutOf, EDGE, HOLE, isWhole, NEAR, outOf, pillar, PLATE, STUD_HEIGHT, tidy, TURNS } from "./grid.ts";

export const MOTORS = { M: "58120c01", L: "99499c01", XL: "58121c01", servo: "99498c01", crank: "33299" } as const;
export type MotorKind = keyof typeof MOTORS;

export interface MotorOptions extends Look {
  kind: MotorKind;
  at: Point;
  dir: keyof typeof TURNS;
  function?: string;
  floor?: number | null;
  pins?: number;
}

export interface MotorPorts {
  out: { at: Point; dir: MotorOptions["dir"]; held: number; into: number };
  cable: Point | null;
  cells: Cells;
  top: number;
  body: Ref;
}

const ARM = 2.5; // studs round the shaft that the crank's arm turns through

// The level of the bricks that bear a shaft at `at`, for a body that reaches `reach` studs under it. Refused are a place off the grid and one so low that the bricks would stand below `floor` or the body in the studs there; only the M-motor stands on these. A crank's arm is not looked at.
function levelOf(kind: MotorKind, at: Point, floor: number | null, reach: number): number {
  const grid = floor !== null || kind === "servo"; // else the bricks may lie between two levels
  const below = reach + (kind === "M" ? 0 : STUD_HEIGHT);
  const level = (at[1] - HOLE) / PLATE;
  const lowest = floor === null ? -Infinity : Math.max(floor, Math.ceil(floor + (below - HOLE) / PLATE - NEAR));
  const levels = grid ? [...new Set([Math.floor(level + NEAR), Math.ceil(level - NEAR)])] : [level];
  const places = [...new Set(levels.map((l) => show([Math.round(at[0]), Math.max(l, lowest) * PLATE + HOLE, Math.round(at[2])])))];
  const [best, arm] = kind === "crank" ? ["its bricks can stand at", ` Its arm also needs ${ARM} studs free round the shaft.`] : ["that work", ""];
  const fix = `The nearest ${best}: ${places.join(" and ")}: x and z whole${grid ? ", y 0.4 x level + 0.7" : ""}.${arm}`;
  if (levels.length > 1 || !isWhole(at[0]) || !isWhole(at[2])) throw new Refusal(`the output at ${show(at)} is off the grid`, fix);
  if (levels[0] < lowest) throw new Refusal(`the output at ${show(at)} is too low: the body needs ${tidy(below)} below it, and its pillars stand on level ${floor}`, fix);
  return levels[0];
}

function place(s: Sketch, options: MotorOptions, label: string): MotorPorts {
  const { kind, at, dir, floor = 2, pins, color, plain } = options;
  const [x, y, z] = at;
  const turn = TURNS[dir];
  const part = getPart(MOTORS[kind]);
  const servo = kind === "servo";
  const held = servo ? 2 : 1;

  // In a frame with the output along +z, its line over the origin. A crank's arm points up and its handle back.
  const way: { up: Dir; front: Dir } = kind === "crank" ? { up: "+z", front: "-y" } : { up: "+y", front: "+z" };
  const [rotation] = orientations({ up: heading(way.up).dir, front: heading(way.front).dir });
  const shaft: Point = [0, y, -0.5];
  const seat: Placement = { rotation, position: subVec(toLdu(shaft), mulVec(rotation, connectorOf(part, "axlehole0").mid)) };
  const box = worldBox(part, seat);
  const level = levelOf(kind, at, floor, y - toStuds(box.max)[1]);

  const pinLook: Look = pins === undefined || plain !== undefined ? { plain: pins ?? 0 } : { color: pins };
  const stand = (cells: Cells, to: number): void => {
    if (floor !== null) pillar(s, cells, floor, to, { color, plain, label: `${label}-pillar` });
  };
  const pin = (id: string, p: Point): Ref => s.on(id, p, "+z", { up: "-x", ...pinLook, label: `${label}-pin` });
  const bearing = (up: number): Ref => s.beam("3701", [-1, y + up, held - 0.5], "+x", { color, plain, label: `${label}-bearing` });

  const body = s.at([x, 0, z], { turn }, () => {
    const under = rect(-2, held - 1, 4, 1);
    stand(under, level);
    if (kind === "M") stand(rect(-1, -6, 2, 6), level - 2);
    const placed = s.part(part.id, { axlehole0: shaft }, { ...way, function: options.function, label: `${label}-body` });
    if (servo) {
      for (const up of [1, 3]) pin(PINS.short.tight, [0, y + up, 0]);
      s.beam("32316", [0, y, 0.5], "+y", { color, plain, label: `${label}-beam` });
      pin(PINS.long.tight, [0, y + 2, 0.5]);
      for (const up of [0, 2, 4]) bearing(up);
      for (const n of [3, 8]) s.layer(under, level + n, { kind: "plate", layers: 2, color, plain, label: `${label}-plates` });
      pin(PINS.short.tight, [0, y + 4, 1]);
    } else {
      if (kind !== "crank") for (const side of [-1, 1]) pin(PINS.short.tight, [side, y, 0]);
      bearing(0);
    }
    return placed;
  });

  const cable = cableOf(part);
  const back = Math.floor(toStuds(box.max)[2] + EDGE);
  const wide = Math.max(2, Math.ceil(box.max[0] / STUD - EDGE));
  return {
    out: { at, dir, held, into: 1 },
    cable: cable && outOf([x, z], turn, toStuds(worldPoint(seat, cable.exit))),
    cells: cellsOutOf([x, z], turn, rect(-wide, back, 2 * wide, held - back)),
    top: tidy(level + (servo ? 13 : 3)),
    body,
  };
}

export const motor = mechanism<MotorOptions, MotorPorts>({
  name: "motor",
  does: "a motor or crank in bricks that bear its shaft",
  options: {
    kind: { range: { kind: "choice", of: Object.keys(MOTORS) }, says: `the motor or crank, whose arm reaches ${ARM} round its shaft`, required: true },
    at: { range: { kind: "point", of: 3 }, says: "the middle of its front face; x, z whole, y 0.4 x level + 0.7", required: true },
    dir: { range: { kind: "choice", of: Object.keys(TURNS) }, says: "where the shaft points", required: true },
    function: { range: { kind: "text" }, says: "what it drives, in the model's language", default: "none" },
    floor: { range: { kind: "number", from: -100, to: 200, whole: true, none: "it hangs on what you build, at any height but the servo" }, says: "the level it stands on", default: "2" },
    pins: { range: { kind: "number", from: 0, to: 511, whole: true }, says: "their colour", default: "0" },
  },
  ports: {
    out: "`at`, `dir`, `held` studs from `at` in its bricks, `into` studs an axle goes in",
    cable: "where its cable leaves, or null",
    cells: "cells it takes, for `minus`",
    top: "the level above its bricks",
    body: "its ref",
  },
  cannot: "stand upright",
  classes: ["motor-mount"],
  rests: [],
  sample: { kind: "L", at: [1, 3.9, -2], dir: "+x" },
}, place, (point, part) => ({ out: { at: point(), dir: "+z", held: NaN, into: NaN }, cable: point(), cells: [[NaN, NaN]], top: NaN, body: part() }));
