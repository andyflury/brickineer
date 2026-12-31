// Hull of two identical track units half a turn apart: floor, frames, motor mounts, spur drives, tracks and a battery box on two rods.
// x runs along the tracks and z across them; the middle of the floor's top is the origin. The positions are those of the side at z above 0; the other side is the same half a turn round.
//   y 1.1      the rails' holes, on whole x: the drive axle at x -8, the track's idler at x 7
//   y 5.1      the 24 tooth gear's axle over the drive axle, and the battery box's rod at x -5
//   y 7.1      the motor's output over them; the 8, 24 and 40 tooth gears lie in one plane at z 3.5
//   z 7.5      the middle of the track
//   level 14   the studs of the motor mount, where pillars stand
import { Sketch } from "@brickineer/engine/sketch/sketch.ts";
import type { Cell, Point, StepText } from "@brickineer/engine/sketch/sketch.ts";
import { motor } from "../mechanisms/index.ts";
import type { Language } from "@brickineer/engine/settings.ts";

const GRAY = 71;
const DARK = 72;
const RED = 4;
const YELLOW = 14;
const BLUE = 1;

// Step text, with the one for a model with a scheme where it names a colour, submodel titles and the track motor's function of the hull in each model language.
const TEXT = {
  de: {
    frame: [
      "Rahmen, zweimal bauen: eine lange Platte, darunter drei Lochsteine, dann die zweite Platte und den vierten Lochstein",
      "Grosse Platte unten quer aufstecken, oben darauf zwei Lochsteine für die Innenschiene, unten zwei kleine Platten",
      { plain: "Gelbe Laufschienen oben und unten, dann den Turm aus zwei Steinen und einem Lochstein", schemed: "Laufschienen oben und unten, dann den Turm aus zwei Steinen und einem Lochstein" },
      "Auf die Innenschiene hinten und vorne je zwei lange Steine, darauf die kleinen Platten",
    ],
    floor: "Bodenplatte hinlegen und den ersten Rahmen aufstecken",
    second: "Zweiten Rahmen halb gedreht auf die andere Seite stecken",
    mount: { plain: "Motorträger, zweimal bauen: rote Lochsteine quer auf die Platte", schemed: "Motorträger, zweimal bauen: Lochsteine quer auf die Platte" },
    block: { plain: "Motorblock, zweimal bauen: zwei blaue Pins vorne in den Motor, dann den roten Lochstein auf die Pins", schemed: "Motorblock, zweimal bauen: zwei Pins vorne in den Motor, dann den Lochstein auf die Pins" },
    loop: (group: number, groups: number): string => (group < groups ? `Kette, zweimal bauen: ${group === 1 ? "Kettenrad hinlegen und zehn Glieder ansetzen" : "Zehn weitere Glieder ansetzen"}. Den Steg von innen in die Klammer drücken` : "Letzte zehn Glieder ansetzen, die Kette schliessen und das zweite Kettenrad in die Schlaufe legen"),
    mountOn: "Motorträger über beide Rahmen stecken",
    drive: { plain: "Lange Achse von aussen durch die Schienen schieben, dabei das 40er Zahnrad von oben einlegen. Rote Buchse aufstecken", schemed: "Lange Achse von aussen durch die Schienen schieben, dabei das 40er Zahnrad von oben einlegen. Eine Buchse aufstecken" },
    idler: { plain: "Am anderen Ende die kurze Achse durchschieben. Innen halbe Buchse, aussen rote Buchse aufstecken", schemed: "Am anderen Ende die kurze Achse durchschieben. Innen halbe Buchse, aussen ganze Buchse aufstecken" },
    lay: "24er Zahnrad von oben einlegen und die Achse durch den Turm und den Motorträger schieben",
    tower: "Den Turm mit Platten und einem Lochstein erhöhen, daneben zwei Platten",
    motor: "Motorblock von oben aufdrücken, das Kabel zeigt zur Mitte",
    pinion: "8er Zahnrad einlegen, kurze Achse von aussen bis in den Motor schieben, oben zwei Platten als Klammer",
    tracks: "Kette mit beiden Rädern von aussen auf die zwei Achsen schieben, Achsen dazu drehen. Halbe Buchsen aufstecken",
    box: "Batteriekasten von oben einsetzen, Schalter nach oben. Beide Stangen von aussen durchschieben und mit Buchsen sichern",
    pillars: { plain: "Zwei Säulen aus Steinen hinten auf die roten Lochsteine setzen", schemed: "Zwei Säulen aus Steinen hinten auf die Lochsteine der Motorträger setzen" },
    titles: { frame: "Rahmen", mount: "Motorträger", block: "Motorblock", loop: "Kette" },
    trackMotor: "Kette",
  },
  en: {
    frame: [
      "Frame, build it twice: a long plate, three Technic bricks under it, then the second plate and the fourth Technic brick",
      "Put a big plate across the bottom. On top, two Technic bricks for the inner rail. Underneath, two small plates",
      { plain: "Yellow slide rails on the top and bottom, then the tower of two bricks and a Technic brick", schemed: "Slide rails on the top and bottom, then the tower of two bricks and a Technic brick" },
      "Two long bricks on the front and back of the inner rail, with the small plates on top",
    ],
    floor: "Lay down the base plate and press the first frame onto it",
    second: "Turn the second frame half way round and press it onto the other side",
    mount: { plain: "Motor mount, build it twice: red Technic bricks across the plate", schemed: "Motor mount, build it twice: Technic bricks across the plate" },
    block: { plain: "Motor block, build it twice: two blue pins into the front of the motor, then the red Technic brick onto the pins", schemed: "Motor block, build it twice: two pins into the front of the motor, then the Technic brick onto the pins" },
    loop: (group: number, groups: number): string => (group < groups ? `Track, build it twice: ${group === 1 ? "lay down a sprocket and add ten links" : "add ten more links"}. Press each link's bar into the clip from the inside` : "Add the last ten links, close the track and put the second sprocket into the loop"),
    mountOn: "Press the motor mount across both frames",
    drive: { plain: "Push a long axle through the rails from the outside, dropping the 40 tooth gear in from above on the way. Add a red bush", schemed: "Push a long axle through the rails from the outside, dropping the 40 tooth gear in from above on the way. Add a bush" },
    idler: { plain: "At the other end push the short axle through. A half bush on the inside, a red bush on the outside", schemed: "At the other end push the short axle through. A half bush on the inside, a whole bush on the outside" },
    lay: "Drop the 24 tooth gear in from above and push the axle through the tower and the motor mount",
    tower: "Make the tower taller with plates and a Technic brick, with two plates next to it",
    motor: "Press the motor block on from above, with the cable pointing to the middle",
    pinion: "Put in the 8 tooth gear, push a short axle from the outside into the motor, and add two plates on top as a clamp",
    tracks: "Slide the track with both wheels onto the two axles from the outside, turning the axles to fit. Add half bushes",
    box: "Put the battery box in from above, switch on top. Push both rods through from the outside and lock them with bushes",
    pillars: { plain: "Put two pillars of bricks on the red Technic bricks at the back", schemed: "Put two pillars of bricks on the Technic bricks of the motor mounts at the back" },
    titles: { frame: "Frame", mount: "Motor mount", block: "Motor block", loop: "Track" },
    trackMotor: "Track",
  },
} satisfies Record<Language, unknown>;

