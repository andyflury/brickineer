// The mechanism of a model: its rigid bodies, the joints between them with the freedoms their connectors leave, and the couplings of the kinds of motion.
import { ruleOf, turnsWithRod } from "../../dsl/compat.ts";
import type { Hold } from "../../dsl/compat.ts";
import { holdOf } from "../../dsl/export.ts";
import { connectorOf } from "../../dsl/model.ts";
import type { Connection, End } from "../../dsl/model.ts";
import { lineMeasure, LINE_TOLERANCE, worldConnector } from "../../dsl/seat.ts";
import { boreOf } from "../../catalog/gears.ts";
import { getPart } from "../../catalog/load.ts";
import type { CatalogConnector, CatalogPart } from "../../catalog/types.ts";
import { kit } from "../../kit.ts";
import { addVec, cross, dot, mulVec, PARALLEL, scaleVec, square, subVec, unit } from "../../math.ts";
import type { Vec3 } from "../../math.ts";
import { boxesTouch, overlap, STAGGERED, worldBox } from "../overlap.ts";
import { treadLoops } from "../treads.ts";
import type { TreadLoop } from "../treads.ts";
import { facesOn, lineOf, sameLine } from "../view.ts";
import type { Line, ModelView, PartView } from "../view.ts";
import { tiedBy } from "./kind.ts";
import type { Coupling, Push } from "./kind.ts";
import { eliminate } from "./linear.ts";

export const SCALE = 20; // LDU a turn of one radian counts as: the arc one stud from the axis
export const LOOSE = 0.03; // of a condition, per unit of motion: broken by less is play
const PUSHES = [5, 10]; // LDU by which a part on an axle is moved to see what stops it
const MEETS = 5; // LDU^3 of overlap more than as built by which a moved part runs into another
const UNSURE = 4; // within this factor of MEETS an overlap read at an eighth of the voxels is read again at every one
const ACROSS = 0.1; // cosine between two directions below which a push along one moves nothing along the other

// revolute: turns; cylindrical: turns and slides; prismatic: slides; ball: turns any way; universal and cv: a ball that carries the turn about its shafts, a universal joint through its cross, a constant-velocity joint evenly.
export type JointType = "revolute" | "cylindrical" | "prismatic" | "ball" | "universal" | "cv";

export interface MechanismJoint {
  type: JointType;
  a: string; // part ids
  b: string;
  connection: Connection;
  point: Vec3; // world, as built, like every vector here
  axis: Vec3; // of the turn or slide; of a's shaft for universal and cv
  axisB: Vec3; // of b's shaft for universal and cv, the same way as `axis` when the joint is straight
  pins: [Vec3, Vec3] | null; // universal: the cross's axis in a's yoke and in b's
  hold: Hold;
  motor: string | null;
  pushed: Push | null;
  hands: string[]; // the parts a hand turns or pushes here
  spring: boolean;
  detent: boolean; // it is held at places along its slide and carries the turn
  bore: boolean; // an axle in a round hole
  range: [number, number] | null; // LDU or degrees of b against a from the built pose
  rangeOf: string; // what ends the range
}

// A joint that is held by nothing, moved by nothing and has no end.
export const plainJoint = (): Omit<MechanismJoint, "type" | "a" | "b" | "connection" | "point" | "axis" | "axisB"> => ({ pins: null, hold: "free", motor: null, pushed: null, hands: [], spring: false, detent: false, bore: false, range: null, rangeOf: "" });

export interface Network {
  view: ModelView;
  joints: MechanismJoint[]; // between two bodies, and those a union has made rigid
  couplings: Coupling[];
  body: (part: string) => string; // the part that stands for its body
  bodies: () => Map<string, PartView[]>;
  loops: TreadLoop[];
}

