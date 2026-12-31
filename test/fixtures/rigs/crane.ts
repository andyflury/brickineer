// A crane that a hand turns on its column. Two more cranks on its deck wind a string each: one runs over a post to the boom and holds it, the other runs over the boom's tip to a weight.
import type { Model } from "../../../engine/src/dsl/model.ts";
import { Sketch } from "../../../engine/src/sketch/sketch.ts";
import { built } from "../models.ts";

const DECK = 7.9; // height of the deck's holes
const FOOT = 6; // x of the boom's hinge
const REACH = 10; // studs from the hinge to the boom's tip

// The crane with its boom so many degrees above level and its weight so many studs under the tip.
export function crane(boom = 60, drop = 9.5): Model {
  const s = new Sketch("crane", { stepLimit: null });
  s.brick("3036", [-4, -3], -1, { label: "base" });
  for (const x of [-4, 2]) for (let level = 0; level < 12; level += 3) s.brick("3001", [x, -2], level, { turn: 90, label: "column" });
  s.brick("3738", [-4, -1], 12, { label: "bearing" });
  s.on("4519", [0, 5.3, 0], "y");
  s.on("3941", [0, 6.2, 0], "y", { label: "hub", function: "Turning" });
  s.brick("3795", [-1, -1], 17);
  s.step("Build the column and put the hub on it");
  for (const z of [-1, 0]) s.brick("3895", [-5, z], 18, { label: "deck" });
  const winches = ([["Boom", 0], ["Hook", -3]] as const).map(([does, x]) => {
    s.on("4019", [x, DECK, -1.5], "z", { label: `${does} crank`, function: does });
    s.on("3706", [x, DECK, 0], "z");
    return s.on("3941", [x, DECK, 1.6], "z", { label: `${does} drum` });
  });
  s.part("32526", { hole6: [2, DECK, 1.5], hole0: [4, DECK + 4, 1.5] }, { axis: "-z", label: "post" });
  for (const x of [2, 4]) s.on("2780", [x, DECK, 1], "z");
  s.step("Lay the deck, push both drums through it and pin the post on");
  s.on("3706", [FOOT, DECK, 1], "z", { label: "hinge" });
  const angle = (boom / 180) * Math.PI;
  const tip: [number, number] = [FOOT + REACH * Math.cos(angle), DECK + REACH * Math.sin(angle)];
  const arm = s.beam("32525", [FOOT, DECK, 1.5], [...tip, 1.5], { axis: "z", label: "boom" });
  s.string([[winches[0], "axlehole0"], [0, DECK + 1, 1.5], [4, DECK + 4.5, 1.5], [...tip, 1.5]], { to: arm, color: 0 });
  s.hang("3700", "hole0", s.string([[winches[1], "axlehole0"], [-3, DECK + 1, 2], [tip[0], tip[1] + 0.5, 2.5], [tip[0] + 0.5, tip[1], 2.5], [tip[0] + 0.5, tip[1] - drop, 2.5]], { color: 4 }), { label: "weight" });
  return built(s, "Hinge the boom, tie its string to it and hang the weight on the other");
}
