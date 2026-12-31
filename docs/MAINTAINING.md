# Maintaining Brickineer

What only a maintainer does. A family needs nothing of it, and what a contributor needs is in [CONTRIBUTING.md](../CONTRIBUTING.md). Every command here runs from the app folder. The website and its library have maintenance of their own, which is not described here. The website, whose code is not in this repository, imports engine and kit modules from it, so a change to an exported name there is followed in the website.

The maintainer keeps the skills for developing Brickineer itself and the benchmark of the design run privately. Nothing else on this page needs them.

## The whole LDraw library

`knowledge mine` reads the whole LDraw library and the LDCad shadow library. Both are fetched once per machine, from the app folder, into its gitignored `data/`; a copy that is already there is used as it is:

```sh
( mkdir -p data/ldraw-complete && cd data/ldraw-complete && curl -LO https://library.ldraw.org/library/updates/complete.zip && unzip -q -d x complete.zip )
git clone --depth 1 https://github.com/RolandMelkert/LDCadShadowLibrary data/ldcad-shadow/repo
```

## Mining official sets

`knowledge mine` reads the Technic sets of LDraw's repository of official sets and turns what at least two of them show into facts of the knowledge base; `docs/SPEC.md`, Knowledge base, says how. It also measures how the sets since 2010 look, the shares of panels and of each colour in what is seen of them, which adds about a minute to a run. It needs [the whole LDraw library](#the-whole-ldraw-library) and the shadow library and a catalog snapshot, which `catalog build` downloads.

It also needs five of Rebrickable's catalogue files, from which it takes the colours each part exists in: `inventories.csv`, `inventory_parts.csv`, `part_mappings.csv`, `colors.csv` and `color_mappings.csv` from https://rebrickable.com/downloads/, unpacked into `data/rebrickable/`. Download them by hand in a browser, all on one day; Rebrickable allows automation only for the API and, at most once a day, for the archives themselves. They are Rebrickable's data, used under its terms, and what is made of them names it as the source.

1. `node bin/brickineer.ts knowledge mine --fetch` gets the set files that are not there yet, about 30 minutes for all of them, and mines them. After a stop it goes on where it was when it runs again. Without `--fetch` nothing is asked for; `--files <dir>` reads the `.mpd` files of another folder, each named by its set, such as `42083-1.mpd`.
2. `node bin/brickineer.ts knowledge mine --sample 50` prints 50 instances with their parts in the frame of the key part. Check each against the set's file. `--seed 2` draws others.
3. `node bin/brickineer.ts knowledge mine --write` writes `kit/knowledge/mined.json` and `kit/knowledge/mined-sets.json`. Review the difference fact by fact: does it say something a designer needs, and are the exceptions real? What is not wanted goes into `kit/knowledge/rejected.json` as `{ "id": …, "why": … }`, and the command runs again. Neither generated file is edited by hand.
4. Every run also writes what the sets bring into the parts library to `data/knowledge/`: `parts.json`, and in `parts-open.json` each part that stays out with its reason. `node bin/brickineer.ts knowledge mine --numbers` first asks the Rebrickable API, with your own `rebrickableApiKey`, for each BrickLink number it lacks, one call a part. Look up on a page what the output lists under `numberless`, each with Rebrickable's answer, and enter it in `data/knowledge/numbers.json` with where it comes from: `{ "ldraw": "4143", "id": "4143", "name": …, "nameDe": …, "from": … }`. A number that stays uncertain is `"id": null`. Every new part gets a German name there that no other part has, which `sharedGerman` in the output checks, and a part of the library that lacks one a record `{ "id": …, "nameDe": …, "from": … }`. In the output `colours.without` lists the parts without colours, each with the reason: where Rebrickable has the part under another number, store that with the part as `rebrickable`. `colours.contradicted` lists the colours that set files show and Rebrickable does not: look at those in three set files or more, which may mean that Rebrickable has the part under a further number, or that `rebrickable` names another part. A colour under `colours.unlisted` with a BrickLink number and an LDraw code gets a line in `COLOURS` of `kit/looks/colours.ts` first, and the command runs again.
5. Prove the snapshot before it is published: `differs` and `setAside` in the command's output are empty, and `node bin/brickineer.ts catalog build --snapshot data/knowledge/snapshot.json` builds a workspace from it, on which the example models of the website check as before.
6. `data/knowledge/parts.json` is what the library's maintainers import and publish as the next snapshot. Once it is published, delete `data/library/geometry/9001.json.gz`.
7. `node bin/brickineer.ts lookup coverage` prints, for each class of mechanism, its facts by status and how many of them are not measured, the number of official sets its mined facts name, and its ready mechanisms. A class marked `open` has neither a mined fact nor a ready mechanism.

