// Turns the poses that the motion check solves for each motor and each hand into the moves the viewer plays.
import { createHash } from "node:crypto";
import { Matrix4, Quaternion, Vector3 } from "three";
import { SCALE } from "../checks/mechanism/network.ts";
import { follow, frameOfBoth } from "../checks/mechanism/solver.ts";
import type { Analysis, Mechanism, State } from "../checks/mechanism/solver.ts";
import { against, comesRound, samePlace, sidesOf, solveMotion } from "../checks/mechanism/sweep.ts";
import type { DriverMotion } from "../checks/mechanism/sweep.ts";
import type { Train } from "../checks/motion.ts";
import { worldBox } from "../checks/overlap.ts";
import type { Box } from "../checks/overlap.ts";
import { strandHung, tableParts } from "../checks/stability.ts";
import { ModelView, sameLine } from "../checks/view.ts";
import type { Line, PartView } from "../checks/view.ts";
import type { ModelJson } from "../dsl/export.ts";
import { LINE_TOLERANCE } from "../dsl/seat.ts";
import { cross, dot, LDU_MM, length, movePoint, mulMat, rotationAbout, scaleVec, STILL, subVec } from "../math.ts";
import type { RigidMove, Vec3 } from "../math.ts";
import { rounded } from "./steps.ts";
import type { MotionBody, MotionReel, MotionTrain, ViewerStrand } from "./types.ts";

const PARALLEL_SINE = 0.01; // sine of the angle two directions may differ by
const UP: Vec3 = [0, 1, 0];
const ON_AXIS = 1; // LDU: strand points this close to the drum axis are not on its surface
const EVEN = 0.02; // degrees a hinge may stray from an even turn, and LDU its body may slide, to be played as one turn at a rate
const OWN_TURN = 360; // degrees a body on a path turns about its own line above which that turn is played apart from the path
const FAST = 90; // degrees between two positions above which a turn cannot be interpolated
const BACK = 0.01; // LDU and degrees within which a path is back where it began
const POSITIONS = 100; // of a path between two ends, at most: a longer sweep keeps every second, third and so on
const DEGREES = 180 / Math.PI;

// A body and the joint it hangs on, seen from the driver's own side.
interface Hung {
  body: number;
  parent: number | null; // the body it hangs on; null for the root of a tree of its own
  hinged: boolean; // it only turns about its line and slides along it
  line: Line | null; // of its hinge, its slide or its shaft, as built; null on a ball
  turn: (s: State) => number; // degrees about that line against its parent
  slide: (s: State) => number; // LDU along it
  spin: (s: State) => number; // degrees about that line with those its parent passes on, on one line with it or through a universal or constant-velocity joint
}

// Where a body on a path stands once its own turn is taken off.
interface Frame {
  turn: Quaternion;
  centre: Vector3; // where the middle of its boxes stands
}

// The bodies of a mechanism, each after the one it hangs on: first those joined to the driver's own side, then every other tree.
function outwards(mech: Mechanism, stator: number): Hung[] {
  const none = (): number => 0;
  const seen = new Set<number>();
  return [stator, ...mech.tree.flatMap((e, b) => (e ? [] : [b]))].flatMap((first) => {
    if (seen.has(first)) return [];
    seen.add(first);
    const own: Hung[] = [{ body: first, parent: null, hinged: false, line: null, turn: none, slide: none, spin: none }];
    for (const on of own) mech.tree.forEach((e, child) => {
      if (!e || (child !== on.body && e.parent !== on.body)) return;
      const [body, way] = e.parent === on.body ? [child, e.sign] : [e.parent, -e.sign];
      if (seen.has(body)) return;
      seen.add(body);
      const read = (kind: "turn" | "slide", unit: number) => {
        const c = e.coords.find((x) => mech.coords[x].kind === kind);
        return (s: State): number => (c === undefined ? 0 : way * s.q[c] * unit);
      };
      const { joint } = e;
      const bent = joint.type === "universal" || joint.type === "cv";
      const hinged = !bent && joint.type !== "ball";
      const [a, b] = [joint.axis, bent ? joint.axisB : joint.axis].map((axis): Line => ({ point: joint.point, axis }));
      const [near, line] = way === 1 ? [a, b] : [b, a];
      const turn = read("turn", DEGREES / SCALE);
      const passed = on.line && sameLine(on.line, near, LINE_TOLERANCE) ? Math.sign(dot(on.line.axis, near.axis)) : 0;
      own.push({ body, parent: on.body, hinged, line: hinged || bent ? line : null, turn, slide: read("slide", 1), spin: passed === 0 ? turn : (s) => turn(s) + passed * on.spin(s) });
    });
    return own;
  });
}

