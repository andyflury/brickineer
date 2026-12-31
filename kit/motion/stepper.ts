// A knob wheel that the pin of a crank takes along by one knob a turn and leaves standing in between. The pin and the knobs are circles, so where the pin pushes a knob follows from the distance of the two shafts and from how far the pin stands from its own.
import { boreOf } from "@brickineer/engine/catalog/gears.ts";
import type { CatalogPart } from "@brickineer/engine/catalog/types.ts";
import { PLAIN } from "@brickineer/engine/checks/mechanism/kind.ts";
import type { Coupling, MotionKind, MoveOf } from "@brickineer/engine/checks/mechanism/kind.ts";
import { isPlainShaft, SCALE, turnsOnLine } from "@brickineer/engine/checks/mechanism/network.ts";
import { freedomsOf } from "@brickineer/engine/checks/mechanism/solver.ts";
import type { Finding } from "@brickineer/engine/checks/report.ts";
import { nameOf, oncePerView, refOf, sameLine } from "@brickineer/engine/checks/view.ts";
import type { Line, ModelView, PartView } from "@brickineer/engine/checks/view.ts";
import { worldPoint } from "@brickineer/engine/dsl/placement.ts";
import { LINE_TOLERANCE, worldConnector } from "@brickineer/engine/dsl/seat.ts";
import { across, cross, dot, length, mulVec, PARALLEL, scaleVec, STILL, subVec, transpose, ZERO } from "@brickineer/engine/math.ts";
import type { Mat3, Vec3 } from "@brickineer/engine/math.ts";
import { inStuds, unitLdu } from "@brickineer/engine/sketch/units.ts";
import { OVERRIDES } from "../parts/behaviour.ts";
import type { Knobs } from "../parts/behaviour.ts";
import { FACE_OVERLAP, NEAR_MISS, ROUNDING } from "./teeth.ts";

const TURN = 2 * Math.PI;
const DEGREES = 180 / Math.PI;
const PIN = 6; // LDU, the radius of a pin and of an axle
const HALF = 7; // LDU either side of their middle to which the knobs reach along the bore
const CLEARS = 17; // LDU from the wheel's axis from which on a pin passes its hub
const PRECISE = 0.05 / DEGREES; // of the crank, between two places at which the furthest push is looked for
const SLOPE = 1e-4; // radians of the crank either side of a place over which its speed is read
const TOLERANCE = 1; // LDU by which a knob may stand beyond where the pin leaves it
const FINE = 5; // degrees the wheel turns at most between two positions of a sweep

const knobsOf = (part: Pick<CatalogPart, "id">): Knobs | undefined => OVERRIDES[part.id]?.knobs;

// A pin's way past a knob wheel. The crank's angle is 0 where the pin stands nearest to the wheel, the wheel's is that of a knob from the line to the crank, each counted the way it turns; radians.
interface Way {
  takes: boolean; // whether each turn takes the wheel on by one knob
  rests: number; // where the pin leaves the knob it has pushed
  pushed(crank: number): number; // how far a turn has taken the wheel, from 0 to one knob
}

// `out`: of the knobs' middles from the wheel's axis; `shafts`: between the two; `arm`: of the pin from its own; LDU. Null where the pin touches no knob.
function wayOf({ at, reach }: Knobs, out: number, shafts: number, arm: number): Way | null {
  const step = TURN / at.length;
  const touch = reach - out + PIN;
  const from = (shafts ** 2 + arm ** 2 - (out + touch) ** 2) / (2 * shafts * arm);
  if (from >= 1) return null;
  const first = -Math.acos(Math.max(-1, from)); // where the pin comes as near as it can touch a knob
  // The angle of a knob that the pin pushes ahead of it.
  const pushes = (crank: number): number => {
    const [x, y] = [shafts - arm * Math.cos(crank), arm * Math.sin(crank)];
    const off = Math.hypot(x, y);
    return Math.atan2(y, x) + Math.acos(Math.max(-1, Math.min(1, (off ** 2 + out ** 2 - touch ** 2) / (2 * off * out))));
  };
  let [last, rests] = [first, -Infinity];
  for (let crank = first; crank <= -first; crank += PRECISE) if (pushes(crank) > rests) [last, rests] = [crank, pushes(crank)];
  return {
    takes: shafts - arm >= CLEARS && pushes(first) < rests - step, // the pin comes in behind the next knob
    rests,
    pushed: (crank) => (crank <= first ? 0 : crank >= last ? step : Math.max(0, Math.min(step, pushes(crank) - rests + step))),
  };
}

interface Pin {
  part: PartView;
  towards: Vec3; // from the crank's shaft, world as built
  arm: number; // LDU
}

// A knob wheel and a crank whose pin comes level with its knobs, both on the same body.
interface Pair {
  wheel: PartView;
  knobs: Knobs;
  out: number; // LDU, of the knobs' middles from the axis
  crank: PartView;
  ground: PartView;
  axis: Vec3; // of the wheel, world as built
  line: Vec3; // from the crank's shaft to the wheel's, square to the axis
  pins: Pin[];
}

