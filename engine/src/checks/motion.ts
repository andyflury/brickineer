// Motion check: what a model's motors, hands and springs move, what ends it, and what locks, binds, slips or collides on the way.
import { getPart } from "../catalog/load.ts";
import { CELL } from "../catalog/voxels.ts";
import { ruleOf } from "../dsl/compat.ts";
import type { Connection, End } from "../dsl/model.ts";
import { lineMeasure, worldConnector } from "../dsl/seat.ts";
import { neighbours, reached } from "../graph.ts";
import { kit } from "../kit.ts";
import { addVec, cross, dot, LDU_MM, length, movePoint, mulVec, scaleVec, STILL, subVec } from "../math.ts";
import type { Vec3 } from "../math.ts";
import { collisionFinding, overrun, overrunText } from "./collision.ts";
import type { Overrun } from "./collision.ts";
import { tenths } from "./connection.ts";
import { doesOf, FACING, passesOn, wayText } from "./drives.ts";
import type { Does } from "./drives.ts";
import { exposed, loadFinding, loadsOf } from "./loads.ts";
import type { Load } from "./loads.ts";
import { heaviest } from "./mass.ts";
import { tiedBy } from "./mechanism/kind.ts";
import type { Coupling, MotionKind } from "./mechanism/kind.ts";
import { heldBy, networkOf, slides } from "./mechanism/network.ts";
import type { JointType, MechanismJoint } from "./mechanism/network.ts";
import { armOf, BALANCED, CLOSES } from "./mechanism/solver.ts";
import type { Analysis, Held, Mechanism, Movement, State } from "./mechanism/solver.ts";
import { against, areClutches, bendsOf, bound, driverText, fastestOf, goesAgainst, isBare, isPowered, moved, openBend, readingOf, samePlace, SERVO_PLAY, sidesOf, slipText, solveMotion, standing, STANDS, turnsOf } from "./mechanism/sweep.ts";
import type { Driver, DriverMotion, Hit, Lock, Motion, Run } from "./mechanism/sweep.ts";
import { boxesTouch, overlap, worldBox } from "./overlap.ts";
import { checkReport, placeOf } from "./report.ts";
import type { CheckReport, Finding, PartRef } from "./report.ts";
import { lowOf, strandHung, tableParts, tableY } from "./stability.ts";
import { frameFindings, skidsOf } from "./vehicle.ts";
import { nameOf, refOf } from "./view.ts";
import type { ModelView, PartView } from "./view.ts";

const SLIP = 0.5; // LDU an axle may be pulled out further than what it needs before it is named
const BELOW = 0.5; // LDU a part may go below what the model stands on
const LEVEL = 0.01; // LDU between two parts that are equally low
const GUIDE_PLAY = 2.5; // LDU, 1 mm, a guided part is moved across its slide to meet what holds it
const GUIDED = 12; // LDU^3 of overlap from which it meets something
const TURNS = 0.02; // turns per unit of a movement, times SCALE, above which a pin turns in it
const MAX_NAMED = 5; // parts a message names
const SPRINGS = 0.5; // LDU a shock absorber moves at least where it is followed
const POSE_SPRING = "Draw a pose with it as far in as it goes and one with it as far out, which the check looks at, and free what holds it where it is to spring.";
const STRAIGHT = 10; // degrees up to which a joint whose limit nobody has measured is not named
const DEAD_POINT = 10; // times the speed a joint of a loop usually stays under, above which it is at a dead point
const BEND_FIX = "Bend the joint less, or check on the bricks how far it goes.";

// A shaft that turns in a train: a body, with the bodies it is fitted to in shaft joints and on a slide with detents.
export interface Shaft {
  body: string; // id of its first body from the driver on
  parts: string[];
  carries: string[]; // parts that travel with it, also those that turn in it, and are of no shaft of the train; none that hang
  ratio: number; // turns of the driver per turn
  rpm: number; // without load, signed about `axis`; 0 for a hand
  direction: "same" | "opposite" | "crossed"; // against the driver's shaft
  axis: Vec3; // world, of the joint it turns on
  terminal: boolean; // the last of its train
  slips: string[]; // the slip clutches, or the parts bent between others, that slip while it stands still; none where nothing spares it
}

// A shaft that a swing of a drive takes along past a coupling that holds one way, by whole teeth, with what it turns in turn. It has steps and neither a ratio nor a speed.
export interface Stepped {
  part: string; // whose teeth count
  teeth: number; // a swing takes it on, whole ones
  of: number; // teeth it has
  lost: number; // degrees of the swing beyond them
  turns: number | null; // of the driver from one swing to the next; null: there and back through its travel
  shafts: { parts: string[]; degrees: number }[]; // how far each goes on, that of the part first
}

// What a motor, a hand or a joint that moves by itself drives.
export interface Train {
  driver: string; // the motor, the part a hand turns or pushes, or the part whose halves move by themselves
  hand: boolean;
  push?: string; // of a joint that moves by itself: what does so in it, in words before the part
  function: string | null;
  noLoadRpm: number; // 0 for a hand and a push
  unit: "degrees" | "LDU"; // LDU: a hand pushes it along its axles, or its halves move by themselves
  travel: [number, number] | null; // of the driver from the built pose, by the faster end where the range of an actuator behind it is derived; null: all the way round, or not swept
  ends: [string | null, string | null]; // what stops it each way, or holds it one way while it comes all the way round the other
  locked: boolean;
  shafts: Shaft[]; // the driver's own first
  steps?: Stepped[]; // what it takes along by whole teeth, where there is any
  actuators: { part: string; mmPerSecond: number; secondsPerStroke: number; stroke: [number, number]; slowest?: { mmPerSecond: number; secondsPerStroke: number } }[]; // stroke: extensions reached, LDU; slowest: at the slow end of a derived range
  moves: string[]; // every part it moves
  sweep: { samples: number; pairs: number; miss: number } | null; // miss: LDU, the worst closure of a loop
}

