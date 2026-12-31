// A pawl in the teeth of a gear: the gear goes on past it one way, and the other way the pawl holds it, or takes it along where a drive moves the pawl. Any part serves as one, so the designer says which does and which way the gear goes on.
import { boreOf } from "@brickineer/engine/catalog/gears.ts";
import type { CatalogPart } from "@brickineer/engine/catalog/types.ts";
import { facesBetween } from "@brickineer/engine/catalog/voxels.ts";
import { gramsOf } from "@brickineer/engine/checks/mass.ts";
import { PLAIN } from "@brickineer/engine/checks/mechanism/kind.ts";
import type { Coupling, Freedoms, MotionKind } from "@brickineer/engine/checks/mechanism/kind.ts";
import { turnsOnLine } from "@brickineer/engine/checks/mechanism/network.ts";
import type { MechanismJoint } from "@brickineer/engine/checks/mechanism/network.ts";
import { freedomsOf } from "@brickineer/engine/checks/mechanism/solver.ts";
import { against, driverText } from "@brickineer/engine/checks/mechanism/sweep.ts";
import type { Motion } from "@brickineer/engine/checks/mechanism/sweep.ts";
import type { Finding } from "@brickineer/engine/checks/report.ts";
import { nameOf, oncePerView, refOf, sameLine } from "@brickineer/engine/checks/view.ts";
import type { ModelView, PartView } from "@brickineer/engine/checks/view.ts";
import { worldPoint } from "@brickineer/engine/dsl/placement.ts";
import { LINE_TOLERANCE, worldConnector } from "@brickineer/engine/dsl/seat.ts";
import { reached } from "@brickineer/engine/graph.ts";
import { across, addVec, cross, dot, length, movePoint, mulVec, PARALLEL, scaleVec, subVec, transpose, unit, ZERO } from "@brickineer/engine/math.ts";
import type { Vec3 } from "@brickineer/engine/math.ts";
import { inStuds } from "@brickineer/engine/sketch/units.ts";
import { band, FACE_OVERLAP, gearsOf } from "./teeth.ts";
import type { Gear } from "./teeth.ts";

const PAWL = "pawl";
const PAWLS = ["3713", "32039"]; // everyday parts that official sets use as one, by the facts pawl-3713 and pawl-32039
const TIP = 2; // LDU off the gear's pitch circle up to which the tip of a pawl stands between its teeth; in official set files it is 1.6 at most
const LEANS = 1; // LDU that a pawl's end stands off its hinge along the gear's teeth, and as much towards its shaft or away from it, from which on they push it one way
const END = 10; // LDU from the tip of a pawl up to which a hole or an axle of it is the middle of its round end
const LEAVES = 0.02; // LDU per unit of a movement, from which on it takes the pawl's end out of the teeth

// Whether a pawl holds a part by its teeth: a gear with straight teeth all the way round, fast on its shaft.
const isWheel = ({ gear, connectors }: CatalogPart): boolean =>
  gear !== undefined && gear.teeth !== null && (gear.type === "spur" || gear.type === "double-bevel") && !gear.turnsOn && boreOf(connectors)?.type === "axle-hole";

// The point of a part nearest to a gear's shaft, of what lies beside the gear's teeth, world as built; null where nothing does.
function tipOf(pawl: PartView, { centre, line: { axis } }: Gear): { at: Vec3; far: number } | null {
  const back = transpose(pawl.rotation);
  const [own, middle] = [mulVec(back, axis), mulVec(back, subVec(centre, pawl.position))];
  const level = dot(middle, own);
  let best: { at: Vec3; far: number } | null = null;
  const off = (p: Vec3): Vec3 => {
    const d = subVec(p, middle);
    return subVec(d, scaleVec(own, dot(d, own)));
  };
  for (const face of facesBetween(pawl.catalog, own, level - FACE_OVERLAP, level + FACE_OVERLAP)) face.forEach((p, i) => {
    const [a, b] = [off(p), off(face[(i + 1) % face.length])];
    const way = subVec(b, a);
    const share = Math.max(0, Math.min(1, -dot(a, way) / (dot(way, way) || 1)));
    const far = length(addVec(a, scaleVec(way, share)));
    if (best === null || far < best.far) best = { at: worldPoint(pawl, addVec(p, scaleVec(subVec(face[(i + 1) % face.length], p), share))), far };
  });
  return best;
}

interface Held {
  pawl: PartView;
  wheel: Gear;
  tip: Vec3; // of the pawl, world as built
  free: Vec3; // the axis about which the wheel goes on turning right-handed, world as built
  on: string | null; // the part that the pawl hangs on, against which it keeps still
  doubt: Finding | null; // whether it can hold and let go as said
}