function pairsOn(view: ModelView, wheel: PartView, knobs: Knobs): Pair[] {
  const { mid, axis } = worldConnector(wheel, boreOf(wheel.catalog.connectors)!);
  const middle = worldPoint(wheel, ZERO);
  const level = view.parts.flatMap((part) => (part === wheel ? [] : part.catalog.connectors.flatMap((c): { part: PartView; line: Line }[] => {
    if (c.gender !== "M" || (c.type !== "pin" && c.type !== "axle")) return [];
    const at = worldConnector(part, c);
    const along = Math.abs(dot(subVec(at.mid, middle), axis));
    return Math.abs(dot(at.axis, axis)) > PARALLEL && c.length / 2 + HALF - along >= FACE_OVERLAP ? [{ part, line: { point: at.mid, axis: at.axis } }] : [];
  })));
  if (level.every(({ line }) => sameLine(line, { point: mid, axis }, LINE_TOLERANCE))) return [];
  const { joints, body } = freedomsOf(view);
  // The shafts a body turns on, each with the body that bears it.
  const shaftsOf = (own: string): { line: Line; on: string }[] => joints.filter((j) => turnsOnLine(j) && Math.abs(dot(j.axis, axis)) > PARALLEL).flatMap((j) => (body(j.a) === own ? [{ line: j, on: body(j.b) }] : body(j.b) === own ? [{ line: j, on: body(j.a) }] : []));
  // The part that stands for a body: no pin or axle, which may turn in it.
  const solid = (own: string): PartView => view.parts.find((p) => body(p.id) === own && !isPlainShaft(p)) ?? view.part(own);
  const turning = body(wheel.id);
  const bearing = shaftsOf(turning).filter((s) => sameLine(s.line, { point: mid, axis }, LINE_TOLERANCE)).map((s) => s.on);
  return [...Map.groupBy(level, (x) => body(x.part.id))].flatMap(([own, ends]): Pair[] => {
    const shaft = own === turning ? undefined : shaftsOf(own).find((s) => bearing.includes(s.on) && !sameLine(s.line, { point: mid, axis }, LINE_TOLERANCE));
    if (!shaft) return [];
    const pins = ends.map(({ part, line }): Pin => {
      const off = across(subVec(line.point, shaft.line.point), axis);
      return { part, towards: off, arm: length(off) };
    }).filter((p, i, all) => p.arm > PIN && all.findIndex((q) => length(subVec(q.towards, p.towards)) <= LINE_TOLERANCE) === i);
    return pins.length === 0 ? [] : [{ wheel, knobs, out: length(knobs.at[0]), crank: solid(own), ground: solid(shaft.on), axis, line: across(subVec(mid, shaft.line.point), axis), pins }];
  });
}

const wrapped = (angle: number, round: number): number => angle - round * Math.round(angle / round);
const about = (axis: Vec3, from: Vec3, to: Vec3): number => Math.atan2(dot(cross(from, to), axis), dot(from, to));

// How the wheel stands to its crank.
interface Stepping {
  coupling: Coupling | null; // null where the wheel stands as no turn of the crank leaves it
  turn: number; // radians from there to the middle of where one does
}

// Turned one way the pin leaves the wheel short of the next knob's place, turned the other way as far beyond it. The wheel rests between the two where it is drawn, and its way lies between theirs in that share, so that the pin passes free of the knobs beside it.
function stepping({ wheel, knobs, crank, ground, axis, line }: Pair, pins: { pin: Pin; way: Way }[]): Stepping {
  const step = TURN / knobs.at.length;
  const knob = mulVec(wheel.rotation, knobs.at[0]);
  const back = scaleVec(line, -1);
  const seen = (by: Mat3, base: Mat3, v: Vec3): Vec3 => mulVec(transpose(base), mulVec(by, v));
  const cranksAt = (move: MoveOf): number[] => pins.map(({ pin }) => -about(axis, line, seen(move(crank.id).rotation, move(ground.id).rotation, pin.towards)));
  const wheelAt = (move: MoveOf): number => about(axis, back, seen(move(wheel.id).rotation, move(ground.id).rotation, knob));
  const built: MoveOf = () => STILL;
  const { rests } = pins[0].way;
  // The wheel's angle with the crank turned on to a place, and with it turned back to it.
  const onto = (cranks: number[]): number => cranks.reduce((sum, a, i) => sum + pins[i].way.pushed(a), rests - step);
  const backTo = (cranks: number[]): number => cranks.reduce((sum, a, i) => sum + step - pins[i].way.pushed(-a), step - rests);
  const drawn = cranksAt(built);
  const [low, free] = [onto(drawn), backTo(drawn) - onto(drawn)];
  const into = wrapped(wheelAt(built) - low - free / 2, step); // from the middle between the two
  const beyond = Math.abs(into) - free / 2;
  if (beyond * length(knobs.at[0]) > TOLERANCE + ROUNDING) return { coupling: null, turn: -into };
  const share = Math.max(0, Math.min(1, 0.5 + into / free));
  const angle = (cranks: number[]): number => (1 - share) * onto(cranks) + share * backTo(cranks);
  const speed = (cranks: number[]): number => (angle(cranks.map((a) => a + SLOPE)) - angle(cranks.map((a) => a - SLOPE))) / (2 * SLOPE);
  const fastest = Array.from({ length: 360 }, (_, k) => speed(drawn.map((a) => wrapped(a + k / DEGREES, TURN)))).reduce((most, v) => Math.max(most, v), 0);
  const from = wheelAt(built) - angle(drawn);
  return {
    turn: 0,
    coupling: {
      ...PLAIN, kind: "stepper", parts: [crank.id, wheel.id, ground.id], shafts: [crank.id, wheel.id], ground: ground.id, finer: FINE / fastest,
      gap: (move) => SCALE * wrapped(wheelAt(move) - from - angle(cranksAt(move)), step),
      terms: (move, even) => {
        const by = even ? (pins.length * step) / TURN : speed(cranksAt(move));
        const turn = scaleVec(mulVec(move(ground.id).rotation, axis), SCALE);
        return ([[wheel, 1], [crank, by], [ground, -1 - by]] as const).map(([{ id }, share]) => ({ part: id, at: ZERO, force: ZERO, moment: scaleVec(turn, share) }));
      },
    },
  };
}