interface Freedom {
  name: string;
  drive: string | null; // the motor, the part a hand turns, the shock absorber, or the part whose halves move by themselves
  held: Held;
  parts: string[]; // that move with it
}

export interface MotionReport {
  bodies: { id: string; parts: string[] }[];
  joints: { bodies: [string, string]; kind: JointType; friction: boolean; parts: [End, End]; point: Vec3; axis: Vec3 }[]; // between two bodies only
  meshes: { kind: string; gears: [PartRef, PartRef]; teeth: [number, number]; distance: number }[]; // kind by kind, those of the sprockets of a loop among them
  treads: { links: number; closed: boolean; sprockets: string[]; seats: Record<string, number> }[];
  freedoms: Freedom[];
  trains: (Train & Does)[];
  loads: Load[]; // of the motors
}

const uniqueBy = <T>(list: T[], key: (x: T) => string): T[] => [...new Map(list.map((x) => [key(x), x])).values()];
const few = (names: string[]): string => `${names.slice(0, MAX_NAMED).join(", ")}${names.length > MAX_NAMED ? ` and ${names.length - MAX_NAMED} more` : ""}`;

// What was placed for a kind of motion and misses it, then what works and is in doubt.
const placedFindings = (view: ModelView): Finding[] => [...kit().motion.flatMap((k) => k.misfits?.(view) ?? []), ...kit().motion.flatMap((k) => k.doubts?.(view) ?? [])];

function lockFinding(view: ModelView, { couplings, drivers }: Lock): Finding {
  const holding = new Set(couplings.flatMap((c) => (c.inside ? [view.part(c.inside.of).record] : []))); // the parts a coupling lies in come first
  const parts = uniqueBy(couplings.flatMap((c) => c.parts).map((p) => view.part(view.part(p).record)), (p) => p.id).sort((a, b) => Number(holding.has(b.id)) - Number(holding.has(a.id)));
  const stuck = drivers.map((id) => view.part(id));
  const cannot = stuck.length > 0 ? `, and ${stuck.map(nameOf).join(" and ")} cannot turn them` : "";
  return {
    severity: "error", code: "locked",
    message: `${parts.map(nameOf).join(", ")} work on each other, but nothing in the model lets them move against each other${cannot}`,
    parts: [...parts, ...stuck].map(refOf),
    fix: "Mount each gear on an axle in a round hole, take one mesh out of the loop, or let two actuators run the same way.",
  };
}

// The parts on a driver's own shaft and on those that shaft joints tie to it, however they are held.
function shaftFrom(view: ModelView, joint: MechanismJoint): PartView[] {
  const { joints, body } = networkOf(view, false);
  const ties = joints.filter((j) => j.hold === "fit" || j.type === "universal" || j.type === "cv").map((j) => [body(j.a), body(j.b)] as const);
  const shafts = reached([joint.a, joint.b].filter((p) => p !== joint.motor).map(body), neighbours(ties));
  return view.parts.filter((p) => shafts.includes(body(p.id)));
}

// The parts joined to a part, whichever of its bodies holds the connector.
const joinedTo = (view: ModelView, { record }: PartView): PartView[] => view.mated().flatMap(({ a, b }) => [[a, b], [b, a]]).flatMap(([own, other]) => (view.part(own.part).record === record ? [view.part(other.part)] : []));

// The drive that cannot move, with the couplings that would have to slip for it or else the joints that hold it.
function blockFinding(view: ModelView, d: DriverMotion): Finding {
  const { drive, joint } = d;
  const own = view.part(d.id);
  const finding = (why: string, parts: PartView[], fix: string): Finding => ({ severity: "error", code: "locked", message: `${driverText(view, d)} cannot move: ${why}`, parts: [own, ...parts].map(refOf), fix });
  const slipping = drive?.slipping ?? [];
  if (slipping.length > 0) {
    const inside = slipping.flatMap((c) => c.inside ?? []);
    const parts = uniqueBy((inside.length > 0 ? inside.map((x) => x.of) : slipping.flatMap((c) => c.parts)).map((p) => view.part(p)), (p) => p.id);
    return finding(`${slipText(view, slipping)} would have to slip`, parts, inside[0]?.fix
      ?? "Let the driven shafts turn in round holes only, each on one line, or take one of these couplings out of the loop.");
  }
  const held = drive ? [...drive.stages[0].carried, ...drive.stages[0].loops].map((j) => view.part(j.a)) : d.by === "push" ? joinedTo(view, own) : shaftFrom(view, joint);
  const around = uniqueBy(held.map((p) => view.part(p.record)), (p) => p.id).filter((p) => p !== own);
  return finding(`the joints around ${few(around.map(nameOf))} hold it`, around.slice(0, MAX_NAMED), d.by === "push" ? "Hold each of its ends by one round pin, and let what it moves turn or slide." : "Let the driven shaft turn in round holes only, on one line.");
}

// What keeps a driver from its load: a lock of its own, a loose part, or a thread it would have to turn from the wrong side.
function driveFindings(view: ModelView, d: DriverMotion): Finding[] {
  const [text, own] = [driverText(view, d), refOf(view.part(d.id))];
  const out: Finding[] = [];
  const { fault } = d;
  if (fault?.kind === "locked" && !fault.set) out.push(blockFinding(view, d));
  if (fault?.kind === "stands") {
    const [low, high] = d.runs[0].ends;
    out.push({ severity: "error", code: "locked", message: `${text} cannot move from where it is drawn: ${low!.text} one way, ${high!.text} the other`, parts: [own], fix: "Draw it away from the end, or give it room there." });
  }
  if (fault?.kind === "loose") {
    out.push({ severity: "error", code: "loose-drive", message: `${text} can ${d.by === "push" ? "move" : "turn"} without moving its load: ${nameOf(fault.part)} swings about ${nameOf(fault.hinge)} instead, and nothing holds it`, parts: uniqueBy([own, refOf(fault.part), refOf(fault.hinge)], (p) => p.id), fix: "Hold that part with a second pin or axle on another line." });
  }
  if (d.backwards.length > 0) {
    const threads = d.backwards.map((c) => view.part(view.part(c.thread!.of).record));
    out.push({ severity: "error", code: "back-driven", message: `${text} would have to turn ${threads.map(nameOf).join(", ")} from ${d.backwards[0].thread!.from}, and a thread does not turn back`, parts: [own, ...threads.map(refOf)], fix: d.backwards[0].thread!.fix });
  }
  return out;
}

