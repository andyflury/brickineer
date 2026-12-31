// Names the mechanisms of a set from the bodies, joints, meshes and couplings of its network: one recogniser per kind, each giving instances with the parts they use and the values of their parameters.
import { connectorLine, turnsOnLine } from "@brickineer/engine/checks/mechanism/network.ts";
import type { MechanismJoint } from "@brickineer/engine/checks/mechanism/network.ts";
import { sameLine } from "@brickineer/engine/checks/view.ts";
import type { Line, PartView } from "@brickineer/engine/checks/view.ts";
import type { CatalogConnector, CatalogPart } from "@brickineer/engine/catalog/types.ts";
import { worldPoint } from "@brickineer/engine/dsl/placement.ts";
import { LINE_TOLERANCE, worldConnector } from "@brickineer/engine/dsl/seat.ts";
import { cross, dot, length, mulVec, PARALLEL, subVec, unit } from "@brickineer/engine/math.ts";
import type { Vec3 } from "@brickineer/engine/math.ts";
import { standing } from "@brickineer/engine/sketch/facts.ts";
import { knowledge } from "@brickineer/engine/knowledge/load.ts";
import type * as Mined from "@brickineer/engine/knowledge/mine/shapes.ts";
import type { Shaft, Tie } from "@brickineer/engine/knowledge/mine/shapes.ts";
import { studs } from "@brickineer/engine/sketch/units.ts";
import type { Gear, Mesh } from "../../motion/teeth.ts";
import { STRAIGHT } from "./parameters.ts";
import type { ParameterName } from "./parameters.ts";
import { along, foot, fromLine, isWheel, jointOn } from "./shafts.ts";
import type { Scene } from "./shafts.ts";

export interface Value extends Mined.Value {
  of: ParameterName;
}

export interface Instance extends Mined.Instance {
  values: Value[];
}

type Found = Omit<Instance, "set">;

const SQUARE = 0.1; // cosine between two lines that count as square to each other
const APART = 6; // LDU between two parallel lines that count as two
const CATCH_REACH = 75; // LDU from a ring to a catch drawn beside its groove
const EXTENSION = 20; // LDU by which an extension lengthens a driving ring
const LEVEL = 0.5; // LDU by which the axle holes of a rack may differ in height and still lie level
const TURNED = 3; // degrees by which a steering arm may be off and still count as straight
const SAME_SPEED = 0.01; // share by which two speeds may differ and still be one
const GROUND = 20; // LDU between the origins of a tread's lowest link and of the lowest part of a machine that stands on it
const ABREAST = 0.8; // cosine between the line from wheel to wheel and a rack or an axle that counts as along it
const TILTED = 0.35; // cosine between a kingpin and its rack above which it is none

const EXTRA_LONG = "extra-long-linear-actuator"; // a class whose booms are not measured
const ACTUATORS = ["large-linear-actuator", "mini-linear-actuator", EXTRA_LONG]; // classes, told apart by their parts

const turnsShafts = (j: MechanismJoint): boolean => j.type === "universal" || j.type === "cv";
const parallel = (a: Vec3, b: Vec3): boolean => Math.abs(dot(a, b)) > PARALLEL;
const partsOf = (key: string, ...lists: (PartView[] | string[])[]): string[] => [...new Set([key, ...lists.flat().map((p) => (typeof p === "string" ? p : p.id))])];
const nearest = (list: number[]): number | null => (list.length > 0 ? Math.min(...list) : null);
const holds = (m: Mesh, part: string): boolean => m.a.part.id === part || m.b.part.id === part;
const partner = (m: Mesh, part: string): [own: Gear, other: Gear] => (m.a.part.id === part ? [m.a, m.b] : [m.b, m.a]);
const value = (of: ParameterName, key: string[], ldu: number | null): Value[] => (ldu === null ? [] : [{ of, key, value: studs(ldu) }]);
// From a gear to the nearest bearing of its shaft.
const toBearing = (s: Scene, g: Gear): number | null => {
  const shaft = s.shaftOf(s.body(g.part.id));
  return nearest((shaft?.bearings ?? []).map((b) => Math.abs(along(b.at, shaft!.line) - along(g.centre, shaft!.line))));
};
// The bodies of the shaft a body belongs to, or the body alone, by one name.
const straight = (s: Scene, body: string): string => s.shaftOf(body)?.bodies[0] ?? body;

