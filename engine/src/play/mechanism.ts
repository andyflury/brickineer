// The movements of a model as a 3D Builds page holds them: its bodies, a tree of joints from the one that stands on the table outwards, the joints that close its loops, its strings, and a slider for each function of a motor, of a hand and of a joint that moves by itself. All of it is read from the motion the checks solve.
import { EMPTY, voxelsOf } from "../catalog/voxels.ts";
import { gramsOf, heaviest, weigh } from "../checks/mass.ts";
import { SCALE, turnsOnLine } from "../checks/mechanism/network.ts";
import type { MechanismJoint } from "../checks/mechanism/network.ts";
import { frameOfBoth, jointSpeed } from "../checks/mechanism/solver.ts";
import type { Analysis, Held, State, Velocity } from "../checks/mechanism/solver.ts";
import { against, comesRound, sidesOf, solveMotion } from "../checks/mechanism/sweep.ts";
import type { DriverMotion, Run } from "../checks/mechanism/sweep.ts";
import type { Train } from "../checks/motion.ts";
import { worldBox } from "../checks/overlap.ts";
import { heldByStrings, strandHung, strandOf, tableParts, tableY } from "../checks/stability.ts";
import { sameLine } from "../checks/view.ts";
import type { ModelView, PartView } from "../checks/view.ts";
import { LINE_TOLERANCE } from "../dsl/seat.ts";
import { kit } from "../kit.ts";
import { cross, dot, LDU_MM, length, movePoint, mulVec, scaleVec, sineAxis, subVec, transpose } from "../math.ts";
import type { Vec3 } from "../math.ts";
import type { Language } from "../settings.ts";
import { dropOf, onLine, runOut } from "../viewer/motion.ts";
import { partName } from "../viewer/names.ts";
import { STRINGS } from "../viewer/strings.ts";

const HAND_NCM = 50; // of a hand on a crank, an assumption
const HAND_N = 20; // of a hand that pushes, an assumption, and of a joint that moves by itself
const HAND_TURN = 180; // degrees a second of a hand on a crank
const HAND_PUSH = 40; // mm a second of a hand that pushes and of a joint that moves by itself
const ROUND = 720; // degrees either way of a slider whose drive goes round without an end and winds no string
const MOST_BODIES = 100; // entries a list in a scene holds
const STRAYS = 0.02; // degrees or LDU a joint in step may stray from its rate, and up to which a joint stands still
const SPARSE = 8; // from one position of a drive to the next that is asked whether a joint moves without a relation by place
const LEAD = 10; // degrees a shaft behind a universal or constant-velocity joint may run ahead of an even turn
const MOVES = 1e-3; // LDU, or radians times SCALE, per unit of a movement above which a joint moves in it
const STANDS = 1e-6; // turns per turn of the driver below which a shaft stands still
const UPRIGHT = 0.01; // sine of the lean below which an axis is vertical
const PARALLEL_SINE = 0.01; // sine between two slides that count as parallel
const BALANCED = 1; // LDU at most between the axis of a shaft or a pulley and its centre of mass
const DEGREES = 180 / Math.PI;

export interface PlayBody {
  parts: string[]; // ids of the view's parts
}

// In world coordinates of the built pose, in which every joint stands at 0; LDU and degrees.
export interface PlayJoint {
  name: string; // j1, j2, …
  kind: "revolute" | "prismatic" | "cylindrical" | "ball" | "fixed"; // fixed: where a body that hangs on a string alone starts
  a: number; // index into the bodies, nearer the root
  b: number;
  point: Vec3;
  axis: Vec3; // about or along which b moves as a sees it
  role: "driven" | "follows" | "free" | "closes";
  follows: { joint: string; per: number } | null; // of this joint per unit of that one
  limit: [number, number] | null; // of a driven joint, with what the joints in `also` add, and of the joint of what a string holds; null where nothing at the joint itself ends it
}

export interface PlayFunction {
  name: string; // numbered where two share it
  driver: string; // the motor, the part a hand turns or pushes, or the part whose halves move by themselves
  joint: string; // the driven one
  unit: "degrees" | "LDU";
  range: [number, number]; // of the slider, from the built pose: the ends of its drive and of what the strings it winds hold
  speed: number; // units a second, without load
  most: number; // N·m, or N for a slide
  also: { joint: string; per: number }[]; // other driven joints that move this one too
}

export interface PlayString {
  points: { body: number; at: Vec3 }[]; // each on the body that holds it: of a pulley or a shaft that turns freely, on what bears it
  color: number;
  drum: { joint: string; radius: number; way: 1 | -1 } | null; // null too for a part bent between others; way: 1 where a positive turn winds it in
  carries: number | null; // the body that hangs on it alone
}

