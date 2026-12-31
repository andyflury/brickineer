// Fixtures: one small model per check outcome, drawn by position. A test finds a part by its label.
import { finished } from "../../engine/src/dsl/finished.ts";
import type { Model, Placed } from "../../engine/src/dsl/model.ts";
import { Sketch } from "../../engine/src/sketch/sketch.ts";
import type { Point, Ref, SketchOptions } from "../../engine/src/sketch/sketch.ts";

// The model of a sketch whose steps are all closed. A fixture has no faults.
export const faultless = (s: Sketch): Model => finished(s.build(), s.name);

// The same, closing the last step with a text.
export function built(s: Sketch, text = s.name): Model {
  s.step(text);
  return faultless(s);
}

// The part of a model, or of one of its submodels, with a label.
export function labelled(m: Model, label: string): Placed {
  const p = m.flat().find((x) => x.label === label);
  if (!p) throw new Error(`${m.name} has no part labelled ${label}`);
  return p;
}

const maybe = (m: Model, label: string): Placed | null => m.parts.find((p) => p.label === label) ?? null;


// A 7L beam along z, its holes upright.
const flatBeam = (s: Sketch): Ref => s.beam("32524", [0, 0, 3], "-z", { axis: "y" });

// An axle down through a frame's hole with a gear one stud below the frame.
export function shaft(s: Sketch, [x, y, z]: Point, gear: string): void {
  s.on("3705", [x, y - 1.5, z], "y");
  s.on(gear, [x, y - 1, z], "y");
}

function pair(gearA: string, holeA: number, gearB: string, holeB: number): Model {
  const s = new Sketch("gears");
  const beam = flatBeam(s);
  shaft(s, beam.hole(holeA), gearA);
  shaft(s, beam.hole(holeB), gearB);
  return built(s);
}

export const mesh8and24 = (): Model => pair("3647", 1, "x187", 3);
export const mesh8and40 = (): Model => pair("3647", 0, "3649", 3);
export const meshTooFar = (): Model => pair("3647", 1, "32269", 3); // 8 + 20 wants 1.75 studs, sits at 2
export const meshTooClose = (): Model => pair("4019", 1, "x187", 3); // 16 + 24 wants 2.5 studs, sits at 2

// A pin in a beam, and a brick away from both.
export function floating(): Model {
  const s = new Sketch("floating");
  s.on("2780", flatBeam(s).hole(3, 0.5), "y");
  s.brick("3001", [4, -1], 0);
  return built(s);
}

// A friction pin in a cross hole.
export function pinInCross(): Model {
  const s = new Sketch("pin-in-cross");
  s.part("2780", { end0: s.beam("60483", [0, 0, 0], "+x").hole("axlehole0") }, { axis: "z" });
  return built(s);
}

// Two beams crossed at one height round one pin, sharing the volume of one hole's block.
export function realCollision(): Model {
  const s = new Sketch("collision");
  flatBeam(s);
  s.on("2780", [0, 0.5, 0], "y");
  s.beam("32524", [-3, 0, 0], "+x", { axis: "y" });
  return built(s);
}

export function overInventory(options: SketchOptions = {}): Model {
  const s = new Sketch("over", { stepLimit: null, ...options });
  shaft(s, flatBeam(s).hole(0), "27938"); // none owned
  for (let i = 0; i < 8; i += 1) s.on("3649", [10, 0, i], "z"); // 7 scanned
  for (let i = 0; i < 71; i += 1) s.on("2780", [20, 0, 2 * i], "z"); // 94 estimated, limit 70
  s.brick("3933b", [30, 0], 0); // unverified status
  return built(s);
}