function differentials(s: Scene): Found[] {
  return s.view.parts.filter((p) => p.catalog.differential).map((cage): Found => {
    const bore = cage.catalog.connectors.filter((c) => c.type === "pin-hole").map((c) => worldConnector(cage, c))[0];
    const axis: Line = { point: bore.mid, axis: bore.axis };
    const spindle = cage.catalog.connectors.find((c) => c.type === "spindle");
    const middle = spindle ? foot(worldPoint(cage, spindle.mid), axis) : null;
    const pinions = s.meshes.filter((m) => holds(m, cage.id)).map((m) => partner(m, cage.id)).filter(([, p]) => fromLine(p.centre, axis) > APART);
    const values = pinions.flatMap(([ring, p]) => [
      ...value("pinionToAxle", [cage.part, String(p.teeth), String(ring.teeth)], fromLine(p.centre, axis)),
      ...value("differentialPinionToBearing", [], toBearing(s, p)),
    ]);
    const used: PartView[] = pinions.map(([, p]) => p.part);
    const rims: PartView[] = [];
    const sides = new Map<Shaft, number>(); // to the side of the middle it leaves the case on
    for (const { joint, to } of s.ties(s.body(cage.id))) {
      const shaft = s.shaftOf(to);
      const hole = [joint.connection.a, joint.connection.b].find((e) => e.part === cage.id);
      if (middle && shaft && hole && sameLine(shaft.line, axis, LINE_TOLERANCE)) sides.set(shaft, Math.sign(along(worldConnector(cage, s.view.connector(hole)!).mid, axis) - along(middle, axis)));
    }
    for (const [shaft, side] of sides) {
      used.push(...shaft.parts);
      const out = shaft.bearings.map((b) => side * (along(b.at, axis) - along(middle!, axis))).filter((d) => d > 0);
      values.push(...value("firstBearing", [cage.part], nearest(out)));
      if (out.length > 1) values.push(...value("halfShaftSpan", [], Math.max(...out) - Math.min(...out)));
      // Outwards over the joints that carry the turn, to the wheel.
      const joints: { from: Vec3; to: Vec3 }[] = []; // on the inner and on the outer of the two shafts
      const seen = new Set(shaft.bodies);
      let bodies = shaft.bodies;
      while (!bodies.some(s.wheelIn)) {
        const next = bodies.flatMap(s.ties).find(({ joint, to }) => turnsShafts(joint) && !seen.has(to));
        if (!next) break;
        const inner = bodies;
        bodies = s.shaftOf(next.to)?.bodies ?? [next.to];
        joints.push({ from: jointOn(s, next.joint, inner), to: jointOn(s, next.joint, bodies) });
        for (const b of bodies) seen.add(b);
        used.push(...bodies.flatMap(s.parts));
      }
      const outwards = (p: PartView): number => length(subVec(p.position, middle!));
      rims.push(...bodies.flatMap(s.parts).filter(isWheel).sort((a, b) => outwards(b) - outwards(a)).slice(0, 1)); // of twins the outer one
      if (joints[0]) values.push(...value("innerJoint", [], length(subVec(joints[0].from, middle!))));
      if (joints[1]) values.push(...value("jointToJoint", [], length(subVec(joints[1].from, joints[0].to))));
    }
    if (rims.length === 2) values.push(...value("rimToRim", [], length(subVec(rims[0].position, rims[1].position))));
    return { class: "open-differential", key: cage.id, parts: partsOf(cage.id, used), values };
  });
}

interface Turning {
  train: string; // the shafts that turn each other through gears and shaft joints, by one name
  speed: number; // against the first of them, without its direction
}

// Which shafts turn together and how fast against each other. The gears inside a differential join none, because its two sides turn as they like, and neither does the frame.
function trainsOf(s: Scene): (body: string) => Turning {
  const next = new Map<string, { to: string; ratio: number }[]>();
  const link = (a: string, b: string, ratio: number): void => {
    if (a !== s.frame && b !== s.frame) for (const [x, to, r] of [[a, b, ratio], [b, a, 1 / ratio]] as const) next.set(x, [...(next.get(x) ?? []), { to, ratio: r }]);
  };
  const inside = (g: Gear): boolean => s.ties(s.body(g.part.id)).some(({ joint }) => [joint.connection.a, joint.connection.b].some((e) => s.view.connector(e)!.type === "spindle"));
  for (const { a, b } of s.meshes) if (!inside(a) && !inside(b)) link(straight(s, s.body(a.part.id)), straight(s, s.body(b.part.id)), a.teeth / b.teeth);
  for (const j of s.joints) if (turnsShafts(j)) link(straight(s, s.body(j.a)), straight(s, s.body(j.b)), 1);
  const out = new Map<string, Turning>();
  for (const train of next.keys()) {
    if (out.has(train)) continue;
    out.set(train, { train, speed: 1 });
    const open = [train];
    for (const b of open) for (const { to, ratio } of next.get(b)!) if (!out.has(to)) {
      out.set(to, { train, speed: out.get(b)!.speed * ratio });
      open.push(to);
    }
  }
  return (body) => out.get(straight(s, body)) ?? { train: straight(s, body), speed: 1 };
}

