# Modules

## What it holds

`tracked-hull.ts`, the hull the tracked models share. A model calls three functions of it with its sketch and its language: `hullFrames` lays the floor and both frames, `hullDrive` the motor mounts, both drives, both tracks and the battery box on its rods, and `receiverDeck` two pillars with a plate and the IR receiver. The step texts are in English and German, with wording of their own for a model with a colour scheme. A model imports the file as `brickineer/modules/tracked-hull.ts`; the fixture model `tracked-vehicle` does.

## What does not belong here

- Anything a designing agent is told of. The guide `AUTHORING.md`, the parts card and the look-ups name no module.
- What several kinds of model need: a ready mechanism, in `mechanisms/`. The hull takes its motors from there.
- What one model needs: it stays in that model.

## A new entry and its test

None is added. The hull is kept for the models that import it, whose built `.mpd` must not change with it.

`test/fixture-models.test.ts` holds that for the fixture models: "each fixture model writes its recorded .mpd and keeps its recorded findings". `kit/test/colours.test.ts`, "what the toolkit draws itself takes the colours of a scheme", builds the hull with a scheme.