A part the recognisers lack data for is entered like any other, its behaviour in `kit/parts/behaviour.ts` and its library data, until it is published, in `data/knowledge/entries.json`, in the shape the library imports. A set file stays in `data/`: no test, fixture or fact holds any of it.

## Agent reviews

A review with `by: "agent"` comes from a Claude review run: one agent compared the connector render with the LDraw primitives and BrickNet, and a second agent checked each entry before it was accepted. The catalog entry records it as `review.by: "agent"`, and the title of the `render-part --connectors` sheet says `ok by agent` or `corrected by agent` in the brackets at its end. Such a part is shared and usable like any other, but no person has looked at it yet.

To spot-check one and promote it:

1. Render it with `node bin/brickineer.ts render-part <id> --out out/review/<id> --connectors` and read its `verification.review` in the workspace's catalog.
2. Check each connector against the render, and the note's claims against the LDraw file. Corrected parts come first, since their connectors were moved, added or removed by hand.
3. If everything holds, send the same data with `review.by` set to `person` through `catalog propose --by person --send`; if not, correct it as in step 3 of [Contributing to the part catalog](../CONTRIBUTING.md#contributing-to-the-part-catalog).

## Measuring a change to the design run

A change that touches the guide `kit/AUTHORING.md`, a card, a mechanism, the sketch layer or the `design-model` skill is measured before its merge by a blind run: an agent that has never seen an existing model designs one from a fixed concept, on a fixed inventory. The benchmark that does this is one of the maintainer's own tools; a contributor's change is measured by the maintainer.

## Before a release

Raise the version in `package.json` and in `.claude-plugin/plugin.json`; `npm test` holds the two equal. Claude Code keeps an installed copy of the plugin in a folder named after its version. A family gets only what comes with a new version: `claude plugin update` leaves an installed copy as it is while the version is the same.

Run `test/plugin/run.sh`, which needs Docker: it validates the plugin, installs it on a clean machine, runs the hook and the setup there and checks one small model. `npm test` reads the manifests and starts the hook, but installs nothing.

No test can notice that 3D Builds has changed the format of its pages, because no test calls the service. Before each release a maintainer makes one fresh copy of a model with several functions, such as an example model of the website, with the `play-model` skill, opens the page and moves every slider to both ends. When the format has changed, its constants follow: `PAGE` in `engine/src/play/scene.ts` and the `partdown 2` that `engine/src/play/files.ts` puts at the head of each part and body.

`kit/test/play.test.ts` compares the main file, the scene, one body and one part of a copy with `test/fixtures/play/`. The part `px187_7` there ran in the page; the other three files are what the code writes for the crane in `test/fixtures/rigs/crane.ts`, whose copy has not run there. After a change to what code writes there, prove it first on a copy of a finished model made with `--things block,ball --touch J`: open its page and move every slider to both ends. Then record the files again from what the test writes.

A change to the words `play-model` gives the agent that sends is tried on a private page of your own before it ships: a fresh agent for each call gets the new words, and the log of each has to show that it read every file of its call before it sent them.