// Three 16 tooth gears on an equilateral triangle, each pair at 2 studs: an odd loop. The third hangs on a beam that swings about the first one's axle, unless `held` pins that beam to the other with a second one.
export function lockedTriangle(held = false): Model {
  const s = new Sketch("triangle");
  const lower = flatBeam(s);
  shaft(s, lower.hole(1), "4019");
  const upper = s.beam("32524", [0, -2, 2], [Math.sqrt(3), -2, 1], { hole: 1, axis: "y" });
  shaft(s, lower.hole(3), "4019");
  s.on("3705", upper.hole(3, 1.5), "y");
  s.on("4019", upper.hole(3, 1), "y");
  if (held) {
    s.on("2780", [0, -0.5, -2], "y");
    s.on("2780", [2 * Math.sqrt(3), -1.5, 0], "y");
    s.beam("32316", [0, -1, -2], [2 * Math.sqrt(3), -1, 0], { axis: "y" });
  }
  return built(s);
}

// A 1 x 16 Technic brick along x, its middle at the origin, and a motor on it whose axle points to the front 2 studs above the brick's holes and carries an 8t.
export function motorBrick(s: Sketch): void {
  s.beam("3703", [-7, -0.5, 0], "+x", { label: "brick" });
  s.brick("58120c01", [-4, -5.5], 0, { label: "motor" });
  s.on("3705", [-3, 1.5, 1.5], "z", { label: "input" });
  s.on("3647", [-3, 1.5, 1], "z");
}

// Motor 8t drives a 24t idler below it, which drives a 40t output: ratio 5, same direction. `more` draws further parts; `idler` is the 24t.
export function threeGearTrain(more: (s: Sketch, output: Ref) => void = () => {}, idler = "x187"): Model {
  const s = new Sketch("train", { stepLimit: null });
  motorBrick(s);
  s.on("3705", [-3, -0.5, 1.5], "+z", { label: "idler" });
  s.on(idler, [-3, -0.5, 1], "z", { label: "idler gear" });
  const output = s.on("3705", [1, -0.5, 1.5], "+z", { label: "output" });
  s.on("3649", [1, -0.5, 1], "z", { label: "wheel" });
  more(s, output);
  return built(s, "Train");
}

// threeGearTrain with two meshing 8t on 2L axles in round holes of its 40t output, on parallel lines either side of its turning axis.
export function carriedGears(): { m: Model; wheel: Placed; gears: Placed[] } {
  const m = threeGearTrain((s) => {
    for (const [x, label] of [[1.5, "right"], [0.5, "left"]] as const) {
      s.on("32062", [x, -2, 1.5], "z");
      s.on("3647", [x, -2, 2.25], "z", { label });
    }
  });
  return { m, wheel: labelled(m, "wheel"), gears: [labelled(m, "right"), labelled(m, "left")] };
}

// The motor's 8t driving `gear`, a 24t, on an axle through the brick, with a thin liftarm on that axle hanging down in front of it and an axle out of the brick two holes along on each side, each with a bush level with the liftarm; `stops` says which bushes are marked stop. `obstacle`: the left axle has a 16t nearer the brick instead of the bush, and the axle is marked stop.
export function stoppedArm(gear: string, stops: [boolean, boolean], obstacle = false): Model {
  const s = new Sketch("stopped-arm", { stepLimit: null });
  motorBrick(s);
  s.on("3705", [-3, -0.5, 1.5], "z");
  s.on(gear, [-3, -0.5, 1], "-z"); // the sweep counts its angles about the gear's axis
  s.beam("6632", [-3, -0.5, 2.25], "-y", { axis: "z" });
  [-5, -1].forEach((x, i) => {
    const blocked = obstacle && i === 0;
    s.on("3705", [x, -0.5, 1.5], "z", { stop: blocked });
    if (blocked) s.on("4019", [x, -0.5, 2.1], "z");
    else s.on("3713", [x, -0.5, 2.5], "z", { stop: stops[i] });
  });
  return built(s);
}

