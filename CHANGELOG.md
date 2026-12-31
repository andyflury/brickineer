# Changelog

## 0.2.1

### Fixed

- A computer without IPv6 reaches brickineer.com on the first try: a connection gets four seconds instead of a quarter of a second, so `brickineer share --send`, an order and the setup's downloads of part data no longer fail on a slow connection while the site answers.

## 0.2.0

### Added

- `brickineer order` prepares and sends an order to the Brickineer shop, asks how the orders stand, gives one up and records what has arrived. It draws the pictures of an order: the model, and every part in its colour. A wheel with its tyre is ordered as rim and tyre and comes into the inventory as the wheel. The shop is not open yet, so nothing can be ordered with it.
- The parts of a paid order count as stock everywhere, and the page of a model that was ordered whole says which numbered bag to open at which step.
- A family without parts of its own can start with the idea. The setup asks whether you have parts or will order them, `brainstorm-model` settles early what the parts mean for the price and where motors come from, and the page of `brickineer shortfall` lists all parts of the model in its colours. `brickineer lookup mechanism` tells the room of a mechanism also where the stock has too few parts for it. `brickineer parts-card --buy` describes the 150 kinds of part official sets use most where the stock has fewer.
- Clutch gear 3590 takes a driving ring on its long side, and a drive through it is followed. A gear meshes with it where its teeth are, and `brickineer lookup part` says where that is. `brickineer doctor --fix` brings it into your catalog.
- `brickineer check` warns when more than one air hose ends on the same connector of a part, because a connector takes one, and says how to lead them instead.

### Changed

- `brickineer share` shows what would be sent and sends nothing. `brickineer share <model> --send` then sends exactly that, and refuses once the model has changed. `--dry-run` is gone.
- `brickineer library fetch` writes the code of a model as `model.ts.fetched`, which no command runs. Rename it to `model.ts` once it may run.
- `brickineer inventory identify` and `brickineer concept --from` send a picture without its file name and without what the camera noted in it. A file that is no JPEG, PNG or WebP, or is damaged, is not sent.
- `order-parts` leads through an order at the Brickineer shop: it replaces what the shop lacks, shows the price and what is left out, and sends only on the parent's yes. While the shop is closed it hands over the list of missing parts and still helps at BrickOwl or BrickLink.
- `brickineer inventory merge` puts a recount in place of every row of that part and colour, needs no photo for it, takes no `ordered` rows any more, takes a recount of 0 as none left, and refuses parts that lie, themselves or as an equivalent, in an order whose parcel may have come.
- `brickineer check` and the viewer are much faster for a model with many moving parts.
- A family without parts that owns motors has them recorded in the inventory. A stock that holds electric parts alone counts as none: `brickineer shortfall` lists every other part of the model in its colours.
- Until the shop opens the skills say that parts are bought at a marketplace, and `order-parts` offers the list of missing parts alone.
- The setup asks for the language of new models in a checkout, and in the plugin where a parent writes German and has not set the option.
- `brickineer init` lets only your account read `settings.local.json`, where a checkout keeps the keys, and on a folder that is a workspace already it says how to make it the active one. The app has no `settings.json` of its own any more: the default language is English.
- `brickineer doctor` counts a package in another version than the app's as missing, so that `--fix` installs it after an update. When it fails it says why in one line.
- The hint on a key that is not set says to start a new session, because the plugin reads its options at the start.
- A concept picture is asked for again when OpenAI names a short wait, and an error tells its status and never the key.
- `brickineer library` without a word refuses `--site` and `--as`, which it ignored.
- A checkout installs its packages with `npm ci --ignore-scripts`, as `brickineer doctor --fix` does.
- The plugin is smaller to download: it holds the app alone, without the website.
- The inventory page and the page of missing parts show pictures of the parts from the Brickineer library, without a key. The BrickOwl key is gone, and `brickineer doctor` says where one is left that you can delete.
- `brickineer play` and `brickineer share` use the last full check of a model while nothing it was made from has changed, in place of checking it again.
- A page of the viewer opens faster: it draws all its small pictures in one go.
- `brickineer check`, `play` and `share` name each build on stderr before they check it.
- A check of a model takes about half the time: the solids of the parts are gone through whole words at a time, and the model's types are compiled beside its checks.
- `brickineer inventory identify` marks a photo it is unsure of, and the inventory check names the estimated kinds of parts worth counting before a build, so that `scan-inventory` holds no limit of its own.
- `play-model` makes sure the upload may read the workspace before anything is drawn, says how long a large model takes, and goes on with the same agent when the family lifts what the upload tool refused.
- `brickineer inventory sets --merge` refuses a set that is in the inventory already and changes nothing; `--again` adds it as another copy. Without `--merge` it says how many of each set are recorded.
- The page of `brickineer shortfall` shows a part that is wanted in a colour in that colour. The first page of a model takes longer, because its pictures are drawn on your computer and kept.

