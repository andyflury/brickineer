// The bodies of a set and what they are joined by, the shafts among them, and which of them are wheels.
import type { MotionKind } from "@brickineer/engine/checks/mechanism/kind.ts";
import { connectorLine, plainJoint, slides, turnsOnLine } from "@brickineer/engine/checks/mechanism/network.ts";
import type { MechanismJoint, Network } from "@brickineer/engine/checks/mechanism/network.ts";
import { sameLine } from "@brickineer/engine/checks/view.ts";
import type { Line, ModelView, PartView } from "@brickineer/engine/checks/view.ts";
import type { CatalogConnector } from "@brickineer/engine/catalog/types.ts";
import type * as Mined from "@brickineer/engine/knowledge/mine/shapes.ts";
import type { Bearing, Shaft, Tie } from "@brickineer/engine/knowledge/mine/shapes.ts";
import { isCentred } from "@brickineer/engine/dsl/compat.ts";
import type { Connection, End } from "@brickineer/engine/dsl/model.ts";
import { LINE_TOLERANCE, worldConnector } from "@brickineer/engine/dsl/seat.ts";
import { addVec, dot, length, scaleVec, subVec } from "@brickineer/engine/math.ts";
import type { Vec3 } from "@brickineer/engine/math.ts";
import { CHAIN_MOTION } from "../../motion/chain.ts";
import { GEARS, meshesIn } from "../../motion/gears.ts";
import { RACK } from "../../motion/rack.ts";
import { RING } from "../../motion/ring.ts";
import { SCREW } from "../../motion/screw.ts";
import { gearsOf } from "../../motion/teeth.ts";
import type { Gear, Mesh } from "../../motion/teeth.ts";

export const MINED: readonly MotionKind[] = [GEARS, RACK, CHAIN_MOTION, SCREW, RING]; // the kinds of motion a set is read with

const BESIDE = 2.5; // LDU a file may draw a ball beside its socket

// The bodies of a set with its gears.
export interface Scene extends Mined.Scene {
  gears: Gear[];
  meshes: Mesh[];
}

export const foot = (p: Vec3, l: Line): Vec3 => addVec(l.point, scaleVec(l.axis, dot(subVec(p, l.point), l.axis)));
export const fromLine = (p: Vec3, l: Line): number => length(subVec(p, foot(p, l)));
export const along = (p: Vec3, l: Line): number => dot(subVec(p, l.point), l.axis);

// Where a joint stands on one side: a file may draw a ball beside its socket, and a length within a body runs to that body's own of the two.
export function jointOn(s: Scene, j: MechanismJoint, bodies: string[]): Vec3 {
  const end = j.type === "ball" || j.type === "cv" ? [j.connection.a, j.connection.b].find((e) => bodies.includes(s.body(e.part))) : undefined;
  return end ? worldConnector(s.view.part(end.part), connectorAt(s.view, end)).mid : j.point;
}

const connectorAt = (view: ModelView, e: End): CatalogConnector => view.connector(e)!;
export const isWheel = (p: PartView): boolean => [p.catalog.name, p.catalog.ldrawTitle].some((t) => /^(?:Wheel|Tyre)\b/i.test(t));

// A hub's stub in the bore of its bearing: two profiles of no standard size that belong to no group.
const isHubJoint = (view: ModelView, j: MechanismJoint): boolean => [j.connection.a, j.connection.b].every((e) => connectorAt(view, e).type === "other-cyl" && connectorAt(view, e).group === null);

