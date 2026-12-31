// A cam that a hand turns, with what rests on its rim, and with what only stands beside it, and two cams on one shaft under one follower.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { rect, Sketch } from "../../../engine/src/sketch/sketch.ts";
import type { Point, Ref } from "../../../engine/src/sketch/sketch.ts";
import { motor } from "../../../kit/mechanisms/index.ts";
import { built } from "../models.ts";

const STUD = 20; // LDU
const CREST = 39; // LDU from the hole the cam turns on to its crest
const ROUND = 19; // and to the round part of its rim, which lies on that hole
const ROD = 59.5; // LDU from the middle of an axle 6 long to its end
const BEAM = 9; // LDU from the middle of a beam to its long side
const THIN = 10; // LDU from the middle of a thin beam laid flat to its underside, with 2 LDU of play
const ROLLER = 7; // LDU, the radius of a bush
const PIVOT = [3, 2] as const; // x and y of the hinge of an arm
const DRAWN_IN = 3.9; // studs between the two ends of cylinder 19475c01 with its rod in

export interface CamOptions {
  follower?: "rod" | "bare rod" | "fork" | "arm" | "seesaw" | "roller"; // two axles that slide up and down with a beam across their tops, one axle alone, two with a second beam under the cam, a beam on a hinge, one with its hinge in the middle, or a bush at the end of such a beam; the rod by default
  crest?: boolean; // drawn with the cam's crest under it, else with its round part
  off?: number; // LDU between the two as drawn; 0
  over?: boolean; // a beam that stands 0.6 studs over the rods
  slow?: 1 | 2; // so many shafts behind the cam's, each of which turns once while the one before turns five times
  pawl?: "+z" | "-z"; // on the roller's arm: a pin in the teeth of a gear on the arm's hinge, and the way that gear goes on
  teeth?: 12 | 24; // of that gear; 12
  post?: boolean; // a bar on that gear's shaft, and a post of the frame in its way
  hung?: "3673" | "2780"; // the arm's hinge is on a short beam that this one pin holds to the frame
  lift?: boolean; // a hand moves the arm too
  wide?: number; // of the fork: LDU from the foot of the first axle to the middle of the second beam; 72
  bar?: { hole: number; degrees: number }; // the crank, turned so far from +x, beside the arm: it comes round to an axle in that hole of it
  collar?: number; // a bush on the bare rod or the fork, so many LDU over its guide while the crest is under it
  turned?: number; // degrees the whole is turned about z: at 90 the cam pushes sideways, at 180 down; 0
  sprung?: boolean; // a shock absorber from the arm, 1 stud from its hinge, to an axle 5 studs over that
  band?: "+y" | "-y"; // the beam on the rods, also on those of the fork, is said to be pressed on the cam, that way before the whole is turned
}

// A base, by default from x -3 on, and two uprights, on x 1 and 3.
function uprights(s: Sketch, long = false): void {
  const base = s.beam(long ? "41239" : "32525", [long ? -6 : -3, 0, -1], "+x", { axis: "z", label: "base" });
  for (const [x, side] of [[1, "+z"], [3, "-z"]] as const) s.join([base, s.beam("32526", [x, 4, 0], "-y", { axis: "z", up: side, label: "upright" })]);
}

// The direction from its hinge, in radians, in which an arm rests its side on what reaches so many LDU from the cam's shaft.
function armOn(rim: number, [px, py]: readonly [number, number] = PIVOT): number {
  return Math.atan2(-py, -px) - Math.asin((rim + BEAM) / (STUD * Math.hypot(px, py)));
}

// So many studs from an arm's hinge along it.
const along = (way: number, holes: number, z: number): Point => [PIVOT[0] + holes * Math.cos(way), PIVOT[1] + holes * Math.sin(way), z];

