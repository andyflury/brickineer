# Looks

## What it holds

- `colours.ts`: the 135 colours the parts of the library exist in, each with LDraw's code, BrickLink's number and its name in both languages; the colour a lot of the stock counts in, an old grey as the new one; the plain colour that each finish and old grey counts as; the colours that count as neutral; which colours a body of owned parts may take; the colours of a part and of a string nothing is said of; in which colours a part exists, by the source its data names or else by what official sets show; and the rule for a part's usual colour, the one at least half of the sets that use it show. The website, whose code is not in this repository, reads the table and the names from it directly, so it reads no file.
- `brick.ts`: the brick that `brickineer play --things brick` stands beside a playable copy, with its measures, weight and colour in the page's words.
- `panels.ts`: which parts are the panels of a body, and what the body card calls them.
- `picture.ts`: the words of a concept picture: the frame round every prompt, and the part families it promises or leaves out by what the inventory holds.
- `shares.ts`: what is seen of a model from its sides and above, by kind of part and by colour, how its panels are held and paired, and the facts official sets make of that. The miner uses it.

## What does not belong here

- A part's colours: they are in the parts library, those it exists in as the `colours` of the part's data and those official sets show it in in its `seen`. The rules here read both.
- The colours of the pictures in the parts catalogue, which are in `parts/catalogue.ts`.
- The facts themselves, such as the share of panels: `shares.ts` makes them, and `brickineer knowledge mine --write` puts them into `knowledge/mined.json`.
- Which colour a part of a model gets from its scheme (BODY-1): `engine/src/sketch/colour.ts`.
- How a body is designed: the brief `.claude/skills/design-model/body-designer.md`.

## A new entry and its test

- **A colour:** a line in `COLOURS` with LDraw's code, BrickLink's number and both names, the English one BrickLink's in lower case with "grey" and "transparent", the German one like no other, and `clear` where LDraw's table gives an `ALPHA`; a colour that lacks one of the numbers cannot stand there. A finish that counts as a plain colour in what sets show also has its code in `FINISHES`, and a grey that stays a colour of its own there has it in `PALE_GREYS`, so that no body of owned parts takes it, which `kit/test/lookup.test.ts`, "the colour of an owned body is the best-stocked that is neither black nor grey", holds. `kit/test/colours.test.ts`, "every colour of the table stands in LDraw's under its code, and no number twice", which holds the number of colours, the names LDraw has otherwise and the finishes; "an old grey is a colour of its own, and its lots count as the new grey"; "a pin has the colour most sets give it, and a beam none" holds the usual colour, and "a part exists in the colours its source lists, and what sets alone show rules none out" which colours a part exists in.
- **A part family of the picture:** a line in `FAMILIES`, or in `BODY_FAMILIES` when only covers need it, with what tells it: the library's name of a part, or the colour of a lot. `kit/test/concept.test.ts`, "lacking families come from the inventory part names" and "the picture of a body promises no tile, slope or lamp the stock lacks".
- **A share of official sets:** a line in `SHARES` for a value of `Shares` in `engine/src/knowledge/mine/shapes.ts`, computed in `sharesOf`. `kit/test/looks.test.ts`, "the span of a share holds four of five sets, that of the bricks every one, and each set outside is named by its value"; then the sets are mined again (`docs/MAINTAINING.md`, Mining official sets).
