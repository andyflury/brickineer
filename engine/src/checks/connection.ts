// Connection check: how deep and how turned each connection is seated, connectors that reach into each other without being joined, and parts that nothing holds.
import { canMate, ruleOf } from "../dsl/compat.ts";
import { AXIS_DEGREES, axleRollFault, lineMeasure, LINE_TOLERANCE, measure, worldConnector } from "../dsl/seat.ts";
import { kit } from "../kit.ts";
import { moveText, nearestMiss, REACH, seatingMove } from "./near.ts";
import { checkReport } from "./report.ts";
import type { CheckReport, Finding } from "./report.ts";
import type { CatalogConnector } from "../catalog/types.ts";
import type { WorldConnector } from "../dsl/seat.ts";
import { neighbours, reached } from "../graph.ts";
import { unitLdu } from "../sketch/units.ts";
import { treadFindings } from "./treads.ts";
import { nameOf, refOf } from "./view.ts";
import type { ModelView, PartView } from "./view.ts";

const FILL_MARGIN = 1; // LDU of a hole that an end filling it may leave empty
const COINCIDENT_OVERLAP = 3; // LDU, the least depth at which a pair that is not joined is worth a warning
const SLANT_DEGREES = 0.5; // between two joined connectors, above which they are worth a warning
const COINCIDENT_DEGREES = 2.6; // between two lines, the most at which such a pair is

export const tenths = (ldu: number): number => Number(ldu.toFixed(1)); // as a message shows a depth, which is as exact as it is compared

// Connected components of the mates, hung parts and joins, largest first.
export function components(view: ModelView): PartView[][] {
  const next = neighbours([...view.connections, ...view.joins].map((c) => [c.a.part, c.b.part]));
  const seen = new Set<string>();
  const out: PartView[][] = [];
  for (const p of view.parts) if (!seen.has(p.id)) {
    const group = reached([p.id], next);
    for (const id of group) seen.add(id);
    out.push(group.map((id) => view.part(id)));
  }
  return out.sort((a, b) => b.length - a.length);
}

// Joined connectors are seated when they lie within SLANT_DEGREES of each other and as deep as their rule asks. An end that several holes hold together is deep enough when its depths in all of them add up to that, or when it fills one hole that is a unit of the grid deep at least; any other by its depth in each hole.
function checkSeats(view: ModelView, findings: Finding[]): void {
  const seats = view.connections.filter((c) => c.relation === "mate").map((c) => {
    const [a, b] = [c.a, c.b].map((e) => worldConnector(view.part(e.part), view.connector(e)!));
    const [male, hole, end] = a.c.gender === "M" ? [a.c, b.c, c.a] : [b.c, a.c, c.b];
    const { degrees, overlap } = measure(a, b);
    return { c, a, b, male, hole, end: `${end.part}.${end.connector}`, degrees, overlap };
  });
  const depths = new Map<string, number>(); // of each male connector in all its holes together
  for (const s of seats) depths.set(s.end, (depths.get(s.end) ?? 0) + s.overlap);
  const whole = unitLdu();
  const filling = new Set(seats.filter((s) => s.hole.length >= whole && s.overlap >= s.hole.length - FILL_MARGIN).map((s) => s.end));
  for (const { c, a, b, male, hole, end, degrees, overlap } of seats) {
    const parts = [view.ref(c.a), view.ref(c.b)];
    const label = `${parts[0].part} ${a.c.name} to ${parts[1].part} ${b.c.name}`;
    const roll = axleRollFault(a, b);
    if (roll) {
      findings.push({ severity: "error", code: "axle-roll", message: `${label}: ${roll}`, parts, fix: "Turn one of them about the axle until the cross fits, with its up or front." });
      continue;
    }
    if (degrees > SLANT_DEGREES) findings.push({ severity: "warning", code: "slanted", message: `${label}: turned ${degrees.toFixed(1)} degrees against each other`, parts, fix: TURN_FIX });
    const { filled, deep } = ruleOf(a.c, b.c)!;
    const needed = deep(male, hole);
    if (filled ? !filling.has(end) && tenths(depths.get(end)!) < tenths(needed) : tenths(overlap) < tenths(needed)) {
      findings.push({ severity: "warning", code: "shallow", message: `${label}: ${male.type} engages ${overlap.toFixed(1)} LDU, wants ${needed.toFixed(1)}`, parts, fix: "Seat it deeper, or use a deeper hole; a shallow pin falls out." });
    }
  }
}

const CELLS = 2 ** 16; // more cells along an axis than a model has

