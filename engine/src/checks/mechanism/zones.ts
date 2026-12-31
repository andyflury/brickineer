// Where two parts may share space: at their joints, where a kind of motion says so, in the notches of a tread's sprocket and round a shock absorber's eye. Every zone is fixed to the part it belongs to and moves with it.
import { radiiOf } from "../../catalog/connectors.ts";
import { getPart } from "../../catalog/load.ts";
import { ruleOf } from "../../dsl/compat.ts";
import { worldConnector } from "../../dsl/seat.ts";
import { kit } from "../../kit.ts";
import { length, mulVec, polar, STILL, subVec, transpose } from "../../math.ts";
import type { RigidMove, Vec3 } from "../../math.ts";
import { treadLoops } from "../treads.ts";
import { oncePerView } from "../view.ts";
import type { ModelView, PartView } from "../view.ts";
import type { Test, Zone } from "./kind.ts";
import { networkOf } from "./network.ts";

const CONNECTION_MARGIN = 1; // LDU beyond either end of a hole and round what stands in it

// Which world points of a pair of parts count, given how far each part has moved from its built place.
export type Keep = (a: PartView, b: PartView, moveA: RigidMove, moveB: RigidMove) => (p: Vec3) => boolean;

const ball = (at: Vec3, radius: number): Test => (p) => length(subVec(p, at)) <= radius;

const cylinder = (at: Vec3, axis: Vec3, half: number, radius: number): Test => (p) => {
  const [along, off] = polar(p, at, axis);
  return Math.abs(along) <= half && off <= radius;
};

type Zones = Map<string, Zone[]>; // by pair

// The key of a pair of parts, whichever is named first.
export const pairKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);

function put(zones: Zones, a: string, b: string, list: Zone[]): void {
  const key = pairKey(a, b);
  zones.set(key, [...(zones.get(key) ?? []), ...list]);
}

const widest = (secs: string): number => Math.max(0, ...radiiOf(secs));

// A ball round the middle of a mate whose rule gives it a room; at any other the hole over its length, as wide as the narrower of the two ends and a collar at least. Beyond the hole, past the bottom of a blind one too, both parts are solid.
function mateZones(view: ModelView, zones: Zones): void {
  for (const c of view.connections) {
    if (c.relation !== "mate") continue;
    const ends = [c.a, c.b].map((e) => ({ id: e.part, w: worldConnector(view.part(e.part), view.connector(e)!) }));
    const [a, b] = ends.map((e) => e.w.c);
    const room = ruleOf(a, b)?.room;
    if (room !== undefined) {
      put(zones, c.a.part, c.b.part, ends.map(({ id, w }): Zone => [[id, ball(w.mid, room)]]));
      continue;
    }
    const { id, w } = ends.find((e) => e.w.c.gender === "F")!;
    const radius = Math.max(kit().shafts.collar, Math.min(widest(a.secs), widest(b.secs))) + CONNECTION_MARGIN;
    put(zones, c.a.part, c.b.part, [[[id, cylinder(w.mid, w.axis, w.c.length / 2 + CONNECTION_MARGIN, radius)]]]);
  }
}

// The coil of a shock absorber is drawn stiff on one of its halves. Pressed together it stands round the eye of the other, and what is joined there never meets it.
function eyeZones(view: ModelView, zones: Zones): void {
  for (const c of view.mated()) for (const [eye, other] of [[c.a, c.b], [c.b, c.a]]) {
    const half = view.part(eye.part);
    if (getPart(half.part).joint?.kind !== "spring" || view.part(other.part).record === half.record) continue;
    const middle = worldConnector(half, view.connector(eye)!).mid;
    for (const twin of view.parts) if (twin.record === half.record && twin !== half) put(zones, twin.id, other.part, [[[other.part, ball(middle, kit().spring.eye)]]]);
  }
}

// Every notch of a sprocket, empty or not, against every link of the tread on it: a bar that enters or leaves the sprocket passes the mouths of its notches.
function notchZones(view: ModelView, zones: Zones): void {
  for (const { kind, links, sprockets } of treadLoops(view)) if (kind === "tread") for (const s of sprockets) {
    const notches = s.catalog.connectors.filter((c) => c.type === "notch").map((c): Zone => {
      const { mid, axis } = worldConnector(s, c);
      return [[s.id, cylinder(mid, axis, c.length / 2 + CONNECTION_MARGIN, kit().shafts.collar + CONNECTION_MARGIN)]];
    });
    for (const l of links) put(zones, s.id, l.id, notches);
  }
}

function keepOutside(zones: Zones): Keep {
  const back = ({ rotation, shift }: RigidMove): ((p: Vec3) => Vec3) => {
    const r = transpose(rotation);
    return (p) => mulVec(r, subVec(p, shift));
  };
  return (a, b, moveA, moveB) => {
    if (a.record === b.record) return () => false; // the bodies of one part never collide
    const list = zones.get(pairKey(a.id, b.id));
    if (!list) return () => true;
    const [builtA, builtB] = [back(moveA), back(moveB)];
    return (p) => {
      const [onA, onB] = [builtA(p), builtB(p)];
      return !list.some((zone) => zone.every(([id, test]) => test(id === a.id ? onA : onB)));
    };
  };
}

// The zones of a view, `teeth`: with those a kind of motion gives to teeth.
function keepOf(view: ModelView, teeth: boolean): Keep {
  const zones: Zones = new Map();
  mateZones(view, zones);
  eyeZones(view, zones);
  notchZones(view, zones);
  for (const k of kit().motion) for (const [a, b, list] of k.zones?.(view, (slides) => networkOf(view, slides), teeth) ?? []) put(zones, a, b, list);
  return keepOutside(zones);
}

// The zones of a view with all its teeth, made once.
export const zonesOf = oncePerView((view): Keep => keepOf(view, true));

// The zones of the drawn pose, with its teeth or without them.
export function builtZones(view: ModelView, { teeth } = { teeth: true }): (a: PartView, b: PartView) => (p: Vec3) => boolean {
  const keep = teeth ? zonesOf(view) : keepOf(view, false);
  return (a, b) => keep(a, b, STILL, STILL);
}