export interface PlayMechanism {
  bodies: PlayBody[]; // the first is the root, every other stands after the one it hangs on
  joints: PlayJoint[]; // every joint stands after the one it follows
  functions: PlayFunction[];
  strings: PlayString[];
  still: { name: string; why: string }[]; // functions, then chains, treads, springs and what moves in no fixed ratio, then what friction holds
}

// The joints from a body to the root, its own first.
export function wayUp({ joints }: Pick<PlayMechanism, "joints">): (body: number) => PlayJoint[] {
  const hangsOn = new Map(joints.filter((j) => j.role !== "closes").map((j) => [j.b, j]));
  const up = (body: number): PlayJoint[] => {
    const j = hangsOn.get(body);
    return j ? [j, ...up(j.a)] : [];
  };
  return up;
}

type Kind = PlayJoint["kind"];

// What a motor, a hand or a joint that moves by itself drives.
interface Act {
  driver: DriverMotion;
  train: Train;
  at: number[]; // positions of the driver
  states: State[]; // at each of them
  speeds: Velocity[]; // of the solved bodies, per unit of the driver
}

// A joint of the page between two solved bodies; joint: null for a fixed one.
interface Edge {
  joint: MechanismJoint | null;
  kind: Kind;
  parent: number;
  child: number;
  point: Vec3;
  axis: Vec3;
}

// About the axis of a joint, along it, and about any axis at all.
interface Travel {
  turn: number;
  slide: number;
  all: number;
}

interface Strung {
  points: PlayString["points"]; // on solved bodies
  color: number;
  tied: boolean; // it starts at a connector
  hung: number | null; // the solved body that hangs on it
  reach: [number, number] | null; // LDU it can get longer, from below 0 to above, before something ends what it holds; null where that is nothing that moves
}

const LOOSE: ReadonlySet<Held> = new Set(["free", "hangs", "spins", "rolls", "string"]); // moves by itself in the page too
const COST: Record<Kind, number> = { prismatic: 0, cylindrical: 0, revolute: 2, ball: 3, fixed: 5 }; // the cheapest joints make the tree
const DRIVER_COST = 1; // of a hinge that a motor or a hand turns
const SHAFT_COST = 4; // of a universal or constant-velocity joint, a ball where nothing else holds a shaft

const isShaftJoint = (e: Edge | undefined): boolean => e?.joint?.type === "universal" || e?.joint?.type === "cv";
const isSlide = ({ kind }: Edge): boolean => kind === "prismatic" || kind === "cylindrical";
const costOf = (e: Edge): number => (isShaftJoint(e) ? SHAFT_COST : e.kind === "revolute" && (e.joint!.motor !== null || e.joint!.hands.length > 0) ? DRIVER_COST : COST[e.kind]);
const main = ({ kind }: Edge, { turn, slide }: Travel): number => (kind === "prismatic" ? slide : turn);
const folded = (degrees: number): number => degrees - 360 * Math.round(degrees / 360);

// How far the child of a joint stands from its built place as the parent sees it, degrees and LDU.
function standing({ parent, child, point, axis }: Edge, { moves }: State): Travel {
  const seen = against(moves[parent], moves[child]);
  const r = seen.rotation;
  const sine = sineAxis(r);
  const cosine = (r[0] + r[4] + r[8] - 1) / 2;
  return { turn: Math.atan2(dot(sine, axis), cosine) * DEGREES, slide: dot(subVec(movePoint(seen, point), point), axis), all: Math.atan2(length(sine), cosine) * DEGREES };
}

// How fast it moves there while the solved bodies move at these speeds.
function speedOf(e: Edge, v: Velocity[], at: State): Travel {
  const { turn, slide, along } = jointSpeed(at, v, e.parent, e.child, e);
  return { turn: dot(turn, along) * DEGREES, slide, all: length(turn) * DEGREES };
}

// Whether two joints leave the same freedom.
function alike(x: Edge, y: Edge): boolean {
  if (x.kind === "ball" || y.kind === "ball") return x.kind === y.kind && length(subVec(x.point, y.point)) <= LINE_TOLERANCE;
  if (x.kind === "prismatic" || y.kind === "prismatic") return x.kind === y.kind && length(cross(x.axis, y.axis)) <= PARALLEL_SINE;
  return sameLine(x, y, LINE_TOLERANCE);
}

// Each name that occurs more than once with its number.
const numbered = (names: string[]): string[] => names.map((n, i) => (names.filter((x) => x === n).length > 1 ? `${n} ${names.slice(0, i + 1).filter((x) => x === n).length}` : n));

