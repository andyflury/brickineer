# Contributing to Brickineer

Thank you for helping. Questions, ideas and models to show belong in [Discussions](https://github.com/andyflury/brickineer/discussions); problems and concrete suggestions belong in issues.

## Reporting a problem

Open an issue from one of the [templates](https://github.com/andyflury/brickineer/issues/new/choose):

- **Bug**: a command, check, render or viewer that fails or gives a wrong result. Include the command, its output and what `brickineer doctor` prints (ask Claude to run it; in a checkout it is `bin/brickineer doctor`).
- **Build problem**: a model that did not build or did not work on real bricks. Name the model and the step, add photos and say what happened. These reports are how checks and modules improve.
- **Feature**: something Brickineer should do.

An issue about the website [brickineer.com](https://brickineer.com) or its library belongs here too. The website's code is not public, so a change to it cannot be proposed as a pull request.

Report a vulnerability in private, as [SECURITY.md](SECURITY.md) says, never in an issue.

Never paste API keys or `settings.local.json` into an issue. A child's name, a photo of a person and a family's contact details do not belong in an issue either: describe a photo that shows somebody.

## Proposing a change

1. Fork the repository and create a branch from `main`.
2. Make the change. Run `npm test` and `npm run typecheck`; both must pass (`npm run test:engine` and `npm run test:kit` are the two halves of the first). A change to a check or module comes with a test, in `engine/test/`, on the invented parts of `test-kit/`, when it is about a rule that holds for any system of parts, in `kit/test/` when it needs LEGO parts, and in `test/` when it is about the command line, the plugin or a skill, and must not change any existing model's `.mpd` or `check` findings unless that is its purpose.
3. Open a pull request that says what changes and why.

A checkout needs its npm packages before anything runs, and most tests need Chromium, the BrickNet data and the LDraw files of their own fixture workspace. These three commands, from the app folder and in this order, install and download them once; the third gets the LDraw files:

```sh
npm ci --ignore-scripts
bin/brickineer doctor --fix
CLAUDE_PLUGIN_OPTION_WORKSPACE=$PWD/test/fixtures/workspace node bin/brickineer.ts catalog build --snapshot test/fixtures/catalog/snapshot-1.json
```

`npm ci --ignore-scripts` runs no install script of a package, as `doctor --fix` installs them too. It also links the app's own packages `engine`, `kit` and `test-kit`. Without a workspace of your own `doctor --fix` ends by reporting the workspace as missing, which the tests do not need. The third command changes no committed file when every download arrives. When it lists parts under `setAside` as "not fetched", restore the catalog with `git checkout test/fixtures/workspace/catalog` and run it again.

Without the LDraw files more than half of the tests are skipped, and without Chromium those that open a page or draw a picture; each names the command that gets what it lacks. A run without the files passes in about two minutes without having checked a model, so get the files before you open a pull request. Some tests also need the whole LDraw library, which only a maintainer keeps, and are skipped without it.

GitHub runs `npm ci --ignore-scripts`, `npm run typecheck` and `npm test` on every pull request and on `main` (`.github/workflows/test.yml`), without the LDraw files and without Chromium. A green run there shows that a fresh clone works, not that the models were checked.

With the files `npm test` took 7 minutes and at most 6 GB of memory on a computer with 22 processor threads and 16 GB. `npm run test:kit`, by far the longer half, runs five test files at a time, the slowest first, and node keeps the compiled `.ts` files of a run in `data/compile-cache/` for the next. While you work, run the one file you change: `node --import ./test/fixtures/workspace.ts --test kit/test/belt.test.ts`, and for a file of `engine/test/` `node --import ./engine/test/start.ts --test engine/test/snap.test.ts`.

A git worktree needs its own: a `node_modules` linked to another checkout's leads to that checkout's engine, so the tests would run the wrong code.

What is specific to building with LEGO goes into `kit/`, never into `engine/`: a part number, a rule on a part's name, a measure, a colour, a kind of connection or of motion, a ready mechanism, a fact. The engine asks for it through `Kit` in `engine/src/kit.ts`; `docs/SPEC.md`, Engine, kit and entry, describes both.

## Contributing to the part catalog

A part outside the parts the maintainers have verified gets a catalog entry marked `unverified`, with no confirmed connectors, which limits what can be designed with it. A part marked `derived` (hole connectors derived from the LDraw geometry), `failed` (a check found a problem, listed in its `verification.findings`) or `unusable` cannot be used in a design at all until it is reviewed. A part marked `confirmed` was looked at by nobody: official sets seat another part on every one of its connectors that can mate, or, where the holes were derived from the LDraw geometry, on every one of those, and its `verification.seen.by` names them. What sets confirm comes from [mining](docs/MAINTAINING.md#mining-official-sets), never by hand. A verified entry helps every family, because `catalog build` adds every part of the parts library's catalog snapshot to each workspace's catalog, owned or not; a model fetched from the community library that uses such a part then builds, checks and lists it in the shortfall.

A part's data (connector corrections, the review, recorded discrepancies, mass, equivalence, LDraw mapping, the number at Rebrickable where that is not the BrickLink number, the colours it exists in with who lists them, and German name) lives in the parts library, not in git; `docs/SPEC.md`, Part catalog, lists its fields. Behaviour the code interprets, such as gear or joint data or the connector a motor drives, stays in `kit/parts/behaviour.ts` and goes through a pull request. So do the connectors of the five types a library snapshot may not name, `towball`, `towball-socket`, `cv-ball`, `cv-cup` and `spindle`: a part that needs one the shadow library does not give has it there, beside that behaviour.

A number with a source that no geometry gives is a fact of the knowledge base, never code ("Proposing a fact" below).

To fix a part or contribute a new verified one:

1. Have the part in your workspace's inventory and run `node bin/brickineer.ts catalog build`; its status is in `<workspace>/catalog/catalog.json`.
2. Render it with its connectors: `node bin/brickineer.ts render-part <id> --out out/review/<id> --connectors`, and compare each connector with the render (and with a real part, if you have one). Derived connectors are dashed, with a starred name.
3. Write the part's data as JSON: connectors added or removed, and a `review` saying what was checked, with `outcome` `ok`, `corrected` or `flagged` and `by` `person` (or `agent` for a Claude review run). A `review` alone promotes a `derived` part whose derived connectors are right; remove wrong ones, the derived or the shadow library's, with `connectors.remove`. A `failed` part needs the connectors its findings name corrected, or each finding recorded word for word under `discrepancies`. Start from the part's current data in the snapshot, `<data>/library/catalog/<version>.json`.
4. Look at what would be sent with `node bin/brickineer.ts catalog propose <id> --data <file.json> --note <what was checked> --by person`. It builds the part alone with that data, renders it with its connectors, and prints the data, the note, the render's path and the part's `verification`, whose status must be `complete` or `reviewed`. The same call with `--send` sends data, render and note. It sends the data whatever the status is, and the library takes the next proposal for the part only once this one is decided. Sending needs `libraryWriteKey` in `settings.local.json`, which each maintainer has; without one, open an issue with the JSON, the render and what you checked. A maintainer accepts or rejects it and publishes the next snapshot with its geometry file, which the next `catalog build` of every workspace picks up.

## Proposing a fact

What holds for any family's models and rests on a source goes into `kit/knowledge/facts/`: propose it in an issue, or change the file in a pull request. Name the source, the place in it and how the source knows it; `docs/SPEC.md`, Knowledge base, gives the form and says what is not entered. Two kinds of fact are taken:

- a limit, what a part bears or delivers: a motor's speed, torque and current, the turns of an actuator, the angle a joint bends, the torque a part bears, a tyre's grip or the length of a cable;
- a rule or a range about a class of mechanism or structure in `kit/knowledge/classes.json`, with a German text where the class has a German name.

A number read on a real part is a trial in `kit/knowledge/trials.json` that names the fact, and it takes the place of the sources' numbers. After a change to the figures of a motor, an actuator or a bend limit run `catalog build`, which writes them into the catalog; every other number counts at once.

A text comes with the sentence that "Licences" below asks for. Advice on how to build something is no fact: it goes into a check, a skill or the guide `kit/AUTHORING.md`.

## Conventions

The rules in [CLAUDE.md](CLAUDE.md), and the invariants in [`.claude/rules/`](.claude/rules/README.md), hold for every change, by hand or by Claude. Third-party downloads go in gitignored `data/` and are treated as untrusted: read, never executed.

Code and documents:

- TypeScript on Node 24, run directly with type stripping: no build step for the toolkit, and only erasable syntax.
- A change replaces: what it replaces is deleted in the same change, with everything that called it. No alias, no shim, no second path kept beside the new one.
- Only stored data has to keep working as it is: a family's workspace files, the rows of the library's database, published snapshots and the plugin's `userConfig` keys. Command options, function signatures, report shapes and the wording of skills may change, their callers in the same change.
- Tests run on fakes: none calls a paid or remote service. Code that reaches one takes its `fetch` or its `Io` as a parameter, and a test passes a fake that answers in the shape the service sends.
- No child's name, photo of a person or contact detail of a family stands in the code, a test, a fixture or a log.
- Problems and requests are GitHub issues; no document keeps a list of them.
- Documentation describes the current state only and changes with the code it describes. Something not built, or half built, says so.

## Licences

By contributing you agree that code is published under the MIT licence and catalog data under CC BY-SA 4.0, as described in the [README](README.md#licences). Models shared through `brickineer share` are published under CC BY-SA 4.0.

Text for the knowledge base: you keep the copyright in the text you contribute to `kit/knowledge/` and allow Brickineer to use, change and publish it. Say so in one sentence in your pull request or issue: "I wrote this text myself, and Brickineer may use, change and publish it." Without that sentence a maintainer asks for it before taking the text.