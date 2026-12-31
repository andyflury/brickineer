// A driving ring and the changeover catch in its groove: which clutch gear its dogs turn, where it is held on its joiner, how a catch slides it along, where the three share room, and what the look-up tells of them.
import { loadCatalog, usable } from "@brickineer/engine/catalog/load.ts";
import type { CatalogPart } from "@brickineer/engine/catalog/types.ts";
import { PLAIN } from "@brickineer/engine/checks/mechanism/kind.ts";
import type { Coupling, JointFound, KindFact, MotionKind, Test, Zone } from "@brickineer/engine/checks/mechanism/kind.ts";
import { SCALE } from "@brickineer/engine/checks/mechanism/network.ts";
import { driverText, sidesOf } from "@brickineer/engine/checks/mechanism/sweep.ts";
import type { Motion } from "@brickineer/engine/checks/mechanism/sweep.ts";
import type { Finding } from "@brickineer/engine/checks/report.ts";
import { lineOf, nameOf, refOf } from "@brickineer/engine/checks/view.ts";
import type { ModelView, PartView } from "@brickineer/engine/checks/view.ts";
import { jointOf } from "@brickineer/engine/dsl/compat.ts";
import type { Connection } from "@brickineer/engine/dsl/model.ts";
import { worldPoint } from "@brickineer/engine/dsl/placement.ts";
import type { Placement } from "@brickineer/engine/dsl/placement.ts";
import { LINE_TOLERANCE, worldConnector } from "@brickineer/engine/dsl/seat.ts";
import { fact, sentence } from "@brickineer/engine/knowledge/load.ts";
import { across, addVec, dot, length, movePoint, mulVec, PARALLEL, polar, scaleVec, subVec, ZERO } from "@brickineer/engine/math.ts";
import type { Vec3 } from "@brickineer/engine/math.ts";
import { axisOf, endOf, num, point } from "@brickineer/engine/sketch/facts.ts";
import { toStuds, unitLdu } from "@brickineer/engine/sketch/units.ts";
import { ROUNDING } from "./teeth.ts";

export const ENGAGED = 3; // LDU a ring's dogs stand inside a clutch gear's before they turn it
const GROOVE_PLAY = 1; // LDU a catch's tip may stand off the sides and the inner rim of a ring's groove
const CATCH_END = 2; // LDU a catch's rounded end reaches past the point its tip is measured to
const DOGS_RADIUS = 17; // LDU round the axis of a clutch gear's dogs
const GROOVE_SIDE = 1.5; // LDU beyond either side of a driving ring's groove
const GROOVE_RIM = 1; // LDU beyond its two rims
const OPPOSED = 1e-9; // of the product of two speeds, below which one of them stands still

// A catch with several lobes slides the ring as it turns, a way that is not followed.
const turnsRing = ({ catalog }: PartView): boolean => (catalog.catch?.tips.length ?? 0) > 1;

