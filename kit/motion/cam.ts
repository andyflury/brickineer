// A cam and what rests on its rim: no outline enters the other in any pose, so a follower that can slide or swing is pushed out of the rim's way, and rides on it where something presses it on.
import type { CatalogPart } from "@brickineer/engine/catalog/types.ts";
import { facesBetween, voxelsOf } from "@brickineer/engine/catalog/voxels.ts";
import { PLAIN } from "@brickineer/engine/checks/mechanism/kind.ts";
import type { Coupling, Freedoms, MotionKind, MoveOf } from "@brickineer/engine/checks/mechanism/kind.ts";
import { turnsOnLine } from "@brickineer/engine/checks/mechanism/network.ts";
import type { MechanismJoint } from "@brickineer/engine/checks/mechanism/network.ts";
import { freedomsOf } from "@brickineer/engine/checks/mechanism/solver.ts";
import { boxesTouch, worldBox } from "@brickineer/engine/checks/overlap.ts";
import type { Finding } from "@brickineer/engine/checks/report.ts";
import { nameOf, oncePerView, refOf, sameLine } from "@brickineer/engine/checks/view.ts";
import type { Line, ModelView, PartView } from "@brickineer/engine/checks/view.ts";
import { connectorOf } from "@brickineer/engine/dsl/model.ts";
import { worldPoint } from "@brickineer/engine/dsl/placement.ts";
import { LINE_TOLERANCE, worldConnector } from "@brickineer/engine/dsl/seat.ts";
import { hull } from "@brickineer/engine/geometry/polygon.ts";
import { addVec, cross, dot, length, movePoint, mulVec, scaleVec, subVec, transpose, unit, ZERO } from "@brickineer/engine/math.ts";
import type { Vec3 } from "@brickineer/engine/math.ts";
import { num } from "@brickineer/engine/sketch/facts.ts";
import { unitLdu } from "@brickineer/engine/sketch/units.ts";
import { OVERRIDES } from "../parts/behaviour.ts";
import { ROUNDING } from "./teeth.ts";

const FOLLOWER = "follower";
const TOUCHES = 1; // LDU between the outlines of a cam and its follower as drawn, at most
const MEANT = 5; // LDU up to which the two still read as meant to touch, and a part beside the furthest a cam can reach as one it comes to
const RIM = 1; // LDU inside either face of a cam from which on something rests on its rim
const SOLID = 1.5; // LDU round the line of contact in which the follower itself has to stand
const ROUND = 0.5; // LDU by which the corners of a round outline differ in their distance from its middle
const CORNERS = 8; // that a round outline has at least
const GRID = 1e-4; // LDU to which the corners of an outline are rounded, so that those on one line stay on it however the part is turned
const GIVES = 0.5; // cosine between the push of the rim and the way a part goes, from which on it gives way
const MOVES = 1e-3; // LDU per unit of a movement below which a part stands still in it

type Point = [number, number];

// A convex outline in a plane: a polygon, counter-clockwise, or a circle about its one corner.
interface Outline {
  corners: Point[];
  radius: number; // LDU, of a circle; 0 of a polygon
}

const polygonOf = (points: Point[]): Point[] => hull(points.map(([x, y]): Point => [Math.round(x / GRID) * GRID, Math.round(y / GRID) * GRID]), GRID ** 2 / 2);

function outlineOf(points: Point[]): Outline {
  const corners = polygonOf(points);
  const [xs, ys] = [corners.map((p) => p[0]), corners.map((p) => p[1])];
  const middle: Point = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
  const radii = corners.map((p) => Math.hypot(p[0] - middle[0], p[1] - middle[1]));
  const radius = Math.max(...radii);
  return corners.length >= CORNERS && radius - Math.min(...radii) <= ROUND ? { corners: [middle], radius } : { corners, radius: 0 };
}

// Each side of a polygon by one of its ends and its unit normal outwards.
const sidesOf = (corners: Point[]): { from: Point; out: Point }[] => corners.map((p, i) => {
  const q = corners[(i + 1) % corners.length];
  const long = Math.hypot(q[0] - p[0], q[1] - p[1]);
  return { from: p, out: [(q[1] - p[1]) / long, (p[0] - q[0]) / long] };
});

// Where a cam and what stands beside it come closest.
interface Touch {
  apart: number; // LDU, below 0 where the two overlap
  at: Point; // of the corner that comes closest, or the middle of a circle
  out: Point; // the way from the cam to the other there
}

