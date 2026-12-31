---
name: design-retro
description: Write a structured retrospective of a LEGO model design run, from the session's own transcript, ending in ranked improvement proposals. Use as the last step of design-model, in the session that designed the model, after the model is committed and the user agreed to a retro.
---

# Retrospective of a design run

Talk to the user in the language the user writes in. Run this in the session that designed the model, after the model is committed, while the numbers are still in the transcript. A later session cannot see them. Unless the user already agreed in `design-model`, ask first: a retro takes some more Claude usage and helps the app's makers; stop on a no.

The skill changes nothing besides writing the retrospective and committing it. It fixes no code, skill, wiki page or model; the user decides which proposals become a plan.

## Write

1. Write `<workspace>/retros/<model>-<YYYY-MM-DD>.md` in the active workspace (`brickineer workspace`), with today's date. Answer every section below from the session's own transcript: give numbers where they exist and write "not visible" where they do not; never estimate a number the transcript does not hold. Name files, commits, parts and commands exactly.
2. Sections, in this order:
   1. **Timeline.** Time and tokens per phase: brainstorm, concept, design sub-agent, toolkit changes, check loop, renders, viewer and library, publish. Sub-agent tokens, tool uses and duration come from their completion notices; give the sub-agent total.
   2. **Time sinks.** What took the most iterations, and why.
   3. **Toolkit.** Gaps fixed, each with its commit. Gaps worked around and not fixed, each with the workaround, helpers the model wrote for itself included. The look-ups used (`brickineer lookup`), by question. The ready mechanisms that were refused, each with the message and what was built instead, and a construction that would make a good one, with the kind of model that needed it.
   4. **Skills.** For each skill used, the guide `kit/AUTHORING.md` and the parts card, where it was wrong, unclear or missing a step.
   5. **Concept.** How far the model ended from the chosen picture, with a body also what the agent that looked at it found and which requests were refused, and the mechanisms and the outer size on the concept card against those of the finished model.
   6. **Checks.** False positives, misleading messages, and each remaining warning with its justification.
   7. **The family's wiki.** Pages that helped, and pages written.
   8. **Proposals.** Ranked improvements, each with the finding it comes from (section and item) and a rough cost (small, medium, large).
3. Add one line for the file to `<workspace>/retros/README.md`, creating it when absent: the link, the model and the date, and its top proposal.

## Hand over

4. Commit the two files on their own, in the workspace. Give the user the ranked proposals.
