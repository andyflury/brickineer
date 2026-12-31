// Pneumatics: a cylinder's rod is pushed through its stroke by the air in it, whichever way its valve stands, and hoses say where the air comes from.
import type { CatalogPart } from "@brickineer/engine/catalog/types.ts";
import type { MotionKind } from "@brickineer/engine/checks/mechanism/kind.ts";
import { strokeOf } from "@brickineer/engine/checks/mechanism/network.ts";
import type { Finding } from "@brickineer/engine/checks/report.ts";
import { nameOf, refOf } from "@brickineer/engine/checks/view.ts";
import type { ModelView, PartView } from "@brickineer/engine/checks/view.ts";
import { connectorOf } from "@brickineer/engine/dsl/model.ts";
import type { End } from "@brickineer/engine/dsl/model.ts";
import { worldPoint } from "@brickineer/engine/dsl/placement.ts";
import type { Placement } from "@brickineer/engine/dsl/placement.ts";
import { num, point } from "@brickineer/engine/sketch/facts.ts";
import { toStuds } from "@brickineer/engine/sketch/units.ts";
import { OVERRIDES } from "../parts/behaviour.ts";
import { HOSE, takesHose } from "../parts/flexible.ts";

const airOf = (id: string) => OVERRIDES[id]?.air;
const hosesOf = ({ bent }: ModelView): [End, End][] => bent.filter((b) => b.part === HOSE).map((b) => b.ends);
// The outlets of a valve; none for any other part.
const outletsOf = (id: string): string[] => {
  const air = airOf(id);
  return air && "valve" in air ? air.valve.outlets : [];
};
const same = (x: End, y: End): boolean => x.part === y.part && x.connector === y.connector;

// The pumps and tanks from which hoses lead to a port, through tanks, pieces that join hoses, and valves from an outlet to the inlet.
function sourcesOf(view: ModelView, port: End): PartView[] {
  const hoses = hosesOf(view);
  const found = new Set<PartView>();
  const [open, seen]: [End[], End[]] = [[port], []];
  for (const from of open) for (const ends of hoses) for (const [near, far] of [ends, ends.toReversed()]) {
    if (!same(near, from) || seen.some((e) => same(e, far))) continue;
    seen.push(far);
    const part = view.part(far.part);
    const air = airOf(part.part)!;
    if ("pumps" in air || ("joins" in air && air.joins === "tank")) found.add(part);
    if ("joins" in air) open.push(...part.catalog.connectors.filter((c) => takesHose({ id: part.part }, c) && c.name !== far.connector).map((c) => ({ part: part.id, connector: c.name })));
    else if ("valve" in air && air.valve.inlet !== far.connector) open.push({ part: part.id, connector: air.valve.inlet });
  }
  return [...found];
}

// A cylinder with a port that no hose reaches, and a valve that no pump or tank feeds.
const openFindings = (view: ModelView): Finding[] => view.parts.flatMap((part): Finding[] => {
  const air = part.id === part.record ? airOf(part.part) : undefined;
  if (air && "ports" in air) {
    const reached = hosesOf(view).flat();
    const free = (part: string, connector: string): boolean => !reached.some((e) => same(e, { part, connector }));
    const open = air.ports.filter((connector) => free(part.id, connector));
    if (open.length === 0) return [];
    const [outlet] = view.parts.flatMap((valve) => outletsOf(valve.part).filter((connector) => free(valve.id, connector)).map((connector) => ({ valve, connector })));
    return [{
      severity: "warning", code: "air-open", message: `no hose reaches ${nameOf(part)} at ${open.map((connector) => `${connector}, which ${connector === air.ports[0] ? "pulls its rod in" : "pushes its rod out"}`).join(", nor at ")}`, parts: [refOf(part)],
      fix: `State one from an outlet of ${outlet ? nameOf(outlet.valve) : "a switch"}: \`s.string([[switch, ${outlet ? `"${outlet.connector}"` : "outlet"}]], { to: [cylinder, "${open[0]}"], of: "${HOSE}" })\`. Leave a port open where a weight or a spring moves the rod that way.`,
    }];
  }
  if (!air || !("valve" in air) || sourcesOf(view, { part: part.id, connector: air.valve.inlet }).length > 0) return [];
  return [{
    severity: "warning", code: "air-open", message: `no hoses lead from a pump or a tank to the inlet ${air.valve.inlet} of ${nameOf(part)}`, parts: [refOf(part)],
    fix: `State them: \`s.string([[pump, "bar0"]], { to: [switch, "${air.valve.inlet}"], of: "${HOSE}" })\`.`,
  }];
});

