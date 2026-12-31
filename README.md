# Brickineer

![A yellow robot arm of LEGO Technic parts on a wooden table](docs/robot.jpg)

*The industrial robot, one of the example models on [brickineer.com](https://brickineer.com): a 3D render, set into an AI-generated picture of a room.*

Brickineer is a plugin for Claude Code that designs LEGO® Technic models from the parts your family owns, or from parts you order for the model. You say which sets and loose parts you have, or that you have none, and talk through an idea with your child; Claude designs the model and checks on the computer that the parts are there, fit together and move as they should. You get building instructions in 3D for a tablet, step by step, which a child of about 8 to 10 can follow.

**[See the models and a guide with pictures on the Brickineer site.](https://brickineer.com)**

LEGO® is a trademark of the LEGO Group, which does not sponsor, authorize or endorse this project.

## What you need

- **A Claude subscription with [Claude Code](https://code.claude.com/docs).** Brickineer itself is free; Claude's work is what it costs. Designing uses most of it: about 15 minutes for a small model of 200 parts, about 45 minutes for a large one of 700.
- **A computer with Linux, or Windows with [WSL](https://learn.microsoft.com/windows/wsl/install),** the Linux that runs inside Windows. On Windows everything below, Claude Code too, is installed inside WSL. macOS is untested.
- **[Node](https://nodejs.org) 24 or newer, and git.** Type `node --version` and `git --version` in a terminal to see whether you have them.
- **A tablet** for the building instructions. A computer screen works too.

You type a few commands in a terminal at the start. After that you talk with Claude, in your own language. What your child sees is in English or German.

## Install

1. **Install the plugin.** Type these two lines in a terminal:

   ```sh
   claude plugin marketplace add andyflury/brickineer
   claude plugin install brickineer@brickineer
   ```

   Claude Code then says that some packages were not installed. That is expected: the setup in step 4 installs them. It also says that some options are not set yet: they are optional, and step 3 is where you would set one.

2. **Start Claude Code.** Type `claude`. The first time you sign in with your Claude account.

3. **Choose the options, if you want others.** Without this step your models are in English and your folder is `~/my-brickineer`. For German, another folder or one of the [optional keys](#optional-keys), type `/plugin`, choose brickineer and then Configure options. Then close Claude Code and start it again, because it reads the options when it starts.

4. **Ask Claude to set it up.** Write: "Set up Brickineer." The first setup downloads about 150 MB, most of it a Chromium browser without a window that draws the models. It takes a few minutes and about 400 MB on the disk. On Linux Chromium may need some system libraries: Claude then shows you one command to run in your own terminal, because it needs your password.

5. **Answer Claude's questions.** Claude creates your folder, with an empty inventory. It may ask for a name and an e-mail address for the folder's history, which stays on your computer; made-up ones are fine. At the end it asks whether you have parts of your own or will order them.

6. **Open Claude Code in your folder** from now on:

   ```sh
   cd ~/my-brickineer
   claude
   ```

When something is missing later, Claude Code says so at the start. Ask Claude to set up Brickineer again: it repairs what it can and says what is left.

## From your parts to a finished model

Ask for each step in your own words. The name in brackets is the skill behind it, which you can also call yourself, such as `/brickineer:scan-inventory`.

1. **Add your parts** (`scan-inventory`). No parts at home? Start with the idea: Claude designs with parts you order, and you see their price in the cart before you pay. Otherwise name the numbers of the sets you own; this needs the free Rebrickable key. For loose parts send photos: open the same Claude Code session in the Claude app on your phone and send the photos there. If the photos are already on the computer, give Claude their folder. One kind of part per photo works best. Claude says which parts it sees, and nothing is added before you say yes.
2. **Find an idea** (`brainstorm-model`). Claude proposes models your parts can build and asks your child a few questions. With an OpenAI key it draws concept pictures, at most two per round. You decide whether the model shows its frame and mechanisms or gets a body, and whether Claude may plan with parts you would have to buy. Without your word it uses only parts you own; if you own none, it asks instead whether you have motors, buy them or let a crank do the work. It ends with a short description that you both agree to.
3. **Let Claude design it** (`design-model`). Claude places the parts, runs its checks, compares the model with the picture and corrects what is wrong. At the end you hear in one list what was left out or solved in another way, and why, and get the list of parts to buy if you allowed one or have no parts.
4. **Build.** Claude puts your models on a private page in your Claude account, which you open on the tablet, and tells you what the page holds. Where it cannot, you get a file that you copy to the tablet and open in its browser. Your child first collects the parts, then builds step by step in 3D, and sees at the end how the model moves.
5. **Say how it went** (`feedback`). Send photos and notes, also when the model was not finished. Claude writes down what worked and corrects what is yours, such as a wrong count. For the makers of the app it drafts a report, which goes to GitHub only if you say yes.

The checks run on the computer. They do not prove that a model holds on real bricks, and none of the example models on the website has been built physically yet.

If you like, there is more:

- **Order missing parts** (`order-parts`). Claude prepares the order at BrickOwl or BrickLink in a browser window of its own. You log in there the first time, and it remembers the login. You check out and pay. A Brickineer shop, where families can order the parts of a model, is not open yet.
- **Build a model from the site.** Open one of the example models or a model of another family on the [site](https://brickineer.com) and say to Claude the line its page shows, or give Claude the address of the page. Claude fetches it. A model contains program code, that of another family from a stranger. A maintainer reviewed it before it was published, and Claude asks you before it runs on your computer for the first time. After that it says which parts you lack.
- **Share a model** (`share-model`). Claude shows you everything that would be sent and sends it only if you say yes. A maintainer looks at it before it appears in the gallery.
- **Play with a model on the screen** (`play-model`). Claude makes a private copy that you move with sliders. It is made for a computer, has English buttons and was never tried on a tablet. It needs 3D Builds, a beta for Pro, Max and Ultra plans, and for a model of 600 parts uses about as much of your plan as $1 at list price, for a larger one more. It is a toy and proves nothing about real bricks.
- **Bring in an LDraw model.** Claude turns an LDraw file (`.ldr` or `.mpd`) into a model with checks and instructions, when all its parts are in the parts catalog. A colour that LDraw does not know is refused with its lines, for you to correct in the file. Share such a model only when the licence of its source allows it.

## Optional keys

Brickineer works without any key. Each one turns on one thing, and you set it as in step 3 of [Install](#install).

| Key | What it turns on | Where it comes from, and what it costs |
|---|---|---|
| Rebrickable (`rebrickableApiKey`) | Adding your sets by their number | Your Rebrickable account settings; free |
| OpenAI (`openaiApiKey`) | Concept pictures while you look for an idea | Your OpenAI account; about USD 0.13 a picture, and Claude asks before the first one |

Claude Code keeps the plugin's options, the keys among them, on your computer, outside your folder. For each session the plugin also writes them into a file that only your account can read, and every command Claude runs in that session receives them, in other projects too while the plugin is enabled. The keys are never in your folder and never printed.

Three free programs help with single steps: `gh` sends your feedback to GitHub, `ffmpeg` makes the photos of a build smaller, and `playwright-cli` fills the cart of an order. Without one of them Claude tells you what to do by hand or leaves that step out.

## Your folder

Everything of your family is in one folder on your computer, `~/my-brickineer` unless you chose another: your parts, your models, and notes on what you built. It is a git repository of its own, so Claude keeps its history. Brickineer makes no backup of it, so back it up like your other files.

## What it downloads and sends

Your folder stays on your computer. While you work, these services get what stands here:

- **Anthropic.** Your conversation with Claude, with the photos you send and the files Claude reads, goes to Anthropic through Claude Code, under your own account. So do two kinds of private page in that account. The model library goes there after a design run without a question, and Claude says what it holds: the instructions and a picture of every model in your folder, and the inventory page with all your parts and their pictures; later design runs update it and say so. The copy to play with goes there only if you say yes, and holds the model's title, the names of its functions and parts, its shapes, colours, weights, positions and movements, and the credits, but no building steps, photos or inventory.
- **The setup** downloads the npm packages from the npm registry, Chromium from Playwright's download servers, connector data from GitHub (BrickNet) and the parts data from the Brickineer library. The pictures of the parts come from there too, the first time a page shows them. For a part of yours that the library lacks, it asks `library.ldraw.org` for its shape by the file's name, such as `32324.dat`.
- **Brickognize** (`api.brickognize.com`) gets each photo of a part, to say which part it is. The file name and what the camera noted in the file, such as the place and the time, are not sent. So put only parts on these photos.
- **Rebrickable and OpenAI,** each only with your key: Rebrickable gets the numbers of your sets, OpenAI the description of a concept picture and the picture you want changed, also without such notes. OpenAI's pictures are marked as AI-generated.
- **The Brickineer library** gets a model you share, with the display name, the description and, if you give one, a contact address that is never shown, only after you say yes. It keeps the IP address of the sender for at most 24 hours, to limit how much one sender can send. When you fetch a model, it is downloaded from there. The [privacy page](https://brickineer.com/en/privacy) says more.
- **GitHub** gets your feedback as an issue, only after you agree to its text. The issue is public and under your own GitHub account. Your photos stay in your folder; the issue describes them.
- **BrickOwl or BrickLink** get the list of parts you want to order, when you ask for an order, in a browser window of its own in which you are logged in.
- **The Brickineer shop** sells compatible parts, which are not LEGO parts. It is not open yet, and until then it is only asked whether it is open. For a price it gets the country and the part numbers, colours and counts, and only after you say yes the title, the language and the pictures of the model.

Commands for maintainers fetch and send a little more, such as the data of a part for the library, or the files of official sets from `library.ldraw.org`. Nothing a family asks for runs them; [docs/MAINTAINING.md](docs/MAINTAINING.md) describes them.

## Update

Type these two lines in a terminal, in this order:

```sh
claude plugin marketplace update brickineer
claude plugin update brickineer@brickineer
```

Then start Claude Code again and ask Claude to set up Brickineer. Your folder, options and downloads stay. You can also ask Claude to update Brickineer. What is new is in [CHANGELOG.md](CHANGELOG.md).

## Get help

- **Something is not set up:** ask Claude to run `brickineer doctor`. It lists what Brickineer needs and how to fix what is missing.
- **A question, or a model to show:** [Discussions](https://github.com/andyflury/brickineer/discussions).
- **An error, a model that did not work on real bricks, or a wish:** [open an issue](https://github.com/andyflury/brickineer/issues/new/choose). Never put a key, a child's name or a photo of a child into it.
- **A security problem, or a model or personal data that should be removed:** write in private, as [SECURITY.md](SECURITY.md) says.

## Licences

- Code: MIT, see [LICENSE](LICENSE). It does not cover what follows; [NOTICE](NOTICE) says the same in the repository's root.
- Part catalog: a generated `catalog.json` is derived from the LDraw library (CC BY 4.0) and the LDCad shadow library (CC BY-SA 4.0) and is distributed under CC BY-SA 4.0, cross-checked against BrickNet connector data (MIT), but the colours a part exists in are data of [Rebrickable](https://rebrickable.com), used under its terms; see [kit/parts/LICENSE.md](kit/parts/LICENSE.md).
- Example and Showcase models by Brickineer on the website, and everything made from them, such as the picture [docs/robot.jpg](docs/robot.jpg): © Brickineer, [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/).
- Knowledge base: the text in `kit/knowledge/` is © Brickineer and its contributors, with no public licence, for use as part of Brickineer only; see [kit/knowledge/LICENSE.md](kit/knowledge/LICENSE.md).
- Models families share to the community library: CC BY-SA 4.0.

## For developers

How to propose a change, a part or a fact, and what the tests need, is in [CONTRIBUTING.md](CONTRIBUTING.md). [docs/SPEC.md](docs/SPEC.md) describes how everything works.

### Working in a checkout

```sh
git clone https://github.com/andyflury/brickineer
cd brickineer
npm ci --ignore-scripts
bin/brickineer init ~/my-brickineer
bin/brickineer doctor --fix
```

TypeScript runs directly; there is no build step. Run Claude Code in the checkout, without the plugin enabled in the same session: the skills are project skills there, such as `/setup`, and a hook puts `bin/` on the PATH of the commands Claude runs. In your own terminal the command is `bin/brickineer`. The downloads go into the checkout's gitignored `data/`, and the workspace and the keys into its gitignored `settings.local.json`:

```json
{
  "workspace": "/home/you/my-brickineer",
  "rebrickableApiKey": "..."
}
```

### Commands

`brickineer` without arguments prints every command with its options. Those a family's models need most:

```sh
brickineer doctor [--fix]                            # check the setup, and install or download what is missing
brickineer init [<dir>] [--language de|en]
brickineer workspace                                 # the active workspace, whether it is valid, and the app folder
brickineer inventory sets <set...>                   # propose the parts of sets from Rebrickable; --merge adds them, a set you own another copy of only with --again
brickineer catalog build                             # regenerate the workspace's part catalog
brickineer parts-card [--buy] [--body]               # what a designer reads: every part a design may use, and the ready mechanisms
brickineer lookup gears 8:24                         # one answer about gears, a part, colours, a mechanism or the free holes of a model
brickineer check <model>                             # every check: a short report, the full one in out/<model>/report.json
brickineer render <model> --out <dir>                # one picture of its sides, its drives and its poses
brickineer viewer <model> --out <file.html>          # the instructions for the tablet, in one file
brickineer library                                   # every model of the workspace with its viewer, in out/library/
brickineer library fetch <id>                        # a community library model into models/<id>/; its code runs only once you rename model.ts.fetched to model.ts
brickineer shortfall <model...>                      # a page of the parts that models lack, with a BrickLink wanted list
brickineer import <file.ldr|file.mpd> --name <name>  # an LDraw model of catalog parts, as a model of the workspace
brickineer share <model> --author <name>             # what sharing would send; it sends nothing
brickineer share <model> --send                      # send exactly what was shown
brickineer play <model>                              # the files of a copy to play with; it sends nothing
```

A `<model>` is a name in the workspace's `models/` or a path to a model's folder, such as `./my-model`.

### Where things are

- `engine/`: the toolkit, which knows how things are built; [`kit/`](kit/README.md): everything specific to LEGO; `entry/`: what joins the two; [`test-kit/`](test-kit/README.md): an invented building system for the engine's own tests; `bin/brickineer`: the command.
- [`kit/AUTHORING.md`](kit/AUTHORING.md): how a model is written; `kit/knowledge/`: facts about parts and mechanisms, each with its source.
- [`inventory/README.md`](inventory/README.md): how an inventory works and is updated.
- `.claude/skills/`: the skills; `.claude/rules/`: the rules that bind a change; `.claude-plugin/` and `hooks/`: the plugin.
- [`docs/SPEC.md`](docs/SPEC.md): the specification, including the settings and the workspace layout; [`docs/MAINTAINING.md`](docs/MAINTAINING.md): what only a maintainer does.
