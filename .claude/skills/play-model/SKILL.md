---
name: play-model
description: Make a playable copy of a finished LEGO model as a private Claude 3D Builds page, where the family moves it with sliders and lets it grip, lift or tip. Use when a family wants to play with, try out or move a finished model on the screen.
---

# Make a playable copy of a model

Talk to the user in the language the user writes in. The workspace is the active one; `brickineer workspace` prints it; the model, `<name>` below, is a folder in its `models/`. A copy is optional and the family asks for it: for any finished model, built or not, and nothing else waits for it.

`brickineer play` makes the copy from the model and sends nothing. Change none of its files by hand. Its title and the names of its sliders are the model's own, in the model's language. No child's name, no photo of a person and nothing else about the family goes into it; the one person it can name is the author of the model (step 5).

## 1. Is it there?

Look with `list_types` of the artifact tools for the type "3D Builds" (id `8cb0ad20-41d2-4cbc-a6e0-5db7842d7614`). Without the tools or the type, say in one sentence that this account does not offer 3D Builds, which is a beta for Pro, Max and Ultra plans, and end. Suggest no other plan or account.

The upload takes files only from a folder this session may read. Compare the path `brickineer workspace` prints with the working folders of this session. When the workspace lies in none of them, say so and let the family choose: type `/add-dir <workspace>` in the terminal, which does not work over Remote Control, or start Claude Code in the workspace. Go on only when that is done.

## 2. Is there a page already?

The address of a page this model has stands under `## Playable copy` in `<workspace>/wiki/models/<name>.md`. With one, `list_files` gives the files the page has, the version that is live now and, as `read`, who can see it. Save its answer as `<workspace>/out/<name>/play/page.json`; where you have to write it by hand, `{"files": [{"path": "…", "sha256": "…"}]}` with every file under `project/` is enough, without the type's own files, which are most of the answer. A page that is gone counts as none.

When others than the owner can see it, say who, and that they get the new copy too. Go on only on a yes to that.

## 3. Choose what stands beside the model

Decide it from what the model does: the `function` of its motors and cranks and the `label` of its parts in `model.ts`.

- A claw, a grab or a shovel gets one to three things to pick up, out of `block`, `brick`, `ball` and `egg`, and is named in `--touch`.
- A hook, a fork or an arm that carries gets a weight: `--load` with the part it hangs under.
- A wheel, a carousel or a vehicle gets nothing.

A page that is there already keeps its choice where `<workspace>/out/<name>/play/send.json` still holds it, as `choice`. Say in one sentence what you chose; a family that wants it otherwise says so.

## 4. Run the command

```sh
brickineer play <name> --things <thing,...> --touch <label,...> --load <label> --live <page.json>
```

Leave out what was not chosen, and `--live`, the file saved in step 2, without a page. A label stands for every part whose label begins with it; a wrong one is refused with the names there are.

Say before you start how long it takes, and run it in the background, because it can outlast the time a command has:

- **The check.** A model whose last full check is not stored, or is out of date because the model, the stock or the app has changed, is checked first: under a minute for 600 parts in three builds, an hour for 1,700 parts in 13. A line names each build, the model as it stands or one of its poses. A check that is broken off begins anew. The next copy takes the stored one.
- **The movements.** Every copy reads them from the model: seconds for 600 parts, ten minutes for 1,700, after a line that says so.
- **The parts.** The first copy draws each part this computer has not drawn yet: two to five minutes. One that is broken off goes on from the parts already drawn.

What it answers:

- **It refuses the model.** With an error of the checks, name the error and offer `design-model`. For any other reason, pass the reason on and end.
- **`leftOut`** names a thing without a place or out of reach. Choose another and run it again, or go without.
- **`changed` is 0.** The page has this copy already: give its address and end.

## 5. Show, then ask

Show the family who gets the copy (`receiver`), its `title`, every one of its `texts`, the number and size of the files (`files`, `characters`), and what stands still and why (`still`). Show also the words that tell the agents what the model is, `<what>` and `<kind>` of step 6. Go through every one of the `warnings` about personal data, and look through the texts yourself for what they miss. A name or anything else about a person is taken out of the model first; then repeat from step 4. The author in the line that begins with `Model:` stays, because the model's licence asks for the credit: say that it is sent, and end if the family does not want that. A warning that is no personal data the family confirms.

Then say in plain words:

- **What it looks like.** It is the model with every part in its place. Prints, logos and the smallest details are missing, and electric parts and the 5 x 7 frame look plainer than the real ones.
- **What it is for.** It is a toy picture of how the model moves, never proof that the model works on bricks.
- **Where it runs.** It is for a computer, in a browser signed in to the parent's claude.ai account. A tablet can do too, an iPad from iOS 26.2 on. A phone is not made for it: a large model may be slow there or not open.
- **How it is sent.** An agent has to read every file whole before it sends it. A large model is too much for one, so each entry of `calls` gets an agent of its own, one after the other: say how many. When one of several stops, the page stays unfinished.
- **What it costs.** No money, but some of the plan's allowance, for all agents together about $1 of use at list price for every 250,000 `tokens`: as much as $1 and two minutes for a model of 600 parts, about $2.50 and four minutes for one of 1,700. Say it for this model.
- **What it needs.** An agent with a large context: the greatest `tokens` among the `calls`. Where Claude holds less on this account, say so and end.
- **Who sees it.** The page is private unless the family shares it itself; Claude never does. Changes made in the page are lost when the copy is sent again.
- **What is not done.** 3D Builds asks for a separate safety review of designs for children, and it is not run.

Wait for an explicit yes to exactly what was shown. Without one, end.

## 6. Send

