// The arm of a robot a blind design run drew: a motor bends its elbow through a slip clutch and a worm, a servo drives a shaft through a universal joint in the elbow, and the pinion on it moves the two racks of a gripper, each on two rails in round holes.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { Sketch } from "../../../engine/src/sketch/sketch.ts";
import { faultless } from "../models.ts";

// Arm frame: shoulder (0, 0), elbow (24, 0); gripper shaft y 0 z 0, elbow shaft y 3 z 1; motor faces x -3.5, gears x -3.
// Forearm frame: elbow (0, 0); gripper shaft y 0 z 0; racks x 13.
const E = 24;
const YELLOW = 14, WHITE = 15, ORANGE = 25, LG = 71, BLACK = 0;
const SIDES = [1, -1];

function rackBar() {
  const s = new Sketch("rack-bar", { title: "Rack" });
  s.at([12.5, 2.7, -6], { rotate: [[1, 0, 1], 180] }, () => {
    s.brick("3895", [0, 0], 0, { color: YELLOW, label: "rack bar" });
    s.brick("3710", [4, 0], 3, { color: BLACK, label: "rack plate" });
    s.brick("3743", [4, 0], 4, { color: LG, label: "rack" });
  });
  for (const z of [5, -5]) {
    s.on("2780", [12.5, 2, z], "x");
    s.part("6536", { axlehole0: [12, 1, z], hole0: [12, 2, z] }, { axis: "z", label: "rack holder" });
  }
  s.step("Lay the plate and the rack on the brick and pin the two holders on");
  return s;
}

function claw() {
  const s = new Sketch("claw", { title: "Claw" });
  s.part("32009", { hole0: [10, 0, 6], hole7: [17, 0, 3] }, { axis: "y", up: "-y", color: WHITE, label: "claw" });
  for (const v of SIDES) s.beam("32523", [17, v, 2], "+z", { axis: "y", color: YELLOW, label: "fingertip" });
  s.on("6558", [17, 0, 3], "y");
  s.on("4519", [17, 0, 2], "y");
  s.on("32062", [9, 0.5, 6], "y");
  s.on("2780", [11, 0.5, 6], "y");
  for (const x of [10, 12]) s.part("6536", { axlehole0: [x, 1, 6], hole0: [x - 1, 1, 6] }, { axis: "z", label: "claw holder" });
  s.step("Build the claw with its fingertips and two holders");
  return s;
}

function forearm(grip: number) {
  const s = new Sketch("forearm", { title: "Forearm with gripper" });
  for (const z of SIDES) for (const v of SIDES) s.beam("41239", [0, v, 2 * z], "+x", { color: ORANGE, label: "forearm beam" });
  s.on("3649", [0, 0, 1], "z", { label: "elbow gear", color: LG });
  for (const v of SIDES) s.on("43093", [0, v, 1.5], "z");
  s.beam("32523", [0, -1, -1], "+y", { color: YELLOW, label: "elbow plate" });
  for (const v of SIDES) s.on("2780", [0, v, -1.5], "z");
  s.step("Pin the large gear and the elbow plate to the four long beams");
  for (const x of [3, 7, 11]) {
    for (const v of SIDES) {
      s.on(x === 3 ? "44294" : "32073", [x, v, 0], "z", { label: "cross axle" });
      for (const z of [1, -1]) s.on("3713", [x, v, z], "z");
      if (x === 3) for (const z of [3, -3]) s.on("3713", [x, v, z], "z");
    }
    s.part("32184", { axlehole0: [x, 1, 0], hole0: [x, 0, 0] }, { axis: "z", label: "shaft bearing" });
  }
  for (const z of SIDES) {
    s.part("60484", { hole0: [4, 1, 3 * z], hole4: [6, 1, 3 * z] }, { axis: "z", front: "-y", color: BLACK, label: "forearm brace" });
    for (const [x, v] of [[4, 1], [6, 1], [5, -1]]) s.on("2780", [x!, v!, 2.5 * z], "z");
  }
  for (const z of SIDES) {
    s.part("99773", { hole0: [8, -1, 2.75 * z], hole3: [9, 1, 2.75 * z] }, { axis: "z", color: LG, label: "forearm triangle" });
    for (const [x, v] of [[8, -1], [9, -1], [9, 1]]) s.on("2780", [x!, v!, 2.5 * z], "z");
  }
  s.step("Join the beams with cross axles and the bearings of the gripper shaft");
  s.on("3708", [7.25, 0, 0], "x", { label: "forearm shaft" });
  s.on("3713", [4, 0, 0], "x");
  s.on("3647", [13, 0, 0], "x", { label: "pinion" });
  s.step("Push the gripper shaft in and put the small gear on");
  for (const [z, name] of [[1, "A"], [-1, "B"]] as const) s.at([0, 0, 0], { rotate: ["x", z > 0 ? 0 : 180] }, () => {
    s.place(rackBar(), [0, 0, grip], { label: "rack " + name });
    s.on("3708", [12, 1, 0.5 + grip], "z", { label: "front rail" });
    s.on("3737", [10, 1, 1.5 + grip], "z", { label: "rear rail" });
    s.step("Hold the rack in front of the forearm and push the two rails through the beams, the front one through both holders too");
    s.place(claw(), [0, 0, grip], { label: "claw " + name });
    s.step("Put the claw on the ends of the rails");
  });
  return s;
}

