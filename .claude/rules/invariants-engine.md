---
paths:
  - "engine/**"
  - "kit/**"
  - "test-kit/**"
  - "entry/**"
---

# Invariants — engine

What the engine may know of a kit. What an invariant is and how one is written is in [`README.md`](README.md).

- **ENGINE-1, The engine reads nothing of a kit.** No file of `engine/src/` leads to a file of `kit/`, `test-kit/` or `entry/`, neither by a path nor by a package's name, nor by a type alone. What it needs of a kit it asks of the one that was handed to it, and never while a module loads; a start without a kit is refused, and so is a second one. Chokepoint: `useKit` and `kit` in `engine/src/kit.ts`. Enforced by `test/line.test.ts` › "the engine reads no file of a kit", "no module of the engine asks for the kit while it loads", `engine/test/parts.test.ts` › "a start without a kit is refused, and so is a second one".
- **ENGINE-2, The engine names no LEGO part.** No text, template or regular expression of `engine/src/` holds a part's number, a part's name, a rule on names or a colour's number. Chokepoint: `Kit` in `engine/src/kit.ts`, through which each of them comes. Enforced by `test/line.test.ts` › "the engine names no LEGO part, part name or colour".
- **ENGINE-3, A folder of the kit says what it holds.** Each has a `README.md` that says what it holds, what does not belong there and what a new entry and its test need. Chokepoint: the folders of `kit/`. Enforced by `test/line.test.ts` › "each folder of the kit says what it holds".
