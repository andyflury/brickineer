// The short report: the full reports of a model's builds as a few lines of text, with parts by their author's names and lengths and places in studs. It shows what the checks found and adds no judgement.
import { partsIn } from "../dsl/export.ts";
import type { ModelJson } from "../dsl/export.ts";
import { kit } from "../kit.ts";
import { unitLdu } from "../sketch/units.ts";
import { bentName } from "../viewer/names.ts";
import { passesOn, wayText } from "./drives.ts";
import { toBuy, toCut } from "./inventory.ts";
import type { Shaft, Train } from "./motion.ts";
import { worldBox } from "./overlap.ts";
import { CHECKS, dataOf, studsText } from "./report.ts";
import type { Finding, Report, Severity } from "./report.ts";
import { isPin, wallsOf } from "./structure.ts";
import { ModelView } from "./view.ts";

export const MAX_LINES = 45; // of one build
const FRAME_LINES = 8; // verdict, units, the list to buy, three headings, the path of the full report and the poses not checked; what is to cut takes one more where there is any
const LEAST = 10; // lines the warnings, and the notes, keep when errors would fill the report
const MAX_TEXT = 700; // characters of a message or a fix, which the longest `drive-load` fits
const SWEPT = "sweep-collision";
const MAX_NAMES = 3; // parts named after a message that names none, or besides the one that hits another hardest; shafts, and what slides or swings, named of one drive

