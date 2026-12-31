// What a kind of motion says of a model, by its traits: which parts it finds, how the movement of one becomes that of the other, which side slips, whether it holds a load undriven, where it ends, which overlap is teeth, and which findings and facts are its own. No other code tells one kind from another by its name.
import type { GearInfo } from "../../catalog/gears.ts";
import type { CatalogConnector, CatalogPart } from "../../catalog/types.ts";
import type { Connection } from "../../dsl/model.ts";
import type { Placement } from "../../dsl/placement.ts";
import { across, addVec, cross, dot, movePoint, mulVec, PARALLEL, scaleVec, subVec, unit, ZERO } from "../../math.ts";
import type { RigidMove, Vec3 } from "../../math.ts";
import type { MotionReport } from "../motion.ts";
import type { Finding } from "../report.ts";
import type { Line, ModelView, PartView } from "../view.ts";
import type { MechanismJoint, Network } from "./network.ts";
import type { Motion } from "./sweep.ts";


export type MoveOf = (part: string) => RigidMove;

// One term of a condition on body velocities.
export interface Term {
  part: string;
  at: Vec3;
  force: Vec3;
  moment: Vec3;
}

// What turns something and is not turned by it.
export interface Thread {
  turned: string; // the part it is turned by
  against: string | null; // the part it turns in; null: the one its body hangs on
  of: string; // the part findings name it by
  from: string; // the side it does not turn from, in words
  fix: string; // what to do where a drive turns it from there
}

// A rod that a turn pushes out of a housing.
export interface Thrust {
  input: string;
  housing: string;
  rod: string;
  advanceLdu: number; // per turn of the input against the housing, at most
  slowest: number | null; // at least, where that is derived as a range
}

// Where a coupling runs out.
export interface Ends {
  left(move: MoveOf): number; // LDU
  at(move: MoveOf): Vec3; // where its first part stands on it
  text: string; // in the words of a finding
}

export interface Coupling {
  kind: string; // the name findings give it, which no code compares but that of the kind itself
  parts: string[]; // the parts it couples, the two of a mesh first
  shafts: string[]; // those whose turns it ties: two pass a turn on, one is turned for a movement of its own, none slides
  terms(move: MoveOf, even?: boolean): Term[]; // at a pose: the sum of force . v(at) + moment . w is 0; even: as on average over a turn
  oneWay?: true; // the sum of its terms or, with a gap, the gap is 0 or more: it holds or pushes its last part one way and lets it go the other
  pressed?: true; // of one with a gap: the model states that something presses its last part on
  tooth?: number; // of one that holds one way: degrees from one place at which it holds its last part to the next, so that what passes it counts in whole ones
  gap?(move: MoveOf): number; // of a relation by place: LDU by which a pose misses it, whose change the terms are; the others hold speeds alone. Of one that holds one way: how far the two are apart, 0 where they touch
  ground?: string; // the part it reads the others against and does not move
  slips: string[]; // its parts that slip when what they turn is held fast, a part bent between others by its id
  signKnown: boolean; // which way it turns the other
  thread: Thread | null; // it holds a load undriven
  inside: { of: string; fix: string } | null; // it lies inside a part, which findings name instead, with what to do where it is held
  thrust: Thrust | null;
  ends: Ends | null;
  finer: number | null; // degrees, at most, that its two shafts turn against each other between two positions of a sweep; of a relation by place, that its first shaft turns between two while its last one moves
  bears: { part: string; towards: Vec3 } | null; // the side on which it holds a guided part, world as built
  leads: boolean; // its first two parts lead each other by their solids, so that their touch ends no way
  alike: boolean; // its parts move as one when it works, which is no lock
}

// The parts it ties, without the one it reads them against.
export const tiedBy = ({ parts, ground }: Coupling): string[] => parts.filter((p) => p !== ground);

// A coupling without a slip, a thread or an end.
export const PLAIN: Omit<Coupling, "kind" | "parts" | "shafts" | "terms"> = {
  slips: [], signKnown: true, thread: null, inside: null, thrust: null, ends: null, finer: null, bears: null, leads: false, alike: false,
};

// A round part as it stands in the model as built.
export interface Wheel {
  part: PartView;
  line: Line; // that it turns about
  centre: Vec3; // on that line
  radius: number; // LDU, at which it rolls; of two on parallel lines only the ratio of the two counts
}

