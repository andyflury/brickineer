// The chain and the tread the sketch lays: their links, how one hangs on the next, and what they run on.
import type { ChainPart, Track } from "@brickineer/engine/kit.ts";

export const CHAIN = "3711";
export const TREAD = "57518";

export const TRACK: Track = { link: TREAD, sprocket: "57519", ends: { bar: "bar0", clip: "clip1" } };
export const CHAIN_PART: ChainPart = { link: CHAIN, ends: { onGear: "bar1", onLink: "bar2", clips: ["clip0", "clip1"] } };
