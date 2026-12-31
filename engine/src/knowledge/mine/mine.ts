// Mines the official set files on this computer, for maintainers: names their mechanisms, counts which connectors of a part the sets use, and turns the values two sets show into facts.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { getPart, partLibrary } from "../../catalog/load.ts";
import { folderSource, Library } from "../../catalog/ldraw.ts";
import { writeWhole } from "../../catalog/geometry-file.ts";
import type { ConnectorType } from "../../catalog/types.ts";
import type { ModelView } from "../../checks/view.ts";
import { mulMat, mulVec, subVec, transpose } from "../../math.ts";
import type { Mat3, Vec3 } from "../../math.ts";
import { DATA, FULL_LDRAW, WORKSPACE_ENV } from "../../paths.ts";
import { kit } from "../../kit.ts";
import { knowledgeFolder } from "../load.ts";
import type { KnowledgeFact, MinedSet } from "../types.ts";
import type { BuildResult } from "../../catalog/build.ts";
import { seatable } from "../../catalog/seen.ts";
import { MINING, miningCatalog } from "./catalog.ts";
import { readIndex } from "./fetch.ts";
import type { SetIndex } from "./fetch.ts";
import { byNumber } from "./order.ts";
import { readSet } from "./read.ts";
import type { LeftOut, ReadSet } from "./read.ts";
import type { Instance, Looks } from "./shapes.ts";

export const SETS = join(DATA, "omr"); // where `fetchSets` puts the files
const PLACES = 100; // a place is written to a hundredth of an LDU
const TURNS = 10_000; // and a rotation to four decimals
const LOOKS_SINCE = 2010; // the first year of the sets whose looks are measured

// An instance with every part's place in the frame of its key part.
export interface PlacedInstance extends Omit<Instance, "parts"> {
  parts: { part: string; position: Vec3; rotation: Mat3 }[];
}

// How the sets use one part.
export interface Seats {
  part: string;
  sets: string[]; // that use it
  colours: [code: number, sets: number][]; // as in Seen
  connectors: { type: ConnectorType; mid: Vec3; sets: string[] }[]; // each that can mate, with the sets that seat another part on it
}

export interface Mined {
  files: number; // read, at least in part
  of: number; // sets those are from
  parts: number;
  connected: number; // parts with a connection
  instances: PlacedInstance[];
  seats: Seats[];
  leftOut: { set: string; file: string; left: LeftOut[] }[];
  facts: KnowledgeFact[];
  rejected: string[]; // ids the maintainer refused
  sets: MinedSet[] | null; // null: the files have no index
}

const rounded = <T extends number[]>(v: T, to: number): T => v.map((x) => Math.round(x * to) / to + 0) as T;

function placed(i: Instance, view: ModelView): PlacedInstance {
  const key = view.part(i.key);
  const back = transpose(key.rotation);
  return { ...i, parts: i.parts.map((id) => {
    const p = view.part(id);
    return { part: p.part, position: rounded(mulVec(back, subVec(p.position, key.position)), PLACES), rotation: rounded(mulMat(back, p.rotation), TURNS) };
  }) };
}

// The sets that use each part, by its colour too, and those that seat another part on each of its connectors.
class SeatCount {
  readonly #sets = new Map<string, Set<string>>(); // by part
  readonly #colours = new Map<string, Map<number, Set<string>>>(); // by part, then by plain colour
  readonly #seated = new Map<string, Set<string>>(); // by part and connector name