// A connector on which more than one hose ends, though it takes one. One that a hose only passes on its way is no end of it.
const sharedFindings = (view: ModelView): Finding[] => {
  const ends = hosesOf(view).flat();
  return ends.filter((end, i) => ends.findIndex((e) => same(e, end)) === i).flatMap((end): Finding[] => {
    const count = ends.filter((e) => same(e, end)).length;
    if (count === 1) return [];
    return [{
      severity: "warning", code: "hoses-share", message: `${count} hoses end on ${end.connector} of ${nameOf(view.part(end.part))}, which takes one`, parts: [view.ref(end)],
      fix: "Lead all but one to a connector of their own, a cylinder's to an outlet of its valve, or join them with T-piece 4697b, which takes one hose on each of its connectors.",
    }];
  });
};

// How many strokes of each pump fill a cylinder once, by the bores and the strokes of the two.
const strokeFindings = (view: ModelView): Finding[] => view.parts.flatMap((part): Finding[] => {
  const air = part.id === part.record ? airOf(part.part) : undefined;
  const { slide } = part.catalog;
  if (!air || !("ports" in air) || !slide) return [];
  const pumps = new Set(air.ports.flatMap((connector) => sourcesOf(view, { part: part.id, connector })));
  return [...pumps].flatMap((pump): Finding[] => {
    const own = airOf(pump.part)!;
    const stroke = "pumps" in own ? (own.pumps.stroke ?? pump.catalog.slide?.travel) : undefined;
    if (!("pumps" in own) || stroke === undefined) return [];
    const strokes = (air.bore ** 2 * slide.travel) / (own.pumps.bore ** 2 * stroke);
    return [{
      severity: "info", code: "pump-strokes", message: `about ${num(Math.round(strokes * 10) / 10)} strokes of ${nameOf(pump)} move ${nameOf(part)} through its stroke once, without load`,
      parts: [pump, part].map(refOf), fix: "Under load it takes more: only the bricks say how many.",
    }];
  });
});

// Where the ports of a part are and what they do.
function portsText(part: CatalogPart, at: Placement): string | null {
  const air = airOf(part.id);
  if (!air) return null;
  const port = (name: string): string => `${name} ${point(toStuds(worldPoint(at, connectorOf(part, name).mid)))}`;
  if ("ports" in air) return `${port(air.ports[0])} pulls the rod in, ${port(air.ports[1])} pushes it out`;
  if ("valve" in air) return `in at ${port(air.valve.inlet)}, out at ${air.valve.outlets.map(port).join(" or ")}`;
  const names = part.connectors.filter((c) => takesHose(part, c)).map((c) => port(c.name));
  return "pumps" in air ? `out at ${names.join(" and ")}` : `${names.join(" and ")} are joined`;
}

export const AIR: MotionKind = {
  name: "air",
  couplings: () => [],
  joint: (view, c) => {
    const part = view.part(c.a.part);
    const air = airOf(part.part);
    return view.jointOf(c) === "slide" && air && "ports" in air ? { type: "prismatic", ...strokeOf(part), rangeOf: "the cylinder's stroke", pushed: { part: part.id, by: "air in cylinder" } } : null;
  },
  misfits: (view) => [...openFindings(view), ...sharedFindings(view)],
  doubts: strokeFindings,
  says: (part, at) => {
    const ports = portsText(part, at);
    if (ports === null) return [];
    const [outlet] = outletsOf(part.id);
    return [`Air: ${ports}. ${outlet ? "Hose" : "Hose from an outlet of the valve"}: \`s.string([[valve, ${outlet ? `"${outlet}"` : "outlet"}]], { to: [cylinder, "bar0"], of: "${HOSE}" })\`. Each valve position is a build, its cylinder at its \`extension\`. The check follows the travel, its ends and what it meets, not force or speed.`];
  },
};