// A driving ring on its shaft: the joiner it slides on, and at either end the clutch gear it reaches.
interface Selector {
  ring: PartView;
  line: Line;
  joiner: PartView | null;
  middle: number; // of the joiner, along the line
  sides: [PartView | null, PartView | null];
}

function selectorOf(s: Scene, ring: PartView): Selector {
  const { dogs, groove, detents } = ring.catalog.ring!;
  const line: Line = { point: worldPoint(ring, groove.at), axis: mulVec(ring.rotation, groove.axis) };
  const joint = s.net.joints.find((j) => j.detent && [j.a, j.b].includes(ring.id));
  const end = joint && [joint.connection.a, joint.connection.b].find((e) => e.part !== ring.id);
  const joiner = end ? s.view.part(end.part) : null;
  const middle = end ? along(worldConnector(joiner!, s.view.connector(end)!).mid, line) : 0;
  const extended = s.view.parts.some((p) => /Driving Ring Extension/i.test(p.catalog.ldrawTitle) && fromLine(p.position, line) < LINE_TOLERANCE && Math.abs(along(p.position, line) - middle) < CATCH_REACH);
  // The nearest clutch gear at an end whose dogs the ring's reach when it slides to its last detent.
  const [first, second] = dogs.map((own): PartView | null => {
    const way = Math.sign(dot(mulVec(ring.rotation, own.axis), line.axis));
    const face = middle + along(worldPoint(ring, own.face), line) + way * (Math.max(...detents.map(Math.abs)) + (extended ? EXTENSION : 0));
    const reached = s.view.parts.flatMap((g) => (g.catalog.clutch?.dogs ?? []).flatMap((d) => {
      const at = worldPoint(g, d.face);
      const faces = fromLine(at, line) < LINE_TOLERANCE && dot(mulVec(g.rotation, d.axis), line.axis) * way < -PARALLEL;
      return faces && way * (face - along(at, line)) > 0 && way * (along(at, line) - middle) > 0 ? [{ g, at: way * along(at, line) }] : [];
    }));
    return reached.sort((a, b) => a.at - b.at)[0]?.g ?? null;
  });
  return { ring, line, joiner, middle, sides: [first, second] };
}

