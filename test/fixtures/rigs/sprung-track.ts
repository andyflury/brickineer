// A flat tread on two sprockets that a crank turns, with something on a spring: a road wheel that stands clear of both runs as drawn, or the front sprocket, whose arm the spring presses outwards. Each spring is drawn two thirds of its way in.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { Sketch } from "../../../engine/src/sketch/sketch.ts";
import { built } from "../models.ts";

const LENGTH = 12; // studs between the sprockets
const TRACK = 5; // z of the tread, the frame lies behind it
const WHEEL = 5; // x of the road wheel
const OVER = 4; // y of the skirt over it

// A rail with the rear sprocket on the crank's shaft.
function frame(name: string): Sketch {
  const s = new Sketch(name, { buy: true, stepLimit: null });
  s.beam("32278", [0, 0, -1], "+x", { axis: "z", label: "rail" });
  s.on("3708", [0, 0, 2], "z", { label: "rear axle" });
  s.on("57519", [0, 0, TRACK], "z", { label: "rear" });
  s.on("3649", [0, 0, -3], "z", { label: "crank", function: "Drive" });
  return s;
}

// A post of 5 holes on the rail, its foot of two more towards the rear.
function post(s: Sketch, x: number): void {
  s.part("32526", { hole6: [x - 2, 0, 0], hole0: [x, 4, 0] }, { axis: "-z", label: "post" });
  for (const at of [x, x - 2]) s.on("2780", [at, 0, -0.5], "z");
}

// A shock absorber between a post and a hole of an arm at the same height.
function spring(s: Sketch, from: number, to: number): void {
  s.on("3673", [from, 2, 0.5], "z");
  s.part("731c05", { hole0: [from, 2, 1], hole1: [to, 2, 1] }, { axis: "z", label: "shock absorber" });
  s.on("3673", [to, 2, 1.5], "z");
}

function tracked(s: Sketch): Model {
  s.tread([0, 0, TRACK], [LENGTH, 0, TRACK], { label: "tread" });
  return built(s);
}

// The road wheel at the corner of an L-shaped arm, whose long leg stands up between the tread and the frame.
function sprungWheel(name: string, more: (s: Sketch) => void = () => {}): Model {
  const s = frame(name);
  post(s, WHEEL + 5);
  s.on("3708", [LENGTH, 0, 2], "z", { label: "front axle" });
  s.on("57519", [LENGTH, 0, TRACK], "z", { label: "front" });
  s.on("3705", [WHEEL + 2, 0, 0.5], "z", { label: "pivot" });
  s.part("32526", { hole6: [WHEEL + 2, 0, 2], hole0: [WHEEL, OVER, 2] }, { axis: "z", label: "arm" });
  s.on("3706", [WHEEL, 0, 4.5], "z", { label: "wheel axle" });
  s.on("4185c01", [WHEEL, 0, TRACK], "z", { label: "wheel" });
  spring(s, WHEEL + 5, WHEEL);
  more(s);
  return tracked(s);
}

// The spring lets the wheel down to the lower run.
export const road = (): Model => sprungWheel("sprung road wheel");

// The same with a beam on the arm over the upper run, which meets that shortly before the wheel is down.
export const skirt = (): Model => sprungWheel("skirted road wheel", (s) => {
  s.part("60483", { axlehole0: [WHEEL, OVER, 1], hole0: [WHEEL, OVER - 1, 1] }, { axis: "z", label: "skirt holder" });
  s.on("2780", [WHEEL, OVER - 1, 1.5], "z");
  s.on("3706", [WHEEL, OVER, 3.5], "z", { label: "skirt axle" });
  s.part("60483", { axlehole0: [WHEEL, OVER, TRACK], hole0: [WHEEL + 1, OVER, TRACK] }, { axis: "z", label: "skirt" });
});

// The same with a beam pinned to the arm beside the wheel and tilted towards the lower run, which it meets before the wheel does.
export const grinding = (): Model => sprungWheel("grinding road wheel", (s) => {
  s.part("60483", { axlehole0: [WHEEL, 0, 3], hole0: [WHEEL, -1, 3] }, { axis: "z", label: "holder" });
  s.on("2780", [WHEEL, -1, 3.5], "z");
  s.at([WHEEL, -1, 4], { rotate: ["z", 50] }, () => s.part("60483", { hole0: [0, 0, 0], axlehole0: [0, -1, 0] }, { axis: "z", label: "tilted beam" }));
});

// The front sprocket on an arm that hangs from a post.
export function idler(): Model {
  const s = frame("sprung idler");
  for (const x of [LENGTH - 5, LENGTH]) post(s, x);
  s.on("3705", [LENGTH, 4, 0.5], "z", { label: "pivot" });
  s.beam("32316", [LENGTH, 4, 2], "-y", { axis: "z", label: "arm" });
  spring(s, LENGTH - 5, LENGTH);
  s.on("3706", [LENGTH, 0, 4.5], "z", { label: "idler axle" });
  s.on("57519", [LENGTH, 0, TRACK], "z", { label: "idler" });
  return tracked(s);
}