// The arm with its elbow bent by `bend` degrees and each rack `grip` studs out.
export function elbowGripper(bend = 40, grip = 0.4): Model {
  const s = new Sketch("elbow-gripper", { title: "Upper arm" });
  const F0 = s.part("64179", { hole7: [4, 0, -1], hole8: [-2, 0, -1] }, { axis: "x", up: "-y", label: "shoulder frame low" });
  const F3 = s.part("64179", { hole7: [4, 3, -1], hole8: [-2, 3, -1] }, { axis: "x", up: "-y", label: "shoulder frame high" });
  const G1 = s.part("64178", { hole11: [19, 0, -1], hole12: [13, 0, -1] }, { axis: "x", up: "-y", label: "long frame" });
  s.part("64179", { hole7: [21, 3, -1], hole8: [15, 3, -1] }, { axis: "x", up: "-y", label: "elbow frame" });
  for (const z of SIDES) {
    const l = z > 0 ? "+" : "-";
    const a = s.beam("32525", [-4, 0, 3 * z], "+x", { color: YELLOW, label: "low beam 1" + l });
    const b = s.beam("40490", [7, 0, 3 * z], "+x", { color: YELLOW, label: "low beam 2" + l });
    const c = s.beam("40490", [16, 0, 3 * z], "+x", { color: YELLOW, label: "low beam 3" + l });
    const d = s.beam("32525", [-2, 3, 3 * z], "+x", { color: YELLOW, label: "high beam 1" + l });
    const e = s.beam("40490", [10, 3, 3 * z], "+x", { color: YELLOW, label: "high beam 2" + l });
    s.beam("40490", [19, 3, 3 * z], "+x", { color: YELLOW, label: "high beam 3" + l });
    s.join([F0, a]); s.join([F3, d]); s.join([G1, b]); s.join([G1, c]); s.on("2780", [16, 3, 2.5 * z], "z"); s.on("2780", [18, 3, 2.5 * z], "z"); s.on("2780", [20, 3, 2.5 * z], "z");
    s.beam("32316", [5, 0, 2 * z], "+x", { color: YELLOW, label: "low splice in" + l });
    s.beam("32316", [5, 0, 4 * z], "+x", { color: YELLOW, label: "low splice out" + l });
    for (const x of [5, 8, 9]) s.on("6558", [x, 0, 3 * z], "z");
    const h1 = s.beam("32316", [7, 3, 2 * z], "+x", { color: YELLOW, label: "high splice 1" + l });
    s.join([h1, d]); s.join([h1, e]);
    const v = s.beam("32316", [12, -1, 4 * z], "+y", { color: YELLOW, label: "upright" + l });
    s.join([v, b]); s.on("2780", [12, 3, 3.5 * z], "z");
    s.strut([17, 0, 4 * z], [21, 3, 4 * z], { axis: "z", brick: false, color: WHITE });
    s.on("3673", [17, 0, 3.5 * z], "z"); s.on("3673", [21, 3, 3.5 * z], "z");
    s.step(z > 0 ? "Build the right side of the upper arm on the four frames" : "Close the left side the same way");
    if (z > 0) {
      s.part("99498c01", { axlehole0: [-4, -2, 0] }, { axis: "x", front: "+x", up: "+y", function: "Grip", label: "gripper motor" });
      for (const w of SIDES) {
        s.on("2780", [-4, -2, 1.5 * w], "z");
        s.beam("32316", [-4, -2, 2 * w], "+y", { color: YELLOW, label: "servo cheek" });
        s.on("6558", [-4, 0, 2 * w], w > 0 ? "-z" : "+z");
      }
      s.step("Pin the two cheeks to the servo and put it into the back of the right side");
    }
  }
  s.on("3737", [12, 2, 0], "z", { label: "shaft carrier" });
  s.part("42003", { axlehole0: [12, 2, 1], hole0: [12, 3, 1] }, { axis: "z", label: "middle bearing" });
  s.on("3713", [12, 2, 0], "z"); s.on("3713", [12, 2, 2], "z");
  s.step("Push in the cross axle with the middle bearing");

  s.on("32062", [-3.5, 5, 1], "x", { label: "elbow motor axle" });
  s.on("3647", [-3, 5, 1], "x", { label: "elbow motor gear" });
  s.on("76019", [-3, 3, 1], "x", { label: "clutch" });
  s.on("3737", [1.5, 3, 1], "x", { label: "elbow shaft 1" });
  s.on("6538c", [6.5, 3, 1], "x");
  s.on("3737", [11.5, 3, 1], "x", { label: "elbow shaft 2" });
  s.on("6538c", [16.5, 3, 1], "x");
  s.on("3708", [22.5, 3, 1], "x", { label: "elbow shaft 3" });
  s.on("3713", [E - 2, 3, 1], "x"); s.on("4265c", [E - 1.25, 3, 1], "x");
  s.on("4716", [E, 3, 1], "x", { label: "elbow worm" });
  s.on("4265c", [E + 1.25, 3, 1], "x"); s.on("3713", [E + 2, 3, 1], "x");
  s.step("Push in the upper shaft with the slip clutch and the worm");
  s.on("32062", [-3.5, -2, 0], "x", { label: "servo axle" });
  s.on("32269", [-3, -2, 0], "x", { label: "servo gear" });
  s.on("32270", [-3, 0, 0], "x", { label: "gripper gear" });
  s.on("3708", [2.5, 0, 0], "x", { label: "gripper shaft 1" });
  s.on("3713", [5, 0, 0], "x");
  s.on("6538c", [8.75, 0, 0], "x");
  s.on("3706", [12, 0, 0], "x", { label: "gripper shaft 2" });
  s.on("6538c", [15, 0, 0], "x");
  s.on("3707", [19, 0, 0], "x", { label: "gripper shaft 3" });
  s.on("3713", [17, 0, 0], "x");
  s.part("9244c01", { axlehole0: [E - 1.5, 0, 0] }, { front: "-x", up: "+y", bend: [-bend, 0], label: "elbow joint" });
  s.step("Push in the gripper shaft, with the universal joint at its front");

  s.part("99499c01", { axlehole0: [-4, 5, 1] }, { axis: "x", front: "+x", up: "+y", function: "Elbow", label: "elbow motor" });
  s.beam("32524", [-4, 1, 3], "+y", { color: WHITE, label: "motor plate" });
  for (const v of [1, 2, 4, 6]) s.on("2780", [-4, v, 2.5], "z");
  s.beam("32316", [-4, 3, 4], "+x", { color: YELLOW, label: "motor brace" });
  for (const x of [-4, -2, 0]) s.on("2780", [x, 3, 3.5], "z");
  s.step("Put the L motor on the back of the arm");

  s.place(forearm(grip), [E, 0, 0], { rotate: ["z", -bend], label: "forearm" });
  for (const z of SIDES) {
    s.beam("32524", [E, -3, 4 * z], "+y", { color: WHITE, label: "elbow cheek" });
    s.on("2780", [E, 3, 3.5 * z], "z");
    s.on("32073", [E, 0, 3 * z], "z", { label: "elbow axle" });
    s.on("3713", [E, 0, 2 * z], "z"); s.on("3713", [E, 0, 5 * z], "z");
  }
  s.on("3737", [E, -3, 0], "z", { label: "elbow stop axle" });
  for (const z of SIDES) {
    s.on("3713", [E, -3, 2 * z], "z", { stop: true, label: "elbow stop" });
    s.on("3713", [E, -3, 3 * z], "z"); s.on("4265c", [E, -3, 4.75 * z], "z");
  }
  s.on("3708", [E + 3, 2, 0], "z", { label: "worm end axle" });
  s.part("42003", { axlehole0: [E + 3, 2, 1], hole0: [E + 3, 3, 1] }, { axis: "z", label: "worm end bearing" });
  for (const z of SIDES) {
    s.on("3713", [E + 3, 2, 2 * z], "z", { stop: true, label: "stretch stop" });
    s.beam("32523", [E + 3, 1, 4 * z], "+y", { color: YELLOW, label: "worm end plate" });
    s.on("3673", [E + 3, 3, 3.5 * z], "z");
    s.strut([E, -2, 5 * z], [E + 3, 2, 5 * z], { axis: "z", brick: false, color: WHITE });
    s.on("3673", [E, -2, 4.5 * z], "z");
    s.on("4265c", [E + 3, 2, 5.75 * z], "z");
  }
  s.step("Hang the forearm in the elbow with two axles and put the stop in");
  return faultless(s);
}