  add(set: string, view: ModelView): void {
    const note = (map: Map<string, Set<string>>, key: string): void => void map.set(key, (map.get(key) ?? new Set()).add(set));
    for (const p of view.json.parts) {
      note(this.#sets, p.part);
      const own = this.#colours.get(p.part) ?? new Map<number, Set<string>>();
      const colour = kit().looks.colours.plainColour(p.color);
      this.#colours.set(p.part, own.set(colour, (own.get(colour) ?? new Set()).add(set)));
    }
    for (const c of view.connections) if (c.relation === "mate") for (const e of [c.a, c.b]) note(this.#seated, `${view.part(e.part).part}|${e.connector}`);
  }

  list(): Seats[] {
    return [...this.#sets].sort(([a], [b]) => (a < b ? -1 : 1)).map(([part, sets]) => ({
      part, sets: [...sets].sort(byNumber),
      colours: [...this.#colours.get(part)!].map(([code, own]): [number, number] => [code, own.size]).sort((a, b) => b[1] - a[1] || a[0] - b[0]),
      connectors: getPart(part).connectors.filter(seatable).map((c) => ({ type: c.type, mid: c.mid, sets: [...(this.#seated.get(`${part}|${c.name}`) ?? [])].sort(byNumber) })),
    }));
  }
}

// The set files of a folder: those its index names, else every .mpd file in it.
export function filesIn(dir: string): { index: SetIndex | null; files: string[] } {
  if (!existsSync(dir)) throw new Error(`${dir} is not there; knowledge mine --fetch gets the sets`);
  const index = readIndex(dir);
  const files = index ? index.sets.flatMap((s) => s.files.map((f) => f.file)) : readdirSync(dir).filter((f) => f.endsWith(".mpd"));
  return { index, files: files.sort(byNumber).map((f) => join(dir, f)) };
}

// The ids a maintainer refused, each with a reason.
function rejectedIn(knowledge: string): Set<string> {
  const file = join(knowledge, "rejected.json");
  const list = JSON.parse(readFileSync(file, "utf8")) as { id?: unknown; why?: unknown }[];
  for (const [i, { id, why }] of list.entries()) if (typeof id !== "string" || typeof why !== "string" || why.trim() === "") throw new Error(`${file}[${i}]: needs an id and why it is refused`);
  return new Set(list.map((r) => r.id as string));
}

// An author's name without the e-mail or web address that stands in brackets behind some.
const withoutAddress = (author: string): string => author.replace(/\s*[[(<]*[\w.+-]+@[\w.-]*\w[\])>]*|\s*[(<](?:https?:\/\/)?(?:[\w-]+\.)+[a-z]{2,}[^\s)>]*[)>]/gi, "").trim();

const PROGRAM = "LDCad"; // the program that some files name as their author
const USERS: Record<string, string> = { "Allard van Efferen": "aefferen" }; // the LDraw user name of an author whose files give the real name alone

// An author as the credits name one, or none where a line names nobody.
function authorOf(line: string): string[] {
  const name = withoutAddress(line);
  return name === "" || name === PROGRAM ? [] : [name in USERS ? `${name} [${USERS[name]}]` : name];
}

// The sets something was read of, with every author the set's page or the file names.
const minedSets = (index: SetIndex, read: ReadSet[], dir: string): MinedSet[] => index.sets.flatMap(({ set, name, year, files }): MinedSet[] => {
  const used = files.flatMap((f) => {
    const own = read.find((r) => r.read !== null && r.file === join(dir, f.file));
    return own ? [{ url: f.url, authors: [...new Set([own.author ?? "", ...f.authors].flatMap(authorOf))], licence: own.licence! }] : [];
  });
  return used.length > 0 ? [{ set, name, year, files: used }] : [];
}).sort((a, b) => byNumber(a.set, b.set));

// Reads the set files of `dir` with the active workspace's catalog. The looks are those of each set's main file, which is named by the set's number alone, drawn from `library`; the year of a set is in the index.
export function mineSets(dir: string, knowledge = knowledgeFolder(), library = partLibrary()): Mined {
  const { sceneOf, instancesOf, factsOf, seenParts, sharesOf, panelsHeld, panelPairs, looksOf } = kit().mining;
  const { index, files } = filesIn(dir);
  const rejected = rejectedIn(knowledge);
  const read: ReadSet[] = [];
  const [plain, instances]: [Instance[], PlacedInstance[]] = [[], []];
  const seats = new SeatCount();
  const recent = new Set(index?.sets.filter((s) => s.year >= LOOKS_SINCE).map((s) => s.set));
  const looks: Looks[] = [];
  let [parts, connected] = [0, 0];
  for (const file of files) {
    const own = readSet(file);
    if (own.read) {
      const { doc, view, net } = own.read;
      const found = instancesOf(own.set, sceneOf(view, net));
      plain.push(...found);
      instances.push(...found.map((i) => placed(i, view)));
      seats.add(own.set, view);
      const joined = new Set(view.connections.flatMap((c) => [view.part(c.a.part).record, view.part(c.b.part).record]));
      parts += view.json.parts.length;
      connected += joined.size;
      if (recent.has(own.set) && basename(file, ".mpd") === own.set) looks.push({ set: own.set, shares: sharesOf(seenParts(doc, library)), held: panelsHeld(view), pairs: panelPairs(view) });
    }
    read.push(own);
  }
  const facts = [...factsOf(plain), ...looksOf(looks)].sort((a, b) => (a.id < b.id ? -1 : 1));
  return {
    files: read.filter((r) => r.read !== null).length, of: new Set(read.filter((r) => r.read !== null).map((r) => r.set)).size, parts, connected, instances, seats: seats.list(), leftOut: read.filter((r) => r.left.length > 0).map(({ set, file, left }) => ({ set, file: file.slice(dir.length + 1), left })),
    facts: facts.filter((f) => !rejected.has(f.id)), rejected: facts.filter((f) => rejected.has(f.id)).map((f) => f.id), sets: index && minedSets(index, read, dir),
  };
}

// One record a line, so that a difference shows fact by fact.
export const lines = (list: readonly unknown[]): string => (list.length === 0 ? "[]" : `[\n${list.map((x) => JSON.stringify(x)).join(",\n")}\n]`);

// Writes what was mined for the next steps into `dir`.
export function writeMined(mined: Mined, dir = MINING): void {
  for (const [name, list] of [["instances.json", mined.instances], ["seats.json", mined.seats], ["left-out.json", mined.leftOut]] as const) writeWhole(join(dir, name), `${lines(list)}\n`);
}

// Writes the facts and the sets they come from into the kit's knowledge. The files must have an index, which names the sets.
export function writeKnowledge(mined: Mined, knowledge = knowledgeFolder()): void {
  if (mined.sets === null) throw new Error("--write needs the index of the fetched sets, which names each set and its authors; run knowledge mine --fetch");
  writeWhole(join(knowledge, "mined-sets.json"), `${lines(mined.sets)}\n`);
  writeWhole(join(knowledge, "mined.json"), `${lines(mined.facts)}\n`);
}

// Numbers from 0 to 1, the same for the same seed.
function draws(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

// `count` instances drawn at random, in the order they were found. Two of every class that has two are among them, also where that makes more.
export function sample(instances: PlacedInstance[], count: number, seed: number): PlacedInstance[] {
  const next = draws(seed);
  const order = instances.map((i) => ({ i, at: next() })).sort((a, b) => a.at - b.at).map((x) => x.i);
  const first = [...Map.groupBy(order, (i) => i.class).values()].flatMap((own) => (own.length > 1 ? own.slice(0, 2) : []));
  const drawn = new Set(first);
  for (const i of order) if (drawn.size < count) drawn.add(i);
  return instances.filter((i) => drawn.has(i));
}

// Builds the miner's catalog of the files of `dir` in its own workspace folder, reads the files with it and writes what it found beside that folder.
export function mine(dir: string): { mined: Mined; built: BuildResult } {
  const ws = join(MINING, "ws");
  const built = miningCatalog(filesIn(dir).files, ws);
  process.env[WORKSPACE_ENV] = ws;
  const mined = mineSets(dir, knowledgeFolder(), new Library(folderSource(FULL_LDRAW)));
  writeMined(mined);
  return { mined, built };
}
