// A crank that rocks an arm on a toothed wheel's shaft, with a pawl on the arm that takes the wheel along and one on the frame that keeps it from turning back; and a winch that a hand turns and a pawl holds.
import type { Model } from "../../../engine/src/dsl/model.ts";
import type { Ref } from "../../../engine/src/sketch/sketch.ts";
import { Sketch } from "../../../engine/src/sketch/sketch.ts";
import { built } from "../models.ts";

type Free = "+z" | "-z";

// The wheels, by their teeth: how far from the shaft a lever one stud long hangs, and how far the axle at its other end stands from it, whose rim then lies on the pitch circle to within 1 LDU. In studs.
const WHEELS = { 20: { id: "32269", hinge: 2, tip: 1.5 }, 40: { id: "3649", hinge: 3, tip: 2.8 } } as const;

// The place of a lever's end `tip` from the shaft, the lever hanging `hinge` from it, straight below for `down`, else to the right, and leaning so that it lets the wheel go on as `free` says.
function tipAt(hinge: number, tip: number, down: boolean, free: Free): [x: number, y: number] {
  const along = (hinge ** 2 + tip ** 2 - 1) / (2 * hinge);
  const beside = (free === "+z" ? 1 : -1) * Math.sqrt(tip ** 2 - along ** 2);
  return down ? [beside, -along] : [along, beside];
}

export interface RatchetOptions {
  teeth?: keyof typeof WHEELS; // 20
  pawls?: ("arm" | "frame")[]; // that are marked; the one of the arm
  free?: Free; // the way the wheel goes on; "+z"
  off?: number; // studs by which the tip of the arm's pawl stands further from the shaft than between the teeth
  as?: string; // the role of the arm's pawl
  behind?: boolean; // a gear of 8 teeth on the wheel's shaft turns one of 24, with a bar on its shaft
  slow?: boolean; // the hand turns a shaft that turns the crank once in three
}

export function ratchet({ teeth = 20, pawls = ["arm"], free = "+z", off = 0, as = "pawl", behind = false, slow = false }: RatchetOptions = {}): Model {
  const s = new Sketch("ratchet", { stepLimit: null, buy: true });
  const { id, hinge, tip } = WHEELS[teeth];
  s.beam("41239", [-8, 0, 0], "+x", { axis: "z", label: "frame" });
  s.on("3705", [-5, 0, -0.5], "z", { label: "crank-shaft" });
  s.beam("6632", [-5, 0, 1], "+x", { axis: "z", label: "crank", ...(slow ? {} : { function: "Turn" }) });
  if (slow) {
    s.on("3648", [-5, 0, -1], "z");
    s.on("3705", [-7, 0, -1.5], "z");
    s.on("3647", [-7, 0, -1], "z");
    s.beam("41677", [-7, 0, -2.25], "+y", { axis: "z", label: "handle", function: "Turn" });
  }
  s.on("3707", [0, 0, 1], "z", { label: "axle" });
  s.beam("32524", [0, -3, 1], "+y", { axis: "z", label: "arm" });
  s.on("3673", [-4, 0, 1.5], "z");
  s.on("3673", [0, 3, 1.5], "z");
  s.beam("32524", [-4, 0, 2], [0, 3, 2], { axis: "z", label: "link" });
  const wheel = s.on(id, [0, 0, 3], "z", { label: "wheel" });
  const role = (marked: boolean) => (marked ? { works: { as, on: wheel, free } } : {});

  const [x, y] = tipAt(hinge, tip + off, true, free);
  s.on("3673", [0, -hinge, 1.5], "z");
  s.part("60483", { hole0: [0, -hinge, 2], axlehole0: [x, y, 2] }, { axis: "z", label: "lever" });
  s.on("32062", [x, y, 2.5], "z", { label: "pawl", ...role(pawls.includes("arm")) });
  if (pawls.includes("frame")) {
    const [u, v] = tipAt(hinge, tip, false, free);
    s.on("32073", [hinge, 0, 2], "z");
    s.part("60483", { hole0: [hinge, 0, 4], axlehole0: [u, v, 4] }, { axis: "z", label: "second lever" });
    s.on("32062", [u, v, 3.5], "z", { label: "second pawl", ...role(true) });
  }
  if (behind) {
    s.on("3647", [0, 0, -1], "z");
    s.on("3705", [-2, 0, -1], "z");
    s.on("3648", [-2, 0, -1], "z", { label: "slow wheel" });
    s.beam("41677", [-2, 0, -2.25], "+y", { axis: "z", label: "bar" });
  }
  return built(s);
}

export interface WinchOptions {
  free?: Free; // the way the wheel goes on; "+z"
  leans?: Free; // the way the pawl's lever lets it go on; `free`
  held?: boolean; // the pawl is marked; true
  bracket?: string[]; // the pawl's lever hangs on a beam that these pins hold to the frame, side by side, and not on the frame itself
}

// A hand turns a shaft with a gear of 8 teeth, and it a drum's shaft with one of 24, on which the pawl's wheel sits.
export function winch({ free = "+z", leans = free, held = true, bracket = [] }: WinchOptions = {}): Model {
  const s = new Sketch("winch", { stepLimit: null, buy: true });
  s.beam("41239", [-6, 0, 0], "+x", { axis: "z", label: "frame" });
  s.on("3707", [0, 0, 1], "z", { label: "axle" });
  const wheel: Ref = s.on("32269", [0, 0, 3], "z", { label: "wheel" });
  const out = bracket.length > 0 ? 1 : 0; // studs by which the gears make room for the beam
  s.on("3648", [0, 0, 1 + out], "z");
  s.beam("41677", [0, 0, -1.25], "+y", { axis: "z", label: "drum" });
  s.on("3705", [-2, 0, out], "z");
  s.on("3647", [-2, 0, 1 + out], "z");
  s.beam("41677", [-2, 0, -1.75 + out], "-y", { axis: "z", label: "handle", function: "Winch" });
  bracket.forEach((pin, i) => s.on(pin, [4 + i, 0, 0.5], "z"));
  if (bracket.length > 0) s.beam("32316", [2, 0, 1], "+x", { axis: "z", label: "bracket" });
  const [u, v] = tipAt(2, 1.5, false, leans);
  s.on("32073", [2, 0, 2 + out / 2], "z");
  s.part("60483", { hole0: [2, 0, 4], axlehole0: [u, v, 4] }, { axis: "z", label: "lever" });
  s.on("32062", [u, v, 3.5], "z", { label: "pawl", ...(held ? { works: { as: "pawl", on: wheel, free } } : {}) });
  return built(s);
}