function rings(s: Scene): Found[] {
  const turning = trainsOf(s);
  const all = s.view.parts.filter((p) => p.catalog.ring).map((ring) => selectorOf(s, ring));
  const catches = s.view.parts.filter((p) => p.catalog.catch);
  const held = s.net.couplings.filter((c) => c.kind === "catch").map((c) => c.parts);
  const trainOf = (p: PartView): string => turning(s.body(p.id)).train;
  return all.map((own): Found => {
    const { ring, line, joiner, middle, sides } = own;
    const gears = sides.filter((g) => g !== null);
    const meshes = sides.map((g) => (g ? s.meshes.filter((m) => holds(m, g.id)).map((m) => partner(m, g.id)) : []));
    const shaft = joiner && s.shaftOf(s.body(joiner.id));
    const values: Value[] = [];
    if (joiner) {
      values.push({ of: "joinerOfRing", key: [ring.part], value: joiner.part });
      for (const g of gears) values.push(...value("clutchGearToRing", [ring.part], Math.abs(along(g.position, line) - middle)));
      for (const way of [1, -1]) values.push(...value("ringToBearing", [ring.part], nearest((shaft?.bearings ?? []).map((b) => way * (along(b.at, line) - middle)).filter((d) => d > 0))));
    }
    // A catch in the groove, else the nearest one that holds no other ring and has no other ring nearer.
    const from = (c: PartView, r: PartView): number => length(subVec(c.position, r.position));
    const free = catches.filter((c) => !held.some(([other]) => other === c.id) && from(c, ring) < CATCH_REACH && all.every((o) => from(c, o.ring) >= from(c, ring))).sort((a, b) => from(a, ring) - from(b, ring))[0];
    const coupled = held.find(([, r]) => r === ring.id);
    const caught = coupled ? s.view.part(coupled[0]) : free;
    if (caught) values.push(...value("catchToRing", [caught.part], fromLine(caught.position, line)));

    const shaftOf = (g: Gear): string => straight(s, s.body(g.part.id));
    const pairs = meshes[0].flatMap(([a, x]) => meshes[1].filter(([b, y]) => shaftOf(x) === shaftOf(y) && x.teeth * b.teeth !== y.teeth * a.teeth).map(([b, y]) => ({ x, pairs: [[a, x], [b, y]].map(([g, other]) => `${g.teeth}-${other.teeth}`).sort() })));
    if (pairs[0]) values.push(...value("pairsOnOneDistance", pairs[0].pairs, fromLine(pairs[0].x.centre, line)));
    // Two clutch gears that turn together at two speeds give the ring's shaft both; two that share nothing and lead to nothing of another ring are functions to choose from.
    const others = all.filter((o) => o !== own).flatMap((o) => [o.joiner, ...o.sides]).filter((p) => p !== null).map(trainOf);
    const [p, q] = gears.map((g) => turning(s.body(g.id)));
    const twoSpeeds = p !== undefined && q !== undefined && p.train === q.train && Math.abs(p.speed / q.speed - 1) > SAME_SPEED;
    const selects = p !== undefined && q !== undefined && p.train !== q.train && meshes.every((m) => m.length > 0) && ![p, q].some((e) => others.includes(e.train));
    return {
      class: twoSpeeds ? "two-speed-gearbox" : selects ? "function-selector" : "clutch-gear-and-driving-ring", key: ring.id,
      parts: partsOf(ring.id, joiner ? [joiner] : [], gears, meshes.flat().map(([, x]) => x.part), caught ? [caught] : [], shaft?.parts ?? []), values,
    };
  });
}

interface Corner {
  hub: string; // the body that bears the wheel
  tie: Vec3; // where the link of the rack holds it
  path: string[]; // the bodies from the rack to it, itself the last
  joints: MechanismJoint[];
}

// Over at most three joints from a rack to the bodies that bear a wheel, the nearest first.
function cornersFrom(s: Scene, rack: string, frame: string): Corner[] {
  const out: Corner[] = [];
  let open: Corner[] = [{ hub: rack, tie: [0, 0, 0], path: [], joints: [] }];
  const seen = new Set([rack, frame]);
  for (let steps = 0; steps < 3; steps += 1) {
    const next: Corner[] = [];
    for (const c of open) for (const { joint, to } of s.links(c.hub)) {
      if (seen.has(to)) continue;
      seen.add(to);
      const corner = { hub: to, tie: jointOn(s, joint, [to]), path: [...c.path, to], joints: [...c.joints, joint] };
      if (s.bearsWheel(to) !== null) out.push(corner);
      else next.push(corner);
    }
    open = next;
  }
  return out;
}

// The line a steered body turns about: through its two balls, else along its hinge across the rack.
function kingpinOf(s: Scene, c: Corner, across: Vec3): Line | null {
  const wheel = s.bearsWheel(c.hub);
  const rest = s.links(c.hub).filter(({ joint, to }) => to !== wheel && !c.path.includes(to) && !c.joints.includes(joint));
  const balls = rest.filter(({ joint }) => joint.type === "ball").map(({ joint }) => jointOn(s, joint, [c.hub]));
  const [a, b] = balls.flatMap((p, i) => balls.slice(i + 1).map((q): [Vec3, Vec3] => [p, q])).sort(([p, q], [r, t]) => length(subVec(t, r)) - length(subVec(q, p)))[0] ?? [];
  if (a && b && length(subVec(a, b)) > APART) return { point: a, axis: unit(subVec(b, a)) };
  const hinge = rest.find(({ joint }) => turnsOnLine(joint) && Math.abs(dot(joint.axis, across)) < TILTED && fromLine(c.tie, joint) > APART);
  return hinge ? hinge.joint : null;
}

// Whether two wheels stand on one axle line that runs along a rack. A wheel's first connector lies along its axle.
function abreast(way: Vec3, rims: PartView[]): boolean {
  const between = unit(subVec(rims[1].position, rims[0].position));
  return [way, ...rims.map((r) => connectorLine(r, r.catalog.connectors[0]).axis)].every((d) => Math.abs(dot(d, between)) > ABREAST);
}