// Connectors about on one line that share some length and are not joined: turned or off too far, too little of it, or a pair that does not fit, unless the end is joined to another connector of that part. Only the ends of the rules that ask for it are looked at.
function checkUnjoined(view: ModelView, findings: Finding[]): void {
  const connected = new Set(view.connections.flatMap((c) => [`${c.a.part}.${c.a.connector}|${c.b.part}.${c.b.connector}`, `${c.b.part}.${c.b.connector}|${c.a.part}.${c.a.connector}`]));
  const seated = new Set(view.connections.flatMap((c) => [`${c.a.part}.${c.a.connector}|${c.b.part}`, `${c.b.part}.${c.b.connector}|${c.a.part}`])); // each connector with the part it is joined to
  const all: PlacedConnector[] = view.parts.flatMap((p) => p.catalog.connectors.filter((c) => c.length > 0).map((c) => ({ p, c, w: worldConnector(p, c) })));
  const warned = kit().joints.filter((rule) => rule.warned);
  const [maleTypes, holeTypes] = [0, 1].map((n) => new Set(warned.map((rule) => rule.ends[n])));
  const males = all.filter((x) => x.c.gender === "M" && maleTypes.has(x.c.type));
  const unit = unitLdu();
  const cellOf = (v: number): number => Math.floor(v / (2 * unit));
  const keyOf = (x: number, y: number, z: number): number => (x * CELLS + y) * CELLS + z;
  const holes = Map.groupBy(all.filter((x) => x.c.gender === "F" && holeTypes.has(x.c.type)), ({ w: { mid } }) => keyOf(cellOf(mid[0]), cellOf(mid[1]), cellOf(mid[2])));
  const reported = new Set<string>();
  for (const m of males) {
    // A long end reaches holes along its length: walk it in strides of a unit through the hash.
    const stride = Math.ceil(m.c.length / unit);
    const cells = new Set<number>();
    let last = NaN;
    for (let i = -1; i <= stride + 1; i += 1) {
      const at = i * unit - m.c.length / 2;
      const [x, y, z] = [0, 1, 2].map((d) => cellOf(m.w.mid[d] + m.w.axis[d] * at));
      if (keyOf(x, y, z) === last) continue;
      last = keyOf(x, y, z);
      for (let dx = -1; dx <= 1; dx += 1) for (let dy = -1; dy <= 1; dy += 1) for (let dz = -1; dz <= 1; dz += 1) cells.add(keyOf(x + dx, y + dy, z + dz));
    }
    for (const k of cells) for (const f of holes.get(k) ?? []) {
      if (f.p.id === m.p.id) continue;
      const { degrees, lateral, overlap } = lineMeasure(m.w, f.w);
      if (degrees > COINCIDENT_DEGREES || lateral > LINE_TOLERANCE || overlap < Math.min(COINCIDENT_OVERLAP, f.c.length)) continue;
      const key = `${m.p.id}.${m.c.name}|${f.p.id}.${f.c.name}`;
      if (connected.has(key) || reported.has(key)) continue;
      const valid = canMate(m.c, f.c);
      if (!valid && seated.has(`${m.p.id}.${m.c.name}|${f.p.id}`)) continue;
      reported.add(key);
      const parts = [{ id: m.p.id, part: m.p.part, connector: m.c.name }, { id: f.p.id, part: f.p.part, connector: f.c.name }];
      findings.push({
        severity: "warning",
        code: valid ? "undeclared" : "undeclared-invalid",
        message: valid ? apart(m, f) : `${m.p.part} ${m.c.name} sits in ${f.p.part} ${f.c.name}, and ${m.c.type} cannot mate with ${f.c.type}`,
        parts,
        fix: valid ? seatingFix(m, f) : "Move one of the parts; these connectors do not fit together.",
      });
    }
  }
}

const TURN_FIX = "Turn one of the two parts until they lie on one line: look at its angle, or at that of the frame it is drawn in.";

interface PlacedConnector {
  p: PartView;
  c: CatalogConnector;
  w: WorldConnector;
}

// What keeps a connector and a hole it fits from being joined.
function apart(m: PlacedConnector, f: PlacedConnector): string {
  const { degrees, lateral } = measure(m.w, f.w);
  const [own, other] = [m, f].map((x) => `${x.p.part} ${x.c.name}`);
  if (degrees > AXIS_DEGREES) return `${own} is turned ${degrees.toFixed(1)} degrees against ${other}, so the two are not joined`;
  const rule = ruleOf(m.c, f.c)!;
  return rule.seat === "base" ? `${own} stands ${lateral.toFixed(1)} LDU off ${other}, so the two are not joined` : `${own} reaches ${rule.less} into ${other}`;
}

// The turn or the move that seats a connector in the hole it reaches into.
function seatingFix(m: PlacedConnector, f: PlacedConnector): string {
  if (measure(m.w, f.w).degrees > AXIS_DEGREES) return TURN_FIX;
  const move = seatingMove(m.w, f.w);
  return move ? moveText(m.p.id, { part: m.p, connector: m.c.name, other: f.p, otherConnector: f.c.name, move }) : "Seat it deeper, or move one of the two parts away.";
}

// The move that would seat one of the group's parts on a part outside it.
function floatingFix(view: ModelView, group: PartView[]): string {
  const ids = new Set(group.map((p) => p.id));
  const miss = nearestMiss(group, view.parts.filter((p) => !ids.has(p.id)));
  return miss ? moveText(group.length === 1 ? "it" : "them together", miss) : `No move of less than ${REACH / unitLdu()} studs seats a connector of theirs; place them on the parts they belong to.`;
}

export function checkConnection(view: ModelView): CheckReport {
  const findings: Finding[] = [];
  checkSeats(view, findings);
  checkUnjoined(view, findings);
  findings.push(...treadFindings(view));
  const parts = components(view);
  const main = parts[0]?.length ?? 0;
  for (const group of parts.slice(1)) {
    findings.push({
      severity: "error",
      code: "floating",
      message: `${group.length} part(s) are not connected to the main assembly of ${main}: ${group.slice(0, 5).map(nameOf).join(", ")}`,
      parts: group.slice(0, 5).map(refOf),
      fix: floatingFix(view, group),
    });
  }
  return checkReport("connection", findings, { parts: view.parts.length, connections: view.json.connections.length, components: parts.map((g) => g.length) });
}
