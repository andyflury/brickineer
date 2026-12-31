#!/usr/bin/env node
// Single CLI entry; USAGE names every command. bin/brickineer runs doctor from entry/doctor.ts.
import "../entry/register.ts";
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import type { Built, Turn } from "../engine/src/checks/turns.ts";
import type { CheckName } from "../engine/src/checks/report.ts";
import type { PictureSource } from "../engine/src/inventory/pictures.ts";
import type { Client } from "../engine/src/inventory/sets.ts";
import { CHECKS } from "../engine/src/checks/report.ts";
import { THINGS, VIEW_NAMES } from "../engine/src/choices.ts";
import type { Thing } from "../engine/src/choices.ts";
import { APP, appVersion, configuredWorkspace, expandHome, modelDir, optionHint, workspace, WORKSPACE_ENV, WORKSPACE_MARKER } from "../engine/src/paths.ts";
import { allowSlowConnections } from "../engine/src/library/retry.ts";
import { FEEDBACK_REPO, isLanguage, LIBRARY_SITE, loadSettings, writeTarget } from "../engine/src/settings.ts";
import { initWorkspace, workspaceStatus } from "../engine/src/workspace.ts";

const USAGE = `usage:
  brickineer init [<dir>] [--language de|en]
  brickineer workspace
  brickineer doctor [--fix] [--json] [--quiet]
  brickineer catalog build [--snapshot <file.json>]
  brickineer catalog propose <part> --note <text> [--data <file.json>] [--by agent|person] [--site <url>]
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

// Checks a model, prints the short report and exits 1 when a build has an error.
async function check(target: string, only?: CheckName, pose?: string, bare?: boolean): Promise<void> {
  const { checkModel } = await import("../engine/src/checks/run.ts");
  const { reports, short } = await checkModel(target, { only, pose, bare, say: (line) => console.error(line) });
  console.log(short);
  if (reports.some((r) => !r.ok)) process.exitCode = 1;
}

// Holds a model against a copy of its folder from before a turn, prints what the turn changed and exits 1 when something differs that may not.
async function compare(target: string, folder: string, turn: Turn): Promise<void> {
  const { buildModel } = await import("../engine/src/checks/run.ts");
  const { compareTurn } = await import("../engine/src/checks/turns.ts");
  const [now, old] = [modelDir(target), expandHome(folder)];
  if (basename(now) !== basename(old)) throw new Error(`${old} is no copy of ${basename(now)} with its name kept: a model that may buy finds its pieces by that name`);
  if (now === old) throw new Error(`${old} is the model itself: give the copy of its folder from before the turn`);
  const builds = async (dir: string): Promise<Built[]> => (await buildModel(dir, [], true)).builds.map(({ pose, model }) => ({ pose, whole: model }));
  const { differs, says } = compareTurn(await builds(old), await builds(now), turn);
  console.log([...says, ...(differs.length === 0 ? ["nothing differs that may not"] : ["DIFFERS", ...differs.map((l) => `  ${l}`)])].join("\n"));
  if (differs.length > 0) process.exitCode = 1;
}

// The arguments with every value that starts with a dash and a digit or a dot, such as the point -2,3,0, joined to the option before it; parseArgs takes every other word with a dash for an option.
function withDashedValues(args: string[]): string[] {
  const out: string[] = [];
  for (const arg of args) out.push(/^-[\d.]/.test(arg) && /^--[a-z-]+$/.test(out.at(-1) ?? "") ? `${out.pop()}=${arg}` : arg);
  return out;
}

// The usage lines that begin with these words.
const formsNamed = (words: string): string[] => USAGE.split("\n").filter((l) => `${l} `.startsWith(`  brickineer ${words} `));

// The usage lines of a call: those that begin with its command and the word after it, or where no word follows those that need none, else all with its command; without a command all of USAGE. A look-up gets those of all look-ups.
function formsOf(command: string | undefined, word: string | undefined): string {
  if (command === undefined) return USAGE;
  const own = command === "lookup" ? [] : word === undefined ? formsNamed(command).filter((l) => !/^  brickineer \S+ [a-z]/.test(l)) : formsNamed(`${command} ${word}`);
  return `usage:\n${(own.length > 0 ? own : formsNamed(command)).join("\n")}\n\nbrickineer alone prints what every command does.`;
}

// Runs a command; an unknown one is refused by name, and one that is called wrongly, or with an option its forms do not name, with its forms. Each command imports the modules it needs in its own block, so that none waits for those of another.
async function main(argv: string[]): Promise<void> {
  const [command, ...rest] = argv;
  if (command !== undefined && formsNamed(command).length === 0) throw new Error(`no command ${command}; brickineer without arguments lists them`);
  const { values, positionals, tokens } = parseArgs({
    args: withDashedValues(rest), allowPositionals: true, tokens: true,
    options: { language: { type: "string" }, "without-shop": { type: "boolean", default: false }, merge: { type: "boolean", default: false }, out: { type: "string" }, connectors: { type: "boolean", default: false }, only: { type: "string" }, pose: { type: "string", multiple: true }, focus: { type: "string", multiple: true }, distance: { type: "string" }, views: { type: "string" }, camera: { type: "string" }, prompt: { type: "string" }, from: { type: "string" }, count: { type: "string" }, pattern: { type: "string" }, name: { type: "string" }, "skip-unknown": { type: "boolean", default: false }, "source-url": { type: "string" }, licence: { type: "string" }, author: { type: "string" }, description: { type: "string" }, contact: { type: "string" }, "confirm-text": { type: "boolean", default: false }, site: { type: "string" }, as: { type: "string" }, note: { type: "string" }, check: { type: "string" }, by: { type: "string" }, things: { type: "string" }, touch: { type: "string" }, load: { type: "string" }, live: { type: "string" }, snapshot: { type: "string" }, data: { type: "string" }, model: { type: "string" }, buy: { type: "boolean", default: false }, body: { type: "boolean", default: false }, bare: { type: "boolean", default: false }, turn: { type: "string" }, fetch: { type: "boolean", default: false }, files: { type: "string" }, sample: { type: "string" }, seed: { type: "string" }, write: { type: "boolean", default: false }, numbers: { type: "boolean", default: false }, country: { type: "string" }, missing: { type: "boolean", default: false }, title: { type: "string" }, again: { type: "boolean", default: false }, send: { type: "boolean", default: false }, ask: { type: "string" }, arrived: { type: "string" }, drop: { type: "string" } },
  });
  const forms = formsOf(command, positionals[0]);
  const foreign = tokens.flatMap((t) => (t.kind === "option" && !new RegExp(`--${t.name}(?![a-z-])`).test(forms) ? [`--${t.name}`] : []));
  if (foreign.length > 0) throw new Error(`${[command, positionals[0]].filter((w) => w !== undefined).join(" ")} takes no ${foreign.join(", ")}\n${forms}`);
  if (command === "init" && positionals.length <= 1) {
    const configured = configuredWorkspace();
    const target = positionals[0] ?? configured;
    if (target === null) throw new Error("init needs a folder: brickineer init <dir>");
    if (process.env[WORKSPACE_ENV] && expandHome(target) !== configured) throw new Error(`the plugin's workspace option is ${configured}; run init without a folder, or change the option in /plugin > brickineer > Configure options`);
    const language = values.language ?? loadSettings(null).language;
    if (!isLanguage(language)) throw new Error(`--language must be de or en, not ${language}`);
    console.log(JSON.stringify(initWorkspace(target, { language }), null, 1));
    return;
  }
  if (command === "inventory" && positionals[0] === "sets" && positionals.length > 1 && (values.merge || !values.again)) {
    const { importSets } = await import("../engine/src/inventory/sets.ts");
    const client = rebrickable(loadSettings().rebrickableApiKey);
    const ws = workspace();
    const result = await importSets(positionals.slice(1), {
      client, inventoryDir: ws.inventoryDir, outDir: ws.outDir, merge: values.merge, again: values.again,
    });
    console.log(JSON.stringify(result, null, 1));
    return;
  }
  if (command === "workspace" && positionals.length === 0) {
    const status = workspaceStatus();
    console.log(JSON.stringify({ ...status, app: APP }, null, 1));
    if (!status.valid) process.exitCode = 1;
    return;
  }
  if (command === "catalog" && positionals[0] === "build" && positionals.length === 1) {
    const { verificationSummary, writeCatalog } = await import("../engine/src/catalog/build.ts");
    const { parseCatalogSnapshot } = await import("../engine/src/catalog/library.ts");
    const file = values.snapshot === undefined ? null : (JSON.parse(readFileSync(values.snapshot, "utf8")) as { version?: unknown });
    const { catalog, warnings } = await writeCatalog(workspace(), file === null ? undefined : parseCatalogSnapshot(file, Number(file.version)));
    const { verification, setAside } = verificationSummary(catalog);
    const bricknet: Record<string, number> = {};
    for (const p of catalog.parts) bricknet[p.verification.bricknet.result] = (bricknet[p.verification.bricknet.result] ?? 0) + 1;
    const unverified = catalog.parts.filter((p) => p.verification.status === "unverified").map((p) => p.id);
    console.log(JSON.stringify({ snapshot: catalog.snapshot.version, parts: catalog.parts.length, verification, bricknet, unverified, setAside, warnings }, null, 1));
    return;
  }
  if (command === "catalog" && positionals[0] === "propose" && positionals.length === 2 && values.note !== undefined && (values.by === undefined || values.by === "agent" || values.by === "person")) {
    const { GEOMETRY_ROOT } = await import("../engine/src/catalog/geometry-file.ts");
    const { CATALOG_ROOT, parsePartData } = await import("../engine/src/catalog/library.ts");
    const { proposeCatalogPart } = await import("../engine/src/catalog/propose.ts");
    const data = values.data === undefined ? undefined : parsePartData(JSON.parse(readFileSync(values.data, "utf8")), values.data);
    const result = await proposeCatalogPart({ client: { ...writeTarget(values.site), fetch }, id: positionals[1], note: values.note, by: values.by === "person" ? "person" : "agent", data, root: CATALOG_ROOT, geometryRoot: GEOMETRY_ROOT });
    console.log(JSON.stringify(result, null, 1));
    return;
  }
  if (command === "knowledge" && positionals[0] === "mine" && positionals.length === 1) {
    const { ldrawIo } = await import("../engine/src/catalog/complete.ts");
    const { requireCatalogue } = await import("../engine/src/knowledge/mine/colours.ts");
    const { fetchSets } = await import("../engine/src/knowledge/mine/fetch.ts");
    const { mine, sample, SETS, writeKnowledge } = await import("../engine/src/knowledge/mine/mine.ts");
    const { failures, writeParts } = await import("../engine/src/knowledge/mine/parts.ts");
    const count = (flag: string, value: string | undefined, other: number): number => {
      const n = Number(value ?? other);
      if (!Number.isInteger(n) || n < 0) throw new Error(`--${flag} must be a whole number, not ${value}`);
      return n;
    };
    const [size, seed] = [count("sample", values.sample, 0), count("seed", values.seed, 1)];
    requireCatalogue();
    if (values.fetch) {
      const got = await fetchSets(ldrawIo(), SETS);
      console.error(`${got.sets} sets with ${got.files} files, ${got.fetched} of them fetched now${got.missing.length > 0 ? `; not there: ${got.missing.join(", ")}` : ""}`);
      if (got.stopped !== null) throw new Error(`the fetching stopped: ${got.stopped}; run it again to go on`);
    }
    const client = values.numbers ? rebrickable(loadSettings(null).rebrickableApiKey) : null;
    const { mined, built } = mine(values.files ?? SETS);
    if (values.write) writeKnowledge(mined);
    const library = await writeParts(mined, built, { client });
    const { files, parts, connected, instances, seats, leftOut, facts, rejected } = mined;
    const classes = Object.fromEntries([...Map.groupBy(instances, (i) => i.class)].sort().map(([k, own]) => [k, own.length]));
    console.log(JSON.stringify({ files, parts, connected, instances: classes, partsInTwoSets: seats.filter((s) => s.sets.length > 1).length, facts: facts.length, rejected, leftOut: leftOut.length, library, ...(size > 0 ? { sample: sample(instances, size, seed) } : {}), written: values.write === true }, null, 1));
    const failed = failures(library);
    for (const why of failed) console.error(why);
    if (failed.length > 0) process.exitCode = 1;
    return;
  }
  if (command === "inventory" && positionals[0] === "rebuild" && positionals.length === 1) {
    const { rebuildInventory } = await import("../engine/src/inventory/rebuild.ts");
    console.log(JSON.stringify(rebuildInventory(workspace().inventoryDir), null, 1));
    return;
  }
  if (command === "inventory" && positionals[0] === "merge" && positionals.length === 2) {
    const { mergeInventory, parseChanges } = await import("../engine/src/inventory/merge.ts");
    const changes = parseChanges(JSON.parse(readFileSync(positionals[1], "utf8")));
    console.log(JSON.stringify(mergeInventory(workspace().inventoryDir, changes), null, 1));
    return;
  }
  if (command === "inventory" && positionals[0] === "identify" && positionals.length > 1) {
    const { identify } = await import("../engine/src/inventory/identify.ts");
    const results = await identify(positionals.slice(1));
    console.log(JSON.stringify(results, null, 1));
    if (results.some((r) => "error" in r)) process.exitCode = 1;
    return;
  }
  if (command === "parts-card" && positionals.length === 0) {
    const { writeBodyCard, writePartsCard } = await import("../engine/src/sketch/card.ts");
    console.log(writePartsCard(values.buy === true));
    if (values.body) console.log(writeBodyCard(values.buy === true));
    return;
  }
  if (command === "render" && positionals.length === 1 && values.out) {
    const { renderTarget } = await import("../engine/src/render/render.ts");
    const started = Date.now();
    const paths = await renderTarget(positionals[0], {
      outDir: values.out, poses: values.pose, focus: values.focus, views: values.views?.split(",").map((v) => v.trim()), distance: values.distance === undefined ? undefined : Number(values.distance), camera: values.camera, bare: values.bare,
    });
    console.log(JSON.stringify({ ms: Date.now() - started, paths }, null, 1));
    return;
  }
  if (command === "render-part" && positionals.length > 0 && values.out) {
    const { catalogPart } = await import("../engine/src/catalog/load.ts");
    const { writePictures } = await import("../engine/src/render/part-picture.ts");
    const { renderSheets } = await import("../engine/src/render/render.ts");
    const started = Date.now();
    const parts = positionals.map(catalogPart);
    const paths = values.connectors ? await renderSheets(parts, { outDir: values.out }) : await writePictures(parts, values.out);
    console.log(JSON.stringify({ ms: Date.now() - started, paths }, null, 1));
    return;
  }
  if (command === "import" && positionals.length === 1 && values.name) {
    const { unmappedLabel, writeImport } = await import("../engine/src/import/import.ts");
    const { dir, imported } = writeImport(positionals[0], { name: values.name, skipUnknown: values["skip-unknown"] === true, sourceUrl: values["source-url"], licence: values.licence });
    console.error(`imported ${imported.model.flat().length} parts, ${imported.model.flatConnections().length} inferred connections into ${dir}`);
    for (const u of imported.skipped) console.error(`left out ${unmappedLabel(u, Infinity)}`);
    for (const a of imported.assumed) console.error(`took ${a.part} for ${a.count} shock absorber${a.count > 1 ? "s" : ""} whose spring the file does not name`);
    await check(values.name);
    return;
  }
  if (command === "check" && positionals.length === 1) {
    const { isCheck } = await import("../engine/src/checks/run.ts");
    if (values.only !== undefined && !isCheck(values.only)) throw new Error(forms);
    const [pose, ...more] = values.pose ?? [];
    if (more.length > 0) throw new Error("check takes one --pose; without it every pose is checked");
    await check(positionals[0], values.only, pose, values.bare);
    return;
  }
  if (command === "compare" && positionals.length === 2 && (values.turn === "body" || values.turn === "frame")) {
    await compare(positionals[0], positionals[1], values.turn);
    return;
  }
  if (command === "viewer" && positionals.length === 1 && values.out) {
    const { writeViewer } = await import("../engine/src/viewer/build.ts");
    const result = await writeViewer(positionals[0], values.out);
    if (result.warning !== null) console.error(result.warning);
    console.log(JSON.stringify(result, null, 1));
    return;
  }
  if (command === "concept" && positionals.length === 1 && values.prompt) {
    const { lackingFamilies, notableParts, writeConcepts } = await import("../engine/src/concept/image.ts");
    const apiKey = loadSettings().openaiApiKey;
    if (!apiKey) throw new Error(`openaiApiKey is not set; ${optionHint("openaiApiKey")}`);
    const { stockLots } = await import("../engine/src/inventory/stock.ts");
    const stock = stockLots();
    const body = values.body === true;
    const { paths, errors } = await writeConcepts({
      dir: join(modelDir(positionals[0]), "concept"), idea: values.prompt, from: values.from,
      notable: notableParts(stock), lacking: lackingFamilies(stock, values.buy === true, body), body, count: values.count ? Number(values.count) : 2, apiKey, fetch,
    });
    console.log(JSON.stringify({ paths }, null, 1));
    for (const e of errors) console.error(e);
    if (errors.length > 0) process.exitCode = 1;
    return;
  }
  if (command === "lookup") {
    const { lookup } = await import("../engine/src/lookup/lookup.ts");
    console.log(await lookup(positionals, { model: values.model }));
    return;
  }
  if (command === "geometry" && positionals[0] === "find" && positionals.length === 1 && values.pattern) {
    const { loadCatalog, usable } = await import("../engine/src/catalog/load.ts");
    const { partLimits } = await import("../engine/src/checks/inventory.ts");
    const { findPattern, findSummary, parsePattern } = await import("../engine/src/geometry/pattern.ts");
    const pattern = parsePattern(values.pattern);
    const matches = findPattern(pattern, [...loadCatalog().values()].filter(usable), partLimits());
    console.log(JSON.stringify({ pattern: pattern.spec, matches }, null, 1));
    console.error(findSummary(pattern, matches));
    return;
  }
  if (command === "share" && positionals.length === 1) {
    const { prepareShare, sendShare } = await import("../engine/src/community/share.ts");
    const say = (line: string): void => console.error(line);
    const sends = ["send", "confirm-text"];
    if (tokens.some((t) => t.kind === "option" && sends.includes(t.name) !== values.send)) throw new Error(forms);
    const result = values.send
      ? await sendShare(positionals[0], { confirmText: values["confirm-text"], fetch, say })
      : await prepareShare(positionals[0], { site: librarySite(values.site), author: values.author, description: values.description, contact: values.contact, note: values.note, appVersion: appVersion(), say });
    console.log(JSON.stringify(result, null, 1));
    return;
  }
  if (command === "play" && positionals.length === 1) {
    const { playCopy } = await import("../engine/src/play/play.ts");
    const names = (list: string | undefined): string[] => (list ?? "").split(",").map((v) => v.trim()).filter((v) => v !== "");
    const things = names(values.things).map((v) => {
      if (!(THINGS as readonly string[]).includes(v)) throw new Error(`${v} is nothing that can stand beside a model: ${THINGS.join(", ")}`);
      return v as Thing;
    });
    const result = await playCopy(positionals[0], { things, touch: names(values.touch), load: values.load ?? null }, { now: new Date(), live: values.live, say: (line) => console.error(line) });
    for (const w of result.warnings) console.error(`personal data? ${w.where}: ${w.kind} "${w.text}"`);
    console.log(JSON.stringify(result, null, 1));
    return;
  }
  if (command === "library" && positionals[0] === "fetch" && positionals.length === 2) {
    const { fetchModel } = await import("../engine/src/community/fetch.ts");
    const result = await fetchModel(positionals[1], { site: librarySite(values.site), as: values.as, appVersion: appVersion(), fetch });
    if (result.versionNote !== null) console.error(result.versionNote);
    console.error(`nothing of ${basename(result.model)} has run; its code is a stranger's and lies there as model.ts.fetched, which no command runs. Once the parent has said that it may run, rename it to model.ts`);
    console.log(JSON.stringify(result, null, 1));
    return;
  }
  if (command === "shortfall" && positionals.length > 0) {
    const { writeShortfall } = await import("../engine/src/shortfall/page.ts");
    const result = await writeShortfall(positionals, { out: values.out, pictures: await pictureSource() });
    if (result.warning !== null) console.error(result.warning);
    console.log(JSON.stringify(result, null, 1));
    return;
  }
  if (command === "order") {
    const given = tokens.flatMap((t) => (t.kind === "option" ? [t.name] : [])).sort().join(" ");
    const result = await order(positionals, given, values);
    if (result === null) throw new Error(forms);
    console.log(JSON.stringify(result, null, 1));
    return;
  }
  if (command === "library" && positionals.length === 0) {
    const { writeLibrary } = await import("../engine/src/viewer/library.ts");
    const result = await writeLibrary(values.out ?? join(workspace().outDir, "library"), await pictureSource());
    for (const w of [...result.warnings, result.inventory.warning]) if (w !== null) console.error(w);
    console.log(JSON.stringify(result, null, 1));
    return;
  }
  if (command === "feedback" && positionals[0] === "draft" && positionals.length === 2) {
    const { writeDraft } = await import("../engine/src/feedback/issue.ts");
    const result = writeDraft({ findingsFile: positionals[1], checkFile: values.check, appVersion: appVersion() });
    for (const w of result.warnings) console.error(`personal data? ${w.kind} "${w.text}"`);
    console.log(JSON.stringify({ ...result, repo: loadSettings().feedbackRepo ?? FEEDBACK_REPO }, null, 1));
    return;
  }
  throw new Error(forms);
}

