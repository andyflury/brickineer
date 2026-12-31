// Rolling chassis: M-motor, 3:1 spur drive, four wheels, removable battery box. 18 studs long and 8 wide between the outer rail faces.
// x runs across, y up and z from front to back; the middle of the rear floor plate's top is the origin.
//   rails       x 3 to 4 (gear side) and -4 to -3 (tail side), z -10 to 8, their hole rows at y 0.7, 2.7 and 4.7
//   wheel axles y 0.7, z 5 (driven) and z -9
//   motor       output at y 2.7, z 5, its face at x 2; the pinion runs between the face and the gear rail
//   box rods    y 4.7, z 2 and z -8
import { saveMpd, Sketch } from "brickineer/sketch/sketch.ts";
import type { Ref } from "brickineer/sketch/sketch.ts";
import type { Model } from "brickineer/dsl/model.ts";

const GRAY = 71;
const DARK = 72;
const RED = 4;
const YELLOW = 14;
const BLACK = 0;
const BLUE = 1;
const WHITE = 15;

// A rail lying along x from its rear end at 0 to 18, z 0 to 1, its underside at level 0. The gear side's braces stand on the face at z 1, the tail side's at z 0.
function rail(tail: boolean): Sketch {
  const s = new Sketch(tail ? "rail-tail" : "rail-gear", { stepLimit: null });
  const brick = (id: string, x: number, level: number): Ref => s.brick(id, [x, 0], level, { color: GRAY });
  const plate = (id: string, x: number, level: number): Ref => s.brick(id, [x, 0], level, { color: DARK });
  // A liftarm upright on the outer face, pinned in the hole rows at the heights given, the lowest first.
  const brace = (id: string, x: number, heights: number[]): void => {
    const [face, arm, out] = tail ? [0, -0.5, "-z"] as const : [1, 1.5, "+z"] as const;
    for (const y of heights) s.on("2780", [x, y, face], out, { up: "-x", color: BLUE });
    s.beam(id, [x, heights[0], arm], "+y", { axis: out, color: YELLOW, label: "brace" });
  };
  s.at([-5, -1.2, -0.5], {}, () => {
    brick("2730", 0, 0);
    if (tail) {
      plate("3460", 5, 3);
      brick("3702", 10, 0);
      plate("3710", 13, 3);
    } else {
      plate("3460", 1, 3);
      plate("3460", 9, 3);
      brick("3702", 10, 0);
    }
    s.step("Zwei lange Lochsteine hintereinander legen und mit Platten verbinden");
    if (tail) {
      plate("3710", 5, 4);
      plate("3460", 9, 4);
      brick("3702", 5, 5);
      brick("3701", 13, 5);
    } else {
      plate("3710", 1, 4);
      plate("3460", 5, 4);
      plate("3710", 13, 4);
      brick("3702", 1, 5);
      brick("3702", 9, 5);
    }
    s.step("Zweite Plattenlage und zweite Reihe Lochsteine aufsetzen");
    for (const x of [5, 13]) {
      plate("3710", x, 8);
      plate("3710", x, 9);
      brick("3701", x, 10);
    }
    s.step("Vorne und hinten je zwei Platten und einen Lochstein aufsetzen");
    brace("32316", 7, [0.7, 2.7, 4.7]);
    brace("32523", 12, [0.7, 2.7]);
    s.step("Zwei gelbe Balken mit Pins aussen anstecken: sie halten die Reihen zusammen");
  });
  return s;
}

