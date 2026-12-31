// A model that holds every state a model can carry, each given to the sketch layer.
import type { Model } from "../../engine/src/dsl/model.ts";
import { Sketch } from "../../engine/src/sketch/sketch.ts";

export function statedModel(): Model {
  const side = new Sketch("side", { title: "Side", stepLimit: null });
  const drum = side.beam("32316", [0, 0, 0], "+x", { label: "drum", color: 4 });
  for (let n = 0; n < 11; n += 1) side.on("2780", [n % 5, 0, n < 5 ? 0.5 : 40 + n], "z");
  side.step("All in one step");

  const s = new Sketch("all", { title: "Everything", buy: true });
  const stop = s.beam("32316", [0, 0, 0], "+x", { label: "stop", stop: true });
  s.part("61927c01", { axlehole0: [20, 0, 0] }, { axis: "-z", up: "+y", extension: 37.5, label: "ram" });
  s.on("9244c01", [30, 0, 0], "+z", { up: "+y", bend: [20, 0], label: "joint" });
  s.part("48452cx1", { hole4: [38, 0, 0], hole10: [42, 0, 0] }, { axis: "x", up: "+y", angle: 30, label: "table" });
  s.brick("58120c01", [50, 0], 0, { function: "Hoist", label: "motor" });
  const mirrored = s.place(side, [60, 20, 0], { mirror: "x", label: "side" });
  const cord = s.string([[mirrored.of(drum), "hole0"], [60, 15, 0]], { color: 4 });
  s.hang("3700", "hole0", cord, { grams: 50, turn: 90, label: "hook" });
  s.beam("6632", [0, 80, 0], "+x", { function: "Gate", label: "crank" });
  s.part("87761", { hole0: [70, 0, 0], hole1: [76, 0, 0] }, { up: "+y", guide: { by: stop, along: "+x" }, label: "rack" });
  s.string([[60, 18, 0], [0, 1, 0]], { to: stop });
  s.step("States");
  s.tread([0, 40, 0], [6, 40, 0], { color: 72 });
  s.step("Tread");
  s.chain(s.on("x187", [0, 60, 0], "z"), s.on("x187", [0, 64, 0], "z"));
  s.step("Chain");
  return s.build();
}