// A part key, with the submodels on its path, a body's file and the part number that may follow it.
const KEY = /(?<![\w/@-])((?:[^\s/(),]+\/)*p\d+)(#[\w.-]+)?( \(([\w.-]+)\))?/g;

interface Names {
  of(id: string): string; // "label:line (part number)", or the key in place of a label
  within(text: string): string; // the keys of labelled parts in a text replaced by their names
}

function namesOf(json: ModelJson | null): Names {
  const byId = new Map(json?.parts.map((p) => [p.id, p]));
  const of = (id: string): string => {
    const p = byId.get(id.replace(/#.*$/, ""));
    if (!p) return id;
    const path = p.id.slice(0, p.id.lastIndexOf("/") + 1);
    return `${p.label === undefined ? id : `${path}${p.label}${p.line === undefined ? "" : `:${p.line}`}`} (${p.part})`;
  };
  return {
    of,
    within: (text) => text.replace(KEY, (hit, key: string, body: string | undefined, tail: string | undefined, inner: string | undefined) => {
      const p = byId.get(key);
      return p?.label === undefined ? hit : `${of(key + (body ?? ""))}${inner === p.part ? "" : (tail ?? "")}`;
    }),
  };
}

const round = (n: number, places: number): number => Math.round(n * 10 ** places + 1e-6) / 10 ** places; // a half goes up, also one a solver puts a hair below
const count = (n: number, what: string): string => `${n} ${what}${n === 1 ? "" : "s"}`;
const clip = (text: string): string => (text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}...` : text);

// Lengths in LDU as studs, also those that follow in the same text without their unit; volumes stay in LDU^3.
function inStuds(text: string): string {
  const studs = (n: string): number => round(Number(n) / unitLdu(), 3);
  const length = (n: string): string => count(studs(n), "stud");
  if (!/ LDU(?!\^)/.test(text)) return text;
  return text
    .replace(/(-?\d+(?:\.\d+)?) to (?=-?\d+(?:\.\d+)? LDU(?!\^))/g, "$1 LDU to ")
    .replace(/(-?\d+(?:\.\d+)?)(?: LDU of (\d+(?:\.\d+)?)| of (\d+(?:\.\d+)?) LDU(?!\^))/g, (_, a: string, b: string | undefined, c: string) => `${studs(a)} of ${length(b ?? c)}`)
    .replace(/(-?\d+(?:\.\d+)?) LDU(?!\^)/g, (_, n: string) => length(n))
    .replace(/\b(wants|needs|gives|tolerance) (\d+(?:\.\d+)?)/g, (_, word: string, n: string) => `${word} ${studs(n)}`);
}

// A finding's message with its place in studs.
const placed = (f: Finding): string => (f.location ? f.message.replace(` at ${f.location.join(" ")}`, ` at ${studsText(f.location)}`) : f.message);

// A finding's message, with its parts behind it when it names none of them.
function messageOf(f: Finding, names: Names): string {
  const text = placed(f);
  const named = new Set([...text.matchAll(KEY)].map((m) => m[1] + (m[2] ?? "")));
  const listed = f.parts.length === 0 || f.parts.some((p) => named.has(p.id)) ? "" : ` [${[...f.parts.slice(0, MAX_NAMES).map((p) => names.of(p.id)), ...(f.parts.length > MAX_NAMES ? ["..."] : [])].join(", ")}]`;
  return clip(inStuds(names.within(text))) + listed;
}

interface Line {
  text: string;
  findings: number; // told by it
}

interface Group {
  code: string;
  lines: Line[];
}

// What a finding says, one line for each unless several are told by one.
interface Told {
  message: string;
  fix: string;
  findings: number;
}

// The collisions of a sweep by the part that is hit: the one in most of the pairs, the first of equals, then the same of the pairs that are left.
function hitsOf(findings: Finding[], names: Names): Told[] {
  const out: Told[] = [];
  for (let left = findings; left.length > 0;) {
    const met = new Map<string, Set<string>>(); // by part, those it meets
    for (const { parts: [a, b] } of left) for (const [p, q] of [[a, b], [b, a]]) met.set(p.id, (met.get(p.id) ?? new Set()).add(q.id));
    const [hit, others] = [...met].reduce((most, x) => (x[1].size > most[1].size ? x : most));
    const own = left.filter((f) => f.parts.some((p) => p.id === hit));
    left = left.filter((f) => !own.includes(f));
    if (others.size === 1) {
      out.push(...own.map((f) => ({ message: messageOf(f, names), fix: f.fix, findings: 1 })));
      continue;
    }
    // Teeth that cut into a part give a depth in place of a volume, and count after every volume.
    const depth = (f: Finding): string | undefined => / cut ([\d.]+ mm) into /.exec(f.message)?.[1];
    const [worst] = own.toSorted((a, b) => (b.volume ?? 0) - (a.volume ?? 0) || parseFloat(depth(b) ?? "0") - parseFloat(depth(a) ?? "0"));
    const by = worst.parts.find((p) => p.id !== hit)!.id;
    const rest = [...others].filter((id) => id !== by);
    const also = `${rest.slice(0, MAX_NAMES).map(names.of).join(", ")}${rest.length > MAX_NAMES ? ` and ${rest.length - MAX_NAMES} more` : ""}`;
    const where = names.within(placed(worst).slice(placed(worst).indexOf(` at ${studsText(worst.location!)}`)));
    out.push({ message: clip(inStuds(`${names.of(hit)} is hit by ${others.size} parts, worst by ${names.of(by)} with ${worst.volume === undefined ? `teeth ${depth(worst)} deep` : `${worst.volume} LDU^3`}${where}; also ${also}`)), fix: worst.fix, findings: own.length });
  }
  return out;
}

// The findings by code, each line with its fix unless the one before it has the same.
function groupsOf(findings: Finding[], names: Names): Group[] {
  return [...Map.groupBy(findings, (f) => f.code)].map(([code, list]) => {
    const told = code === SWEPT ? hitsOf(list, names) : list.map((f): Told => ({ message: messageOf(f, names), fix: f.fix, findings: 1 }));
    return {
      code,
      lines: told.map(({ message, fix, findings: n }, i) => ({ text: told[i - 1]?.fix === fix ? message : `${message}${/[.!?]$/.test(message) ? "" : "."} Fix: ${clip(inStuds(names.within(fix)))}`, findings: n })),
    };
  });
}

const linesNeeded = (groups: Group[]): number => groups.reduce((n, g) => n + g.lines.length, 0);
const findingsIn = (lines: Line[]): number => lines.reduce((n, l) => n + l.findings, 0);

// At most `budget` lines, dealt out evenly: every code with its count and first finding, then further findings. What does not fit is counted.
function section(heading: string, groups: Group[], budget: number): string[] {
  if (groups.length === 0) return [];
  const fitting = groups.length > budget ? groups.slice(0, budget - 1) : groups;
  const further = groups.slice(fitting.length);
  const shown = fitting.map(() => 1);
  let spare = budget - fitting.length - (further.length > 0 ? 1 : 0);
  while (spare > 0 && fitting.some((g, i) => shown[i] < g.lines.length)) {
    fitting.forEach((g, i) => {
      if (spare === 0 || shown[i] === g.lines.length) return;
      shown[i] += 1;
      spare -= 1;
    });
  }
  return [
    heading,
    ...fitting.flatMap((g, i) => {
      const cut = findingsIn(g.lines.slice(shown[i]));
      return [`  ${g.code} ${findingsIn(g.lines)}${cut > 0 ? ` (${cut} only in the full report)` : ""}: ${g.lines[0].text}`, ...g.lines.slice(1, shown[i]).map((l) => `    ${l.text}`)];
    }),
    ...(further.length > 0 ? [`  only in the full report: ${further.map((g) => `${g.code} ${findingsIn(g.lines)}`).join(", ")}`] : []),
  ];
}

// The first few of a list, the last of them with how many are left.
const firstOf = (all: string[], left: (n: number) => string): string[] =>
  all.slice(0, MAX_NAMES).map((text, i) => (i === MAX_NAMES - 1 && all.length > MAX_NAMES ? `${text} and ${left(all.length - MAX_NAMES)}` : text));

// How fast a motor moves an actuator without load: the range, marked as derived, where nobody counted the turns of the actuator's input.
const speedText = ({ mmPerSecond, slowest }: Train["actuators"][number]): string => (slowest ? `${round(slowest.mmPerSecond, 1)} to ${round(mmPerSecond, 1)} mm/s, derived` : `${round(mmPerSecond, 1)} mm/s`);

// What each motor, each hand and each joint that moves by itself does, from the kinematics check's trains: the shafts that bear something, each named by its first part that does, then those it takes along by whole teeth, then what slides and swings, then the actuators. Only a motor has a speed.
function trainLines(report: Report, view: ModelView, names: Names): string[] {
  const passes = passesOn(view);
  return (dataOf(report, "kinematics")?.trains ?? []).map((t) => {
    const by = t.hand ? "hand" : t.push === undefined ? "motor" : "slide";
    const head = `${t.push ?? (t.hand ? "hand on" : "motor")} ${names.of(t.driver)}${t.function === null ? "" : ` "${t.function}"`}`;
    if (t.locked) return `${head} is locked`;
    const wayOf = ({ body }: Shaft): string => (t.ways[body] ? wayText(t.ways[body]) : "either way");
    const runs = t.shafts.slice(0, 1).map((own) => ` ${t.hand ? "turned" : "runs"} ${wayOf(own)},`).join("");
    const bearing = (parts: string[]): string => `${names.of(parts.find((id) => !passes(view.part(id))) ?? parts.find((id) => !kit().parts.is(view.part(id).catalog).shaft) ?? parts[0])}${parts.length > 1 ? ` with ${count(parts.length - 1, "more part")}` : ""}`;
    const turned = t.outputs.map((body) => t.shafts.find((s) => s.body === body)!).map((s) => {
      return `turns ${bearing([...s.parts, ...s.carries])}${t.hand ? "" : ` at ${round(Math.abs(s.rpm), 1)} rpm`} (${round(s.ratio, 2)}:1) ${wayOf(s)}`;
    });
    const stepped = (t.steps ?? []).map(({ part, teeth, of, lost, turns, shafts: [own, ...behind] }) => {
      const every = turns === null ? "there and back" : round(turns, 2) === 1 ? "a turn" : `every ${round(turns, 2)} turns`;
      const left = round(lost, 1);
      return [
        `steps ${names.of(part)} ${round(own.degrees, 1)} degrees ${every}, ${teeth} of ${of} teeth`, ...(left > 0 ? [`${left} degrees of the swing are lost`] : []),
        ...behind.map((s) => `with it ${bearing(s.parts)} ${round(s.degrees, 1)} degrees`),
      ].join("; ");
    });
    const moved = t.moved.map((m) => `${m.how} ${names.of(m.part)} by ${m.how === "slides" ? count(round(m.by / unitLdu(), 1), "stud") : count(round(m.by, 0), "degree")}`);
    const driven = t.actuators.map((a) => `moves actuator ${names.of(a.part)}${t.hand ? "" : ` at ${speedText(a)}`}`);
    const pushed = t.unit === "LDU" ? [`pushes ${count(t.moves.length, "part")}`] : [];
    const [low, high] = (t.travel ?? []).map((v) => (t.unit === "LDU" ? round(v / unitLdu(), 1) : round(v, 0)));
    const travel = t.travel ? `, the ${by} ${t.unit === "LDU" ? "moving" : "turning"} from ${low} to ${high} ${t.unit === "LDU" ? "studs" : "degrees"}${t.actuators.some((a) => a.slowest) ? " at the faster end, derived" : ""}` : "";
    const held = t.travel ? undefined : t.ends.find((e) => e !== null);
    const does = [...firstOf(turned, (n) => count(n, "more shaft")), ...stepped, ...pushed, ...firstOf(moved, (n) => `${count(n, "more part")} that ${n === 1 ? "moves" : "move"}`), ...driven];
    return `${clip(`${head}${runs} ${does.join(", ") || "turns nothing"}`)}${travel}${held ? `; the other way ${names.within(held)}` : ""}`;
  });
}

// The model's size and mass.
function sizeOf(report: Report, view: ModelView): string {
  const boxes = view.parts.map((p) => worldBox(p.catalog, p));
  const [wide, high, deep] = [0, 1, 2].map((i) => round((Math.max(...boxes.map((b) => b.max[i])) - Math.min(...boxes.map((b) => b.min[i]))) / unitLdu(), 1));
  const mass = dataOf(report, "stability")?.massGrams;
  return `${count(partsIn(view.json), "part")}, ${wide} studs wide, ${deep} deep and ${high} high${mass === undefined ? "" : `, ${mass} g`}`;
}

// What the model is made of: the share of pins, the parts that name a function, and the beams in walls beside the most an official set has.
function makeUp(view: ModelView): string {
  const { parts } = view.json;
  const pins = round((100 * view.parts.filter(isPin).length) / parts.length, 0);
  const walled = wallsOf(view).reduce((n, w) => n + w.beams.length, 0);
  return `${pins}% pins, ${count(parts.filter((p) => p.function !== undefined).length, "function")}, ${count(walled, "beam")} in walls (official sets: at most ${kit().craft.wallBeams})`;
}

// What a model needs cut to length, which no list to buy holds, as a line of its own; null where nothing is.
function cutList(report: Report): string | null {
  const cut = toCut(dataOf(report, "inventory")?.bom ?? []);
  return cut.length === 0 ? null : `TO CUT from what the family has, not counted in the stock: ${cut.map((c) => `${bentName(c, "en")} in ${count(c.pieces, "piece")}`).join(", ")}`;
}

// What a model that may buy lacks, as the end of its verdict and as a line of its own, the largest count first and whole; null without anything to buy.
function buyList(report: Report): { total: string; line: string } | null {
  const data = dataOf(report, "inventory");
  if (!data?.buy) return null;
  const { parts, kinds, lines } = toBuy(data.bom);
  if (parts === 0) return null;
  const list = lines.map((l) => `${l.part} x${l.shortfall}${l.colour === null ? "" : ` ${kit().looks.colours.colourName(l.colour)}`}${l.recount || l.look ? "*" : ""}${l.absent === null ? "" : "?"}`).join(", ");
  const first = lines.some((l) => l.colour !== null) ? "count or look for" : "count";
  const absent = [...new Set(lines.flatMap((l) => l.absent ?? []))].join(" or ");
  return { total: `${count(parts, "part")} of ${count(kinds, "kind")} to buy`, line: `TO BUY, id x count, * ${first} yours first, you may have enough${absent ? `, ? by ${absent} no set has it in this colour` : ""}: ${list}` };
}

// What makes a finding the same one in another build: what it says, or which two parts meet in a sweep, whose places and angles differ from build to build.
const keyOf = (f: Finding): string => `${f.code}|${f.code === SWEPT || f.code === "falls-short" ? f.parts.map((p) => p.id).sort().join("|") : f.message}`;

// One build's lines. `told` holds how often an earlier build has each finding, train, list to buy and list to cut; what it has is not repeated, its findings are counted, and it gains what this build has.
function buildLines(report: Report, json: ModelJson | null, told: Map<string, number>): string[] {
  const names = namesOf(json);
  const view = json && json.parts.length > 0 ? new ModelView(json) : null;
  const seen = new Map<string, number>();
  const isNew = (key: string): boolean => {
    seen.set(key, (seen.get(key) ?? 0) + 1);
    return seen.get(key)! > (told.get(key) ?? 0);
  };
  const all = report.checks.flatMap((c) => c.findings);
  const fresh = all.filter((f) => isNew(keyOf(f)));
  const trains = view ? trainLines(report, view, names).filter(isNew) : [];
  const list = buyList(report);
  const buy = list && isNew(list.line) ? list : null;
  const cutting = cutList(report);
  const cut = cutting !== null && isNew(cutting) ? [cutting] : [];
  const made = view && isNew("make-up") ? `; ${makeUp(view)}` : ""; // said once for all builds
  for (const [key, n] of seen) told.set(key, Math.max(n, told.get(key) ?? 0));

  const of = (severity: Severity): Group[] => groupsOf(fresh.filter((f) => f.severity === severity), names);
  const [errors, warnings, notes] = [of("error"), of("warning"), [...(trains.length > 0 ? [{ code: "train", lines: trains.map((text) => ({ text, findings: 1 })) }] : []), ...of("info")]];
  const room = MAX_LINES - FRAME_LINES - cut.length;
  const [warningsKept, notesKept] = [warnings, notes].map((g) => Math.min(linesNeeded(g), LEAST));
  const forErrors = Math.min(linesNeeded(errors), room - warningsKept - notesKept);
  const forWarnings = Math.min(linesNeeded(warnings), room - forErrors - notesKept);

  const ran = report.checks.map((c) => c.check).filter((c) => c !== "build");
  const only = ran.length > 0 && ran.length < CHECKS.length ? ` (only ${ran.join(", ")} checked)` : "";
  const repeated = all.length - fresh.length;
  return [
    `${report.model}${report.bare ? " without covers" : ""}${report.pose === undefined ? "" : `, pose ${report.pose}`}: ${report.ok ? "PASSES" : "FAILS"}${only}, ${count(report.errors, "error")}, ${count(report.warnings, "warning")}${buy ? `, ${buy.total}` : ""}.${view ? ` ${sizeOf(report, view)}${made}.` : ""}${repeated > 0 ? ` ${count(repeated, "finding")} as in the builds above.` : ""}`,
    ...(buy ? [buy.line] : []),
    ...cut,
    ...section("ERRORS", errors, forErrors),
    ...section("WARNINGS", warnings, forWarnings),
    ...section("NOTES", notes, room - forErrors - forWarnings),
  ];
}

// The text `check` prints. `models` holds the model of each report, null where its build threw; `file` is the full report's path; `left` names the poses not checked. After the first build a pose shows only what no earlier build has.
export function shortReport(reports: Report[], models: (ModelJson | null)[], file: string, left: string[] = []): string {
  const told = new Map<string, number>();
  const [first, ...poses] = reports.map((r, i) => buildLines(r, models[i], told));
  return [first[0], "Parts are label:line (part number), a part without a label by its key. Places are (x, y, z) in studs: x to the right, y up, z to the front. cw and ccw are clockwise and counter-clockwise, seen from the side named.", ...first.slice(1), ...poses.flat(), `Full report: ${file}`, ...(left.length > 0 ? [`poses not checked: ${left.join(", ")}. They wait until this build has no error but missing parts; a fault only a pose shows comes in that round.`] : [])].join("\n");
}