class Sets {
  readonly #parent = new Map<string, string>();
  find(x: string): string {
    let root = x;
    for (let up = this.#parent.get(root); up !== undefined; up = this.#parent.get(root)) root = up;
    if (root !== x) this.#parent.set(x, root);
    return root;
  }
  union(a: string, b: string): boolean {
    const [ra, rb] = [this.find(a), this.find(b)];
    if (ra !== rb) this.#parent.set(ra, rb);
    return ra !== rb;
  }
}

// A joint that turns about its line; one in a round hole may slide along it as well.
export const turnsOnLine = (j: MechanismJoint): boolean => j.type === "revolute" || (j.type === "cylindrical" && j.bore);
export const slides = (j: MechanismJoint): boolean => j.type === "cylindrical" || j.type === "prismatic";

// A half of a joint that bends and carries the turn from shaft to shaft.
export const isShaftJoint = ({ catalog: { connectors } }: PartView): boolean =>
  connectors.some((c) => c.type === "cv-ball" || (c.type === "clip" && c.group === "uniJnt")) || (["cv-cup", "axle"] as const).every((t) => connectors.some((c) => c.type === t));

// A part that does nothing but turn in its holes: a pin, an axle or a bush.
export const isPlainShaft = (p: PartView): boolean =>
  !p.catalog.gear && !p.catalog.sprocket && !p.catalog.ring && !p.catalog.catch && !isShaftJoint(p) && (p.catalog.connectors.every((c) => kit().shafts.plain.includes(c.type)) || kit().parts.is(p.catalog).sleeve);

export const connectorLine = (p: PartView, c: CatalogConnector): Line => {
  const { mid, axis } = worldConnector(p, c);
  return { point: mid, axis };
};

// The links of treads and chains, which are no bodies of the mechanism.
export const linksOf = (loops: TreadLoop[]): ReadonlySet<string> => new Set(loops.flatMap((l) => l.links.map((p) => p.id)));

// How far a sliding connection can move b against a along the axis of its first end, until less than a connection needs is held or the shaft stands on the bottom of a blind hole.
export function slideRange(view: ModelView, c: Connection, axis: Vec3): [number, number] {
  const [a, b] = [c.a, c.b].map((e) => worldConnector(view.part(e.part), view.connector(e)!));
  const [male, hole] = a.c.gender === "M" ? [a, b] : [b, a];
  const held = lineMeasure(a, b).overlap;
  const along = dot(subVec(b.mid, a.mid), axis);
  const reach = (a.c.length + b.c.length) / 2 - Math.min(ruleOf(male.c, hole.c)!.deep(male.c, hole.c), held);
  const [low, high] = [-reach - along, reach - along];
  if (hole.c.through) return [low, high];
  const deeper = dot(hole.axis, axis) * (male === b ? 1 : -1);
  const left = Math.max(0, hole.c.length - held);
  return deeper > 0 ? [low, Math.min(high, left)] : [Math.max(low, -left), high];
}

// The slide between the two halves of a part: its line, and how far it goes either way from where it is drawn.
export function strokeOf(part: PartView): Pick<MechanismJoint, "axis" | "axisB" | "range"> {
  const { at, travel, axis: own } = part.catalog.slide!;
  const axis = mulVec(part.rotation, own);
  return { axis, axisB: axis, range: [-at, travel - at] };
}

// What the two ends of a connection hold each other by. The bodies of one part turn free: no rule joins them.
export const heldBy = (view: ModelView, { a, b }: Connection): Hold => holdOf([view.part(a.part).catalog, view.connector(a)!], [view.part(b.part).catalog, view.connector(b)!]);

// The joint of each mated connection, by its two connectors. What is mated rigidly, and what sits on the output faces of one motor, is united instead.
function jointsOf(view: ModelView, sets: Sets, links: ReadonlySet<string>): MechanismJoint[] {
  const joints: MechanismJoint[] = [];
  const rotors = new Map<string, string>(); // motor to a part on its output
  for (const c of view.mated()) {
    const kind = view.jointOf(c);
    if (!kind || links.has(c.a.part) || links.has(c.b.part)) continue;
    const [pa, pb] = [view.part(c.a.part), view.part(c.b.part)];
    const { point, axis } = lineOf(view, c);
    const add = (type: JointType, more: Partial<MechanismJoint> = {}): void => {
      joints.push({ type, a: pa.id, b: pb.id, connection: c, point, axis, axisB: axis, ...plainJoint(), ...more });
    };
    const endOn = (faces: (p: CatalogPart) => string[]): End | undefined => [c.a, c.b].find((e) => faces(view.part(e.part).catalog).includes(e.connector));
    const output = endOn((p) => (p.motor ? facesOn(p, p.motor.output) : []));
    if (output) {
      const motor = view.part(output.part);
      const rotor = motor === pa ? pb.id : pa.id;
      const first = rotors.get(motor.id);
      if (first !== undefined) {
        sets.union(first, rotor);
        continue;
      }
      rotors.set(motor.id, rotor);
      const out = worldConnector(motor, connectorOf(motor.catalog, motor.catalog.motor!.output));
      const travel = motor.catalog.motor!.travelDegrees;
      add("revolute", { a: motor.id, b: rotor, point: out.mid, axis: out.axis, axisB: out.axis, motor: motor.id, range: travel === undefined ? null : [-travel, travel], rangeOf: "the servo's travel" });
      continue;
    }
    const hold = heldBy(view, c);
    const found = kit().motion.flatMap((k) => k.joint?.(view, c) ?? [])[0];
    if (found) {
      add(found.type, { hold, ...found });
      continue;
    }
    switch (kind) {
      case "rigid":
        if ([c.a, c.b].some((e) => view.connector(e)!.type === kit().shafts.rod) && (isShaftJoint(pa) || isShaftJoint(pb))) add("prismatic", { hold, range: slideRange(view, c, axis), rangeOf: "the axle's hold in its hole" });
        else sets.union(pa.id, pb.id);
        break;
      case "ball":
        add("ball");
        break;
      case "cv":
        add("cv", { axisB: mulVec(pb.rotation, view.connector(c.b)!.axis) });
        break;
      case "universal": {
        const pin = (p: PartView): Vec3 => mulVec(p.rotation, p.catalog.connectors.find((x) => x.type === "clip" && x.group === "uniJnt")!.axis);
        const outwards = (e: End): Vec3 => unit(subVec(worldConnector(view.part(e.part), view.connector(e)!).mid, pa.position));
        add("universal", { point: pa.position, axis: outwards(c.a), axisB: scaleVec(outwards(c.b), -1), pins: [pin(pa), pin(pb)] });
        break;
      }
      case "spline":
        add("prismatic", { range: slideRange(view, c, axis), rangeOf: "the length held in the guide" });
        break;
      case "slide": {
        const spring = getPart(pa.part).joint?.kind === "spring";
        add(spring ? "cylindrical" : "prismatic", { ...strokeOf(pa), spring, rangeOf: spring ? "the shock absorber's travel" : "the actuator's stroke" });
        break;
      }
      default: {
        const ends = [c.a, c.b].map((e) => view.connector(e)!);
        const [male, hole] = ends[0].gender === "M" ? ends : [ends[1], ends[0]];
        const slide = hold === "friction" ? null : ruleOf(male, hole)?.slides?.(male, hole);
        if (slide === "turning") add("cylindrical", { hold, bore: true, range: slideRange(view, c, axis), rangeOf: "the axle's hold in its round hole" });
        else if (slide === "straight") add("prismatic", { hold, range: slideRange(view, c, axis), rangeOf: "the piston's hold in its cylinder" });
        else add("revolute", { hold });
      }
    }
  }
  // A guided part slides along the direction it states against the part that guides it.
  for (const c of view.connections) if (c.relation === "guide") {
    const p = view.part(c.a.part);
    const axis = unit(mulVec(p.rotation, c.slide!));
    joints.push({ type: "prismatic", a: c.b.part, b: p.id, connection: c, point: p.position, axis, axisB: axis, ...plainJoint() });
  }
  return joints;
}

type Meeting = (moved: PartView, by: Vec3, apart: (p: string, q: string) => boolean) => PartView[];

const meetings = new WeakMap<ModelView, Meeting>();

// Which parts of a view a part runs into when it alone is moved by a step, each pair read once per view. Pairs that are `apart` never count.
function meetingOf(view: ModelView): Meeting {
  const known = meetings.get(view);
  if (known) return known;
  let beside: Map<PartView, PartView[]> | null = null; // the parts within reach of a step, made when first asked for
  const near = (): Map<PartView, PartView[]> => {
    const boxed = view.parts.map((p) => ({ p, box: worldBox(p.catalog, p) })).sort((a, b) => a.box.min[0] - b.box.min[0]);
    const out = new Map(view.parts.map((p): [PartView, PartView[]] => [p, []]));
    const reach = Math.max(...PUSHES);
    boxed.forEach(({ p, box }, i) => {
      for (let k = i + 1; k < boxed.length && boxed[k].box.min[0] <= box.max[0] + reach; k += 1) {
        if (!boxesTouch(box, boxed[k].box, reach)) continue;
        out.get(p)!.push(boxed[k].p);
        out.get(boxed[k].p)!.push(p);
      }
    });
    return out;
  };
  const met = new Map<string, boolean>();
  const meets = (p: PartView, q: PartView, by: Vec3): boolean => {
    // LDU^3 of overlap more than as built, read at the voxels `stride` takes.
    const more = (stride: 1 | typeof STAGGERED): number => {
      const [moved, built] = [addVec(p.position, by), p.position].map((position) => overlap(p.catalog, { rotation: p.rotation, position }, q.catalog, q, stride, () => true)?.volume ?? 0);
      return moved - built;
    };
    const rough = more(STAGGERED);
    return rough > MEETS * UNSURE || (rough > MEETS / UNSURE && more(1) > MEETS);
  };
  const meeting: Meeting = (moved, by, apart) => {
    beside ??= near();
    const step = by.map((v) => v.toFixed(2)).join();
    return beside.get(moved)!.filter((q) => {
      if (apart(moved.id, q.id)) return false;
      const key = `${moved.id}|${q.id}|${step}`;
      let hit = met.get(key);
      if (hit === undefined) met.set(key, (hit = meets(moved, q, by)));
      return hit;
    });
  };
  meetings.set(view, meeting);
  return meeting;
}

// How many freedoms two bodies have left with all of these joints between them, by the rank of the joints' conditions on their relative twist.
function freedomsLeft(joints: MechanismJoint[], play: number): number {
  const about = joints[0].point;
  const rows: Float64Array[] = [];
  for (const j of joints) {
    const [e1, e2] = square(j.axis);
    const p = subVec(j.point, about);
    const point = (e: Vec3): void => void rows.push(Float64Array.from([...e, ...scaleVec(cross(p, e), 1 / SCALE)])); // no velocity along e
    const turn = (e: Vec3): void => void rows.push(Float64Array.from([0, 0, 0, ...e])); // no turn about e
    point(e1);
    point(e2);
    if (!slides(j)) point(j.axis);
    if (slides(j) || j.type === "revolute") {
      turn(e1);
      turn(e2);
    }
    if (j.type === "prismatic" || j.type === "universal" || j.type === "cv") turn(j.axis);
  }
  return eliminate(rows, 6, [0, 0, 0, 0, 0, 0], play).free.length;
}

// The bodies, joints and couplings of a view, each part still a body of its own but for what is mated rigidly, and the steps that unite bodies which cannot move against each other.
// `slides`: an axle in a round hole slides along it unless something stops it; else it only turns.
export class Reduction implements Network {
  readonly view: ModelView;
  readonly joints: MechanismJoint[];
  readonly couplings: Coupling[];
  readonly loops: TreadLoop[];
  readonly #play: number;
  readonly #sets = new Sets();
  readonly #busy: Set<string>; // parts that a coupling or a driver turns
  readonly #meets: (moved: PartView, by: Vec3) => PartView[]; // parts that share teeth never count
  #groups: Map<string, PartView[]> | null = null; // the bodies, until the next union
  #settled: "none" | "axles" | "shafts" = "none";