// How far from the wheel's shaft a crank with such an arm belongs: a stud more than the arm. Null where the wheel then goes back to where it was.
function shaftsFor({ knobs, out }: Pair, arm: number): number | null {
  const shafts = arm + unitLdu();
  return wayOf(knobs, out, shafts, arm)?.takes ? shafts : null;
}

// A pin that comes near the knobs and takes none along.
function apartFinding(pair: Pair, { part, arm }: Pin, way: Way | null): Finding {
  const { wheel, line } = pair;
  const shafts = length(line);
  const why = way === null ? "misses the knobs" : shafts - arm < CLEARS ? "runs into the hub" : "only brushes the knobs";
  const right = shaftsFor(pair, arm);
  const least = 2 * unitLdu();
  return {
    severity: "warning", code: "stepper-apart",
    message: `the pin of ${nameOf(part)}, ${inStuds(arm)} from the shaft it goes round, ${why} of ${nameOf(wheel)}, whose shaft stands ${inStuds(shafts)} from that one: no turn takes the wheel along`,
    parts: [part, wheel].map(refOf),
    fix: `${right === null ? `Put the pin ${inStuds(least)} from its shaft and the two shafts ${inStuds(shaftsFor(pair, least)!)} apart` : `Put the two shafts ${inStuds(right)} apart`}, where each turn takes the wheel on by a quarter.`,
  };
}

// A wheel turned so that the pin would first meet the wrong side of a knob or none.
function turnedFinding({ wheel, pins }: Pair, turn: number): Finding {
  const by = Math.round(Math.abs(turn) * DEGREES);
  const other = Object.keys(OVERRIDES).find((id) => id !== wheel.part && knobsOf({ id }));
  return {
    severity: "warning", code: "stepper-apart",
    message: `knob wheel ${nameOf(wheel)} is drawn ${by} degrees from where the pin of ${nameOf(pins[0].part)} leaves it, so its steps are not followed`,
    parts: [wheel, pins[0].part].map(refOf),
    fix: `Turn it by ${by} degrees, so that a knob looks at the crank's shaft while the pin is away${by === 45 ? `, or take knob wheel ${other}, whose knobs stand there on the same axle` : ""}.`,
  };
}

interface Found {
  couplings: Coupling[];
  findings: Finding[];
}

// The steppers of a view and what misses being one.
const steppersIn = oncePerView((view): Found => {
  const out: Found = { couplings: [], findings: [] };
  for (const wheel of view.parts) {
    const knobs = knobsOf(wheel.catalog);
    for (const pair of knobs ? pairsOn(view, wheel, knobs) : []) {
      const shafts = length(pair.line);
      const ways = pair.pins.map((pin) => ({ pin, way: wayOf(pair.knobs, pair.out, shafts, pin.arm) }));
      const taking = ways.flatMap(({ pin, way }) => (way?.takes ? [{ pin, way }] : []));
      if (taking.length > 0) {
        const { coupling, turn } = stepping(pair, taking);
        if (coupling) out.couplings.push(coupling);
        else out.findings.push(turnedFinding(pair, turn));
        continue;
      }
      const near = ways.find(({ pin }) => shafts >= pin.arm && shafts - pin.arm <= pair.knobs.reach + PIN + NEAR_MISS + ROUNDING);
      if (near) out.findings.push(apartFinding(pair, near.pin, near.way));
    }
  }
  return out;
});

export const STEPPER: MotionKind = {
  name: "stepper",
  couplings: (view) => steppersIn(view).couplings,
  misfits: (view) => steppersIn(view).findings,
  says: (part) => (knobsOf(part) ? ["A pin on a crank steps it a quarter a turn: the pin 2 studs or more off the crank's shaft, the wheel's shaft 1 stud further, a knob facing the crank at rest. The check follows each step and what meets between two steps. It cannot say whether the wheel stops there or runs on: let friction hold it."] : []),
};