// By the side of either that parts the two most.
function touchOf(cam: Point[], other: Outline): Touch {
  let best: Touch = { apart: -Infinity, at: [0, 0], out: [0, 0] };
  const pass = (own: Point[], against: Point[], way: 1 | -1): void => {
    for (const { from, out } of sidesOf(own)) {
      let [apart, at] = [Infinity, from];
      for (const v of against) {
        const off = (v[0] - from[0]) * out[0] + (v[1] - from[1]) * out[1];
        if (off < apart) [apart, at] = [off, v];
      }
      if (apart - other.radius > best.apart) best = { apart: apart - other.radius, at, out: [way * out[0], way * out[1]] };
    }
  };
  pass(cam, other.corners, 1);
  if (other.radius === 0) pass(other.corners, cam, -1);
  return best;
}

const cornersBetween = (part: CatalogPart, axis: Vec3, low: number, high: number): Vec3[] => facesBetween(part, axis, low, high).flat();

const boresOf = (part: Pick<CatalogPart, "id">): string[] => OVERRIDES[part.id]?.cam?.bores ?? [];

// The rim of a cam in its part's frame.
interface Rim {
  middle: Vec3; // of its first bore, halfway through its thickness
  axis: Vec3; // of its bores
  across: [Vec3, Vec3]; // the two directions of its plane, in which the outline is given from the middle
  half: number; // LDU, of its thickness
  corners: Point[];
}

const flat = (p: Vec3, from: Vec3, [x, y]: Rim["across"]): Point => [dot(subVec(p, from), x), dot(subVec(p, from), y)];
const lifted = ([u, v]: Point, [x, y]: Rim["across"]): Vec3 => addVec(scaleVec(x, u), scaleVec(y, v));

const rims = new Map<string, Rim>(); // by part

function rimOf(part: CatalogPart): Rim {
  const known = rims.get(part.id);
  if (known) return known;
  const { mid, axis } = connectorOf(part, boresOf(part)[0]);
  const corners = cornersBetween(part, axis, -Infinity, Infinity);
  const along = corners.map((p) => dot(subVec(p, mid), axis));
  const [low, high] = [along.reduce((a, b) => Math.min(a, b)), along.reduce((a, b) => Math.max(a, b))];
  const x = unit(cross(axis, Math.abs(axis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]));
  const across: Rim["across"] = [x, cross(axis, x)];
  const rim: Rim = { middle: addVec(mid, scaleVec(axis, (low + high) / 2)), axis, across, half: (high - low) / 2, corners: polygonOf(corners.map((p) => flat(p, mid, across))) };
  rims.set(part.id, rim);
  return rim;
}

// How far a turn on one of its bores lifts what rests flat on the rim, LDU: from its nearest side to its furthest corner.
function liftOn(part: CatalogPart, bore: string): number {
  const { middle, across, corners } = rimOf(part);
  const at = flat(connectorOf(part, bore).mid, middle, across);
  const reach = corners.map((p) => Math.hypot(p[0] - at[0], p[1] - at[1]));
  const near = sidesOf(corners).map(({ from, out }) => (from[0] - at[0]) * out[0] + (from[1] - at[1]) * out[1]);
  return Math.max(...reach) - Math.min(...near);
}

// A cam as it stands in a model, world as built.
interface Cam extends Rim {
  part: PartView;
}

const placed = (part: PartView): Cam => {
  const rim = rimOf(part.catalog);
  const turned = (v: Vec3): Vec3 => mulVec(part.rotation, v);
  return { ...rim, part, middle: worldPoint(part, rim.middle), axis: turned(rim.axis), across: [turned(rim.across[0]), turned(rim.across[1])] };
};

// A part whose outline in the plane of a cam comes near its rim.
interface Beside {
  part: PartView;
  outline: Outline;
  touch: Touch; // as drawn
}

// `reach`: LDU off the rim as drawn, at most.
function besideOf(cam: Cam, part: PartView, reach: number): Beside | null {
  const { middle, axis, across, half, corners } = cam;
  const level = dot(subVec(middle, part.position), axis);
  const points = cornersBetween(part.catalog, mulVec(transpose(part.rotation), axis), level - half + RIM, level + half - RIM).map((p) => flat(worldPoint(part, p), middle, across));
  if (polygonOf(points).length < 3) return null;
  const outline = outlineOf(points);
  const touch = touchOf(corners, outline);
  return touch.apart >= -MEANT && touch.apart <= reach ? { part, outline, touch } : null;
}

// Whether the part itself, and not only its convex outline, comes to the line along the bore on which the cam touches it.
function standsAt({ middle, across }: Cam, { part, outline: { radius }, touch: { at, out, apart } }: Beside): boolean {
  const [x, y] = [at[0] - radius * out[0], at[1] - radius * out[1]];
  let stands = false;
  voxelsOf(part.catalog).forEachSurface((v) => {
    const [u, w] = flat(worldPoint(part, v), middle, across);
    stands ||= Math.hypot(u - x, w - y) <= SOLID + Math.abs(apart);
  });
  return stands;
}