const aboutLine = ({ point, axis }: Line, degrees: number): RigidMove => {
  const rotation = rotationAbout(axis, degrees);
  return { rotation, shift: subVec(point, movePoint({ rotation, shift: [0, 0, 0] }, point)) };
};

// The moves of a driver, and which of its bodies carries each body of the mechanism: null for one that stands still against the driver's own side.
interface Played {
  bodies: MotionBody[];
  carriers: Map<number, number | null>;
  at: number[];
  period: number | null;
}

// A body hinged on the one that carries it and turning evenly is played as that turn; one that keeps still against it is part of it; any other goes on a path of its own, seen from the driver's own side.
function played(an: Analysis, d: DriverMotion, middle: (body: number) => Vec3): Played {
  const { mech } = an;
  const [run] = d.runs;
  const { stator } = sidesOf(mech, d);
  const hung = outwards(mech, stator);
  const turnsOn = comesRound(run);
  const [still, every] = [run.at.indexOf(0), turnsOn ? 1 : Math.ceil(run.at.length / POSITIONS)];
  const kept = run.at.flatMap((_, k) => ((k - still) % every === 0 || k === 0 || k === run.at.length - 1 ? [k] : []));
  let [at, states, period] = [kept.map((k) => run.at[k]), kept.map((k) => run.states[k]), null as number | null];
  const span = at.at(-1)! - at[0];
  const seen = (s: State, body: number): RigidMove => against(s.moves[stator], s.moves[body]);
  const bodies: MotionBody[] = [];
  const carriers = new Map<number, number | null>();
  const even = new Map<number, number>(); // degrees per unit of the driver of each body played as a turn
  const paths: { path: NonNullable<MotionBody["path"]>; frame: (s: State, at: number) => Frame }[] = [];
  for (const { body, parent, hinged, line, turn, slide, spin } of hung) {
    if (run.states.every((s) => samePlace(seen(s, body), STILL))) {
      carriers.set(body, null);
      continue;
    }
    const turns = run.states.map(turn);
    const per = span === 0 ? 0 : (turns.at(-1)! - turns[0]) / span;
    if (hinged && run.states.every((s, k) => Math.abs(slide(s)) < EVEN && Math.abs(turns[k] - per * run.at[k]) < EVEN)) {
      const on = carriers.get(parent!)!;
      if (turns.every((v) => Math.abs(v) < EVEN)) carriers.set(body, on);
      else {
        carriers.set(body, bodies.push({ parts: [], strands: [], on, turn: { point: line!.point, axis: line!.axis, per }, path: null }) - 1);
        even.set(body, per);
      }
      continue;
    }
    const spun = states.map(spin);
    const spins = spun.at(-1)! - spun[0];
    const own = Math.abs(spins) > OWN_TURN ? line : null;
    const fast = spun.some((v, k) => k > 0 && Math.abs(v - spun[k - 1]) > FAST);
    const centre = middle(body);
    const path = { centre, frames: [] };
    paths.push({
      path,
      frame: (s, x) => {
        const m = seen(s, body);
        const off = own ? aboutLine(own, -(fast ? spin(s) : (spins / span) * x)) : STILL;
        const r = mulMat(m.rotation, off.rotation);
        return {
          turn: new Quaternion().setFromRotationMatrix(new Matrix4().set(r[0], r[1], r[2], 0, r[3], r[4], r[5], 0, r[6], r[7], r[8], 0, 0, 0, 0, 1)),
          centre: new Vector3(...movePoint(m, movePoint(off, centre))),
        };
      },
    });
    carriers.set(body, bodies.push({ parts: [], strands: [], on: null, turn: own && { point: own.point, axis: own.axis, per: spins / span }, path }) - 1);
  }
  if (paths.length === 0) return { bodies, carriers, at: [], period: null };

  if (turnsOn) {
    const isBack = (s: State, x: number): boolean => paths.every(({ frame }) => {
      const [a, b] = [frame(s, x), frame(states[0], at[0])];
      return a.centre.distanceTo(b.centre) <= BACK && a.turn.angleTo(b.turn) * DEGREES <= BACK;
    });
    const round = loopTurn(mech, d, hung, even);
    if (isBack(states.at(-1)!, at.at(-1)!)) period = at.at(-1)!;
    else if (round !== null && round < span) {
      const k = at.findLastIndex((x) => x < round);
      const { state } = follow(an, d.drive!, states[k], ((round - at[k]) / DEGREES) * SCALE);
      if (isBack(state, round)) [at, states, period] = [[...at.slice(0, k + 1), round], [...states.slice(0, k + 1), state], round];
    }
  }
  for (const { path, frame } of paths) {
    let last = new Quaternion();
    path.frames = states.map((s, k) => {
      const { turn, centre } = frame(s, at[k]);
      last = turn.dot(last) < 0 ? new Quaternion(-turn.x, -turn.y, -turn.z, -turn.w) : turn;
      return [...last.toArray().map((v) => rounded(v, 5)), ...centre.toArray().map((v) => rounded(v, 3))];
    });
  }
  return { bodies, carriers, at, period };
}