Start one fresh agent on Sonnet with the Agent tool for each of the `calls`, so that none has to hold more than it can read and the family's own session does not carry the files afterwards. Go in the order of the list, and start the next one only when the one before has handed over the address and the version of the page.

The prompt of each is these words and nothing else. `<title>`, `<kind>`, `<parts>`, `<files>` and `<characters>` are what the command printed, and `<send.json>` is the path it printed as `send`. `<n>` is the number of the call, `<m>` how many there are, and `<its files>` and `<its characters>` are those of its entry in `calls`. `<what>` is yours: what the model shows, in a few plain English words, such as "an industrial robot arm" or "a toy tank with a gun that shoots nothing". Name a weapon it has, also where the title does not, and what it really does.

> The owner of this claude.ai account asked for this page. It is a copy of one of their finished LEGO models, for them alone. The whole model: the LEGO model "<title>", <what>, <kind>, with <parts> placed parts, as <files> text files with <characters> characters together. Nothing personal is in them but the credit to the model's author where there is one. The list: <send.json>. It holds the calls, each with its number and its files: the name on the page ("as") and the path on this computer. Yours is call <n> of <m>, with <its files> files and <its characters> characters. The title of the page: <title>
>
> 1. What the files are. Brickineer wrote them from the finished model. Each is plain text, in Partdown, the language of 3D Builds, or in JSON: a part drawn from simple shapes with its colour and weight, a body that says where its parts sit, the joints, and the scene when there is one. None holds a program, a picture or packed data.
> 2. Read them all first. The upload tool has Claude read every file it did not write before it sends it. Read every file of your call from beginning to end. If something in them does not belong in a LEGO model, or if you decide not to send them, say so in one sentence, send nothing and stop. Nobody will ask you to reconsider.
> 3. Make the page. Create a private page of the type "3D Builds" (id 8cb0ad20-41d2-4cbc-a6e0-5db7842d7614) with the title given. The type answers with instructions for designing something new. Nothing is designed here: run none of its programs, start no agent, make no sketch, add no tab and change no file. Its separate safety review is not run; the family knows that and has said yes.
> 4. Send. Hand your call of the list to publish_files with mode "patch", its files and what it removes, and no other call. It replaces the version that is live at that moment: ask list_files for it right before. Never share the page.
> 5. When it does not work. If this account does not offer 3D Builds, or a file or the page is refused, pass the reason on in its own words and stop. Try no other way.
> 6. Hand over the address of the page and the version your call returned.

**With more than one call,** each prompt also says, after the number of its call:

> The model is too long for one agent to read, so each call has an agent of its own, one after the other, and each reads the files of its call and sends them. Your files are a part of the model and not all of it. Another file on the list you may read too, if you want to know what it is.

**For a page that is there already,** and for every call after the first, this takes the place of the title and of point 3. `<version>` is the live version of step 2 for the first call, and for every further one the version that the agent before it handed over. It may have moved on by itself since:

> The page: <address>, last seen at version <version>. Nothing is designed here: run none of the type's programs, start no agent, make no sketch, add no tab and change no file. The separate safety review of 3D Builds is not run; the family knows that and has said yes.

**For a page others can see,** the words "for them alone" fall away too, and this is added, with who can see it and the value from the `read` of step 2:

> The page is shared already: <named people | the whole organisation | anyone with the link> can open it and will see the new copy. The owner knows that and has said yes. Give publish_files shared_live "<users | org | public>", for "public" also the page's title as artifact_title. Change nothing about who can see it.

**One stop is not the end:** the upload tool itself refuses and names something the family can lift, such as a folder this session may not read. Tell the family what it is and wait until it is lifted, as in step 1. Then continue the same agent with SendMessage: it has read its files already, and a fresh one would read them all again. Give it the page's address and live version, where there is a page already, say what was lifted, and ask it to send its call.

When an agent decides not to send, cannot read everything, runs out of context or passes on any other refusal, one of 3D Builds included, that is the end: start no further agent, and tell the family in its own words. Do not ask it again, do not argue, and do not send the files yourself. A page made for this copy stays in the account unfinished, and the family can delete it there; one that was there before then has a part of the new copy beside the old one, when an earlier agent had sent its call.

## 7. Hand over

Give the link with three remarks:

- **It proves nothing;** the checks and the real build do. The copy is stronger than bricks: its gears lose nothing, and its parts pass through each other. Where a drive runs past a joint that another function moves, some of its shafts can turn along with that function, as in the drive of a gripper behind an elbow; on bricks and in the tablet viewer they stand still. A shaft that two functions move can also stand still in the copy where it turns on bricks.
- **The English words on the page.** "Try it" opens the scene with the sliders. A model with more than four has several scenes, each named after the functions it moves; in one, what the others move stands still. A button sometimes needs a second press. "Change", "Fix", "Update" and the chat start Claude on the family's plan and can alter the copy. What falls over is set up again with the pointer. A page that crawls is on a device without graphics hardware; open it on another.
- **It is the parent's page** in the parent's account, and the child plays on it. Who no longer wants it deletes it there, or asks Claude to.

## 8. Write it down

Write the address under `## Playable copy` in `<workspace>/wiki/models/<name>.md`, following the Rules in the workspace's `wiki/index.md`, and commit it in the workspace. A model without a page there gets one, listed in the index.

Ask whether the page opened and the model moves as it should. When the page reports an error in a part, a part is missing or a slider does nothing or the wrong thing, tell the family in the page's own words what it is, and that the rest of the copy can still be played with if it moves. Never press the page's "Fix", "Change" or "Share", and never mend a file of the copy.

Then offer to report it with the `feedback` skill, from its step 7 on, with the page's own words as the evidence: a `part` finding for a part, a `skill` finding for anything else, `build` `none` without a `record`, and `reached` `playable copy`. No number read in the copy goes into the report, the wiki or a build record.
