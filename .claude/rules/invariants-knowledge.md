---
paths:
  - "kit/knowledge/**"
  - "engine/src/knowledge/**"
---

# Invariants — knowledge

What the knowledge base states and how it knows it. What an invariant is and how one is written is in [`README.md`](README.md).

- **KNOWLEDGE-1, A fact has a source, and its status is computed.** Every fact in `kit/knowledge/` names its evidence with source, place and basis, a mined one at least two sets; only a fact with a number may have none, and counts as not measured; `untested`, `confirmed` and `failed` follow from the recorded trials alone. Chokepoint: `knowledge` in `engine/src/knowledge/load.ts` and `statusOf` in `engine/src/knowledge/status.ts`. Enforced by `kit/test/knowledge.test.ts` › "every fact, class, source and trial in the app is well formed", "a fact without a source's place, with an unknown class or twice is refused by name", "a number nobody measured is null and reads as not measured", "a fact with two sources spans both, and a reading replaces them", "the latest trial decides a fact's status, also through a mechanism that rests on it", "coverage lists every class once and calls one open that has neither a mined fact nor a ready mechanism".
- **KNOWLEDGE-2, Nothing comes from a closed section.** A model section of a set file is closed when one of its licence lines is not open or when it has none. What a mined fact rests on stands in open model sections and in the LDraw library: a closed section is left out with every line that places it, a file whose main section is closed is left out whole, and a part drawn in the file, whatever the drawing's licence, gives its number and its place and nothing else. Each is listed by name with its reason. Chokepoint: `readSet` in `engine/src/knowledge/mine/read.ts`. Enforced by `kit/test/mine.test.ts` › "a closed model section and a rejected id are left out by name, and a part drawn in a closed section keeps its place and gives nothing else" (skipped without the LDraw files of the fixture catalog in `data/`).
