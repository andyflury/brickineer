// What the mechanisms share: the measures of the stud grid, a pillar, and the frame each of them draws in.
import type { Cells } from "@brickineer/engine/sketch/cells.ts";
import type { Look, Sketch } from "@brickineer/engine/sketch/sketch.ts";
import { turned } from "@brickineer/engine/sketch/units.ts";
import type { Point } from "@brickineer/engine/sketch/units.ts";
import { LAYER, LEVEL, STUD } from "../parts/measures.ts";

export const TURNS = { "+x": 90, "-x": 270, "+z": 0, "-z": 180 } as const; // degrees about y that turn +z there
export const PLATE = LEVEL / STUD; // studs
export const STUD_HEIGHT = LAYER.stud.high / STUD; // studs
export const HOLE = 0.7; // studs from the underside of a Technic brick to its holes
export const NEAR = 1e-6; // of a grid
export const EDGE = 0.05; // studs a body may reach into a cell without taking it

export const tidy = (v: number): number => Math.round(v * 1000) / 1000 || 0;
export const isWhole = (v: number): boolean => Math.abs(v - Math.round(v)) < NEAR;

// Layers of bricks, topped up with plates, from one level to another.
export function pillar(s: Sketch, cells: Cells, from: number, to: number, look: Look): void {
  const [bricks, plates] = [Math.floor((to - from) / 3), (to - from) % 3];
  if (bricks > 0) s.layer(cells, from, { ...look, layers: bricks });
  if (plates > 0) s.layer(cells, to - plates, { ...look, kind: "plate", layers: plates });
}

// A point of the frame that stands at x and z and is turned by `turn` degrees about y, as the frame it is drawn in has it.
export const outOf = ([x, z]: readonly [number, number], turn: number, p: Point): Point => turned(p, [0, 0, 0], "y", turn).map((v, i) => tidy(v + [x, 0, z][i])) as Point;

// Cells likewise, for whole x and z and a quarter turn.
export const cellsOutOf = (at: readonly [number, number], turn: number, cells: Cells): Cells => cells.map(([i, k]) => {
  const middle = outOf(at, turn, [i + 0.5, 0, k + 0.5]);
  return [Math.floor(middle[0]), Math.floor(middle[2])];
});