// Guides at x 1 and 3 for two axles that slide up and down, their feet so many LDU over the shaft, with a beam across their tops.
function rods(s: Sketch, rim: number, both: boolean, band?: { on: Ref; free: "+y" | "-y" }): number {
  s.part("64179", { hole8: [1, 4, 1], hole12: [3, 4, 1] }, { axis: "z", label: "guide" });
  for (const x of [1, 3]) s.on("2780", [x, 4, 0.5], "z");
  const y = (rim + ROD) / STUD;
  s.on("3706", [0, y, 3], "y", { label: "follower" });
  if (both) {
    s.on("3706", [0, y, 5], "y", { label: "second rod" });
    s.beam("6632", [0, y + 2.75, 3], "+z", { axis: "y", label: "top", ...(band ? { works: { as: "follower", ...band } } : {}) });
  }
  return y;
}

export function cam({ follower = "rod", crest = false, off = 0, over = false, slow, pawl, teeth = 12, post = false, hung, lift = false, wide = 62 + THIN, bar, collar, turned = 0, sprung = false, band }: CamOptions = {}): Model {
  const s = new Sketch("cam", { stepLimit: null, buy: true });
  s.at([0, 0, 0], { rotate: ["z", turned] }, () => {
    const fork = follower === "fork";
    uprights(s, slow === 2);
    s.on(sprung ? "3737" : fork || bar ? "3707" : "3706", [0, 0, sprung || bar ? 2.5 : fork ? 0.5 : 1.5], "z", { label: "shaft" });
    const on = s.part("6575", { axlehole1: [0, 0, 3] }, { axis: "z", up: crest ? "-y" : "+y", label: "cam" });
    const toward = ((bar?.degrees ?? (fork ? 180 : -90)) * Math.PI) / 180;
    const level = bar ? 5 : sprung ? 7 : fork ? -2.25 : 3.75; // clear of the shock absorber and of the fork
    s.beam("6632", [0, 0, level], [2 * Math.cos(toward), 2 * Math.sin(toward), level], { axis: "z", label: "crank", function: "Turn" });
    const rim = (crest ? CREST : ROUND) + off;
    const [px, py] = PIVOT;
    if (follower === "rod" || follower === "bare rod") {
      const y = rods(s, rim, follower === "rod", band && { on, free: band });
      if (over) s.beam("32316", [0, y + 2.75 + 1.35, 3], "+z", { axis: "y", label: "over" });
    } else if (fork) {
      const y = rods(s, rim, false);
      s.on("3708", [0, 2.5, 5], "y", { label: "long rod" });
      s.beam("6632", [0, y + 2.75, 3], "+z", { axis: "y", label: "top", ...(band ? { works: { as: "follower", on, free: band } } : {}) });
      s.beam("6632", [0, (rim - wide) / STUD, 5], "-z", { axis: "y", label: "bottom" });
    } else if (follower === "roller") {
      s.on(post ? "3706" : "3705", [px, py, post ? 2.5 : 1.5], "z", { label: "hinge" });
      const [long, arm, apart] = [STUD * Math.hypot(px, py), 3 * STUD, rim + ROLLER];
      const way = Math.atan2(-py, -px) - Math.acos((long ** 2 + arm ** 2 - apart ** 2) / (2 * long * arm));
      const at = (holes: number, z: number): Point => along(way, holes, z);
      s.beam("32316", at(0, 2), at(4, 2), { axis: "z", label: "arm" });
      if (!pawl) s.on("3713", [px, py, 1], "z");
      else if (teeth === 12) {
        const wheel = s.on("32270", [px, py, 1], "z", { label: "wheel" });
        s.on("3673", at(1, 1.5), "z", { label: "pawl", works: { as: "pawl", on: wheel, free: pawl } });
      } else {
        const wheel = s.on("3648", [px, py, 1], "z", { label: "wheel" });
        s.on("2780", at(2, 1.5), "z");
        s.on("18654", at(2, 1), "z", { label: "pawl", works: { as: "pawl", on: wheel, free: pawl } });
      }
      s.on("3749", at(3, 2.5), "z");
      s.on("3713", at(3, 3), "z", { label: "follower" });
      if (post) {
        s.beam("6632", [px, py, 5], "+y", { axis: "z", label: "bar" });
        s.on("3707", [4, 0, 2.5], "z", { label: "post" });
      }
    } else {
      if (hung) {
        s.beam("32523", [px, py + 2, 1], [px, py, 1], { axis: "z", label: "bracket" });
        s.on(hung, [px, py + 2, 0.5], "z");
      }
      s.on(sprung ? "3706" : "3705", [px, py, hung ? 2.5 : 1.5], "z", { label: "hinge" });
      const way = armOn(rim);
      s.beam("32525", along(way, follower === "seesaw" ? -5 : 0, 3), along(way, follower === "seesaw" ? 5 : 10, 3), { axis: "z", label: "follower", ...(lift ? { function: "Lift" } : {}) });
      if (!hung) for (const z of sprung ? [2] : [1, 2]) s.on("3713", [px, py, z], "z");
      if (bar) s.on("3705", along(way, bar.hole, 4), "z", { label: "prong" });
      if (sprung) {
        s.beam("32524", [px, py, 1], [px, py + 6, 1], { axis: "z", label: "tower" });
        for (const y of [3, 4]) s.on("2780", [px, y, 0.5], "z");
        s.on("3706", [px, py + 5, 3], "z", { label: "anchor" });
        s.on("3673", along(way, 1, 3.5), "z", { label: "eye pin" });
        s.part("731c06", { hole0: [px, py + 5, 4], hole1: along(way, 1, 4) }, { axis: "z", label: "absorber" });
      }
    }
    if (collar !== undefined) s.on("3713", [0, 4.5 + collar / STUD + 0.5, 3], "y", { label: "collar" });
    if (slow) {
      s.on("3647", [0, 0, 1], "z");
      s.on(slow === 1 ? "3705" : "3706", [-3, 0, 0], "z");
      s.on("3649", [-3, 0, 1], "z", { label: "slow" });
    }
    if (slow === 2) {
      s.on("3647", [-3, 0, -2], "z");
      s.on("3706", [-6, 0, -1], "z");
      s.on("3649", [-6, 0, -2], "z", { label: "slowest" });
    }
  });
  return built(s);
}

