// Finds the connections of placed parts: every pair of connectors seated in each other.
import { seatsOf, Standing } from "./fit.ts";
import type { Seat } from "./fit.ts";
import type { Connection, End, Instance, Model, Placed } from "./model.ts";

// Every joined pair of connectors of two parts of the model, its submodels' parts included, once, in build order, with `a` on the part built later. A pair inside one submodel is that submodel's own and left out. Every part must be in a step.
export function findConnections(model: Model): Connection[] {
  const parts = new Map<string, { p: Placed; within: Instance | null }>(model.parts.map((p) => [p.key, { p, within: null }]));
  for (const within of model.instances) for (const p of within.model.flat().map((q) => within.of(q))) parts.set(p.key, { p, within });
  const order = model.flatSteps().flatMap((s) => s.parts.map((key) => parts.get(key)!));
  const end = (s: Seat): End => ({ part: order[s.owner].p.key, connector: s.c.name });
  const standing = new Standing();
  return order.flatMap(({ p, within }, n) => {
    const seats = seatsOf(n, p.part, p);
    const pairs = seats.flatMap((a) => standing.joinedTo(a).filter((b) => within === null || order[b.owner].within !== within).map((b) => ({ a, b })));
    standing.add(seats);
    return pairs.sort((x, y) => x.b.owner - y.b.owner || x.a.nth - y.a.nth || x.b.nth - y.b.nth).map(({ a, b }): Connection => ({ a: end(a), b: end(b), relation: "mate" }));
  });
}
