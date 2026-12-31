// Flattens a model into the order the child builds it, with fly-in offsets and step cameras.
import { getPart } from "../catalog/load.ts";
import type { Body, CatalogPart } from "../catalog/types.ts";
import { bodyId } from "../checks/view.ts";
import { cutCm, isBent } from "../dsl/bent.ts";
import type { Bent } from "../dsl/bent.ts";
import { connectorOf } from "../dsl/model.ts";
import type { Connection, End, Model, Placed, Strand } from "../dsl/model.ts";
import { compose, worldPoint } from "../dsl/placement.ts";
import type { Placement } from "../dsl/placement.ts";
import { addVec, dot, IDENTITY, mulMat, mulVec, PARALLEL, scaleVec, subVec, transpose, unit } from "../math.ts";
import type { Mat3, Vec3 } from "../math.ts";
import { solidInTheWay } from "./in-the-way.ts";
import type { Assembly, Instance, PartLine, ViewerStep, ViewerStrand } from "./types.ts";

const CLEARANCE = 20; // LDU beyond the male end where a fly-in starts
const MIN_FLIGHT = 50; // LDU
const ASSEMBLY_FLIGHT = 100; // LDU
const UP_BIAS = 0.25; // score of a camera above the model over one below it
const CAMERA_HYSTERESIS = 0.1; // score a new camera must gain over the previous one
const TIE = 1e-6; // scores this close are equal

// Of equal ones the first is taken: above before below, front before back, right before left.
const CAMERAS: Vec3[] = [
  [1, 0.8, 1], [-1, 0.8, 1], [1, 0.8, -1], [-1, 0.8, -1], [1, -0.8, 1], [-1, -0.8, 1], [1, -0.8, -1], [-1, -0.8, -1],
].map((v) => unit(v as Vec3));

export interface BuildOrder {
  shapes: { part: CatalogPart; body: number }[]; // parallel to shape indices
  bent: { part: string; cm: number | null }[]; // the shapes behind these: the parts bent between others, by number and the length one is cut to
  instances: Instance[];
  assemblies: Assembly[];
  steps: ViewerStep[];
  strands: ViewerStrand[];
  totals: PartLine[];
}

// Start offsets of a part joined by the connection. The male connector travels along its own axis into the female; a hole on an axle comes on from either end, the nearer first.
export function flyOffsets(c: Connection, own: Placed, other: Placed, flight: number): Vec3[] {
  const [mine, theirs] = [connectorOf(own.part, c.a.connector), connectorOf(other.part, c.b.connector)];
  if (mine.gender === theirs.gender) return [];
  if (mine.gender === "M") return [scaleVec(mulVec(own.rotation, mine.axis), -Math.max(flight, mine.length + CLEARANCE))];
  const axis = mulVec(other.rotation, theirs.axis);
  const along = (end: number): number => dot(subVec(worldPoint(other, addVec(theirs.mid, scaleVec(theirs.axis, end * theirs.length / 2))), worldPoint(own, mine.mid)), axis);
  const [tip, tail] = [along(1), along(-1)];
  const [onto, back] = [scaleVec(axis, Math.max(flight, tip + CLEARANCE)), scaleVec(axis, -Math.max(flight, -tail + CLEARANCE))];
  if (theirs.type !== "axle") return [onto];
  return -tail < tip ? [back, onto] : [onto, back];
}

// True when the connection's male part is moving this step with that connector leading, so the part is threaded and waits in place.
export function isThreaded(c: Connection, other: Placed, otherOffset: Vec3 | null): boolean {
  const theirs = connectorOf(other.part, c.b.connector);
  return theirs.gender === "M" && otherOffset !== null && dot(otherOffset, mulVec(other.rotation, theirs.axis)) < 0;
}

// Keeps the previous camera unless another looks clearly better along the parts' way in. Offsets are in LDraw coordinates.
export function chooseView(offsets: Vec3[], previous: Vec3): Vec3 {
  if (offsets.length === 0) return previous;
  const origins = offsets.map((o) => unit([o[0], -o[1], -o[2]]));
  const score = (c: Vec3): number => origins.reduce((n, o) => n + dot(c, o), 0) / origins.length + UP_BIAS * c[1];
  const top = Math.max(...CAMERAS.map(score));
  return top > score(previous) + CAMERA_HYSTERESIS + TIE ? CAMERAS.find((c) => score(c) >= top - TIE)! : previous;
}