interface Missed {
  pawl: PartView;
  wheel: PartView;
  why: string; // after the names of the two
  fix: string;
}

interface Found {
  held: Held[];
  missed: Missed[];
}

// The only hinge of a pawl and the body that it hangs on there, also over an axle that turns there too; null where it has none, has others or hangs on the wheel's own shaft.
function hangsOn(view: ModelView, pawl: PartView, wheel: Gear, { joints, body }: Freedoms): { hinge: MechanismJoint; on: string } | null {
  const near = (b: string): MechanismJoint[] => joints.filter((j) => body(j.a) === b || body(j.b) === b);
  const own = body(pawl.id);
  const [hinge] = near(own);
  if (!hinge || sameLine(hinge, wheel.line, LINE_TOLERANCE)) return null;
  const turnsThere = (b: string): boolean => near(b).every((j) => turnsOnLine(j) && sameLine(j, hinge, LINE_TOLERANCE));
  if (!turnsThere(own)) return null;
  const on = reached([own], (b) => (turnsThere(b) ? near(b).map((j) => body(body(j.a) === b ? j.b : j.a)) : [])).slice(1);
  const grams = (b: string): number => gramsOf(view.parts.filter((p) => body(p.id) === b));
  return { hinge, on: on.reduce((x, y) => (grams(y) > grams(x) ? y : x)) };
}

// A pawl that the teeth push out where it is said to hold, by the side of its end on which its hinge lies, or that nothing lets out of them where the gear is to go on.
function doubtOf({ pawl, wheel, tip, free }: Pick<Held, "pawl" | "wheel" | "tip" | "free">, hinge: MechanismJoint | undefined, { speeds }: Freedoms): Finding | null {
  const { part, centre, line: { axis } } = wheel;
  const out = unit(across(subVec(tip, centre), axis));
  const finding = (code: string, message: string, fix: string): Finding => ({ severity: "warning", code, message: `${nameOf(pawl)} is said to ${message}`, parts: [pawl, part].map(refOf), fix });
  if (!hinge) {
    const gear = speeds(part.id, centre);
    return speeds(pawl.id, tip).some((v, m) => Math.abs(dot(subVec(v, gear[m]), out)) > LEAVES) ? null
      : finding("pawl-fast", `let ${nameOf(part)} turn on past it as its pawl, but no hinge lets it out of the teeth`, "Hang it on a lever that turns on one pin beside the gear.");
  }
  if (Math.abs(dot(hinge.axis, axis)) < PARALLEL) return null;
  // The teeth push a round end through its middle.
  const off = (p: Vec3): number => length(across(subVec(p, tip), axis));
  const [middle = tip] = pawl.catalog.connectors.map((c) => worldConnector(pawl, c)).filter((c) => Math.abs(dot(c.axis, axis)) > PARALLEL && off(c.mid) <= END).map((c) => c.mid).sort((x, y) => off(x) - off(y));
  const arm = subVec(middle, hinge.point);
  const [along, outwards] = [dot(arm, cross(free, out)), dot(arm, out)];
  return Math.min(Math.abs(along), Math.abs(outwards)) <= LEANS || along * outwards < 0 ? null
    : finding("pawl-way", `hold ${nameOf(part)} as its pawl, but the teeth push it out that way and catch it the other way`, "Give the opposite side as `free`, or hang the pawl the other way round.");
}

// The pawls of a view, and those that miss their gear.
const pawlsIn = oncePerView((view): Found => {
  const out: Found = { held: [], missed: [] };
  for (const pawl of view.parts) {
    const { works } = pawl;
    if (works?.as !== PAWL || pawl.id !== pawl.record) continue;
    const part = view.part(works.on);
    const miss = (why: string, fix: string): void => void out.missed.push({ pawl, wheel: part, why, fix });
    const [wheel] = isWheel(part.catalog) ? gearsOf({ parts: [part] }).gears : [];
    if (!wheel) {
      miss("that is no spur or double bevel gear fast on its shaft", "Name such a gear, on an axle, as `on`, and let the pawl's end stand in its teeth.");
      continue;
    }
    const free = mulVec(pawl.rotation, works.free);
    if (Math.abs(dot(free, wheel.line.axis)) < PARALLEL) {
      miss("that turns about another axis than `free` gives", "Give as `free` the side along the gear's shaft from which it is seen to turn on counter-clockwise.");
      continue;
    }
    const tip = tipOf(pawl, wheel);
    if (!tip) {
      miss("the two stand beside each other along its shaft", "Move the pawl along the shaft until its end stands in the plane of the gear.");
      continue;
    }
    const over = tip.far - wheel.radius;
    if (Math.abs(over) > TIP) {
      miss(`its end stands ${inStuds(Math.abs(over))} ${over > 0 ? "outside" : "inside"} the pitch circle of the teeth`, `Move its end ${over > 0 ? "nearer to" : "further from"} the gear's shaft, to ${inStuds(wheel.radius)} from it.`);
      continue;
    }
    const held = { pawl, wheel, tip: tip.at, free };
    const hung = hangsOn(view, pawl, wheel, freedomsOf(view));
    out.held.push({ ...held, on: hung?.on ?? null, doubt: doubtOf(held, hung?.hinge, freedomsOf(view)) });
  }
  return out;
});