// What the height of a pinion over a rack is told from, and how far that lies from the rack's origin towards the teeth, LDU: the underside of a rack on studs, else the middle of its axle holes where they lie level. Null for a rack with neither.
export function footOf(rack: CatalogPart): { of: ParameterName; at: number } | null {
  const { normal } = rack.gear!.rack!;
  const stood = standing(rack).position;
  if (stood.some((v) => v !== 0)) return { of: "pinionOverUnderside", at: -dot(stood, normal) };
  const holes = rack.connectors.filter((c) => c.type === "axle-hole").map((c) => dot(c.mid, normal) + 0);
  return holes.length > 0 && holes.every((h) => Math.abs(h - holes[0]) <= LEVEL) ? { of: "pinionOverAxleHoles", at: holes[0] } : null;
}

function racks(s: Scene): Found[] {
  const pairs = s.net.couplings.filter((c) => c.kind === "rack").map((c) => ({ pinion: s.gears.find((g) => g.part.id === c.parts[0])!, rack: s.view.part(c.parts[1]) }));
  return [...Map.groupBy(pairs, (p) => s.body(p.rack.id))].map(([body, own]): Found => {
    const { rack, pinion } = own[0];
    const row = rack.catalog.gear!.rack!;
    const [way, normal] = [row.along, row.normal].map((v) => mulVec(rack.rotation, v));
    const values = own.flatMap(({ rack: r, pinion: p }) => {
      const from = footOf(r.catalog);
      return [...(from ? value(from.of, [r.part, String(p.teeth)], dot(subVec(p.centre, r.position), normal) - from.at) : []), ...value("rackPinionToBearing", [], toBearing(s, p))];
    });
    const used: (PartView | string)[] = own.flatMap(({ rack: r, pinion: p }) => [r, p.part]);
    const bodies = s.shaftOf(s.body(pinion.part.id))?.bearings.map((b) => b.body) ?? [];
    const frame = bodies.sort((a, b) => s.parts(b).length - s.parts(a).length)[0] ?? "";
    const reached = cornersFrom(s, body, frame);
    const corners = [1, -1].flatMap((side) => reached.find((c) => side * dot(subVec(c.tie, rack.position), way) > 0) ?? []).map((c) => ({ ...c, rim: s.wheelIn(s.bearsWheel(c.hub)!)! }));
    const steers = corners.length === 2 && abreast(way, corners.map((c) => c.rim));
    let turned = false;
    const pins: Line[] = [];
    if (steers) for (const c of corners) {
      const { rim } = c;
      used.push(...c.path.flatMap((b) => (s.parts(b).length < s.parts(frame || body).length ? s.parts(b) : [])), rim);
      const king = kingpinOf(s, c, way);
      if (!king) continue;
      pins.push(king);
      const arm = subVec(c.tie, foot(c.tie, king));
      const off = Math.round((Math.asin(Math.min(1, Math.abs(dot(arm, way)) / length(arm))) * 180) / Math.PI);
      turned ||= off > TURNED;
      values.push(...value("steeringArm", [], length(arm)), { of: "armDirection", key: [], value: off > TURNED ? `turned by ${off} degrees` : STRAIGHT }, ...value("rimToKingpin", [], fromLine(rim.position, king)));
    }
    if (pins.length === 2) values.push(...value("kingpins", [], Math.abs(dot(subVec(pins[1].point, pins[0].point), way))));
    return { class: !steers ? "rack-and-pinion" : turned ? "ackermann-steering" : "parallel-steering", key: rack.id, parts: partsOf(rack.id, used.map((p) => (typeof p === "string" ? p : p.id))), values };
  });
}

function worms(s: Scene): Found[] {
  return s.meshes.filter((m) => m.kind === "worm").map((m): Found => {
    const [worm, wheel] = m.a.type === "worm" ? [m.a, m.b] : [m.b, m.a];
    const group = worm.bore.length > EXTENSION ? "worm-drive-long-worm" : "worm-drive-short-worm"; // LDU, one stud
    const shaft = s.shaftOf(s.body(worm.part.id));
    return { class: group, key: worm.part.id, parts: partsOf(worm.part.id, [wheel.part], shaft?.parts ?? []), values: value("wormToBearing", [], toBearing(s, worm)).map((v) => ({ ...v, class: group })) };
  });
}

