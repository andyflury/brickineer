// A battery box between two Technic bricks, on four smooth pins that a hand pulls to take it out.
import { socketsOf } from "@brickineer/engine/catalog/limits.ts";
import { getPart } from "@brickineer/engine/catalog/load.ts";
import { worldBox } from "@brickineer/engine/checks/overlap.ts";
import { connectorOf } from "@brickineer/engine/dsl/model.ts";
import { worldPoint } from "@brickineer/engine/dsl/placement.ts";
import type { Placement } from "@brickineer/engine/dsl/placement.ts";
import type { Vec3 } from "@brickineer/engine/math.ts";
import { rect } from "@brickineer/engine/sketch/cells.ts";
import type { Cells } from "@brickineer/engine/sketch/cells.ts";
import { orientations } from "@brickineer/engine/sketch/orient.ts";
import type { Look, Sketch } from "@brickineer/engine/sketch/sketch.ts";
import { heading, Refusal, show, toLdu, toStuds } from "@brickineer/engine/sketch/units.ts";
import type { Dir, Point } from "@brickineer/engine/sketch/units.ts";
import { mechanism } from "@brickineer/engine/sketch/mechanisms/define.ts";
import { PINS } from "../parts/pins.ts";
import { cellsOutOf, EDGE, HOLE, isWhole, NEAR, outOf, pillar, PLATE, TURNS } from "./grid.ts";

const BOX = "58119c01";
const SWITCH = "hole10"; // the hole through the box's switch
const PIN = PINS.long.free;
const PIN_COLOUR = 7; // the colour of the pins in a model without a scheme

const SWITCHES = ["+y", "+x", "-x", "+z", "-z"] as const;

export interface BatteryOptions extends Look {
  at: [x: number, z: number];
  switch?: (typeof SWITCHES)[number];
  long?: "x" | "z";
  floor?: number;
}

export interface BatteryPorts {
  switch: Point;
  sockets: Point[];
  cells: Cells;
  keep: Cells;
  top: number;
}

// The nearest whole number, or both when two are as near.
const wholes = (v: number): number[] => [...new Set([Math.round(v - NEAR), Math.round(v + NEAR)])];

// The way the 11 studs of the box run. Refused are a way that a lying box cannot take and a middle off the grid.
function wayOf({ at, switch: face = "+y", long }: BatteryOptions): "x" | "z" {
  const lies = face === "+y" ? null : face[1] === "x" ? "z" : "x";
  const way = lies ?? long ?? "x";
  const across = way === "x" ? "z" : "x";
  if (long !== undefined && long !== way) throw new Refusal(`a box whose switch faces ${face} runs along ${way}, not ${long}`, `Give long "${way}" or leave it out, or let the switch face +y, +${way} or -${way}.`);
  const [l, w] = way === "x" ? at : [at[1], at[0]];
  if (!isWhole(l - 0.5) || !isWhole(w)) {
    const places = wholes(l - 0.5).flatMap((a) => wholes(w).map((b) => show(way === "x" ? [a + 0.5, b] : [b, a + 0.5])));
    throw new Refusal(`the middle at ${show(at)} is off the grid of a box that runs along ${way}`, `The nearest that work: ${places.join(" and ")}: ${way} at a half, ${across} whole.`);
  }
  return way;
}

function place(s: Sketch, options: BatteryOptions, label: string): BatteryPorts {
  const { at, switch: face = "+y", floor = 2, color, plain } = options;
  const way = wayOf(options);
  const part = getPart(BOX);

  // In a frame on whole x and z in which the box runs along x, its middle at x 0.5; the switch of a lying one faces +z.
  const stands = face === "+y";
  const turn = stands ? (way === "x" ? 0 : 90) : TURNS[face];
  const [ox, , oz] = outOf(at, turn, [-0.5, 0, 0]).map(Math.round);
  const origin: [number, number] = [ox, oz];

  const [brick, wide, apart] = stands ? ["3701", 4, 1] : ["3894", 6, 2]; // apart: studs from the middle to a pin
  const level = floor + (stands ? 3 : 2);
  const hole = level * PLATE + HOLE;
  const facing: { up: Dir; front: Dir } = stands ? { up: "+y", front: "+z" } : { up: "+z", front: "-y" };
  const [rotation] = orientations({ up: heading(facing.up).dir, front: heading(facing.front).dir });
  const seat: Placement = { rotation, position: toLdu([0.5, hole + (stands ? 2 : 1), 0]) };
  const inFrame = (own: Vec3): Point => toStuds(worldPoint(seat, own));
  const connector = (name: string): Vec3 => connectorOf(part, name).mid;

  const ends = [-6, 6]; // the holders' cells along x
  s.at([ox, 0, oz], { turn }, () => {
    for (const x of ends) {
      pillar(s, rect(x, -wide / 2, 1, wide), floor, level, { color, plain, label: `${label}-pillar` });
      s.beam(brick, [x + 0.5, hole, 1 - wide / 2], "+z", { color, plain, label: `${label}-holder` });
    }
    s.part(part.id, { hole7: inFrame(connector("hole7")), hole14: inFrame(connector("hole14")) }, { ...facing, label: `${label}-box` });
    // Each points from its collar to the box, so that the collar stands outside the holder and the pin comes out.
    for (const x of ends) for (const side of [-1, 1]) s.on(PIN, [x + 0.5, hole, side * apart], x < 0 ? "+x" : "-x", { plain: PIN_COLOUR, label: `${label}-pin` });
  });

  const { min, max } = worldBox(part, seat); // in LDraw's frame, whose y and z run the other way
  const from = Math.floor(Math.min(toStuds(max)[2], -wide / 2) + EDGE);
  const to = Math.ceil(Math.max(toStuds(min)[2], wide / 2) - EDGE);
  const [first, last] = [ends[0], ends[1] + 1];
  const out = (p: Point): Point => outOf(origin, turn, p);
  return {
    switch: out(inFrame(connector(SWITCH))),
    sockets: socketsOf(part).map((p) => out(inFrame(p))),
    cells: cellsOutOf(origin, turn, rect(first, from, last - first, to - from)),
    keep: cellsOutOf(origin, turn, [first - 2, last].flatMap((x) => rect(x, -wide / 2, 2, wide))),
    top: Math.ceil(toStuds(min)[1] / PLATE - NEAR),
  };
}

export const battery = mechanism<BatteryOptions, BatteryPorts>({
  name: "battery",
  does: "a battery box between two bricks, freed by pulling four pins",
  options: {
    at: { range: { kind: "point", of: 2 }, says: "its middle, a half along its 11 studs, whole across", required: true },
    switch: { range: { kind: "choice", of: SWITCHES }, says: "where its switch faces; up it stands, else it lies", default: "+y" },
    long: { range: { kind: "choice", of: ["x", "z"] }, says: "the way its 11 studs run; lying, across its switch", default: "x" },
    floor: { range: { kind: "number", from: -100, to: 200, whole: true }, says: "the level it stands on", default: "2" },
  },
  ports: {
    switch: "the hole in its switch",
    sockets: "where a cable plugs in",
    cells: "cells it takes, for `minus`",
    keep: "cells to leave free above `floor`, to pull its pins",
    top: "the level clear above it",
  },
  cannot: "hold another box",
  classes: [],
  rests: [],
  sample: { at: [1.5, -2], switch: "-z", floor: 3 },
}, place, (point) => ({ switch: point(), sockets: [point()], cells: [[NaN, NaN]], keep: [[NaN, NaN]], top: NaN }));
