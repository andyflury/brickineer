# Catalog licence

A generated part catalog (`<workspace>/catalog/catalog.json`, written by `brickineer catalog build`) is derived from two libraries and is distributed under the [Creative Commons Attribution-ShareAlike 4.0 International licence](https://creativecommons.org/licenses/by-sa/4.0/) (CC BY-SA 4.0).

- **LDraw parts library**, © the LDraw contributors, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), from [library.ldraw.org](https://library.ldraw.org): part geometry, LDraw IDs and names.
- **LDCad shadow library**, © Roland Melkert and contributors, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), from [github.com/RolandMelkert/LDCadShadowLibrary](https://github.com/RolandMelkert/LDCadShadowLibrary): connector (snap) data. Its share-alike term is why the catalog is CC BY-SA 4.0.

Each part is cross-checked against **BrickNet** connector data (BrickNet by Peter Kulits and Cordelia Schmid, [github.com/kulits/BrickNet](https://github.com/kulits/BrickNet), MIT licence), as re-expressed in `part_connectivity.json` by the BrickLayer package of [BrickWright](https://github.com/AvaLovelace1/brickwright) (MIT licence), pinned to one commit in `engine/src/catalog/bricknet.ts`; the result of that comparison is recorded in each part's `verification.bricknet`.

What a part's data says of official sets (`seen`: how many sets use the part and on which connectors they seat another) is counted from the placements in the model files of [LDraw's repository of official sets](https://library.ldraw.org/omr/sets), whose sections state "CCAL version 2.0", read as CC BY 2.0. No file, model or building step of a set is in it. The sets, their files' authors and the licence line of each file are in `kit/knowledge/mined-sets.json`.

The colours a part exists in (`colours`, with the number of sets for each) are data of [Rebrickable](https://rebrickable.com). They come from the downloads of its catalogue, which Rebrickable offers for download and which are fetched at most once a day. The facts file of each catalog snapshot and the site name Rebrickable as their source. Rebrickable's terms forbid using its content to train AI models and automated access to its pages. These colours are not under the catalog's licence.

A geometry file, which the Brickineer library serves with each catalog snapshot, redistributes the LDraw files the snapshot's parts need, under CC BY 4.0 and some of them also under [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/), and the whole LDCad shadow library, under CC BY-SA 4.0. It carries the licence texts of both libraries.

The part data of the Brickineer parts library, published in its catalog snapshots, is CC BY-SA 4.0 like the catalog, but for those colours. The hand-maintained `kit/parts/behaviour.ts` and the code that generates the catalog are under the app's MIT licence (`LICENSE`).
