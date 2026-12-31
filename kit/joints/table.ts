// The kinds of connection: which two ends fit, the movement they leave, how deep they sit and how firmly they hold. Round holes are typed pin-hole, so an axle in one is the rotary bearing.
import type { JointKind, JointRule, Mate } from "@brickineer/engine/dsl/compat.ts";

type Measured = Parameters<JointRule["deep"]>[0];

const shorter = (male: Measured, hole: Measured): number => Math.min(male.length, hole.length);
const half = (male: Measured, hole: Measured): number => 0.5 * shorter(male, hole);

const AXLE_SEAT = 19.5; // LDU of axle in an axle hole that joins them whatever their lengths: one stud, less the half LDU a file may be off
const PROFILE_FIT = 0.3; // LDU between the radii of a hole's step and the shaft's step in it

// What a kind has of which its row says nothing else.
const USUAL = {
  seat: "line",
  deep: (male, hole) => 0.75 * shorter(male, hole),
  joined: half,
  less: "less than half",
  holds: () => "free",
} satisfies Partial<JointRule>;

const stepsOf = (c: Mate): { shape: string; radius: number }[] => [...c.secs.matchAll(/(\S+) (\S+) \S+/g)].map((m) => ({ shape: m[1], radius: Number(m[2]) }));

// Two cylinders of no standard size fit when they share a group, or, both without one, when the hole has at least two steps and its steps follow each other on the shaft. A cross-shaped or square step keeps them from turning.
function cylinders(male: Mate, female: Mate): JointKind | null {
  if (male.group !== female.group) return null;
  const [shaft, hole] = [male, female].map(stepsOf);
  const follows = (from: number): boolean => hole.every(({ shape, radius }, k) => shaft[from + k]?.shape === shape && Math.abs(shaft[from + k].radius - radius) <= PROFILE_FIT);
  if (male.group === null && !(hole.length >= 2 && shaft.some((_, from) => follows(from)))) return null;
  return [...shaft, ...hole].some(({ shape }) => shape === "A" || shape === "S") ? "spline" : "rotary";
}

export const JOINTS: readonly JointRule[] = [
  { ...USUAL, ends: ["pin", "pin-hole"], leaves: "rotary", deep: (pin) => 0.6 * pin.length, holds: (pinned) => (pinned.pinFriction === "friction" ? "friction" : "free"), filled: true, collar: 5, warned: true },
  { ...USUAL, ends: ["axle", "pin-hole"], leaves: "rotary", slides: () => "turning", warned: true },
  { ...USUAL, ends: ["axle", "axle-hole"], leaves: "rigid", quarter: true, joined: (axle, hole) => Math.min(half(axle, hole), AXLE_SEAT), holds: () => "fit", warned: true },
  { ...USUAL, ends: ["stud", "anti-stud"], leaves: "rigid", seat: "base", warned: true },
  { ...USUAL, ends: ["stud", "pin-hole"], leaves: "rotary", warned: true },
  { ...USUAL, ends: ["bar", "bar-hole"], leaves: "rotary", warned: true },
  { ...USUAL, ends: ["bar", "clip"], leaves: "rotary" },
  { ...USUAL, ends: ["bar", "notch"], leaves: "rotary", warned: true },
  // The room of a ball is the outer radius of what holds it, plus one.
  { ...USUAL, ends: ["ball", "socket"], leaves: "ball", seat: "middle", room: 17 },
  { ...USUAL, ends: ["towball", "towball-socket"], leaves: "ball", seat: "middle", room: 13 },
  { ...USUAL, ends: ["cv-ball", "cv-cup"], leaves: "cv", fits: (ball, cup) => (ball.group === cup.group ? "cv" : null), seat: "middle", room: 13 },
  { ...USUAL, ends: ["spindle", "axle-hole"], leaves: "rotary" },
  // Steps that follow each other run the same way round. An end and a hole of one group, both open at both ends, are a piston and its cylinder.
  { ...USUAL, ends: ["other-cyl", "other-cyl"], leaves: "rotary", fits: cylinders, sameWay: (shaft) => shaft.group === null, slides: (shaft, hole) => (shaft.group && shaft.through && hole.through ? "straight" : null) },
];