// Two rows of Technic bricks 2 studs apart, with the front of a motor at the back of the upper row, held by two pins either side of its output at [2, 1.5]. A servo motor lies on its side, its holes in line with the pins.
export function pinnedMotor(s: Sketch, motor: string): void {
  s.beam("3703", [-7, -0.5, 0], "+x");
  for (const level of [0, 1]) s.brick("3460", [-4, -0.5], level);
  s.beam("3703", [-7, 1.5, 0], "+x");
  for (const x of [1, 3]) s.on("2780", [x, 1.5, 0.5], "z");
  if (motor === "99498c01") s.on(motor, [2, 1.5, 2], "z", { up: "-x", front: "-z" });
  else s.on(motor, [2, 1.5, 1], "z", { up: "+y", front: "-z" });
  s.on("3705", [2, 1.5, -0.5], "z");
}

// Motor on a two-row frame, crank 40, link 40, rocker 100: the crank pulls the link straight long before half a turn. `hinged` adds a 1 x 3 liftarm hinged on the rocker's hole 3 by one pin.
export function bindingLinkage({ motor = "58120c01", hinged = false }: { motor?: string; hinged?: boolean } = {}): Model {
  const s = new Sketch("binding", { stepLimit: null });
  pinnedMotor(s, motor);
  s.beam("32184", [2, 1.5, -1], "-x", { label: "crank" });
  s.on("4519", [0, 1.5, -2], "z");
  s.beam("32523", [0, 1.5, -2], "-y", { label: "link" });
  s.on("2780", [0, -0.5, -1.5], "z");
  s.on("2780", [-5, -0.5, -0.5], "z");
  s.beam("32524", [-5, -0.5, -1], "+x", { label: "rocker" });
  if (hinged) {
    s.on("2780", [-2, -0.5, -1.5], "z", { label: "hinge" });
    s.beam("32523", [-2, -0.5, -2], "+x", { label: "hinged" });
  }
  return built(s);
}

// XL-motor on two pins in a Technic brick, its 8t driving a 24t on an axle two holes along: ratio 3.
export function xlGearPair(): Model {
  const s = new Sketch("xl-pair", { stepLimit: null });
  pinnedMotor(s, "58121c01");
  s.on("3647", [2, 1.5, -1.5], "z");
  s.on("3705", [4, 1.5, -1.5], "z");
  s.on("x187", [4, 1.5, -1.5], "z");
  return built(s);
}

// A servo motor facing the front on two pins in an upright 7L beam, whose middle hole is on the line of its output.
function pinnedServo(s: Sketch, does?: string): void {
  s.on("99498c01", [0, 0, -1.5], "z", { up: "+y", front: "+z", function: does });
  for (const y of [1, -1]) s.on("2780", [0, y, 0], "z");
  s.beam("32524", [0, 3, 0.5], "-y", { axis: "z", label: "near" });
}

// An 8t on the axle at the origin and a 24t on an axle two studs above it.
function servoGears(s: Sketch): void {
  s.on("3647", [0, 0, 2], "z");
  s.on("3705", [0, 2, 2], "z");
  s.on("x187", [0, 2, 2], "z");
}

// Servo motor on two pins in a 7L beam and an axle in its output face `face`, whose 8t drives a 24t on an axle through the beam: ratio 3. Face axlehole0 is the front, its axle through the beam's middle hole; axlehole1 the back, the gears behind the motor. `arm`: a thin liftarm on the front axle before the gears, turned this many degrees from pointing at the 24t's axle.
export function servoGearPair(face: "axlehole0" | "axlehole1", arm?: number): Model {
  const s = new Sketch("servo-pair");
  pinnedServo(s);
  if (face === "axlehole0") {
    s.on("3705", [0, 0, 1], "z");
    servoGears(s);
  } else {
    s.on("3706", [0, 0, -5], "z");
    s.on("3647", [0, 0, -7.5], "z");
    s.on("3737", [0, -2, -4], "z");
    s.on("x187", [0, -2, -7.5], "z");
  }
  if (arm !== undefined) s.at([0, 0, 2.75], { rotate: ["z", arm] }, () => s.beam("6632", [0, 0, 0], "+y", { axis: "z" }));
  return built(s);
}