// The furthest that the end of one of two parts goes past the bottom of the other's hole over a run in which they meet there.
function furthest(view: ModelView, mech: Mechanism, { states }: Run, { a, b, contact, state }: Hit): Overrun | null {
  const over = ({ moves }: State, at?: Vec3): Overrun | null => overrun(view, a, moved(a, moves[mech.bodyOf(a.id)]), b, moved(b, moves[mech.bodyOf(b.id)]), at);
  const met = over(state, contact.at);
  return met && states.reduce((most, s) => {
    const next = over(s);
    return next && next.past > most.past ? next : most;
  }, met);
}

// Two parts that meet on the way: by the volume they share, with how far an axle goes past the bottom of its hole at most, or by the depth to which a gear's teeth cut into the other by the parts' meshes, which stand half a LDU outside their solids.
function hitFinding(view: ModelView, mech: Mechanism, run: Run, hit: Hit, during: string): Finding {
  const { a, b, contact: { at, volume, teeth } } = hit;
  if (teeth === null) {
    const found = collisionFinding(a, b, volume!, at, during);
    const most = furthest(view, mech, run, hit);
    return most ? { ...found, message: `${found.message}: ${overrunText(most, "goes up to")}`, fix: `Draw ${most.inner.id} ${most.past.toFixed(1)} LDU less deep, or take one that much shorter, as long as it holds where the travel pulls it out.` } : found;
  }
  const [gear, other] = teeth.gear === a ? [a, b] : [b, a];
  const where = placeOf(at);
  return {
    severity: "error", code: "sweep-collision",
    message: `the teeth of ${nameOf(gear)} cut ${((teeth.depth + 2 * CELL) * LDU_MM).toFixed(1)} mm into ${nameOf(other)} at ${where.join(" ")} ${during}`,
    parts: [gear, other].map(refOf), fix: "Move the gear along its axle or away from that part, clear of it through its whole turn.", location: where,
  };
}

// A pressed part that something else holds up on its way back.
function fallFinding(view: ModelView, { a, b, contact: { at }, fall }: Hit, during: string): Finding {
  const { part, by } = fall!;
  const pushed = view.part(by.parts.at(-1)!);
  const on = part === a ? b : a;
  return {
    severity: "warning", code: "falls-short",
    message: `${nameOf(part)} comes to rest on ${nameOf(on)} before ${part === pushed ? "it" : nameOf(pushed)} is back on the ${by.kind} ${tiedBy(by).slice(0, -1).map((p) => nameOf(view.part(p))).join(" and ")}, ${during}`,
    parts: [part, on].map(refOf), fix: "Give it room to fall all the way back, or leave it if it is meant to rest there until it is pushed again. What passes it where it rests is not checked.", location: placeOf(at),
  };
}

// The run of what is powered that a loop ends. A motor turns on there; a hand stops.
const binding = (d: DriverMotion): Run | undefined => (isPowered(d) ? bound(d)[0] : undefined);