// The degrees of a driver in which the slowest hinge on its loops that comes round does so; null where none does.
function loopTurn(mech: Mechanism, d: DriverMotion, hung: Hung[], even: Map<number, number>): number | null {
  const parents = new Map(hung.map((h) => [h.body, h.parent]));
  const up = (part: string): number[] => {
    const out: number[] = [];
    for (let b: number | null = mech.bodyOf(part); b !== null; b = parents.get(b)!) out.push(b);
    return out;
  };
  const rates = d.drive!.stages.at(-1)!.loops.filter((j) => !mech.isPlain(j)).flatMap((j) => {
    const [a, b] = [up(j.a), up(j.b)];
    return [...a.filter((x) => !b.includes(x)), ...b.filter((x) => !a.includes(x))].flatMap((x) => even.get(x) ?? []);
  });
  const { at } = d.runs[0];
  const round = rates.map((r) => 360 / Math.abs(r)).filter((x) => x <= at.at(-1)! - at[0]);
  return round.length === 0 ? null : Math.max(...round);
}

const TEXTS = new Set(["name", "label", "text", "steps"]);

// What the moves of a model follow from. Neither a text nor a name moves anything, so a model and its translation have one key: a part is told by its place among the parts.
function motionKey(json: ModelJson, indexOf: Map<string, number>, strands: ViewerStrand[], poses: ModelView[]): string {
  const hash = createHash("sha256");
  for (const build of [json, ...poses.map((p) => p.json)]) {
    const place = new Map(build.parts.map((p, i) => [p.id, `#${i}`]));
    hash.update(JSON.stringify(build, (key, v: unknown) => (TEXTS.has(key) ? undefined : key === "function" ? v !== undefined : typeof v === "string" ? (place.get(v) ?? v) : v)));
  }
  return hash.update(JSON.stringify([[...indexOf.values()], strands])).digest("hex");
}