// Rails and tower of one track, 15 studs between axles. Sits as drawn on one side; turned half a circle it is the other side.
// It is drawn with the drive axle at x 0 and the idler at x 15, both at y 1.1 in the rails' holes, and the belly plate's underside at level 0. Across it lie the track's middle at z 2.5, the inner rail at 0 to 1, the outer rail at -1 to 0, the gears at -2 to -1 and the hull rail at -3 to -2.
function trackFrame(stepTexts: (string | StepText)[], title: string): Sketch {
  const s = new Sketch("track-frame", { title, stepLimit: null });
  s.at([-3, -2, 0], {}, () => {
    s.brick("3832", [-2, -1], 4, { plain: DARK });
    s.brick("2730", [-2, 0], 1, { plain: GRAY, label: "inner" });
    s.brick("3702", [-2, -1], 1, { plain: GRAY, label: "outer" });
    s.brick("2730", [6, -1], 1, { plain: GRAY, label: "outer-front" });
    s.brick("3034", [8, -1], 4, { plain: DARK });
    s.brick("3702", [8, 0], 1, { plain: GRAY, label: "inner-front" });
    s.step(stepTexts[0]);
    s.brick("3035", [4, -3], 0, { plain: DARK, label: "belly" });
    s.brick("3702", [-2, -3], 1, { plain: GRAY, label: "body" });
    s.brick("2730", [6, -3], 1, { plain: GRAY, label: "body-front" });
    s.brick("3795", [-2, -1], 0, { plain: DARK });
    s.brick("3020", [12, -1], 0, { plain: DARK });
    s.step(stepTexts[1]);
    s.brick("3702", [4, 0], 5, { plain: YELLOW, label: "slide-top" });
    s.brick("3702", [4, 0], -3, { plain: YELLOW, label: "slide-bottom" });
    for (const level of [5, 8]) s.brick("3010", [-2, -1], level, { plain: GRAY });
    s.brick("3701", [-2, -1], 11, { plain: GRAY, label: "tower-low" });
    s.step(stepTexts[2]);
    for (const x of [-2, 10]) for (const level of [4, 7]) s.brick("3009", [x, -3], level, { plain: GRAY });
    s.brick("3023", [2, -3], 10, { plain: DARK });
    s.brick("3623", [11, -3], 10, { plain: DARK });
    s.step(stepTexts[3]);
  });
  return s;
}

// The floor and both frames.
export function hullFrames(s: Sketch, language: Language): void {
  const text = TEXT[language];
  const frame = trackFrame(text.frame, text.titles.frame);
  s.brick("3033", [-5, -3], -1, { plain: DARK, label: "floor" });
  s.place(frame, [-5, 2, 5]);
  s.step(text.floor);
  s.place(frame, [5, 2, -5], { turn: 180 });
  s.step(text.second);
}

