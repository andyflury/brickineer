# Motion

## What it holds

The kinds of motion, each a `MotionKind` of `engine/src/checks/mechanism/kind.ts`. `index.ts` lists them, and their order there is the order of the couplings, the findings and the facts.

- `gears.ts`: gears in mesh. It walks every pair of a model once and asks a file for each mesh: `spur.ts` for parallel shafts, `worm.ts`, `bevel.ts` and `crown.ts`. Each says how the two stand to each other, what turns what, and where their teeth share room.
  - `teeth.ts`: the gears of a part, and the measures all of them share, such as the pitch radius for each tooth and how far off a pair still reads as meant to mesh.
  - `crossing.ts`: which gears can mesh on shafts at a right angle, and how far each stands from where the two lines cross.
  - `gear-facts.ts`: what the look-up and the parts card tell of a gear, and what stands in and drives a differential.
- `rack.ts`: a pinion on a rack: how far off the rule the two still mesh, where a row of racks ends, and when their teeth may share room, which is while the rack slides.
- `chain.ts`: two sprockets on one loop of a chain or a tread, and how two wheels share the straight run of a loop.
- `screw.ts`: the screw of a linear actuator.
- `cam.ts`: a cam and what rests on its rim: which parts follow it, on either side of it, how the two outlines touch in every pose, how far each hole lifts, which further cams a follower comes to, what a designer states of a rubber band that draws one back and when that counts for nothing, and what the look-up says of it. It is a relation by place that only pushes.
- `stepper.ts`: a knob wheel that the pin of a crank takes along a quarter a turn: at which distances it does, where the pin leaves the wheel, and what the look-up says of it. It is a relation by place, still between two steps, that asks for finer steps of the sweep.
- `belt.ts`: a round belt in the grooves of two pulleys: how fast and which way it turns the second, that it slips, when it hangs loose or is stretched too far, and what the look-up says of pulleys and belts.
- `ratchet.ts`: a pawl in the teeth of a gear, which a designer marks with `works`: which gears one holds, where its tip stands, that the gear turns on past it one way alone and by whole teeth, how far it misses, which way its lever can hold, whether it lets go and whether it ever holds, and what the look-up says of these gears and of the parts that sets use as a pawl. It is a coupling that holds one way.
- `air.ts`: pneumatics: that the air in a cylinder moves its rod through its stroke, which ports and valves lack a hose from a pump or a tank, on which connectors more than one hose ends, how many strokes of a pump a cylinder takes, and what the look-up says of these parts.
- `ring.ts`: a driving ring and the changeover catch in its groove: which clutch gear its dogs turn, where its joiner holds it, how the catch slides it, and what the look-up tells of these parts.

What a designer asks about them:

- `offsets.ts`: `brickineer lookup gears`, where two gears mesh on the grids, where a chain round them closes and where a pinion runs over a rack.
- `gear-card.ts`: the section "Shafts" of the parts card.

And what a chain, a tread and a spring are made of:

- `track.ts`: the chain and the tread the sketch lays: the link of each, which end of a link hangs on which of the one before it, and the sprocket of a tread.
- `spring.ts`: how much room the eye of a shock absorber leaves the coil on its other half.

## What does not belong here

- The teeth of one gear, the pitch of a link, the dogs, groove and detents of a driving ring, the groove of a pulley, the knobs of a knob wheel, the ports and the bore of a pneumatic cylinder, the holes a cam turns on, the turns of an actuator and the travel of a spring: they are the parts' own, in `parts/gear-title.ts`, `parts/behaviour.ts`, `knowledge/` and in the drawings.
- Which parts are bent between others and the line they take: `parts/flexible.ts`.
- How a whole model moves, what yields first, what meets on the way, how a track runs round its wheels and how a spring gives, which are general: `engine/src/checks/` and `engine/src/geometry/track.ts`.
- How much longer than its way a tread may be: a fact in `knowledge/`.

## A new entry and its test

- **A kind of motion:** a file here with its `MotionKind`, and its place in `index.ts`. Two round parts that do not slip take their terms from `rolling` in `kind.ts`, and `PLAIN` there is a coupling without a slip, a thread or an end. A kind that ties where parts stand, and not how fast they move, gives the `gap` by which a pose misses that, and its `terms` are the change of the `gap`; where what it moves runs fast for a part of a turn, `finer` says by how many degrees its first shaft may turn in a step, and of one that only pushes no such step may let the part fall by 10 LDU or more. One that holds one way alone says so by `oneWay`, its `terms` adding up to 0 or more, and by `tooth` how far apart the places are at which it holds; what it holds is the last of its `parts`. With `oneWay` and a `gap` it only pushes that part: the `gap` is how far the two are apart, and it names every pair that can come to touch, not only those that do as drawn. Whether the part comes back by its weight or a spring the engine finds out; what else presses it on, such as a rubber band, the kind says by `pressed`. What a part does that no geometry shows is a role of the kind (`roles`), which a designer states with `works` and the kind reads from the part; the role says whether its `free` is the axis of a turn or a way. A kind that drives names the joint that moves by itself in `joint`, with `pushed`: the part it lies in and the words for what moves it, as `air.ts` does; it needs no coupling. Which part a kind moves it may find out by `freedomsOf(view)` in `solver.ts`, how the joints alone let the parts move. What it finds in a view it reads once, with `oncePerView` in `checks/view.ts`, so that no trait depends on which is asked first. What a designer has to know to draw it, and what the check cannot say of it, goes into `says`, which `lookup part` prints, and neither into `AUTHORING.md` nor into the parts card. The engine knows no kind by its name: where the traits cannot carry something new, `MotionKind` or `Coupling` grows for every kind. It needs a rig in `test/fixtures/rigs/` and a test that turns it, as those of `kit/test/motion.test.ts` do. `kit/test/kinds.test.ts`, "the engine takes what a kind says by its traits: a mesh of an unknown name turns, slips, holds and ends as it says", holds the traits themselves.
- **A way for two gears to mesh:** a `MeshRule` in a file of its own and its line in `RULES` of `gears.ts`; `kit/test/checks.test.ts` holds each at its distance, off it and without a collision in any phase.
- **A link:** its `tread` in `parts/behaviour.ts`, with its pitch, and its number in `track.ts`. `Track` and `ChainPart` in `engine/src/kit.ts` name one link each, so another takes the place of the one there is. The tests lay it round its wheels and let the checks look at it: `kit/test/sketch.test.ts`, "a tread goes round raised sprockets, road wheels and return rollers of any radius" (MECHANISM-2), and `kit/test/tracks.test.ts`.
