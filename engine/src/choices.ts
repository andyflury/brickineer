// The words that an option or an argument of a command may take, for the usage text and for the code that takes them. It imports nothing: every command loads it.
export const VIEW_NAMES = ["iso", "iso-back", "iso-low", "front", "back", "left", "right", "top", "bottom"]; // the views page.js knows

export const THINGS = ["block", "brick", "ball", "egg"] as const; // that can stand beside a playable copy
export type Thing = (typeof THINGS)[number];