// servoGearPair with a second 7L beam on the far end of both axles, the two beams joined by nothing else. `gears`: the 8t and the 24t on the axles between the beams, else the axles are bare. `more` draws further parts.
export function wallsOnShafts(gears: boolean, more: (s: Sketch) => void = () => {}): { m: Model; walls: Placed[]; shafts: Placed[] } {
  const s = new Sketch("walls-on-shafts");
  pinnedServo(s);
  s.on("3705", [0, 0, 1], "z", { label: "input" });
  s.on("3705", [0, 2, 2], "z", { label: "output" });
  if (gears) {
    s.on("3647", [0, 0, 1.5], "z");
    s.on("x187", [0, 2, 1.5], "z");
  }
  s.beam("32524", [0, 3, 2.5], "-y", { axis: "z", label: "far" });
  more(s);
  const m = built(s);
  return { m, walls: [labelled(m, "near"), labelled(m, "far")], shafts: [labelled(m, "input"), labelled(m, "output")] };
}

// The three gear train standing on three bricks, with a string wound on its output axle at radius 1 stud, leaving the axle sideways and running `drop` LDU straight down to a hung brick.
export function winch(drop: number): { m: Model; weight: Placed } {
  const m = threeGearTrain((s, output) => {
    for (const level of [-6, -9, -12]) s.brick("3001", [-2, -1.5], level);
    s.hang("3700", "hole0", s.string([[output, "axle0"], [2, -0.5, 1.5], [2, -0.5 - drop / 20, 1.5]]), { label: "weight" });
  });
  return { m, weight: labelled(m, "weight") };
}

// An arm on the output axle with an axle at its end, and a post above the output that a bar turning with the arm reaches. A bar that hangs on the end axle stands clear of the end of the output axle.
export function armWithBar(hang: "down" | "up" | "rigid"): { m: Model; bar: Placed; post: Placed } {
  const m = threeGearTrain((s) => {
    s.beam("6632", [1, -0.5, 1.75], "+x", { axis: "z" });
    for (const level of [0, 3, 6]) s.brick("3701", [-1, -0.5], level);
    if (hang === "rigid") {
      s.on("3705", [3, -0.5, 3.5], "z");
      s.on("3705", [1, 3.1, 1.5], "z", { label: "post" });
      s.beam("3702", [1, -0.5, 3], "+x", { up: "-y", label: "bar" });
    } else {
      s.on("3706", [3, -0.5, 4.6], "z");
      s.on("3707", [1, 3.1, 3.5], "z", { label: "post" });
      s.beam("3702", [3, -0.5, 4.5], hang === "up" ? "+y" : "-y", { axis: "z", up: hang === "up" ? "+x" : "-x", label: "bar" });
    }
  });
  return { m, bar: labelled(m, "bar"), post: labelled(m, "post") };
}

export function twoPins(): Model {
  const s = new Sketch("two-pins");
  const beam = flatBeam(s);
  for (const n of [2, 3]) s.on("2780", beam.hole(n, 0.5), "+y");
  s.beam("32524", [0, 1, 3], "-z", { axis: "y" });
  return built(s);
}

// Two 7L beams as chords, a 5L beam upright at each end, each upright held by one pin in each chord. `diagonal`: a 7L beam behind the lower chord from its hole1 to the upper chord's hole4, one pin in each. `more` draws further parts.
export function truss(diagonal: boolean, more: (s: Sketch) => void = () => {}): { m: Model; bars: Placed[] } {
  const s = new Sketch("truss", { stepLimit: null });
  s.beam("32524", [0, 0, 3], "-z", { axis: "y", label: "lower" });
  for (const [z, label] of [[3, "front"], [-3, "back"]] as const) {
    s.on("2780", [0, 0.5, z], "y");
    s.beam("32316", [0, 1, z], "-x", { axis: "y", label });
  }
  s.on("2780", [-4, 0.5, 3], "y");
  s.beam("32524", [-4, 0, 3], "-z", { axis: "y", label: "upper" });
  s.on("2780", [-4, 0.5, -3], "y");
  if (diagonal) {
    s.on("2780", [0, -0.5, 2], "y");
    s.beam("32524", [0, -1, 2], [-4, -1, -1], { axis: "y", label: "brace" });
    s.on("2780", [-4, -0.5, -1], "y");
  }
  more(s);
  const m = built(s);
  return { m, bars: ["lower", "front", "back", "upper", ...(diagonal ? ["brace"] : [])].map((l) => labelled(m, l)) };
}