// Where the tip stands, the gear's teeth never move against the way they go on as the tip sees them.
function coupling({ pawl, wheel, tip, free }: Held): Coupling {
  const [own, gear] = [pawl.id, wheel.part.id];
  return {
    ...PLAIN, kind: "ratchet", parts: [own, gear], shafts: [own, gear], ground: own, oneWay: true, tooth: 360 / wheel.teeth,
    terms: (move) => {
      const at = movePoint(move(own), tip);
      const along = unit(cross(mulVec(move(gear).rotation, free), subVec(at, movePoint(move(gear), wheel.centre))));
      return [{ part: gear, at, force: along, moment: ZERO }, { part: own, at, force: scaleVec(along, -1), moment: ZERO }];
    },
  };
}

const offFinding = ({ pawl, wheel, why, fix }: Missed): Finding => ({
  severity: "error", code: "pawl-off", message: `${nameOf(pawl)} is to hold ${nameOf(wheel)} as its pawl, but ${why}`, parts: [pawl, wheel].map(refOf), fix,
});

// The pawls whose gear a drive turns against them by a tooth or more, where that gear's pawls neither end a way of any drive nor take it along.
const idleFindings = (view: ModelView, { analysis: { mech }, drivers }: Motion): Finding[] => pawlsIn(view).held.flatMap(({ pawl, wheel: { part, teeth } }): Finding[] => {
  const [own, gear] = [pawl.id, part.id].map((id) => mech.bodyOf(id));
  const runs = drivers.flatMap((d) => d.runs.map((run) => ({ d, run })));
  if (runs.some(({ run: { ends, steps } }) => ends.some((e) => e?.kind === "held" && e.parts.includes(part.id)) || steps.some((s) => s.shafts.some((x) => x.parts.includes(part.id))))) return [];
  const tooth = 1 + 2 * Math.cos((2 * Math.PI) / teeth); // the trace of a turn by one
  const turning = runs.find(({ run }) => run.states.some(({ moves }) => {
    const { rotation: r } = against(moves[own], moves[gear]);
    return r[0] + r[4] + r[8] <= tooth;
  }));
  return turning ? [{
    severity: "warning", code: "pawl-idle", message: `${nameOf(pawl)} is said to hold ${nameOf(part)} as its pawl, but ${driverText(view, turning.d)} turns that gear and the pawl never holds it`,
    parts: [pawl, part].map(refOf), fix: "Hold what the pawl hangs on by a second pin, so that it does not give way.",
  }] : [];
});

// How a pawl is stated, and what the check says of it, after how the looked-up part takes part in it.
const stated = (lead: string): string =>
  `${lead} \`works: { as: "${PAWL}", on: gear, free: "+z" }\`: the gear turns only counter-clockwise seen from there. The check follows the steps and the way its lever holds. It cannot say what load, nor that it falls in: use a spring or its weight.`;

export const RATCHET: MotionKind = {
  name: "ratchet",
  roles: { [PAWL]: { does: "in the teeth of a gear, which turns on past it one way alone", free: "turn" } },
  couplings: (view) => pawlsIn(view).held.map(coupling),
  still: (view) => pawlsIn(view).held.flatMap(({ pawl, on }): [string, string][] => (on === null ? [] : [[pawl.id, on]])),
  zones: (view, _, teeth) => (teeth ? pawlsIn(view).held : []).map(({ pawl, wheel }) => [pawl.id, wheel.part.id, [[[wheel.part.id, band(wheel, wheel.half)]]]]),
  misfits: (view) => pawlsIn(view).missed.map(offFinding),
  doubts: (view) => pawlsIn(view).held.flatMap(({ doubt }) => doubt ?? []),
  swept: idleFindings,
  says: (part) => (isWheel(part) ? [stated("A pawl in its teeth holds it one way, as on a winch: state on it")] : PAWLS.includes(part.id) ? [stated("As a winch's pawl, its end in a gear's teeth: state on it")] : []),
};
