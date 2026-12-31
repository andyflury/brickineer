// Poses of a mechanism: a spanning tree of joints gives coordinates, every other joint and every coupling a condition on them, and damped Newton steps close all loops. From the conditions follow the independent movements, what holds each, and what gives way to a driver.
import { addVec, cross, dot, IDENTITY, length, movePoint, mulMat, mulVec, rotationAbout, scaleVec, sineAxis, square, STILL, subVec, transpose, ZERO } from "../../math.ts";
import type { Mat3, RigidMove, Vec3 } from "../../math.ts";
import { isBore } from "../../dsl/compat.ts";
import { worldPoint } from "../../dsl/placement.ts";
import { LINE_TOLERANCE, worldConnector } from "../../dsl/seat.ts";
import { neighbours } from "../../graph.ts";
import { kit } from "../../kit.ts";
import { gramsOf, massOf, weigh } from "../mass.ts";
import { sameLine } from "../view.ts";
import type { Line, ModelView, PartView } from "../view.ts";
import { tiedBy } from "./kind.ts";
import type { Coupling, Freedoms } from "./kind.ts";
import { eliminate, solveDamped } from "./linear.ts";
import type { Elimination } from "./linear.ts";
import { linksOf, LOOSE, Reduction, SCALE, slides, turnsOnLine } from "./network.ts";
import type { MechanismJoint, Network } from "./network.ts";

const EXACT = 1e-4; // LDU by which a closed pose may miss a condition
export const CLOSES = 0.01; // LDU a step may miss a loop or a coupling by before more gives way, and a nudged pose to count
const ROUNDS = 25; // of a step, at most
const LEAP = 10; // of a coordinate of a loop, 29 degrees or 10 LDU: a round that would move one further is made that long
const SETTLED = 0.01; // share by which a round has to close the loops further for another to follow
const DAMP = 1e-6; // of a coordinate of stiffness 1
const BLOCKED = 0.02; // of a condition at LOOSE, per unit of the driver, and of a coupling where that is less per unit of the fastest that moves in it: broken by more, the driver cannot move
const PUSH = 1e3; // weight of the driver's own movement among the conditions
const FIRM = 30; // weight of the conditions against a wish to keep level when rates are asked
const LEVEL_STEP = 0.3; // weight of that wish in a step
const LEVEL_RATE = 0.03; // and when rates are asked
const SLOWEST = 1e-4; // per unit of a movement: a body slower than this counts as no slower when play is measured against its speed
const HALFWAY = [0.5 - Math.sqrt(1 / 12), 0.5 + Math.sqrt(1 / 12)]; // of a way: the mean of the readings at the two is that of the whole way
const BENDS = 0.02; // of a coordinate in a round of a step, below which what moves along a curve counts as moving straight
const SINKS = 10; // LDU below what holds it to which a part that something presses on would go in a step, more than what pushes it gives way in one
const RUBS = 0.5; // LDU that parts have to rise for each LDU of a slide for their weight to bring them back, and
const TURN_RUBS = 0.15; // for each unit of a turn
const NUDGE = 1; // of a coordinate: 2.9 degrees of a hinge, 1 LDU of a slide
const SLOW_TURN = 0.1; // of its fastest hinge per unit of a slide, below which a nudge along it grows no further
const NUDGES = 4; // how far a pose further on lies along a movement
const MOVES = 0.02; // per unit of a movement, above which a joint moves in it: LDU, or radians times SCALE
const DRIVEN_MOVES = 1e-4; // the same of a body behind a driver, whose train may be slow
const SHARED = 1e-3; // per unit of the driver, between two movements of a joint that count as one
export const LEVEL_AXIS = 0.05; // y of a unit axis below which a hinge is horizontal
const ROLL_AXIS = 0.1; // sine between a wheel's axle and the axis of what rolls with it
const PARALLEL_SINE = 0.01; // sine between two slides that count as parallel
const FACING = 0.1; // least value of 1 plus the cosine between the two shafts of a bent joint
const NO_TURN = 1e-9; // radians, or the sine of an angle, below which there is no turn
const YIELDS = 0.01; // per unit of a drive, below which another driver's joint gives way by its finite stiffness alone
const NO_RATE = 1e-6; // per unit of a movement, below which a coordinate has no part in it
export const BALANCED = 1; // LDU from its hinge within which a part's centre of mass is balanced on it

const STIFF = { driver: 1e4, fit: 100, friction: 30, bore: 10, plain: 1, hanging: 1e-3 }; // resistance of a coordinate, as a multiple of DAMP
const COST: Record<MechanismJoint["type"], number> = { revolute: 0, prismatic: 1, cylindrical: 2, ball: 5, cv: 6, universal: 7 }; // the cheapest joints become coordinates
const DRIVER_COST = -1;

interface Coord {
  joint: MechanismJoint;
  kind: "turn" | "slide" | "spin"; // spin: one of a ball's three turns, about world axis k
  k: number;
}

interface TreeEdge {
  joint: MechanismJoint;
  parent: number;
  sign: 1 | -1; // 1 when the joint's a is the parent
  coords: number[]; // turn, then slide, or a ball's three
}

export interface State {
  q: Float64Array; // of b against a from the built pose, never wrapped: radians times SCALE, or LDU; 0 for a ball's
  moves: RigidMove[]; // per body
  slipped: Float64Array; // LDU per coupling of the network, what it still owes
}

// Coordinates tied to each other, with what ties them.
export interface Component {
  coords: number[];
  loops: MechanismJoint[];
  carried: MechanismJoint[]; // universal and constant-velocity joints, each of which carries a turn
  couplings: Coupling[];
}

// A body that keeps its attitude about the axis of its hinge where nothing turns it.
interface Level {
  body: number;
  coord: number;
  axis: Vec3; // as built
}

// Conditions on the coordinates: their coefficients and the amount by which the pose misses each, the couplings' last.
interface Conditions {
  rows: Float64Array[];
  miss: number[];
  joints: MechanismJoint[]; // of the rows before the couplings'
}

// How a body moves.
export interface Velocity {
  w: Vec3; // radians per unit of the driver
  v: (p: Vec3) => Vec3; // of a world point on it, LDU
}

// A joint between two bodies, by their indices.
interface Between {
  joint: MechanismJoint;
  a: number;
  b: number;
}

export interface Solved {
  state: State;
  way: Float64Array; // how far every coordinate has moved, of a ball about each axis in SCALE
  miss: number; // LDU, the worst by which a loop stays open or a coupling has slipped
  worst: MechanismJoint | Coupling | null; // what misses by it
  held: Coupling[]; // that hold one way and did
}

// How everything moves per unit of each of n coordinates at a pose: a body moves with those between it and the root of its tree, and with no other.
interface Twists {
  by: Float64Array; // six rows of n: the angular velocity that each coordinate gives, then the velocity of the point at the world's origin
  on: Int32Array[]; // per body, the coordinates it moves with, in ascending order
}

// A pose on the way of a step.
interface Round extends Omit<Solved, "held"> {
  owed: number[]; // LDU per coupling
  t: Twists;
  rows: Float64Array[]; // conditions
  open: number[]; // LDU by which each is missed
  gap: number; // the sum of their squares
}

const DEGREES = 180 / Math.PI;
const E: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
const aboutPoint = (p: Vec3, rotation: Mat3): RigidMove => ({ rotation, shift: subVec(p, mulVec(rotation, p)) });
const after = (outer: RigidMove, inner: RigidMove): RigidMove => ({ rotation: mulMat(outer.rotation, inner.rotation), shift: movePoint(outer, inner.shift) });
const inverse = ({ rotation, shift }: RigidMove): RigidMove => ({ rotation: transpose(rotation), shift: scaleVec(mulVec(transpose(rotation), shift), -1) });
const turnBy = (v: Vec3): Mat3 => {
  const angle = length(v);
  return angle < NO_TURN ? IDENTITY : rotationAbout(scaleVec(v, 1 / angle), angle * DEGREES);
};
// The shortest turn of one direction onto another.
const swing = (from: Vec3, to: Vec3): Mat3 => {
  const x = cross(from, to);
  const sine = length(x);
  return sine < NO_TURN ? IDENTITY : rotationAbout(scaleVec(x, 1 / sine), Math.atan2(sine, dot(from, to)) * DEGREES);
};
// How far a rotation turns about an axis once its swing is taken off, radians.
const twistOf = (r: Mat3, axis: Vec3): number => {
  const w = Math.sqrt(Math.max(0, 1 + r[0] + r[4] + r[8])) / 2;
  return 2 * Math.atan2(dot(sineAxis(r), axis) / Math.max(2 * w, NO_TURN), w);
};
// Along an axle in a round hole, where friction holds a part until something pushes it.
const slidesInBore = ({ joint, kind }: Coord): boolean => joint.bore && kind === "slide";
const isFit = ({ joint, kind }: Coord): boolean => joint.hold === "fit" && kind === "slide";
const isPowered = (j: MechanismJoint): boolean => j.motor !== null || j.pushed !== null;
const isDriver = (j: MechanismJoint): boolean => isPowered(j) || j.hands.length > 0 || j.spring;