  // `kinds`: those whose couplings and holds count beside the joints.
  constructor(view: ModelView, slides: boolean, play: number, kinds = kit().motion) {
    this.view = view;
    this.#play = play;
    this.loops = treadLoops(view);
    this.joints = jointsOf(view, this.#sets, linksOf(this.loops));
    if (!slides) for (const j of this.joints) if (j.bore) Object.assign(j, { type: "revolute", range: null });
    this.couplings = kinds.flatMap((k) => k.couplings(view));
    this.#busy = new Set([...this.couplings.flatMap(tiedBy), ...this.joints.filter((j) => j.motor || j.pushed).map((j) => j.b)]);
    for (const k of kinds) for (const [a, b] of k.still?.(view, this.couplings) ?? []) this.union(a, b);
    this.#markHands();
    this.#holdTreaded();
    const [meeting, meshed] = [meetingOf(view), new Set(this.couplings.map(tiedBy).flatMap((parts) => parts.flatMap((p) => parts.map((q) => `${p}|${q}`))))];
    this.#meets = (moved, by) => meeting(moved, by, (p, q) => meshed.has(`${p}|${q}`));
  }

  readonly body = (part: string): string => this.#sets.find(part);

  readonly bodies = (): Map<string, PartView[]> => (this.#groups ??= Map.groupBy(this.view.parts, (p) => this.body(p.id)));

  union(a: string, b: string): boolean {
    this.#groups = null;
    return this.#sets.union(a, b);
  }

  // Whether a joint is between two bodies.
  readonly live = (j: MechanismJoint): boolean => this.body(j.a) !== this.body(j.b);

  // A part that names a function and neither is a motor nor moves by itself is turned by hand: on a motor's shaft at the motor's joint, else at the joint on its own shaft line, else at its first hinge.
  #markHands(): void {
    for (const p of this.view.parts) {
      if (p.function === undefined || p.catalog.motor || p.id !== p.record || this.joints.some((j) => j.pushed?.part === p.id)) continue;
      const own = this.joints.filter((j) => this.live(j) && [j.a, j.b].some((q) => this.body(q) === this.body(p.id)));
      const lines = p.catalog.connectors.filter((c) => turnsWithRod(c.type)).map((c) => connectorLine(p, c));
      const hinges = own.filter((j) => turnsOnLine(j) && !j.motor);
      const at = own.find((j) => j.motor && this.body(j.b) === this.body(p.id)) ?? hinges.find((j) => lines.some((l) => sameLine(l, j, LINE_TOLERANCE))) ?? hinges[0];
      if (!at) continue;
      at.hands.push(p.id);
      this.#busy.add(p.id);
    }
  }

  // A sprocket on a tread stands still unless its own drive turns it. A chain holds none.
  #holdTreaded(): void {
    for (const s of this.loops.filter((l) => l.kind === "tread").flatMap((l) => l.sprockets)) {
      const line = connectorLine(s, boreOf(s.catalog.connectors)!);
      for (const j of this.joints) if (turnsOnLine(j) && !j.motor && j.hands.length === 0 && this.live(j) && [j.a, j.b].some((q) => this.body(q) === this.body(s.id)) && sameLine(line, j, LINE_TOLERANCE)) j.hold = "friction";
    }
  }