// A 7L beam, a 5L beam pinned to its hole0 on one side and a 7L beam pinned to its hole3 on the other, the two outer beams joined by a 3L pin: three single pins on three parallel lines, a triangle.
export function pinTriangle(): { m: Model; bars: Placed[] } {
  const s = new Sketch("pin-triangle");
  s.beam("32524", [0, 0, 3], "-z", { axis: "y", label: "lower" });
  s.on("2780", [0, 0.5, 3], "y");
  s.beam("32316", [0, 1, 3], "-x", { axis: "y", label: "upright" });
  s.on("2780", [0, -0.5, 0], "y");
  s.beam("32524", [0, -1, 0], [-4, -1, 3], { axis: "y", label: "brace" });
  s.on("6558", [-4, 0, 3], "y");
  const m = built(s);
  return { m, bars: ["lower", "upright", "brace"].map((l) => labelled(m, l)) };
}

// A four-bar of a base, a top and a bar at each end, each held by one pin at either end; on the left a bar on each of the `sides` of the base, on the same two lines. `bars`: base, left, right and top.
export function doubledBar(sides: number[]): { m: Model; bars: Placed[] } {
  const s = new Sketch("doubled-bar");
  s.beam("40490", [0, 0, 0], "+x", { axis: "y", label: "base" });
  s.beam("32523", [3, 0, 4], "+x", { axis: "y", label: "top" });
  const bar = (x: number, dx: number, side: number, label: string): void => {
    s.beam("32524", [x, side, 0], [x + dx, side, 4], { axis: "y", label });
    for (const at of [[x, side / 2, 0], [x + dx, side / 2, 4]] as [number, number, number][]) s.on("2780", at, "y");
  };
  for (const side of sides) bar(0, 3, side, side > 0 ? "left" : "double");
  bar(8, -3, 1, "right");
  const m = built(s);
  return { m, bars: ["base", "left", "right", "top"].map((l) => labelled(m, l)) };
}

export function onePin(): Model {
  const s = new Sketch("one-pin");
  s.on("3673", flatBeam(s).hole(2, 0.5), "y");
  s.beam("32524", [0, 1, -1], "+z", { axis: "y" });
  return built(s);
}

export function clean(): Model {
  const s = new Sketch("clean");
  s.brick("3001", [-2, -1], -3);
  s.brick("3020", [-2, -1], 0);
  s.step("Platte");
  s.brick("3700", [-1, 0], 1);
  s.brick("3020", [-2, -1], -4);
  s.brick("3004", [0, -1], -7);
  s.step("Steine");
  s.on("2780", [0, 1.1, 1], "z");
  s.beam("32523", [0, 2.1, 1.5], "-y", { axis: "z" });
  return built(s, "Balken");
}

// A Technic brick, a plate on it and a pin: reused and mirrored as one side.
export function sideSketch(): Sketch {
  const s = new Sketch("side");
  s.beam("3701", [-1, -0.5, 0], "+x", { label: "brick" });
  s.brick("3020", [-2, -1.5], 0);
  s.step("Platte auf den Stein");
  s.on("2780", [-1, -0.5, 0.5], "z");
  s.step("Pin einstecken");
  return s;
}

export const side = (): Model => faultless(sideSketch());