export function buildRollingChassis(): Model {
  const s = new Sketch("rolling-chassis", { stepLimit: null });
  const mount = new Sketch("motor-mount", { stepLimit: null });
  mount.brick("3032", [-3, -2], -1, { color: GRAY });
  for (const x of [2, -2]) mount.brick("3701", [x, -2], 0, { turn: 90, color: RED });
  mount.step("Zwei Lochsteine quer auf die Platte setzen");

  s.brick("3036", [-4, -3], -1, { color: GRAY, label: "floor-rear" });
  s.place(rail(false), [3.5, 1.2, 3], { turn: 90 });
  s.step("Bodenplatte hinlegen und die Getriebe-Schiene am Rand aufstecken");

  s.brick("3036", [-4, -9], -1, { turn: 180, color: GRAY, label: "floor-front" });
  s.brick("3460", [-4, -10], -1, { turn: 180, color: DARK, label: "strip-front" });
  s.brick("3460", [-4, 7], -1, { turn: 180, color: DARK, label: "strip-rear" });
  s.step("Zweite Bodenplatte und zwei schmale Platten von unten an die Schiene stecken");

  s.place(rail(true), [-3.5, 1.2, 3], { turn: 90 });
  s.step("Die Motor-Schiene auf der anderen Seite aufstecken");

  for (const x of [-3, 2]) s.brick("3895", [x, -10], 0, { turn: 90, color: WHITE, label: "wall" });
  s.step("Zwei Innenwände zwischen die Schienen setzen");

  s.brick("3894", [-3, 7], 0, { turn: 180, color: GRAY, label: "cross-beam" });
  for (const z of [7, -10]) s.brick("3460", [-4, z], 3, { turn: 180, color: DARK, label: "cross-plate" });
  s.step("Querbalken hinten und zwei Platten quer über beide Schienen");

  s.place(mount, [-1, 0, 5]);
  s.step("Motorträger von unten an die Motor-Schiene stecken");

  s.on("3708", [0, 0.7, 5], "-x", { up: "+z", color: BLACK, label: "drive-axle" });
  s.on("x187", [2.5, 0.7, 5], "x", { color: YELLOW });
  s.step("Lange Achse von der Seite durch alle Löcher schieben und dabei das 24er Zahnrad auffädeln");

  s.on("58120c01", [1.5, 2.7, 5], "+x", { up: "+y", label: "motor" });
  s.step("Motor von oben aufdrücken");

  s.on("4519", [2.5, 2.7, 5], "-x", { up: "+z", color: BLACK, label: "pinion" });
  s.on("3647", [2.5, 2.7, 5], "+x", { up: "-y", color: YELLOW });
  s.step("8er Zahnrad einlegen und die kurze Achse von aussen durchschieben");

  for (const z of [6, 4]) s.on("6558", [2.5, 2.7, z], "+x", { up: "+z", color: BLUE });
  s.step("Zwei lange Pins von aussen durch die Schiene in den Motor stecken");

  s.on("3708", [0, 0.7, -9], "-x", { up: "+z", color: BLACK, label: "front-axle" });
  s.step("Vordere Achse durchschieben");

  for (const [z, where] of [[5, "hinten"], [-9, "vorne"]] as const) {
    for (const x of [4.25, -4.25]) s.on("4265c", [x, 0.7, z], "+x", { up: "-y", color: RED });
    for (const x of [5.35, -5.35]) s.on("56145c01", [x, 0.7, z], x > 0 ? "-x" : "+x", { up: "+z", color: GRAY, label: "wheel" });
    s.step(`Räder ${where}: auf jeder Seite eine halbe Buchse und ein Rad aufstecken`);
  }

  const bush = (x: number, z: number): Ref => s.on("3713", [x, 4.7, z], "+x", { up: "-z", color: RED });
  for (const z of [2, -8]) {
    s.on("3737", [0, 4.7, z], "-x", { up: "+z", color: BLACK, label: "rod" });
    bush(4.5, z);
  }
  s.part("58119c01", { hole0: [1, 4.7, 2], hole15: [1, 4.7, -8] }, { up: "+y", label: "box" });
  for (const z of [2, -8]) bush(-4.5, z);
  s.step("Batteriekasten einsetzen, zwei Stangen durchschieben und mit Buchsen sichern. Stecker auf den Kasten");
  return s.build();
}

export default buildRollingChassis;

if (import.meta.main) saveMpd(buildRollingChassis(), import.meta.url);

export const language = "de";
export const title = "Fahrgestell mit Motor";
export const functions = ["Fährt mit Motor"];