// What a driving ring is coupled to: each clutch gear whose dogs its own stand in, no deeper than these are, and each tip of a catch that stands in its groove.
function ringCouplings(view: ModelView, ring: PartView): Coupling[] {
  const out: Coupling[] = [];
  const { dogs, groove } = ring.catalog.ring!;
  for (const g of view.parts) for (const other of g.catalog.clutch?.dogs ?? []) for (const own of dogs) {
    const [face, axis] = [worldPoint(ring, own.face), mulVec(ring.rotation, own.axis)];
    const d = subVec(face, worldPoint(g, other.face));
    const inside = dot(d, axis);
    if (dot(axis, mulVec(g.rotation, other.axis)) > -PARALLEL || length(across(d, axis)) > LINE_TOLERANCE || inside < ENGAGED - ROUNDING || inside > other.depth + ROUNDING) continue;
    out.push({ ...PLAIN, kind: "dogs", parts: [ring.id, g.id], shafts: [ring.id, g.id], alike: true, terms: (at) => {
      const turn = scaleVec(mulVec(at(ring.id).rotation, axis), SCALE);
      return [{ part: ring.id, at: ZERO, force: ZERO, moment: turn }, { part: g.id, at: ZERO, force: ZERO, moment: scaleVec(turn, -1) }];
    } });
  }
  const [middle, along] = [worldPoint(ring, groove.at), mulVec(ring.rotation, groove.axis)];
  for (const c of view.parts) for (const own of c.catalog.catch?.tips ?? []) {
    const tip = worldPoint(c, own);
    const [beside, radius] = polar(tip, middle, along);
    if (Math.abs(beside) > groove.width / 2 + GROOVE_PLAY || radius < groove.inner - GROOVE_PLAY || radius > groove.outer + CATCH_END) continue;
    out.push({ ...PLAIN, kind: "catch", parts: [c.id, ring.id], shafts: [], alike: true, leads: turnsRing(c), terms: (at) => {
      const x = mulVec(at(ring.id).rotation, along);
      const p = movePoint(at(c.id), tip);
      return [{ part: c.id, at: p, force: x, moment: ZERO }, { part: ring.id, at: p, force: scaleVec(x, -1), moment: ZERO }];
    } });
  }
  return out;
}

// A driving ring in the dogs of a clutch gear, no deeper than these are, and the tip of a changeover catch in the ring's groove.
function ringZones(view: ModelView, ring: PartView): [string, string, Zone[]][] {
  const { at, axis, inner, outer, width } = ring.catalog.ring!.groove;
  const [middle, along] = [worldPoint(ring, at), mulVec(ring.rotation, axis)];
  const groove: Test = (p) => {
    const [z, r] = polar(p, middle, along);
    return Math.abs(z) <= width / 2 + GROOVE_SIDE && r >= inner - GROOVE_RIM && r <= outer + GROOVE_RIM;
  };
  return view.parts.flatMap((p) => {
    const dogs = (p.catalog.clutch?.dogs ?? []).map((d): Zone => {
      const [face, out] = [worldPoint(p, d.face), mulVec(p.rotation, d.axis)];
      return [[p.id, (x) => {
        const [z, r] = polar(x, face, out);
        return z <= ROUNDING && z >= -d.depth - ROUNDING && r <= DOGS_RADIUS;
      }]];
    });
    const zones: Zone[] = [...(p.catalog.catch ? [[[ring.id, groove]] as Zone] : []), ...dogs];
    return zones.length > 0 ? [[ring.id, p.id, zones] as [string, string, Zone[]]] : [];
  });
}

// The gears a driving ring locks at the two ends of its slide, where a motor turns them in opposite directions.
function oppositeFindings(view: ModelView, { analysis: { mech }, drivers }: Motion): Finding[] {
  return mech.live.filter((x) => x.joint.detent).flatMap(({ joint: j }) => {
    const [way, ring, joiner] = view.part(j.b).catalog.ring ? [1, view.part(j.b), view.part(j.a)] : [-1, view.part(j.a), view.part(j.b)]; // the range is that of b
    const gears = j.range!.flatMap((by) => ringCouplings(view, { ...ring, position: addVec(ring.position, scaleVec(j.axis, way * by)) }).filter((c) => c.kind === "dogs").map((c) => view.part(c.parts[1])));
    if (gears.length !== 2) return [];
    return drivers.filter((d) => d.by === "motor" && d.fault === null).flatMap((d): Finding[] => {
      const v = mech.velocity(d.drive!.at, d.drive!.rate);
      const { stator } = sidesOf(mech, d);
      const [one, other] = gears.map((g) => dot(subVec(v[mech.bodyOf(g.id)].w, v[stator].w), j.axis));
      if (one * other >= -OPPOSED) return [];
      return [{
        severity: "warning", code: "opposite-gears",
        message: `the two gears that driving ring ${nameOf(ring)} locks turn the shaft of ${nameOf(joiner)} in opposite directions: while ${driverText(view, d)} runs one way, ${nameOf(gears[0])} turns it one way and ${nameOf(gears[1])} the other`,
        parts: [ring, ...gears].map(refOf), fix: "Mesh one pair of gears more or fewer on the way to one of the two, or leave it if one is a reverse gear.",
      }];
    });
  });
}

