# Knowledge base

## What it holds

- `facts/<group>.json`: rules, ranges and limits entered by hand, by group of classes; `facts/parts.json` has those about a part without a class.
- `classes.json`: the kinds of mechanism, structure and bodywork, with what each does and its typical parts.
- `sources.json`: where facts come from, with address, licence and what may be taken.
- `trials.json`: readings and builds on real bricks. A fact's status is computed from them.
- `mined.json` and `mined-sets.json`: the facts official sets show, and the files they were read from. `brickineer knowledge mine --write` writes both.
- `rejected.json`: ids of mined facts a maintainer refused, each with its reason.
- `recognise/`: what the miner names a mechanism by. `shafts.ts` lists the kinds of motion a set is read with and finds its shafts and wheels, `classes.ts` has a recogniser for each kind, and `parameters.ts` defines each value that is read and makes facts of them.
- `stated.ts`: which facts a part's own lines in the look-up state already, by id.
- `LICENSE.md`: whose the text is and what the mined files are licensed under.

`engine/src/knowledge/load.ts` is the one reader of the JSON files and refuses what does not fit `engine/src/knowledge/types.ts`. `docs/SPEC.md`, Knowledge base, describes the form.

## What does not belong here

- Advice on how to build something: it goes into a check, a skill or the guide `AUTHORING.md`.
- A part's connectors and its mass, which the parts library holds, and what a part does, which is in `parts/behaviour.ts`.
- What a function computes, such as the distance at which two gears mesh, and mechanics every agent knows.
- Anything from a closed section of a set file (KNOWLEDGE-2), and a source's own text, table, drawing or model.
- What one family's builds taught: that is in its workspace's `wiki/`.
- An edit by hand of `mined.json` or `mined-sets.json`.

## A new entry and its test

- **A fact:** an entry in `facts/` with a permanent id and one sentence, `{value}` standing for its number, and as evidence the source, the place in it and how the source knows it (KNOWLEDGE-1); a German text too where its class has a German name. A new source goes into `sources.json` first. `CONTRIBUTING.md`, Proposing a fact, says what is taken. `kit/test/knowledge.test.ts` reads every file: "every fact, class, source and trial in the app is well formed", "every class has a fact but those listed here, and every fact reads as one sentence in each language it has", "every part a class or a fact names is in the catalog".
- **A trial:** an entry in `trials.json` that names the facts and mechanisms it touched; "the latest trial decides a fact's status, also through a mechanism that rests on it".
- **A figure of a motor, an actuator or a bend limit** is also in the fixture catalog, which is built anew as `parts/README.md` says.
- **A recogniser or a parameter:** in `recognise/`, with a rig in `kit/test/mine.test.ts` whose lengths are known, as in "the rigs are named as what they are". A kind of motion it reads stands in `MINED` in `shafts.ts` and asks for the solid of no part. Then the sets are mined again (`docs/MAINTAINING.md`, Mining official sets).