function shafts({ view, gears, body: bodyOf, bodies: all, frame, ties }: Pick<Scene, "view" | "gears" | "body" | "bodies" | "frame" | "ties">): Map<string, Shaft> {
  const lineOfGear = new Map(gears.map((g) => [g.part.id, g.line]));
  const out = new Map<string, Shaft>();
  const lineOfBody = (parts: PartView[]): Line | null => {
    for (const p of parts) if (lineOfGear.has(p.id)) return lineOfGear.get(p.id)!;
    const axles = parts.flatMap((p) => p.catalog.connectors.filter((c) => c.type === "axle").map((c) => worldConnector(p, c)));
    const longest = axles.sort((a, b) => b.c.length - a.c.length)[0];
    return longest ? { point: longest.mid, axis: longest.axis } : null;
  };
  // Every joint to a body that is no part of the shaft turns on its line; a driving ring slides on it.
  const turns = (body: string, line: Line): boolean => ties(body).every(({ joint: j }) => j.type === "universal" || j.type === "cv" || ((j.hold === "fit" || j.detent || turnsOnLine(j)) && sameLine(j, line, LINE_TOLERANCE)));
  for (const [body, parts] of all) {
    if (out.has(body)) continue;
    const line = lineOfBody(parts);
    if (line === null || !turns(body, line)) continue;
    const bodies = [body];
    for (const b of bodies) for (const { joint, to } of ties(b)) if (joint.hold === "fit" && slides(joint) && !bodies.includes(to) && turns(to, line)) bodies.push(to);
    // A round hole bears the axle, pin or round part of an axle that turns in it. A gear on the shaft bears nothing, and neither does what hangs on the shaft alone.
    const held = (b: string): boolean => b === frame || ties(b).some((t) => !bodies.includes(t.to));
    const bearings = bodies.flatMap((b) => ties(b).flatMap(({ joint: j, to }): Bearing[] => {
      const hole = turnsOnLine(j) ? [j.connection.a, j.connection.b].find((e) => bodyOf(e.part) === to && connectorAt(view, e).type === "pin-hole") : undefined;
      if (!hole || !held(to)) return [];
      const p = view.part(hole.part);
      return p.catalog.gear || p.catalog.differential ? [] : [{ at: worldConnector(p, connectorAt(view, hole)).mid, body: to }];
    }));
    const shaft = { bodies, line, parts: bodies.flatMap((b) => all.get(b)!), bearings: bearings.sort((a, b) => along(a.at, line) - along(b.at, line)) };
    for (const b of bodies) out.set(b, shaft);
  }
  return out;
}

// The body that a single part with a ball is plugged into, by the part, where one joint alone holds it and the ball stands on that joint's line.
function pluggedBalls(net: Network): Map<string, string> {
  const live = net.joints.filter((j) => net.body(j.a) !== net.body(j.b));
  const out = new Map<string, string>();
  for (const [body, parts] of net.bodies()) {
    const ball = parts.length === 1 ? parts[0].catalog.connectors.find((c) => c.type === "towball" || c.type === "ball") : undefined;
    if (!ball) continue;
    const held = live.filter((j) => j.type !== "ball" && [j.a, j.b].some((p) => net.body(p) === body));
    const hosts = new Set(held.map((j) => (net.body(j.a) === body ? j.b : j.a)).map(net.body));
    if (hosts.size === 1 && held.every((j) => turnsOnLine(j) && fromLine(worldConnector(parts[0], ball).mid, j) < LINE_TOLERANCE)) out.set(body, [...hosts][0]);
  }
  return out;
}

// Joints of balls with the nearest free socket or cup, up to BESIDE from it.
function ballsBeside(view: ModelView, net: Network): MechanismJoint[] {
  const taken = new Set(net.joints.filter((j) => j.type === "ball" || j.type === "cv").flatMap((j) => [j.connection.a, j.connection.b]).map((e) => `${e.part}|${e.connector}`));
  const free = view.parts.flatMap((p) => p.catalog.connectors.filter((c) => /^(?:towball|ball|cv-ball|towball-socket|socket|cv-cup)$/.test(c.type) && !taken.has(`${p.id}|${c.name}`)).map((c) => ({ p, c, at: worldConnector(p, c).mid, axis: worldConnector(p, c).axis })));
  const pairs = free.flatMap((a) => free.flatMap((b) => (a.p !== b.p && isCentred(a.c, b.c) && a.c.gender === "M" && length(subVec(b.at, a.at)) < BESIDE ? [{ a, b, apart: length(subVec(b.at, a.at)) }] : [])));
  const used = new Set<object>();
  return pairs.sort((x, y) => x.apart - y.apart).flatMap(({ a, b }): MechanismJoint[] => {
    if (used.has(a) || used.has(b)) return [];
    used.add(a).add(b);
    const connection: Connection = { a: { part: a.p.id, connector: a.c.name }, b: { part: b.p.id, connector: b.c.name }, relation: "mate" };
    return [{ type: a.c.type === "cv-ball" ? "cv" : "ball", a: a.p.id, b: b.p.id, connection, point: b.at, axis: a.axis, axisB: b.axis, ...plainJoint() }];
  });
}