export class Mechanism {
  readonly net: Network;
  readonly ids: string[]; // the part that stands for each body
  readonly coords: Coord[] = [];
  readonly tree: (TreeEdge | null)[]; // per body, the joint it hangs on
  readonly live: Between[]; // every joint between two bodies
  readonly loops: MechanismJoint[] = []; // the joints that close loops
  readonly #twins = new Map<MechanismJoint, MechanismJoint>(); // each joint between the same two bodies as another that adds nothing, with that other: a bearing on its line, and a slide that moves by itself beside a parallel one
  readonly carried: MechanismJoint[]; // the universal and constant-velocity joints, in a loop or not
  readonly whole: Component;
  readonly pushes = new Map<Coupling, ReadonlySet<number>>(); // the relations by place that hold one way, each with the coordinates that move where its last part comes off what pushes it
  readonly pressed = new Set<Coupling>(); // those of them whose last part something presses on
  readonly falls = new Set<number>(); // the coordinates of what is pressed on
  readonly #play: number;
  readonly #on = new WeakMap<number[], Int32Array[]>(); // as #columns gives them, by its coordinates
  readonly #index: Map<string, number>; // by the part that stands for a body, and by link
  readonly #order: number[] = []; // bodies, parents first
  readonly #root: Int32Array; // per body, the root of its tree
  readonly #straight: Map<MechanismJoint, Mat3>; // the built swing of a constant-velocity joint
  readonly #ties: Component[]; // each condition alone, with the coordinates between its bodies

