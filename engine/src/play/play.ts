// `brickineer play <model>`: refuses a model whose check has an error, writes the files of its playable copy and says what sending them would show. It sends nothing itself.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { currentCheck } from "../checks/run.ts";
import { ModelView } from "../checks/view.ts";
import { screenAuthor, screenText } from "../community/screen.ts";
import type { PersonalData } from "../community/screen.ts";
import { toModelJson } from "../dsl/export.ts";
import type { PartRecord } from "../dsl/export.ts";
import { modelDir, modelName, readJsonObject, workspace } from "../paths.ts";
import { oneLine } from "../source.ts";
import { shownModel } from "../viewer/build.ts";
import { credits, designFiles, MOST_CHARACTERS, quoted, refuseTooLong } from "./files.ts";
import { playMechanism } from "./mechanism.ts";
import type { PlayMechanism } from "./mechanism.ts";
import { linesOf } from "./partdown.ts";
import { sceneTab } from "./scene.ts";
import type { Choice, LeftOut, Slide } from "./scene.ts";

const RECEIVER = "Anthropic, as a private page in your own Claude account (3D Builds)";
const MOST_FILES = 250; // in one call
const PER_TOKEN = 1.4; // characters of a copy's files
const BESIDES = 80_000; // tokens the agent of a call holds beside the files it reads and sends
const SCENE = "try_it.tab.txt";
const LAST = ["main.asm.txt", SCENE]; // the files that name the others
const DESIGN = "design.json";
const ON_PAGE = "project/"; // where a page holds the files of a copy
const WRITTEN = /\.(?:part|asm|tab)\.txt$/; // the kinds of file a copy may lack that the page has; the others there are the page's own

export interface PlayOptions {
  now: Date;
  live?: string; // the file that holds the answer of the artifact tools' `list_files` for the page; none without a page
  say?: (line: string) => void; // told of each build that is checked, or that the stored check is used, before the movements are read, and of each part that is drawn for the first time
  lines?: typeof linesOf; // draws a part
}

export interface PlayResult {
  receiver: string;
  title: string;
  kind: string; // what kind of model it is, from its functions
  parts: number; // of the model
  texts: string[]; // every text of the copy's files, each once
  functions: Slide[];
  still: PlayMechanism["still"];
  leftOut: LeftOut[]; // of the choice, without a clear place or out of reach
  files: number; // that would be sent
  characters: number; // of these files together
  tokens: number; // of all calls together
  calls: (Size & { files: number })[]; // that send them, in this order
  warnings: PersonalData[];
  changed: number; // the files that would be sent and those that would be removed; 0 when the page has this copy
  send: string; // path of the send.json that lists the files of each call, a SendList
}

interface Size {
  characters: number;
  tokens: number; // an agent has to hold to read and send them
}

// One upload, which an agent of its own reads and sends.
interface Call extends Size {
  call: number; // from 1
  of: number; // calls
  files: { as: string; path: string }[]; // `as` on the page, `path` on this computer
  remove: string[];
}

export interface SendList {
  calls: Call[]; // in this order
  choice: Choice;
}

// The hash of each file of a copy that the page has, by its name, read from the answer of `list_files`. An answer that does not say it is refused.
function filesOf(list: string): Map<string, string> {
  const { files } = readJsonObject(list) as { files?: { path?: unknown; sha256?: unknown }[] };
  if (!Array.isArray(files) || files.some((f) => typeof f?.path !== "string")) throw new Error(`${list} is not the answer of list_files with the files of the page, each with its path and sha256`);
  return new Map(files.map((f) => [String(f.path), String(f.sha256)] as const).filter(([path]) => path.startsWith(ON_PAGE)).map(([path, hash]) => [path.slice(ON_PAGE.length), hash]));
}

// When the copy in a folder was first made, null where there is none.
const madeAt = (project: string): string | null =>
  existsSync(join(project, DESIGN)) ? (JSON.parse(readFileSync(join(project, DESIGN), "utf8")) as { createdOnFiles: { at: string } }).createdOnFiles.at : null;

const hashOf = (text: string): string => createHash("sha256").update(text).digest("hex");
const json = (value: unknown): string => `${JSON.stringify(value, null, 1)}\n`;

