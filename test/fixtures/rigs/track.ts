// A tread round two sprockets and any further wheels, each drawn with its middle in the tread's plane and each sprocket turned as the call says.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { Sketch } from "../../../engine/src/sketch/sketch.ts";
import type { Dir, Point, TreadLaid, TreadWheel } from "../../../engine/src/sketch/sketch.ts";
import { built } from "../models.ts";

export interface Track {
  front: TreadWheel;
  round?: TreadWheel[];
  axis?: Dir; // of the wheels, and of the tread
  drawn?: { front?: TreadWheel; round?: TreadWheel[]; turns?: number[] }; // what is drawn otherwise than the tread is laid for
}

// Wheels of one part at these x, all at one height.
export const wheelsAt = (id: string, y: number, ...xs: number[]): [string, Point][] => xs.map((x) => [id, [x, y, 0]]);

// The wheels of set 8275, and those of a small track, both with raised ends.
export const SET_TRACK = { front: [24, 0, 0], round: [...wheelsAt("42610", -2, 4, 8, 10, 14, 16, 20), ...wheelsAt("42610", 4, 9, 15)] } satisfies Track;
export const SMALL_TRACK = { front: [20, 0, 0], round: [...wheelsAt("42610", -2, 4, 8, 12, 16), ...wheelsAt("42610", 3, 8, 12)] } satisfies Track;

// The tread alone with its wheels, the rear sprocket 57519 at the origin. `shaft`: also draws what a wheel turns on, in the frame its sprocket is turned in.
export function treadRound(s: Sketch, { front, round = [], axis = "z", drawn = {} }: Track, shaft: () => void = () => {}): TreadLaid {
  const laid = s.tread([0, 0, 0], front, { round, axis, label: "tread" });
  const turns = drawn.turns ?? laid.turns;
  const wheels = [[0, 0, 0] as TreadWheel, drawn.front ?? front, ...(drawn.round ?? round)].map((w) => (typeof w[0] === "string" ? w as [string, [number, number, number]] : ["57519", w as [number, number, number]] as const));
  const letter = String(axis).at(-1) as Dir;
  wheels.forEach(([id, at], n) => s.at(at, { rotate: [letter, turns[n] ?? 0] }, () => {
    s.on(id, [0, 0, 0], letter, { label: ["rear", "front"][n] ?? "wheel" });
    shaft();
  }));
  return laid;
}

// The same on a frame of beams behind it that holds an axle for every wheel: rails with a hole at each whole x from 0 to 25, one at the height of each row of wheels, and three posts of 7 holes up from the lowest, clear of the wheels at x 2, 11 and 22.
export function trackOnFrame(track: Track): { model: Model; laid: TreadLaid } {
  const s = new Sketch("track", { buy: true, stepLimit: null });
  const laid = treadRound(s, track, () => s.on("3706", [0, 0, -1.5], "z", { label: "axle" }));
  const rows = [...new Set([0, ...(track.round ?? []).map((w) => (w as [string, [number, number, number]])[1][1])])].sort((a, b) => a - b);
  for (const y of rows) {
    s.beam("32278", [0, y, -3.5], "+x", { label: "rail" });
    s.beam("32525", [15, y, -3.5], "+x", { label: "rail" });
    for (const x of [2, 11, 22]) s.on("2780", [x, y, -4], "z");
  }
  for (const x of [2, 11, 22]) s.beam("32524", [x, rows[0], -4.5], "+y", { axis: "z", label: "post" });
  return { model: built(s), laid };
}