// The joint a cam turns in, on the line of one of its bores; undefined where it turns on none.
function hingeOf({ part }: Cam, { joints, body }: Freedoms): MechanismJoint | undefined {
  const own = body(part.id);
  const lines = boresOf(part.catalog).map((name): Line => {
    const { mid, axis } = worldConnector(part, connectorOf(part.catalog, name));
    return { point: mid, axis };
  });
  return joints.find((j) => turnsOnLine(j) && (body(j.a) === own || body(j.b) === own) && lines.some((l) => sameLine(l, j, LINE_TOLERANCE)));
}

interface Pair {
  cam: Cam;
  beside: Beside;
}

// A cam that turns with each body that can give way to its rim, by the part nearest to it and the nearest on the cam's other side.
function pairsOf(view: ModelView, part: PartView): Pair[] {
  const cam = placed(part);
  const box = worldBox(part.catalog, part);
  const reach = MEANT + 2 * Math.max(...cam.corners.map(([x, y]) => Math.hypot(x, y)));
  const { body, speeds } = freedomsOf(view);
  const hinge = hingeOf(cam, freedomsOf(view));
  if (!hinge) return [];
  const bearing = body(hinge.a) === body(part.id) ? hinge.b : hinge.a;
  const near = view.parts.filter((p) => ![part.id, bearing].map(body).includes(body(p.id)) && boxesTouch(box, worldBox(p.catalog, p), reach)).flatMap((p) => besideOf(cam, p, reach) ?? []);
  // Whether the rim can push it away: not where it stands still or turns on the spot.
  const gives = ({ part: p, touch }: Beside): boolean => {
    const [at, out] = [addVec(cam.middle, lifted(touch.at, cam.across)), lifted(touch.out, cam.across)];
    const base = speeds(bearing, at);
    return speeds(p.id, at).some((v, m) => {
      const way = subVec(v, base[m]);
      return length(way) > MOVES && Math.abs(dot(way, out)) >= GIVES * length(way);
    });
  };
  const nearest = (list: Beside[]): Beside => list.reduce((x, y) => (Math.abs(y.touch.apart) < Math.abs(x.touch.apart) ? y : x));
  return [...Map.groupBy(near.filter((b) => gives(b) && standsAt(cam, b)), (b) => body(b.part.id)).values()].flatMap((list) => {
    const first = nearest(list);
    const [u, v] = first.touch.out;
    const across = list.filter(({ touch: { out } }) => out[0] * u + out[1] * v < -GIVES);
    return [first, ...(across.length > 0 ? [nearest(across)] : [])];
  }).map((beside) => ({ cam, beside }));
}

const touches = ({ touch }: Beside): boolean => Math.abs(touch.apart) <= TOUCHES + ROUNDING;

interface Found {
  ridden: (Pair & { pressed: boolean })[]; // pressed: as the designer says
  missed: Pair[]; // drawn off the rim or into it, though meant to touch
  idle: Finding[]; // on what is said to be pressed on a cam and is not
}

// What rides on the cams of a view, and what misses them.
const camsIn = oncePerView((view): Found => {
  const pairs = view.parts.filter((p) => boresOf(p.catalog).length > 0).flatMap((p) => pairsOf(view, p));
  const bodyOf = ({ beside }: Pair): string => freedomsOf(view).body(beside.part.id);
  // What rests on one cam rides on every other that it is drawn clear of.
  const resting = new Set(pairs.filter((x) => touches(x.beside)).map(bodyOf));
  const rides = (x: Pair): boolean => touches(x.beside) || (x.beside.touch.apart > 0 && resting.has(bodyOf(x)));
  // Said of any part of the body, to be pressed towards the cam it names; by the body, the ways.
  const stated = new Map<string, Vec3[]>();
  const faces = (free: Vec3, { cam, beside }: Pair): boolean => dot(free, lifted(beside.touch.out, cam.across)) < 0;
  const idle: Finding[] = [];
  for (const p of view.parts) if (p.works?.as === FOLLOWER && p.id === p.record) {
    const { on, free } = p.works;
    const bodies = new Set(view.parts.filter((q) => q.record === p.id).map((q) => freedomsOf(view).body(q.id)));
    const own = pairs.filter((x) => x.cam.part.id === on && resting.has(bodyOf(x)) && bodies.has(bodyOf(x)));
    const way = mulVec(p.rotation, free);
    const towards = new Set(own.filter((x) => faces(way, x)).map(bodyOf));
    for (const b of towards) stated.set(b, [...(stated.get(b) ?? []), way]);
    if (towards.size === 0) idle.push(idleFinding(p, view.part(on), own.length > 0));
  }
  // On every cam of the body, but where it lies on both sides of one, on the side it is pressed to.
  const pressed = (x: Pair): boolean => {
    const ways = stated.get(bodyOf(x));
    return ways !== undefined && (!pairs.some((o) => o !== x && o.cam === x.cam && bodyOf(o) === bodyOf(x)) || ways.some((way) => faces(way, x)));
  };
  return {
    idle,
    ridden: pairs.filter(rides).map((x) => ({ ...x, pressed: pressed(x) })),
    missed: pairs.filter((x) => !rides(x) && Math.abs(x.beside.touch.apart) <= MEANT),
  };
});