  // Unites bodies until nothing changes: an axle that is stopped along its round hole only turns there, a pin, axle or bush whose joints all lie on one line travels with one of its hosts, and two bodies whose joints together leave no freedom are one. Whether anything changed.
  tidy(): boolean {
    let changed = false;
    for (let again = true; again;) {
      again = [this.#stopAxles(), this.#hostShafts(), this.#uniteHeld()].some(Boolean);
      changed ||= again;
    }
    return changed;
  }

  // What nothing else decides, once no more bodies unite: an axle that slides in all its holes travels with its largest host, then a pure shaft only turns in its holes. Whether anything changed.
  settle(): boolean {
    while (this.#settled !== "shafts") {
      this.#settled = this.#settled === "none" ? "axles" : "shafts";
      if (this.tidy()) return true;
    }
    return false;
  }

  #stopAxles(): boolean {
    const open = this.joints.filter((j) => j.bore && j.type === "cylindrical" && this.live(j));
    if (open.length === 0) return false;
    const stopped = this.#stops();
    const held = open.filter((j) => stopped(j) || (this.#settled === "shafts" && this.#isPureShaft(j)));
    for (const j of held) Object.assign(j, { type: "revolute", range: null });
    return held.length > 0;
  }

  // Whether the axle of a round hole only turns: every part of its body sits on its line, every other joint of that body lies on the line too, and no coupling bears it along the line.
  #isPureShaft(j: MechanismJoint): boolean {
    const own = this.body(this.view.connector(j.connection.a)!.gender === "M" ? j.a : j.b);
    return !this.couplings.some(({ bears }) => bears && this.body(bears.part) === own && Math.abs(dot(bears.towards, j.axis)) > ACROSS)
      && this.joints.every((x) => !this.live(x) || (this.body(x.a) !== own && this.body(x.b) !== own) || sameLine(x, j, LINE_TOLERANCE))
      && this.bodies().get(own)!.every((p) => p.catalog.connectors.some((c) => turnsWithRod(c.type) && sameLine(connectorLine(p, c), j, LINE_TOLERANCE)));
  }

  // Whether what stands round an axle in a round hole stops it along its line, both ways and whichever of the two bodies is moved. What is joined to the moved body on the same line and stands in the way is pushed along. What is joined to it elsewhere, or tied to it through further parts by anything but a slide along this line, gives way. One of the other body, or tied to neither, stops it.
  #stops(): (joint: MechanismJoint) => boolean {
    const live = this.joints.filter(this.live).map((j) => ({ j, ends: [this.body(j.a), this.body(j.b)] }));
    return (joint) => {
      const ways = new Sets();
      for (const { j, ends: [a, b] } of live) if (!((j.bore || slides(j)) && Math.abs(dot(j.axis, joint.axis)) > PARALLEL)) ways.union(a, b);
      const besides = (body: string, moved: string[]): MechanismJoint[] => live.filter(({ ends: [a, b] }) => (a === body && moved.includes(b)) || (b === body && moved.includes(a))).map((x) => x.j);
      const halts = (own: string, other: string, v: Vec3): boolean => {
        const moved = [own];
        for (const body of moved) for (const p of this.bodies().get(body)!) for (const hit of this.#meets(p, v)) {
          const met = this.body(hit.id);
          if (moved.includes(met)) continue;
          const joints = besides(met, moved);
          if (met === other || (joints.length === 0 && !moved.some((m) => ways.find(m) === ways.find(met)))) return true;
          if (joints.some((j) => sameLine(j, joint, LINE_TOLERANCE))) moved.push(met);
        }
        return false;
      };
      const [a, b] = [this.body(joint.a), this.body(joint.b)];
      return [1, -1].every((way) => [[a, b, way], [b, a, -way]].every(([own, other, sign]) => PUSHES.some((by) => halts(own as string, other as string, scaleVec(joint.axis, (sign as number) * by)))));
    };
  }

