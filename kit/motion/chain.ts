// A chain or a tread round its sprockets: two that follow each other on a loop turn as the run between them moves. How a loop runs round its wheels is in `engine/src/checks/treads.ts`.
import { boreOf } from "@brickineer/engine/catalog/gears.ts";
import { PLAIN } from "@brickineer/engine/checks/mechanism/kind.ts";
import type { Coupling, MotionKind, Wheel } from "@brickineer/engine/checks/mechanism/kind.ts";
import { treadLoops } from "@brickineer/engine/checks/treads.ts";
import { refOf } from "@brickineer/engine/checks/view.ts";
import type { ModelView, PartView } from "@brickineer/engine/checks/view.ts";
import { worldConnector } from "@brickineer/engine/dsl/seat.ts";
import { across, addVec, cross, length, movePoint, mulVec, scaleVec, subVec, unit, ZERO } from "@brickineer/engine/math.ts";


// A sprocket as it turns: its teeth stand one pitch of the chain apart.
function sprocketOf(p: PartView, pitch: number): Wheel {
  const w = worldConnector(p, boreOf(p.catalog.connectors)!);
  return { part: p, line: { point: w.mid, axis: w.axis }, centre: w.mid, radius: (p.catalog.sprocket!.teeth * pitch) / (2 * Math.PI) };
}

// The sprockets of each loop, one after the other in pairs.
const pairsOf = (view: ModelView): [a: Wheel, b: Wheel][] => treadLoops(view).flatMap(({ sprockets, links }) => {
  const wheels = sprockets.map((s) => sprocketOf(s, links[0].catalog.tread!.pitchLdu));
  return wheels.slice(1).map((b, i): [Wheel, Wheel] => [wheels[i], b]);
});

// Two wheels that one loop goes round share the speed of the straight run between them.
export const sharedRun = (a: Wheel, b: Wheel): Coupling["terms"] => (at) => {
  const [ma, mb] = [at(a.part.id), at(b.part.id)];
  const [ca, cb] = [movePoint(ma, a.centre), movePoint(mb, b.centre)];
  const x = mulVec(ma.rotation, a.line.axis);
  const off = across(subVec(cb, ca), x);
  const u = unit(off);
  const w = cross(x, u);
  const s = (a.radius - b.radius) / length(off);
  const k = Math.sqrt(Math.max(0, 1 - s * s));
  const normal = addVec(scaleVec(u, s), scaleVec(w, k)); // of the run, from either centre to where it touches
  const run = addVec(scaleVec(u, k), scaleVec(w, -s));
  return [{ part: a.part.id, at: addVec(ca, scaleVec(normal, a.radius)), force: run, moment: ZERO }, { part: b.part.id, at: addVec(cb, scaleVec(normal, b.radius)), force: scaleVec(run, -1), moment: ZERO }];
};

export const CHAIN_MOTION: MotionKind = {
  name: "chain",
  couplings: (view) => pairsOf(view).map(([a, b]) => ({ ...PLAIN, kind: "chain", parts: [a.part.id, b.part.id], shafts: [a.part.id, b.part.id], terms: sharedRun(a, b) })),
  reports: (view) => pairsOf(view).map(([a, b]) => {
    const [one, other] = [a, b].map(({ part }) => ({ ...refOf(part), connector: boreOf(part.catalog.connectors)!.name }));
    return { kind: "tread", gears: [one, other], teeth: [a.part.catalog.sprocket!.teeth, b.part.catalog.sprocket!.teeth], distance: length(subVec(b.centre, a.centre)) };
  }),
  entry: ({ sprocket, gear, connectors }) => (sprocket && !gear ? [{ name: "teeth", kind: "sprocket", count: sprocket.teeth, text: `${sprocket.teeth} teeth` }] : gear && connectors.some((c) => c.type === "notch") ? [{ name: "trait", text: "takes chain" }] : []),
};
