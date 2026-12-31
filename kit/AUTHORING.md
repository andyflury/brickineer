# Authoring a model by position

You say where each part is. Code finds the connections, turns each part to join and reports every fault at once. The parts card, `catalog/parts-card.md`, lists the parts you may use, how many, their connectors, how far apart gears mesh, and the ready mechanisms: take motor and battery box from these.

## Units

1 unit = 1 stud = 1 hole = 8 mm; x right, y up, z to the front. A **cell** `[i, k]` is the stud square from x i to i + 1 and z k to k + 1. A **level** is one plate, 0.4 high; a brick has 3. A direction is `"+x"`, `"-x"`, `"x"` (either way round, code picks the one that joins most) or a vector. Colours are LDraw codes.

- A part on level L has its underside at y 0.4 L. A brick with holes has them at whole x, y 0.4 L + 0.7, z k + 0.5; one 5 levels higher has its holes 2 higher.
- Beams, gears and bushes are 1 thick, so 1 apart on a shaft.
- A connector joins up to 0.025 and 1 degree off its hole's line.

## Example

```ts
import { motor } from "brickineer/sketch/mechanisms/index.ts";
import { rect, saveMpd, Sketch, union } from "brickineer/sketch/sketch.ts";

export const language = "en";
export const title = "Signal arm";
export const functions = ["The motor swings the arm"];

// Shafts along z at x 6: motor y 2.7, arm 2 higher (8:24). Bearings at z 7.5 and 9.5, gears at 8.5, arm at 10.5.
const X = 6, Y = 2.7;

function arm() {
  const s = new Sketch("arm", { title: "Arm" });
  const lever = s.part("32140", { axlehole0: [0, 0, 0], hole2: [0, 3, 0] }, { axis: "-z", color: 14 });
  s.join([lever, s.beam("32316", [0, 1, 1], "+y", { color: 14 })]);
  s.step("Pin the beam to the lever");
  return s;
}

function make(lean = 0) {
  const s = new Sketch("signal-arm", { title });
  s.layer(rect(0, 0, 12, 12), 0, { kind: "plate", layers: 2, color: 2, label: "base" });
  motor(s, { kind: "M", at: [X, Y, 7], dir: "+z", function: "Arm" });
  s.layer(rect(4, 9, 4, 1), 2, { label: "sill" });
  s.brick("3701", [4, 9], 5); // holes at x 5..7, y 2 + 0.7
  s.step("Lay the base and build the motor on it");
  s.layer(union(rect(4, 7, 4, 1), rect(4, 9, 4, 1)), 8, { kind: "plate", layers: 2 });
  for (const k of [7, 9]) s.brick("3701", [4, k], 10, { color: 1, label: "bearing" });
  s.step("Raise both bearings");
  s.on("3705", [X, Y, 8], "z"); // starts 1 inside the motor
  s.on("3647", [X, Y, 8.5], "z");
  s.on("32073", [X, Y + 2, 9.5], "z", { label: "shaft" });
  s.on("76019", [X, Y + 2, 8.5], "z");
  s.step("Push in the shafts with their gears");
  s.place(arm(), [X, Y + 2, 10.5], { rotate: ["z", lean], label: "arm" });
  s.on("3713", [X, Y + 2, 11.5], "z");
  for (const i of [1, 9]) s.brick("3003", [i, 10], 2, { stop: true, color: 4, label: "stop" });
  s.step("Add the arm, a bush and two stops");
  return s.build();
}
export default () => make();
export const poses = { left: () => make(60) };

if (import.meta.main) saveMpd(make(), import.meta.url);
```

## Calls

The last argument may hold `color` and `label`, the name in reports. Call in building order. Placing a part returns its ref.