  // The trees grow from the first motor's body, then from the heaviest not yet reached, bodies with teeth last.
  constructor(net: Network, play = LOOSE) {
    this.net = net;
    this.#play = play;
    const links = linksOf(net.loops);
    const bodies = net.bodies();
    this.ids = [...bodies.keys()].filter((id) => !links.has(id));
    this.#index = new Map(this.ids.map((id, i) => [id, i]));
    this.tree = this.ids.map(() => null);
    this.#root = new Int32Array(this.ids.length).fill(-1);
    this.live = net.joints.map((joint) => ({ joint, a: this.bodyOf(joint.a), b: this.bodyOf(joint.b) })).filter(({ a, b }) => a !== b);
    for (const { links: own, sprockets } of net.loops) {
      const turning = new Set(sprockets.map((s) => this.bodyOf(s.id)));
      const [frame = 0] = this.live.flatMap(({ a, b }) => (turning.has(a) === turning.has(b) ? [] : [turning.has(a) ? b : a])).sort((a, b) => this.partsOf(b).length - this.partsOf(a).length);
      for (const l of own) this.#index.set(l.id, frame);
    }
    const used = this.#grow(bodies);
    for (const { joint: j } of this.live) if (!used.has(j)) {
      const twin = [...used].find((x) => (turnsOnLine(j)
        ? turnsOnLine(x) && (x.type === "revolute" || slides(j)) && this.#samePair(x, j) && sameLine(x, j, LINE_TOLERANCE)
        : j.pushed && x.type === "prismatic" && this.#samePair(x, j) && length(cross(x.axis, j.axis)) < PARALLEL_SINE));
      if (twin) {
        this.#twins.set(j, twin);
        continue;
      }
      used.add(j);
      this.loops.push(j);
    }
    this.carried = this.live.map((x) => x.joint).filter((j) => j.type === "universal" || j.type === "cv");
    this.#straight = new Map(this.carried.filter((j) => j.type === "cv").map((j) => [j, swing(j.axis, j.axisB)]));
    this.whole = { coords: this.coords.map((_, c) => c), loops: this.loops, carried: this.carried, couplings: net.couplings };
    const tie = (parts: string[], own: Partial<Component>): Component => ({ coords: parts.slice(1).flatMap((p) => this.#between(this.bodyOf(parts[0]), this.bodyOf(p)).flatMap((b) => this.tree[b]!.coords)), loops: [], carried: [], couplings: [], ...own });
    this.#ties = [...this.loops.map((j) => tie([j.a, j.b], { loops: [j] })), ...this.carried.map((j) => tie([j.a, j.b], { carried: [j] })), ...net.couplings.map((c) => tie(c.parts, { couplings: [c] }))];
  }

  // The body a part travels with: its own, or for a link of a tread or chain, which is of none, the largest that its sprockets hang on.
  bodyOf(part: string): number {
    return this.#index.get(this.net.body(part))!;
  }

  // The root of the tree a body hangs in.
  rootOf(body: number): number {
    return this.#root[body];
  }

  // The parts of a body, without the links that travel with it.
  partsOf(body: number): PartView[] {
    return this.net.bodies().get(this.ids[body])!;
  }

  // The joints that take part in the trees: drivers and springs first, then by COST.
  #grow(bodies: Map<string, PartView[]>): Set<MechanismJoint> {
    const around = this.ids.map((): Between[] => []);
    for (const x of this.live) for (const b of [x.a, x.b]) around[b].push(x);
    const cost = (j: MechanismJoint): number => (isDriver(j) ? DRIVER_COST : COST[j.type]);
    const used = new Set<MechanismJoint>();
    const from = (root: number): void => {
      const reach = (b: number): void => {
        this.#root[b] = root;
        this.#order.push(b);
        open.push(...around[b].filter((x) => !used.has(x.joint)));
      };
      const open: Between[] = [];
      reach(root);
      while (open.length > 0) {
        const [{ joint: j, a, b }] = open.splice(open.reduce((best, x, i) => (cost(x.joint) < cost(open[best].joint) ? i : best), 0), 1);
        if (this.#root[a] >= 0 && this.#root[b] >= 0) continue;
        const [parent, child, sign] = this.#root[a] >= 0 ? [a, b, 1 as const] : [b, a, -1 as const];
        const kinds: [Coord["kind"], number][] = j.type === "revolute" ? [["turn", 0]] : j.type === "prismatic" ? [["slide", 0]] : j.type === "cylindrical" ? [["turn", 0], ["slide", 0]] : [["spin", 0], ["spin", 1], ["spin", 2]];
        used.add(j);
        this.tree[child] = { joint: j, parent, sign, coords: kinds.map(([kind, k]) => this.coords.push({ joint: j, kind, k }) - 1) };
        reach(child);
      }
    };
    const motor = this.net.joints.find((j) => j.motor);
    if (motor) from(this.bodyOf(motor.a));
    const left = this.ids.map((id, b) => ({ id, b })).filter(({ b }) => this.#root[b] < 0);
    const heaviest = left.map((x) => ({ ...x, grams: left.length > 1 ? gramsOf(bodies.get(x.id)!) : 0 })).sort((x, y) => y.grams - x.grams).map((x) => x.b);
    // What stands still in a group that nothing or only teeth join to the others is no body with teeth, where it has another.
    const coupled = new Set(this.net.couplings.flatMap(tiedBy).map((p) => this.bodyOf(p)));
    for (const b of [...heaviest.filter((x) => !coupled.has(x)), ...heaviest]) if (this.#root[b] < 0) from(b);
    return used;
  }

  #samePair(x: MechanismJoint, y: MechanismJoint): boolean {
    const [a, b] = [this.bodyOf(y.a), this.bodyOf(y.b)];
    return [[a, b], [b, a]].some(([p, q]) => this.bodyOf(x.a) === p && this.bodyOf(x.b) === q);
  }

  // The joint whose coordinates say how a joint stands: itself, or the one it doubles; way: -1 where that counts the other way.
  countedBy(j: MechanismJoint): { joint: MechanismJoint; way: 1 | -1 } {
    const joint = this.#twins.get(j) ?? j;
    return { joint, way: (this.bodyOf(joint.a) === this.bodyOf(j.a)) === (dot(joint.axis, j.axis) > 0) ? 1 : -1 };
  }

  // The coordinates that move the last part of a coupling and none of its others.
  #fallsBy({ parts }: Coupling): number[] {
    const above = (part: string): number[] => {
      const out: number[] = [];
      for (let e = this.tree[this.bodyOf(part)]; e; e = this.tree[e.parent]) out.push(...e.coords);
      return out;
    };
    const others = parts.slice(0, -1).flatMap(above);
    return above(parts.at(-1)!).filter((c) => !others.includes(c));
  }

  // The bodies on the way between two in the tree, but for the one where the ways up meet.
  #between(a: number, b: number): number[] {
    const up = (x: number): number[] => {
      const out = [x];
      for (let e = this.tree[x]; e; e = this.tree[e.parent]) out.push(e.parent);
      return out;
    };
    const [ua, ub] = [up(a), up(b)];
    return [...ua.filter((x) => !ub.includes(x)), ...ub.filter((x) => !ua.includes(x))].filter((x) => this.tree[x]);
  }

  // The joints of the tree that a loop runs through from one side of the joint that closes it to the other.
  joinedBy(loop: MechanismJoint): MechanismJoint[] {
    return this.#between(this.bodyOf(loop.a), this.bodyOf(loop.b)).map((x) => this.tree[x]!.joint);
  }

  // Whether a loop closes by itself in every pose: one through hinges on one line only, as a shaft in the bearings of two bodies, and one of two parallel slides between the same two bodies, as a carriage on two axles.
  isPlain(loop: MechanismJoint): boolean {
    const joints = this.joinedBy(loop);
    if (slides(loop) && joints.length === 1 && slides(joints[0]) && length(cross(loop.axis, joints[0].axis)) < PARALLEL_SINE) return true;
    return turnsOnLine(loop) && joints.every((j) => turnsOnLine(j) && sameLine(j, loop, LINE_TOLERANCE));
  }

  built(): State {
    return { q: new Float64Array(this.coords.length), moves: this.ids.map(() => STILL), slipped: new Float64Array(this.net.couplings.length) };
  }

  // The coordinates tied to the given ones through loops, shaft joints and couplings, and what ties them.
  partOf(start: number[]): Component {
    const coords = new Set(start);
    const own = new Set<Component>();
    for (let before = -1; before < own.size;) {
      before = own.size;
      for (const t of this.#ties) if (!own.has(t) && t.coords.some((c) => coords.has(c))) {
        own.add(t);
        for (const c of t.coords) coords.add(c);
      }
    }
    const all = this.#ties.filter((t) => own.has(t));
    return { coords: [...coords].sort((a, b) => a - b), loops: all.flatMap((t) => t.loops), carried: all.flatMap((t) => t.carried), couplings: all.flatMap((t) => t.couplings) };
  }

  // Per body, the places in `own` of the coordinates between it and the root of its tree, in ascending order.
  #columns(own: number[]): Int32Array[] {
    const known = this.#on.get(own);
    if (known) return known;
    const column = new Int32Array(this.coords.length).fill(-1);
    own.forEach((c, k) => (column[c] = k));
    const on = this.ids.map(() => new Int32Array(0));
    for (const b of this.#order) {
      const e = this.tree[b];
      if (e) on[b] = Int32Array.from([...on[e.parent], ...e.coords.map((c) => column[c]).filter((j) => j >= 0)]).sort();
    }
    this.#on.set(own, on);
    return on;
  }

  // How each coordinate of `own` moves whatever hangs on it.
  #twists(s: State, own: number[]): Twists {
    const n = own.length;
    const column = new Int32Array(this.coords.length).fill(-1);
    own.forEach((c, k) => (column[c] = k));
    const by = new Float64Array(6 * n);
    for (const b of this.#order) {
      const e = this.tree[b];
      if (!e || e.coords.every((c) => column[c] < 0)) continue;
      const up = s.moves[e.parent];
      const axis = scaleVec(mulVec(up.rotation, e.joint.axis), e.sign);
      const point = movePoint(up, e.joint.point);
      for (const c of e.coords) {
        const j = column[c];
        if (j < 0) continue;
        const { kind, k } = this.coords[c];
        const w = kind === "slide" ? ZERO : scaleVec(kind === "turn" ? axis : E[k], 1 / SCALE);
        const v = kind === "slide" ? axis : cross(point, w);
        for (let i = 0; i < 3; i += 1) {
          by[i * n + j] = w[i];
          by[(3 + i) * n + j] = v[i];
        }
      }
    }
    return { by, on: this.#columns(own) };
  }

  // The conditions of a component at a pose, on its coordinates. `even`: a universal joint carries the turn evenly, as it does on average over a turn, and counts as closed.
  rows(s: State, part: Component = this.whole, even = false, t = this.#twists(s, part.coords)): Conditions {
    const n = part.coords.length;
    const out: Conditions = { rows: [], miss: [], joints: [] };
    // Adds f . v(p) + m . w of a body to a row.
    const add = (row: Float64Array, body: number, p: Vec3, f: Vec3, m: Vec3): void => {
      const w = addVec(cross(p, f), m);
      const { by } = t;
      for (const j of t.on[body]) row[j] += f[0] * by[3 * n + j] + f[1] * by[4 * n + j] + f[2] * by[5 * n + j] + w[0] * by[j] + w[1] * by[n + j] + w[2] * by[2 * n + j];
    };
    const put = (joint: MechanismJoint, miss: number, terms: [body: number, p: Vec3, f: Vec3, m: Vec3][]): void => {
      const row = new Float64Array(n);
      for (const x of terms) add(row, ...x);
      out.rows.push(row);
      out.miss.push(miss);
      out.joints.push(joint);
    };
    for (const j of part.loops) {
      const [a, b] = [this.bodyOf(j.a), this.bodyOf(j.b)];
      const [ma, mb] = [s.moves[a], s.moves[b]];
      const [pa, pb] = [movePoint(ma, j.point), movePoint(mb, j.point)];
      const d = subVec(pa, pb);
      const [own, axis] = [mulVec(ma.rotation, j.axis), mulVec(mb.rotation, j.axis)];
      // The joint's point on a stays on b's: across a slide, whose axis turns with b, else in every direction.
      for (const e of slides(j) ? square(axis) : E) put(j, dot(d, e), [[a, pa, e, ZERO], [b, pb, scaleVec(e, -1), slides(j) ? cross(e, d) : ZERO]]);
      if (j.type === "prismatic") {
        const off = sineAxis(mulMat(ma.rotation, transpose(mb.rotation)));
        for (const e of E) put(j, SCALE * dot(off, e), [[a, pa, ZERO, scaleVec(e, SCALE)], [b, pb, ZERO, scaleVec(e, -SCALE)]]);
      } else if (j.type === "revolute" || j.type === "cylindrical") {
        for (const e of square(axis)) put(j, SCALE * dot(subVec(own, axis), e), [[a, pa, ZERO, scaleVec(cross(own, e), SCALE)], [b, pb, ZERO, scaleVec(cross(axis, e), -SCALE)]]);
      }
    }
    for (const j of part.carried) {
      const [a, b] = [this.bodyOf(j.a), this.bodyOf(j.b)];
      const [ra, rb] = [s.moves[a].rotation, s.moves[b].rotation];
      let miss = 0;
      let w: Vec3;
      if (j.type === "universal" && !even) {
        const [x, y] = [mulVec(ra, j.pins![0]), mulVec(rb, j.pins![1])]; // the cross's two axes stay square
        w = cross(x, y);
        miss = SCALE * dot(x, y);
      } else {
        const [x, y] = [mulVec(ra, j.axis), mulVec(rb, j.axisB)]; // both shafts turn alike about the line halfway between them
        w = scaleVec(addVec(x, y), -1 / Math.max(1 + dot(x, y), FACING));
        if (j.type === "cv") miss = SCALE * twistOf(mulMat(transpose(ra), mulMat(rb, this.#straight.get(j)!)), j.axis);
      }
      put(j, miss, [[a, ZERO, ZERO, scaleVec(w, SCALE)], [b, ZERO, ZERO, scaleVec(w, -SCALE)]]);
    }
    const moveOf = (p: string): RigidMove => s.moves[this.bodyOf(p)];
    for (const c of part.couplings) {
      const row = new Float64Array(n);
      for (const x of c.terms(moveOf, even)) add(row, this.bodyOf(x.part), x.at, x.force, x.moment);
      out.rows.push(row);
      out.miss.push(c.gap?.(moveOf) ?? 0);
    }
    return out;
  }

  // The free coordinates at a pose and how everything moves with each, under the conditions of a component that holds every coordinate, without the coordinates that `held` says stay put. A coupling that holds one way leaves its shaft free the other, so it is no condition.
  motions(s: State, part: Component, rank: number[], held: (c: Coord) => boolean = () => false): Elimination {
    const { rows } = this.rows(s, { ...part, couplings: part.couplings.filter((c) => !c.oneWay) });
    const still = this.coords.map(held);
    for (const row of rows) still.forEach((h, c) => { if (h) row[c] = 0; });
    const { free, motions } = eliminate(rows, this.coords.length, rank, this.#play);
    return { free: free.filter((c) => !still[c]), motions: motions.filter((_, i) => !still[free[i]]) };
  }

  // One row per body of `level` whose hinge is in the component: it does not turn about that hinge's axis.
  #levelRows(s: State, part: Component, level: Level[], weight: number, { by, on }: Twists): Float64Array[] {
    const n = part.coords.length;
    return level.filter((l) => part.coords.includes(l.coord)).map(({ body, axis }) => {
      const w = scaleVec(mulVec(s.moves[body].rotation, axis), SCALE * weight);
      const row = new Float64Array(n);
      for (const j of on[body]) row[j] = w[0] * by[j] + w[1] * by[n + j] + w[2] * by[2 * n + j];
      return row;
    });
  }

  // The pose after increments of the coordinates of a component. A ball's child takes its whole turn in world axes, so a long spin of a half shaft stays exact.
  #advance(s: State, own: number[], dq: Float64Array, { by: twist, on }: Twists): State {
    const n = own.length;
    const q = Float64Array.from(s.q);
    own.forEach((c, k) => { if (this.coords[c].kind !== "spin") q[c] += dq[k]; });
    const moves = [...s.moves];
    for (const b of this.#order) {
      const e = this.tree[b];
      if (!e) continue;
      const { point, axis } = e.joint;
      const up = moves[e.parent];
      if (this.coords[e.coords[0]].kind === "spin") {
        const w = [0, 1, 2].map((i) => on[b].reduce((sum, k) => sum + twist[i * n + k] * dq[k], 0)) as Vec3;
        const rotation = mulMat(turnBy(w), s.moves[b].rotation);
        moves[b] = { rotation, shift: subVec(movePoint(up, point), mulVec(rotation, point)) };
        continue;
      }
      moves[b] = e.coords.reduce((m, c) => {
        const by = q[c] * e.sign;
        return after(m, this.coords[c].kind === "turn" ? aboutPoint(point, rotationAbout(axis, (by / SCALE) * DEGREES)) : { rotation: IDENTITY, shift: scaleVec(axis, by) });
      }, up);
    }
    return { q, moves, slipped: s.slipped };
  }

  // What each coupling of a component slips on the straight way of its coordinates from a pose.
  #slip(s: State, { coords, couplings }: Component, way: Float64Array): number[] {
    const t = this.#twists(s, coords);
    const read = HALFWAY.map((share) => this.rows(this.#advance(s, coords, way.map((v) => v * share), t), { coords, loops: [], carried: [], couplings }).rows);
    return couplings.map((_, k) => read.reduce((sum, rows) => sum + rows[k].reduce((slip, r, j) => slip + r * way[j], 0), 0) / read.length);
  }

  // Whether two relations by place push in one movement, so that one may hold in place of the other; while `pushes` does not know one yet, by the joints its last part hangs on.
  #shares(a: Coupling, b: Coupling): boolean {
    const [own, other] = [a, b].map((c) => this.pushes.get(c) ?? new Set(this.#fallsBy(c)));
    return [...own].some((c) => other.has(c));
  }

  // Solves a component without its couplings that hold one way, then again with the one that would be passed the wrong way the furthest, until none is: those by place before the others. With one by place as few of those that push in the same movement go on holding as have not been tried together, and all of them once every choice has been.
  // `passes`: how far one is passed in what was found, below 0 the wrong way.
  #held<T>(part: Component, solve: (part: Component, held: Coupling[]) => T, passes: (found: T, c: Coupling) => number): { found: T; held: Coupling[] } {
    const oneWay = part.couplings.filter((c) => c.oneWay);
    const keyOf = (list: Coupling[]): string => oneWay.map((c) => Number(list.includes(c))).join("");
    const tried = new Set<string>();
    for (let held: Coupling[] = [];;) {
      tried.add(keyOf(held));
      const left = oneWay.filter((c) => !held.includes(c));
      const found = solve(left.length === 0 ? part : { ...part, couplings: part.couplings.filter((c) => !left.includes(c)) }, held);
      const [wrong] = left.map((c) => ({ c, by: passes(found, c) })).filter(({ by }) => by < -EXACT).sort((a, b) => Number(!a.c.gap) - Number(!b.c.gap) || a.by - b.by);
      if (!wrong) return { found, held };
      const others = wrong.c.gap ? held.filter((c) => c.gap && this.#shares(c, wrong.c)) : [];
      const keep = held.filter((c) => !others.includes(c));
      const choices = others.reduce<Coupling[][]>((all, c) => [...all, ...all.map((list) => [...list, c])], [[]]).sort((a, b) => a.length - b.length).map((list) => [...keep, ...list, wrong.c]);
      held = choices.find((list) => !tried.has(keyOf(list))) ?? choices.at(-1)!;
    }
  }

  // Moves coordinate `drive` by `by` and closes every loop of the component; its other coordinates move as little as their stiffness allows, and the bodies of `level` keep their attitude where nothing turns them. What a coupling slips it owes to the next round, and to the next step; one that holds places owes what the pose itself misses.
  // A round that is too long is shortened, and one that would leave the loops further open is halved until it does not. So a loop that cannot close ends where it is open least, and none leaps to another way of closing.
  // `guess`: how far every coordinate has moved where the closing of the loops begins; without it as far as they are likely to.
  step(s: State, part: Component, drive: number, by: number, stiff: Float64Array, level: Level[], guess?: Float64Array): Solved {
    // The bodies that no coupling holding one way takes along in the step.
    const lets = (taken: Coupling[]): Level[] => level.filter(({ body }) => {
      const on = part.couplings.filter((c) => c.oneWay && this.bodyOf(c.parts.at(-1)!) === body);
      return on.length > 0 && !on.some((c) => taken.includes(c));
    });
    const { found, held } = this.#held(part, (own, taken) => this.#step(s, own, drive, by, stiff, level, lets(taken), this.#sinking(part, taken), guess), ({ way, state }, c) => (c.gap ? c.gap((p) => state.moves[this.bodyOf(p)]) : this.#slip(s, { ...part, couplings: [c] }, Float64Array.from(part.coords, (k) => way[k]))[0]));
    return { ...found, held };
  }

  // The relations by place of a component that something presses a part on and that do not hold it.
  #sinking({ coords, couplings }: Component, held: Coupling[]): Component {
    return { coords, loops: [], carried: [], couplings: couplings.filter((c) => this.pressed.has(c) && !held.includes(c)) };
  }

  // `sinking`: what is pressed on begins SINKS below the nearest of these while what pushes it stands, so that the one it is deepest in is found to hold it.
  #step(s: State, part: Component, drive: number, by: number, stiff: Float64Array, level: Level[], still: Level[], sinking: Component, guess?: Float64Array): Omit<Solved, "held"> {
    const damp = Float64Array.from(part.coords, (c) => DAMP * stiff[c]);
    const push = Float64Array.from(part.coords, (c) => (c === drive ? PUSH : 0));
    const own = part.couplings.map((c) => this.net.couplings.indexOf(c));
    const curved = part.loops.length > 0 && part.couplings.length > 0; // a loop moves what is coupled along a curve
    const due = own.map((k) => s.slipped[k] ?? 0); // none yet of a coupling that is not of the network
    const read = (state: State, way: Float64Array, slipped: number[], first = false): Round => {
      const t = this.#twists(state, part.coords);
      const { rows, miss, joints } = this.rows(state, part, first, t);
      const owed = slipped.map((v, k) => (part.couplings[k].gap ? miss[joints.length + k] : v));
      const open = [...miss.slice(0, joints.length), ...owed];
      const most = open.reduce((worst, v, r) => (Math.abs(v) > Math.abs(open[worst] ?? 0) ? r : worst), 0);
      return { state, way, owed, t, rows, open, gap: open.reduce((sum, v) => sum + v * v, 0), miss: Math.abs(open[most] ?? 0), worst: open[most] ? (joints[most] ?? part.couplings[most - joints.length]) : null };
    };
    const go = (from: Round, x: Float64Array): Round => {
      const way = from.way.map((v, k) => v + x[k]); // from `s` on
      const bends = curved && x.some((v) => Math.abs(v) > BENDS);
      const owed = bends ? this.#slip(s, part, way).map((v, k) => v + due[k]) : from.owed.map((v, k) => v + from.rows[from.open.length - own.length + k].reduce((sum, r, j) => sum + r * x[j], 0));
      return read(this.#advance(from.state, part.coords, x, from.t), way, owed);
    };
    // A round no longer than LEAP. The drive keeps its own move, which no loop bends.
    const short = ({ rows }: Round, x: Float64Array): Float64Array => {
      const loops = rows.slice(0, rows.length - own.length);
      const most = x.reduce((far, v, k) => (part.coords[k] !== drive && Math.abs(v) > far && loops.some((r) => r[k] !== 0) ? Math.abs(v) : far), 0);
      return most > LEAP ? x.map((v, k) => (part.coords[k] === drive ? v : (v * LEAP) / most)) : x;
    };
    const built = read(s, new Float64Array(part.coords.length), due, true);
    const levels = this.#levelRows(s, part, level, LEVEL_STEP, built.t);
    const rests = this.#levelRows(s, part, still, LEVEL_STEP, built.t); // also while the loops close
    const sinks = this.rows(s, sinking, false, built.t);
    const sink = sinking.couplings.map((c, r) => {
      const own = this.#fallsBy(c);
      part.coords.forEach((x, k) => { if (!own.includes(x)) sinks.rows[r][k] = 0; });
      return -SINKS - Math.min(...sinks.miss.filter((_, n) => this.#shares(sinking.couplings[n], c)));
    });
    const likely = (): Float64Array => short(built, solveDamped([...built.rows, push, ...levels, ...sinks.rows], [...built.open.map((v) => -v), PUSH * by, ...levels.map(() => 0), ...sink], damp));
    let here = go(built, guess ? Float64Array.from(part.coords, (c) => guess[c]) : likely());
    for (let round = 1; round < ROUNDS && here.miss >= EXACT;) {
      let x = short(here, solveDamped([...here.rows, push, ...rests], [...here.open.map((v) => -v), 0, ...rests.map(() => 0)], damp));
      let next = go(here, x);
      for (round += 1; next.gap > here.gap && round < ROUNDS; round += 1) {
        x = x.map((v) => v / 2);
        next = go(here, x);
      }
      const least = next.gap > here.gap * (1 - SETTLED);
      if (next.gap <= here.gap) here = next;
      if (least) break;
    }
    const slipped = Float64Array.from(s.slipped);
    own.forEach((k, i) => (slipped[k] = here.owed[i]));
    const way = new Float64Array(this.coords.length);
    part.coords.forEach((c, k) => (way[c] = here.way[k]));
    return { state: { ...here.state, slipped }, way, miss: here.miss, worst: here.worst };
  }

  // The rates of all coordinates when `drive` moves by 1, universal joints turning evenly. blocked: a condition stays broken, so the driver cannot move; slipping: the couplings among them, each measured against the fastest movement in it. `toward`: -1 where the drive moves the other way, which tells for a coupling that holds one way; the rates are per 1 all the same. A relation by place that holds one way takes part where the two touch.
  rates(s: State, part: Component, drive: number, stiff: Float64Array, level: Level[], toward: 1 | -1 = 1): Pick<Drive, "rate" | "blocked" | "slipping"> {
    const near = { ...part, couplings: part.couplings.filter((c) => !c.oneWay || !c.gap || c.gap((p) => s.moves[this.bodyOf(p)]) <= CLOSES) };
    return this.#held(near, (own) => this.#rates(s, own, drive, stiff, level), ({ rate }, c) => toward * this.rows(s, { ...part, loops: [], carried: [], couplings: [c] }, true).rows[0].reduce((sum, r, j) => sum + r * rate[part.coords[j]], 0)).found;
  }

  #rates(s: State, part: Component, drive: number, stiff: Float64Array, level: Level[]): Pick<Drive, "rate" | "blocked" | "slipping"> {
    const t = this.#twists(s, part.coords);
    const { rows, joints } = this.rows(s, part, true, t);
    const push = Float64Array.from(part.coords, (c) => (c === drive ? PUSH : 0));
    const levels = this.#levelRows(s, part, level, LEVEL_RATE, t);
    const x = solveDamped([...rows.map((r) => r.map((v) => FIRM * v)), push, ...levels], [...rows.map(() => 0), PUSH, ...levels.map(() => 0)], Float64Array.from(part.coords, (c) => DAMP * stiff[c]));
    const rate = new Float64Array(this.coords.length);
    part.coords.forEach((c, k) => (rate[c] = x[k]));
    const least = BLOCKED * (this.#play / LOOSE);
    const terms = rows.map((r) => r.map((v, j) => v * x[j]));
    const broken = (r: Float64Array): number => Math.abs(r.reduce((sum, v) => sum + v, 0));
    const fastest = (r: Float64Array): number => r.reduce((most, v) => Math.max(most, Math.abs(v)), SLOWEST);
    const slipping = part.couplings.filter((_, k) => {
      const own = terms[joints.length + k];
      return broken(own) > least * Math.min(1, fastest(own));
    });
    return { rate, blocked: slipping.length > 0 || terms.slice(0, joints.length).some((r) => broken(r) > least), slipping };
  }

  // How each body moves at rates of all coordinates.
  velocity(s: State, rate: Float64Array): Velocity[] {
    return this.#velocities(this.#twists(s, this.whole.coords), rate);
  }

  #velocities(twists: Twists, rate: Float64Array): Velocity[] {
    const x = this.#speeds(twists, rate);
    return this.ids.map((_, b) => {
      const [w, v]: Vec3[] = [[x[6 * b], x[6 * b + 1], x[6 * b + 2]], [x[6 * b + 3], x[6 * b + 4], x[6 * b + 5]]];
      return { w, v: (p) => addVec(v, cross(w, p)) };
    });
  }

  // Six numbers a body: its angular velocity and the velocity of its point at the world's origin.
  #speeds({ by, on }: Twists, rate: Float64Array): Float64Array {
    const n = this.coords.length;
    const x = new Float64Array(6 * on.length);
    on.forEach((own, b) => {
      for (const c of own) if (rate[c] !== 0) for (let i = 0; i < 6; i += 1) x[6 * b + i] += by[i * n + c] * rate[c];
    });
    return x;
  }

  // The bodies of one tree that move alike in every one of the motions, as lists of two or more; `across`: of all trees. What two differ by is play up to a share of the faster one's speed.
  alike(s: State, motions: Float64Array[], across = false): number[][] {
    const twists = this.#twists(s, this.whole.coords);
    const speeds = this.ids.map(() => new Float64Array(6 * motions.length)); // per body, six numbers a motion
    motions.forEach((motion, m) => {
      const x = this.#speeds(twists, motion);
      speeds.forEach((own, b) => own.set(x.subarray(6 * b, 6 * b + 6), 6 * m));
    });
    const near = this.ids.map((id, b) => (this.tree[b] ? movePoint(s.moves[b], this.tree[b].joint.point) : movePoint(s.moves[b], this.net.view.part(id).position)));
    const least = this.#play * Math.max(SLOWEST, 1) * (1 + 1e-6); // two that differ by more in one number are not alike, however fast they are
    const same = (a: number, b: number): boolean => {
      if (!across && this.#root[a] !== this.#root[b]) return false;
      const [p, x, y] = [near[a], speeds[a], speeds[b]];
      for (let i = 0; i < x.length; i += 6) {
        const [r, q, z] = [x[i] - y[i], x[i + 1] - y[i + 1], x[i + 2] - y[i + 2]];
        const [e, f, g] = [x[i + 3] - y[i + 3], x[i + 4] - y[i + 4], x[i + 5] - y[i + 5]];
        if (r === 0 && q === 0 && z === 0 && e === 0 && f === 0 && g === 0) continue;
        if (Math.abs(r) * SCALE > least || Math.abs(q) * SCALE > least || Math.abs(z) * SCALE > least) return false;
        if (Math.abs(e + q * p[2] - z * p[1]) > least || Math.abs(f + z * p[0] - r * p[2]) > least || Math.abs(g + r * p[1] - q * p[0]) > least) return false;
        const [w, u]: Vec3[] = [[x[i], x[i + 1], x[i + 2]], [y[i], y[i + 1], y[i + 2]]];
        const [v, t] = [addVec([x[i + 3], x[i + 4], x[i + 5]], cross(w, p)), addVec([y[i + 3], y[i + 4], y[i + 5]], cross(u, p))];
        const play = this.#play * Math.max(SLOWEST, Math.min(1, Math.max(length(w) * SCALE, length(v), length(u) * SCALE, length(t))));
        if (length(subVec(w, u)) * SCALE > play || length(subVec(v, t)) > play) return false;
      }
      return true;
    };
    const lists: number[][] = [];
    this.ids.forEach((_, b) => {
      const hit = lists.find((l) => same(l[0], b));
      if (hit) hit.push(b);
      else lists.push([b]);
    });
    return lists.filter((l) => l.length > 1);
  }

  // A pose of two movements at once: each body takes its move against its parent from `a` where its coordinates are in `own`, else from `b`, and a coupling the greater of its two debts.
  combine(a: State, own: number[], b: State): State {
    const q = Float64Array.from(b.q);
    for (const c of own) q[c] = a.q[c];
    const moves = [...b.moves];
    for (const x of this.#order) {
      const e = this.tree[x];
      if (!e) continue;
      const from = own.includes(e.coords[0]) ? a : b;
      moves[x] = after(moves[e.parent], after(inverse(from.moves[e.parent]), from.moves[x]));
    }
    return { q, moves, slipped: a.slipped.map((v, k) => (Math.abs(v) > Math.abs(b.slipped[k]) ? v : b.slipped[k])) };
  }
}

export type Held = "driven" | "detent" | "differential" | "friction" | "spins" | "rolls" | "hangs" | "string" | "one way" | "free";

// One of the independent movements of a mechanism.
export interface Movement {
  coord: number; // that moves by 1 in it
  motion: Float64Array; // of every coordinate
  held: Held; // what keeps it where it is
  bodies: number[]; // that move
}

// Whether nothing holds a movement, or only a string: a driver moves its load without it where it can.
const givesWay = ({ held }: Movement): boolean => held === "free" || held === "string";

export interface Analysis {
  net: Network; // with every body that cannot move against another united with it
  mech: Mechanism;
  at: State; // the pose in which the movements were counted: the built one, or one further on where the built one is a dead centre
  movements: Movement[];
  stiff: Float64Array; // per coordinate, how much it resists
  levels: Level[]; // hanging parts and loose shafts
  stuck: ReadonlySet<Coupling>; // the relations by place that hold one way whose last part no movement takes off the others
  stays: ReadonlyMap<Coupling, Coupling[][]>; // the relations by place that hold one way whose last part nothing presses back, each with the others of them that could push it back where they touch, for each way it comes off
}

// The pose NUDGES on along each of these coordinates in turn, as far as the loops close. `by`: how far a nudge moves it.
function onwards(mech: Mechanism, from: State, coords: number[], partOf: (coord: number) => Component, stiff: Float64Array, by = NUDGE): State {
  let far = from;
  for (const c of coords) for (let k = 0; k < NUDGES; k += 1) {
    const next = mech.step(far, partOf(c), c, by, stiff, []);
    if (next.miss > CLOSES) break;
    far = next.state;
  }
  return far;
}

// Of lists of bodies that move alike as built, what still does further on along each movement both ways, with the loops closed. Each is followed by itself, because one may take another back: a universal joint that slides along two shafts in line holds them straight. A slide goes as far as turns its fastest body by a nudge.
function lasting(mech: Mechanism, lists: number[][], { free, motions: built }: Elimination, uncoupled: Component): number[][] {
  const stiff = new Float64Array(mech.coords.length).fill(1);
  let left = lists;
  for (const [i, c] of free.entries()) {
    const turns = Math.max(...mech.velocity(mech.built(), built[i]).map(({ w }) => length(w) * SCALE));
    const by = NUDGE / Math.min(1, Math.max(SLOW_TURN, turns || 1));
    for (const way of [by, -by]) {
      if (left.length === 0) return left;
      const far = onwards(mech, mech.built(), [c], () => uncoupled, stiff, way);
      const { motions } = mech.motions(far, uncoupled, mech.coords.map(() => 0));
      const later = new Map(mech.alike(far, motions).flatMap((l, k) => l.map((b) => [b, k] as const)));
      left = left.flatMap((l) => [...Map.groupBy(l.filter((b) => later.has(b)), (b) => later.get(b)!).values()]).filter((l) => l.length > 1);
    }
  }
  return left;
}

// The network with every body united that cannot move against another, and its mechanism.
function reduced(view: ModelView, slide: boolean, play: number): { net: Network; mech: Mechanism } {
  const net = new Reduction(view, slide, play);
  net.tidy();
  for (;;) {
    const mech = new Mechanism(net, play);
    const uncoupled = { ...mech.whole, couplings: [] };
    const own = mech.motions(mech.built(), uncoupled, mech.coords.map(() => 0));
    let united = false;
    for (const [first, ...rest] of lasting(mech, mech.alike(mech.built(), own.motions), own, uncoupled)) {
      for (const b of rest) united = net.union(mech.ids[first], mech.ids[b]) || united;
    }
    if (united) net.tidy();
    else if (!net.settle()) return { net, mech };
  }
}

const freed = new WeakMap<ModelView, Freedoms>();

// How the joints alone let the parts of a view move as drawn, with every axle sliding that nothing stops in its round hole; read once.
export function freedomsOf(view: ModelView): Freedoms {
  const known = freed.get(view);
  if (known) return known;
  const net = new Reduction(view, true, LOOSE, []);
  net.tidy();
  const mech = new Mechanism(net, LOOSE);
  const built = mech.built();
  const { motions } = mech.motions(built, mech.whole, mech.coords.map(() => 0));
  const ways = motions.map((m) => mech.velocity(built, m));
  const first = new Map(mech.alike(built, motions).flatMap((list) => list.map((b) => [b, list[0]] as const)));
  const body = (part: string): string => {
    const own = mech.bodyOf(part);
    return mech.ids[first.get(own) ?? own];
  };
  const found: Freedoms = { joints: mech.live.map((x) => x.joint).filter((j) => body(j.a) !== body(j.b)), body, speeds: (part, at) => ways.map((v) => v[mech.bodyOf(part)].v(at)) };
  freed.set(view, found);
  return found;
}

// From the line of a hinge to the centre of mass of what turns on it as drawn.
export function armOf(parts: PartView[], hinge: MechanismJoint): Vec3 {
  const { grams, moment } = weigh(parts);
  const from = subVec(scaleVec(moment, 1 / grams), hinge.point);
  return subVec(from, scaleVec(hinge.axis, dot(from, hinge.axis)));
}

// The bodies that hang: without a mesh, on one line of free, horizontal hinges on a single other body, their weight under it. Decided from the ends inward: what hangs on a body, and what only friction pins hold to it, goes with it and is no other body.
function hangingOf(net: Network, mech: Mechanism): Set<number> {
  const geared = new Set(net.couplings.flatMap(tiedBy).map((p) => mech.bodyOf(p)));
  const hanging = new Set<number>();
  const riders = new Map<number, number[]>(); // of each body that goes with another, what goes with it in turn
  const withRiders = (b: number): number[] => [b, ...(riders.get(b) ?? []).flatMap(withRiders)];
  // It comes to rest with its centre of mass under the hinge, nearer to the plumb line than to the level, or balanced on it.
  const rests = (bodies: number[], hinge: MechanismJoint): boolean => {
    const arm = armOf(bodies.flatMap((b) => mech.partsOf(b)), hinge);
    return length(arm) <= BALANCED || arm[1] > Math.SQRT1_2 * length(arm); // LDraw's y points down
  };
  for (let before = -1; before < riders.size;) {
    before = riders.size;
    mech.ids.forEach((_, b) => {
      if (riders.has(b) || !mech.tree[b] || geared.has(b)) return;
      const near = mech.live.flatMap(({ joint: j, a, b: other }) => (a === b ? [{ j, other }] : other === b ? [{ j, other: a }] : []));
      const own = near.filter((x) => !riders.has(x.other));
      if (own.length === 0 || own.some((x) => x.other !== own[0].other)) return;
      const going = [...new Set(near.filter((x) => riders.has(x.other)).map((x) => x.other))];
      if (own.every(({ j }) => j.hold === "friction")) riders.set(b, going);
      else if (own.every(({ j }) => turnsOnLine(j) && j.hold === "free" && !isDriver(j) && Math.abs(j.axis[1]) < LEVEL_AXIS) && rests([b, ...going.flatMap(withRiders)], own[0].j)) {
        riders.set(b, going);
        hanging.add(b);
      }
    });
  }
  return hanging;
}

// The joint of the gear on a differential's spindle.
export const onSpindle = (view: ModelView, { connection: { a, b } }: MechanismJoint): boolean => [a, b].some((e) => view.connector(e)?.type === "spindle");

// The body in which two bodies both turn, as the frame of two shafts; the first of them itself where there is none.
export function frameOfBoth({ live }: Mechanism, a: number, b: number): number {
  const on = neighbours(live.filter((x) => turnsOnLine(x.joint)).map((x) => [x.a, x.b]));
  const others = on(b);
  return on(a).find((x) => others.includes(x)) ?? a;
}

// How fast the sum of a coupling's terms grows while the bodies move so.
const rateOf = (mech: Mechanism, at: State, speeds: Velocity[], c: Coupling): number =>
  c.terms((p) => at.moves[mech.bodyOf(p)]).reduce((sum, x) => sum + dot(x.force, speeds[mech.bodyOf(x.part)].v(x.at)) + dot(x.moment, speeds[mech.bodyOf(x.part)].w), 0);

// How body b turns and slides against body a on a line of a as built, with the way that line has there.
export function jointSpeed({ moves }: State, speeds: Velocity[], a: number, b: number, { point, axis }: Line): { turn: Vec3; slide: number; along: Vec3 } {
  const [p, along] = [movePoint(moves[a], point), mulVec(moves[a].rotation, axis)];
  return { turn: subVec(speeds[b].w, speeds[a].w), slide: dot(subVec(speeds[b].v(p), speeds[a].v(p)), along), along };
}

// Whether something brings back what moves so off the part that pushes it: a spring that this pushes together, or its weight, where no pin that grips turns, no detent is passed and it rises by more than rubs in the joints.
function isPressed(mech: Mechanism, at: State, motion: Float64Array): boolean {
  const speeds = mech.velocity(at, motion);
  const joints = mech.live.map(({ joint, a, b }) => {
    const { turn, slide } = jointSpeed(at, speeds, a, b, joint);
    return { joint, turn: length(turn) * SCALE, slide };
  });
  if (joints.some(({ joint, slide }) => joint.spring && slide < -MOVES)) return true;
  if (joints.some(({ joint, turn, slide }) => (joint.hold === "friction" && turn > MOVES) || (joint.detent && Math.abs(slide) > MOVES))) return false;
  const moving = mech.ids.flatMap((_, b) => mech.partsOf(b).map((p) => {
    const { grams, centre } = massOf(p.catalog);
    return { grams, v: speeds[b].v(movePoint(at.moves[b], worldPoint(p, centre))) };
  })).filter(({ v }) => length(v) > MOVES);
  const most = (list: number[]): number => list.reduce((x, y) => Math.max(x, Math.abs(y)), 0);
  const rubs = RUBS * most(joints.map((j) => j.slide)) + TURN_RUBS * most(joints.map((j) => j.turn));
  return moving.reduce((sum, { grams, v }) => sum + grams * (-v[1] - rubs), 0) > 0; // LDraw's y points down
}

// What keeps each movement where it is, the first that applies. `off`: whether in it a part comes off what only pushes it.
function holdOf({ net, mech, at }: Pick<Analysis, "net" | "mech" | "at">, hanging: Set<number>, coord: number, motion: Float64Array, off: boolean): Pick<Movement, "held" | "bodies"> {
  const { joint } = mech.coords[coord];
  const speeds = mech.velocity(at, motion);
  const moves = (b: number, over: number): boolean => length(speeds[b].w) * SCALE > over || length(speeds[b].v(movePoint(at.moves[b], net.view.part(mech.ids[b]).position))) > over;
  const bodies = mech.ids.flatMap((_, b) => (moves(b, isDriver(joint) ? DRIVEN_MOVES : LOOSE) ? [b] : []));
  const turning = ({ joint: j, a, b }: Between): number => length(jointSpeed(at, speeds, a, b, j).turn) * SCALE;
  const sliding = ({ joint: j, a, b }: Between): number => Math.abs(jointSpeed(at, speeds, a, b, j).slide);
  // The gear on a differential's spindle turns while the case stands.
  const parts = (): boolean => mech.live.some((x) => onSpindle(net.view, x.joint) && turning(x) > MOVES && !moves(net.view.part(x.joint.a).catalog.differential ? x.a : x.b, LOOSE));
  const rubs = (): boolean => mech.live.some((x) => (x.joint.hold === "friction" && turning(x) > MOVES) || (x.joint.bore && slides(x.joint) && sliding(x) > MOVES));
  const spins = (): boolean => {
    if (bodies.length !== 1) return false;
    const own = mech.live.filter((x) => x.a === bodies[0] || x.b === bodies[0]);
    return own.length === 2 && own.every((x) => x.joint.type === "ball");
  };
  // Everything turns about the axle of a wheel whose own middle stands, and carries no gear.
  const rolls = (): boolean => {
    const own = bodies.flatMap((b) => mech.partsOf(b).map((p) => ({ b, p })));
    return own.every(({ p }) => !p.catalog.gear) && own.some(({ b, p }) => {
      const bore = kit().parts.is(p.catalog).wheel && p.catalog.connectors.find(isBore);
      if (!bore) return false;
      const { mid, axis } = worldConnector(p, bore);
      const line = mulVec(at.moves[b].rotation, axis);
      return length(speeds[b].v(movePoint(at.moves[b], mid))) <= LOOSE && bodies.every((x) => length(cross(speeds[x].w, line)) <= ROLL_AXIS * length(speeds[x].w) && length(speeds[x].w) * SCALE > LOOSE);
    });
  };
  // A string ends on a part that moves, and its other end stands still or is at no part.
  const tied = (): boolean => net.view.strands.some(({ start, to }) => to !== null && net.view.parts.some((p) => p.record === to && bodies.includes(mech.bodyOf(p.id))) && !(start && bodies.includes(mech.bodyOf(start.part))));
  // The last part of a coupling that holds one way, and is no relation by place, moves past it, or would the other way.
  const lets = (): boolean => net.couplings.some((c) => c.oneWay && !c.gap && bodies.includes(mech.bodyOf(c.parts.at(-1)!)) && Math.abs(rateOf(mech, at, speeds, c)) > MOVES);
  const child = mech.tree.findIndex((e) => e?.joint === joint);
  const held: Held = isDriver(joint) ? "driven" : joint.detent ? "detent" : off ? "one way" : parts() ? "differential" : rubs() ? "friction" : spins() ? "spins" : rolls() ? "rolls" : hanging.has(child) ? "hangs" : tied() ? "string" : lets() ? "one way" : "free";
  return { held, bodies };
}

// The mechanism of a view: its bodies united as far as its joints hold them, its independent movements and what holds each. `slide`: axles slide in round holes when pushed. `play`: as for `networkOf`.
export function analyse(view: ModelView, slide: boolean, play = LOOSE): Analysis {
  const { net, mech } = reduced(view, slide, play);
  const { coords } = mech;
  const hanging = hangingOf(net, mech);
  const stiff = Float64Array.from(coords, (c) => {
    const { joint: j } = c;
    if (slidesInBore(c)) return STIFF.bore;
    if (isDriver(j)) return STIFF.driver;
    return j.hold === "fit" || j.detent ? STIFF.fit : j.hold === "friction" ? STIFF.friction : STIFF.plain;
  });
  for (const b of hanging) stiff[mech.tree[b]!.coords[0]] = STIFF.hanging;

  // The higher its rank, the sooner a coordinate stays free.
  const geared = new Set(net.couplings.flatMap(tiedBy).map((p) => mech.bodyOf(p)));
  const rank = coords.map(({ joint: j, kind }) => {
    if (isPowered(j)) return 6;
    if (j.hands.length > 0) return kind === "turn" ? 5.5 : 5.4;
    if (j.spring) return kind === "slide" ? 5 : 0;
    if (j.detent) return 4;
    if (kind === "spin") return 0;
    return geared.has(mech.bodyOf(j.a)) || geared.has(mech.bodyOf(j.b)) ? 2 : 1;
  });
  const count = (s: State): Elimination => mech.motions(s, mech.whole, rank, isFit);
  let at = mech.built();
  let found = count(at);
  // A drawing in which the bars of a loop lie on one line shows movements that vanish as soon as anything moves. Each is followed for NUDGES nudges, forwards, or backwards where that closes no loop, or into the pose in which it jams both ways; the smaller count holds.
  const fewer = (coord: number): boolean => {
    const part = mech.partOf([coord]);
    let s = at;
    for (const way of [NUDGE, -NUDGE]) {
      let k = 0;
      for (s = at; k < NUDGES; k += 1) {
        const next = mech.step(s, part, coord, way, stiff, []);
        s = next.state;
        if (next.miss > CLOSES) break;
      }
      if (k === NUDGES) break;
    }
    const again = count(s);
    if (again.free.length >= found.free.length) return false;
    [found, at] = [again, s];
    return true;
  };
  if (mech.loops.some((j) => !mech.isPlain(j))) while (found.free.filter((c) => !slidesInBore(coords[c])).sort((a, b) => rank[b] - rank[a]).some(fewer));

  // How fast each relation by place that holds one way lets go in each movement in which its other parts stand; below 0 it pushes.
  const pushing = net.couplings.filter((c) => c.oneWay && c.gap);
  const speedsIn = found.motions.map((motion) => mech.velocity(at, motion));
  const goes = (speeds: Velocity[], b: number, part: string): boolean => length(speeds[b].w) * SCALE > MOVES || length(speeds[b].v(movePoint(at.moves[b], net.view.part(part).position))) > MOVES;
  const offs = pushing.map((c) => Float64Array.from(speedsIn, (speeds) => (c.parts.slice(0, -1).some((p) => goes(speeds, mech.bodyOf(p), p)) ? 0 : rateOf(mech, at, speeds, c))));
  // A part comes off by its own movement, in which the fewest bodies go. Every other movement that takes it off, as that of what carries it, is one with so much of its own that it stays on.
  const others = eliminate(offs, found.free.length, speedsIn.map((speeds) => mech.ids.filter((id, b) => goes(speeds, b, id)).length), MOVES);
  const motions = found.motions.map((motion, i) => {
    const shares = others.motions[others.free.indexOf(i)];
    return shares ? motion.map((_, c) => shares.reduce((sum, share, k) => (share === 0 ? sum : sum + share * found.motions[k][c]), 0)) : motion;
  });

  const [stuck, stays] = [new Set<Coupling>(), new Map<Coupling, Coupling[][]>()];
  const comesOff = pushing.map((_, n) => found.free.flatMap((coord, i) => (!others.free.includes(i) && Math.abs(offs[n][i]) > MOVES ? [{ i, coord, off: Math.sign(offs[n][i]) }] : [])));
  pushing.forEach((c, n) => mech.pushes.set(c, new Set(comesOff[n].flatMap(({ i }) => [...motions[i].keys()].filter((k) => Math.abs(motions[i][k]) > NO_RATE)))));
  pushing.forEach((c, n) => {
    const own = comesOff[n];
    if (own.length === 0) stuck.add(c);
    // Judged a little way off, as what hangs is brought back only from there.
    const comesBack = ({ i, coord, off }: (typeof own)[number]): boolean => {
      const far = onwards(mech, at, [coord], () => mech.partOf([coord]), stiff, NUDGE * off);
      const { free, motions: later } = count(far);
      return isPressed(mech, far, (later[free.indexOf(coord)] ?? motions[i]).map((v) => v * off));
    };
    const pushBack = ({ i, off }: (typeof own)[number]): Coupling[] => pushing.filter((_, k) => offs[k][i] * off < -MOVES);
    const left = c.pressed ? [] : own.filter((x) => !comesBack(x));
    if (own.length > 0 && left.length === 0) {
      mech.pressed.add(c);
      for (const k of mech.pushes.get(c)!) mech.falls.add(k);
    } else stays.set(c, own.length === 0 ? [[]] : left.map(pushBack));
  });

  const movements = found.free.map((coord, i): Movement => ({ coord, motion: motions[i], ...holdOf({ net, mech, at }, hanging, coord, motions[i], !others.free.includes(i)) }));
  const loose = new Set(movements.filter((m) => givesWay(m) || m.held === "spins" || m.held === "rolls" || m.held === "one way").flatMap((m) => m.bodies));
  const levels = mech.tree.flatMap((e, body): Level[] => (e && (hanging.has(body) || (loose.has(body) && turnsOnLine(e.joint) && e.joint.hold === "free" && !isDriver(e.joint))) ? [{ body, coord: e.coords[0], axis: e.joint.axis }] : []));
  return { net, mech, at, movements, stiff, levels, stuck, stays };
}

interface Further {
  at: State;
  motions: Map<number, Float64Array>;
}

const further = new WeakMap<Analysis, Further>();

// A pose further on along every movement but a slide in a round hole, and how all coordinates move there with each movement that is still free in it, by its coordinate.
export function furtherOn(an: Analysis): Further {
  const known = further.get(an);
  if (known) return known;
  const { mech, at, movements, stiff } = an;
  const own = movements.map((m) => m.coord);
  const far = onwards(mech, at, own.filter((c) => !slidesInBore(mech.coords[c])), (c) => mech.partOf([c]), stiff);
  const { free, motions } = mech.motions(far, mech.whole, mech.coords.map((_, c) => Number(own.includes(c))), isFit);
  const found = { at: far, motions: new Map(free.map((c, i) => [c, motions[i]])) };
  further.set(an, found);
  return found;
}

// The couplings whose parts keep still against each other in every movement, as drawn and further on, because at a dead centre more stands still. Those whose parts move alike when they work and the gears on a differential's spindle are left out: a case takes the gears inside round with it while its two sides turn alike.
export function lockedCouplings(an: Analysis): Coupling[] {
  const { net, mech, at, movements } = an;
  const still = (couplings: Coupling[], pose: State, motions: Float64Array[]): Coupling[] => {
    const list = new Map(mech.alike(pose, motions, true).flatMap((l, i) => l.map((b) => [b, i] as const)));
    return couplings.filter((c) => {
      const [first, ...rest] = c.parts.map((p) => mech.bodyOf(p));
      return rest.every((b) => b === first || (list.has(b) && list.get(b) === list.get(first)));
    });
  };
  const inside = new Set(net.joints.filter((j) => onSpindle(net.view, j)).flatMap((j) => [j.a, j.b]).filter((p) => !net.view.part(p).catalog.differential));
  const drawn = still(net.couplings.filter((c) => !c.alike && !c.parts.some((p) => inside.has(p))), at, movements.map((m) => m.motion));
  if (drawn.length === 0) return drawn;
  const far = furtherOn(an);
  return still(drawn, far.at, [...far.motions.values()]);
}

// What a motor, a hand, a spring or a joint that moves by itself drives, and what gives way to it.
export interface Drive {
  joint: MechanismJoint;
  by: "motor" | "hand" | "spring" | "push"; // push: the joint moves by itself
  coord: number;
  way: 1 | -1; // -1: its own movement counts against the coordinate. One that a coupling lets go one way alone goes on that way
  stages: Component[]; // from the first in which it moves, each with more coordinates than the one before; the last alone where it moves in none
  stiff: Float64Array;
  at: State; // the pose of its rates: that of the analysis, or further on where it cannot move there and can here, as at a dead centre
  rate: Float64Array; // of every coordinate per unit of its own
  blocked: boolean;
  slipping: Coupling[]; // that would have to slip for it to move
}

// The coordinates that hold the loose movements still while a driver moves: of each movement that runs through several joints, one that the driver leaves alone while it moves the fewest of them, and of equals the fewest bodies. A part loose on a single hinge is not held: it keeps its attitude.
function looseHolds({ mech, movements, at }: Analysis, drive: number): Set<number> {
  const from = movements.find((m) => m.coord === drive) ?? movements.find((m) => Math.abs(m.motion[drive]) > NO_RATE);
  if (!from) return new Set();
  const own = from.motion.map((v) => v / from.motion[drive]);
  return new Set(movements.filter((m) => m.coord !== drive && givesWay(m)).flatMap(({ motion }) => {
    const most = motion.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    const on = mech.whole.coords.filter((c) => c !== drive && Math.abs(motion[c]) > MOVES * most);
    if (on.length < 2) return [];
    // The driver's movement with a share of the loose one taken off.
    const ways = [0, ...on.map((c) => own[c] / motion[c])].map((share) => {
      const rate = own.map((v, c) => v - share * motion[c]);
      return { moved: on.filter((c) => Math.abs(rate[c]) > SHARED), bodies: mech.velocity(at, rate).filter(({ w }) => length(w) * SCALE > SHARED).length };
    });
    const { moved } = ways.sort((a, b) => a.moved.length - b.moved.length || a.bodies - b.bodies)[0];
    const still = on.filter((c) => !moved.includes(c)).sort((a, b) => Math.abs(motion[b]) - Math.abs(motion[a]))[0];
    return still === undefined ? [] : [still];
  }));
}

// A driver of the model as it is solved, in stages: with everything below held; with the loose movements; with slides in round holes; with friction pins; with the other shock absorbers; with the joints of other motors and those that move by themselves, which a hand moves along from the first stage. What something presses on a part that pushes it gives way in every stage. Null where the joint's two bodies are one, so that it moves nothing. A hand pushes a part along its axle where it cannot turn it.
export function driveOf(an: Analysis, joint: MechanismJoint, by: Drive["by"]): Drive | null {
  const { mech, movements, levels } = an;
  const { coords } = mech;
  const { joint: counted, way: natural } = mech.countedBy(joint);
  const [turn, slide] = ["turn", "slide"].map((kind) => coords.findIndex((c) => c.joint === counted && c.kind === kind));
  const moves = (c: number): boolean => movements.some((m) => Math.abs(m.motion[c]) > NO_RATE);
  const coord = turn >= 0 && turnsOnLine(joint) && !(by === "hand" && slide >= 0 && !moves(turn)) ? turn : slide;
  if (coord < 0) return null;
  const powered = (c: number): boolean => isPowered(coords[c].joint);
  const stiff = by === "hand" ? an.stiff.map((v, c) => (powered(c) ? STIFF.plain : v)) : an.stiff;
  const full = mech.partOf([coord, ...levels.map((l) => l.coord)]);
  const loose = looseHolds(an, coord);
  const gives: ((c: number) => boolean)[] = [
    (c) => loose.has(c),
    (c) => slidesInBore(coords[c]),
    (c) => coords[c].joint.hold === "friction" && !slidesInBore(coords[c]),
    (c) => coords[c].joint.spring && coords[c].kind === "slide",
    (c) => by !== "hand" && powered(c),
  ];
  const all = [...gives.map((_, i) => ({ ...full, coords: full.coords.filter((c) => c === coord || mech.falls.has(c) || !gives.slice(i).some((g) => g(c))) })), full];
  const read = (at: State): Drive => {
    const ratesOf = (toward: 1 | -1) => all.map((part) => mech.rates(at, part, coord, stiff, levels, toward));
    const firstOf = (rates: { blocked: boolean }[]): number => rates.findIndex((x) => !x.blocked);
    const back: 1 | -1 = natural === 1 ? -1 : 1;
    let [way, moved] = [natural, ratesOf(natural)];
    // The other way, where less has to give for it.
    if (firstOf(moved) !== 0 && full.couplings.some((c) => c.oneWay && !c.gap)) {
      const turned = ratesOf(back);
      if (firstOf(turned) >= 0 && (firstOf(moved) < 0 || firstOf(turned) < firstOf(moved))) [way, moved] = [back, turned];
    }
    const first = firstOf(moved);
    const from = first < 0 ? all.length - 1 : first;
    const [stages, { rate }] = [all.slice(from), moved[from]];
    // The joints of other drivers that hardly give way hold, where the drive moves without them.
    const holds = stages[0].coords.filter((c) => c !== coord && !mech.falls.has(c) && isDriver(coords[c].joint) && rate[c] !== 0 && Math.abs(rate[c]) < YIELDS);
    const held = { ...stages[0], coords: stages[0].coords.filter((c) => !holds.includes(c)) };
    const still = holds.length > 0 && first >= 0 ? mech.rates(at, held, coord, stiff, levels, way) : null;
    const own = still && !still.blocked ? { stages: [held, ...stages], ...still } : { stages, ...moved[from] };
    return { joint, by, coord, way, stiff, at, ...own, rate: own.rate.map((v) => v * way) };
  };
  const drawn = read(an.at);
  if (!drawn.blocked || by === "spring") return drawn;
  const later = read(furtherOn(an).at);
  return later.blocked ? drawn : later;
}

// The pose a driver reaches from another when it moves by `by`. A step that does not close at one stage is solved again at the next, and the one that closes best is taken.
export function follow({ mech, levels }: Analysis, { stages, coord, way, stiff }: Drive, from: State, by: number): Solved {
  let best = mech.step(from, stages[0], coord, way * by, stiff, levels);
  for (const more of stages.slice(1)) {
    if (best.miss <= CLOSES) break;
    const next = mech.step(from, more, coord, way * by, stiff, levels);
    if (next.miss < best.miss) best = next;
  }
  return best;
}
