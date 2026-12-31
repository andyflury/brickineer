# Recipes

## What it holds

How a construction is built that no call lays, as lines a look-up prints. There is one: `rotary-shifter.ts`, the sequential gearbox round rotary shifter 35188 as official sets build it. `gearboxLines` gives where the shafts, the driving rings 18947 and the gears stand, how the shifter is turned in each gear, and a worked example with its reductions. `brickineer lookup part 35188` prints it after the part's own facts, through `lookups.recipe` of `kit/index.ts`.

The lines are computed: distances and angles from facts of `knowledge/`, the places of the rings from the shifter's tips, the gears that fit from the catalog. There are none for any other part, and none where design may not use the shifter or the ring, or where no joiner or gears for the example are found.

## What does not belong here

- A construction that a call lays: a ready mechanism, in `mechanisms/`.
- Advice without an official set behind it.
- A number typed into a line that a fact, the catalog or a function of the engine gives. Only the teeth chosen for the worked example are written down, in `EXAMPLE`.
- A single sourced sentence or number: a fact, in `knowledge/`.

## A new entry and its test

A file with a function that takes a part and returns the lines, or none for any part but its own and where design may not use what it needs. `recipe` in `kit/index.ts` calls it, and `lookup part` prints what that gives, so the engine needs no change. The facts it rests on are entered in `knowledge/` first, with their sets.

Its test is in `kit/test/lookup.test.ts` and builds what the lines say, then has the checks judge it: "a sequential gearbox placed from what the look-up says of its shifter has the gears it says, in every pose". "a part is answered with its facts, also one design refuses, and no answer is over 2,000 characters" holds the length of the answer for a part.