// The part whose solid is closest to a point.
function nearest(parts: PartView[], at: Vec3): PartView {
  const near = parts.map((p) => {
    const { min, max } = voxelsOf(p.catalog);
    const own = mulVec(transpose(p.rotation), subVec(at, p.position));
    return { p, own, box: Math.hypot(...own.map((v, k) => Math.max(min[k] - v, 0, v - max[k]))) };
  }).sort((x, y) => x.box - y.box);
  let best = { p: near[0].p, off: Infinity };
  for (const { p, own, box } of near) {
    if (box >= best.off) break;
    const grid = voxelsOf(p.catalog);
    let off = grid.at(...own) === EMPTY ? Infinity : 0;
    if (off > 0) grid.forEachSurface((v) => (off = Math.min(off, length(subVec(v, own)))));
    if (off < best.off) best = { p, off };
  }
  return best.p;
}

// The body that holds a point of a string: of one that turns freely about its own middle, as a pulley does, the body that bears it, because the string would pull it round.
function bearerOf(an: Analysis, body: number): number {
  const { mech } = an;
  const own = an.movements.find(({ held, coord, bodies }) => {
    const { joint } = mech.coords[coord];
    if (!LOOSE.has(held) || held === "string" || !turnsOnLine(joint) || !bodies.includes(body)) return false;
    const { grams, moment } = weigh(bodies.flatMap((b) => mech.partsOf(b)));
    const centre = subVec(scaleVec(moment, 1 / grams), joint.point);
    return length(subVec(centre, scaleVec(joint.axis, dot(centre, joint.axis)))) <= BALANCED;
  });
  if (!own) return body;
  const { a, b } = mech.coords[own.coord].joint;
  const bears = [a, b].map((p) => mech.bodyOf(p)).find((x) => !own.bodies.includes(x));
  return bears === undefined ? body : bearerOf(an, bears);
}

// How much longer a string gets from the built pose one way of a run, LDU, as far as it goes on getting longer or shorter. A run that comes round leads back to the built pose from the other side.
function longer(points: Strung["points"], run: Run, way: 1 | -1): number {
  const long = ({ moves }: State): number => {
    const path = points.map((p) => movePoint(moves[p.body], p.at));
    return path.slice(1).reduce((sum, p, i) => sum + length(subVec(p, path[i])), 0);
  };
  const states = comesRound(run) ? [...run.states.slice(0, -1), ...run.states] : run.states;
  const built = comesRound(run) ? run.states.length - 1 : run.at.indexOf(0);
  let by = 0;
  for (let k = built + way; k >= 0 && k < states.length; k += way) {
    const here = long(states[k]) - long(states[built]);
    if (Math.abs(here) < Math.abs(by)) break;
    by = here;
  }
  return by;
}

// The model's strings: the ends on the parts the model names for them, every other point on the part closest to it.
function stringsOf(view: ModelView, an: Analysis, held: ReturnType<typeof heldByStrings>): Strung[] {
  const hanging = [...strandHung(view)].map(([id, by]) => ({ part: view.part(id), by }));
  return view.strands.map((s) => {
    const { color, start, to } = s;
    const load = hanging.filter(({ by }) => strandOf(view, by) === s);
    const hung = load.at(-1)?.by.a.part ?? null;
    const named = (k: number): string | null | undefined => (k === 0 ? start?.part : k === s.points.length - 1 ? (hung ?? to) : null);
    const points = s.points.map((at, k) => ({ body: bearerOf(an, an.mech.bodyOf(named(k) ?? nearest(view.parts, at).id)), at }));
    const reach = (): [number, number] | null => {
      if (hung !== null) {
        const { free, min, max } = dropOf(s.points, load.map(({ part }) => worldBox(part.catalog, part)), tableY(view));
        return max === null ? null : [min - free, max - free];
      }
      const [from, end] = [points[0].body, points.at(-1)!.body];
      const ways = held.filter(({ movement: { bodies } }) => bodies.includes(end) && !bodies.includes(from)).flatMap(({ run }) => ([1, -1] as const).map((way) => longer(points, run, way)));
      const soonest = (sign: 1 | -1): number => {
        const own = ways.map((v) => v * sign).filter((v) => v > 0);
        return own.length === 0 ? 0 : sign * Math.min(...own);
      };
      return ways.length === 0 ? null : [soonest(-1), soonest(1)];
    };
    return { points, color, tied: start !== null, hung: hung === null ? null : an.mech.bodyOf(hung), reach: reach() };
  });
}

// The points of the parts bent between others: of one that runs round two parts and back on what bears both, of any other on the end it is nearer to along its line.
function bentLines(view: ModelView, { mech }: Analysis): PlayString["points"][] {
  return view.bent.map(({ points, ends, closed }) => {
    const [from, to] = ends.map((e) => mech.bodyOf(e.part));
    const frame = frameOfBoth(mech, from, to);
    return points.map((at, k) => ({ body: closed ? frame : 2 * k < points.length ? from : to, at }));
  });
}