- `s.brick(id, [i, k], level, { turn })`: a part on studs, by the lowest corner of its cells; `turn` 90, 180 or 270, counter-clockwise from above. A part without studs below goes with `part`.
- `s.beam(id, at, towards, { hole, axis, up })`: a beam or brick with hole `hole` (0) at a point, its row running to a point, never along a vector, or towards `"+x"`. `axis` is that of its holes: z, or x for a row along z. `up` is where its own top faces: `"+z"` or `"-z"` lays a bent beam on one side or the other.
- `s.strut(from, to, { axis, brick })`: the shortest beam in stock with holes at both points, a whole number apart, as in 3-4-5.
- `s.on(id, at, axis)`: a pin, axle, gear, bush or wheel by its middle; a 2L pin's lies on the face between two parts. A sign in `axis` points its + end (see the card).
- `s.part(id, { hole2: p, hole6: q }, { axis, up, front })`: any part by one or two connectors of the card, each middle at its point. `axis` is the first one's; `up` and `front` say where its top and front (a motor's output) face.
- `s.join([a, b], { pins, free })`: pins two or three parts face to face through holes they share, two as far apart as possible; `free` pins turn easily.
- `s.layer(cells, level, { kind, layers })`: covers cells with bricks or `kind: "plate"` from the stock, each layer locking the one below. Layers are laid last, round all other parts of their sketch, not those of a sketch it is placed in. Cells come from `rect(i, k, w, d, keep?)`, `rim(i, k, w, d, thick)`, `minus(a, b)` and `union(a, b)`.
- `s.chain(gearA, gearB)`: a closed chain round two gears that take one; `lookup gears 16:40 12` says where, about 12 studs apart.
- `s.tread(rear, front, { round, axis, links })`: a closed tread round two sprockets, each a point (57519) or `[id, point]`, and the wheels `round: [[id, point], ...]`. Returns `{ links, slack, turns }`: turn each sprocket and its shaft by its `turns` degrees. `links: [0, 10]` lays a part, from the top of the rear one on, or, front at +x, from below it by `axis: "-z"`; `[0, 0]` none.
- `s.string([[drum, "hole0"], p, q], { to })`: a string from a part through points, `to` the part it ends on or last runs over. `s.hang(id, "hole0", string, { turn, grams })` hangs a part on its end.
- `s.place(sub, at, { turn, rotate: ["z", 30], mirror: "x", label })`: another sketch as a submodel, mirrored first, then turned; draw a chain on the mirrored side itself. Of the result `r.at(p)` is a point, `r.of(ref)` a part, for `join` or `hole`.
- `s.at(origin, { turn } or { rotate }, () => {...})` draws in a moved, turned frame, `s.polar(n, centre, axis, (k) => {...}, degrees?)` n times round an axis.
- `ref.hole(n, along)`: the point of a hole or named connector, moved along its axis. `hole` and `join` fix which way round a part lies, so give its direction a sign. `turned(p, centre, axis, degrees)` turns a point; `loop("5 5 6").corners[0]` are the corners of a closed polygon of beams, by their lengths between end holes.
- `s.step(text)` closes a step, in the model's language; over 10 parts it splits, unless the sketch has `stepLimit: null`. `s.build()` ends the model.

## States

- `stop: true`, an end stop. The check turns what a motor drives a full circle (a servo's 180 degrees); every hit is an error. A part hung on an axle swings unless cross holes hold it to its carrier. A joint that only swings needs the slip clutch gear 76019 in its train and a part marked `stop` at each end.
- `function: "Arm"`, on every motor and on the part a hand turns: what it drives.
- `guide: { by, along }`: slides between smooth faces of `by`.
- `extension: 40`, of an actuator, in LDU; `part` with a point on each half finds it.
- `angle: 30`, of a turntable: turns its toothed half. Draw what stands on it in a frame turned as far.
- `bend: [20, 0]`, of a universal joint: `lookup part`.
- `grams: 50`, a load on a hung part.
- `title` of a sketch: its name for the child.
- `buy: true`, on the model's sketch, when its concept card allows a buy list: layers and struts then go beyond the stock.

## Loop

1. Within five minutes write what moves and its drive, and check it; then the rest. Leave clearances, stock and pin seats to the check.
2. `brickineer check <model>` lists every fault. Fix all, repeat. In doubt: `brickineer lookup part <id>`, `lookup gears 8:24`, `8:rack`, a gearbox: `part 35188`.
3. `brickineer render <model> --out <dir>`: one picture of sides, drives and poses, or of a close-up per `--focus <label>` or `x,y,z`, `--distance <studs>` half its width; `--pose`, `--views left,top` pick.
4. Export the ends of each movement as `poses`, checked once the default build has no error.
5. `node <workspace>/models/<model>/model.ts` writes the .mpd.

## Done

0 errors in every pose; each warning fixed or explained; the notes give each drive the way and speed you planned; picture and close-ups looked at. No check sees cable lengths or how teeth line up.