function actuators(s: Scene): Found[] {
  return s.net.couplings.filter((c) => c.kind === "screw").map(({ parts: [input, housing, rod] }): Found => {
    const own = s.view.part(housing);
    const size = knowledge().classes.find((c) => ACTUATORS.includes(c.id) && c.parts.includes(own.part))?.id ?? ACTUATORS[0];
    const line: Line = { point: own.position, axis: mulVec(own.rotation, own.catalog.slide!.axis) };
    const holder = s.view.parts.find((p) => p.catalog.connectors.some((c) => {
      if (c.group !== "linearActBody") return false;
      const w = worldConnector(p, c);
      return sameLine({ point: w.mid, axis: w.axis }, line, LINE_TOLERANCE) && Math.abs(along(w.mid, line)) < c.length + EXTENSION;
    }));
    const values: Value[] = holder ? [{ of: "bracket", class: size, key: [own.part], value: holder.part }] : [];
    // The pins at either end, square to the rod.
    const pinsOf = (part: string): Tie[] => s.links(s.body(part)).filter(({ joint }) => turnsOnLine(joint) && Math.abs(dot(joint.axis, line.axis)) < SQUARE);
    const bases = [...pinsOf(housing), ...(holder ? pinsOf(holder.id) : [])];
    let arm: { pivot: MechanismJoint; base: Tie; tip: Tie } | null = null;
    for (const base of bases) for (const tip of pinsOf(rod)) {
      if (arm || !parallel(base.joint.axis, tip.joint.axis)) continue;
      const pivot = s.links(base.to).find(({ joint, to }) => to === tip.to && turnsOnLine(joint) && parallel(joint.axis, base.joint.axis) && [base, tip].every((t) => fromLine(joint.point, t.joint) > APART));
      if (pivot) arm = { pivot: pivot.joint, base, tip };
    }
    if (arm && size !== EXTRA_LONG) values.push(...value("pivotToBase", [], fromLine(arm.base.joint.point, arm.pivot)), ...value("pivotToRod", [], fromLine(arm.tip.joint.point, arm.pivot)));
    return {
      class: arm ? "actuator-boom" : size, key: housing,
      parts: partsOf(housing, [rod, input], holder ? [holder] : [], arm ? [arm.base, arm.tip].flatMap(({ joint }) => [joint.a, joint.b]) : [], arm ? [arm.pivot.a, arm.pivot.b] : []), values,
    };
  });
}

// Shaft joints that follow each other on shafts of their own.
function shaftJoints(s: Scene): Found[] {
  const joints = s.joints.filter(turnsShafts);
  const ends = new Map(joints.map((j) => [j, [j.a, j.b].map((p) => straight(s, s.body(p)))]));
  const seen = new Set<MechanismJoint>();
  const out: Found[] = [];
  for (const start of joints) {
    if (seen.has(start)) continue;
    const chain = [start];
    seen.add(start);
    const values: Value[] = [];
    for (const j of chain) for (const next of joints) {
      const between = ends.get(next)!.find((e) => ends.get(j)!.includes(e));
      if (seen.has(next) || between === undefined) continue;
      seen.add(next);
      chain.push(next);
      const kind = j.type === next.type ? (j.type === "cv" ? "constant-velocity-joint" : "universal-joint-pair") : "universal-joint";
      const shaft = s.shaftOf(between)?.bodies ?? [between];
      values.push(...value("jointsOnOneShaft", [], length(subVec(jointOn(s, next, shaft), jointOn(s, j, shaft)))).map((v) => ({ ...v, class: kind })));
    }
    const kinds = new Set(chain.map((j) => j.type));
    out.push({
      class: kinds.has("cv") ? "constant-velocity-joint" : chain.length > 1 ? "universal-joint-pair" : "universal-joint", key: start.a,
      parts: partsOf(start.a, chain.flatMap((j) => [j.a, j.b]), [...new Set(chain.flatMap((j) => ends.get(j)!))].flatMap((b) => s.shaftOf(b)?.parts ?? [])), values,
    });
  }
  return out;
}