// A beam with a pinned arm submodel; with strands, one string through the beam to a free point, one in the arm and one over both.
export function strung(strands: boolean): Model {
  const arm = new Sketch("arm");
  const armBeam = arm.beam("32524", [0, 0, 3], "-z", { axis: "y", color: 4 });
  arm.on("2780", armBeam.hole(0, 0.5), "y");
  if (strands) arm.string([[armBeam, "hole0"], [armBeam, "hole6"]], { color: 15 });
  arm.step("Arm");
  const s = new Sketch("strung");
  const beam = flatBeam(s);
  if (strands) s.string([[beam, "hole0"], [beam, "hole6"], [7, -5, 0]]);
  s.step("Balken");
  const placed = s.place(arm, [0, 1, 0], { rotate: ["x", 180] });
  if (strands) s.string([[beam, "hole0"], [placed.of(armBeam), "hole6"], [0, -10, 0]], { color: 1 });
  return built(s, "Arm anstecken");
}

// A beam with a string from its end hole down to a brick with a pinned beam, hung on the string or placed unheld at its end.
export function hanging(hung: boolean): Model {
  const s = new Sketch("hanging");
  const boom = flatBeam(s);
  s.step("Ausleger");
  const string = s.string([[boom, "hole0"], [0, 0, 3], [0, -7.5, 3]]);
  if (hung) s.hang("3700", "hole0", string, { color: 4 });
  else s.part("3700", { hole0: [0, -7.5, 3] }, { axis: "z", up: "+y", color: 4 });
  s.on("2780", [0, -7.5, 3.5], "z");
  s.beam("32524", [0, -10.5, 4], "+y", { axis: "z" });
  return built(s, "Gewicht anhängen");
}

// A pivot, an arm and an actuator between them, all in planes across y: a ground liftarm 32278 with the base pin B at its hole 0 and the pivot P at its hole 13; an arm 32278 pinned at P by its hole 0, its hole 8 at C; the actuator's hole1 on the pin at B and its hole0 on a pin in the arm at C. The housing points so that its input's line passes through J, 1 stud to the motor's side of B and 3.52 studs beyond it along the ground liftarm, and the arm meets the rod there at extension 46.5, near the middle of the stroke. Over the stroke the two lines cross up to 0.5 stud nearer to the motor and 0.1 further from it, and the joint slides along the motor's axle by as much. The ground liftarm and the arm sit in the layers either side of the actuator. Options:
// - drive: a motor on a mount rigid with the ground liftarm, an axle in its output along z through J, a universal joint 62520c01 centred at J bent onto the actuator's input line, and a 4L axle from the joint into the input, seated `seat` studs deep, by default as deep as in the joint.
// - second: a second actuator in the layer beyond the arm, on axles through B and C: "alike" lowers the motor by one layer and drives both inputs through their own joints from axles in its face holes either side of its output, each geared to it 8:8; "offset" pins the second's rod two holes further out along the arm, driven the same way; "opposite" drives the first from the motor's output and the second from a 16 tooth gear on the first's input axle, past the housings' base brackets, meshing one on its own; "idle" leaves the second's input empty.
// - hinged: a 1 x 5 liftarm hinged on the arm's hole 5 by one pin.
// - obstacle: a brick 3001 the arm reaches only near full extension.
// - long: the joint is a 9244c01, half a stud longer each way: the motor's axle stands on the bottom of its yoke, and the stroke pushes it further.
export interface ArmOptions {
  drive?: "58121c01" | "99498c01";
  seat?: number;
  second?: "alike" | "offset" | "opposite" | "idle";
  hinged?: boolean;
  obstacle?: boolean;
  long?: boolean;
}

export interface ArmFixture {
  m: Model;
  ground: Placed;
  arm: Placed;
  actuator: Placed;
  second: Placed | null;
  motor: Placed | null;
  joint: Placed | null;
  axle: Placed | null; // between the joint and the actuator's input
  hinged: Placed | null;
  extension: number; // the actuator's, as built
}

const [BX, BZ] = [0, 7]; // the base pin B
const [PX, PZ] = [0, -6]; // the pivot P
const [JX, JZ] = [-1, 10.52]; // the universal joint's centre J
const ARM = 8; // studs from P to the rod pin C
const GEAR_OUT = 1.5; // studs from the input face to the riding gears, past the housing's base bracket