function grouped(parts: Pick<PartLine, "shape" | "colour">[]): PartLine[] {
  const lines = new Map<string, PartLine>();
  for (const { shape, colour } of parts) {
    const k = `${shape}:${colour}`;
    const line = lines.get(k);
    if (line) line.count += 1;
    else lines.set(k, { shape, colour, count: 1 });
  }
  return [...lines.values()];
}

// To so many decimal places, and never -0.
export const rounded = (v: number, places: number): number => Number(v.toFixed(places)) || 0;

// Where a body of a placed part stands as the catalog part's body `held`: the placement composed with the body's move from there to the placed part's `stands`, read off its first piece, so a sliding body stands at its extension and a bent one at its bend.
export function bodyPlacement(p: Placement, held: Body, stands: Body): Placement {
  const [from, to] = [held.pieces[0], stands.pieces[0]];
  const rotation = mulMat(to.rotation, transpose(from.rotation));
  const shift = subVec(to.position, mulVec(rotation, from.position));
  return { rotation: mulMat(p.rotation, rotation), position: worldPoint(p, shift) };
}

// One shape per part id and body, the bodies baked from the catalog part, so a shape does not depend on extension or bend; one instance per body, consecutive, body 0 first.
export function buildOrder(model: Model): BuildOrder {
  const placed = model.flat();
  const placedOf = new Map(placed.map((p) => [p.key, p]));
  const shapes: { part: CatalogPart; body: number }[] = [];
  const shapeOf = new Map<string, number>();
  const instances: Instance[] = [];
  const bodies = new Map<string, number[]>(); // part key to its instances
  for (const p of placed) {
    const catalog = p.part.bodies ? getPart(p.part.id) : p.part;
    const first = instances.length;
    bodies.set(p.key, (catalog.bodies ?? [null]).map((_, k) => {
      const id = `${p.part.id}#${k}`;
      if (!shapeOf.has(id)) shapeOf.set(id, shapes.push({ part: catalog, body: k }) - 1);
      const at = k === 0 ? p : bodyPlacement(p, catalog.bodies![k], p.part.bodies![k]);
      return instances.push({
        key: k === 0 ? p.key : bodyId(p.key, p.part, k), of: k === 0 ? null : first, shape: shapeOf.get(id)!, colour: p.color,
        rotation: at.rotation.map((v) => rounded(v, 6)) as Mat3, position: at.position.map((v) => rounded(v, 4)) as Vec3,
      }) - 1;
    }));
  }

  const end = (e: End): Placed => placedOf.get(e.part)!;
  const ranks = new Map<string, number>(); // every part's place in the order of placement, a submodel's parts at its own place
  const rankParts = (m: Model, path: string): void => m.steps.flatMap((s) => s.items).forEach((x) => {
    if ("model" in x) rankParts(x.model, `${path}${x.name}/`);
    else ranks.set(path + x.key, ranks.size);
  });
  rankParts(model, "");
  const rank = (e: End): number => ranks.get(e.part)!;
  const mates = model.flatConnections().filter((c) => c.relation === "mate")
    .map((c) => (rank(c.a) > rank(c.b) ? c : { ...c, a: c.b, b: c.a }))
    .sort((c, d) => rank(c.b) - rank(d.b));
  // By the part or submodel that arrives, its mates to what its own model placed before it, in the order of that placement, with `a` on what arrives.
  const arrivals = Map.groupBy(mates, (c) => {
    const [own, other] = [c.a.part.split("/"), c.b.part.split("/")];
    return own.slice(0, own.findIndex((name, i) => name !== other[i]) + 1).join("/");
  });
  const inTheWay = solidInTheWay(model);
  const idsOf = (list: number[]): string[] => list.map((i) => instances[i].key);
  // Start offset of an arriving part or submodel, `own` its instances: of the ways its mates allow, blocked ones left out, the one with the least solid of the instances `standing` in it, on a tie the one that runs along the most mates, then the first. Null when no way is left, so it waits in place.
  const wayIn = (item: string, own: number[], standing: number[], flight: number, blocked: (c: Connection) => boolean): Vec3 | null => {
    const candidates = arrivals.get(item) ?? [];
    const axes = candidates.map((c) => unit(mulVec(end(c.a).rotation, connectorOf(end(c.a).part, c.a.connector).axis)));
    const along = (offset: Vec3): number => axes.filter((axis) => Math.abs(dot(axis, unit(offset))) > PARALLEL).length;
    const offsets = candidates.filter((c) => !blocked(c)).map((c) => flyOffsets(c, end(c.a), end(c.b), flight));
    const nearerFirst = [...offsets.flatMap((o) => o.slice(0, 1)), ...offsets.flatMap((o) => o.slice(1))];
    const ways = [...Map.groupBy(nearerFirst, (o) => o.map((v) => rounded(v, 1)).join()).values()].map(([offset]) => offset);
    if (ways.length < 2) return ways[0] ?? null;
    const [best] = ways.map((offset) => ({ offset, along: along(offset), solid: inTheWay(idsOf(own), offset, idsOf(standing)) }))
      .sort((v, w) => (v.solid === w.solid ? w.along - v.along : v.solid - w.solid));
    return best.offset;
  };

  const assemblies: Assembly[] = [];
  const steps: ViewerStep[] = [];
  let view = CAMERAS[0];
  const strands: ViewerStrand[] = [];
  const bent: BuildOrder["bent"] = [];
  const bentShape = (s: Strand & Bent): number => {
    const cm = cutCm(s);
    const known = bent.findIndex((b) => b.part === s.part && b.cm === cm);
    return shapes.length + (known < 0 ? bent.push({ part: s.part, cm }) - 1 : known);
  };
  const partOf = ({ shape, colour }: ViewerStrand): Pick<PartLine, "shape" | "colour">[] => (shape === undefined ? [] : [{ shape, colour }]);

  // Returns the instances and the strands standing in this scope once its last step is done.
  const walk = (m: Model, path: string, assembly: number | null, at: Placement): { built: number[]; strung: number[] } => {
    const key = (k: string): string => (path ? `${path}/${k}` : k);
    const built: number[] = [];
    const strung: number[] = [];
    const local: ViewerStep[] = [];
    m.steps.forEach((s) => {
      const subs = s.instances.map((inst) => {
        const id = assemblies.length;
        assemblies.push({ parts: [], title: inst.model.title });
        const inner = walk(inst.model, key(inst.name), id, compose(at, inst.placement));
        assemblies[id].parts = inner.built;
        return { id, key: key(inst.name), members: inner.built, strung: inner.strung };
      });
      const ownStrands = s.strands.map((t) => {
        const [from, to] = [t.ends?.[0] ?? t.start, t.ends?.[1]].map((e) => (e ? bodies.get(key(e.part))![0] : null));
        const own = isBent(t) ? { shape: bentShape(t), ...(t.closed ? { round: to! } : {}) } : {};
        strands.push({ colour: t.color, points: t.points.map((q) => worldPoint(at, q).map((v) => rounded(v, 4)) as Vec3), start: from, ...own });
        return strands.length - 1;
      });
      const ownKeys = s.parts.map((p) => key(p.key));
      const own = ownKeys.map((k) => bodies.get(k)![0]);
      const current = [...ownKeys.flatMap((k) => bodies.get(k)!), ...subs.flatMap((x) => x.members)];
      const offsets = new Map<string, Vec3 | null>(); // of this step's parts and submodels, each computed after those placed before it, which may thread it or stand in its way
      const standing = [...built];
      for (const x of s.items) {
        const item = key("model" in x ? x.name : x.key);
        const members = bodies.get(item) ?? subs.find((y) => y.key === item)!.members;
        const threaded = (c: Connection): boolean => isThreaded(c, end(c.b), offsets.get(c.b.part) ?? null);
        const offset = "model" in x ? wayIn(item, members, standing, ASSEMBLY_FLIGHT, () => false) : wayIn(item, members, standing, MIN_FLIGHT, threaded);
        offsets.set(item, offset);
        if (offset === null) standing.push(...members);
      }
      const flyFrom = [...ownKeys.flatMap((k) => bodies.get(k)!.map(() => offsets.get(k)!)), ...subs.flatMap((x) => x.members.map(() => offsets.get(x.key)!))];
      view = chooseView(flyFrom.filter((o) => o !== null), view);
      const step: ViewerStep = {
        text: s.text, assembly, assemblyStep: null, earlier: [...built], own, placed: subs.map((x) => x.id),
        current, flyFrom, lines: grouped([...own.map((i) => instances[i]), ...ownStrands.flatMap((i) => partOf(strands[i]))]), view, strands: [...strung, ...subs.flatMap((x) => x.strung), ...ownStrands], ownStrands,
      };
      built.push(...current);
      strung.splice(0, strung.length, ...step.strands);
      steps.push(step);
      local.push(step);
    });
    if (assembly !== null) local.forEach((s, i) => { s.assemblyStep = [i + 1, local.length]; });
    return { built, strung };
  };
  walk(model, "", null, { rotation: IDENTITY, position: [0, 0, 0] });
  return { shapes, bent, instances, assemblies, steps, strands, totals: grouped([...instances.filter((x) => x.of === null), ...strands.flatMap(partOf)]) };
}