const solved = new Map<string, { by: number; train: MotionTrain }[]>(); // by motionKey, each train with the place of the part that drives it

// The moves of a model, each train named by the function of the part that drives it.
export function motionOf(json: ModelJson, indexOf: Map<string, number>, strands: ViewerStrand[], poses: ModelView[] = []): MotionTrain[] {
  const key = motionKey(json, indexOf, strands, poses);
  const view = new ModelView(json);
  const trains = solved.get(key) ?? trainsOf(view, indexOf, strands, poses);
  solved.set(key, trains);
  return trains.map(({ by, train }) => ({ ...train, name: view.parts[by].function ?? null }));
}

// `indexOf` maps each part's and each body's id to its instance. `poses`: the model's further builds, which say where a servo stands in its travel. Each motor, each hand and each joint that moves by itself makes a train of the bodies that move against the side it stands on. The ground is the body turning about a vertical axis that holds every part touching the table; one turning about a horizontal axis rolls on the table and holds nothing. A part bent between others goes with the part it starts at, one that runs round two with what bears both. Any other strand and its hung parts go with the body that carries its start part; one that starts on the line its body turns about is wound on it and stays with what carries that body: see reelOf.
function trainsOf(view: ModelView, indexOf: Map<string, number>, strands: ViewerStrand[], poses: ModelView[]): { by: number; train: MotionTrain }[] {
  const { analysis: an, drivers } = solveMotion(view, [view, ...poses]);
  const hung = strandHung(view);
  const standing = tableParts(view);
  const floor = standing.length > 0 ? Math.max(...standing.map((p) => worldBox(p.catalog, p).max[1])) : null;
  const instance = (id: string): number => indexOf.get(id)!;
  const startOf = (id: string): number => instance(view.part(id).record); // a strand starts at a part's body 0
  const middle = (body: number): Vec3 => {
    const boxes = view.parts.filter((p) => an.mech.bodyOf(p.id) === body).map((p) => worldBox(p.catalog, p));
    return [0, 1, 2].map((k) => (Math.min(...boxes.map((b) => b.min[k])) + Math.max(...boxes.map((b) => b.max[k]))) / 2) as Vec3;
  };

  const trainOf = (d: DriverMotion, train: Train): MotionTrain => {
    const { bodies, carriers, at, period } = d.runs.length > 0 ? played(an, d, middle) : { bodies: [], carriers: new Map<number, null>(), at: [], period: null };
    const carrier = new Map(view.parts.map((p) => [p.id, hung.has(p.id) ? null : (carriers.get(an.mech.bodyOf(p.id)) ?? null)]));
    for (const [id, k] of carrier) if (k !== null) bodies[k].parts.push(instance(id));
    const partAt = (i: number | null): PartView | undefined => view.parts.find((p) => p.id === p.record && instance(p.id) === i);
    const reels = strands.flatMap((s, strand): MotionReel[] => {
      const start = partAt(s.start);
      if (s.shape !== undefined) {
        const [from, to] = [start!, partAt(s.round ?? s.start)!].map((p) => an.mech.bodyOf(p.id));
        const k = carriers.get(from === to ? from : frameOfBoth(an.mech, from, to)) ?? null;
        if (k !== null) bodies[k].strands.push(strand);
        return [];
      }
      const body = start ? carrier.get(start.id)! : null;
      if (body === null) return [];
      const ids = [...hung].filter(([, by]) => startOf(by.b.part) === s.start).map(([id]) => id);
      const { turn, path, on } = bodies[body];
      if (!turn || path || !onLine(s.points[0], turn)) {
        bodies[body].strands.push(strand);
        bodies[body].parts = [...new Set([...bodies[body].parts, ...ids.map(instance)])];
        return [];
      }
      if (on !== null) bodies[on].strands.push(strand);
      const reel = reelOf(s, turn, ids.map((id) => worldBox(view.part(id).catalog, view.part(id))), floor);
      return reel ? [{ body, strand, parts: ids.map(instance), ...reel }] : [];
    });
    const ground = bodies.findIndex(({ turn, path, parts }) => turn && !path && length(cross(turn.axis, UP)) < PARALLEL_SINE && standing.length > 0 && standing.every((p) => parts.includes(instance(p.id))));
    const [ram] = train.actuators;
    return {
      driver: instance(train.driver), hand: train.hand, name: null, noLoadRpm: train.noLoadRpm, unit: train.unit, travel: train.travel, locked: train.locked,
      at, period, bodies,
      shafts: train.shafts.flatMap(({ body, rpm, ratio, terminal }) => {
        const k = carriers.get(an.mech.bodyOf(body)) ?? null;
        return k === null ? [] : [{ body: k, rpm, ratio, terminal }];
      }),
      stroke: ram ? { mm: (ram.stroke[1] - ram.stroke[0]) * LDU_MM, mmPerSecond: ram.mmPerSecond, seconds: ram.mmPerSecond > 0 ? ((ram.stroke[1] - ram.stroke[0]) * LDU_MM) / ram.mmPerSecond : 0 } : null,
      reels, ground: ground < 0 ? null : ground,
    };
  };
  return drivers.flatMap((d) => (d.train ? [{ by: view.parts.findIndex((p) => p.id === d.id), train: trainOf(d, d.train) }] : []));
}

