// `lookup mechanism`: which ready mechanisms there are, what one declares, and what one with its options takes and gives.
import { bomOf } from "../checks/inventory.ts";
import { worldBox } from "../checks/overlap.ts";
import { buildModel } from "../checks/run.ts";
import type { Model } from "../dsl/model.ts";
import { kit } from "../kit.ts";
import { num } from "../sketch/facts.ts";
import { cardOf } from "../sketch/mechanisms/card.ts";
import type { Declaration } from "../sketch/mechanisms/define.ts";
import type { Cells } from "../sketch/sketch.ts";
import { Ref, Sketch } from "../sketch/sketch.ts";
import { show, toStuds } from "../sketch/units.ts";

const MOST = 8; // items a list names

const some = (items: string[]): string => `${items.slice(0, MOST).join(", ")}${items.length > MOST ? ` and ${items.length - MOST} more` : ""}`;
const span = (from: number, to: number): string => `${num(from)}..${num(to)}`;

// Cells as the rectangles they fill, each by its edges along x and z.
function rectangles(cells: Cells): string[] {
  const rows = [...Map.groupBy(cells, ([, k]) => k)].sort(([a], [b]) => a - b).flatMap(([k, row]) => {
    const runs: { x: [number, number]; z: [number, number] }[] = [];
    for (const i of row.map(([x]) => x).sort((a, b) => a - b)) {
      const last = runs.at(-1);
      if (last?.x[1] === i) last.x[1] = i + 1;
      else runs.push({ x: [i, i + 1], z: [k, k + 1] });
    }
    return runs;
  });
  const out: typeof rows = [];
  for (const run of rows) {
    const above = out.find((r) => r.z[1] === run.z[0] && r.x[0] === run.x[0] && r.x[1] === run.x[1]);
    if (above) above.z[1] = run.z[1];
    else out.push(run);
  }
  return out.map(({ x, z }) => `x ${span(...x)} z ${span(...z)}`);
}

// What a port holds: a part by its label, a point, cells, a list or named values.
function valueText(value: unknown): string {
  if (value === null) return "none";
  if (value instanceof Ref) return value.spot.label;
  if (typeof value === "number") return num(value);
  if (!(value instanceof Object)) return String(value);
  if (!Array.isArray(value)) return Object.entries(value).map(([key, v]) => `${key} ${valueText(v)}`).join(", ");
  if (value.every((v) => typeof v === "number")) return show(value);
  return some(value.every((v) => Array.isArray(v) && v.length === 2) ? rectangles(value as Cells) : value.map(valueText));
}

// The model of a mechanism that `draw` places by itself in a sketch, with parts beyond the stock where that has too few, and what its call returned. A refused call fails with its reason.
function alone<P extends object>(name: string, draw: (s: Sketch) => P): { built: Model; given: P } {
  const s = new Sketch(name, { stepLimit: null, buy: true });
  const given = draw(s);
  s.step("");
  const built = s.build();
  const fault = built.faults.find((f) => !f.note);
  if (fault) throw new Error(`${fault.message}\n${fault.fix}`);
  return { built, given };
}

// The room and the ports of a mechanism that stands alone, and its parts against what a design may use beside a model.
async function placed({ name, ports }: Declaration<any, any>, draw: (s: Sketch) => Record<string, unknown>, model: string | undefined): Promise<string[]> {
  const { built, given } = alone(name, draw);
  const boxes = built.parts.map((p) => worldBox(p.part, p)).flatMap(({ min, max }) => [toStuds(min), toStuds(max)]);
  const room = [0, 1, 2].map((n) => `${"xyz"[n]} ${span(Math.min(...boxes.map((p) => p[n])), Math.max(...boxes.map((p) => p[n])))}`);
  const used = new Map<string, number>(); // of the stock, in all colours together
  for (const l of model === undefined ? [] : bomOf((await buildModel(model, [], false)).builds[0].model)) used.set(l.countedAs, (used.get(l.countedAs) ?? 0) + l.needed - l.shortfall);
  return [
    `${name}, places and room in studs`,
    `room: ${room.join(", ")}`,
    ...Object.keys(ports).map((key) => `- ${key}: ${valueText(given[key])}`),
    `Its parts, and how many a design may use${model === undefined ? "" : ` beside those of ${model}`}:`,
    ...bomOf(built).map((l) => {
      const left = Math.max(0, l.limit - (used.get(l.countedAs) ?? 0));
      return `- ${l.part} ${l.name}: takes ${l.needed}, ${left} left${left < l.needed ? ", too few" : ""}`;
    }),
  ];
}

// The answer to `mechanism [<name> ['<options>']]`; null for other words, and for a model without options to build beside it.
export async function lookupMechanism(words: string[], model: string | undefined): Promise<string[] | null> {
  const [name, text] = words;
  if (words.length > 2 || (model !== undefined && text === undefined)) return null;
  const { mechanisms } = kit();
  if (name === undefined) return mechanisms.map(({ declaration: d }) => `${d.name}: ${d.does}`);
  const mechanism = mechanisms.find((m) => m.declaration.name === name);
  if (!mechanism) throw new Error(`there is no mechanism ${name}; there are ${mechanisms.map((m) => m.declaration.name).join(", ")}`);
  if (text === undefined) return [cardOf([mechanism]), "  - color, label: as every call takes them; the labels of its parts begin with its own"];
  let options: unknown = null;
  try {
    options = JSON.parse(text);
  } catch {
    // Text that is no JSON is refused below, like JSON that is no object.
  }
  if (!(options instanceof Object) || Array.isArray(options)) throw new Error(`the options of ${name} are no JSON object: ${text}`);
  return placed(mechanism.declaration, (s) => mechanism(s, options), model);
}
