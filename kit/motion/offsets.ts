// `brickineer lookup gears`: where two gears mesh on the grids of bricks, plates and beams, where a chain round them closes, and where a pinion runs over a rack.
import { loadCatalog, usable } from "@brickineer/engine/catalog/load.ts";
import type { CatalogPart } from "@brickineer/engine/catalog/types.ts";
import { worldPoint } from "@brickineer/engine/dsl/placement.ts";
import { addVec, scaleVec } from "@brickineer/engine/math.ts";
import { num, standing } from "@brickineer/engine/sketch/facts.ts";
import { pitchOf } from "@brickineer/engine/sketch/loops.ts";
import { Sketch } from "@brickineer/engine/sketch/sketch.ts";
import { toStuds } from "@brickineer/engine/sketch/units.ts";
import type { Point } from "@brickineer/engine/sketch/units.ts";
import { GRID, LEVEL, STUD } from "../parts/measures.ts";
import { crossingMesh } from "./crossing.ts";
import { catalogGears, differentialOf, seatsOf } from "./gear-facts.ts";
import type { Seat } from "./gear-facts.ts";
import { RACK_LINE, RACK_WIDE } from "./rack.ts";
import { SPUR_TOLERANCE, spurDistance } from "./spur.ts";
import { ROUNDING, SPUR_LIKE } from "./teeth.ts";
import type { Gear } from "./teeth.ts";
import { CHAIN } from "./track.ts";
import { wormDistance } from "./worm.ts";

export type GridRow = string; // a row of the kit's grid
const GRIDS: GridRow[] = Object.keys(GRID.rows);

const CHAIN_REACH = 16; // studs beyond the distance asked that a chain is looked for
const ASKED_MOST = 100; // studs
const CHAIN_FIT = 0.02; // studs a chain's second axle may lie off the grid
const CHAIN_CLEAR = 0.3; // studs beyond the distance at which the two gears would mesh
const PLACES = 6; // of a chain that are told for each grid

interface Place {
  across: number; // studs, to the right
  up: number; // studs; upright shafts: to the back
}

// The places of a grid up to `reach` studs away, the nearest first. Where a grid is the same both ways, a place stands for the one with across and up exchanged too.
function placesOf(grid: GridRow, reach: number): (Place & { far: number })[] {
  const step = GRID.rows[grid];
  const out: (Place & { far: number })[] = [];
  for (let i = 0; i * step.across <= reach; i += 1) for (let k = 0; k * step.up <= reach; k += 1) {
    const [across, up] = [i * step.across, Number((k * step.up).toFixed(1))];
    const far = Math.hypot(across, up);
    if (far > 0 && far <= reach && (step.across !== step.up || across >= up)) out.push({ across, up, far });
  }
  return out.sort((a, b) => a.far - b.far || a.up - b.up);
}

export interface Offset extends Place {
  off: number; // studs the pair stands wide (+) or tight (-)
}

// The places of a grid `distance` LDU away, to within what the gear check takes without a warning, the nearest first.
const offsetsAt = (distance: number, grid: GridRow): Offset[] =>
  placesOf(grid, distance / STUD + 1).filter(({ far }) => Math.abs(far * STUD - distance) <= SPUR_TOLERANCE + ROUNDING).map(({ across, up, far }) => ({ across, up, off: Number((far - distance / STUD).toFixed(3)) + 0 }));

// Where the second of two gears on parallel shafts meshes with the first.
export const meshOffsets = (teethA: number, teethB: number, grid: GridRow): Offset[] => offsetsAt(spurDistance(teethA, teethB), grid);

// Where a worm's shaft passes its wheel's, square to it: straight beside it or straight above it.
export const wormOffsets = (worm: Gear, wheel: Gear, grid: GridRow): Offset[] => offsetsAt(wormDistance(worm, wheel), grid).filter((o) => o.across === 0 || o.up === 0);

export interface Crossing {
  kind: "bevel" | "crown";
  seats: [Seat, Seat];
}

// How the gears of two tooth counts mesh on shafts whose lines cross at a right angle.
export function crossings(teethA: number, teethB: number, gears = catalogGears()): Crossing[] {
  return gears.filter((g) => g.teeth === teethA).flatMap((a, n) => gears.filter((g) => g.teeth === teethB).slice(teethA === teethB ? n : 0).flatMap((b) => {
    const kind = crossingMesh(a, b);
    if (kind === null || kind === "worm") return [];
    return seatsOf(a, b, kind).flatMap((own) => seatsOf(b, a, kind).map((other): Crossing => ({ kind, seats: [own, other] })));
  }));
}