function springs(s: Scene): Found[] {
  return s.net.joints.filter((j) => j.spring).map((spring): Found => {
    const eyes = [spring.a, spring.b].map((half) => s.links(s.body(half)).filter(({ joint }) => joint !== spring && turnsOnLine(joint) && Math.abs(dot(joint.axis, spring.axis)) < SQUARE));
    const found: Found = { class: "spring-selection", key: spring.a, parts: partsOf(spring.a, [spring.b], eyes.flat().flatMap(({ joint }) => [joint.a, joint.b])), values: [] };
    // The arm is the smaller of two bodies that are hinged on each other beside the spring, and the frame the largest it is linked to.
    const swings = eyes[0].flatMap((x) => eyes[1].flatMap((y) => {
      const [arm, frame] = s.parts(x.to).length <= s.parts(y.to).length ? [x, y] : [y, x];
      if (s.links(arm.to).some(({ to }) => s.parts(to).length > s.parts(frame.to).length)) return [];
      return s.links(arm.to).filter(({ joint, to }) => to === frame.to && turnsOnLine(joint) && parallel(joint.axis, arm.joint.axis) && fromLine(arm.joint.point, joint) > APART).map(({ joint }) => ({ arm, frame: frame.to, pivot: joint }));
    }));
    for (const { arm, frame, pivot } of swings) {
      // What bears a wheel and does not turn about the pivot itself, as the other half of the arm does.
      const hub = s.links(arm.to).filter(({ to }) => to !== frame && s.bearsWheel(to) !== null && !s.links(to).some((t) => t.to === frame && turnsOnLine(t.joint) && sameLine(t.joint, pivot, LINE_TOLERANCE)))
        .map((t) => ({ ...t, reach: fromLine(jointOn(s, t.joint, [arm.to]), pivot) })).filter((t) => t.reach > APART).sort((a, b) => b.reach - a.reach)[0];
      const wheel = s.bearsWheel(arm.to);
      const rim = wheel === null ? null : s.wheelIn(wheel);
      const reach = hub ? hub.reach : rim ? fromLine(rim.position, pivot) : 0;
      if (reach < APART) continue;
      // The second of two wishbones turns on the frame about a pivot of its own.
      const twoArms = hub !== undefined && s.links(hub.to).some(({ to }) => to !== arm.to && to !== frame && s.links(to).some((t) => t.to === frame && fromLine(t.joint.point, pivot) > APART));
      const group = twoArms ? "double-wishbone" : "trailing-or-swing-arm";
      return {
        ...found, class: group, parts: partsOf(spring.a, found.parts, [pivot.a, pivot.b], hub ? [hub.joint.a, hub.joint.b] : [], rim ? [rim] : [], s.parts(arm.to)),
        values: [...value("springToPivot", [], fromLine(arm.joint.point, pivot)), ...value("pivotToHub", [], reach)].map((v) => ({ ...v, class: group })),
      };
    }
    return found;
  });
}

// A gear that turns about a bore of its own instead of an axle or a pin.
const turningPart = (p: PartView): CatalogConnector | undefined => p.catalog.connectors.find((c) => c.name === p.catalog.gear?.turnsOn && c.type === "other-cyl");

function turntables(s: Scene): Found[] {
  const driven = s.view.parts.filter((p) => turningPart(p)).map((top) => ({ top, by: s.meshes.filter((m) => holds(m, top.id)).map((m) => partner(m, top.id)[1].part) }));
  return driven.filter(({ by }) => by.length > 0).map(({ top, by }) => ({ class: "turntable-slewing", key: top.id, parts: partsOf(top.id, by), values: [] }));
}

// Treads that stand on the ground, which a conveyor belt of the same links does not.
function treads(s: Scene): Found[] {
  const lowest = (parts: PartView[]): number => Math.max(...parts.map((p) => p.position[1])); // y points down
  const ground = lowest(s.view.parts);
  return s.net.loops.filter((l) => l.kind === "tread" && l.sprockets.length > 1 && ground - lowest(l.links) < GROUND).map(({ links, sprockets }): Found => {
    const span = Math.max(...sprockets.flatMap((a) => sprockets.map((b) => length(subVec(a.position, b.position)))));
    const key = [links[0].part];
    return { class: "tread-drive", key: sprockets[0].id, parts: partsOf(sprockets[0].id, sprockets, links), values: [{ of: "treadLinks", key, value: links.length }, ...value("treadSpan", key, span)] };
  });
}

