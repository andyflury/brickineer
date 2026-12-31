// What a close-up shows of a model: the parts and strings of a name, or the surroundings of a point.
import type { Model, Placed, Strand } from "../dsl/model.ts";
import { worldBox } from "../checks/overlap.ts";
import type { Box } from "../checks/overlap.ts";
import type { Vec3 } from "../math.ts";
import { unitLdu } from "../sketch/units.ts";

const AROUND = 5; // studs from a point to the picture's edge
const LEAST = 2; // studs from the middle of the named parts to the picture's edge, at least

// A box in display coordinates: LDU, y up, z to the front.
export interface Focus {
  centre: Vec3;
  half: Vec3; // half its size; a part whose middle stands between it and the camera is hidden
  reach: number; // LDU from the centre to the picture's edge
}

// The parts whose label begins with `name`, and those of the submodels whose label does. One without a label goes by its whole key, as the checks name it; `path` is the key of the submodel looked in.
function matching(model: Model, name: string, path = ""): Placed[] {
  const hit = (label: string | undefined, key: string): boolean => (label === undefined ? path + key === name : label.startsWith(name));
  return [
    ...model.parts.filter((p) => hit(p.label, p.key)),
    ...model.instances.flatMap((i) => (hit(i.label, i.name) ? i.model.flat() : matching(i.model, name, `${path}${i.name}/`)).map((p) => i.of(p))),
  ];
}

// The box round boxes of the model, in display coordinates.
export function boxFocus(boxes: Box[]): Pick<Focus, "centre" | "half"> {
  const lo = [0, 1, 2].map((i) => Math.min(...boxes.map((b) => b.min[i])));
  const hi = [0, 1, 2].map((i) => Math.max(...boxes.map((b) => b.max[i])));
  const [x, y, z] = lo.map((v, i) => (hi[i] + v) / 2);
  return { centre: [x, -y, -z], half: lo.map((v, i) => (hi[i] - v) / 2) as Vec3 };
}

// The parts of a name. An empty name, and one the model lacks, is refused with the names it has.
export function partsNamed(model: Model, name: string): Placed[] {
  const parts = name === "" ? [] : matching(model, name);
  if (parts.length === 0) throw lacks(model, "part or submodel", name, namesIn(model));
  return parts;
}

// The boxes of what a name frames: its parts, and of each string whose label begins with it the line and the parts at its ends. Refused as by partsNamed.
function boxesNamed(model: Model, name: string): Box[] {
  const strands = model.flatStrands();
  const own = strands.filter((s) => name !== "" && s.label?.startsWith(name));
  const ends = new Set(own.flatMap(endsOf));
  const parts = [...(name === "" ? [] : matching(model, name)), ...model.flat().filter((p) => ends.has(p.key))];
  if (parts.length + own.length === 0) throw lacks(model, "part, submodel or string", name, [...namesIn(model), ...strands.flatMap((s) => s.label ?? [])]);
  return [...parts.map((p) => worldBox(p.part, p)), ...own.map(({ points }) => boxOf(points))];
}

// The keys of the parts a string runs from and to.
const endsOf = ({ ends, start, to }: Strand): string[] => [...(ends ?? []), ...(start ? [start] : [])].map((e) => e.part).concat(to ?? []);

const boxOf = (points: Vec3[]): Box => {
  const [min, max] = [Math.min, Math.max].map((most) => [0, 1, 2].map((i) => most(...points.map((p) => p[i]))) as Vec3);
  return { min, max };
};

// The box round a point "x,y,z" in studs, one stud to each side, or round what a name frames. `distance`: studs from its middle to the picture's edge. `model` is null for a model file, which holds no names.
export function focusBox(model: Model | null, focus: string, distance?: number): Focus {
  if (distance !== undefined && !(distance > 0)) throw new Error("--distance is a number of studs above 0");
  const stud = unitLdu();
  const point = focus.split(",").map((v) => (v.trim() === "" ? NaN : Number(v)));
  if (point.length === 3 && point.every(Number.isFinite)) return { centre: point.map((v) => v * stud) as Vec3, half: [stud, stud, stud], reach: (distance ?? AROUND) * stud };
  if (model === null) throw new Error("a model file holds no names: give --focus x,y,z, or render the model by its name");
  const { centre, half } = boxFocus(boxesNamed(model, focus));
  return { centre, half, reach: distance === undefined ? Math.max(Math.hypot(...half) * 1.1, LEAST * stud) : distance * stud };
}

const MAX_NAMES = 40;

// The error for a name that nothing of a kind in the model has, with the names there are, each once.
function lacks(model: Model, what: string, name: string, all: string[]): Error {
  const names = [...new Set(all)];
  const shown = names.length > MAX_NAMES ? [...names.slice(0, MAX_NAMES), `and ${names.length - MAX_NAMES} more`] : names;
  return new Error(`${model.name} has no ${what} named ${name || '""'}; its names: ${shown.join(", ") || "none"}`);
}

// The labels of a model's parts and submodels, and the keys of its submodels without one.
function namesIn(model: Model): string[] {
  const all = (m: Model, path: string): string[] => [...m.instances.flatMap((i) => [i.label ?? path + i.name, ...all(i.model, `${path}${i.name}/`)]), ...m.parts.flatMap((p) => p.label ?? [])];
  return all(model, "");
}