// The rim pushes its follower square to itself where the two come closest; two that touch as drawn touch as far apart as that.
function coupling({ cam, beside, pressed }: Found["ridden"][number]): Coupling {
  const { part, outline, touch } = beside;
  const drawn = touches(beside) ? touch.apart : 0;
  const { middle, across, corners } = cam;
  const stood = outline.corners.map((p) => addVec(middle, lifted(p, across)));
  const touching = (move: MoveOf): { apart: number; at: Vec3; out: Vec3 } => {
    const [own, other] = [move(cam.part.id), move(part.id)];
    const from = movePoint(own, middle);
    const plane: Rim["across"] = [mulVec(own.rotation, across[0]), mulVec(own.rotation, across[1])];
    const now = touchOf(corners, { corners: stood.map((p) => flat(movePoint(other, p), from, plane)), radius: outline.radius });
    return { apart: now.apart, at: addVec(from, lifted(now.at, plane)), out: lifted(now.out, plane) };
  };
  return {
    ...PLAIN, kind: "cam", parts: [cam.part.id, part.id], shafts: [cam.part.id], oneWay: true, finer: 5, ...(pressed ? { pressed } : {}),
    bears: { part: part.id, towards: scaleVec(lifted(touch.out, across), -1) },
    gap: (move) => touching(move).apart - drawn,
    terms: (move) => {
      const { at, out } = touching(move);
      return [{ part: part.id, at, force: out, moment: ZERO }, { part: cam.part.id, at, force: scaleVec(out, -1), moment: ZERO }];
    },
  };
}

function apartFinding({ cam: { part: cam }, beside: { part, touch: { apart } } }: Pair): Finding {
  const by = Math.abs(apart);
  return {
    severity: "warning", code: "cam-apart",
    message: `${nameOf(part)} is drawn ${by.toFixed(1)} LDU ${apart > 0 ? "off" : "into"} the rim of cam ${nameOf(cam)}, and only what touches it, to within ${TOUCHES} LDU, is followed`,
    parts: [part, cam].map(refOf),
    fix: `Draw it ${by.toFixed(1)} LDU, ${num(by / unitLdu())} studs, ${apart > 0 ? "nearer to" : "away from"} the cam if it is to rest on it.`,
  };
}

// `rests`: on the cam it names, but pressed away from it.
function idleFinding(part: PartView, on: PartView, rests: boolean): Finding {
  const isCam = boresOf(on.catalog).length > 0;
  const why = rests ? "`free` points away from that cam" : isCam ? "no part that moves with it rests on that cam" : "that is no cam";
  return {
    severity: "warning", code: rests ? "follower-way" : "follower-off",
    message: `${nameOf(part)} is said to be pressed on ${nameOf(on)}, but ${why}, so this counts for nothing`,
    parts: [part, on].map(refOf),
    fix: rests ? "Give as `free` the way from it to the cam, such as the side to which a rubber band pulls it."
      : `${isCam ? "Draw it or a part fixed to it touching the rim, name" : "Name"} the cam it rests on as \`on\`, or take the statement off.`,
  };
}

// In studs, the holes of one lift together, the largest first.
function liftText(part: CatalogPart): string {
  const lifts = Map.groupBy(boresOf(part), (bore) => Math.round((10 * liftOn(part, bore)) / unitLdu()) / 10);
  return [...lifts].sort(([a], [b]) => b - a).map(([by, bores], i) => `${num(by)}${i === 0 ? " studs a turn" : ""} on ${bores.join(" or ")}`).join(", ");
}

export const CAM: MotionKind = {
  name: "cam",
  roles: { [FOLLOWER]: { does: "that something presses on a cam, such as a rubber band that pulls it to the side `free`", free: "way" } },
  couplings: (view) => camsIn(view).ridden.map(coupling),
  misfits: (view) => {
    const { missed, idle } = camsIn(view);
    return [...missed.map(apartFinding), ...idle];
  },
  says: (part) => (boresOf(part).length === 0 ? [] : [`As a cam it pushes what rests on its rim, by ${liftText(part)}; draw the two touching. Its weight, a spring or a fork round the cam returns it; for a rubber band state on it \`works: { as: "${FOLLOWER}", on: cam, free: "-x" }\`, the way it pulls.`]),
};
