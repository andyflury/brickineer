---
name: scan-inventory
description: Add LEGO parts to the inventory from set numbers or from photos taken in the Claude app, or recount estimated parts before a build. Use when the user names sets they own, sends photos of parts, wants to add new parts, or wants to recount the inventory.
---

# Scan parts into the inventory

Talk to the user in the language the user writes in. The app's `inventory/README.md` holds the conventions; never edit the generated inventory files by hand. The inventory is the active workspace's (`brickineer workspace`); every path below that starts with `<workspace>/` is in it.

Ask first which sets the family owns. Sets are the fast route: add them by number, then photograph only the loose parts that came from elsewhere.

## Sets by number

1. Collect the set numbers, and how many of each set the family has. `<workspace>/inventory/sets.csv` lists the sets already merged.
2. Run `brickineer inventory sets <set...>`, giving a set twice for two copies. It needs the `rebrickableApiKey` setting; without it, tell the user to create a free key in their Rebrickable account settings and set it under `/plugin` > brickineer > Configure options, then start a new session (in a checkout, in `settings.local.json`, which needs none), or continue with photos.
3. Show the user the summary it prints: each set's name and pieces, the part types and pieces in total, and the `unmapped` parts. An unmapped part keeps its Rebrickable number; tell the user it may not match the catalog. A set's `before` is how many of it the inventory holds already: where it is not 0, ask the parent whether the family really owns another copy besides those. If not, leave the set out.
4. Only after the user confirms, run it again with `--merge`. It refuses, and merges nothing, when a set is in the inventory already; add `--again` only after the parent's yes to another copy. Show the rows it changed. Then commit `inventory/` in the workspace.
5. Continue with steps 5 and 6 under Photos: build the catalog, then the list at Rebrickable.

## Photos

1. Say before the first photo that the photos go to Brickognize, an outside service, to be recognised, so only parts should be on them; one that shows a person or an address is not sent. The file name and the notes of the camera, such as the place and the time, are never sent. The user opens this same session in the Claude app on the phone and sends the photos there, and they arrive in the session as image files; photos already on the computer are given as a folder. Check `<workspace>/inventory/processed-photos.txt` so no photo is counted twice; a new photo whose file name is on it already gets a name of its own. Ask what each photo shows (one part type, a sorted compartment, a pile) and whether the count is exact.
2. Run `brickineer inventory identify <image...>` and look at each photo yourself. Brickognize identifies one part per photo and returns ranked candidates with a score. Where Brickognize and the picture disagree, where the command marks the photo `unsure`, or where the photo shows several part types, ask the user. Use BrickLink part and colour numbers.
3. Decide the `source` per row: `scan` for a part identified with a reliable count, `counted` for an exact count, `estimate` for a pile photo. `set` is for set imports only.
4. Show the user the proposed rows as a table (part, colour, name, quantity, source, photo). Only after the user confirms, write them to a `changes.json` in the scratchpad as a list of `{ part_id, color_id, color, name, qty, source, photo }`, every value a string but `qty`, a number, and run `brickineer inventory merge <changes.json>`. Show the before and after it prints, and commit `inventory/` in the workspace. All rows of a photo go into one file: the merge refuses a file in which a row adds parts from a photo that `processed-photos.txt` lists. After an interruption that means the photo's parts are in already. A recount of such a photo, or parts overlooked in it, goes in as a row with `"replace": true` whose `qty` is all the family has of that part in that colour, from every photo and set, because it takes the place of the count; with 0 the family has none, and the row goes. The merge also refuses a part that lies, itself or as an equivalent, in an order whose parcel may have come. Where it says to run `brickineer order` first, do that and merge again: an order that is closed or still unpaid stops nothing. Where the shop cannot be asked and the refusal names `--without-shop`, ask the parent which of its two ways is true. For a paid order ask whether the parts came in that parcel: if so, run `brickineer order --arrived <n>` first, which adds them, and send only what was counted otherwise, with `"replace": true`; if not, give the change `"notFromOrder": true`.
5. Run `brickineer catalog build`. Tell the user which of the family's parts it lists under `setAside`, each with its reason: they count in the inventory, but no design can use them.
6. Only when `rebrickablePartList` in the workspace's `settings.json` names a list, or the family says that it keeps its parts in one at Rebrickable, remind the user to re-import `<workspace>/inventory/inventory-bricklink.xml` into it, choosing to replace the existing parts.

## Recounting before a build

Before a model is built, run `brickineer check <model> --only inventory`. Its note `count-first` names the kinds of part of which the model uses so much of an estimated count that they are counted first; without the note there is nothing to count. Ask the user to count those parts. Record each count as a change with `"replace": true` and `source: "counted"`, confirm the table with the user, and merge it as in step 4.
