// The way of a tread's bars round wheels, in one plane and any unit: the convex line round their circles, counter-clockwise, and bars along it that close.
import type { Vec2 } from "./holes.ts";

export interface Round {
  at: Vec2;
  radius: number; // of the bars round the wheel
  teeth: number; // 0 for a wheel without notches
}

export interface Way {
  wheels: Round[]; // those it was laid round
  length: number;
  pitches: number; // links that close it, no whole number: a straight run and the arc of a wheel by their length, the arc of a sprocket by the teeth it turns through
  inside: number[]; // how far each wheel stands inside it, 0 where it touches
  arcs: { wheel: number; from: number; to: number; start: number }[]; // from, to: directions of the outward normal, radians; start: where on the way
}

const TURN = 2 * Math.PI;
const SAME = 1e-9; // radians between two directions, or lengths between two wheels, that count as one

// An angle from 0 up to a whole turn, or up to `period`.
export const wrap = (angle: number, period = TURN): number => ((angle % period) + period) % period;

// How far a wheel reaches in a direction.
const reach = ({ at, radius }: Round, u: number): number => at[0] * Math.cos(u) + at[1] * Math.sin(u) + radius;
const rim = ({ at, radius }: Round, u: number): Vec2 => [at[0] + radius * Math.cos(u), at[1] + radius * Math.sin(u)];
const gap = (p: Vec2, q: Vec2): number => Math.hypot(q[0] - p[0], q[1] - p[1]);

// The way round wheels. In each direction the wheel that reaches furthest is outermost; two wheels change places where they reach as far.
export function wayRound(wheels: Round[], pitch: number): Way {
  const cuts = [0];
  for (const a of wheels) for (const b of wheels) {
    const d = gap(a.at, b.at);
    if (d <= Math.abs(a.radius - b.radius) + SAME) continue;
    const [along, off] = [Math.atan2(b.at[1] - a.at[1], b.at[0] - a.at[0]), Math.acos((a.radius - b.radius) / d)];
    cuts.push(wrap(along + off), wrap(along - off));
  }
  cuts.sort((a, b) => a - b);
  const arcs: Way["arcs"] = [];
  for (const [k, from] of cuts.entries()) {
    const to = cuts[k + 1] ?? cuts[0] + TURN;
    if (to - from < SAME) continue;
    const far = wheels.map((w) => reach(w, (from + to) / 2));
    const wheel = far.findIndex((v) => v > Math.max(...far) - SAME);
    const last = arcs.at(-1);
    if (last?.wheel === wheel) last.to = to;
    else arcs.push({ wheel, from, to, start: 0 });
  }
  if (arcs.length > 1 && arcs[0].wheel === arcs.at(-1)!.wheel) arcs[0].from = arcs.pop()!.from - TURN;

  let [length, pitches] = [0, 0];
  for (const [k, arc] of arcs.entries()) {
    const [w, next] = [wheels[arc.wheel], arcs[(k + 1) % arcs.length]];
    const [turn, run] = [arc.to - arc.from, gap(rim(w, arc.to), rim(wheels[next.wheel], next.from))];
    arc.start = length;
    length += turn * w.radius + run;
    pitches += (w.teeth > 0 ? (turn * w.teeth) / TURN : (turn * w.radius) / pitch) + run / pitch;
  }
  // Within an arc a wheel is nearest to the way at one of its ends, or where the line between the two middles points.
  const inside = wheels.map((w) => Math.min(...arcs.flatMap(({ wheel, from, to }) => {
    const outer = wheels[wheel];
    const nearest = from + wrap(Math.atan2(w.at[1] - outer.at[1], w.at[0] - outer.at[0]) - from);
    return [from, to, ...(nearest < to ? [nearest] : [])].map((u) => reach(outer, u) - reach(w, u));
  })));
  return { wheels, length, pitches, inside: inside.map((v) => (v < SAME ? 0 : v)), arcs };
}

// The middle between two numbers at which `below` changes from true to false.
const halve = (from: number, to: number, below: (x: number) => boolean): number => {
  let [low, high] = [from, to];
  for (let k = 0; k < 50; k += 1) {
    const middle = (low + high) / 2;
    if (below(middle)) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
};

// The wheels with one of them moved along its line from another to where `count` links close round them without slack; null where they are too many or too few wherever it stands.
export function closedBy(wheels: Round[], still: number, moved: number, pitch: number, count: number): Round[] | null {
  const [from, to] = [wheels[still].at, wheels[moved].at];
  const own = gap(from, to);
  const at = (d: number): Round[] => wheels.map((w, i) => (i === moved ? { ...w, at: [0, 1].map((k) => from[k] + ((to[k] - from[k]) * d) / own) as Vec2 } : w));
  const short = (d: number): boolean => wayRound(at(d), pitch).pitches < count;
  if (!short(0)) return null;
  let far = own;
  while (short(far)) far += own;
  return at(halve(0, far, short));
}

// `count` bars along a way from `start` on that close. Two bars stand a pitch apart on a sprocket; off it they stand further or nearer by `give`, the same for all, and by their share off it where they stand on both.
export function barsAlong(way: Way, pitch: number, start: number, count: number): { bars: Vec2[]; give: number } {
  const pieces = way.arcs.flatMap(({ wheel, from, to, start: at }, k) => {
    const [w, next] = [way.wheels[wheel], way.arcs[(k + 1) % way.arcs.length]];
    const turned = at + (to - from) * w.radius;
    const run = (k + 1 < way.arcs.length ? next.start : way.length) - turned;
    const [p, q] = [rim(w, to), rim(way.wheels[next.wheel], next.from)];
    return [
      { start: at, free: w.teeth === 0, at: (s: number): Vec2 => rim(w, from + s / w.radius) },
      ...(run > SAME ? [{ start: turned, free: true, at: (s: number): Vec2 => [p[0] + ((q[0] - p[0]) * s) / run, p[1] + ((q[1] - p[1]) * s) / run] }] : []),
    ];
  });
  // How much of the way lies off the sprockets up to each piece, and in all.
  const off = [0];
  for (const [k, p] of pieces.entries()) off.push(off[k] + (p.free ? (pieces[k + 1]?.start ?? way.length) - p.start : 0));
  // The point `s` along the way, and how much of it up to there lies off the sprockets, both over any number of rounds.
  const pointAt = (s: number): { p: Vec2; free: number } => {
    const [round, rest] = [Math.floor(s / way.length), wrap(s, way.length)];
    const k = Math.max(0, pieces.findLastIndex((p) => p.start <= rest));
    const into = rest - pieces[k].start;
    return { p: pieces[k].at(into), free: round * off.at(-1)! + off[k] + (pieces[k].free ? into : 0) };
  };
  const next = (s: number, give: number): number => {
    const here = pointAt(s);
    return halve(s + 0.6 * pitch, s + 1.9 * pitch, (m) => {
      const there = pointAt(m);
      return gap(here.p, there.p) < pitch + (give * (there.free - here.free)) / (m - s);
    });
  };
  const walk = (give: number): number[] => {
    const out = [start];
    for (let k = 0; k < count; k += 1) out.push(next(out[k], give));
    return out;
  };
  const give = halve(-pitch / 8, pitch / 8, (g) => walk(g)[count] < start + way.length);
  return { bars: walk(give).slice(0, count).map((s) => pointAt(s).p), give };
}
