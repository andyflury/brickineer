// The usage text and the forms of a call in it, for bin/brickineer.ts and entry/doctor.ts. It loads no npm package and not the kit, because the doctor runs before either is there.
import { CHECKS } from "../engine/src/checks/report.ts";
import { THINGS, VIEW_NAMES } from "../engine/src/choices.ts";

export const USAGE = `usage:
  brickineer init [<dir>] [--language de|en]
  brickineer workspace
  brickineer doctor [--fix] [--json] [--quiet]
  brickineer catalog build [--snapshot <file.json>]
  brickineer catalog propose <part> --note <text> [--data <file.json>] [--by agent|person] [--site <url>] [--send]
  brickineer knowledge mine [--fetch] [--files <dir>] [--numbers] [--sample <n>] [--seed <n>] [--write]
  brickineer inventory rebuild
  brickineer inventory merge <changes.json>
  brickineer inventory identify <image...>
  brickineer inventory sets <set...> [--merge [--again]]
  brickineer parts-card [--buy] [--body]
  brickineer render <model.mpd|model> --out <dir> [--pose <name>]... [--focus <label|x,y,z>]... [--distance <studs>] [--views <${VIEW_NAMES.join(",")}>] [--camera <azimuth>,<elevation>] [--bare]
  brickineer render-part <id...> --out <dir> [--connectors]
  brickineer check <model> [--only ${CHECKS.join("|")}] [--pose <name>] [--bare]
  brickineer compare <model> <folder> --turn body|frame
  brickineer import <file.ldr|file.mpd> --name <name> [--skip-unknown] [--source-url <url>] [--licence <text>]
  brickineer viewer <model> --out <file.html>
  brickineer library [--out <dir>]
  brickineer library fetch <id> [--as <name>] [--site <url>]
  brickineer shortfall <model...> [--out <dir>]
  brickineer order <model...> --country <code> [--missing] [--title <text>] [--again]
  brickineer order <model> --send
  brickineer order --ask <part:colour[:count],...> --country <code>
  brickineer order
  brickineer order --arrived <n> [--without-shop]
  brickineer order --drop <n> [--without-shop]
  brickineer share <model> --author <display name> [--description <text>] [--contact <email>] [--note <what changed>] [--site <url>]
  brickineer share <model> --send [--confirm-text]
  brickineer play <model> [--things <${THINGS.join(",")}>] [--touch <label,...>] [--load <label>] [--live <files.json>]
  brickineer concept <model> --prompt <text> [--from <image.png>] [--count 1|2] [--buy] [--body]
  brickineer lookup gears <teeth>:<teeth> [<studs apart>]
  brickineer lookup gears <teeth>:rack
  brickineer lookup part <id...>
  brickineer lookup colours
  brickineer lookup mechanism [<name> ['<options as JSON>' [--model <model>]]]
  brickineer lookup holes <model> "x <a>..<b>, y <c>..<d>, z <e>..<f>"
  brickineer lookup coverage
  brickineer geometry find --pattern "<spec>"
  brickineer feedback draft <findings.json> [--check <report.json>]

Every command except init, workspace, doctor and knowledge mine works on the active workspace, and out/ is the workspace's. knowledge mine reads official set files and names the mechanisms in them, for maintainers (see docs/MAINTAINING.md): --fetch first gets the Technic sets of LDraw's repository that are not there yet, --files reads the files of another folder, --numbers asks Rebrickable for the BrickLink numbers it lacks, --sample prints that many instances drawn at random, --seed gives another draw, and --write alone writes the facts into kit/knowledge/; every run writes what the parts library would import into data/knowledge/. parts-card writes catalog/parts-card.md, every part a design may use with its count, size and connectors, and the ready mechanisms, and prints its path; kit/AUTHORING.md is the guide that goes with it. With --body it also writes catalog/body-card.md, the panels for the body of a model, each with its size, smooth side, holes, mirror image and the colours it exists in, and prints that path too. --buy is for a model whose parent chose a buy list: on the card it adds an index of the parts the family has none of, on the body card the panels it has none of, and of concept it draws pictures that also show part families the inventory lacks. --body of concept draws the finished covers of a model with a body, in the colours the prompt names; without it concept draws an open frame. lookup prints text of at most 2,000 characters: for two gears by their teeth, such as 8:24, the offsets at which they mesh and at which a chain round them closes, for a gear and a rack, such as 8:rack, where the gear's shaft runs over each rack, for a part, owned or not, its count, size, connectors, teeth, motor data, load limit, where its cable leaves, the colours it exists in and what the knowledge base says about it, for colours the one a body of owned parts takes, the stock by colour and how many panels exist in each, and of the ready mechanisms their names, what one declares, or, with its options such as '{"kind":"M","at":[0,3.9,0],"dir":"+x"}', the room it takes, its ports and its parts with what is left of each, beside those of --model, and for a model as it builds now the holes and studs inside a box in studs that nothing sits in, an axis left out being open. lookup coverage prints, whole and for maintainers (see docs/MAINTAINING.md), what the knowledge base holds about each class of mechanism. check prints a short report, with parts as label:line and places in studs (x to the right, y up, z to the front), and writes the full one to out/<model>/report.json; --pose checks that pose alone. --bare leaves the covers of a model with a body out of check, which then writes to out/<model>-bare/, and of render. compare holds such a model against <folder>, a copy of its folder from before a designer's turn with its name kept, in the default build and every pose: after the body designer's turn no part of the frame may differ and no cover may change a movement, after the mechanism designer's (frame) no cover, no function and no error without covers; it names what differs and exits 1. render draws a model as it builds now, or a model file, into one picture, and prints its path: four sides, two sections through each motor's drive and every pose, or only the --views, the poses or the close-ups asked for; --pose and --focus may be given more than once, and more than twelve views go into further pictures. --focus frames the parts, submodels or strings whose label begins with the text, or a point in studs, and hides the parts in front, --distance being the studs from its middle to the view's edge (default the named parts, or 5 round a point). render-part draws the parts catalogue's picture of each part, <id>.webp, 1280 px in the colour of its category, or with --connectors the reviewer's sheet, <id>.png, six see-through views with every connector. import --skip-unknown leaves out parts outside the catalog and scaled or mirrored lines, and names them in the model's SOURCE.md. play writes a playable copy of a model for a private 3D Builds page on claude.ai to out/<model>/play/ and prints who would get it, every text in it, what stands still in it and why, and each warning of personal data; it sends nothing. --things stand beside the model for the parts whose labels begin with --touch to pick up, and --load hangs a weight under a part; --live is the file that holds the answer of the artifact tools' list_files for the page, so that only what differs from the page is listed to send. A copy too long for one agent to read is listed in several calls, each for an agent of its own. order buys bricks at the Brickineer shop, which is not open yet: with a model and a --country it asks the shop for every brick of the model, or with --missing for what the models lack together, and writes the list, its bags and its pictures to out/order/<model>/, --title naming it and --again allowing a model whose bricks were ordered before; nothing but part numbers, colours and counts is sent for that. --send sends what was prepared and prints the link on which the parent pays, --ask says whether the shop has single parts, colours being LDraw's codes, and order alone asks how the orders stand. --drop gives up a link nobody has paid, and --arrived puts the parts of an order into inventory.csv. With --without-shop either takes the family's word for an open order whose link ended more than a day ago, where the shop cannot be asked: that it was never paid, or that it was and its parcel has come. A <model> is a model name in the workspace's models/ or a path to a model folder.

geometry units are holes (20 LDU) in the plane across one axis.
JSON goes to stdout, a summary and warnings to stderr; check and import print their short report to stdout, compare what differs, lookup its answer, parts-card its paths.
--camera of render draws one picture in perspective, seen from an azimuth (0 the front, 90 the right side) and an elevation in degrees, such as 139,18; beside it only --bare and one --pose may stand.

--pattern "<shape> [holes=pin|axle|any] [centre=pin|axle|any] [tol=<LDU>]", holes= default any, tol= default 0.5:
  square 2                    four holes on the corners of a 2 x 2 hole square
  rect 2x4                    four holes on the corners of a 2 x 4 hole rectangle
  ring 4 r1.581               four holes evenly on a circle of radius 1.581 holes
  ring 4 holes=pin centre=axle  four pin holes evenly round an axle hole, any radius
  points 0,0:axle 1.5,0.5 1.5,-0.5  explicit holes; :pin or :axle sets one hole's kind
  A match may be rotated, moved and mirrored in the plane; depth along the axis is ignored.`;

// The usage lines that begin with these words.
export const formsNamed = (words: string): string[] => USAGE.split("\n").filter((l) => `${l} `.startsWith(`  brickineer ${words} `));

// The usage lines of a call: those that begin with its command and the word after it, or where no word follows those that need none, else all with its command; without a command all of USAGE. A look-up gets those of all look-ups.
export function formsOf(command: string | undefined, word: string | undefined): string {
  if (command === undefined) return USAGE;
  const own = command === "lookup" ? [] : word === undefined ? formsNamed(command).filter((l) => !/^  brickineer \S+ [a-z]/.test(l)) : formsNamed(`${command} ${word}`);
  return `usage:\n${(own.length > 0 ? own : formsNamed(command)).join("\n")}\n\nbrickineer alone prints what every command does.`;
}