// What code itself writes into the files' texts: a colour, the name of a file, a body, a part or a joint, what a slider asks of its joint, a figure or its unit.
const CODE = /^(?:#[0-9a-f]{6}|[bp]\w+\.(?:asm|part)|b\d+(?:\.(?:b|p\d+))?|(?:0|(?:to_)?j\d+)(?: [+-] [\d.]+ \* at_j\d+)*|-?[\d.]+(?: (?:g|mm\/s|deg\/s|N|N·m))?|mm|°)$/;

const stringsIn = (value: unknown): string[] => (typeof value === "string" ? [value] : typeof value === "object" && value !== null ? Object.values(value).flatMap(stringsIn) : []);

// Every text of the files, each once, read back from them: the strings and the notes, but for what code writes.
function textsOf(files: Map<string, string>): string[] {
  const all = [...files].flatMap(([file, text]) => (file === SCENE || file.endsWith(".json") ? stringsIn(JSON.parse(text)) : [...text.matchAll(/"([^"]*)"|\/\/ (.*)$/gm)].map((m) => m[1] ?? m[2])));
  return [...new Set(all)].filter((text) => !CODE.test(text));
}

const sum = (values: number[]): number => values.reduce((a, b) => a + b, 0);

// The calls that bring a page from the files it has to these, at most MOST_FILES files and removals and MOST_CHARACTERS in each. The files keep their order, then come those that name others, in one call where they fit into one, then the removals, so that no version of the page names a file it lacks. `project`: the folder of the files.
export function callsOf(project: string, files: Map<string, string>, removed: string[]): Call[] {
  const lengthOf = (names: string[]): number => sum(names.map((f) => files.get(f)!.length));
  const last = [...files.keys()].filter((f) => LAST.includes(f));
  const calls: { files: string[]; remove: string[] }[] = [];
  const add = (own: string[], gone: string[] = []): void => {
    const end = calls.at(-1);
    if (end && sum([end, { files: own, remove: gone }].map((c) => c.files.length + c.remove.length)) <= MOST_FILES && lengthOf([...end.files, ...own]) <= MOST_CHARACTERS) {
      end.files.push(...own);
      end.remove.push(...gone);
    } else calls.push({ files: own, remove: gone });
  };
  for (const f of files.keys()) if (!LAST.includes(f)) add([f]);
  if (lengthOf(last) > MOST_CHARACTERS) for (const f of last) add([f]);
  else if (last.length > 0) add(last);
  for (const f of removed) add([], [f]);
  return calls.map(({ files: own, remove }, i) => {
    const characters = lengthOf(own);
    return { call: i + 1, of: calls.length, characters, tokens: Math.ceil(characters / PER_TOKEN) + BESIDES, files: own.map((f) => ({ as: ON_PAGE + f, path: join(project, f) })), remove: remove.map((f) => ON_PAGE + f) };
  });
}

const COUNTED = /(?:#\d+)?(?:\.\d+)*(?:\[\d+\])?$/; // what the sketch adds to a label its author gave to several parts

// What kind of model it is, in a clause: every function by its name, also one that stands still in the copy, with the label of the part it is on where the author gave one.
export function kindOf(parts: Pick<PartRecord, "part" | "label" | "function">[]): string {
  const named = parts.filter((p) => p.function !== undefined).map(({ part, label = part, function: does }) => {
    const own = label.replace(COUNTED, "");
    return `${quoted(does!)}${own === part ? "" : ` (${oneLine(own)})`}`;
  });
  return `with the functions ${[...new Set(named)].join(", ")}`;
}

// Refuses a model, by its name or folder, whose full check has an error, by its report. Writes the files of its copy, and beside them the list of those that differ from what the page has.
export async function playCopy(target: string, choice: Choice, { now, live, say, lines = linesOf }: PlayOptions): Promise<PlayResult> {
  const has = live === undefined ? new Map<string, string>() : filesOf(live);
  const { reports, short } = await currentCheck(target, (line) => say?.(line));
  if (reports.some((r) => !r.ok)) throw new Error(short);

  const { dir, model, language, title, view: look, poses } = await shownModel(target);
  const view = new ModelView(toModelJson(model));
  say?.(`reading how ${view.json.name} moves`);
  const mechanism = playMechanism(view, language, poses);
  const { text, slides, leftOut } = sceneTab(model, view, mechanism, choice, language, look, poses);

  refuseTooLong(view.json.name, SCENE, text);

  const play = join(workspace().outDir, modelName(modelDir(target)), "play");
  const [project, send] = [join(play, "project"), join(play, "send.json")];
  const at = (live === undefined ? null : madeAt(project)) ?? now.toISOString();
  const credit = credits(dir);
  const files = designFiles(view, mechanism, { title, language, credits: credit, at }, (part, body, colour) => lines(part, body, colour, () => say?.(`drawing ${part.id} ${part.name} for the first time`)));
  files.set(SCENE, text);

  rmSync(project, { recursive: true, force: true });
  mkdirSync(project, { recursive: true });
  for (const [name, own] of files) writeFileSync(join(project, name), own);
  const changed = new Map([...files].filter(([name, own]) => has.get(name) !== hashOf(own)));
  const removed = [...has.keys()].filter((name) => !files.has(name) && WRITTEN.test(name));
  const list: SendList = { calls: callsOf(project, changed, removed), choice };
  writeFileSync(send, json(list));

  const calls = list.calls.map(({ files: own, characters, tokens }) => ({ files: own.length, characters, tokens }));
  return {
    receiver: RECEIVER, title, kind: kindOf(view.json.parts), parts: view.json.parts.length, texts: textsOf(files), functions: slides, still: mechanism.still, leftOut,
    files: changed.size, characters: sum(calls.map((c) => c.characters)), tokens: sum(calls.map((c) => c.tokens)), calls,
    warnings: [...screenText("title", title), ...slides.flatMap(({ name }) => screenText("functions", name)), ...credit.flatMap(screenAuthor)],
    changed: changed.size + removed.length, send,
  };
}
