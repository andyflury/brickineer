# Craft

## What it holds

- `limits.ts`: the limits of good structure beyond which the structure check warns, in LDU: how far an axle may run between two supports and beyond the last, how far a part may reach beyond its outermost connection and from which length on that is asked, and how far apart a motor's mounting points have to be; the holes that beams side by side share, how many of them make a wall and how thick they are, and the most beams in walls that an official set has.

## What does not belong here

- What makes a model unbuildable, such as a floating part or a collision, which a check of the engine decides.
- A tolerance of a computation, such as the sine within which two directions count as parallel: it stays with the check that computes, in `engine/src/checks/`.
- What a part bears before it gives way: a fact with a source in `knowledge/`, read by `parts/limits.ts`.
- Advice in words, which stands in `AUTHORING.md` and the skills.

## A new entry and its test

A field of `Craft` in `engine/src/kit.ts` and its number in `limits.ts`, with the set or the build it comes from where there is one. The check that reads it reports a warning, never an error. `kit/test/checks.test.ts` takes a model on either side of the number, as "an axle at exactly the longest span is no warning, however the model is turned, and one a hair over it is" does.