// A gear that takes a chain, as `on` puts it along "+z".
interface Notched {
  id: string;
  teeth: number;
  notches: number;
  step: number; // degrees from notch to notch
  first: number; // direction of notch0, degrees from the right, counter-clockwise
  radius: number; // of the notches, studs
}

function notched(teeth: number): Notched | null {
  for (const part of loadCatalog().values()) {
    const notches = part.connectors.filter((c) => c.type === "notch").length;
    if (!usable(part) || part.gear?.teeth !== teeth || notches === 0) continue;
    const [x, y] = new Sketch("lookup").on(part.id, [0, 0, 0], "+z").hole("notch0");
    return { id: part.id, teeth, notches, step: 360 / notches, first: degrees(Math.atan2(y, x)), radius: Math.hypot(x, y) };
  }
  return null;
}

const degrees = (v: number): number => (v * 180) / Math.PI;
const radians = (v: number): number => (v * Math.PI) / 180;

// A closed chain: the distance of the axles, its links and half the arc it lies on round each gear, degrees.
interface Closing {
  far: number;
  links: number;
  arcs: [number, number];
}

// Every chain round two gears that closes with the axles up to `reach` studs apart. It lies on i chords of the first gear and j of the second, the same on both sides of the line between the axles, and each of its two runs is n links long.
function closings(a: Notched, b: Notched, reach: number): Closing[] {
  const out: Closing[] = [];
  const pitch = pitchOf(CHAIN) / STUD;
  for (let i = 1; i < a.notches; i += 1) for (let j = 1; j < b.notches; j += 1) {
    const [p, q] = [(i * a.step) / 2, (j * b.step) / 2];
    const rise = b.radius * Math.sin(radians(q)) - a.radius * Math.sin(radians(p));
    for (let n = Math.floor(Math.abs(rise) / pitch) + 1; ; n += 1) {
      const run = Math.sqrt((pitch * n) ** 2 - rise ** 2);
      const far = run - a.radius * Math.cos(radians(p)) - b.radius * Math.cos(radians(q));
      if (far > reach) break;
      // A run touches a gear square to its own direction; a notch farther than half a step from there leaves another one outside the chain.
      const touch = 90 + degrees(Math.atan2(rise, run));
      if (Math.abs(180 - p - touch) > a.step / 2 + 1e-6 || Math.abs(q - touch) > b.step / 2 + 1e-6) continue;
      if (far > spurDistance(a.teeth, b.teeth) / STUD + CHAIN_CLEAR) out.push({ far, links: i + j + 2 * n, arcs: [p, q] });
    }
  }
  return out;
}

export interface ChainOffset extends Place {
  links: number;
  shift: number; // studs the second axle moves along the line between the two, away from the first (+) or towards it (-)
  turns: [number, number]; // degrees each gear is turned from how `on` puts it, counter-clockwise
}

// Where the second of two gears stands for a chain round both to close, the distance nearest to `near` studs first; none when one of them takes no chain.
export function chainOffsets(teethA: number, teethB: number, grid: GridRow, near = 0): ChainOffset[] {
  const [a, b] = [notched(teethA), notched(teethB)];
  if (!a || !b) return [];
  const reach = near + CHAIN_REACH;
  const all = closings(a, b, reach + CHAIN_FIT);
  const least = (v: number, step: number): number => Number((v - step * Math.round(v / step)).toFixed(3)) + 0;
  return placesOf(grid, reach).sort((x, y) => Math.abs(x.far - near) - Math.abs(y.far - near)).flatMap(({ across, up, far }) => {
    const line = degrees(Math.atan2(up, across));
    const fits = all.filter((c) => Math.abs(c.far - far) <= CHAIN_FIT).map(({ far: closes, links, arcs: [p, q] }): ChainOffset => {
      const alike = a.id === b.id && p + q === 180; // two equal gears with their runs parallel to the line between them: the chain closes at any turn the two share
      return { across, up, links, shift: Number((closes - far).toFixed(4)) + 0, turns: alike ? [0, 0] : [least(line + 180 - p - a.first, a.step), least(line + q - b.first, b.step)] };
    });
    const turned = ({ turns }: ChainOffset): number => Math.abs(turns[0]) + Math.abs(turns[1]);
    return fits.length > 0 ? [fits.reduce((x, y) => (Math.abs(y.shift) - Math.abs(x.shift) || turned(y) - turned(x)) < 0 ? y : x)] : [];
  });
}