// What ends a driver's travel where nothing should, what it meets, and where a servo stands in it.
function sweepFindings(view: ModelView, { analysis }: Motion, d: DriverMotion, [first]: ModelView[]): Finding[] {
  const { mech } = analysis;
  const [text, own] = [driverText(view, d), refOf(view.part(d.id))];
  const out: Finding[] = [];
  const spring = d.by === "spring";
  const stuck = spring ? d.runs.find((r) => r.ends.some((e) => e?.kind === "binds")) : binding(d);
  if (stuck) {
    const { text: why, parts } = stuck.ends.find((e) => e?.kind === "binds")!;
    const refs = [own, ...parts.map((p) => refOf(view.part(p)))];
    if (spring) out.push({ severity: "warning", code: "spring-short", message: `${text} was followed only from ${stuck.at[0].toFixed(1)} to ${stuck.at.at(-1)!.toFixed(1)} LDU of its ${d.joint.range!.map((v) => v.toFixed(1)).join(" to ")} LDU, so what it moves beyond is not checked: ${why}`, parts: refs, fix: POSE_SPRING });
    else out.push({ severity: "error", code: "binds", message: `${text}${stuck.from} moves only from ${stuck.at[0].toFixed(0)} to ${stuck.at.at(-1)!.toFixed(0)} ${d.unit}: ${why}`, parts: refs, fix: "Change the lengths of the bars, so that the loop closes through the whole travel." });
  }
  const lost = d.runs.find((r) => r.ends.some((e) => e?.kind === "unswept"));
  if (lost) out.push({ severity: "error", code: "unswept", message: `${text}${lost.from} was followed from ${lost.at[0].toFixed(0)} to ${lost.at.at(-1)!.toFixed(0)} ${d.unit} without reaching an end or a full turn, so what it moves beyond is not checked`, parts: [own], fix: "Report this with the feedback skill." });
  const hits = d.runs.flatMap((r) => r.hits.map((h) => ({ r, h, pair: `${h.a.id}|${h.b.id}`, when: `when ${text}${r.from} is at ${h.at.toFixed(1)} ${d.unit}` })));
  const met = hits.filter(({ h }) => !h.fall);
  out.push(...met.map(({ r, h, when }) => hitFinding(view, mech, r, h, when)));
  out.push(...uniqueBy(hits.filter(({ h, pair }) => h.fall && !met.some((m) => m.pair === pair)), (x) => x.pair).map(({ h, when }) => fallFinding(view, h, when)));

  const bends = uniqueBy(d.runs.flatMap((r) => r.ends).filter((e) => e?.kind === "bend"), (e) => e!.text);
  for (const e of bends) out.push({ severity: "warning", code: "joint-angle", message: `${text} turns only from ${d.runs[0].at[0].toFixed(0)} to ${d.runs[0].at.at(-1)!.toFixed(0)} ${d.unit}, as far as ${e!.text}`, parts: [own, ...e!.parts.map((p) => refOf(view.part(p)))], fix: BEND_FIX });

  const dead = spring ? null : fastestOf(analysis, d);
  if (dead && dead.times > DEAD_POINT) {
    const [a, b] = [dead.joint.a, dead.joint.b].map((p) => view.part(p));
    out.push({ severity: "warning", code: "dead-point", message: `${text}${dead.run.from} brings its linkage to a dead point at ${dead.at.toFixed(0)} ${d.unit}, where ${nameOf(a)} turns on ${nameOf(b)} more than ${DEAD_POINT} times as fast as it usually does, so on the bricks the linkage may flip to its other side`, parts: [own, refOf(a), refOf(b)], fix: "Change the lengths of the bars or the travel, so that the linkage stays clear of its dead point." });
  }

  const most = view.part(d.id).catalog.motor?.travelDegrees;
  if (most !== undefined && Math.abs(d.turned) > most + SERVO_PLAY) out.push({ severity: "warning", code: "servo-range", message: `${text} would stand ${Math.round(d.turned)} degrees from its middle here, counted from the first build, and turns ${most} each way`, parts: [own], fix: "Pose what it moves within its reach, or gear it so that all its places lie within 180 degrees." });
  const off = Math.round(Math.abs(d.turned));
  if (view === first && off > 0) out.push({
    severity: "info", code: "servo-middle", message: `${text} has to stand ${off} degrees off the middle of its travel in this build, turned ${wayText(scaleVec(d.joint.axis, Math.sign(d.turned)))}, to reach the others`, parts: [own],
    fix: "Turn its output there before its shaft goes in, and say so in the text of that step.",
  });

  if (d.by === "motor" && d.runs.length > 0) {
    const speeds = mech.velocity(d.drive!.at, d.drive!.rate);
    const stops = d.runs.flatMap((r) => r.ends.flatMap((e, k): Finding[] => {
      if (!e?.met) return [];
      const { a, b, at: location, clutches } = e.met;
      const last = k === 0 ? 0 : -1;
      const { moves } = r.states.at(last)!;
      const [body, base] = [a, b].map((p) => mech.bodyOf(p.id));
      const turn = turnsOf(speeds, body, base);
      const goes = turn > STANDS ? `turns ${Math.round((r.start + r.at.at(last)!) * turn)} degrees` : `slides ${Math.round(length(subVec(movePoint(against(moves[base], moves[body]), a.position), a.position)))} LDU`;
      return [{ severity: "info", code: "clutch-stop", message: `the joint past ${areClutches(view, clutches) ? `slip clutch ${clutches.join(", ")}` : `the ${clutches.join(" and the ")}`} ${goes} from the built pose until ${e.text}`, parts: [refOf(a), refOf(b)], fix: "Move the stop to change where the joint stops.", location }];
    }));
    out.push(...uniqueBy(stops, (x) => x.message));
  }
  return out;
}

// The shock absorbers that move in no run, neither by themselves nor with a motor, a hand or another of them.
function stillSprings(view: ModelView, { analysis: { net, mech }, drivers }: Motion): Finding[] {
  const states = drivers.flatMap((d) => d.runs.flatMap((r) => r.states));
  return net.joints.filter((j) => j.spring && !states.some((s) => Math.abs(standing(mech, s, j)) > SPRINGS)).map((j) => {
    const [low, high] = j.range!.map((v) => v.toFixed(1));
    return { severity: "warning", code: "spring-short", message: `shock absorber ${nameOf(view.part(j.a))} was followed through none of its ${low} to ${high} LDU, because the check finds nothing that lets its halves move, so what it would move is not checked`, parts: [refOf(view.part(j.a))], fix: POSE_SPRING };
  });
}

// The joints drawn bent beyond their limit, driven or not, and of those whose limit nobody has measured the one that bends furthest.
function bendFindings(view: ModelView, motion: Motion): Finding[] {
  const beyond = bendsOf(view, motion.analysis.net.joints).filter((b) => b.beyond).map(({ part, limit, drawn }): Finding => {
    const own = view.part(part.record);
    return { severity: "warning", code: "joint-angle", message: `${nameOf(own)} is drawn bent by ${drawn.toFixed(1)} degrees and bends ${limit.degrees} (${limit.source})`, parts: [refOf(own)], fix: BEND_FIX };
  });
  const open = openBend(view, motion);
  if (open === null || open.degrees <= STRAIGHT) return beyond;
  const own = view.part(open.part.record);
  return [...beyond, { severity: "info", code: "joint-angle", message: `${nameOf(own)} bends by up to ${open.degrees.toFixed(0)} degrees, and nobody has measured how far it can`, parts: [refOf(own)], fix: BEND_FIX }];
}

