# The kit

What is specific to building with LEGO: what the parts are and do, the ready mechanisms, the facts, the colours. The engine in `engine/` knows how things are built and asks the kit for the rest.

| You look for | It is in |
|---|---|
| What a part does: a motor's output, a rack's teeth, a joint's two bodies, a driving ring's dogs | `parts/behaviour.ts` |
| What a part is by its name: a wheel, a beam, a flat panel, what a layer is laid of | `parts/is.ts` |
| A part's category, its name for the child, its pin friction, its gear read from the title, its known geometry | `parts/` |
| Which two ends fit, how deep they sit and what holds them, which ends are those of axles, pins and their holes, and how wide a pin's collar is | `joints/` |
| Which parts are bent between others, such as a belt and a hose, what takes them and the line they run | `parts/flexible.ts` |
| The size of a stud, of a brick and of a plate, the pins and the slip gear chosen by themselves, the words of the parts card | `parts/` |
| The body of a part drawn by hand for the playable copy | `parts/drawings/` |
| How gears, a worm, a rack, a chain, a screw, a cam, a belt, a knob wheel, a pawl, a driving ring and its catch carry a movement, how the air moves a cylinder, and at which distances they mesh | `motion/` |
| The chain and the tread the sketch lays, the room round a spring's eye | `motion/` |
| How far an axle may run free, how far a part may reach, how many beams make a wall | `craft/` |
| A motor or a battery box, ready to place | `mechanisms/` |
| The hull of the tracked models | `modules/` |
| How to build the gearbox round rotary shifter 35188 | `recipes/` |
| A number, a rule or a limit with its source, and the trials on real bricks | `knowledge/` |
| What recognises a mechanism in the file of an official set | `knowledge/recognise/` |
| The colours, a part's usual colour, the words of a concept picture, the brick beside a playable copy, how official sets look | `looks/` |
| How a designer writes a model | `AUTHORING.md` |
| The tests of engine and kit together | `test/` |

Each folder but `test/` has a `README.md` that says what it holds, what does not belong there and what a new entry and its test need.

A part's connectors, its review, its mass and its German name are in the parts library, which publishes them as catalog snapshots.

## How the kit reaches the engine

`Kit` in `engine/src/kit.ts` declares what the engine asks for. `index.ts` here is that object, put together from the folders, and exports it as `kit`. `entry/register.ts` hands it to `useKit`, which refuses a second one, and the engine reads it through `kit()`, which fails when none was handed in. The engine calls `kit()` inside a function, never while a module loads.

- The command line, the files of `entry/` that a model imports and the tests' `test/fixtures/workspace.ts` import `entry/register.ts` first. `entry/doctor.ts` imports it only when it builds a catalog, because it runs before the packages are linked.
- The kit's code imports the engine by name, such as `@brickineer/engine/sketch/sketch.ts`, and nothing else outside its folder. The files of `test/` import by relative path.
- The website, whose code is not in this repository, registers nothing and imports `parts/motors.ts`, `parts/category.ts`, `parts/names.ts` and `looks/colours.ts` directly, so these read no file and import of the engine types alone.
- What a new file adds reaches the engine once `index.ts` leads to it; a ready mechanism is listed in the `index.ts` of `mechanisms/`. The JSON files of `knowledge/` and the drawings are read from their folders by name.

## What a change needs

A commit and a new version, which a family gets with the next update of the app. The website's parts catalogue waits for more: the category, figures, order, colours and pictures of its parts are stored with each catalog snapshot, so there a change to `parts/` shows with the next one. After a change to a file that decides a catalog entry a workspace's catalog is older than the app; `brickineer doctor` says so, and `brickineer doctor --fix` builds it anew. In the kit these files are `joints/table.ts`, `motion/teeth.ts`, of `parts/` `behaviour.ts`, `card.ts`, `flexible.ts`, `friction.ts`, `gear-title.ts` and `known-geometry.ts`, and of `knowledge/` `facts/`, `sources.json` and `trials.json`; `SOURCES` in `entry/doctor.ts` lists them, and `test/doctor.test.ts` fails when the build asks another file of `parts/` or `motion/`.

`npm run test:kit` runs the tests here and those in `test/` of the repository. `CONTRIBUTING.md` says how a change is proposed, and `docs/MAINTAINING.md` which changes are measured by a blind run.
