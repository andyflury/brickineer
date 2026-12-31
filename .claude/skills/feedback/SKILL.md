---
name: feedback
description: After a LEGO model, or part of one, was built on real bricks (or the build failed), record what the family saw from their photos and notes, fix what belongs to the family's own workspace, and file one structured GitHub issue for everything that belongs to the app. Use when the user reports how a build went, or what they measured on a part, such as the length of a cable.
---

# Feedback from a build

Talk to the user in the language the user writes in; write the issue in English. The workspace is the active one: `brickineer workspace` prints it and, as `app`, the app folder; every path below that starts with `<workspace>/` is in it. Read the workspace's `wiki/index.md` first.

## Collect

1. The user sends photos and notes, possibly for a partial or failed build ("stuck at step 23", "the track jumps off in turns"). Photos arrive in the session as image files; read each one and refer to it by path.
2. For each finding, get the model, the step number, what happened, its photos and any part used instead. Ask for a missing step number. Ask whether the build was complete, and how far it got. For a measurement, get the part, what was measured and with what, every number as it was read, and the unit.
3. Run `brickineer check <name>`. It writes the full report to `<workspace>/out/<name>/report.json`, also when the model has errors and it exits non-zero.

## Record

4. Write `<workspace>/wiki/builds/<model>-<YYYY-MM-DD>.md`: date, model, how far the build got, and every finding as the user reported it, with links to its photos. On a line of its own, with nothing else on it, it says `Build: complete` for a finished build, and `Build: stopped` or `Build: failed` otherwise; `share` reports a model as built only when a record of it has the first. A measurement stands under `## Readings` in the record of the model the part is in: the part, what was measured and how, and every number with its unit. Copy the photos to `<workspace>/wiki/builds/media/` named `<model>-<YYYY-MM-DD>-NN.jpg`, resized to at most 1600 px on the long side (`ffmpeg -i <in> -vf "scale='min(1600,iw)':'min(1600,ih)':force_original_aspect_ratio=decrease" <out>.jpg`), or as they are without `ffmpeg`. List the record in the workspace's `wiki/index.md` under `builds/`. The record is immutable: a later build gets its own record.

## Fix what is the family's

5. Only these change in the workspace; confirm each with the user first:
   - a design problem in this model: `<workspace>/models/<name>/model.ts`, then `node <workspace>/models/<name>/model.ts`, `brickineer check <name>` and `brickineer viewer <name> --out <workspace>/out/<name>/viewer.html`;
   - a wrong count: `<workspace>/inventory/inventory.csv` through `brickineer inventory merge`;
   - what the builders found hard or loved, and handling of this model: `<workspace>/wiki/models/<name>.md` and `<workspace>/wiki/builders.md`, each claim the build decided set to `confirmed` or `failed` with a link to the record. A lesson that holds for any family's models is a finding of step 7 as well.
6. Add the dated line to `<workspace>/wiki/log.md`. Commit the record, its photos and these fixes together in the workspace.

## Draft the issue

7. Everything else belongs to the app and goes into the issue, one finding each, tagged:
   - `part`: a part's fit, connectors, friction or name;
   - `model`: a problem of a model fetched from the library (its folder's `SOURCE.md` has `remixOf`);
   - `module`: a ready mechanism in `kit/mechanisms/`, or the tracked hull in `kit/modules/`, that worked or failed; for a ready mechanism the finding proposes the build as a trial, held when it worked in a complete build, failed when it failed in any;
   - `check`: a mistake a check should have caught, or a false alarm;
   - `skill`: a skill step that led the session astray, or a lesson on how to build something that holds for any family's models;
   - `fact`: a fact of the app's knowledge base that a measurement gives a number, or that the build confirmed or contradicted. Its `fact` is the id in `<app>/kit/knowledge/`, found there by the part's number; `readings` holds every number of the measurement and `unit` the fact's unit, into which other units are converted first. A measurement no fact asks for is a `part` finding with the numbers in its text.
   Each finding has evidence: what the photos show, in words, and the step. Photos stay with the family; the issue describes them. Name every ready mechanism that worked or failed by the name `model.ts` calls it by, such as `motor`: under `worked`, or in its finding. From it the maintainers enter a complete build as a trial, and a failure in any build.
8. Write `<workspace>/out/feedback/<name>-findings.json`:

   ```json
   {
     "model": "<name>", "build": "complete | partial | failed | none", "reached": "step 23 of 61",
     "summary": "<one or two sentences>", "record": "wiki/builds/<model>-<YYYY-MM-DD>.md",
     "worked": ["<what worked>"],
     "findings": [{ "tag": "part", "step": "12", "text": "<what happened>", "evidence": "<what the photos and notes show>", "partsUsedInstead": "<optional>" },
       { "tag": "fact", "fact": "<id>", "readings": [<each number>], "unit": "<the fact's unit>", "text": "<what was measured>", "evidence": "<how it was measured>" }]
   }
   ```

   With the build `none`, where nothing was built on bricks, leave out `reached` and `record`.

   Leave out children's names and faces, the family's names, addresses and anything else personal.
9. Run `brickineer feedback draft <workspace>/out/feedback/<name>-findings.json --check <workspace>/out/<name>/report.json`. It adds the model and app versions, the catalog snapshot, the check report and the ranked proposals of the model's newest design retro in `<workspace>/retros/`, writes the body to `<workspace>/out/feedback/<name>-<date>.md`, and prints `title`, `labels`, `bodyFile`, `repo`, `warnings` and `screening`. Folders of the family's computer stand in it as `[workspace]`, `[app]` and `~`. Go through every personal data warning with the user and change the findings until none is left, or the user confirms each one. Without a warning tell the user what `screening` says, that the check knows common first names only, and look through the text for the family's own names.

## File

10. Show the user the title, labels and the full body, and say that the issue is public on GitHub and filed under their own GitHub account name. File it only after the user says yes.
11. Check the repository with `gh repo view <repo>`. When `gh` is missing, not logged in (`gh auth status`), or the repository does not exist or cannot be reached, do not file: tell the user the draft is saved at `bodyFile` and can be filed later at `https://github.com/<repo>/issues/new`, and stop.
12. Otherwise run `gh issue create --repo <repo> --title "$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).title' <draft.json>)" --label <each label> --body-file <bodyFile>`, where `<draft.json>` is the `.json` of the same name beside `bodyFile`, and never type the title into the command, because it can hold what a shell would run, and give the user the issue's URL. When it is refused because of a label, run it again without `--label`.