export interface CamPairOptions {
  apart?: number; // degrees the second cam is turned clockwise from the first; 90
  crest?: boolean; // drawn with the crest of the first under its rod, else both with their round parts
  drive?: "hand" | "motor" | "cylinder"; // a crank, an M motor behind a brick, or cylinder 19475c01 on a lever 2 studs from the shaft, drawn in; the crank by default
  arms?: boolean; // an arm on each cam, the two on one hinge and tied by an axle, in place of the rods
  third?: boolean; // beside those arms a third cam as the first, with an arm that is tied to none
}

// Two cams 2 studs apart along one shaft, over each an axle that slides up and down, with a beam across both.
export function camPair({ apart = 90, crest = false, drive = "hand", arms = false, third = false }: CamPairOptions = {}): Model {
  const s = new Sketch("cam-pair", { stepLimit: null, buy: true });
  if (drive === "motor") {
    s.layer(rect(-6, -8, 26, 13), 0, { kind: "plate", layers: 2, label: "base plate" });
    motor(s, { kind: "M", at: [0, 2.7, -1], dir: "+z", function: "Turn" });
    s.layer(rect(-2, 0, 4, 1), 2, { label: "sill" });
    s.brick("3701", [-2, 0], 5, { label: "bearing" });
    for (const x of [-1, 1]) s.on("2780", [x, 2.7, 1], "z");
  }
  s.at(drive === "motor" ? [0, 2.7, 2.5] : [0, 0, 0], {}, () => {
    uprights(s);
    s.on(third ? "3708" : "3737", [0, 0, (drive === "motor" ? 0.5 : 2.5) + (third ? (drive === "motor" ? 1 : 3) : 0)], "z", { label: "shaft" });
    if (drive === "hand") s.beam("6632", [0, 0, third ? 11 : 7], "-y", { axis: "z", label: "crank", function: "Turn" });
    if (drive === "cylinder") {
      const turn = Math.acos((5 ** 2 + 2 ** 2 - DRAWN_IN ** 2) / (2 * 5 * 2)); // of the lever, down from the line to the cylinder's foot
      const end = (z: number): Point => [2 * Math.cos(turn), -2 * Math.sin(turn), z];
      s.beam("6632", [0, 0, 6.5], end(6.5), { axis: "z", label: "lever" });
      s.on("3737", [5, 0, 3], "z", { label: "post" });
      s.on("32062", end(7), "z", { label: "lever pin" });
      s.part("19475c01", { hole1: [5, 0, 7.5], hole0: end(7.5) }, { axis: "z", extension: 0, label: "cylinder", function: "Lift" });
    }
    const first = crest ? -90 : 90;
    for (const [n, degrees] of [first, first - apart, ...(third ? [first] : [])].entries()) s.part("6575", { axlehole1: [0, 0, 3 + 2 * n] }, { axis: "z", up: [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180), 0], label: `cam ${n + 1}` });
    const rim = crest ? CREST : ROUND;
    if (arms) {
      s.on(third ? "3708" : "3707", [...PIVOT, third ? 5.5 : 2.5], "z", { label: "hinge" });
      for (const [z, label] of [[3, "follower"], [5, "second arm"], ...(third ? [[7, "third arm"] as const] : [])] as const) s.beam("32525", along(armOn(rim), 0, z), along(armOn(rim), 10, z), { axis: "z", label });
      s.on(third ? "3705" : "3706", along(armOn(rim), 8, 4), "z", { label: "tie" });
    } else rods(s, rim, true);
  });
  return built(s);
}

