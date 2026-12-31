// The line between the engine and a kit: what the engine's code leads to, what it asks for while it loads, what of LEGO it names, and what each folder of the kit says of itself.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, globSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { SyntaxKind } from "typescript/unstable/ast";
import type { Node } from "typescript/unstable/ast";
import * as is from "typescript/unstable/ast/is";
import { API } from "typescript/unstable/sync";
import type { Checker, Type } from "typescript/unstable/sync";
import { loadCatalog } from "../engine/src/catalog/load.ts";
import { kit } from "../engine/src/kit.ts";
import { APP } from "../engine/src/paths.ts";

const MODULES = globSync("engine/src/**/*.ts", { cwd: APP }).map((file) => file.replaceAll("\\", "/")).sort();
const SCRIPTS = globSync("engine/src/**/*.js", { cwd: APP }).map((file) => file.replaceAll("\\", "/")).sort(); // no part of the TypeScript program, so they are read as text
const CONFIG = join(APP, "tsconfig.engine.json");
const KIT_FILE = /^(?:\.{0,2}\/)*(?:kit|test-kit|entry)(?:\/|$)|^@brickineer\/(?:kit|test-kit)\b/; // a path or a package that leads to one

type Finding = [file: string, found: string];
const sorted = (list: Finding[]): string[] => list.map(([file, found]) => `${file}: ${found}`).sort();

// What `find` gives for each node of each module of the engine, or of those `within` names. The names of the modules it imports are left out.
function inEngine(find: (node: Node, parent: Node, checker: Checker) => string[], within = /^/): Finding[] {
  const api = new API({ cwd: APP });
  try {
    const { program, checker } = api.updateSnapshot({ openProjects: [CONFIG] }).getProjects()[0];
    const found: Finding[] = [];
    for (const file of MODULES.filter((file) => within.test(file))) {
      const source = program.getSourceFile(join(APP, file));
      assert.ok(source, `${file} is not in tsconfig.engine.json`);
      const walk = (node: Node, parent: Node): void => {
        if (is.isImportDeclaration(node) || is.isImportTypeNode(node) || (is.isExportDeclaration(node) && node.moduleSpecifier)) return;
        for (const text of find(node, parent, checker)) found.push([file, text]);
        node.forEachChild((child) => walk(child, node));
      };
      source.forEachChild((node) => walk(node, source));
    }
    return found;
  } finally {
    api.close();
  }
}

// Every import() of the engine whose argument is no text: the one place that loads the file of a model.
const LOADERS: Finding[] = [["engine/src/checks/run.ts", "pathToFileURL(file).href"]];

