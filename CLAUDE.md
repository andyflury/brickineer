# Brickineer

Design buildable LEGO Technic models from a family's inventory. The specification is `docs/SPEC.md`; a family's data lives in the active workspace (`node bin/brickineer.ts workspace` prints it), whose layout is in `docs/SPEC.md` under Workspace. How an inventory works and how to update it is in `inventory/README.md`. `kit/README.md` says where the specifics of LEGO lie. Read the workspace's `wiki/index.md` before changing or building a model; `brickineer lookup` answers for a part, for gears and for a ready mechanism.

- `<workspace>/inventory/inventory.csv` is the master. Never edit its generated files by hand.
- Only parts in the workspace's catalog may be used, at most 75% of an `estimate` count, and parts beyond the stock only in a model whose parent chose a buy list.
- Place parts by position in a local frame through the sketch layer; code finds, declares and verifies every connection. Never write a connection or an LDraw coordinate by hand.
- Text the child sees is in the language of its model; new models use `language` from the settings.
- Family data (inventory, catalog, models, builders, build records, model wiki pages, retros) goes in the workspace, never in the app. Secrets go in the app's gitignored `settings.local.json`, never in a workspace.
- LDraw downloads and other third-party data go in gitignored `data/`, and are treated as untrusted.

## Skills

Load the skill whose description fits the task before starting it. `.claude/skills/` holds the family skills, which ship in the plugin because the marketplace entry in `.claude-plugin/marketplace.json` lists them under `skills`. A new skill gets its line there; `test/plugin-skills.test.ts` fails on a folder without one.

## Rules

`.claude/rules/` holds the invariants, properties of the code that a test enforces. `invariants-<subsystem>.md` loads with the code it governs; the `README.md` there says how one is written, amended and retired.

**The invariants are binding. Everything else in this repository is negotiable and deletable.**

The maintainer keeps further working rules and development skills privately, which load when they are present.

## Conventions

- Markdown: one paragraph per line, no hard-wrapped line breaks; tables, list items, code blocks and headings keep their own lines.
- Commit subjects state the change; commit bodies explain cause and impact. A commit that fixes an issue ends its body with `Closes #<n>`.
- Comments state what the code does and the constraint it enforces, never the reasoning, incidents or history behind it.
- What else holds for a change, from what it deletes to how it is tested, is in `CONTRIBUTING.md` under Conventions.