// The rod pin C of the actuator pinned at B whose input's line passes through J: hole1 is 1 stud off the input's line and 1 stud behind the input's middle, and hole0 lies on that line.
function rodPin(): [x: number, z: number] {
  const [dx, dz] = [BX - JX, BZ - JZ];
  const square = dx ** 2 + dz ** 2;
  const along = Math.sqrt(square - 1);
  const [ux, uz] = [(along * dx - dz) / square, (along * dz + dx) / square]; // from J into the input
  const [qx, qz] = [JX - PX, JZ - PZ];
  const b = qx * ux + qz * uz;
  const reach = -b + Math.sqrt(b ** 2 - (qx ** 2 + qz ** 2 - ARM ** 2));
  return [JX + reach * ux, JZ + reach * uz];
}

const AXLES: Record<number, string> = { 2: "32062", 3: "4519", 4: "3705", 5: "32073" };

// A universal joint from an axle along z at x JX to an actuator's input: its cross's centre where the axle's line meets the input's line, its far yoke turned onto the input's line, and the longest axle that fits between the bottoms of the two, seated `seat` studs deep in the input, by default as deep as in the yoke.
function jointTo(s: Sketch, input: Ref, { seat, long: longer = false }: ArmOptions = {}): void {
  const [id, opening] = longer ? ["9244c01", 2] : ["62520c01", 1.5]; // of a yoke, studs from the cross's centre
  const out = (studs: number): Point => input.hole("axlehole0", 0.5 + studs); // so far out of the input's face
  const [face, next] = [out(0), out(1)];
  const inward: Point = [face[0] - next[0], face[1] - next[1], face[2] - next[2]];
  const gap = (face[0] - JX) / inward[0];
  const bare = gap - opening; // between the two openings
  const long = Math.max(...Object.keys(AXLES).map(Number).filter((l) => l <= bare + 2));
  s.on(AXLES[long], out(long / 2 - (seat ?? (long - bare) / 2)), inward, { label: "axle" });
  s.on(id, out(gap), "+z", { up: "+x", bend: [(Math.acos(-inward[2]) * 180) / Math.PI, 0], label: "joint" });
}

// A mount rigid with the ground liftarm and a motor on it whose output's line is at x JX, `y` high. The servo and the lowered XL-motor stand on a plate under the mount.
function motorStand(s: Sketch, drive: "58121c01" | "99498c01", y: number): void {
  const pin = (x: number, level: number, z: number): Ref => s.on("2780", [x, level, z], "y");
  pin(0, -0.5, 4);
  pin(0, -0.5, 3);
  s.beam("60484", [1, -1, 5], "-x", { axis: "-y" });
  pin(0, -0.5, 6);
  s.beam("60484", [-2, -1, 6], "+x", { axis: "-y" });
  for (const z of [7, 8, 5]) pin(-1, -1.5, z);
  s.beam("32278", [-1, -2, 19], "-z", { axis: "y" });
  const xl = drive === "58121c01";
  if (xl && y === 1) for (const z of [14, 19]) pin(-1, -1.5, z);
  else {
    for (const z of [16, 17]) pin(-1, -1.5, z);
    s.beam("32524", [-1, -1, 20], "-z", { axis: "y" });
    for (const z of [14, xl ? 19 : 18]) pin(-1, -0.5, z);
  }
  s.on(drive, [JX, y, xl ? 14 : 15], "-z", { up: "+x", label: "motor" });
}

