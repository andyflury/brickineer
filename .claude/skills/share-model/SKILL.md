---
name: share-model
description: Share a finished LEGO model from the workspace with the Brickineer community library, after its checks pass and with the family's explicit confirmation. Use when a family wants to publish, share or submit one of its models.
---

# Share a model with the community library

Talk to the user in the language the user writes in. The workspace is the active one; `brickineer workspace` prints it and, as `app`, the app folder; the model is a folder in its `models/`. Sharing sends the model to the maintainers of the community library at the site in the workspace setting `librarySite` (default `https://brickineer.com`). Nothing is public until a maintainer has reviewed it.

## Check

1. Ask which model to share. Its folder name becomes its id in the library: 3 to 48 lowercase letters, digits and `-`. A model whose `model.ts` imports files beside it cannot be shared until they are moved into `model.ts`.
2. Run `brickineer check <name>`. Every error must be fixed first, with `design-model` if needed; `share` stops on any error. Warnings are fine, but tell the user about them.
3. Say whether the model has been built on real bricks: `share` reports it as built when a build record of it, `wiki/builds/<name>-<date>.md`, holds the line `Build: complete`, which the `feedback` skill writes for a finished build. A build the family finished and never recorded, or whose record lacks the line, is recorded with `feedback` first; a record is never changed. An unbuilt model may be shared; the site shows it as not built yet.

## Write it together

4. **Description.** Write one or two sentences about what the model is and does, together with the child, in the model's language. Use the model's `description` export or the first paragraph of its `CONCEPT.md` if they still fit; otherwise pass the new text with `--description`.
5. **Display name.** Ask for the name the site shows as author: a family name, a nickname or a first name only. Never the child's full name, and never a name with a surname for a child. Pass it with `--author`.
6. **Contact (optional).** An email address the maintainers may use for questions about the submission. It is never shown on the site. Pass it with `--contact`, or leave it out.
7. **Licence.** Explain that a shared model is published under CC BY-SA 4.0: anyone may build, change and share it, naming the author and sharing changes under the same licence. Go on only if the user agrees.
8. **Imported models.** A model made with `brickineer import` carries its provenance in `<workspace>/models/<name>/SOURCE.md`: `file`, `author`, `sourceUrl` and `licence`. Show these to the user, and go on only when the user confirms that the source's licence allows sharing the model under CC BY-SA 4.0; a missing `licence` does not allow it. `share` sends the imported model's `source.mpd` with it and its `sourceUrl` as provenance; the original author stays named in `source.mpd`.
9. **Remixes and new versions.** A model fetched from the library carries `remixOf` in `SOURCE.md`; `share` sends it, and the site links the original from the remix. Just before the first upload `share --send` writes a `shareKey` into `SOURCE.md`: the family's secret for this model, never shown, copied or committed to a public repository. The next share of the folder sends it, and the library files the share as a new version of the same model instead of a new model. Ask the user what changed and pass it with `--note '<text>'`. Only one version waits for review at a time: while the previous share is undecided, the library refuses the next one. When the connection broke while sending, run the same `--send` command again: if the library already has the model, it says that the previous version awaits review, and nothing is filed twice.

## Show everything, then send

10. Run `brickineer share <name> --author '<display name>' [--description '<text>'] [--contact <email>] [--note '<what changed>']`. Every free text stands in single quotes, with an apostrophe in it written as `'\''`, so that the shell runs nothing of it. The command sends nothing. It takes the check of step 2, or checks again when something has changed since, bakes the viewer and the picture into `<workspace>/out/share/<name>/`, writes the metadata to `metadata.json` there, and prints the target URL, the metadata and the files with their sizes.
11. Show the user the metadata in full (id, title, description, functions, author, contact, what changed, part and step counts), the file list, and the picture `<workspace>/out/share/<name>/picture.png`. Where the list has `concept.webp`, the first picture on the model's `CONCEPT.md`, show that one too and ask whether a person, a name or a home is on it: `share` looks through text alone. On a yes take the picture off the card and repeat from step 10.
12. `share` lists possible personal data on stderr as `personal data? <where>: <kind> "<text>"`: email addresses, phone numbers, street addresses and common first names in the id, the note on what changed, the title, description, functions, step text, `model.ts`, the comments of an imported model's `source.mpd` and the author. Go through every one with the user. Remove real personal data from the model (then repeat from step 10); a name in the id is removed by renaming the model's folder, before the first share, because a later rename does not change the id in the library; a warning that is not personal data (a model named after a toy, say) the user confirms. Where it lists none, tell the user what `screening` in its result says, that the check knows common first names only, and look through the text for the family's own names.
13. Ask for an explicit yes to send exactly what was shown. Only then run `brickineer share <name> --send`, adding `--confirm-text` only if warnings remained and the user confirmed each one. It sends what step 10 wrote and refuses when the model has changed since; then go back to step 10 and show it again. When `share` says that the library takes no models at the moment, nothing was stored: tell the user that too many models wait for review, that theirs stays ready to send, and to give the same `--send` command again another day.

## What happens next

14. `share --send` prints the library id, `status: proposed` and the version. The id may carry a suffix such as `-2` when the name was taken; a new version keeps the model's id. Tell the user: a maintainer reviews the model, then publishes it in the gallery, selects it as a showcase, or rejects it; until then it is visible to the maintainers only. A new version is published over the current one or rejected, and the model page lists its versions. Removal of a published model is requested by e-mail to the address on the site's privacy page.