// A ring slides on its joiner between its outermost detents.
function ringJoint(view: ModelView, c: Connection): JointFound | null {
  const [pa, pb] = [view.part(c.a.part), view.part(c.b.part)];
  const ring = [pa, pb].find((p) => p.catalog.ring);
  if (!ring || view.jointOf(c) !== "spline") return null;
  // The range is that of b against a; the ring stands `from` along the axis from the joiner's middle.
  const [own, other] = ring === pa ? [-1, c.b] : [1, c.a];
  const from = own * dot(subVec(ring.position, worldConnector(view.part(other.part), view.connector(other)!).mid), lineOf(view, c).axis);
  const { detents } = ring.catalog.ring!;
  return { type: "prismatic", detent: true, range: [Math.min(...detents) - from, Math.max(...detents) - from], rangeOf: "the ring's last detent" };
}

// The usable parts a ring slides on, or the usable rings that slide on another part.
export function partnersOf(p: CatalogPart): string[] {
  const slidesOn = (o: CatalogPart): boolean => o.connectors.some((a) => p.connectors.some((b) => jointOf(a, b) === "spline"));
  return [...loadCatalog().values()].filter((o) => (o.ring === undefined) !== (p.ring === undefined) && usable(o) && slidesOn(o)).map((o) => o.id);
}

// How a driving ring, its joiner, a clutch gear and a changeover catch stand to each other, each told by the part's own measures, lengths in studs.
function ringFacts(p: CatalogPart, at: Placement): KindFact[] {
  const place = (v: Vec3): string => point(toStuds(worldPoint(at, v)));
  const studs = (ldu: number): string => num(ldu / unitLdu());
  const partners = partnersOf(p);
  const out: string[] = [];
  if (p.ring) {
    const { dogs, detents, groove: { at: middle, axis, inner, outer, width } } = p.ring;
    out.push(`slides on ${partners.length > 0 ? `joiner ${partners.join(", ")}` : "no joiner of the catalog"}, detents at ${detents.map(studs).join(", ")} from the joiner's middle; dogs on its end faces ${dogs.map((d) => place(d.face)).join(" and ")}; groove round ${axisOf(axis)} at ${place(middle)}, radius ${studs(inner)}..${studs(outer)}, ${studs(width)} wide`);
  } else if (partners.length > 0) out.push(`driving ring ${partners.join(", ")} slides on it`);
  const cavities = p.clutch?.dogs?.map(({ face, axis, depth }) => `at its ${endOf(p, axis)} end ${place(face)}, ${studs(depth)} deep`);
  if (cavities) out.push(`cavity for a driving ring's dogs ${cavities.join(", and ")}; they turn it from ${studs(ENGAGED)} inside`);
  const tips = p.catch?.tips.map(place);
  if (tips) out.push(tips.length === 1 ? `its tip ${tips[0]} rides in a driving ring's groove` : `its tips ${tips.join(", ")} ride in the grooves of the driving rings round it, each ring by the tip that points to it`);
  return out.map((text) => ({ name: "looked up", text }));
}

const ringsOf = (view: ModelView): PartView[] => view.parts.filter((p) => p.catalog.ring);

export const RING: MotionKind = {
  name: "driving ring",
  couplings: (view) => ringsOf(view).flatMap((ring) => ringCouplings(view, ring)),
  joint: ringJoint,
  zones: (view) => ringsOf(view).flatMap((ring) => ringZones(view, ring)),
  swept: oppositeFindings,
  lobes: (part) => (turnsRing(part) ? part.catalog.catch!.tips : []),
  facts: ringFacts,
  says: (part) => (part.ring || part.clutch?.dogs ? [sentence(fact("driving-ring-generations"), "en")] : []),
};
