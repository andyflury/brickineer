---
paths:
  - ".claude/rules/**"
---

# Rules

This directory holds the repository's invariants, the rules that bind every change, by hand or by Claude.

## What is an invariant

**An invariant** is a property of the code that must always hold, enforced by a chokepoint and a test. Breaking it is a defect, so it has no exceptions. It lives in `invariants-<subsystem>.md` and loads with the code it governs.

It is no feature specification. What a check reports, a command's flags, a limit's number in a table, the steps of a flow: these belong to `docs/SPEC.md` and to the code. A procedure a session follows belongs to a skill in `.claude/skills/`.

## How an invariant is written

```
- **AREA-n, <the property as a sentence>.** <The property and every clause of it, stated as what the code guarantees.> Chokepoint: <symbol> in <file>. Enforced by <test file> › "<test title>", ….
```

- Every clause has a test that fails when the clause is broken. A change that adds or amends an invariant breaks the chokepoint by hand once, sees the test fail and restores it. A clause without such a test is a finding, not an invariant.
- State the property and the chokepoint; name each test by file and title. Do not narrate the implementation beyond what the property needs.
- Group by property, not by function: one invariant per guarantee a reviewer would cite, holding every clause of that guarantee.

## When to add, amend, merge or delete

- **Add** an invariant when a chokepoint and a test hold a property that a later change must not break.
- **Amend** it in the change that alters what it guarantees, together with its tests.
- **Merge** two entries that one property covers. The surviving entry keeps its id and lists the merged ids as `(merges AREA-m)`; each merged id stays in its file as a one-line tombstone, `- **AREA-m** — merged into AREA-n.`, so a citation in a commit or a comment still resolves.
- **Split** an entry that groups clauses of several guarantees: each clause moves, with its chokepoint and its tests, to the invariant whose property it serves, and the split id stays in its file as a tombstone, `- **AREA-m** — split into AREA-n, AREA-k.`
- **Delete** an invariant when a change makes it impossible to break, in the same change as the code it governed. Its id becomes a tombstone, `- **AREA-m** — deleted.`, and is never reused.

## Ids

An entry is cited by its permanent id, `AREA-n`. A new entry takes the next number of its area. Ids are never reused; tombstones keep retired ones resolvable.

## Loading

This README loads when a session reads or edits a file under `.claude/rules/`. Each invariants file begins with YAML frontmatter naming the paths it governs, and Claude Code loads it when a session reads a matching file. An agent outside Claude Code reads the files directly.

## The files

`invariants-body.md` (`BODY`, what a scheme and covers may change), `invariants-catalog.md` (`CATALOG`, which parts a design may use), `invariants-engine.md` (`ENGINE`, what the engine may know of a kit), `invariants-inventory.md` (`INVENTORY`, how many of a part a design may use), `invariants-knowledge.md` (`KNOWLEDGE`, what a fact of the knowledge base names and how its status is known) and `invariants-mechanisms.md` (`MECHANISM`, what a ready mechanism builds and refuses, and what the sketch lays round wheels). A subsystem without an invariants file has none yet.