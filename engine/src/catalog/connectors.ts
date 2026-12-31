// Converts resolved snaps into catalog connectors: type, base point, midpoint, axis and length in part coordinates.
import { round } from "../geometry/holes.ts";
import { dot, pointAlong, polar } from "../math.ts";
import type { Vec3 } from "../math.ts";
import type { Section, Snap } from "./snap.ts";

// The types a catalog snapshot of the library or a proposal may name. Never add one: an installation refuses a snapshot with a type it does not know.
export const SNAPSHOT_CONNECTOR_TYPES = [
  "stud", "anti-stud", "pin", "pin-hole", "axle", "axle-hole", "bar", "bar-hole",
  "clip", "notch", "finger", "ball", "socket", "generic", "other-cyl",
] as const;
// The others are the app's own: classify gives them, and the kit adds them.
export const CONNECTOR_TYPES = [...SNAPSHOT_CONNECTOR_TYPES, "towball", "towball-socket", "cv-ball", "cv-cup", "spindle"] as const;
export type ConnectorType = (typeof CONNECTOR_TYPES)[number];

export interface Connector {
  type: ConnectorType;
  base: Vec3; // seat point: hole mouth, or the point of a male end that sits at the mouth when fully inserted
  mid: Vec3; // midpoint of the physical cylinder
  axis: Vec3; // unit vector pointing into a hole, or towards a male tip
  ref: Vec3; // unit vector perpendicular to axis; fixes roll, and an axle's cross arms run along it
  length: number;
  gender: "M" | "F";
  through: boolean; // open at both ends, so a male end can enter from either side
  secs: string;
  group: string | null;
  source: string; // the file whose snap data it comes from, "override", or "derived:" and the LDraw primitive it is derived from
  body?: number; // index into the part's bodies
}

// The radii of the sections in a connector's `secs`, which gives each as its shape, radius and length.
export const radiiOf = (secs: string): number[] => [...secs.matchAll(/[A-Z_]+ ([\d.]+) /g)].map((m) => Number(m[1]));

export const roundVec = (v: Vec3): Vec3 => [round(v[0]), round(v[1]), round(v[2])];

const EXACT_STEP = 7.5; // degrees
const EXACT_SNAP = 0.01; // degrees

// A unit direction rounded to 0.001, except that one in a coordinate plane within EXACT_SNAP of a multiple of EXACT_STEP is that exact angle, to 15 significant figures.
export function direction(v: Vec3): Vec3 {
  const r = roundVec(v);
  const free = [0, 1, 2].filter((i) => r[i] !== 0);
  if (free.length !== 2) return r;
  const [i, j] = free;
  const degrees = (Math.atan2(v[j], v[i]) * 180) / Math.PI;
  const exact = Math.round(degrees / EXACT_STEP) * EXACT_STEP;
  if (Math.abs(degrees - exact) > EXACT_SNAP) return r;
  const out: Vec3 = [0, 0, 0];
  out[i] = Number(Math.cos((exact * Math.PI) / 180).toPrecision(15));
  out[j] = Number(Math.sin((exact * Math.PI) / 180).toPrecision(15));
  return out;
}

function classifyCyl(s: Snap): ConnectorType {
  const shapes = new Set(s.secs.map((x) => x.shape));
  const total = s.secs.reduce((a, x) => a + x.length, 0);
  const maxR = Math.max(...s.secs.map((x) => x.radius));
  const male = s.gender === "M";
  if (s.group) return "other-cyl";
  if (shapes.has("A")) return male ? "axle" : "axle-hole";
  if (maxR <= 4.5) return male ? "bar" : "bar-hole";
  if (maxR > 8.5) return "other-cyl";
  if (shapes.has("S")) return male ? "other-cyl" : "anti-stud";
  if (!s.secs.some((x) => Math.abs(x.radius - 6) < 0.3)) return "other-cyl";
  if (male) return total <= 8 ? "stud" : "pin";
  // Open both ends, or a counterbored mouth, is a pin hole; a blind plain bore is a stud receiver.
  const counterbored = s.secs.some((x) => Math.abs(x.radius - 8) < 0.3);
  return s.caps === "none" || counterbored ? "pin-hole" : "anti-stud";
}

const TOWBALL = "sph 8"; // LDCad's bounding shape of a towball and its socket

function classify(s: Snap): ConnectorType {
  if (s.kind === "cyl") return classifyCyl(s);
  if (s.kind === "clip") return "clip";
  if (s.kind === "finger") return "finger";
  if (s.kind === "sphere" || s.group === "techBallJnt") return s.gender === "M" ? "ball" : "socket";
  if (s.group === null && s.bounding === TOWBALL) return s.gender === "M" ? "towball" : "towball-socket";
  return "generic";
}

const flipped = (v: Vec3): Vec3 => [-v[0], -v[1], -v[2]];

interface Frame {
  from: Vec3; // start of the cylinder
  axis: Vec3; // towards the far end of the section list
  ref: Vec3;
  secs: Section[];
}

function connector(s: Snap, type: ConnectorType, base: Vec3, mid: Vec3, axis: Vec3, ref: Vec3, length: number, secs: Section[]): Connector {
  return {
    type,
    base: roundVec(base),
    mid: roundVec(mid),
    axis: direction(axis),
    ref: direction(ref),
    length: round(length),
    gender: s.gender,
    through: s.caps.toLowerCase() === "none",
    secs: secs.map((x) => `${x.shape} ${round(x.radius)} ${round(x.length)}`).join(" "),
    group: s.group,
    source: s.source,
  };
}