export function sceneOf(view: ModelView, net: Network): Scene {
  const plugged = pluggedBalls(net);
  const bodyOf = (part: string): string => plugged.get(net.body(part)) ?? net.body(part);
  const all = Map.groupBy(view.parts, (p) => bodyOf(p.id));
  const around = new Map<string, Tie[]>([...all.keys()].map((b) => [b, []]));
  const joints = [...net.joints, ...ballsBeside(view, net)].filter((j) => bodyOf(j.a) !== bodyOf(j.b));
  for (const joint of joints) {
    const [a, b] = [bodyOf(joint.a), bodyOf(joint.b)];
    around.get(a)!.push({ joint, to: b });
    around.get(b)!.push({ joint, to: a });
  }
  const ties = (body: string): Tie[] => around.get(body)!;
  // Whether a body is a pin or an axle with what sits on it, all on the line of a joint.
  const onLine = (body: string, joint: MechanismJoint): boolean => ties(body).every((t) => turnsOnLine(t.joint) && sameLine(t.joint, joint, LINE_TOLERANCE))
    && all.get(body)!.every((p) => p.catalog.connectors.some((c) => ["axle", "axle-hole", "pin"].includes(c.type) && sameLine(connectorLine(p, c), joint, LINE_TOLERANCE)));
  const links = (body: string): Tie[] => {
    const out: Tie[] = []; // one a body and line
    for (const t of ties(body)) {
      if (t.joint.type !== "ball" && !turnsOnLine(t.joint)) continue;
      const far = t.joint.type !== "ball" && onLine(t.to, t.joint) ? ties(t.to).map((u) => u.to).filter((to) => to !== body) : [];
      for (const to of [t.to, ...far]) {
        const known = out.some((o) => o.to === to && o.joint.type === t.joint.type && (t.joint.type === "ball" ? o.joint.point === t.joint.point : sameLine(o.joint, t.joint, LINE_TOLERANCE)));
        if (!known) out.push({ joint: t.joint, to });
      }
    }
    return out;
  };
  const { gears } = gearsOf(view);
  const [[frame]] = [...all].sort((a, b) => b[1].length - a[1].length);
  const turning = shafts({ view, gears, body: bodyOf, bodies: all, frame, ties });
  const wheelIn = (body: string): PartView | null => {
    const hub = (): PartView | null => {
      for (const { joint: j } of ties(body)) if (isHubJoint(view, j)) {
        const stub = [j.connection.a, j.connection.b].find((e) => connectorAt(view, e).gender === "M")!;
        if (bodyOf(stub.part) === body) return view.part(stub.part);
      }
      return null;
    };
    return all.get(body)!.find(isWheel) ?? hub();
  };
  // A wheel turns in the body it is joined to on its own line.
  const bearsWheel = (body: string): string | null => {
    if (wheelIn(body) && !turning.has(body)) return body;
    return ties(body).find(({ joint, to }) => {
      const wheel = turnsOnLine(joint) ? wheelIn(to) : null;
      return wheel !== null && fromLine(wheel.position, joint) < LINE_TOLERANCE;
    })?.to ?? null;
  };
  return { view, net, gears, meshes: meshesIn(view).meshes, body: bodyOf, bodies: all, frame, ties, joints, links, parts: (body) => all.get(body)!, shaftOf: (body) => turning.get(body) ?? null, wheelIn, bearsWheel };
}
