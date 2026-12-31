// Playback speed and time of a drive train. Runs in the browser.
import { Vector3 } from "three";
import { bounce } from "../math.ts";
import type { MotionReel, MotionTrain } from "./types.ts";

export const TRAVEL_SECONDS = 6; // a stroke or a reel runs from one end of its travel to the other in this time
export const SWING_SECONDS = 2; // any other train with a travel runs from one end of it to the other in this time
export const SECONDS_PER_TURN = 2; // the viewer's playback: a turning train's paths repeat, or else its fastest shaft turns, once in this time

// The positions at which a reel stands at its limits, or at its built length where it has no greatest one.
function reelEnds(r: MotionReel): [number, number] {
  const built = new Vector3(...r.to).distanceTo(new Vector3(...r.from));
  const [a, b] = [r.min, r.max ?? built].map((l) => (l - built) / r.payout);
  return a < b ? [a, b] : [b, a];
}

// The positions a train runs back and forth between: the ends of its travel, or else of its first reel, or else of paths that do not repeat; null for a train that turns on.
function endsOf(t: MotionTrain): [number, number] | null {
  if (t.travel !== null) return t.travel;
  if (t.reels.length > 0) return reelEnds(t.reels[0]);
  return t.at.length > 0 && t.period === null ? [t.at[0], t.at[t.at.length - 1]] : null;
}

// Units of the driver per second: a train with a stroke crosses its travel in TRAVEL_SECONDS, any other in SWING_SECONDS; without a travel the first reel crosses its own in TRAVEL_SECONDS, or else the paths repeat, or else the fastest shaft turns, once in the given time.
export function driverSpeed(t: MotionTrain, secondsPerTurn: number): number {
  const ends = t.travel ?? (t.reels.length > 0 ? reelEnds(t.reels[0]) : null);
  if (ends !== null) return (ends[1] - ends[0]) / (t.travel !== null && t.stroke === null ? SWING_SECONDS : TRAVEL_SECONDS);
  const turn = t.period ?? 360 * Math.min(...t.shafts.map((s) => s.ratio));
  return Number.isFinite(turn) ? turn / secondsPerTurn : 0;
}

// Where the driver stands after `seconds` of playback: back and forth from the built pose between its ends, else on for ever.
export function driverPosition(t: MotionTrain, speed: number, seconds: number): number {
  const ends = endsOf(t);
  if (ends === null) return speed * seconds;
  return ends[1] > ends[0] ? bounce(speed * seconds, ends[0], ends[1]) : ends[0];
}

// Seconds of playback for one cycle of a train that runs back and forth, there and back; null for a train that turns on.
export function cycleSeconds(t: MotionTrain, speed: number): number | null {
  const ends = endsOf(t);
  return ends !== null && ends[1] > ends[0] ? (2 * (ends[1] - ends[0])) / speed : null;
}

// The seconds of playback the real train runs through in one second: the motor's no-load degrees per second over its playback speed. What no motor drives has no speed of its own and plays as it is.
export function realTime(t: MotionTrain, speed: number): number {
  if (speed === 0) throw new Error("the train does not move in playback");
  return t.noLoadRpm === 0 ? 1 : (t.noLoadRpm * 6) / speed;
}