// How far below what the model stands on a driver takes a part: of its loops an error, any other it moves a warning, but for what hangs on a string. It stands on the lowest of its parts that keep still; where none of the lowest does, as in a vehicle that rolls, nothing is below the ground.
function groundFindings(view: ModelView, an: Analysis, d: DriverMotion): Finding[] {
  if (d.by === "spring" || d.runs.length === 0) return [];
  const { mech } = an;
  const [{ at, states }] = d.runs;
  const { stator } = sidesOf(mech, d);
  const table = tableParts(view);
  const ground = tableY(view);
  const stands = new Set(table.filter((p) => lowOf(p) > ground - LEVEL).map((p) => mech.bodyOf(p.id)));
  if (![...stands].some((b) => states.every(({ moves }) => samePlace(against(moves[stator], moves[b]), STILL)))) return [];
  const lowest = (parts: PartView[]): { part: PartView; deep: number; at: number } | null => {
    let worst: { part: PartView; deep: number; at: number } | null = null;
    for (const p of parts) for (const [k, { moves }] of states.entries()) {
      const pose = moved(p, against(moves[stator], moves[mech.bodyOf(p.id)]));
      if (worldBox(p.catalog, pose).max[1] <= ground + BELOW) continue;
      const deep = lowOf(p, pose) - ground;
      if (deep > Math.max(BELOW, worst?.deep ?? 0)) worst = { part: p, deep, at: at[k] };
    }
    return worst;
  };
  const inLoops = new Set(d.drive!.stages.at(-1)!.loops.filter((j) => !mech.isPlain(j)).flatMap((j) => [mech.bodyOf(j.a), mech.bodyOf(j.b)]));
  const hung = strandHung(view);
  const [linked, others] = [true, false].map((own) => lowest(view.parts.filter((p) => inLoops.has(mech.bodyOf(p.id)) === own && (own || !hung.has(p.id)))));
  const finding = ({ part, deep, at: when }: { part: PartView; deep: number; at: number }): Pick<Finding, "message" | "parts"> => ({ message: `${nameOf(part)} goes ${deep.toFixed(1)} LDU below the ground when ${driverText(view, d)} is at ${when.toFixed(0)} ${d.unit}`, parts: [refOf(part)] });
  return [
    ...(linked ? [{ severity: "error" as const, code: "linkage-ground", ...finding(linked), fix: "Raise its lowest part or shorten the stroke." }] : []),
    ...(others ? [{ severity: "warning" as const, code: "below-ground", ...finding(others), fix: "Raise it or end its way before the ground, or leave it if it is to reach past the edge of the table." }] : []),
  ];
}

interface Fit {
  axle: PartView;
  hole: PartView;
  needed: number; // LDU
  held: number; // LDU
  left: boolean; // nothing holds it any more
  over: number; // LDU it stands past where it is held well enough
  when: string;
}

// The axles that a movement pulls out of the holes that hold them, each at its worst position. An axle that slides in several holes of one body on one line is judged by the two that hold it best.
function fitFindings(view: ModelView, { analysis: { mech }, drivers }: Motion): Finding[] {
  const joints = mech.live.map((x) => x.joint).filter((j) => j.range && (j.hold === "fit" || (j.bore && slides(j)))).map((joint) => {
    const { a, b } = joint.connection;
    const [axle, hole] = view.connector(a)!.gender === "M" ? [a, b] : [b, a];
    const [male, female] = [axle, hole].map((e) => view.connector(e)!);
    return { joint, axle: view.part(axle.part), hole: view.part(hole.part), needed: ruleOf(male, female)!.deep(male, female) };
  });
  const fits = joints.filter((x) => x.joint.hold === "fit");
  const rails = [...Map.groupBy(joints.filter((x) => x.joint.bore), (x) => `${x.axle.id}|${mech.bodyOf(x.hole.id)}`).values()];
  const worst = new Map<object, Fit>(); // by joint or rail
  const note = (key: object, fit: Fit): void => {
    if (fit.over > (worst.get(key)?.over ?? 0)) worst.set(key, fit);
  };
  for (const d of drivers) for (const r of d.runs) for (const [k, s] of r.states.entries()) {
    const when = `when ${driverText(view, d)}${r.from} is at ${r.at[k].toFixed(0)} ${d.unit}`;
    const place = ({ part, connector }: End): ReturnType<typeof worldConnector> => worldConnector(moved(view.part(part), s.moves[mech.bodyOf(part)]), view.connector({ part, connector })!);
    const heldIn = ({ connection: { a, b } }: MechanismJoint): number => Math.max(0, lineMeasure(place(a), place(b)).overlap);
    for (const x of fits) {
      const v = standing(mech, s, x.joint);
      const over = Math.max(x.joint.range![0] - v, v - x.joint.range![1]);
      if (over <= SLIP) continue;
      const held = heldIn(x.joint);
      if (tenths(held) >= tenths(x.needed)) continue; // pushed in, not pulled out
      note(x.joint, { ...x, held, left: held === 0, over, when });
    }
    for (const rail of rails) {
      if (rail.every((x) => Math.abs(standing(mech, s, x.joint)) < SLIP)) continue;
      const [best, next = best] = rail.map((x) => ({ ...x, held: heldIn(x.joint) })).sort((x, y) => y.held - x.held);
      if (tenths(next.held) < tenths(next.needed)) note(rail, { ...next, left: best.held === 0, over: next.needed - next.held + best.needed - Math.min(best.held, best.needed), when });
    }
  }
  return [...worst.values()].map(({ axle, hole, needed, held, left, when }) => ({
    severity: left ? "error" : "warning", code: "fit-slips",
    message: `the axle ${nameOf(axle)} ${left ? "leaves" : `holds only ${held.toFixed(1)} of ${needed.toFixed(1)} LDU in`} ${nameOf(hole)} ${when}`,
    parts: [refOf(axle), refOf(hole)],
    fix: "Use a longer axle, or seat it deeper at the built pose.",
  }));
}

// The guided parts that nothing holds on some side: moved GUIDE_PLAY across its slide each of the four ways, one must meet something. A coupling may hold it on one side, as teeth do, and parts fixed to each other are held by what any of them meets.
function guideFindings(view: ModelView, { net, mech }: Analysis): Finding[] {
  const openWays = (c: Connection): Vec3[] => {
    const p = view.part(c.a.part);
    const axis = mulVec(p.rotation, c.slide!);
    const side = cross(axis, Math.abs(axis[1]) < FACING ? [0, 1, 0] : [1, 0, 0]);
    const teeth = net.couplings.find((x) => x.bears?.part === p.id)?.bears!.towards;
    return [side, scaleVec(side, -1), cross(axis, side), scaleVec(cross(axis, side), -1)].map((v) => scaleVec(v, 1 / length(v))).filter((v) => {
      if (teeth && dot(v, teeth) > FACING) return false;
      const there = { rotation: p.rotation, position: addVec(p.position, scaleVec(v, GUIDE_PLAY)) };
      return !view.parts.some((q) => mech.bodyOf(q.id) !== mech.bodyOf(p.id) && boxesTouch(worldBox(p.catalog, there), worldBox(q.catalog, q)) && (overlap(p.catalog, there, q.catalog, q, 1, () => true)?.volume ?? 0) >= GUIDED);
    });
  };
  const guided = view.connections.filter((c) => c.relation === "guide");
  return [...Map.groupBy(guided, (c) => mech.bodyOf(c.a.part)).values()].flatMap((list): Finding[] => {
    const [first, ...rest] = list.map(openWays);
    const open = first.filter((v) => rest.every((ways) => ways.some((u) => dot(u, v) > FACING)));
    if (open.length === 0) return [];
    const [p, by] = [view.part(list[0].a.part), view.part(list[0].b.part)];
    return [{ severity: "warning", code: "guide-open", message: `${nameOf(p)} is not held across its slide towards ${open.map((v) => `(${[v[0], -v[1], -v[2]].map((n) => Math.round(n * 100) / 100 || 0).join(", ")})`).join(" and ")}: nothing stands within ${GUIDE_PLAY} LDU`, parts: [refOf(p), refOf(by)], fix: "Put a smooth face of the frame against that side." }];
  });
}