// Runs the form of order that these options, by name with a blank between them, make up; null for none.
async function order(models: string[], given: string, { country = "", missing = false, title, again = false, ask = "", arrived = "", drop = "" }: { country?: string; missing?: boolean; title?: string; again?: boolean; ask?: string; arrived?: string; drop?: string }): Promise<object | null> {
  const { drawOrder } = await import("../engine/src/order/pictures.ts");
  const shop = { client: { site: writeTarget(undefined).site, fetch }, say: (line: string) => console.error(line), now: () => new Date(), draw: drawOrder };
  const numbered = (n: string): number => {
    if (!/^[1-9]\d*$/.test(n)) throw new Error(`${JSON.stringify(n)} is no number of an order; brickineer order lists them`);
    return Number(n);
  };
  const told = <T extends { error?: string }>(standings: T[]): T[] => {
    for (const { error } of standings) if (error !== undefined) {
      console.error(error);
      process.exitCode = 1;
    }
    return standings;
  };
  if (models.length > 0) {
    if (given === "send" && models.length === 1) return (await import("../engine/src/order/send.ts")).sendOrder(models[0], shop);
    if (!/^(?:again )?country(?: missing)?(?: title)?$/.test(given)) return null;
    const result = await (await import("../engine/src/order/prepare.ts")).prepareOrder(models, { country, missing, title, again }, shop);
    for (const w of result.warnings) console.error(`personal data? ${w.where}: ${w.kind} "${w.text}"`);
    return result;
  }
  if (given === "ask country") return (await import("../engine/src/order/prepare.ts")).askParts(ask, country, shop);
  const { askOrders, decideWithoutShop, dropOrder } = await import("../engine/src/order/states.ts");
  if (/^arrived(?: without-shop)?$/.test(given)) {
    if (given !== "arrived") await decideWithoutShop(numbered(arrived), "paid", shop);
    return (await import("../engine/src/order/arrival.ts")).recordArrival(numbered(arrived));
  }
  if (given === "") return told(await askOrders(shop));
  return /^drop(?: without-shop)?$/.test(given) ? told([await dropOrder(numbered(drop), shop, given !== "drop")])[0] : null;
}

// Rebrickable with its key, or an error that says where the key goes.
function rebrickable(apiKey: string | undefined): Client {
  if (!apiKey) throw new Error(`rebrickableApiKey is not set; ${optionHint("rebrickableApiKey")}`);
  return { apiKey, fetch, sleep: (ms) => new Promise((done) => setTimeout(done, ms)) };
}

// The part pictures of the library, kept in the data folder.
async function pictureSource(): Promise<PictureSource> {
  const { PART_SHEETS } = await import("../engine/src/inventory/pictures.ts");
  return { client: { site: librarySite(undefined), fetch }, dir: PART_SHEETS };
}

// The library site: `--site`, else the settings' librarySite, with the workspace's settings when one is set up, else the default.
function librarySite(site: string | undefined): string {
  const dir = configuredWorkspace();
  return site ?? loadSettings(dir !== null && existsSync(join(dir, WORKSPACE_MARKER)) ? dir : null).librarySite ?? LIBRARY_SITE;
}

allowSlowConnections();
main(process.argv.slice(2)).catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
