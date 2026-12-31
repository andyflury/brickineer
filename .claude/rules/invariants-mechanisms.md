---
paths:
  - "engine/src/checks/treads.ts"
  - "engine/src/geometry/track.ts"
  - "engine/src/sketch/loops.ts"
  - "engine/src/sketch/mechanisms/**"
  - "engine/src/sketch/sketch.ts"
  - "kit/mechanisms/**"
  - "kit/motion/**"
---

# Invariants — mechanisms

What a ready mechanism builds and refuses, and what the sketch lays round wheels. What an invariant is and how one is written is in [`README.md`](README.md).

- **MECHANISM-1, A mechanism builds what it states or places nothing.** An option it does not have, a required one left out, a value outside its range and a place off its grid are refused, with the options or the nearest value there are. What a mechanism places passes every check, where the model provides what the call and its ports name; what is missing there the connection check reports, what the stock lacks the inventory check, and stability belongs to the model. A refused mechanism leaves no part, layer, step, label or fault behind but the one fault that names its cause. Chokepoint: `mechanism` in `engine/src/sketch/mechanisms/define.ts` and `Sketch.whole` in `engine/src/sketch/sketch.ts`. Enforced by `kit/test/mechanisms.test.ts` › "an unknown option, a missing one and a value outside its range are refused by name with what there is", "a refused mechanism leaves nothing behind, and what builds on its ports depends on it", "every mechanism returns the ports it declares, no more and no fewer", "an option left out builds what its default says"; for a place off its grid and for what is placed the evidence is each mechanism's own test: `kit/test/ready-motor.test.ts` › "an output off the grid or too low is refused with the nearest places that work", "every motor and the crank builds in every direction, on the floor and on what the caller builds", "a motor is held against its bricks also while no shaft holds it", `kit/test/ready-battery.test.ts` › "a battery box off the grid or asked to run a way it cannot is refused with what works", "the battery box stands or lies between its holders whichever way its switch faces", "four pins free the battery box" (all skipped without the LDraw files of the fixture catalog in `data/`).
- **MECHANISM-2, A tread the sketch lays is one the checks pass.** Laid round its wheels, with each sprocket turned as the call says, a tread is closed, seated in every sprocket, neither short nor slack by the check's own measure, and cuts into none of its wheels; a loop that cannot be is refused whole, with the places that close. Chokepoint: `wayRound` in `engine/src/geometry/track.ts` and `roundOf` in `engine/src/checks/treads.ts`, which the call and the check both ask. Enforced by `kit/test/sketch.test.ts` › "a tread goes round raised sprockets, road wheels and return rollers of any radius" (skipped without the LDraw files of the fixture catalog in `data/`), "a tread that cannot close is refused with the places that do, and so is a wheel it does not reach", `kit/test/tracks.test.ts` › "a tread too short or too slack for its wheels is named with how far, and one as official sets draw it is not", "a loop has in the check the slack the call gave it, whichever wheels it goes round" (both skipped without the LDraw files of the fixture catalog in `data/`).