  #hostShafts(): boolean {
    let changed = false;
    const busy = new Set([...this.#busy].map(this.body));
    const around = new Map<string, MechanismJoint[]>();
    for (const j of this.joints) if (this.live(j)) for (const b of [this.body(j.a), this.body(j.b)]) around.set(b, [...(around.get(b) ?? []), j]);
    const all = this.bodies();
    for (const [id, parts] of all) {
      const own = around.get(id);
      if (!own || busy.has(id) || !parts.every(isPlainShaft) || !own.every((j) => turnsOnLine(j) && sameLine(j, own[0], LINE_TOLERANCE))) continue;
      const partner = (j: MechanismJoint): string => (this.body(j.a) === id ? this.body(j.b) : this.body(j.a));
      const host = own.find((j) => j.hold === "friction") ?? own.find((j) => j.type === "revolute");
      if (host) changed = this.union(id, partner(host)) || changed;
      else if (this.#settled !== "none") {
        this.union(id, own.map(partner).sort((x, y) => all.get(y)!.length - all.get(x)!.length)[0]);
        return true; // its other holes may now slide on it
      }
    }
    return changed;
  }

  #uniteHeld(): boolean {
    let changed = false;
    for (const list of Map.groupBy(this.joints.filter(this.live), (j) => [this.body(j.a), this.body(j.b)].sort().join("|")).values()) {
      if (list.length < 2 || list.every((j) => turnsOnLine(j) && sameLine(j, list[0], LINE_TOLERANCE))) continue;
      if (this.live(list[0]) && freedomsLeft(list, this.#play) === 0) changed = this.union(list[0].a, list[0].b) || changed;
    }
    return changed;
  }
}

const networks = new WeakMap<ModelView, Map<boolean, Network>>();

// The network of a view, its bodies united by their joints alone, made once per view and `slides`.
export function networkOf(view: ModelView, slides: boolean): Network {
  const known = networks.get(view) ?? new Map<boolean, Network>();
  networks.set(view, known);
  const hit = known.get(slides);
  if (hit) return hit;
  const net = new Reduction(view, slides, LOOSE);
  net.tidy();
  known.set(slides, net);
  return net;
}