### Removed

- The example models and the sample inventory are no longer part of the plugin, and `brickineer init` has lost `--examples` and `--sample-inventory`: a new inventory is empty. The example models are on the website and come with `brickineer library fetch <id>`; a workspace that holds one keeps it.

### Fixed

- A tyre is always black: in the `.mpd`, the viewer, the pictures, the playable copy and an order. A wheel that the catalog draws of two files, such as 56145c01, had its tyre in the colour of the rim. `check` says of a model with such a wheel that its `.mpd` is not what `model.ts` builds, until `node model.ts` has written it again; a render of the old file shows the tyres black.
- The playable copy of a model with more than four functions runs: its sliders are cut into several scenes, because a page takes at most four in one.
- A playable copy no longer holds an outline that touches itself, which the page answered with an error in place of the part. A narrow neck, as at the end of a beam frame 3 x 19, now has its true width.
- The page builds a half cylinder 2 x 4 x 4 in a playable copy: a slab no longer overlaps another that holds its round side.
- A small curved part, such as a horn, no longer stops the playable copy of its model.
- A part whose hole is read with a distance along its axis, or whose port or bore a hose or a belt runs from, is built the way round that was read. Such a part no longer turns to fit its neighbours: where it should lie another way round, give it its `axis`.
- A quote mark inside a name in `inventory.csv`, as in `Tyre 3" wide`, no longer swallows the rows after it. A value that opens with one and never closes it, a row without a usable part or colour number and, in a merge, a value beyond the last column are refused with the row.
- `brickineer inventory sets --merge` writes the parts of a set and its entry in `sets.csv` together, so that a set is not counted twice after a stop. An answer of Rebrickable that breaks off is asked for again.
- A site that has no shop no longer closes an order, and two commands at the same moment send it once. `brickineer order` prints the link of a closed order too.
- The advice on hoses names an outlet of the valve and the port that is open, no longer the inlet.
- A part that a motor drives into just before a clutch stop is reported as a collision; the check let it pass.
- A model's types are checked whatever stands in another model's files: a syntax error in one model no longer switched the warning off for all others.
- A model whose workspace is linked to another copy of the app, or to none, is refused with `brickineer doctor --fix` as the way out, in place of being built with the other copy's code.
- The bodies of a part with several bodies share its catalog mass, in place of each weighing all of it.
- A mirrored submodel that would lose a connection, such as a chain on its gears, is refused with the pair that no longer joins, where the check called the model broken.
- An `.mpd` whose step texts hold line breaks, or whose submodel names hold two spaces in a row, can be read again.
- A colour that LDraw does not have is refused with the part and its line, where the viewer stopped on it later without naming the part.
- A ready mechanism that is refused no longer fixes the turn of the parts it was given.
- `brickineer lookup colours` says when the stock has no parts for a body, and `brickineer lookup gears` lists a pair of two equal tooth counts once.
- One `brickineer doctor --fix` is enough after an update that needs a newer Chromium: it looks at the browser again once the packages are installed.
- `brickineer shortfall` says of a fetched model whose code may not run yet how it is accepted, as the other commands do, instead of finding no model.
- The setup no longer prints npm's notice of a newer npm, and before the packages are installed `brickineer doctor` says in plain words that the browser needs them first.

## 0.1.0

The first public version.

### Added

- Brickineer is a plugin for Claude Code, installed from the marketplace in this repository. Claude sets it up, `brickineer doctor` checks the setup and repairs it, and each family has a folder of its own, `~/my-brickineer` by default.
- The inventory takes the parts of sets by their number, with a free Rebrickable key, and loose parts from photos, which Brickognize identifies. Nothing is added before the family confirms it.
- `brainstorm-model` finds an idea with the child, draws concept pictures when an OpenAI key is set, and ends in a concept card the family agrees to.
- `design-model` designs the model from the parts the family owns, or with a list of parts to buy when the parent allows one, with or without a body. `brickineer check` tests the inventory, the connections, collisions, the mechanisms, the structure and the stability of a model.
- The viewer for the tablet, one file in English or German, collects the parts, shows every building step in 3D and moves the finished model.
- `order-parts` prepares an order at BrickOwl or BrickLink, `feedback` records a real build and drafts a GitHub issue, and `play-model` makes a private copy of a model to move with sliders.
- The community library takes the models families share, which a maintainer reviews before they are published, and `brickineer library fetch` gets one without running anything of it.
- `brickineer import` turns an LDraw file into a model with checks and building instructions.
- The parts library gives every family the connectors, sizes and colours of the parts the maintainers verified, and a knowledge base holds facts about parts and mechanisms, each with its source.
- Four example models come in English and German: a Ferris wheel, a slewing crane, a bulldozer and an industrial robot. None has been built on real bricks yet.
- The site shows the example models, the community library, a parts catalogue and a guide to getting started, in English and German.