// As many arms on one hinge, each on a cam of its own with the crest to the right, and on the camshaft a crank that turns a rocker through a coupler, so that a loop of bars moves with it.
export function camRow(arms: number): Model {
  const s = new Sketch("cam-row", { stepLimit: null, buy: true });
  uprights(s);
  s.on("50450", [0, 0, 14.5], "z", { label: "shaft" });
  s.beam("6632", [0, 0, 30], "-y", { axis: "z", label: "crank", function: "Turn" });
  s.on("50450", [...PIVOT, 15.5], "z", { label: "hinge" });
  for (let n = 0; n < arms; n += 1) {
    s.part("6575", { axlehole1: [0, 0, 3 + 2 * n] }, { axis: "z", up: "+x", label: `cam ${n + 1}` });
    s.beam("32525", along(armOn(ROUND), 0, 3 + 2 * n), along(armOn(ROUND), 10, 3 + 2 * n), { axis: "z", label: `arm ${n + 1}` });
  }
  // The crank is 1 stud long, the coupler 4 and the rocker 3, on a pivot 3 studs beside the shaft.
  const long = Math.hypot(3, 1);
  const way = Math.atan2(-1, 3) + Math.acos((3 ** 2 + long ** 2 - 4 ** 2) / (2 * 3 * long));
  const end = (z: number): Point => [3 * Math.cos(way) - 3, 3 * Math.sin(way), z];
  s.part("60483", { axlehole0: [0, 0, 2], hole0: [0, -1, 2] }, { axis: "z", label: "crank arm" });
  s.on("3705", [-3, 0, 0.5], "z");
  s.on("3673", [0, -1, 1.5], "z");
  s.beam("32316", [0, -1, 1], end(1), { axis: "z", label: "coupler" });
  s.on("3673", end(1.5), "z");
  s.beam("32316", [-3, 0, 2], end(2), { axis: "z", label: "rocker" });
  return built(s);
}

