// What a designer's turn changed of a model that it may not: the body designer's of the frame, the mechanism designer's of the covers and of what the mechanisms do.
import { getPart } from "../catalog/load.ts";
import { toModelJson } from "../dsl/export.ts";
import type { ModelJson, PartRecord } from "../dsl/export.ts";
import { faultText } from "../dsl/finished.ts";
import { connectorOf } from "../dsl/model.ts";
import type { Model } from "../dsl/model.ts";
import { worldPoint } from "../dsl/placement.ts";
import { IDENTITY, mulVec } from "../math.ts";
import { underside } from "../sketch/orient.ts";
import { unitLdu } from "../sketch/units.ts";
import { wayText } from "./drives.ts";
import type { Does } from "./drives.ts";
import { isPlainShaft } from "./mechanism/network.ts";
import { isAxleConnector, isBare } from "./mechanism/sweep.ts";
import { checkMotion } from "./motion.ts";
import type { MotionReport, Train } from "./motion.ts";
import { dataOf, studsText } from "./report.ts";
import type { Finding } from "./report.ts";
import { bareOf, runChecks } from "./run.ts";
import { ModelView } from "./view.ts";

export type Turn = "body" | "frame"; // whose turn it was: the body designer's or the mechanism designer's

export interface Built {
  pose: string | null; // null: the default build
  whole: Model;
}

const PLACE = 0.05; // LDU and
const TURNED = 1e-3; // of an entry of its turn, within which a part stands where it stood
const NAMED = 6; // things a line of a difference names
const LISTED = 20; // parts of the frame a line of a frame turn names

const near = (a: number[], b: number[], by: number): boolean => a.every((v, i) => Math.abs(v - b[i]) <= by);
const round = (n: number, places = 0): number => Math.round(n * 10 ** places + 1e-3) / 10 ** places || 0; // a half goes up, also one a hair below
const few = (all: string[], most = NAMED): string => `${all.slice(0, most).join("; ")}${all.length > most ? ` and ${all.length - most} more` : ""}`;
const nameOf = (p: PartRecord): string => `${p.label ?? p.id}${p.line === undefined ? "" : `:${p.line}`} (${p.part})`;
const placeOf = (p: PartRecord): string => `${nameOf(p)} at ${studsText(p.position)}`;

// A record as text, equal where its numbers are to a thousandth.
const textOf = (record: unknown): string => JSON.stringify(record, (_, v: unknown) => (typeof v === "number" ? round(v, 3) : v));

interface Matched {
  pairs: [PartRecord, PartRecord][];
  gone: PartRecord[]; // of the first list
  fresh: PartRecord[]; // of the second
}

// The parts of two lists that are one: of one number, at one place, turned alike, whatever their ids.
function match(before: PartRecord[], after: PartRecord[]): Matched {
  const left = Map.groupBy(after, (p) => p.part);
  const out: Matched = { pairs: [], gone: [], fresh: [] };
  for (const p of before) {
    const list = left.get(p.part) ?? [];
    const i = list.findIndex((q) => near(p.position, q.position, PLACE) && near(p.rotation, q.rotation, TURNED));
    if (i < 0) out.gone.push(p);
    else out.pairs.push([p, ...list.splice(i, 1)] as [PartRecord, PartRecord]);
  }
  out.fresh = [...left.values()].flat();
  return out;
}

const partsOf = (json: ModelJson, covers: boolean): PartRecord[] => json.parts.filter((p) => (p.cover === true) === covers);
const painted = ({ pairs }: Matched): PartRecord[] => pairs.flatMap(([p, q]) => (p.color === q.color && p.own === q.own ? [] : [q]));
const lineOf = (what: string, parts: PartRecord[]): string[] => (parts.length === 0 ? [] : [`${what} (${parts.length}): ${few(parts.map(placeOf))}`]);

// What of one list the other lacks, by its text.
function lacking<T>(of: T[], among: T[]): T[] {
  const left = among.map(textOf);
  return of.filter((x) => {
    const i = left.indexOf(textOf(x));
    if (i >= 0) left.splice(i, 1);
    return i < 0;
  });
}