// One track, built in three steps of ten links: the drive sprocket at the origin, the idler sprocket 15 studs along x, the first link below the drive sprocket.
function track(text: (typeof TEXT)[Language]): Sketch {
  const s = new Sketch("track-loop", { title: text.titles.loop, stepLimit: null });
  const rear: Point = [0, 0, 0];
  const front: Point = [15, 0, 0];
  s.on("57519", rear, "z", { label: "rear" });
  for (const group of [1, 2, 3]) {
    s.tread(rear, front, { axis: "-z", links: [10 * (group - 1), 10 * group] });
    if (group === 3) s.on("57519", front, "z", { label: "front" });
    s.step(text.loop(group, 3));
  }
  return s;
}

// Motor mounts across the frames, both drives, both tracks, and the box on its rods.
export function hullDrive(s: Sketch, language: Language): void {
  const text = TEXT[language];
  const mount = new Sketch("motor-mount", { title: text.titles.mount, stepLimit: null });
  mount.brick("3032", [-3, -2], -1, { plain: DARK });
  for (const [id, cell] of [["3894", [2, -4]], ["3701", [1, -2]], ["3894", [-3, -5]]] as [string, Cell][]) mount.brick(id, cell, 0, { turn: 90, plain: RED });
  mount.step(text.mount);
  const block = new Sketch("motor-block", { title: text.titles.block, stepLimit: null });
  motor(block, { kind: "M", at: [0, 0, 0], dir: "+z", floor: null, function: text.trackMotor, plain: RED, pins: BLUE });
  block.step(text.block);
  const loop = track(text);
  const bothSides = (draw: () => void): void => s.polar(2, [0, 0, 0], "y", draw);

  bothSides(() => {
    s.place(mount, [-8, 4.4, 0], { turn: 270 });
    s.step(text.mountOn);
  });

  bothSides(() => {
    s.on("44294", [-8, 1.1, 5], "-z", { up: "-x", label: "drive" });
    s.on("3649", [-8, 1.1, 3.5], "+z", { up: "+x" });
    s.on("3713", [-8, 1.1, 6.5], "+z", { up: "+x", plain: RED });
    s.step(text.drive);
    s.on("32073", [7, 1.1, 6], "-z", { up: "-x", label: "idler" });
    s.on("3713", [7, 1.1, 6.5], "+z", { up: "+x", plain: RED });
    s.on("4265c", [7, 1.1, 3.75], "+z", { up: "-y", plain: RED });
    s.step(text.idler);
    s.on("3705", [-8, 5.1, 3], "-z", { up: "-x", label: "lay" });
    s.on("x187", [-8, 5.1, 3.5], "z", { plain: YELLOW });
    s.step(text.lay);
    for (const level of [14, 15]) s.brick("3710", [-10, 4], level, { plain: DARK });
    s.brick("3701", [-10, 4], 16, { plain: GRAY, label: "tower-top" });
    for (const level of [14, 15]) s.brick("3710", [-10, 2], level, { plain: DARK });
    s.step(text.tower);
    s.place(block, [-8, 7.1, 2]);
    s.step(text.motor);
    s.on("3705", [-8, 7.1, 3], "-z", { up: "-x", label: "pinion" });
    s.on("3647", [-8, 7.1, 3.5], "+z", { up: "-y", plain: YELLOW });
    for (const x of [-10, -7]) s.brick("3623", [x, 2], 19, { turn: 90, plain: DARK, label: "tie" });
    s.step(text.pinion);
  });

  bothSides(() => {
    s.place(loop, [-8, 1.1, 7.5]);
    for (const x of [-8, 7]) s.on("4265c", [x, 1.1, 8.25], "+z", { up: "-y", plain: RED });
    s.step(text.tracks);
  });

  bothSides(() => {
    s.on("3707", [-5, 5.1, 0.5], "-z", { up: "-x", label: "rod" });
    s.on("3713", [-5, 5.1, 3.5], "+z", { up: "+x", plain: RED });
  });
  s.part("58119c01", { hole15: [-5, 5.1, -1], hole0: [5, 5.1, -1] }, { up: "+y", label: "box" });
  bothSides(() => s.on("4265c", [-5, 5.1, -3.25], "+z", { up: "-y", plain: RED }));
  s.step(text.box);
}

// Two pillars of bricks on the motor mount at x -5, a plate across them and the IR receiver on the plate, its lowest corner on `cell` and turned by `turn` degrees about y.
export function receiverDeck(s: Sketch, language: Language, cell: Cell, turn: number, receiverText: string): void {
  for (const z of [2, -3]) for (const level of [14, 17]) s.brick("3004", [-6, z], level, { plain: GRAY, label: "pillar" });
  s.step(TEXT[language].pillars);
  s.brick("3795", [-6, -3], 20, { turn: 90, plain: DARK, label: "bridge" });
  s.brick("58123c01", cell, 21, { turn, label: "receiver" });
  s.step(receiverText);
}
