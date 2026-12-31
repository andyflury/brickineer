// The brick of 2 x 4 studs that stands beside a playable copy to be picked up: mm and g, in the page's words for a thing, standing on its origin.
import type { KitLooks } from "@brickineer/engine/kit.ts";

const STUDS = [-12, -4, 4, 12].flatMap((x) => [-4, 4].map((y) => ({ cylinder: [4.8, 1.7], at: [x, y, 10.4], ghost: true })));

export const BRICK: KitLooks["brick"] = { size: [31.8, 15.8, 11.25], prop: { shapes: [{ box: [31.8, 15.8, 9.6], at: [0, 0, 4.8] }, ...STUDS], material: "ABS", color: "#c4281c", grams: 2.3 } };
