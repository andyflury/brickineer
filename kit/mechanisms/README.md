# Ready mechanisms

## What it holds

What models of several kinds need, each one call that draws in a model's sketch, refuses what it cannot build and returns its ports:

- `motor.ts`: an M, L, XL or servo motor or a hand crank, lying in Technic bricks that bear its shaft.
- `battery.ts`: battery box 58119c01 between two Technic bricks, freed by pulling four pins.
- `grid.ts`: what the two share: the measures of the stud grid, a pillar, and the frame each draws in.
- `index.ts`: exports each mechanism and lists it in `MECHANISMS`. The parts card and `lookup mechanism` read that list, and a model imports this file as `brickineer/sketch/mechanisms/index.ts`.

A report names the line of the model that called a mechanism, never a line in here.

## What does not belong here

- A construction that one kind of model alone has needed: it stays in that model until a second kind needs it.
- `mechanism`, which makes the call from a declaration, refuses a wrong option and takes a refused mechanism back whole: `engine/src/sketch/mechanisms/define.ts`. The text of the card is in `card.ts` beside it.
- A connection. A mechanism says where its parts are, and the engine finds what joins them.
- A construction told in words, which is a recipe (`recipes/`), and a fact with a source (`knowledge/`).

## A new entry and its test

A file of its own that calls `mechanism` with a declaration: what it does, each option with its range and its default or that it is required, its ports, what it cannot do, the classes of `knowledge/classes.json` it builds, the facts it rests on, and a `sample`, the options of one valid call with which it stands alone. A place off its grid is a `Refusal` that names the nearest ones that work. `index.ts` exports it and lists it in `MECHANISMS`.

- `kit/test/mechanisms.test.ts` runs over `MECHANISMS` and so takes the new one by its `sample`: "every mechanism returns the ports it declares, no more and no fewer", "an option left out builds what its default says", "a mechanism's parts carry the line of the model that called it".
- A test file of its own, as `kit/test/ready-motor.test.ts` and `kit/test/ready-battery.test.ts` are, shows what those cannot: that it passes every check over its whole range, as "every motor and the crank builds in every direction, on the floor and on what the caller builds" does, and that a place off its grid is refused with what works, as "an output off the grid or too low is refused with the nearest places that work" does (MECHANISM-1).
- `kit/test/guide.test.ts` holds the length of its lines on the card, "the parts card fits 22,000 characters and its list of mechanisms 1,700", and `kit/test/knowledge.test.ts` that its classes and facts exist.