export function actuatorArm(o: ArmOptions = {}): ArmFixture {
  const s = new Sketch("actuator-arm", { stepLimit: null, buy: true });
  const two = o.second !== undefined;
  const [cx, cz] = rodPin();
  s.beam("32278", [BX, 0, BZ], "-z", { axis: "y", label: "ground" });
  if (two) s.on("3705", [BX, 1.5, BZ], "y");
  else s.on("2780", [BX, 0.5, BZ], "y");
  s.on("6558", [PX, 1, PZ], "+y");
  const arm = s.beam("32278", [PX, 2, PZ], [cx, 2, cz], { axis: "y", label: "arm" });
  if (two) s.on("4519", [cx, 2, cz], "y");
  else s.on("2780", [cx, 1.5, cz], "y");
  const ram = (level: number, [x, , z]: Point, label: string): Ref => s.part("61927c01", { hole1: [BX, level, BZ], hole0: [x, level, z] }, { axis: "-y", label });
  const first = ram(1, [cx, 1, cz], "actuator");
  if (o.second === "offset") s.on("2780", arm.hole(10, 0.5), "y");
  const second = two ? ram(3, arm.hole(o.second === "offset" ? 10 : ARM), "second") : null;
  s.step("Arm");
  if (o.drive) {
    const low = o.second === "alike" || o.second === "offset";
    const y = low && o.drive === "58121c01" ? 2 : 1;
    motorStand(s, o.drive, y);
    s.step("Motor");
    s.on("4519", [JX, y, 13], "z");
    if (low && second) {
      s.on("4519", [JX, 1, 13], "z");
      if (o.second === "offset") s.on("3705", [JX, 3, 12.5], "z");
      else s.on("4519", [JX, 3, 13], "z");
      for (const level of [2, 1, 3]) s.on("3647", [JX, level, 13], "z");
      jointTo(s, first, o);
      jointTo(s, second);
    } else {
      jointTo(s, first, o);
      if (second && o.second === "opposite") {
        const [face, next] = [second.hole("axlehole0", 0.5), second.hole("axlehole0", 1.5)];
        const line: Point = [next[0] - face[0], 0, next[2] - face[2]];
        s.on("4019", first.hole("axlehole0", 0.5 + GEAR_OUT), line);
        s.on("4519", second.hole("axlehole0", 1), line);
        s.on("4019", second.hole("axlehole0", 0.5 + GEAR_OUT), line);
      }
    }
    s.step("Antrieb");
  }
  if (o.hinged) {
    s.on("2780", arm.hole(5, 0.5), "y");
    s.beam("32316", arm.hole(5, 1), arm.hole(0, 1), { axis: "y", label: "hinged" });
    s.step("Gelenk");
  }
  if (o.obstacle) {
    s.brick("3001", [9, -7.9], 3.5, { label: "obstacle" });
    s.step("Stein");
  }
  const m = faultless(s);
  const actuator = labelled(m, "actuator");
  return {
    m, actuator, ground: labelled(m, "ground"), arm: labelled(m, "arm"), second: maybe(m, "second"), motor: maybe(m, "motor"),
    joint: maybe(m, "joint"), axle: maybe(m, "axle"), hinged: maybe(m, "hinged"), extension: actuator.part.slide!.at,
  };
}

// A floor carrying the titled assembly "Deck", which carries the titled assembly "Top", and beside it a servo, which drives the function "Gripper", turning an 8t that drives a 24t.
export function nestedServo(): { m: Model; titles: string[] } {
  const top = new Sketch("top", { title: "Top" });
  top.brick("3460", [-4, -0.5], -1);
  top.step("Lay the top plate");
  const deck = new Sketch("deck", { title: "Deck" });
  deck.brick("3036", [-4, -3], -1);
  deck.step("Lay the deck plate");
  deck.place(top, [0, 0.4, 2.5]);
  deck.step("Set the top on the deck");
  const s = new Sketch("live");
  s.brick("3036", [-4, -3], -1);
  s.step("Lay the floor");
  s.place(deck, [0, 0.4, 0]);
  s.step("Set the deck on the floor");
  pinnedServo(s, "Gripper");
  s.on("3705", [0, 0, 1], "z");
  servoGears(s);
  return { m: built(s, "Pin the servo to the beam and put the gears on"), titles: ["Deck", "Top"] };
}
