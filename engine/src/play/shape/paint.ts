// Gives each slab of a body the colour most of its surface has.
import { ACROSS, areaOf, isInside, pointsOf } from "./outline.ts";
import type { P2 } from "./outline.ts";
import type { Slab } from "./slabs.ts";
import { across, cornersOf } from "./solid.ts";
import type { BodyMesh } from "./solid.ts";

const NEAR = 0.8; // LDU from a slab's end within which a face still lies on it
const RIM = 1; // LDU from a slab's outline within which a face still lies on it

// How far q lies from the nearest edge of a polygon.
export function fromEdge(p: P2[], q: P2): number {
  return Math.min(...p.map((a, i) => {
    const b = p[(i + 1) % p.length];
    const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
    const share = Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(q[0] - a[0] - share * dx, q[1] - a[1] - share * dy);
  }));
}

// A face counts for the smallest slab it lies on. A slab no face lies on keeps the colour the part is placed in.
export function paint(slabs: Slab[], { triangles, colours }: BodyMesh): void {
  const only = new Set(colours).size === 1;
  const adds = slabs.filter((s) => !s.cut).map((slab) => {
    const rim = pointsOf(slab.regions[0].outer);
    return { slab, rim, volume: Math.abs(areaOf(rim)) * (slab.to - slab.from), votes: new Map<number, number>() };
  }).sort((a, b) => a.volume - b.volume);
  if (only) {
    for (const { slab } of adds) slab.colour = colours[0];
    return;
  }
  colours.forEach((colour, t) => {
    const corners = cornersOf(triangles, t);
    const middle = [0, 1, 2].map((i) => (corners[0][i] + corners[1][i] + corners[2][i]) / 3);
    const on = adds.find(({ slab, rim }) => {
      const along = middle[slab.axis];
      if (along < slab.from - NEAR || along > slab.to + NEAR) return false;
      const q: P2 = [middle[ACROSS[slab.axis][0]], middle[ACROSS[slab.axis][1]]];
      const atEnd = Math.min(Math.abs(along - slab.from), Math.abs(along - slab.to)) < NEAR;
      return fromEdge(rim, q) < RIM || (atEnd && isInside(rim, q));
    });
    if (on) on.votes.set(colour, (on.votes.get(colour) ?? 0) + Math.hypot(...across(corners)));
  });
  for (const { slab, votes } of adds) slab.colour = [...votes].reduce((best, x) => (x[1] > best[1] ? x : best), [slab.colour, 0])[0];
}
