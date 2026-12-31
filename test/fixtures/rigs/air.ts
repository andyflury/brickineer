// A pneumatic cylinder on a Technic brick that lifts an arm, with a switch and a tank and the hoses between them.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { Sketch } from "../../../engine/src/sketch/sketch.ts";
import type { Ref } from "../../../engine/src/sketch/sketch.ts";
import { built } from "../models.ts";

export interface AirOptions {
  extension?: number; // LDU the rod is drawn out, 0
  second?: "beside" | "apart"; // a second cylinder on the other side of the arm, on the same two pins or on two others
  beam?: "stop" | "plain"; // a beam stands in the way of the arm, marked as an end stop or not
  name?: string; // the function the first cylinder names
  hoses?: [from: "switch" | "tank", at: string, to: "switch" | "cylinder", port: string][]; // the tank to the switch and the switch to both ports of the cylinder
  source?: string; // what stands in for the tank
}

const Y = -0.5; // of the holes of the brick
const [FOOT, HINGE, ARM] = [-4, 2, 6]; // x of the cylinder's foot and of the arm's hinge, and the length of the arm, studs
const CLOSED = 3.9; // studs between the two pins of the cylinder, drawn in

export const HOSES: NonNullable<AirOptions["hoses"]> = [["tank", "bar1", "switch", "bar2"], ["switch", "bar1", "cylinder", "bar0"], ["switch", "bar3", "cylinder", "bar1"]];

export function air({ extension = 0, second, beam, name, hoses = HOSES, source = "67c01" }: AirOptions = {}): Model {
  const s = new Sketch("air", { stepLimit: null, buy: true });
  s.beam("3703", [-7, Y, 0], "+x", { label: "brick" });
  const out = CLOSED + extension / 20;
  const [apart, x] = [HINGE - FOOT, FOOT + ((HINGE - FOOT) ** 2 + out ** 2 - ARM ** 2) / (2 * (HINGE - FOOT))];
  const y = Y + Math.sqrt(ARM ** 2 - (FOOT + apart - x) ** 2);
  const cylinder = (z: number, label: string, own?: string): Ref => s.part("19475c01", { hole1: [FOOT, Y, z], hole0: [x, y, z] }, { axis: "z", extension, label, function: own });
  s.on(second === "beside" ? "3707" : "3673", [FOOT, Y, second === "beside" ? 2 : 0.5], "z");
  s.on("32556", [HINGE, Y, 1], "z");
  const first = cylinder(1, "cylinder", name);
  if (second === "beside") cylinder(3, "second");
  s.on(second === "beside" ? "32556" : "3673", [x, y, second === "beside" ? 2 : 1.5], "z");
  s.beam("32524", [HINGE, Y, 2], [x, y, 2], { axis: "z", label: "arm" });
  if (second === "apart") {
    const [u, v] = [HINGE + (x - HINGE) * (5 / 6), Y + (y - Y) * (5 / 6)]; // the arm's next hole
    s.on("3707", [FOOT - 1, Y, 2], "z");
    s.on("3673", [u, v, 2.5], "z");
    s.part("19475c01", { hole1: [FOOT - 1, Y, 3], hole0: [u, v, 3] }, { axis: "z", label: "second" });
  }
  s.step("Arm");
  if (beam) {
    for (const n of [0, 1, 2]) s.brick("3700", [-1, -0.5], 3 * n, { label: "post" });
    s.on("6558", [0, Y + 3.6, 1], "z");
    s.beam("32523", [0, Y + 3.6, 2], "+y", { axis: "z", label: "beam", stop: beam === "stop" });
  }
  const own: Record<string, Ref> = { cylinder: first, switch: s.brick("4694c01", [-7, -0.5], 0, { label: "switch" }), tank: s.brick(source, [3, -1.5], 0, { label: "tank" }) };
  s.step("Air");
  for (const [from, at, to, port] of hoses) s.string([[own[from], at]], { to: [own[to], port], of: "5102", label: `${from} to ${to}` });
  return built(s);
}