// Two bars tied together that lie across two shafts 6 studs apart, over two cams on the first and one on the second, which three equal gears turn alike. A link to the frame holds them lengthwise, so the bars have two movements on three cams, turned clockwise by so many degrees. A band pulls them down.
export function camFloat(degrees: readonly [first: number, across: number, second: number]): Model {
  const s = new Sketch("cam-float", { stepLimit: null, buy: true });
  const y = (ROUND + BEAM) / STUD;
  const [pivot, link] = [7, 4]; // studs: where the link hangs on the base, and how long it is
  const x = pivot - Math.sqrt(link ** 2 - y ** 2);
  s.beam("32278", [-7, 0, -1], "+x", { axis: "z", label: "base" });
  for (const at of [-3, 3]) s.on("3708", [at, 0, 4.5], "z");
  s.on("3705", [0, 0, 0], "z");
  for (const at of [-3, 0, 3]) s.on("3648", [at, 0, 0], "z");
  s.beam("6632", [-3, 0, 9], "-y", { axis: "z", label: "crank", function: "Turn" });
  const [on] = ([[-3, 3, "first cam"], [3, 3, "cam across"], [-3, 5, "second cam"]] as const).map(([at, z, label], n) => {
    const up = ((90 - degrees[n]) * Math.PI) / 180;
    return s.part("6575", { axlehole1: [at, 0, z] }, { axis: "z", up: [Math.cos(up), Math.sin(up), 0], label });
  });
  s.beam("32278", [x - 11, y, 3], "+x", { axis: "z", label: "bar", works: { as: "follower", on, free: "-y" } });
  s.beam("32278", [x - 11, y, 5], "+x", { axis: "z", label: "second bar" });
  for (const at of [x - 5, x - 6]) s.on("6558", [at, y, 4], "z");
  s.on("3706", [pivot, 0, 0.5], "z", { label: "pivot" });
  s.beam("32316", [pivot, 0, 2], [x, y, 2], { axis: "z", label: "link" });
  s.on("3673", [x, y, 2.5], "z");
  return built(s);
}

// Two arms on either side of a camshaft, each over a cam of its own, the second turned clockwise from the first, on shafts that gears of 24 and 8 teeth tie to each other: the second arm swings three times as far as the first.
export function camGeared(apart: number): Model {
  const s = new Sketch("cam-geared", { stepLimit: null, buy: true });
  uprights(s);
  s.beam("32524", [-3, 2, 1], "+x", { axis: "z", label: "rail" });
  s.on("3708", [0, 0, 4.5], "z", { label: "shaft" });
  s.beam("6632", [0, 0, 9], "-y", { axis: "z", label: "crank", function: "Turn" });
  for (const [x, gear] of [[3, "3648"], [1, "3647"], [-1, "3648"], [-3, "3647"]] as const) {
    s.on(Math.abs(x) === 3 ? "3707" : "3705", [x, 2, Math.abs(x) === 3 ? 3 : 1.5], "z");
    s.on(gear, [x, 2, 2], "z");
  }
  const way = armOn(ROUND);
  for (const [n, side] of [1, -1].entries()) {
    const up = ((90 - n * apart) * Math.PI) / 180;
    const z = 3.5 + 2 * n;
    s.part("6575", { axlehole1: [0, 0, z] }, { axis: "z", up: [Math.cos(up), Math.sin(up), 0], label: `cam ${n + 1}` });
    s.beam("32449", [3 * side, 2, z], [side * (3 + 3 * Math.cos(way)), 2 + 3 * Math.sin(way), z], { axis: "z", label: `arm ${n + 1}` });
  }
  return built(s);
}