// The default build of a model whose checks report no error. A model in which no function can move is refused. `poses`: its further builds, which say where a servo stands in its travel.
export function playMechanism(view: ModelView, language: Language, poses: ModelView[] = []): PlayMechanism {
  const { analysis: an, drivers } = solveMotion(view, [view, ...poses]);
  const { net, mech, movements } = an;
  const held = view.strands.length === 0 ? [] : heldByStrings(view, an); // what strings hold, with its travel
  const strings = stringsOf(view, an, held);
  const bent = bentLines(view, an);
  const nameOf = (p: PartView): string => partName(p.part, p.catalog.name, language);

  // The body of the page each solved body is in, by one of its solved bodies.
  const sets = mech.ids.map((_, b) => b);
  const join = (a: number, b: number): void => {
    const [keep, drop] = [sets[a], sets[b]];
    sets.forEach((s, i) => { if (s === drop) sets[i] = keep; });
  };
  const isOne = (j: MechanismJoint): boolean => sets[mech.bodyOf(j.a)] === sets[mech.bodyOf(j.b)];

  const acts = drivers.flatMap((driver): Act[] => {
    if (!driver.train) return [];
    const [{ at, states }] = driver.runs;
    const { at: pose, rate } = driver.drive!;
    const per = driver.unit === "degrees" ? SCALE / DEGREES : 1;
    return [{ driver, train: driver.train, at, states, speeds: mech.velocity(pose, rate.map((v) => v * per)) }];
  });
  const edgeOf = (joint: MechanismJoint, kind: Kind): Edge => ({ joint, kind, parent: mech.bodyOf(joint.a), child: mech.bodyOf(joint.b), point: joint.point, axis: joint.axis });
  // How the solved bodies move at some positions of a drive with every relation by place, and every one that holds one way, left out; none where the drive has no such relation.
  const unplaced = new Map(acts.map(({ driver, states }) => {
    const { stages: [part], coord, stiff } = driver.drive!;
    const couplings = part.couplings.filter((c) => !c.gap && !c.oneWay);
    const some = couplings.length === part.couplings.length ? [] : states.filter((_, k) => k % SPARSE === 0);
    return [driver, some.map((state) => ({ state, v: mech.velocity(state, mech.rates(state, { ...part, couplings }, coord, stiff, an.levels).rate) }))];
  }));
  // Whether a joint moves in a drive, if at all, through one of these, which no joint of the page keeps.
  const isPlaced = (x: Act, e: Edge): boolean => {
    const poses = unplaced.get(x.driver)!;
    return poses.length > 0 && poses.every(({ state, v }) => {
      const { all, slide } = speedOf(e, v, state);
      return (all / DEGREES) * SCALE <= MOVES && Math.abs(slide) <= MOVES;
    });
  };
  // How far a joint stands at each position of a drive from where it stands at the drive's 0.
  const courses = new Map<string, Travel[]>();
  const course = (x: Act, e: Edge): Travel[] => {
    const key = `${acts.indexOf(x)} ${net.joints.indexOf(e.joint!)} ${e.parent}`;
    const known = courses.get(key);
    if (known) return known;
    const start = standing(e, x.states[x.at.indexOf(0)]);
    const all = x.states.map((s) => standing(e, s)).map((t) => ({ turn: folded(t.turn - start.turn), slide: t.slide - start.slide, all: t.all - start.all }));
    courses.set(key, all);
    return all;
  };
  const turns = (x: Act, e: Edge): boolean => !isPlaced(x, e) && course(x, e).some(({ all }) => Math.abs(all) > STRAYS);
  const shifts = (x: Act, e: Edge): boolean => !isPlaced(x, e) && e.joint!.hold !== "fit" && course(x, e).some(({ slide }) => Math.abs(slide) > STRAYS); // an axle in the hole of a shaft joint is one shaft with it
  const moves = (x: Act, e: Edge): boolean => e.kind !== "fixed" && (turns(x, e) || shifts(x, e));
  const rate = (x: Act, e: Edge): number => main(e, speedOf(e, x.speeds, x.driver.drive!.at));

  // A hand on a shaft that a motor turns, or a second motor on it, moves what the first one does.
  const first = (x: Act, y: Act): boolean => (Number(x.train.hand) - Number(y.train.hand) || acts.indexOf(x) - acts.indexOf(y)) < 0;
  const turnsAlong = (x: Act, y: Act): boolean => moves(x, edgeOf(y.driver.joint, "ball"));
  const own = acts.filter((y) => !acts.some((x) => first(x, y) && turnsAlong(x, y) && turnsAlong(y, x)));
  const names = numbered(own.map((x) => x.train.function ?? (x.driver.by === "push" ? nameOf(view.part(x.driver.id)) : STRINGS[language].motor(acts.indexOf(x) + 1))));

  const stopped = new Map<Act, string>(); // the functions the page leaves still, with the reason
  const sprockets = new Set(net.loops.filter((l) => l.kind === "tread").flatMap((l) => l.sprockets.map((p) => p.id)));
  for (const x of own) {
    const { shafts, moves: moved } = x.train;
    const onShafts = new Set(shafts.flatMap((s) => s.parts));
    if (moved.every((p) => onShafts.has(p)) && shafts.every((s) => !s.terminal || s.parts.some((p) => sprockets.has(p)))) stopped.set(x, "the track wheels turn and the tracks stand still, so the model does not drive");
  }

  const speedsIn = (held: (h: Held) => boolean): Velocity[][] => movements.filter((m) => held(m.held)).map((m) => mech.velocity(an.at, m.motion));
  const loose = speedsIn((h) => LOOSE.has(h));
  const apart = speedsIn((h) => h === "differential");
  const swinging = new Set(movements.filter((m) => LOOSE.has(m.held)).map((m) => mech.coords[m.coord].joint)); // the joint each loose movement is counted by
  const byItself = (e: Edge, all = loose): { turns: boolean; shifts: boolean } => {
    const speeds = all.map((v) => speedOf(e, v, an.at));
    return { turns: speeds.some((v) => (v.all / DEGREES) * SCALE > MOVES), shifts: speeds.some((v) => Math.abs(v.slide) > MOVES) };
  };

  // What of its freedom a joint uses under these functions or by itself; null where it stands still. A spring keeps its length.
  const kindOf = (joint: MechanismJoint, playing: Act[]): Kind | null => {
    if (joint.spring && !playing.some((x) => x.driver.joint === joint)) return null;
    const e = edgeOf(joint, "ball");
    const free = byItself(e, [...loose, ...apart]);
    const turned = free.turns || playing.some((x) => turns(x, e));
    const shifted = (free.shifts && joint.hold !== "fit") || playing.some((x) => shifts(x, e));
    switch (joint.type) {
      case "prismatic": return shifted ? "prismatic" : null;
      case "cylindrical": return turned ? (shifted ? "cylindrical" : "revolute") : shifted ? "prismatic" : null;
      case "revolute": return turned ? "revolute" : null;
      default: return turned ? "ball" : null;
    }
  };

  // The body that holds the most of the parts on the table. Where that one is a wheel, which turns about an axis that is not vertical against what each motor and hand stands on, the heaviest.
  const rootOf = (playing: Act[]): number => {
    const [[standsOn]] = [...Map.groupBy(tableParts(view), (p) => sets[mech.bodyOf(p.id)])].sort(([, x], [, y]) => y.length - x.length);
    const isWheel = playing.every(({ driver }) => [...playing.map((x) => x.speeds), ...loose].some((v) => {
      const w = subVec(v[standsOn].w, v[sidesOf(mech, driver).stator].w);
      return length(w) * SCALE > MOVES && Math.hypot(w[0], w[2]) > UPRIGHT * length(w);
    }));
    if (!isWheel) return standsOn;
    return [...Map.groupBy(view.parts, (p) => sets[mech.bodyOf(p.id)])].map(([b, parts]) => ({ b, grams: gramsOf(parts) })).reduce((x, y) => (y.grams > x.grams ? y : x)).b;
  };

  // The page's tree: the joint each body hangs on, by its body, parents first; the root has none.
  const treeOf = (edges: Edge[], root: number): Map<number, Edge | null> => {
    const tree = new Map<number, Edge | null>([[root, null]]);
    const grow = (): void => {
      for (;;) {
        const reached = [...tree.keys()];
        const open = edges.flatMap((e) => {
          const [a, b] = [reached.indexOf(sets[e.parent]), reached.indexOf(sets[e.child])];
          return a < 0 === b < 0 ? [] : [{ e: a < 0 ? { ...e, parent: e.child, child: e.parent } : e, from: Math.max(a, b) }];
        });
        if (open.length === 0) return;
        const { e } = open.sort((x, y) => costOf(x.e) - costOf(y.e) || x.from - y.from)[0];
        tree.set(sets[e.child], e);
      }
    };
    grow();
    // What hangs on a string alone starts on the body the string last runs over.
    for (let more = true; more;) {
      more = false;
      for (const { points, hung } of strings) {
        const over = points.at(-2)!.body;
        if (hung === null || tree.has(sets[hung]) || !tree.has(sets[over])) continue;
        tree.set(sets[hung], { joint: null, kind: "fixed", parent: over, child: hung, point: points.at(-1)!.at, axis: [0, 1, 0] });
        grow();
        more = true;
      }
    }
    return tree;
  };

  const onShaft = ({ train }: Act, body: number): boolean => train.shafts.some((s) => sets[mech.bodyOf(s.body)] === sets[body]);
  const isRam = ({ train }: Act, { kind, joint }: Edge): boolean => kind === "prismatic" && train.actuators.some(({ part }) => part === joint!.a || part === joint!.b);
  // What a drive holds at a joint of its train, without losses: N·m, or N for a slide.
  const strengthOf = (x: Act, e: Edge): number => {
    const { train, driver } = x;
    const per = Math.abs(rate(x, e));
    if (e.kind === "prismatic") return isRam(x, e) ? kit().parts.strength.actuatorN * train.actuators.length : HAND_N / per; // N
    const clutch = kit().parts.strength.slipNcm;
    const own = driver.by !== "motor" ? HAND_NCM : view.part(driver.id).catalog.motor!.stallTorqueNcm;
    const spared = train.shafts.filter((s) => [e.child, e.parent].some((b) => sets[mech.bodyOf(s.body)] === sets[b])).flatMap((s) => s.slips);
    const clutches = train.shafts.filter((s) => s.parts.some((p) => spared.includes(p)));
    return Math.min(own, ...clutches.map((s) => clutch / s.ratio)) / per / 100;
  };

  // The page with these functions, or null where a function had to be stopped or two bodies joined for it.
  const draw = (playing: Act[]): Omit<PlayMechanism, "still"> | null => {
    const edges = mech.live.flatMap(({ joint, a, b }) => {
      const kind = kindOf(joint, playing);
      if (kind === null) join(a, b);
      return kind === null ? [] : [edgeOf(joint, kind)];
    }).filter((e) => sets[e.parent] !== sets[e.child]);
    const tree = treeOf(edges, rootOf(playing));
    const hinges = [...tree.values()].filter((e) => e !== null);
    const up = (body: number): Edge[] => {
      const e = tree.get(sets[body]);
      return e ? [e, ...up(e.parent)] : [];
    };
    // The joints of the tree from one body to another.
    const way = (a: number, b: number): Edge[] => {
      const [from, to] = [up(a), up(b)];
      return [...from.filter((e) => !to.includes(e)), ...to.filter((e) => !from.includes(e)).reverse()];
    };

    // The joints that close a loop: hinges and balls that leave less freedom than the way through the tree, and a shaft joint at the far end of a shaft that only shaft joints hold.
    const closes: Edge[] = [];
    const looped = new Set<Edge>(); // the joints of the tree on a loop
    for (const e of edges) {
      if (hinges.some((o) => o.joint === e.joint)) continue;
      const on = way(e.parent, e.child);
      const twin = closes.some((o) => alike(e, o) && new Set([e, o].flatMap((x) => [sets[x.parent], sets[x.child]])).size === 2);
      if (isShaftJoint(e) ? ![e.parent, e.child].some((b) => isShaftJoint(tree.get(sets[b]) ?? undefined)) : twin || on.every((o) => alike(e, o))) continue;
      if (isSlide(e)) {
        const stuck = playing.filter((x) => on.some((o) => moves(x, o)));
        for (const x of stuck) stopped.set(x, "its linkage has no hinge the page can close");
        if (stuck.length > 0) return null;
        continue;
      }
      closes.push(e);
      for (const o of on) looped.add(o);
    }

    // Whether a joint stands where its rate puts it at every position of a drive. One behind a universal or constant-velocity joint may be off by the lead of that joint.
    const inStep = (x: Act, e: Edge): boolean => {
      if (e.kind === "ball" || e.kind === "fixed") return false;
      const per = rate(x, e);
      const off = Math.max(...course(x, e).map((t, k) => Math.max(Math.abs(e.kind === "prismatic" ? t.slide - per * x.at[k] : folded(t.turn - per * x.at[k])), e.kind === "cylindrical" ? Math.abs(t.slide) : 0)));
      if (off <= STRAYS) return true;
      if (looped.has(e) && !isRam(x, e) && !onShaft(x, e.child)) return false;
      const { stator } = sidesOf(mech, x.driver);
      const shafts = x.driver.drive!.stages[0].carried.map((j) => length(subVec(x.speeds[mech.bodyOf(j.a)].w, x.speeds[stator].w)) * DEGREES).filter((v) => v > STANDS);
      return shafts.length > 0 && off <= (LEAD * Math.abs(per)) / Math.min(...shafts);
    };

    // A string is wound on the hinge of the body it starts at, where a function turns that body, the string leaves it and starts on its axis or, tied to nothing, on its surface.
    const reels = strings.map(({ points, tied }) => {
      const e = tree.get(sets[points[0].body]);
      if (e?.kind !== "revolute" || !playing.some((x) => moves(x, e)) || points.every(({ body }) => sets[body] === sets[e.child]) || (tied && !onLine(points[0].at, e))) return null;
      const out = runOut(points.map(({ at }) => at), e);
      return out === null ? null : { e, radius: Math.abs(out), way: out < 0 ? (1 as const) : (-1 as const) };
    });

    const unheld = playing.filter((x) => reels.some((r, i) => r && strings[i].reach === null && moves(x, r.e)));
    if (unheld.length > 0) {
      for (const x of unheld) stopped.set(x, "the string it winds holds nothing that moves, so nothing says where it ends");
      return null;
    }

    // The joint each slider drives: the drum its train winds a string on, the slide of its first actuator, the hinge of its last shaft with the most parts, or else its own, which is the only one of a joint that moves by itself.
    const drivenBy = new Map<Act, Edge>();
    for (const x of playing) {
      const { rotor, stator } = sidesOf(mech, x.driver);
      const bearing = (body: number): Edge | undefined => way(body, stator).find((e) => moves(x, e));
      const ram = mech.live.find(({ joint: { type, a, b } }) => type === "prismatic" && a === x.train.actuators[0]?.part && view.part(b).record === view.part(a).record);
      const last = x.train.shafts.filter((s) => s.terminal).sort((s, t) => t.parts.length - s.parts.length);
      const choice = x.driver.by === "push" ? [hinges.find((e) => e.joint === x.driver.joint)] : [reels.find((r) => r && moves(x, r.e))?.e, ram && way(ram.a, ram.b)[0], ...last.map((s) => bearing(mech.bodyOf(s.body))), bearing(rotor)];
      const e = choice.find((c) => c !== undefined && ![...drivenBy.values()].includes(c) && inStep(x, c));
      if (!e) {
        stopped.set(x, "every joint it moves evenly is driven by another function");
        return null;
      }
      drivenBy.set(x, e);
    }

    const written: { e: Edge; role: PlayJoint["role"]; lead: { e: Edge; per: number } | null }[] = [];
    let joined = false;
    for (const e of hinges) {
      const by = playing.filter((x) => moves(x, e));
      const steady = by.filter((x) => inStep(x, e));
      const turner = steady.find((x) => onShaft(x, e.child));
      const lead = turner ?? steady.find((x) => onShaft(x, e.parent)) ?? steady[0];
      const alone = e.kind === "fixed" || Object.values(byItself(e)).some(Boolean);
      if ([...drivenBy.values()].includes(e)) written.push({ e, role: "driven", lead: null });
      else if (e.kind === "ball" || (!turner && swinging.has(e.joint!)) || (looped.has(e) && (alone || steady.length < by.length)) || (!lead && (alone || by.length > 0))) written.push({ e, role: "free", lead: null });
      else if (lead) written.push({ e, role: "follows", lead: { e: drivenBy.get(lead)!, per: rate(lead, e) / rate(lead, drivenBy.get(lead)!) } });
      else {
        join(e.parent, e.child); // only the two sides of a differential turn apart in it
        joined = true;
      }
    }
    if (joined) return null;
    if (tree.size > MOST_BODIES) throw new Error(`${view.json.name} has ${tree.size} bodies that move against each other, and a scene holds ${MOST_BODIES}`);
    written.sort((x, y) => Number(x.lead !== null) - Number(y.lead !== null));
    written.push(...closes.map((e) => ({ e, role: "closes" as const, lead: null })));

    const reached = [...tree.keys()];
    const indexOf = (body: number): number => reached.indexOf(sets[body]);
    const jointOf = (e: Edge): string => `j${written.findIndex((w) => w.e === e) + 1}`;
    // From the ends of a drive and of each string it winds, whichever comes first; a drive held one way goes on the other alone.
    const rangeOf = (x: Act, e: Edge): [number, number] => {
      const start = main(e, standing(e, x.states[x.at.indexOf(0)]));
      const travel = x.train.travel ?? (x.train.ends.some((v) => v !== null) ? [0, ROUND / Math.abs(rate(x, e))] : null);
      const ends = [
        ...(travel ? [travel.map((v) => start + v * rate(x, e))] : []),
        ...reels.flatMap((r, i) => (r && moves(x, r.e) ? [strings[i].reach!.map((v) => ((-r.way * v) / r.radius) * DEGREES * (rate(x, e) / rate(x, r.e)))] : [])),
      ].map((both) => both.sort((a, b) => a - b));
      return ends.length === 0 ? [-ROUND, ROUND] : [Math.max(...ends.map(([low]) => low)), Math.min(...ends.map(([, high]) => high))];
    };
    const functions = playing.map((x): PlayFunction => {
      const e = drivenBy.get(x)!;
      const { noLoadRpm, unit } = x.train;
      const per = rate(x, e);
      const pace = x.driver.by === "motor" ? noLoadRpm * 6 : unit === "degrees" ? HAND_TURN : HAND_PUSH / LDU_MM;
      return {
        name: names[own.indexOf(x)], driver: x.driver.id, joint: jointOf(e), unit: e.kind === "prismatic" ? "LDU" : "degrees",
        range: rangeOf(x, e),
        speed: pace * Math.abs(per), most: strengthOf(x, e),
        also: playing.filter((y) => y !== x && moves(y, e) && inStep(y, e)).map((y) => ({ joint: jointOf(drivenBy.get(y)!), per: rate(y, e) / rate(y, drivenBy.get(y)!) })),
      };
    });
    // How far the joint of what a string holds goes; null for one that comes round.
    const swingOf = (e: Edge): [number, number] | null => {
      const run = held.find(({ driver }) => driver.joint === e.joint)?.run;
      if (!run || comesRound(run)) return null;
      const next = run.at.findIndex((_, k) => run.at[k + 1] === 0 || run.at[k - 1] === 0); // a position beside the built one
      const way = next < 0 ? 1 : Math.sign(main(e, standing(e, run.states[next])) * run.at[next]);
      return [run.at[0] * way, run.at.at(-1)! * way].sort((a, b) => a - b) as [number, number];
    };
    const limitOf = (e: Edge): [number, number] | null => {
      const k = playing.findIndex((x) => drivenBy.get(x) === e);
      if (k < 0) return swingOf(e);
      if (!playing[k].train.travel) return null;
      const added = functions[k].also.map(({ joint, per }) => functions.find((f) => f.joint === joint)!.range.map((v) => v * per));
      return [Math.min, Math.max].map((end, i) => added.reduce((sum, ends) => sum + end(...ends), functions[k].range[i])) as [number, number];
    };
    return {
      bodies: reached.map((b) => ({ parts: view.parts.filter((p) => sets[mech.bodyOf(p.id)] === b).map((p) => p.id) })),
      joints: written.map(({ e, role, lead }) => ({
        name: jointOf(e), kind: e.kind, a: indexOf(e.parent), b: indexOf(e.child), point: e.point, axis: e.axis, role,
        follows: lead && { joint: jointOf(lead.e), per: lead.per }, limit: limitOf(e),
      })),
      functions,
      strings: [...strings.map(({ points, color, hung }, i): PlayString => {
        const reel = reels[i];
        return {
          points: points.map(({ body, at }) => ({ body: indexOf(body), at })), color,
          drum: reel && { joint: jointOf(reel.e), radius: reel.radius, way: reel.way },
          carries: hung !== null && tree.get(sets[hung])?.kind === "fixed" ? indexOf(hung) : null,
        };
      }), ...bent.map((points, i): PlayString => ({ points: points.map(({ body, at }) => ({ body: indexOf(body), at })), color: view.bent[i].color, drum: null, carries: null }))],
    };
  };

  // What else the page holds still.
  const stillParts = (): PlayMechanism["still"] => {
    const loops = net.loops.map(({ links }) => ({ p: links[0], why: `its ${links.length} links stand still: a part in the page moves along a line or about an axis, never round a loop` }));
    const springs = net.joints.filter((j) => j.spring && isOne(j)).map((j) => ({ p: view.part(j.a), why: "it keeps the length it is drawn at" }));
    const rubbed = movements.filter((m) => (m.held === "friction" || m.held === "detent") && isOne(mech.coords[m.coord].joint)).map((m) => nameOf(heaviest(m.bodies.flatMap((b) => mech.partsOf(b)))));
    // What such a relation moves against what rests in the same drive.
    const led = [...new Set(own.flatMap((x) => mech.live.flatMap(({ joint, a, b }) => {
      const [goesA, goesB] = [a, b].map((body) => x.train.moves.includes(mech.ids[body]));
      return goesA !== goesB && isPlaced(x, edgeOf(joint, "ball")) ? [goesA ? a : b] : [];
    })))].map((body) => ({ p: heaviest(mech.partsOf(body)), why: "what moves it turns in no fixed ratio to it, which no joint of the page follows, so it stands as it is drawn" }));
    const parts = [...loops, ...springs, ...led];
    return [
      ...numbered(parts.map(({ p }) => nameOf(p))).map((name, i) => ({ name, why: parts[i].why })),
      ...(rubbed.length > 0 ? [{ name: [...new Set(rubbed)].join(", "), why: "only friction or a detent holds it, so it stands as it is drawn" }] : []),
    ];
  };

  for (;;) {
    const playing = own.filter((x) => !stopped.has(x));
    const functions = own.flatMap((x, i) => (stopped.has(x) ? [{ name: names[i], why: stopped.get(x)! }] : []));
    if (playing.length === 0) throw new Error(functions.length === 0 ? `nothing in ${view.json.name} is moved by a motor or a hand` : `no function of ${view.json.name} can move in the copy: ${functions.map((f) => `${f.name}, ${f.why}`).join("; ")}`);
    const page = draw(playing);
    if (page) return { ...page, still: [...functions, ...stillParts()] };
  }
}
