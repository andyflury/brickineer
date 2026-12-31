# The test-kit

Slats, an invented building system, on which the engine's own tests run. It is deliberately unlike bricks: where it and the kit in `kit/` say different things, a rule left in the engine shows as a failing test. Nothing a family uses reads it, and no test of `engine/test/` loads `kit/`.

| Part | What it is | Its ends |
|---|---|---|
| `slat5` | a bar 125 x 25 x 12.5 LDU with five round holes 25 apart | five `bar-hole` |
| `rod4` | a round rod 100 long | one `bar` |
| `plug` | a peg 25 long, which holds two slats together | one `pin` |
| `cog12`, `cog30` | discs 12.5 thick with 12 and 30 teeth and a hole for a rod | one `socket` |
| `oval` | a disc 12.5 thick with a hole for a rod, which counts as oval though it is drawn round | one `socket` |
| `turner` | a motor, 75 x 25 x 50 | one `socket`, its output, and a `bar-hole` 25 to either side of it, by which two plugs hold it and out of which it blows a rod |

A `band` is stated between two cogs as a string of it. It has no drawing and no entry in the catalog.

## Where it differs

- **The grid.** A unit is 25 LDU, and so is a level. A slat is half a unit thick. Nothing stands on studs.
- **The joints.** A `bar` in a `bar-hole` turns and slides along it; a `pin` in a `bar-hole` is rigid; a `bar` in a `socket` is rigid, joined from a quarter of its depth on and deep enough from a third on. No other two ends fit. A rod has no collar.
- **The motion.** Two cogs mesh side by side alone, with 1.5 LDU between their shafts for each tooth of both together and 2 LDU more, so 12 and 30 teeth are 65 LDU apart. A cog of 30 teeth slips on its rod when what it turns is held fast. Two ovals 50 LDU apart, on rods in one slat, turn opposite ways and once for a turn, but the second runs ahead and falls back on the way: a relation by place, which asks to be followed in steps of 3 degrees. A band round two cogs turns them the same way, by their teeth, and slips. A turner blows a rod out of either of the holes beside its output, by itself: a joint that moves without a motor or a hand. A slat said to work as a `finger` on an oval is pushed round by it, by 0.3 radians times one less the cosine of the angle between the oval's long side and the slat its rod turns in, and nothing pulls it back: a relation by place that only pushes, read against that slat, in steps of 3 degrees. Any part said to work as a `hook` on a cog lets it turn one way alone, wherever it stands.
- **What a part is** follows from its number, never from its name, and names only what is a shaft, a pin, the bar of a wall and what a strut is cut from.
- **Colours and craft.** Three colours, 301 to 303; a rod may run 75 LDU between two supports and 50 beyond the last.

A chain, a tread, a spring, a layer, a ready mechanism and the reading of sets are left empty: `Kit` asks for them, and Slats has none.

## Where it is

- `index.ts`: the `Kit` the engine is handed. `parts.ts`: the parts as a catalog holds them, and what they are and do. `joints.ts`: which two ends fit. `motion.ts`: how two cogs mesh, two ovals turn each other, a band runs round two cogs, a turner blows out a rod, an oval pushes a finger and a hook holds a cog one way. `colours.ts`: the colours.
- `drawings/`: the parts in LDraw's format, laid out like LDraw's library: `parts/` a file each, `p/` the shapes they are made of. The ends stand in `parts.ts` and are not read from the drawings, so a drawing that is read wrongly does not show here.
- `knowledge/`: one invented source and the figures of the turner.

`engine/test/start.ts`, which every test of the engine starts with, hands the test-kit to the engine and writes its drawings, its catalog and an inventory of 20 of each part into temporary folders, so the tests need no download.

## What stays out

It stays at about these parts. A new part, end or field comes only with a test in `engine/test/` that needs it, and its numbers are chosen so that they agree with LEGO's in nothing the test is about.
