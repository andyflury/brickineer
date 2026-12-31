# Joints

## What it holds

- `table.ts`: the kinds of connection, a row for each pair of ends that fit, such as a pin in a round hole. It says which movement the pair leaves, whether it is seated by its lines, its bases or its middles, how much of the end has to sit in the hole and from which length on the two are joined, with the words for one that shares less, whether a cross fits at quarter turns alone, whether the end slides when it is pushed, how far its shoulder may lie inside the mouth, how much room the holder of a ball takes, and what holds the movement: nothing, friction or a tight fit. For two cylinders of no standard size, and for the halves of a constant-velocity joint, it decides by their group and their steps.
- `shafts.ts`: which types of end are those of axles, pins and the holes they go through. The sketch counts these holes in a row and centres a part on such an end, and the checks tell an axle, and a part that only turns in its holes, by them. It also says how wide the collar of a pin is: so far round a hole, and 1 LDU more, two joined parts may share room.

A pair without a row does not mate.

## What does not belong here

- The types of the ends, and how an end is read from a drawing: `engine/src/catalog/connectors.ts`. The ends of one part come from its drawing, from the parts library and from `parts/behaviour.ts`.
- How a connection is found and checked, with the tolerances of a line, an angle and a turn, which is the same for every kind: `engine/src/dsl/seat.ts`, `engine/src/dsl/found.ts` and `engine/src/checks/connection.ts`.
- Which pin holds by friction: `parts/friction.ts` reads it from the part's name.
- How high a brick and its stud stand: `parts/measures.ts`.
- A joint between the bodies of one part, such as a turntable or a shock absorber: it is the part's own, in `parts/behaviour.ts`.
- How gears, racks and screws carry a movement, which is no connection: `motion/`.

## A new entry and its test

A row in `JOINTS`, whose fields `JointRule` in `engine/src/dsl/compat.ts` explains; what `USUAL` says holds where the row says nothing else. A pair of types has one row, and an end of a type no row names is joined to nothing. `kit/test/joints.test.ts` holds a row for each with its numbers written out, "every pair of the table joins as deep and as firmly as it did", and "two ends the table lacks do not mate, whichever is named first" fails on a pair it does not list. A row that lets an end mate that did not may change which parts official sets confirm (CATALOG-1), so the fixture catalog is built anew and compared, as "catalog.json matches a fresh build" in `kit/test/catalog.test.ts` does.
