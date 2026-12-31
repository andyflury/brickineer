// `lookup holes`: the pin holes, cross holes and studs of a model that nothing sits in, inside a box.
import type { CatalogConnector, ConnectorType } from "../catalog/types.ts";
import { buildModel } from "../checks/run.ts";
import { ModelView, sameLine } from "../checks/view.ts";
import { toModelJson } from "../dsl/export.ts";
import { worldPoint } from "../dsl/placement.ts";
import { LINE_TOLERANCE } from "../dsl/seat.ts";
import { dot, length, mulVec, subVec } from "../math.ts";
import { axisOf } from "../sketch/facts.ts";
import { show, showDir, toStuds } from "../sketch/units.ts";
import type { Point } from "../sketch/units.ts";

const KINDS: Partial<Record<ConnectorType, string>> = { "pin-hole": "holes", "axle-hole": "cross holes", stud: "studs" };
const EDGE = 0.01; // studs by which a point may lie outside a box and count as in it
const EVEN = 0.0025; // studs by which the steps of a row may differ
const LAST_LINE = 70; // characters kept for the line that counts what does not fit

// Whether a point lies in the box a text such as "x 4..14, y 5..10, z -4..4" describes.
function boxOf(text: string): (p: Point) => boolean {
  const spans = text.split(",").map((part) => /^\s*([xyz])\s*(-?\d+(?:\.\d+)?)\s*\.\.\s*(-?\d+(?:\.\d+)?)\s*$/.exec(part));
  const box = spans.map((m) => ({ axis: "xyz".indexOf(m?.[1] ?? "?"), low: Number(m?.[2]), high: Number(m?.[3]) }));
  if (spans.includes(null) || box.some((s) => s.low > s.high) || new Set(box.map((s) => s.axis)).size < box.length) {
    throw new Error(`"${text}" is no box: write one such as "x 4..14, y 5..10, z -4..4", in studs, from the lower to the higher; an axis left out is open`);
  }
  return (p) => box.every(({ axis, low, high }) => p[axis] >= low - EDGE && p[axis] <= high + EDGE);
}

// Two holes of a part of which one runs through the other: what sits in one takes both.
function runsThrough(a: CatalogConnector, b: CatalogConnector): boolean {
  if (a.type === "stud" || b.type === "stud" || !sameLine({ point: a.mid, axis: a.axis }, { point: b.mid, axis: b.axis }, LINE_TOLERANCE)) return false;
  return Math.abs(dot(subVec(b.mid, a.mid), a.axis)) < (a.length + b.length) / 2 - LINE_TOLERANCE;
}

// Points as text, three or more in even steps by their ends.
function rowText(points: Point[]): string {
  const out: string[] = [];
  for (let i = 0; i < points.length;) {
    let last = i + 1;
    const step = last < points.length ? subVec(points[last], points[i]) : null;
    while (step && last + 1 < points.length && length(subVec(subVec(points[last + 1], points[last]), step)) < EVEN) last += 1;
    const row = last - i >= 2;
    out.push(row ? `${show(points[i])}..${show(points[last])} x${last - i + 1}` : show(points[i]));
    i = row ? last + 1 : i + 1;
  }
  return out.join(" ");
}

// The answer to `holes <model> "x 4..14, y 5..10, z -4..4"`, at most `most` characters, with the holes that do not fit counted in the last line; null for other words.
export async function lookupHoles(words: string[], most: number): Promise<string[] | null> {
  if (words.length !== 2) return null;
  const inBox = boxOf(words[1]);
  const { model } = (await buildModel(words[0], [], false)).builds[0];
  const view = new ModelView(toModelJson(model));
  // A guided part's connections only name the parts.
  const taken = Map.groupBy([...view.connections.filter((c) => c.relation !== "guide").flatMap((c) => [c.a, c.b]), ...view.strands.flatMap((s) => s.start ?? [])], (e) => e.part);
  const rows = new Map<string, { lead: string; points: Point[] }>(); // by part, kind and direction
  for (const p of view.parts) {
    const seated = p.catalog.connectors.filter((c) => taken.get(p.id)?.some((e) => e.connector === c.name));
    for (const c of p.catalog.connectors) {
      const kind = KINDS[c.type];
      const at = toStuds(worldPoint(p, c.mid));
      if (kind === undefined || !inBox(at) || seated.some((s) => s === c || runsThrough(s, c))) continue;
      const axis = mulVec(p.rotation, c.axis);
      const lead = `${p.label ?? p.record}${p.line === undefined ? "" : `:${p.line}`} (${p.part}) ${kind} ${c.type === "stud" ? showDir(axis).replaceAll('"', "") : axisOf(axis)}`;
      const row = rows.get(`${p.id} ${lead}`) ?? { lead, points: [] };
      row.points.push(at);
      rows.set(`${p.id} ${lead}`, row);
    }
  }
  const faults = model.faults.filter((f) => !f.note).length;
  const head = [
    `The holes and studs of ${model.name} that nothing sits in, by their middles, in studs. What stands before one may still shut it in.`,
    ...(faults > 0 ? [`The model has ${faults} fault${faults === 1 ? "" : "s"}, which \`check\` names; these are the holes of what is placed.`] : []),
  ];
  const lines = [...rows.values()].map(({ lead, points }) => ({ text: `${lead}: ${rowText(points)}`, holes: points.length }));
  if (lines.length === 0) return [...head, "none in this box"];
  const whole = [...head, ...lines.map((l) => l.text)];
  if (whole.join("\n").length <= most) return whole;
  const out = [...head];
  let left = 0;
  for (const { text, holes } of lines) {
    if ([...out, text].join("\n").length <= most - LAST_LINE) out.push(text);
    else left += holes;
  }
  return [...out, `${left} more holes and studs do not fit; ask for a smaller box`];
}
