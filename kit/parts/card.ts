// The words and the order of the parts card, and the words of a name that tell nothing.
import type { KitParts } from "@brickineer/engine/kit.ts";

export const COMMON = ["with", "and", "the", "technic"];

const short = (name: string): string => name.replace(/^(?:Technic|Power Functions) /, "").replace(/ with Friction Ridges/, "");

export const CARD: KitParts["card"] = {
  short,
  bare: (name) => short(name).replace(/ \[[^\]]*\]/g, ""),
  told: (name) => /^Axle \d+L$/.test(short(name)),
  sections: [
    { title: "Bricks with a row of holes: `brick`, or `beam` by the holes", holds: (name) => /^Technic Brick 1 x /.test(name) },
    { title: "Straight beams: `beam`, `strut`. Id, count, holes, 1 apart from hole 0", holds: (name) => /Liftarm/.test(name) },
  ],
};