// An arm on a cam with a pawl that stands further from the hinge than where the cam lifts the arm, in a gear of 40 teeth on the hinge that goes on the way `free` says.
export function camFarPawl(free: "+z" | "-z"): Model {
  const s = new Sketch("cam-far-pawl", { stepLimit: null, buy: true });
  const pivot = [3, 1] as const;
  uprights(s);
  s.on("3706", [0, 0, 1.5], "z", { label: "shaft" });
  s.part("6575", { axlehole1: [0, 0, 2] }, { axis: "z", up: "+y", label: "cam" });
  s.beam("6632", [0, 0, 3.25], "-y", { axis: "z", label: "crank", function: "Turn" });
  s.on("3706", [...pivot, 1.5], "z", { label: "hinge" });
  const way = armOn(ROUND, pivot);
  const at = (holes: number, z: number): Point => [pivot[0] + holes * Math.cos(way), pivot[1] + holes * Math.sin(way), z];
  s.beam("40490", at(0, 2), at(8, 2), { axis: "z", label: "follower" });
  const wheel = s.on("3649", [...pivot, 1], "z", { label: "wheel" });
  s.on("2780", at(3, 1.5), "z");
  s.on("18654", at(3, 1), "z", { label: "pawl", works: { as: "pawl", on: wheel, free } });
  return built(s);
}

// A cam whose crest just passes a beam that two pins hold to the frame, one 3 studs beside the shaft and one 4 below it, a gear that turns on a shaft of its own, a lever on a hinge that points its end at it, or a bent beam on a hinge that spans it like a roof and touches it nowhere, though the line between the beam's two ends does.
export function camBeside(what: "beam" | "gear" | "lever" | "roof"): Model {
  const s = new Sketch("cam-beside", { stepLimit: null, buy: true });
  s.beam("32524", [-3, 0, 2], "+x", { axis: "z", label: "base" });
  s.beam("32526", [0, -4, 1], "+y", { axis: "z", up: "+z", label: "upright" });
  for (const x of [1, 2]) s.on("2780", [x, 0, 1.5], "z");
  s.on("3706", [0, 0, 2], "z", { label: "shaft" });
  s.beam("6632", [0, 0, 3.75], "-y", { axis: "z", label: "crank", function: "Turn" });
  if (what === "beam") {
    s.part("6575", { axlehole1: [0, 0, 3] }, { axis: "z", up: [-0.8, 0.6, 0], label: "cam" });
    s.beam("32524", [0, -4, 3], [3, 0, 3], { axis: "z", label: "beside" });
    s.on("2780", [3, 0, 2.5], "z");
    s.on("6558", [0, -4, 2], "z");
  } else if (what === "roof") {
    s.part("6575", { axlehole1: [0, 0, 3] }, { axis: "z", up: "-y", label: "cam" });
    const [side, y] = [Math.sqrt(5), (CREST + BEAM) / STUD]; // half as far as its two ends stand apart, and how high
    s.part("32526", { hole0: [side, y, 3], hole6: [-side, y, 3] }, { axis: "+z", label: "beside" });
    s.on("3673", [-side, y, 2.5], "z");
    s.beam("32525", [-side, y, 2], "+y", { axis: "z", label: "holder" });
  } else if (what === "lever") {
    s.part("6575", { axlehole1: [0, 0, 3] }, { axis: "z", up: "-y", label: "cam" });
    const [y, lean] = [(CREST + BEAM) / STUD, Math.PI / 36]; // of its lower hole, and of the lever off the upright
    s.beam("32523", [0, y, 3], [Math.sin(lean), y + Math.cos(lean), 3], { axis: "z", label: "beside" });
    s.on("3673", [Math.sin(lean), y + Math.cos(lean), 2.5], "z");
    s.beam("32525", [Math.sin(lean), y + Math.cos(lean), 2], "+y", { axis: "z", label: "holder" });
  } else {
    s.part("6575", { axlehole2: [0, 0, 3] }, { axis: "z", up: "+x", label: "cam" });
    // A gap between two of its teeth looks at the cam.
    s.at([-2, 0, 0], { rotate: ["z", 22.5] }, () => {
      s.on("3705", [0, 0, 1.5], "z");
      s.on("3647", [0, 0, 3], "z", { label: "beside" });
    });
  }
  return built(s);
}