test("the engine reads no file of a kit", () => {
  const listed = spawnSync(process.execPath, [join(APP, "node_modules/typescript/bin/tsc"), "-p", CONFIG, "--listFilesOnly"], { encoding: "utf8" });
  assert.equal(listed.status, 0, listed.stdout + listed.stderr);
  const files = listed.stdout.trim().split("\n").map((file) => relative(APP, file).replaceAll("\\", "/"));
  assert.deepEqual(MODULES.filter((file) => !files.includes(file)), [], "modules of the engine that the list leaves out");
  assert.deepEqual(files.filter((file) => /^(?:\.\.\/)*(?:kit|test-kit|entry)\//.test(file)), [], "files of a kit or the entry that the engine's code leads to");

  const built = inEngine((node) => {
    if (!is.isCallExpression(node) || node.expression.kind !== SyntaxKind.ImportKeyword) return [];
    const [name] = node.arguments;
    return is.isStringLiteral(name) || is.isNoSubstitutionTemplateLiteral(name) ? [] : [name.getText()];
  });
  assert.deepEqual(sorted(built), sorted(LOADERS), "import() of a name put together at run time");

  assert.ok(SCRIPTS.length > 0);
  const imported = SCRIPTS.flatMap((file) => [...readFileSync(join(APP, file), "utf8").matchAll(/\b(?:from|import)\s*\(?\s*(["'`])(.*?)\1/g)].map(([, , name]): Finding => [file, name]));
  assert.ok(imported.length > 0, "the scripts import something");
  assert.deepEqual(sorted(imported.filter(([, name]) => KIT_FILE.test(name))), [], "imports of a script that lead to a kit or the entry");
});

test("no module of the engine asks for the kit while it loads", () => {
  const urls = MODULES.filter((file) => !file.startsWith("engine/src/viewer/app/")).map((file) => pathToFileURL(join(APP, file)).href);
  const load = `const failed = []; for (const url of ${JSON.stringify(urls)}) await import(url).catch((e) => failed.push(url + ": " + e.message)); console.log(JSON.stringify(failed)); process.exit(0);`;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", load], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), []);
});

const PART_NAME = /\b(?:technic|power functions|powered up|liftarm)\b/i;
const RULE = /\b(?:brick|plate|beam|axle|bush|pin|gear|worm|wheel|tyre|pulley|panel|tile|slope|motor|battery|tread|friction|connector|pattern)s?\b/i;
const NUMBERED_FILE = /(?<![a-z0-9])[a-z]?\d{3,}[^\s"/]*\.dat\b/i;
const OWN_COLOURS = [16, 24]; // LDraw's: the colour of the referencing line, and that of its edges

// The numbers an expression may give as they are written.
function numbersOf(node: Node): number[] {
  if (is.isNumericLiteral(node)) return [Number(node.text)];
  if (is.isParenthesizedExpression(node) || is.isAsExpression(node) || is.isSatisfiesExpression(node)) return numbersOf(node.expression);
  if (is.isConditionalExpression(node)) return [...numbersOf(node.whenTrue), ...numbersOf(node.whenFalse)];
  if (is.isBinaryExpression(node) && [SyntaxKind.QuestionQuestionToken, SyntaxKind.BarBarToken].includes(node.operatorToken.kind)) return [...numbersOf(node.left), ...numbersOf(node.right)];
  if (is.isArrayLiteralExpression(node)) return node.elements.flatMap(numbersOf);
  return [];
}

// A colour's number given to a name: a constant, a field, a default or an assignment.
function coloursIn(node: Node): string[] {
  const [name, value] =
    is.isVariableDeclaration(node) || is.isPropertyAssignment(node) || is.isParameterDeclaration(node) || is.isBindingElement(node) || is.isPropertyDeclaration(node) ? [node.name, node.initializer]
    : is.isBinaryExpression(node) && node.operatorToken.kind === SyntaxKind.EqualsToken ? [node.left, node.right]
    : [undefined, undefined];
  if (!name || !value || !/colou?r/i.test(name.getText())) return [];
  return numbersOf(value).filter((n) => !OWN_COLOURS.includes(n)).map((n) => `colour ${name.getText()} = ${n}`);
}

const COMPARES = new Set(["includes", "startsWith", "endsWith", "indexOf", "lastIndexOf", "search", "match", "split", "replace", "replaceAll", "localeCompare"]);
const EQUALS = [SyntaxKind.EqualsEqualsEqualsToken, SyntaxKind.ExclamationEqualsEqualsToken, SyntaxKind.EqualsEqualsToken, SyntaxKind.ExclamationEqualsToken];

// What a node compares: a value and what it is held against.
function compared(node: Node, parent: Node): [Node, Node][] {
  if (is.isBinaryExpression(node) && EQUALS.includes(node.operatorToken.kind)) return [[node.left, node.right], [node.right, node.left]];
  if (is.isCaseClause(node) && is.isSwitchStatement(parent.parent)) return [[parent.parent.expression, node.expression]];
  if (!is.isCallExpression(node) || !is.isPropertyAccessExpression(node.expression) || !COMPARES.has(node.expression.name.text) || node.arguments.length === 0) return [];
  const [of, [by]] = [node.expression.expression, node.arguments];
  return is.isArrayLiteralExpression(of) ? of.elements.map((element): [Node, Node] => [by, element]) : [[of, by]];
}

// The texts a type is made of, none for one that takes any text.
const textsOf = (type: Type | undefined): string[] => (type?.isUnionType() ? type.getTypes().flatMap(textsOf) : type?.isStringLiteralType() ? [type.value] : []);

// The texts with a word of RULE or PART_NAME that a value which may be any text is compared with. A value of a few texts of the engine's own, such as a connector's type, is no name.
const comparedIn = (node: Node, parent: Node, checker: Checker): string[] => compared(node, parent).flatMap(([value, by]) => {
  const said = textsOf(checker.getTypeAtLocation(by)).filter((text) => RULE.test(text) || PART_NAME.test(text));
  const own = said.length > 0 ? checker.getTypeAtLocation(value) : undefined;
  return own && checker.isTypeAssignableTo(checker.getStringType(), own) ? said.map((text) => `rule "${text}"`) : [];
});

// The numbers of the parts of the catalog and of those the kit says something of.
const numbers = (): Set<string> => new Set([...loadCatalog().keys(), ...Object.keys(kit().parts.behaviour)]);

// What of LEGO the engine names: a part's number, an LDraw file with a number for a name, a part's name, a rule on a name and a colour's number.
function legoInEngine(): Finding[] {
  const known = numbers();
  return inEngine((node, parent, checker) => {
    const rule = is.isRegularExpressionLiteral(node);
    const key = is.isPropertyAssignment(parent) && parent.name === node && (is.isIdentifier(node) || is.isNumericLiteral(node)); // written without quotes
    if (!rule && !key && !is.isStringLiteral(node) && !is.isTemplateLiteralLikeNode(node)) return [...coloursIn(node), ...comparedIn(node, parent, checker)];
    const text = rule ? node.text.replace(/\\[a-z]/gi, " ") : node.text; // an escape's letter belongs to no word
    const found = text.split(/[^a-z0-9]+/i).filter((word) => known.has(word)).map((id) => `part ${id}`);
    if (NUMBERED_FILE.test(node.text)) found.push(`file ${node.text}`);
    if (rule && (PART_NAME.test(text) || RULE.test(text))) found.push(`rule ${node.text}`);
    if (!rule && !key) found.push(...text.split(/[\n<>"]/).filter((s) => PART_NAME.test(s)).map((s) => `name ${s}`));
    return found;
  });
}

// What the engine may name of it: the building system's primitives in LDraw, and the theme and a page of LDraw's list of models.
const ALLOWED: Finding[] = [
  ["engine/src/catalog/geometry.ts", String.raw`rule /^axle\.dat$/`],
  ["engine/src/knowledge/mine/fetch.ts", String.raw`rule /^Technic\b/`],
  ["engine/src/knowledge/mine/fetch.ts", String.raw`rule /wire:key="model-tile-\d+">([\s\S]*?)<img[^>]*?src="(https:\/\/library\.ldraw\.org\/media\/omr_models\/\d+\/[^"?]+)\.png/g`],
];

test("the engine names no LEGO part, part name or colour", () => {
  assert.deepEqual(sorted(legoInEngine()), sorted(ALLOWED));
  const inScripts = SCRIPTS.flatMap((file) => readFileSync(join(APP, file), "utf8").split("\n").flatMap((line) => [...line.split(/[^a-z0-9]+/i).filter((word) => numbers().has(word)).map((id) => `part ${id}`), ...(PART_NAME.test(line) || NUMBERED_FILE.test(line) ? [`name ${line.trim()}`] : [])].map((found): Finding => [file, found])));
  assert.deepEqual(sorted(inScripts), []);
});

const MOTION = /\b(?:gear|spur|bevel|crown|worm|pinion|rack|chain|screw|ring|dog|catch(?:es)?|shifter|clutch(?:es)?|differential|cam|stepper|knob|ratchet|pawl|belt|pneumatic|cylinder|valve|pump|hose)s?\b/i;
const FOLLOWS = /^engine\/src\/(?:checks|sketch|lookup)\//;

// The texts of the engine's checks, sketch and look-ups with the name of a kind of motion or of what belongs to one, each once.
function motionInEngine(): Finding[] {
  const found = inEngine((node) => (is.isStringLiteral(node) || is.isTemplateLiteralLikeNode(node) || is.isRegularExpressionLiteral(node)) && MOTION.test(node.text) ? [node.text.trim()] : [], FOLLOWS);
  return [...new Map(found.map((one) => [one.join(": "), one])).values()];
}

// What these may say of it. Words that hold for any kit: a gear, whatever its teeth, and the clutch that slips first; the sketch's own calls and what they say of the parts they lay; the two sides of a differential, which the solver parts; an engine's piston, whose two ends the reader of drawings tells; and the id of a fact.
const SAID: Finding[] = [
  ["engine/src/checks/loads.ts", "clutch-"],
  ["engine/src/checks/loads.ts", "reduce nearer to the load, or set a slip gear"],
  ["engine/src/checks/mechanism/network.ts", "the piston's hold in its cylinder"],
  ["engine/src/checks/mechanism/solver.ts", "differential"],
  ["engine/src/checks/mechanism/sweep.ts", "clutch slips"],
  ["engine/src/checks/mechanism/sweep.ts", "with its clutch"],
  ["engine/src/checks/motion.ts", "Mesh the gear, add a load, or lock it with an axle hole."],
  ["engine/src/checks/motion.ts", "Mount each gear on an axle in a round hole, take one mesh out of the loop, or let two actuators run the same way."],
  ["engine/src/checks/motion.ts", "Move the gear along its axle or away from that part, clear of it through its whole turn."],
  ["engine/src/checks/motion.ts", "Pose what it moves within its reach, or gear it so that all its places lie within 180 degrees."],
  ["engine/src/checks/motion.ts", "clutch-stop"],
  ["engine/src/checks/motion.ts", "differential"],
  ["engine/src/checks/motion.ts", "motor(s) turn only shafts and gears, a train that ends before its load:"],
  ["engine/src/checks/motion.ts", "slip clutch"],
  ["engine/src/checks/motion.ts", "the two sides of a differential turn apart"],
  ["engine/src/checks/structure.ts", "Add a bearing on the other side of the gear."],
  ["engine/src/checks/structure.ts", "gear"],
  ["engine/src/checks/structure.ts", "gear-mount"],
  ["engine/src/checks/treads.ts", "Give it to `chain` as one of the two gears the chain runs round."],
  ["engine/src/checks/treads.ts", "Lay the chain round its two gears where they stand with `chain`."],
  ["engine/src/sketch/card.ts", "Gears and sprockets: `on`. The bore along the axis, other holes round it"],
  ["engine/src/sketch/card.ts", "Links: `chain` lays"],
  ["engine/src/sketch/loops.ts", "Give both gears the same axis."],
  ["engine/src/sketch/loops.ts", "Give the gears two axles side by side."],
  ["engine/src/sketch/loops.ts", "Leave links out, or move a gear."],
  ["engine/src/sketch/loops.ts", "Move a gear until both are whole, the nearest being"],
  ["engine/src/sketch/loops.ts", "Move the gears apart."],
  ["engine/src/sketch/loops.ts", "Put both gears in one plane."],
  ["engine/src/sketch/loops.ts", "Use gears that take a chain:"],
  ["engine/src/sketch/loops.ts", "the straight runs of the chain are"],
  ["engine/src/sketch/loops.ts", "has no notches for a chain"],
  ["engine/src/sketch/loops.ts", "its gears are not parallel"],
  ["engine/src/sketch/loops.ts", "its gears give a loop of"],
  ["engine/src/sketch/loops.ts", "its gears leave no straight run between them"],
  ["engine/src/sketch/loops.ts", "its gears lie"],
  ["engine/src/sketch/loops.ts", "its gears stand on one axis"],
  ["engine/src/sketch/loops.ts", "studs, or turn a gear by a tooth. Between equal gears the distance is a multiple of"],
  ["engine/src/sketch/sketch.ts", "chain"],
];

test("the engine's checks, sketch and look-ups name no kind of motion", () => {
  assert.deepEqual(sorted(motionInEngine()), sorted(SAID));
});

test("each folder of the kit says what it holds", () => {
  const folders = readdirSync(join(APP, "kit"), { withFileTypes: true }).filter((entry) => entry.isDirectory() && entry.name !== "test").map((entry) => `kit/${entry.name}`);
  assert.deepEqual(["kit", ...folders].filter((folder) => !existsSync(join(APP, folder, "README.md"))), [], "folders without a README.md");
  for (const folder of folders) {
    const lines = readFileSync(join(APP, folder, "README.md"), "utf8").split(/\r?\n/);
    assert.deepEqual(["## What it holds", "## What does not belong here", "## A new entry and its test"].filter((heading) => !lines.includes(heading)), [], `headings that ${folder}/README.md lacks`);
  }
});