// The movements in which a friction pin turns and nothing drives.
const folds = (view: ModelView, { mech, at, movements }: Analysis): Movement[] => movements.filter((m) => {
  if (m.held !== "friction") return false;
  const v = mech.velocity(at, m.motion);
  return mech.live.some(({ joint: j, a, b }) => turnsOf(v, a, b) > TURNS && heldBy(view, j.connection) === "friction");
});

const partsIn = ({ mech }: Analysis, m: Movement): PartView[] => m.bodies.flatMap((b) => mech.partsOf(b));

// The movements of a kind that every build has, each with its largest part, those of bare parts left out. Another build has a movement when that part moves in one of the kind there.
function inEveryBuild(view: ModelView, an: Analysis, builds: ModelView[], kind: (view: ModelView, an: Analysis) => Movement[]): { movement: Movement; largest: PartView; others: number }[] {
  const elsewhere = builds.filter((b) => b !== view).map((b) => {
    const { analysis } = readingOf(b);
    return new Set(kind(b, analysis).flatMap((m) => partsIn(analysis, m).map((p) => p.id)));
  });
  return kind(view, an).flatMap((movement) => {
    const parts = partsIn(an, movement);
    const largest = heaviest(parts);
    return parts.every(isBare) || !elsewhere.every((ids) => ids.has(largest.id)) ? [] : [{ movement, largest, others: parts.length - 1 }];
  });
}

const withOthers = ({ largest, others }: { largest: PartView; others: number }): string => `${nameOf(largest)}${others > 0 ? ` with ${others} more part(s)` : ""}`;

// What only friction pins hold, in every build.
function foldFinding(view: ModelView, an: Analysis, builds: ModelView[]): Finding[] {
  const folding = inEveryBuild(view, an, builds, folds).sort((x, y) => y.others - x.others);
  if (folding.length === 0) return [];
  return [{
    severity: "info", code: "can-fold",
    message: `${folding.length} group(s) can turn or fold against the rest, held by friction alone: ${few(folding.map(withOthers))}`,
    parts: folding.map((x) => refOf(x.largest)),
    fix: "Brace each on a second line, or leave it if it is meant to move.",
  }];
}

// What hangs on a part that a motor, a hand or a cylinder moves, but for what is balanced on its hinge, as a wheel is, and does not swing.
function swingFinding(view: ModelView, an: Analysis, { trains }: MotionReport): Finding[] {
  const carried = new Set(trains.flatMap((t) => t.moves));
  const hanging = an.movements.filter((m) => m.held === "hangs").map((m) => ({ parts: partsIn(an, m), hinge: an.mech.coords[m.coord].joint }))
    .filter(({ parts, hinge }) => parts.some((p) => carried.has(p.id)) && !parts.every(isBare) && length(armOf(parts, hinge)) > BALANCED).map(({ parts }) => ({ largest: heaviest(parts), others: parts.length - 1 }));
  if (hanging.length === 0) return [];
  return [{
    severity: "info", code: "swing",
    message: `${hanging.length} group(s) hang on what a drive moves and stay level in the check, which does not follow how they swing: ${few(hanging.map(withOthers))}`,
    parts: hanging.map((x) => refOf(x.largest)),
    fix: "Move the drive slowly on the bricks and see that nothing swings into another part.",
  }];
}

// What nothing drives or holds, in every build, but for what a loose drive is named for.
function looseFindings(view: ModelView, { analysis, drivers }: Motion, builds: ModelView[]): Finding[] {
  const named = new Set(drivers.map((d) => (d.fault?.kind === "loose" ? d.fault.movement : null)));
  return inEveryBuild(view, analysis, builds, (_, { movements }) => movements.filter((m) => m.held === "free")).filter((x) => !named.has(x.movement)).map((x) => ({
    severity: "warning", code: "loose",
    message: `${withOthers(x)} can move by itself: nothing drives or holds it`,
    parts: [refOf(x.largest)],
    fix: "Hold it with a second pin or axle on another line, or say what does: `function` on the part a hand turns, `to` on the string. Leave it if it is meant to swing.",
  }));
}

// What a relation by place pushes one way and nothing brings back, by the body. Another relation brings it back only where it touches at some position that a drive takes it to; where nothing is followed any other counts.
function returnFindings(view: ModelView, { analysis: { mech, stays }, drivers }: Motion): Finding[] {
  const states = drivers.flatMap((d) => d.runs.flatMap((r) => r.states));
  const touches = (c: Coupling): boolean => states.length === 0 || states.some(({ moves }) => c.gap!((p) => moves[mech.bodyOf(p)]) <= CLOSES);
  const left = [...stays].flatMap(([c, ways]) => (ways.some((others) => !others.some(touches)) ? [c] : []));
  return [...Map.groupBy(left, (c) => mech.bodyOf(c.parts.at(-1)!)).values()].map((own) => {
    const [{ kind, parts }] = own;
    const pushed = view.part(parts.at(-1)!);
    const by = [...new Set(own.flatMap((c) => tiedBy(c).slice(0, -1)))].map((p) => view.part(p));
    return {
      severity: "warning", code: "no-return", message: `the ${kind} ${by.map(nameOf).join(" and ")} only ${by.length > 1 ? "push" : "pushes"} ${nameOf(pushed)}, and neither its weight nor a spring presses it on, so it stays where it was pushed to`,
      parts: [pushed, ...by].map(refOf), fix: `Turn the two so that it falls back by its weight, let a spring press it on, or state what draws it back, as \`lookup part ${by[0].part}\` says.`,
    };
  });
}