// What a part whose number the sketch chose was asked for, as texts that are equal whichever part it chose: a piece of a layer the cells it fills, a strut its two ends and its holes' axis, each with the kind of part, the label without its numbers, the colour and what is stated of it. None for any other part.
function asked(p: PartRecord): string[] {
  if (p.chosen === undefined) return [];
  const part = getPart(p.part);
  const label = p.label?.replace(/#\d+/, "").replace(/\[\d+\]$/, "");
  const said = [part.name.replace(/ \d.*$/, ""), label, p.color, p.own, p.stop, p.function, p.works && [p.works.as, p.works.free]];
  if (p.chosen === "layer") return underside(part, IDENTITY).map((v) => textOf([...said, worldPoint(p, v)]));
  const [from, to] = p.chosen.map((name) => connectorOf(part, name));
  return [textOf([...said, worldPoint(p, from.mid), worldPoint(p, to.mid), mulVec(p.rotation, from.axis).map(Math.abs)])];
}

interface Rechosen extends Matched {
  anew: [before: PartRecord[], after: PartRecord[]]; // the parts chosen anew that are asked for the same
}

// The parts of two lists that are one, those chosen anew apart from the gone and the new ones.
function matchAsked(before: PartRecord[], after: PartRecord[]): Rechosen {
  const { pairs, gone, fresh } = match(before, after);
  const [was, is] = [gone, fresh].map((parts) => parts.flatMap(asked));
  const apart = new Set([...lacking(was, is), ...lacking(is, was)]);
  const same = (p: PartRecord): boolean => p.chosen !== undefined && !asked(p).some((x) => apart.has(x));
  const but = (parts: PartRecord[]): PartRecord[] => parts.filter((p) => !same(p));
  return { pairs, gone: but(gone), fresh: but(fresh), anew: [gone.filter(same), fresh.filter(same)] };
}

// Where a part stands, a strut of a cover by its ends.
function standsAt(json: ModelJson): (id: string) => unknown {
  const byId = new Map(json.parts.map((p) => [p.id, p]));
  return (id) => {
    const p = byId.get(id)!;
    return p.cover && Array.isArray(p.chosen) ? asked(p) : [p.part, p.position];
  };
}

// The strings of the frame or of the covers, each as text, by where it runs, starts and ends, and of one of a part by that part and its colour's being its own.
function stringsOf(json: ModelJson, covers: boolean): string[] {
  const at = standsAt(json);
  return json.strands.filter((s) => (s.cover === true) === covers).map((s) => textOf([s.points, s.color, s.start && [at(s.start.part), s.start.connector], s.to === null ? null : at(s.to), s.part, s.crossed, s.own, s.ends?.map((e) => [at(e.part), e.connector])]));
}

function stringLines(what: string, before: ModelJson, after: ModelJson, covers: boolean): string[] {
  const [x, y] = [stringsOf(before, covers), stringsOf(after, covers)];
  const n = Math.max(lacking(x, y).length, lacking(y, x).length);
  return n === 0 ? [] : [`${what} gone, new, run otherwise or in another colour (${n})`];
}

// What a part states of its own that its place does not show: its extension, its bend, its end stop, what it drives, and that it does something to a part, slides along one or hangs from one, of a part of the frame also which.
function statementsOf(json: ModelJson): (p: PartRecord) => string {
  const at = standsAt(json);
  const links = Map.groupBy(json.connections.filter((c) => c.relation !== "mate"), (c) => c.a.part);
  return (p) => textOf([p.extension, p.bend, p.stop, p.function, p.works && [p.works.as, p.cover ? null : at(p.works.on), p.works.free], (links.get(p.id) ?? []).map((c) => [c.relation, p.cover ? null : at(c.b.part), c.slide, c.grams])]);
}

const restated = (before: ModelJson, after: ModelJson, { pairs }: Matched): PartRecord[] => {
  const [was, is] = [statementsOf(before), statementsOf(after)];
  return pairs.flatMap(([p, q]) => (was(p) === is(q) ? [] : [q]));
};

// What of the frame differs between two builds of one pose.
function frameLines(before: ModelJson, after: ModelJson): string[] {
  const found = match(partsOf(before, false), partsOf(after, false));
  return [
    ...lineOf("frame parts gone, moved or turned", found.gone),
    ...lineOf("frame parts new, moved or turned", found.fresh),
    ...lineOf("frame parts in another colour or role", painted(found)),
    ...lineOf("frame parts with another extension, bend, end stop, function, role or guide", restated(before, after, found)),
    ...stringLines("strings of the frame", before, after, false),
  ];
}

// What of the covers differs, the parts of the frame that are covers now where they stood, and the covers' pieces and struts chosen anew.
function coverLines(before: ModelJson, after: ModelJson): { lines: string[]; marked: Set<PartRecord>; anew: PartRecord[] } {
  const found = matchAsked(partsOf(before, true), partsOf(after, true));
  const { pairs, fresh, anew: [framed] } = matchAsked(partsOf(before, false), found.fresh);
  return {
    lines: [
      ...lineOf("covers gone, moved or turned", found.gone),
      ...lineOf("covers new, moved or turned", fresh),
      ...lineOf("covers in another colour or role", painted(found)),
      ...lineOf("covers with another extension, bend, end stop, function, role or guide", restated(before, after, found)),
      ...stringLines("strings of the covers", before, after, true),
    ],
    marked: new Set([...pairs.map(([p]) => p), ...framed]),
    anew: found.anew[1],
  };
}

type Drive = Train & Does;
type Told = Record<string, string>; // by what it tells

// What a drive does, without a word on a part. `counts`: whether what it moves tells, by a part of it.
function toldOf(t: Drive, { loads }: MotionReport, counts: (id: string) => boolean = () => true): Told {
  const length = (ldu: number): string => `${round(ldu / unitLdu(), 1)} studs`;
  const reach = (v: number): string => (t.unit === "LDU" ? length(v) : `${round(v)} degrees`);
  const listed = (all: string[]): string => all.sort().join(", ") || "none";
  return {
    speed: `${round(t.noLoadRpm, 1)} rpm`,
    travel: t.travel ? t.travel.map(reach).join(" to ") : t.ends.some((e) => e !== null) ? `no end ${t.shafts[0] && t.ways[t.shafts[0].body] ? wayText(t.ways[t.shafts[0].body]) : "one way"}, held the other` : "no end",
    lock: t.locked ? "locked" : "free",
    ratios: listed(t.shafts.map((s) => `${round(s.ratio, 3)}:1`)),
    movements: listed(t.moved.filter((m) => counts(m.part)).map((m) => `${m.how} ${m.how === "slides" ? length(m.by) : `${round(m.by)} degrees`}`)),
    steps: listed((t.steps ?? []).map((s) => `${s.teeth} of ${s.of} teeth${s.turns === null ? "" : ` every ${round(s.turns, 2)} turns`}`)),
    load: listed(loads.filter((l) => l.driver === t.driver).map((l) => `${l.ncm} N·cm`)),
  };
}

// The things of which two drives tell otherwise; the lock alone where one is locked, which tells nothing else.
const apart = (x: Told, y: Told): string[] => (x.lock === y.lock ? Object.keys(x).filter((k) => x[k] !== y[k]) : ["lock"]);

// What the covers of a model change of how its frame moves, the builds without them held against those with them, the default one first.
function hindered(bare: ModelView[], whole: ModelView[]): string[] {
  const { pairs, gone, fresh } = match(bare[0].json.parts, partsOf(whole[0].json, false));
  const inWhole = new Map(pairs.map(([p, q]) => [p.id, q]));
  const own = new Map(partsOf(whole[0].json, false).map((p) => [p.id, p]));
  const report = checkMotion(whole[0], whole);
  const [without, withThem] = [checkMotion(bare[0], bare).data, report.data];
  // A part or a body of one, by its id in the whole model; none for a cover.
  const idIn = (parts: Map<string, PartRecord>) => (id: string): string[] => {
    const [record, body] = id.split("#");
    const p = parts.get(record);
    return p ? [body === undefined ? p.id : `${p.id}#${body}`] : [];
  };
  const [ofBare, ofWhole] = [idIn(inWhole), idIn(own)];
  // What tells one body from another: every part of the frame but its pins, axles and bushes.
  const telling = new Set(whole[0].parts.filter((p) => !p.cover && !isPlainShaft(p)).map((p) => p.id));
  const loaded = new Set(whole[0].parts.filter((p) => !p.cover && !isBare(p) && !isAxleConnector(p)).map((p) => p.id));
  const told = (ids: string[], f: (id: string) => string[]): string[] => ids.flatMap(f).filter((id) => telling.has(id)).sort();
  const said = (ids: string[]): string => `${nameOf(own.get(ids[0].split("#")[0])!)}${ids.length > 1 ? ` with ${ids.length - 1} more` : ""}`;

  // Sets of frame parts, by their text.
  const setsOf = (lists: string[][], f: (id: string) => string[]): Map<string, string[]> => new Map(lists.map((l) => told(l, f)).filter((l) => l.length > 0).map((l) => [l.join(), l]));
  const [apartBodies, fixed] = [setsOf(without.bodies.map((b) => b.parts), ofBare), setsOf(withThem.bodies.map((b) => b.parts), ofWhole)];
  const fixedLines = (what: string, sets: Map<string, string[]>, others: Map<string, string[]>): string[] => {
    const all = [...sets.values()].flatMap((ids) => {
      const held = [...others.values()].map((o) => o.filter((id) => ids.includes(id))).filter((o) => o.length > 0);
      return held.length > 1 ? [held.map(said).join(" and ")] : [];
    });
    return all.length === 0 ? [] : [`${what}: ${few(all)}`];
  };

  // The movements of the frame, each by what holds it and by the smaller side of what it moves against the rest.
  const movementsOf = ({ freedoms }: MotionReport, f: (id: string) => string[]): Map<string, string> => new Map(freedoms.flatMap(({ drive, held, parts }) => {
    const moving = told(parts, f);
    const rest = [...telling].filter((id) => !moving.includes(id)).sort();
    if (moving.length === 0 || rest.length === 0) return [];
    const [side] = [moving, rest].sort((a, b) => a.length - b.length || (a.join() < b.join() ? -1 : 1));
    const by = drive === null ? held : f(drive).length > 0 ? `driven by ${said(f(drive))}` : "driven by a cover";
    return [[`${by} ${side.join()}`, `${said(side)}, ${by}`]];
  }));
  const [free, left] = [movementsOf(without, ofBare), movementsOf(withThem, ofWhole)];
  const movementLines = (what: string, all: Map<string, string>, others: Map<string, string>): string[] => {
    const lost = [...all].flatMap(([key, text]) => (others.has(key) ? [] : [text]));
    return lost.length === 0 ? [] : [`${what}: ${few(lost)}`];
  };

  const drivesOf = (k: MotionReport, f: (id: string) => string[]): Map<string, { name: string; told: Told }> => new Map(k.trains.flatMap((t) => {
    const [driver] = f(t.driver);
    if (driver === undefined && t.moves.flatMap(f).length === 0) return [];
    const shafts = t.shafts.flatMap((s) => {
      const parts = told(s.parts, f);
      return parts.length === 0 ? [] : [`${said(parts)} ${round(s.ratio, 3)}:1 ${s.direction}`];
    });
    // A body tells where the frame has more of it than shafts.
    const tells = (id: string): boolean => k.bodies.find((b) => b.parts.includes(id))!.parts.flatMap(f).some((p) => loaded.has(p));
    const name = `${driver === undefined ? "a cover" : said([driver])}${t.function === null ? "" : ` "${t.function}"`}`;
    return [[driver ?? t.driver, { name, told: { ...toldOf(t, k, tells), ratios: shafts.sort().join(", ") || "none" } }]];
  }));
  const [drives, driven] = [drivesOf(without, ofBare), drivesOf(withThem, ofWhole)];
  const driveLines = [...new Set([...drives.keys(), ...driven.keys()])].flatMap((id) => {
    const [x, y] = [drives.get(id), driven.get(id)];
    if (!x || !y) return [`${(x ?? y)!.name} drives ${x ? "nothing with the covers" : "nothing without the covers"}`];
    return apart(x.told, y.told).map((k) => `${x.name}, ${k}: ${x.told[k]} without the covers, ${y.told[k]} with them`);
  });

  const byId = new Map(whole[0].json.parts.map((p) => [p.id, p]));
  const hits = report.findings.filter((f) => f.code === "sweep-collision" || f.code === "falls-short").map((f) => f.parts.map((p) => byId.get(p.id.split("#")[0])!)).filter((met) => met.some((p) => p.cover));
  return [
    ...lineOf("frame parts that stand only with the covers", fresh),
    ...lineOf("frame parts that stand only without the covers", gone),
    ...fixedLines("covers fix to each other", fixed, apartBodies),
    ...fixedLines("covers take apart", apartBodies, fixed),
    ...movementLines("movements the covers take away or hold otherwise", free, left),
    ...movementLines("movements only with the covers", left, free),
    ...driveLines,
    ...(hits.length === 0 ? [] : [`covers hit on the way (${hits.length}): ${few([...new Set(hits.map((met) => met.map(nameOf).join(" and ")))])}`]),
  ];
}

// What the functions of two builds without covers do otherwise. Drives of one function are told apart by what they do alone.
function functionLines(before: MotionReport, after: MotionReport): string[] {
  const byName = (k: MotionReport): Map<string, Told[]> => new Map([...Map.groupBy(k.trains, (t) => t.function ?? "a drive without a function")].map(([name, all]) => [name, all.map((t) => toldOf(t, k))]));
  const [was, is] = [byName(before), byName(after)];
  return [...new Set([...was.keys(), ...is.keys()])].flatMap((name) => {
    const [x, y] = [was.get(name) ?? [], is.get(name) ?? []];
    const [old, now] = [lacking(x, y), lacking(y, x)];
    const whole = (t: Told): string => Object.entries(t).map(([k, v]) => `${k} ${v}`).join(", ");
    return Array.from({ length: Math.max(old.length, now.length) }, (_, i) => {
      if (!now[i]) return `${name} is gone: ${whole(old[i])}`;
      if (!old[i]) return `${name} is new: ${whole(now[i])}`;
      return `${name}: ${apart(old[i], now[i]).map((k) => `${k} was ${old[i][k]} and is ${now[i][k]}`).join("; ")}`;
    });
  });
}

// What a model states for the whole of it, and its poses.
function statedLines(before: Built[], after: Built[]): string[] {
  const names = (of: Built[], but: Built[]): string[] => of.flatMap(({ pose }) => (pose === null || but.some((b) => b.pose === pose) ? [] : [pose]));
  const [{ whole: x }, { whole: y }] = [before[0], after[0]];
  const scheme = ({ scheme: s }: Model): string => (s ? `body ${s.body}, frame ${s.frame}, accent ${s.accent}` : "none");
  return [
    ...names(before, after).map((p) => `pose ${p} is gone`),
    ...names(after, before).map((p) => `pose ${p} is new`),
    ...(x.buy === y.buy ? [] : [`buy was ${x.buy} and is ${y.buy}`]),
    ...(scheme(x) === scheme(y) ? [] : [`the scheme was ${scheme(x)} and is ${scheme(y)}`]),
  ];
}

// Holds a model against what it was before a turn, each in its default build, which comes first, and every pose. `differs`: what the turn may not have changed, a line for each kind of difference with its pose. `says`: what else it changed. Movements are compared in the default build alone.
export function compareTurn(before: Built[], after: Built[], turn: Turn): { differs: string[]; says: string[] } {
  const says: string[] = [];
  const both = after.flatMap((b) => {
    const old = before.find((x) => x.pose === b.pose);
    return old ? [{ pose: b.pose, old: toModelJson(old.whole), now: toModelJson(b.whole) }] : [];
  });
  const viewsOf = (builds: Built[], of: (m: Model) => Model): ModelView[] => builds.map((b) => new ModelView(toModelJson(of(b.whole))));
  const inPose = (pose: string | null, lines: string[]): string[] => (pose === null ? lines : lines.map((l) => `pose ${pose}: ${l}`));
  const differs = statedLines(before, after);
  if (turn === "body") {
    for (const { pose, old, now } of both) differs.push(...inPose(pose, frameLines(old, now)));
    if (after[0].whole.bare) differs.push(...hindered(viewsOf(after, bareOf), viewsOf(after, (m) => m)));
    return { differs, says };
  }
  for (const { pose, old, now } of both) {
    const { lines, marked, anew } = coverLines(old, now);
    differs.push(...inPose(pose, lines));
    if (pose !== null) continue;
    says.push(...lineOf("covers laid of other pieces or beams, where they were", anew));
    if (marked.size > 0) says.push(`frame parts that are covers now (${marked.size})`);
    const found = match(partsOf(old, false).filter((p) => !marked.has(p)), partsOf(now, false));
    const kinds: [string, PartRecord[]][] = [["gone", found.gone], ["new", found.fresh], ["in another colour or role", painted(found)]];
    says.push(...kinds.flatMap(([what, parts]) => (parts.length === 0 ? [] : [`frame parts ${what} (${parts.length}): ${few(parts.map(placeOf), LISTED)}`])));
  }
  const [was, is] = [viewsOf(before, bareOf), viewsOf(after, bareOf)];
  const { checks } = runChecks(is[0].json, { builds: is });
  differs.push(...functionLines(checkMotion(was[0], was).data, dataOf({ checks }, "kinematics")!));
  const errorOf = ({ code, parts }: Finding): string => `${code}${parts.length === 0 ? "" : ` ${is[0].json.parts.filter((p) => parts.some((x) => x.id.split("#")[0] === p.id)).slice(0, 2).map(nameOf).join(" and ")}`}`;
  const errors = [...bareOf(after[0].whole).faults.filter((f) => !f.note).map(faultText), ...checks.flatMap((c) => c.findings.filter((f) => f.severity === "error").map(errorOf))];
  if (errors.length > 0) differs.push(`errors without covers (${errors.length}): ${few(errors)}`);
  return { differs, says };
}