const upText = (v: number, grid: GridRow): string => (GRID.rows[grid].up * STUD === LEVEL && v > 0 ? `${v} (${Math.round((v * STUD) / LEVEL)} plate${v * STUD > LEVEL ? "s" : ""})` : String(v));
const show = (o: Offset, grid: GridRow): string => `${o.across} and ${upText(o.up, grid)}${o.off === 0 ? "" : `, ${Math.abs(o.off).toFixed(3)} ${o.off > 0 ? "wide" : "tight"}`}`;
const onGrid = (grid: GridRow, list: string[]): string => `- ${GRID.rows[grid].says}: ${list.join("; ") || "none"}`;

// The places of a chain, those nearest to `near` studs apart when that is asked.
function chainLines(teethA: number, teethB: number, counts: number[], near?: number): string[] {
  const [a, b] = [notched(teethA), notched(teethB)];
  if (!a || !b) return near === undefined ? [] : [`No chain runs round them: only gears of ${counts.filter(notched).join(", ")} teeth take one`];
  const list = (grid: GridRow): ChainOffset[] => chainOffsets(teethA, teethB, grid, near).slice(0, PLACES);
  const [first] = GRIDS;
  const { across, up, shift, turns } = list(first)[0];
  const k = 1 + shift / Math.hypot(across, up);
  const gear = (id: string, at: number[], turn: number): string => `s.at([${at.map((v) => Number(v.toFixed(4))).join(", ")}], { rotate: ["z", ${turn}] }, () => s.on("${id}", [0, 0, 0], "+z"))`;
  return [
    `A chain round ${a.id} and ${b.id} closes with the second to the right and up (upright: right and back) by across and up: links, shift of its axle along the line from the first, turn of each gear in degrees. The ${near === undefined ? `nearest ${PLACES}` : `${PLACES} nearest to ${near} apart`}:`,
    ...GRIDS.map((grid) => onGrid(grid, list(grid).map((o) => `${o.across} and ${o.up}: ${o.links}, ${o.shift}, ${o.turns.join(" and ")}`))),
    `The first ${GRID.rows[first].says}, each axle at its gear's point: s.chain(${gear(a.id, [0, 0, 0], turns[0])}, ${gear(b.id, [across * k, up * k, 0], turns[1])}). Upright: "y" and "+y"`,
  ];
}

// The two ends of the line over a rack's row on which the middle of a pinion of this pitch radius, LDU, meshes, in studs, where `brick` puts the rack at cell [0, 0] and level 0, or in the rack's own frame.
function pinionLine(p: CatalogPart, radius: number): [Point, Point] {
  const rack = p.gear!.rack!;
  const middle = addVec(rack.at, scaleVec(rack.normal, radius));
  const at = standing(p);
  return [-0.5, 0.5].map((k) => toStuds(worldPoint(at, addVec(middle, scaleVec(rack.along, k * rack.length))))) as [Point, Point];
}

// Which gears run on a rack, and where over every rack whose teeth the motion check follows.
function rackLines(teeth: number, gears: Gear[]): string[] {
  const [runs, others] = [true, false].map((on) => gears.filter((g) => g.teeth === teeth && SPUR_LIKE.has(g.type) === on));
  if (runs.length === 0) throw new Error(`no gear of ${teeth} teeth runs on a rack`);
  const racks = [...loadCatalog().values()].filter((p) => usable(p) && p.gear?.rack);
  const place = (p: Point): string => `(${p.map((v) => Number(v.toFixed(3)) + 0).join(",")})`;
  return [
    `${teeth}:rack: a turn of the gear moves the rack ${num((teeth * racks[0].gear!.rack!.pitchLdu) / STUD)}. Lengths are in studs.`,
    `On a rack run ${runs.map((g) => g.part.part).join(", ")}${others.length > 0 ? `; not ${others.map((g) => `${g.part.part} (${g.type})`).join(", ")}` : ""}.`,
    `The gear's shaft lies square across the row of teeth and the gear's middle on this line over it, to within ${RACK_LINE / STUD} up or down, and up to ${RACK_WIDE / STUD} higher with a warning, x right, y up, z to the front:`,
    ...racks.map((p) => `- ${p.id} ${standing(p).position.some((v) => v !== 0) ? "as `brick` puts it at cell [0, 0] and level 0" : "in its own frame"}: ${pinionLine(p, runs[0].radius).map(place).join("..")}`),
  ];
}