// Whether a drive moves more in a build than what only passes its turn on, by its speeds as drawn there. Where it is locked or loose, which that build says itself, it counts as if it did.
function movesLoad(view: ModelView, { analysis: { mech }, drivers }: { analysis: Analysis; drivers: Driver[] }, id: string): boolean {
  const d = drivers.find((x) => x.by !== "spring" && x.id === id);
  if (!d) return false;
  if (!d.drive || d.fault) return true;
  const v = mech.velocity(d.drive.at, d.drive.rate);
  const { stator } = sidesOf(mech, d);
  const passes = passesOn(view);
  return mech.ids.some((_, b) => goesAgainst(mech, v, b, stator) && mech.partsOf(b).some((p) => p.record !== id && !passes(p)));
}

// The parts that name a function and move nothing: with nothing on the output or no joint for a hand, or in every build with nothing behind it but shafts and gears. A drive that is locked, bound or loose has that error alone.
function stillFindings(view: ModelView, motion: Motion, builds: ModelView[]): Finding[] {
  const { analysis: { net }, drivers } = motion;
  const finding = (p: PartView, severity: Finding["severity"], why: string): Finding => ({
    severity, code: "function-still", message: `${p.catalog.motor ? "motor " : ""}${nameOf(p)} names the function "${p.function}" and ${why}`,
    parts: [{ ...refOf(p), ...(p.catalog.motor ? { connector: p.catalog.motor.output } : {}) }], fix: "Connect its drive to what it is to move, or take the function off.",
  });
  return view.parts.filter((p) => p.function !== undefined && p.id === p.record).flatMap((p) => {
    if (!net.joints.some((j) => (p.catalog.motor ? j.motor === p.id : j.hands.includes(p.id) || j.pushed?.part === p.id))) return [finding(p, "error", p.catalog.motor ? "nothing is on its output" : "no joint lets a hand move it")];
    const d = drivers.find((x) => x.id === p.id)!;
    return d.fault === null && !binding(d) && !builds.some((b) => movesLoad(b, b === view ? motion : readingOf(b), p.id)) ? [finding(p, "warning", `moves nothing but ${d.by === "push" ? "itself" : "its own shaft"}`)] : [];
  });
}

// Motors without a function that have no train or load, gears that turn for nothing, and what the sweeps leave out.
function idleFindings(view: ModelView, { analysis: { net, mech, movements }, drivers }: Motion): Finding[] {
  const out: Finding[] = [];
  for (const p of view.parts) if (p.catalog.motor && p.function === undefined && !net.joints.some((j) => j.motor === p.id)) {
    out.push({ severity: "warning", code: "motor-idle", message: `motor ${nameOf(p)} has nothing on its output ${p.catalog.motor.output}`, parts: [{ ...refOf(p), connector: p.catalog.motor.output }], fix: "Attach an axle to the motor output." });
  }
  for (const { links } of net.loops) out.push({ severity: "warning", code: "tread-unswept", message: `the ${links.length} links from ${links[0].id} do not move in the motion sweep, so the tread is only checked in its assembled pose`, parts: links.slice(0, MAX_NAMED).map(refOf), fix: "Run the track by hand on the physical model." });
  const turned = new Set(drivers.flatMap((d) => d.train?.moves ?? []));
  const coupled = new Set(net.couplings.flatMap((c) => c.parts).map((p) => mech.bodyOf(p)));
  for (const m of movements) {
    const parts = m.bodies.flatMap((b) => mech.partsOf(b));
    if (m.held === "driven" || m.bodies.some((b) => coupled.has(b)) || !parts.every(isBare) || !parts.some((p) => p.catalog.gear) || parts.some((p) => turned.has(p.id))) continue;
    out.push({ severity: "warning", code: "free-spin", message: `${parts.map(nameOf).join(", ")} can turn freely and drive nothing`, parts: parts.map(refOf), fix: "Mesh the gear, add a load, or lock it with an axle hole." });
  }
  const passes = passesOn(view);
  const idle = drivers.filter((d) => d.by === "motor" && d.train!.function === null && d.runs.length > 0 && d.train!.actuators.length === 0 && d.train!.moves.every((id) => passes(view.part(id)))).map((d) => view.part(d.id));
  if (idle.length > 0) out.push({ severity: "info", code: "idle-train", message: `${idle.length} motor(s) turn only shafts and gears, a train that ends before its load: ${idle.map(nameOf).join(", ")}`, parts: idle.map(refOf), fix: "Carry the train on to what it is to move, or leave it if the shaft is the function." });
  const why = ["moves internally", ...kit().motion.flatMap((k) => k.unfollowed?.text ?? []).sort()]; // for any of these
  for (const p of unmodelledOf(view)) out.push({ severity: "warning", code: "unmodelled", message: `${p.id} (${p.part} ${p.catalog.name}) ${[why.slice(0, -1).join(", "), why.at(-1)].filter(Boolean).join(" or ")}; kinematics treats it as one rigid part`, parts: [refOf(p)], fix: "Check this mechanism by hand; the kinematics report does not cover it." });
  return out;
}