// Four bodies on four parallel hinges, whose crank is turned by a gear, a motor or a hand wheel and can go round.
function crankRockers(s: Scene): Found[] {
  const drawn = new Set(s.meshes.flatMap((m) => [m.a.part.id, m.b.part.id]));
  const turned = (body: string): boolean => s.ties(body).some(({ joint }) => joint.motor !== null) || s.parts(body).some((p) => drawn.has(p.id));
  const hinges = (body: string): Tie[] => s.links(body).filter(({ joint }) => turnsOnLine(joint));
  const next = (from: Tie, body: string): Tie[] => hinges(body).filter(({ joint }) => parallel(joint.axis, from.joint.axis) && fromLine(joint.point, from.joint) > APART);
  const out = new Map<string, Found>(); // by crank
  for (const crank of s.bodies.keys()) {
    if (!turned(crank)) continue;
    for (const toGround of hinges(crank)) for (const toCoupler of next(toGround, crank)) {
      const [ground, coupler] = [toGround.to, toCoupler.to];
      if (ground === coupler || s.parts(ground).length <= s.parts(crank).length || out.has(crank)) continue;
      for (const toRocker of next(toCoupler, coupler)) for (const back of toRocker.to === crank || toRocker.to === ground ? [] : next(toRocker, toRocker.to)) {
        if (back.to !== ground || out.has(crank)) continue;
        const apart = (a: Tie, b: Tie): number => fromLine(b.joint.point, a.joint);
        const [c, l, r, g] = [apart(toGround, toCoupler), apart(toCoupler, toRocker), apart(toRocker, back), apart(back, toGround)];
        const [short, next, , long] = [c, l, r, g].sort((a, b) => a - b);
        if (short !== c || next - short < APART || 2 * (short + long) > c + l + r + g) continue;
        out.set(crank, {
          class: "four-bar-crank-rocker", key: toGround.joint.a, parts: partsOf(toGround.joint.a, [toGround, toCoupler, toRocker, back].flatMap(({ joint }) => [joint.a, joint.b]), s.parts(crank)),
          values: [...value("fourBarCrank", [], c), ...value("fourBarCoupler", [], l), ...value("fourBarRocker", [], r), ...value("fourBarGround", [], g)],
        });
      }
    }
  }
  return [...out.values()];
}

// Pistons in their bores, each joined by a ball to a rod that a crankshaft moves; one instance a crankshaft.
function sliderCranks(s: Scene): Found[] {
  const ends = s.joints.filter((j) => j.type === "ball").flatMap((ball) => [[ball.a, ball.b], [ball.b, ball.a]].map(([a, b]) => ({ ball, rod: s.body(a), piston: s.body(b) })));
  const rods = ends.flatMap(({ ball, rod, piston }) => s.ties(rod).flatMap(({ joint: pin, to: crank }) => {
    const long = fromLine(jointOn(s, ball, [rod]), pin);
    if (!turnsOnLine(pin) || long < APART) return [];
    // A crankshaft turns in the largest body it is joined to, which is none of its rods.
    const block = s.ties(crank).filter((t) => turnsOnLine(t.joint)).sort((a, b) => s.parts(b.to).length - s.parts(a.to).length)[0].to;
    const main = s.ties(crank).find(({ joint: j, to }) => to === block && turnsOnLine(j) && parallel(j.axis, pin.axis) && fromLine(pin.point, j) > APART)?.joint;
    // The bore the piston stands in is square to the crankshaft and meets its axis.
    const bored = main && s.ties(piston).some(({ joint: j }) => j.type === "prismatic" && Math.abs(dot(j.axis, main.axis)) < SQUARE && Math.abs(dot(subVec(main.point, j.point), unit(cross(j.axis, main.axis)))) < LINE_TOLERANCE);
    return main && bored ? [{ crank, pin, ball, radius: fromLine(pin.point, main), long }] : [];
  }));
  return [...Map.groupBy(rods, (r) => r.crank)].map(([crank, own]): Found => {
    const [key] = s.parts(crank);
    const values = own.flatMap(({ radius, long }) => [...value("crankRadius", [], radius), ...value("pistonRod", [], long)]);
    return { class: "slider-crank", key: key.id, parts: partsOf(key.id, s.parts(crank), own.flatMap(({ pin, ball }) => [pin.a, pin.b, ball.a, ball.b])), values };
  });
}

const RECOGNISERS = [differentials, rings, racks, worms, actuators, shaftJoints, springs, turntables, treads, crankRockers, sliderCranks];

export const instancesOf = (set: string, scene: Scene): Instance[] => RECOGNISERS.flatMap((find) => find(scene)).map((found) => ({ set, ...found }));