// The answer to `8:24`, to `16:40 12` for shafts about 12 studs apart, or to `8:rack`; null for other words.
export function lookupGears(words: string[]): string[] | null {
  const asked = /^(\d+):(?:(rack)|(\d+)(?: (\d+(?:\.\d+)?))?)$/.exec(words.join(" "));
  if (!asked) return null;
  const [teethA, teethB] = [Number(asked[1]), Number(asked[3] ?? asked[1])];
  const near = asked[4] === undefined ? undefined : Number(asked[4]);
  if (near !== undefined && !(near > 0 && near <= ASKED_MOST)) throw new Error(`shafts stand more than 0 and at most ${ASKED_MOST} studs apart, not ${asked[4]}`);
  const gears = catalogGears();
  const counts = [...new Set(gears.map((g) => g.teeth))].sort((a, b) => a - b);
  for (const n of [teethA, teethB]) if (!counts.includes(n)) throw new Error(`no gear of the catalog has ${n} teeth; there are ${counts.join(", ")}, a worm counting as 1`);
  if (asked[2]) return rackLines(teethA, gears);
  const [as, bs] = [teethA, teethB].map((n) => gears.filter((g) => g.teeth === n));
  const [wormA, wormB] = [as, bs].map((list) => list.some((g) => g.type === "worm"));
  const lines = [`${teethA}:${teethB}: ${wormA !== wormB ? `${wormA ? teethB : teethA} turns of the worm make 1 of the gear, and the gear does not turn the worm` : teethB > teethA ? `${num(teethB / teethA)} turns of the first gear make 1 of the second` : `1 turn of the first gear makes ${num(teethA / teethB)} of the second`}. Lengths are in studs.`];
  if ([as, bs].every((list) => list.some((g) => SPUR_LIKE.has(g.type)))) {
    lines.push(`Parallel shafts ${spurDistance(teethA, teethB) / STUD} apart, to within ${SPUR_TOLERANCE / STUD}; one from the other across and up, to either side:`);
    lines.push(...GRIDS.map((grid) => onGrid(grid, meshOffsets(teethA, teethB, grid).map((o) => show(o, grid)))));
  }
  const [worms, wheels] = as.some((g) => g.type === "worm") ? [as, bs] : [bs, as];
  const wheel = wheels.find((g) => SPUR_LIKE.has(g.type));
  if (wheel) for (const alike of Map.groupBy(worms.filter((g) => g.type === "worm"), (g) => g.spacedAs).values()) {
    lines.push(`Worm ${alike.map((g) => g.part.part).join(", ")}, its shaft square to the gear's and ${wormDistance(alike[0], wheel) / STUD} beside it, across or up:`);
    lines.push(...(["bricks", "beams"] as const).map((grid) => onGrid(grid, wormOffsets(alike[0], wheel, grid).map((o) => show(o, grid)))));
  }
  const crossed = new Set(crossings(teethA, teethB, gears).map(({ kind, seats }) => {
    const told = seats.map(({ id, end, from }, n) => {
      const name = kind === "bevel" ? id : gears.some((g) => g.part.part === id && g.type === "crown") ? `crown ${id}` : `${[teethA, teethB][n]} teeth`;
      return `${name}${end ? ` (${end} end)` : ""} at ${num(from)}`;
    });
    return (teethA === teethB ? told.sort() : told).join(" and "); // a pair of equal tooth counts is told once, whichever gear stands first
  }));
  if (crossed.size > 0) lines.push(`Shafts whose lines cross at a right angle, from the crossing to the middle of each gear, the end named or else either towards it${[...crossed].some((c) => c.includes("crown")) ? ", a crown gear by its toothed end, which the parts card names" : ""}: ${[...crossed].join("; ")}`);
  for (const p of loadCatalog().values()) {
    const found = usable(p) ? differentialOf(p) : null;
    if (found && [[teethA, teethB], [teethB, teethA]].some(([ring, other]) => found.ring === ring && found.drives.some((d) => d.teeth === other))) lines.push(`Differential ${p.id} has a bevel ring of ${found.ring} teeth: \`lookup part ${p.id}\` says where the gear that drives it stands`);
  }
  if (lines.length === 1) throw new Error(`no two gears of ${teethA} and ${teethB} teeth mesh`);
  return [...lines, ...chainLines(teethA, teethB, counts, near)];
}