// Two round parts that do not slip where they touch: between their centres on parallel lines, else where their rims meet beside the crossing of the two.
export const rolling = (a: Wheel, b: Wheel): Coupling["terms"] => {
  const parallel = Math.abs(dot(a.line.axis, b.line.axis)) > PARALLEL;
  return (at) => {
    const [ma, mb] = [at(a.part.id), at(b.part.id)];
    const [ca, cb] = [movePoint(ma, a.centre), movePoint(mb, b.centre)];
    const [xa, xb] = [mulVec(ma.rotation, a.line.axis), mulVec(mb.rotation, b.line.axis)];
    let contact: Vec3;
    let along: Vec3;
    if (parallel) {
      const off = across(subVec(cb, ca), xa);
      contact = addVec(ca, scaleVec(off, a.radius / (a.radius + b.radius)));
      along = unit(cross(xa, off));
    } else {
      const n = cross(xa, xb);
      const apex = addVec(ca, scaleVec(xa, dot(cross(subVec(cb, ca), xb), n) / dot(n, n)));
      const outwards = (c: Vec3, x: Vec3): Vec3 => scaleVec(x, Math.sign(dot(subVec(c, apex), x)) || 1);
      contact = addVec(apex, addVec(scaleVec(outwards(cb, xb), a.radius), scaleVec(outwards(ca, xa), b.radius)));
      along = unit(n);
    }
    return [{ part: a.part.id, at: contact, force: along, moment: ZERO }, { part: b.part.id, at: contact, force: scaleVec(along, -1), moment: ZERO }];
  };
};

// The teeth that a turning part sweeps past what has none, and where it bears. Lengths in LDU.
export interface ToothRing extends Wheel {
  bore: CatalogConnector; // it turns on
  half: number; // either side of the centre in which the teeth stand
  deep: number; // below the radius from which on they do
  bites: number; // from which on they cut into a part and no longer brush it
  over: number; // slices one cell thick in which they have to reach in
}

export type Test = (p: Vec3) => boolean; // of a world point of the built pose

// A point is in a zone when it passes the test of each part named, each asked where that part stood as built.
export type Zone = [part: string, test: Test][];

// What a kind tells of a part, in the words of the look-up. teeth: also read for a part's figures; trait: on the part's line of the parts card too; looked up: by the look-up alone, to which that line points.
export type KindFact =
  | { name: "teeth"; text: string; kind: GearInfo["type"] | "sprocket"; count: number | null } // count: null where no check follows them
  | { name: "trait" | "looked up"; text: string };

// What moves a joint by itself, as a motor does, but with no speed or force that anybody knows.
export interface Push {
  part: string; // that it lies in, one of the joint's two
  by: string; // in words, before the name of that part
}

// A joint as a kind reads it from a connection, along the line of its first end unless it says otherwise, and held as the connection's rule says.
export type JointFound = Pick<MechanismJoint, "type" | "range" | "rangeOf"> & Partial<Pick<MechanismJoint, "axis" | "axisB" | "detent" | "pushed">>;

// How the joints alone let the parts of a view move, with nothing coupled and nothing held by friction.
export interface Freedoms {
  joints: MechanismJoint[]; // between two bodies
  body(part: string): string; // the part that stands for its body
  speeds(part: string, at: Vec3): Vec3[]; // of a world point of the part as drawn, in each independent movement
}

// What a part may be said to do to another.
export interface Role {
  does: string; // in words
  free: "turn" | "way"; // what `free` gives: the side from which the other is seen to turn on counter-clockwise, or the way in which something presses the part
}

export interface MotionKind {
  name: string;
  roles?: Record<string, Role>; // what a designer may say that a part does in it (`works`)
  couplings(view: ModelView): Coupling[];
  joint?(view: ModelView, c: Connection): JointFound | null; // of a connection it reads otherwise than the table of joints
  still?(view: ModelView, couplings: Coupling[]): [string, string][]; // parts that keep still against each other while nothing drives them
  zones?(view: ModelView, net: (slides: boolean) => Network, teeth: boolean): [a: string, b: string, Zone[]][]; // where an overlap of two parts is teeth and no collision; `teeth`: false leaves out those of meshes, racks and pawls
  rings?(part: PartView): ToothRing[];
  loads?(part: PartView): boolean; // it has teeth and is a load all the same, no part of the shaft that drives it
  idles?(part: PartView): boolean; // it may turn free on its shaft, so that its turn alone tells nothing of a load
  misfits?(view: ModelView): Finding[]; // parts placed for it that miss it
  doubts?(view: ModelView): Finding[]; // told after the misfits of all kinds
  swept?(view: ModelView, motion: Motion): Finding[]; // told after what the sweeps found
  reports?(view: ModelView): MotionReport["meshes"];
  unfollowed?: { is(part: PartView): boolean; text: string }; // it is of this kind and lacks the data to follow it; text: what a finding says it does or is
  lobes?(part: PartView): Vec3[]; // points of the part off its axis by which its turn is told between two builds
  entry?(part: CatalogPart): KindFact[]; // told by the part's entry alone, without a workspace
  facts?(part: CatalogPart, at: Placement): KindFact[]; // told with the other parts of the catalog, places as the part stands there
  says?(part: CatalogPart, at: Placement): string[]; // told by the look-up of the part alone, places as the part stands there: how a designer states the kind with it, and what the check cannot say of it
}