const offLine = (q: Vec3, { point, axis }: Line): Vec3 => {
  const d = subVec(q, point);
  return subVec(d, scaleVec(axis, dot(d, axis)));
};
export const onLine = (q: Vec3 | undefined, line: Line): boolean => q !== undefined && length(offLine(q, line)) <= ON_AXIS;

// How far a strand runs out per radian that the drum it starts at turns about a line, LDU: its first point off the line is where it leaves the drum surface, whose speed along the strand there it takes. Null for a strand that turning the drum does not wind.
export function runOut(points: Vec3[], drum: Line): number | null {
  const leave = points.findIndex((q) => !onLine(q, drum));
  if (leave < 0 || leave === points.length - 1) return null;
  const toward = subVec(points[leave + 1], points[leave]);
  return dot(cross(drum.axis, offLine(points[leave], drum)), toward) / length(toward) || null;
}

// The last segment of a strand, on which parts hang, LDU: its length as built, and that at which the top of the hung parts reaches its first point and they or the strand's end the table; max: null where it does not lead down to one.
export function dropOf(points: Vec3[], hung: Box[], floor: number | null): { free: number; min: number; max: number | null } {
  const [from, end] = [points.at(-2)!, points.at(-1)!];
  const along = subVec(end, from);
  const free = length(along);
  const d = scaleVec(along, 1 / free);
  const corners = hung.flatMap((b) => [0, 1, 2, 3, 4, 5, 6, 7].map((k): Vec3 => [(k & 1 ? b.max : b.min)[0], (k & 2 ? b.max : b.min)[1], (k & 4 ? b.max : b.min)[2]]));
  const min = Math.max(0, ...corners.map((c) => dot(subVec(end, c), d)));
  const room = floor === null || d[1] <= 1e-6 ? null : Math.min(...[end, ...corners].map((c) => (floor - c[1]) / d[1]));
  return { free, min: Math.min(min, free), max: room === null ? null : free + Math.max(0, room) };
}

// A strand wound on a drum: only its last segment changes length. Null for a strand that turning the drum does not wind.
function reelOf(s: ViewerStrand, drum: NonNullable<MotionBody["turn"]>, hung: Box[], floor: number | null): Omit<MotionReel, "body" | "strand" | "parts"> | null {
  const out = runOut(s.points, drum);
  if (out === null) return null;
  const { min, max } = dropOf(s.points, hung, floor);
  return { payout: (out * drum.per) / DEGREES, from: s.points.at(-2)!, to: s.points.at(-1)!, min, max };
}