// The cylinder's start, direction and section order, so that a closed end comes last on a hole and first on a male end.
// Open-ended cylinders point along the positive direction of their first non-zero axis component.
function frame(s: Snap): Frame {
  const axis: Vec3 = [-s.ori[1], -s.ori[4], -s.ori[7]];
  const ref: Vec3 = [s.ori[0], s.ori[3], s.ori[6]];
  const length = s.kind === "cyl" ? s.secs.reduce((a, x) => a + x.length, 0) : (s.length ?? 0);
  const from = s.center ? pointAlong(s.pos, -length / 2, axis) : s.pos;
  const caps = s.caps.toLowerCase();
  const reversedCaps = s.kind === "cyl" && (s.gender === "F" ? caps === "a" : caps === "b");
  const firstNonZero = roundVec(axis).find((a) => a !== 0) ?? 1;
  const reverse = reversedCaps || (s.kind === "cyl" && caps === "none" && firstNonZero < 0);
  if (!reverse) return { from, axis, ref, secs: s.secs };
  return { from: pointAlong(from, length, axis), axis: flipped(axis), ref, secs: [...s.secs].reverse() };
}

type SegmentClass = "axle" | "collar" | "round";
const classOf = (x: Section): SegmentClass => (x.shape === "A" ? "axle" : x.radius >= 7.5 ? "collar" : "round");

// Consecutive sections of one class, with their start offset along the cylinder.
function segments(secs: Section[]): { cls: SegmentClass; secs: Section[]; start: number; length: number }[] {
  const out: { cls: SegmentClass; secs: Section[]; start: number; length: number }[] = [];
  let at = 0;
  for (const sec of secs) {
    const last = out[out.length - 1];
    if (last && last.cls === classOf(sec)) {
      last.secs.push(sec);
      last.length += sec.length;
    } else out.push({ cls: classOf(sec), secs: [sec], start: at, length: sec.length });
    at += sec.length;
  }
  return out;
}

// A male end's seat lies a whole number of 20 LDU modules behind its tip.
const seatDepth = (length: number): number => Math.ceil((length - 1e-3) / 20) * 20;

const MIN_SEGMENT = 6;

// Splits a male cylinder at collars and at round-to-axle changes, so each usable end is its own connector pointing outwards.
function maleEnds(s: Snap, f: Frame): Connector[] {
  const out: Connector[] = [];
  for (const seg of segments(f.secs)) {
    if (seg.cls === "collar" || seg.length < MIN_SEGMENT) continue;
    const backwards = seg.start < 1e-6;
    const axis = backwards ? flipped(f.axis) : f.axis;
    const tip = pointAlong(f.from, backwards ? seg.start : seg.start + seg.length, f.axis);
    const mid = pointAlong(f.from, seg.start + seg.length / 2, f.axis);
    const sub: Snap = { ...s, secs: seg.secs };
    out.push(connector(s, classifyCyl(sub), pointAlong(tip, -seatDepth(seg.length), axis), mid, axis, f.ref, seg.length, seg.secs));
  }
  return out;
}

export function toConnectors(s: Snap): Connector[] {
  const f = frame(s);
  const length = s.kind === "cyl" ? f.secs.reduce((a, x) => a + x.length, 0) : (s.length ?? 0);
  const mid = pointAlong(f.from, length / 2, f.axis);
  const whole = connector(s, classify(s), f.from, mid, f.axis, f.ref, length, f.secs);
  if (s.kind !== "cyl" || s.gender !== "M" || s.group || s.secs.length < 2) return [whole];
  const classes = new Set(f.secs.map(classOf));
  if (classes.size < 2) return [whole];
  const ends = maleEnds(s, f);
  return ends.length > 0 ? ends : [whole];
}

const SAME_PLACE = 0.1; // LDU between two lines, or two connectors without length, that count as one

const overlapRatio = (a: Connector, b: Connector): number | null => {
  const [along, off] = polar(b.mid, a.mid, a.axis);
  if (Math.abs(dot(a.axis, b.axis)) <= 0.999 || off > SAME_PLACE) return null;
  const overlap = Math.min(a.length / 2, along + b.length / 2) - Math.max(-a.length / 2, along - b.length / 2);
  return overlap / Math.max(Math.min(a.length, b.length), 1e-6);
};

// Whether two connectors of one type are the same one: two without length, such as a ball, at one place; any other two on one line that overlap by more than half the shorter.
function isSame(a: Connector, b: Connector): boolean {
  if (a.length > 0 || b.length > 0) return (overlapRatio(a, b) ?? 0) > 0.5;
  return a.gender === b.gender && a.group === b.group && Math.hypot(b.mid[0] - a.mid[0], b.mid[1] - a.mid[1], b.mid[2] - a.mid[2]) <= SAME_PLACE;
}

// Merges connectors that are the same one, keeping the longest.
export function dedupe(list: Connector[]): Connector[] {
  const kept: Connector[] = [];
  for (const c of list) {
    const i = kept.findIndex((k) => k.type === c.type && isSame(k, c));
    if (i < 0) kept.push(c);
    else if (c.length > kept[i].length) kept[i] = c;
  }
  return kept;
}
