# Parts

## What it holds

- `behaviour.ts`: what a part does, by BrickLink number (`OVERRIDES`): the connector a motor drives, the teeth of racks and sprockets, joints and their bodies, chain and tread, driving rings, catches, clutches and differentials, the ports and bores of pneumatic parts, the grooves of pulleys, the knobs of knob wheels and the holes a cam turns on, and connectors of the five types a library snapshot may not name. `EVIDENCE_EXEMPT` lists the LDraw files whose axle holes are no connectors.
- `flexible.ts`: the parts that are bent to run between two others and stated as a string of them (`FLEXIBLE`): the round belts x71, x89 and x90 with how thick each is, and the air hose 5102. It says for each what it runs from and to and the line it takes.
- `is.ts`: what a part is by its English name, the one answer for every check, the sketch and the cards: a wheel, a pulley, a bush, an axle connector, a battery box, a pin, a beam, a flat panel, a rectangular brick or plate and more. `MISLEADING` says what a part is whose name misleads, by its number.
- `measures.ts`: the stud and the plate in LDU, how high a brick, a plate and a stud on them stand and the room a stud takes, the steps between the places of a shaft on bricks, plates and beams, and the density of the plastic.
- `limits.ts`: the torque a part gives way at, read from the facts, and what stands in for a part nobody measured.
- `pins.ts`: the pins the sketch joins with, with how much each holds together, and the slip gear a warning recommends.
- `bricklink.ts`: BrickLink's number of a part whose id in the parts library is another, which every BrickLink XML list names.
- `cable.ts`: the LDraw files from which cables and their plugs are drawn, and the group by which the shadow library marks the sockets they go into.
- `category.ts`: the one category of a part by rules on its English name, and what each category is called in both languages.
- `names.ts`: what a child calls a part, by rules on its English name: German names for parts whose catalog entry has none, and plainer English ones.
- `gear-title.ts` and `friction.ts`: tooth count and type of a gear, and the friction of a part's pin ends, read from LDraw's title and the part's name.
- `tyre.ts`: whether an LDraw title names a tyre, by which an order takes a wheel apart into rim and tyre, and the colour a tyre is ordered in.
- `known-geometry.ts`: the connectors a part must have by its name or its number, which `catalog build` compares with those it found.
- `catalogue.ts`: the order of the parts catalogue, the part that stands for each category, the colours of its pictures and which figures a category tells.
- `card.ts`: how the parts card shortens a name, its sections of parts with an even row of holes, and the words of a name that tell nothing.
- `motors.ts`: the numbers that count as a motor in a model's parts list.
- `drawings/`: bodies drawn by hand for the playable copy, `<part>.txt` for a part's first body and `<part>-<body>.txt` for any other.
- `LICENSE.md`: the licences of a generated catalog.

## What does not belong here

- Which two ends fit and how deep they sit: `joints/`.
- A connector of any other type, a review, a mass, an equivalent part, an LDraw mapping or a part's own German name: the parts library holds them (`CONTRIBUTING.md`, Contributing to the part catalog).
- A number that rests on a source, such as a motor's speed, an actuator's turns or a bend limit: it is a fact in `knowledge/`, and `catalog build` puts it with the part.
- A bevel gear's toothed faces and the spacing of a worm, which the engine measures on the mesh.

## A new entry and its test

- **What a part is:** a field of `PartIs` in `engine/src/kit.ts` and its pattern in `is.ts`, or for one part whose name misleads a line in `MISLEADING`. `kit/test/parts-are.test.ts` holds a row for each field: a part that has it and one of a like name that has not.
- **Limit of a part:** a fact with its source in `knowledge/facts/`, and its case in `limitOf`; `kit/test/lookup.test.ts` and `kit/test/loads.test.ts` read it.
- **Behaviour:** a line in `behaviour.ts` under the part's BrickLink number, with a `note` that says where a measured value was read, where its kind has one. The part has to be in the fixture workspace's catalog, which is then built anew with the last of the three commands in `CONTRIBUTING.md`, Proposing a change. `kit/test/catalog.test.ts` holds both, "every override names a part of the fixture workspace's catalog", which lists the parts the fixture snapshot lacks, and "catalog.json matches a fresh build"; add the measured data to a test there, as "racks, rings, catches, dogs and a differential's spindle carry their measured data" does.
- **A number at BrickLink:** a line in `bricklink.ts`, and a case in `kit/test/inventory.test.ts`, "a BrickLink list names a part by BrickLink's number where its id is another, with and without a colour".
- **A part bent between others:** its entry in `FLEXIBLE`, which lifts it out of `unusable` and lets only a string with `of` place it (CATALOG-1). A belt also needs its line in `BELTS` and its fact `belt-<part>-inside`. `kit/test/belt.test.ts` and `kit/test/sketch.test.ts`, "a string of a part is refused between ends it does not fit", draw them.
- **Known geometry:** a rule in `familyRule` or a line in `SINGLES`, and the fixture catalog built anew, whose entry for the part names the rule.
- **Category:** a rule in `category.ts`, the first that matches deciding; `kit/test/category.test.ts` counts the parts of each.
- **Name:** a rule in `names.ts`; `test/viewer.test.ts`, "every catalog part has a German name".
- **Gear title or pin friction:** `kit/test/catalog.test.ts`, "gear data comes from titles and overrides" and "pin friction reads titles and names".
- **Catalogue:** the tests of the pictures in `kit/test/render.test.ts` read the colours and the unprinted parts. No test in this repository covers the order, the part that stands for a category and the figures; the website, whose code is not here, shows them.
- **Motor:** its output in `behaviour.ts` with its figures as facts, else its number in `UNMEASURED_MOTORS` of `motors.ts`. `kit/test/category.test.ts`, "every catalog part named a motor counts as a motor", holds the list against the fixture catalog.
- **Drawing:** a file in `drawings/` of at most 3,000 characters and its line in `DRAWN` of `kit/test/shape.test.ts`, whose test "a drawing made by hand is its part" compares it with the mesh.