// The parts that move in themselves or by a kind of motion, and lack the data to follow them. What one kind cannot follow another may.
function unmodelledOf(view: ModelView): PartView[] {
  const { motion } = kit();
  const follows = (k: MotionKind, { id }: PartView): boolean => k.couplings(view).some((c) => tiedBy(c).includes(id));
  return view.parts.filter((p) => {
    const { joint, slide, differential, connectors } = p.catalog;
    if (differential) return !connectors.some((c) => c.type === "spindle");
    const spring = getPart(p.part).joint?.kind === "spring";
    return joint?.kind === "toggle" || (spring && !slide && !getPart(p.part).bodies) || motion.some((k) => k.unfollowed?.is(p) && !motion.some((other) => other !== k && follows(other, p)));
  });
}

function freedomOf(view: ModelView, { mech }: Analysis, { coord, held, bodies }: Movement): Freedom {
  const { joint, kind } = mech.coords[coord];
  const child = mech.partsOf(mech.tree.findIndex((e) => e?.joint === joint));
  const name = `${nameOf(heaviest(child))}${child.length > 1 ? ` with ${child.length - 1} more part(s)` : ""}`;
  const does = kind === "slide" ? "slides" : "turns";
  const drive = held !== "driven" ? null : (joint.motor ?? joint.pushed?.part ?? joint.hands[0] ?? (joint.spring ? joint.a : null));
  return {
    name: held === "differential" ? "the two sides of a differential turn apart" : joint.motor ? `motor ${nameOf(view.part(joint.motor))} turns ${name}` : joint.pushed ? `the ${joint.pushed.by} ${nameOf(view.part(joint.pushed.part))} moves ${name}` : joint.hands.length > 0 ? `a hand moves ${joint.hands.map((id) => nameOf(view.part(id))).join(" or ")}` : joint.spring ? `${nameOf(view.part(joint.a))} springs` : `${name} ${does}`,
    drive, held, parts: bodies.flatMap((b) => mech.partsOf(b).map((p) => p.id)),
  };
}

function reportOf(view: ModelView, motion: Motion): MotionReport {
  const { analysis, drivers } = motion;
  const { net, mech, movements } = analysis;
  const trains = drivers.flatMap((d) => (d.train ? [{ ...d.train, ...doesOf(view, motion, d) }] : []));
  return {
    bodies: [...net.bodies()].map(([id, parts]) => ({ id, parts: parts.map((p) => p.id) })),
    joints: mech.live.map(({ joint: j, a, b }) => ({ bodies: [mech.ids[a], mech.ids[b]], kind: j.type, friction: j.hold === "friction", parts: [j.connection.a, j.connection.b], point: j.point, axis: j.axis })),
    meshes: kit().motion.flatMap((k) => k.reports?.(view) ?? []),
    treads: net.loops.map((l) => ({ links: l.links.length, closed: l.closed, sprockets: l.sprockets.map((s) => s.id), seats: Object.fromEntries(l.seats) })),
    freedoms: movements.map((m) => freedomOf(view, analysis, m)),
    trains,
    loads: loadsOf(view, trains, analysis),
  };
}

// A line for the load of each motor. Where another part than the one it names lies on the way to a wheel and can pass its limit, that has a line too.
function loadFindings(view: ModelView, analysis: Analysis, { loads, trains }: MotionReport): Finding[] {
  const skidOf = skidsOf(view, analysis, trains);
  const driving = loadsOf(view, trains, analysis, (x) => exposed(x) && skidOf(x) !== null).filter((x) => !loads.some((l) => l.driver === x.driver && l.part === x.part));
  return [...loads, ...driving].map((l) => loadFinding(view, l, skidOf(l)));
}

// `builds`: as solveMotion takes them.
export function checkMotion(view: ModelView, builds: ModelView[] = [view]): CheckReport<MotionReport> {
  const motion = solveMotion(view, builds);
  const { analysis, locks, drivers, drawnOff } = motion;
  const report = reportOf(view, motion);
  const off: Finding[] = drawnOff ? [{
    severity: "warning", code: "drawn-off",
    message: `the drawing is out by ${drawnOff.by.toFixed(2)} LDU between ${nameOf(drawnOff.a)} and ${nameOf(drawnOff.b)}, and drawn exactly like this something could not move all the way; it was checked with that much play`,
    parts: [drawnOff.a, drawnOff.b].map(refOf), fix: "Draw the two on one line.",
  }] : [];
  const passed = new Map(drivers.flatMap((d) => d.runs.flatMap((r) => r.passed)).sort((x, y) => x.volume - y.volume).map((p) => [`${p.a.id}|${p.b.id}`, p])); // the most of each pair
  for (const [{ a, b, by }, own] of Map.groupBy(passed.values(), (p) => p.out)) {
    const most = own.reduce((x, y) => (y.volume > x.volume ? y : x));
    off.push({
      severity: "info", code: "drawn-off",
      message: `${nameOf(a)} and ${nameOf(b)} are drawn ${by.toFixed(2)} LDU out of one another, and for that ${own.length} slight ${own.length === 1 ? "overlap" : "overlaps"} on the way of what they join ${own.length === 1 ? "is" : "are"} no error: at most ${most.volume.toFixed(1)} LDU^3, of ${nameOf(most.a)} and ${nameOf(most.b)}`,
      parts: [a, b].map(refOf), fix: "Draw the two on one line to have what moves there checked as the rest.",
    });
  }
  const findings = [
    ...placedFindings(view), ...off, ...locks.map((l) => lockFinding(view, l)),
    ...drivers.flatMap((d) => [...driveFindings(view, d), ...sweepFindings(view, motion, d, builds), ...groundFindings(view, analysis, d)]),
    ...bendFindings(view, motion), ...fitFindings(view, motion), ...guideFindings(view, analysis), ...looseFindings(view, motion, builds), ...returnFindings(view, motion), ...foldFinding(view, analysis, builds), ...swingFinding(view, analysis, report), ...stillFindings(view, motion, builds), ...idleFindings(view, motion), ...kit().motion.flatMap((k) => k.swept?.(view, motion) ?? []), ...stillSprings(view, motion),
    ...loadFindings(view, analysis, report), ...frameFindings(view, motion),
  ];
  return checkReport("kinematics", findings, report);
}
