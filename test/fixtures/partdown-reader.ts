// Reads the files of a 3D Builds design back, parts and assemblies: a parser of Partdown, a solid and places of its own, which share nothing with engine/src/play/. It throws at whatever it does not know.
type P2 = [number, number];
type P3 = [number, number, number];

type Value = number | string | Value[] | Call | Sum | Angle | Span;
interface Call {
  f: string;
  args: Value[];
  named: Map<string, Value>;
}
interface Sum {
  sign: "+" | "-";
  left: Value;
  right: Value;
}

interface Angle {
  degrees: number;
}
interface Span {
  low: number;
  high: number;
  turns: boolean; // in degrees
}

const isCall = (v: Value): v is Call => typeof v === "object" && "f" in v;
const isSum = (v: Value): v is Sum => typeof v === "object" && "sign" in v;

const TOKEN = /\s*("[^"]*"|-?\d+(?:\.\d+)?|\.\.|[a-z_][a-z0-9_]*(?:\.[a-z_][a-z0-9_]*)*|[()[\],:+-])/y; // a name may lead through others: b2.p7.seat

function tokensOf(source: string): string[] {
  const out: string[] = [];
  const text = source.trimEnd();
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < text.length) {
    const at = TOKEN.lastIndex;
    const m = TOKEN.exec(text);
    if (!m) throw new Error(`unread text: ${text.slice(at, at + 40)}`);
    out.push(m[1]);
  }
  return out;
}

// One expression, read from left to right.
function parse(source: string): Value {
  const tokens = tokensOf(source);
  let i = 0;
  const take = (wanted?: string): string => {
    const t = tokens[i];
    if (t === undefined || (wanted !== undefined && t !== wanted)) throw new Error(`wanted ${wanted ?? "more"}, got ${t ?? "the end"}`);
    i += 1;
    return t;
  };
  const list = (end: string, item: () => void): void => {
    while (tokens[i] !== end) {
      item();
      if (tokens[i] !== end) take(",");
    }
    take(end);
  };
  // What a number begins: itself, an angle, or a span of either.
  const measure = (low: number): Value => {
    const span = tokens[i] === "..";
    if (span) take();
    const high = span ? number(Number(take())) : 0;
    const turns = tokens[i] === "deg";
    if (turns) take();
    if (span) return { low, high, turns };
    return turns ? { degrees: low } : low;
  };
  const one = (): Value => {
    const t = take();
    if (/^-?\d/.test(t)) return measure(Number(t));
    if (t.startsWith("\"")) return t.slice(1, -1);
    if (t === "[") {
      const items: Value[] = [];
      list("]", () => items.push(sum()));
      return items;
    }
    if (!/^[a-z_]/.test(t)) throw new Error(`unexpected ${t}`);
    if (tokens[i] !== "(") return t;
    take("(");
    const call: Call = { f: t, args: [], named: new Map() };
    list(")", () => {
      if (tokens[i + 1] !== ":") {
        call.args.push(sum());
        return;
      }
      const name = take();
      take(":");
      if (call.named.has(name)) throw new Error(`${name} twice in ${t}`);
      call.named.set(name, sum());
    });
    return call;
  };
  const sum = (): Value => {
    let left = one();
    while (tokens[i] === "+" || tokens[i] === "-") left = { sign: take() as Sum["sign"], left, right: one() };
    return left;
  };
  const value = sum();
  if (i < tokens.length) throw new Error(`text after the end: ${tokens.slice(i).join(" ")}`);
  return value;
}

const number = (v: Value | undefined): number => {
  if (typeof v !== "number" || Number.isNaN(v)) throw new Error(`no number: ${JSON.stringify(v)}`);
  return v;
};
const tuple = (v: Value | undefined, n: number): number[] => {
  if (!Array.isArray(v) || v.length !== n) throw new Error(`no list of ${n}: ${JSON.stringify(v)}`);
  return v.map(number);
};
const pair = (v: Value | undefined): P2 => tuple(v, 2) as P2;
const triple = (v: Value | undefined): P3 => tuple(v, 3) as P3;

// A call with this many plain arguments, all the options in `must` and none but those in `may` besides.
function check(c: Call, args: number, must: string[], may: string[] = []): Call {
  if (c.args.length !== args) throw new Error(`${c.f} takes ${args} arguments, not ${c.args.length}`);
  for (const k of must) if (!c.named.has(k)) throw new Error(`${c.f} without ${k}`);
  for (const k of c.named.keys()) if (!must.includes(k) && !may.includes(k)) throw new Error(`${c.f} has ${k}`);
  return c;
}

const callOf = (v: Value): Call => {
  if (!isCall(v)) throw new Error(`no function: ${JSON.stringify(v).slice(0, 80)}`);
  return v;
};

const FULL = 2 * Math.PI;
const away = (a: P2, b: P2): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

// Points round a centre from one angle through a turn, both ends included.
const round = (c: P2, r: number, from: number, turn: number, n: number): P2[] => Array.from({ length: n + 1 }, (_, i) => [c[0] + r * Math.cos(from + (turn * i) / n), c[1] + r * Math.sin(from + (turn * i) / n)]);

const FLAT = 0.0005; // mm: how far an arc may bulge over the pieces it is judged by

// The points of an arc from a over m to b, without a: `n` pieces, or as many as follow it closely.
function arc(a: P2, m: P2, b: P2, n?: number): P2[] {
  const d = 2 * (a[0] * (m[1] - b[1]) + m[0] * (b[1] - a[1]) + b[0] * (a[1] - m[1]));
  if (Math.abs(d) < 1e-3) throw new Error(`an arc on a line: ${JSON.stringify([a, m, b])}`);
  const q = ([x, y]: P2): number => x * x + y * y;
  const c: P2 = [(q(a) * (m[1] - b[1]) + q(m) * (b[1] - a[1]) + q(b) * (a[1] - m[1])) / d, (q(a) * (b[0] - m[0]) + q(m) * (a[0] - b[0]) + q(b) * (m[0] - a[0])) / d];
  const angle = (p: P2): number => Math.atan2(p[1] - c[1], p[0] - c[0]);
  const turnTo = (p: P2): number => (angle(p) - angle(a) + 2 * FULL) % FULL;
  const turn = turnTo(m) > turnTo(b) ? turnTo(b) - FULL : turnTo(b);
  const r = away(a, c);
  return [...round(c, r, angle(a), turn, n ?? Math.max(2, Math.ceil(Math.abs(turn) / (2 * Math.acos(1 - FLAT / r))))).slice(1, -1), b];
}

const holds = (p: P2[], [x, y]: P2): boolean => {
  let inside = false;
  for (let i = 0; i < p.length; i += 1) {
    const [a, b] = [p[i], p[(i + 1) % p.length]];
    if (a[1] > y !== b[1] > y && x < a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1])) inside = !inside;
  }
  return inside;
};

const TOUCH = 0.004; // mm: less than half the last decimal of a file's numbers, and more than the third decimal the page compares

// How far c lies from the edge from a to b.
const fromEdge = (a: P2, b: P2, c: P2): number => {
  const share = Math.max(0, Math.min(1, ((c[0] - a[0]) * (b[0] - a[0]) + (c[1] - a[1]) * (b[1] - a[1])) / (away(a, b) ** 2 || 1)));
  return away(c, [a[0] + share * (b[0] - a[0]), a[1] + share * (b[1] - a[1])]);
};

// Whether a closed outline touches or crosses itself: a corner comes twice or lies on another edge, two edges cross, or one turns back on the one before it.
export function touchesItself(p: P2[]): boolean {
  const n = p.length;
  const side = (a: P2, b: P2, c: P2): number => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  for (let i = 0; i < n; i += 1) {
    const [a, b] = [p[i], p[(i + 1) % n]];
    const after = p[(i + 2) % n];
    if (away(a, b) < TOUCH || fromEdge(a, b, after) < TOUCH || fromEdge(b, after, a) < TOUCH) return true;
    for (let j = i + 2; j < n; j += 1) {
      if (i === 0 && j === n - 1) continue;
      const [c, d] = [p[j], p[(j + 1) % n]];
      if (side(a, b, c) > 0 !== side(a, b, d) > 0 && side(c, d, a) > 0 !== side(c, d, b) > 0) return true;
      if (Math.min(fromEdge(a, b, c), fromEdge(a, b, d), fromEdge(c, d, a), fromEdge(c, d, b)) < TOUCH) return true;
    }
  }
  return false;
}

const JOINED = 0.02; // mm: corners of two polygons closer than this are one corner of the outline they make together

// Whether a side of a loft closes between its ends: an edge of a polygon, or the step from one polygon to the next where they join, comes to nothing at a height between them. A side that is the same at both ends never does. Both ends have the same polygons with the same corners.
function sideCloses(near: P2[][], far: P2[][]): boolean {
  const closes = ([a, b]: [P2, P2], [c, d]: [P2, P2]): boolean => {
    const [low, high]: [P2, P2] = [[b[0] - a[0], b[1] - a[1]], [d[0] - c[0], d[1] - c[1]]];
    return away(low, high) > 1e-6 && fromEdge(low, high, [0, 0]) < TOUCH;
  };
  return near.some((p, i) => p.some((a, k) => {
    const c = far[i][k];
    const next = (k + 1) % p.length;
    return closes([a, p[next]], [c, far[i][next]]) || near.some((q, j) => j > i && q.some((b, l) => {
      const d = far[j][l];
      return Math.min(away(a, b), away(c, d)) < JOINED && closes([a, b], [c, d]);
    }));
  }));
}

// The places a repeat names.
function places(v: Value): P2[] {
  if (Array.isArray(v)) return v.map(pair);
  const c = callOf(v);
  if (c.f === "row") {
    check(c, 0, ["from", "to", "count"]);
    const [a, b, n] = [pair(c.named.get("from")), pair(c.named.get("to")), number(c.named.get("count"))];
    return Array.from({ length: n }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / (n - 1), a[1] + ((b[1] - a[1]) * i) / (n - 1)]);
  }
  if (c.f !== "grid") throw new Error(`unknown list ${c.f}`);
  check(c, 0, ["center", "count", "step"]);
  const [o, [nx, ny], step] = [pair(c.named.get("center")), pair(c.named.get("count")), pair(c.named.get("step"))];
  return Array.from({ length: nx * ny }, (_, i) => [o[0] + ((i % nx) - (nx - 1) / 2) * step[0], o[1] + (Math.floor(i / nx) - (ny - 1) / 2) * step[1]]);
}

// The polygons of one outline without a sum. `corners` hears of every polygon and path as it is written, its arcs in pieces as fine as FLAT asks.
function polygonsOf(v: Value, corners: (p: P2[]) => void): P2[][] {
  const c = callOf(v);
  const centre = (): P2 => (c.named.has("center") ? pair(c.named.get("center")) : [0, 0]);
  const written = (p: P2[], close = p): P2[][] => {
    if (p.length < 3) throw new Error(`an outline of ${p.length} corners`);
    corners(close);
    return [p];
  };
  switch (c.f) {
    case "circle": {
      check(c, 0, ["d"], ["center"]);
      const n = 48; // of the same area as the circle
      return [round(centre(), (number(c.named.get("d")) / 2) * Math.sqrt(FULL / n / Math.sin(FULL / n)), 0, FULL, n).slice(1)];
    }
    case "rect": {
      check(c, 2, [], ["center"]);
      const [w, h] = c.args.map(number);
      if (!(w > 0 && h > 0)) throw new Error("a rect without a size");
      const [x, y] = centre();
      return [[[x - w / 2, y - h / 2], [x + w / 2, y - h / 2], [x + w / 2, y + h / 2], [x - w / 2, y + h / 2]]];
    }
    case "slot": {
      check(c, 0, ["from", "to", "width"]);
      const [a, b, r] = [pair(c.named.get("from")), pair(c.named.get("to")), number(c.named.get("width")) / 2];
      const along = Math.atan2(b[1] - a[1], b[0] - a[0]);
      return [[...round(b, r, along - Math.PI / 2, Math.PI, 24), ...round(a, r, along + Math.PI / 2, Math.PI, 24)]];
    }
    case "polygon": {
      check(c, 1, []);
      if (!Array.isArray(c.args[0])) throw new Error("a polygon without corners");
      return written(c.args[0].map(pair));
    }
    case "path": {
      check(c, c.args.length, []);
      const [p, close] = [16, undefined].map((n) => {
        const points: P2[] = [pair(c.args[0])];
        for (const step of c.args.slice(1).map(callOf)) {
          if (step.f === "line") points.push(pair(check(step, 1, []).args[0]));
          else if (step.f === "arc") points.push(...arc(points.at(-1)!, pair(check(step, 1, ["through"]).named.get("through")), pair(step.args[0]), n));
          else throw new Error(`unknown step ${step.f}`);
        }
        if (away(points[0], points.at(-1)!) < 1e-6) points.pop();
        return points;
      });
      return written(p, close);
    }
    case "spin": {
      check(c, 1, ["count"]);
      const n = number(c.named.get("count"));
      return polygonsOf(c.args[0], corners).flatMap((p) => Array.from({ length: n }, (_, i) => {
        const [cos, sin] = [Math.cos((FULL * i) / n), Math.sin((FULL * i) / n)];
        return p.map(([x, y]): P2 => [x * cos - y * sin, x * sin + y * cos]);
      }));
    }
    case "repeat": {
      check(c, 1, ["at"]);
      const one = polygonsOf(c.args[0], corners);
      return places(c.named.get("at")!).flatMap((o) => one.map((p) => p.map(([x, y]): P2 => [x + o[0], y + o[1]])));
    }
    default: throw new Error(`unknown outline ${c.f}`);
  }
}

// What an outline joins and cuts away, in the order it is written.
type Step = { cut: boolean; polygons: P2[][] };
function stepsOf(v: Value, corners: (p: P2[]) => void): Step[] {
  if (!isSum(v)) return [{ cut: false, polygons: polygonsOf(v, corners) }];
  return [...stepsOf(v.left, corners), { cut: v.sign === "-", polygons: polygonsOf(v.right, corners) }];
}

const joined = (steps: Step[]): P2[][] => steps.filter((s) => !s.cut).flatMap((s) => s.polygons);
const filled = (steps: Step[], q: P2): boolean => steps.reduce((inside, s) => (inside === s.cut && s.polygons.some((p) => holds(p, q)) ? !s.cut : inside), false);

// A point in the axes of a sketch on a plane, and its height over the plane.
const onPlane: Record<string, (p: P3) => { q: P2; height: number }> = {
  xy: ([x, y, z]) => ({ q: [x, y], height: z }),
  xz: ([x, y, z]) => ({ q: [x, z], height: -y }),
  yz: ([x, y, z]) => ({ q: [y, z], height: x }),
};

export interface Frame {
  origin: P3;
  z: P3;
  x: P3;
}

export interface Box {
  min: P3;
  max: P3;
}

interface Feature {
  cut: boolean;
  colour: string | null; // null: the part's
  holds: (p: P3) => boolean;
  box: Box; // round all it holds; a cut through everything has no ends
}

// The box round outlines on a plane from one height over it to another.
function boxOf(plane: string, polygons: P2[][], low: number, high: number): Box {
  const [[a, b], [c, d]] = [0, 1].map((i) => {
    const along = polygons.flat().map((p) => p[i]);
    return [Math.min(...along), Math.max(...along)];
  });
  if (plane === "xy") return { min: [a, c, low], max: [b, d, high] };
  return plane === "xz" ? { min: [a, -high, c], max: [b, -low, d] } : { min: [low, a, c], max: [high, b, d] };
}

export interface ReadPart {
  title: string;
  colour: string;
  mass: number | null; // g
  centre: P3 | null; // of mass, mm
  frames: Map<string, Frame>;
  features: Map<string, Feature>;
  touching: string[]; // the sketches with an outline that touches itself
}

// Whether a point lies in the part, mm.
export const inPart = (part: ReadPart, p: P3): boolean => [...part.features.values()].reduce((solid, f) => (solid === f.cut && f.holds(p) ? !f.cut : solid), false);

const RESERVED = new Set("on in mass volume area min_wall sketch part use assembly param let frame joint close pose check fit material color bought com".split(" "));

function frameOf(v: Value): Frame {
  const c = check(callOf(v), 0, ["origin", "z", "x"]);
  if (c.f !== "place") throw new Error(`unknown frame ${c.f}`);
  const [origin, z, x] = ["origin", "z", "x"].map((k) => triple(c.named.get(k)));
  const off = Math.max(Math.abs(Math.hypot(...z) - 1), Math.abs(Math.hypot(...x) - 1), Math.abs(z[0] * x[0] + z[1] * x[1] + z[2] * x[2]));
  if (off > 1e-3) throw new Error("a frame whose axes are not square and of length 1");
  return { origin, z, x };
}

type Rule = [form: RegExp, use: (m: RegExpExecArray) => void];

// The title and the lines of a design's file.
function blockOf(kind: "part" | "assembly", file: string, files: ReadonlyMap<string, string>): { title: string; lines: string[] } {
  const text = files.get(file);
  if (text === undefined) throw new Error(`there is no file ${file}`);
  const [version, head, ...lines] = text.trimEnd().split("\n");
  const title = new RegExp(`^${kind} "([^"]+)" \\{$`).exec(head)?.[1];
  if (version !== "partdown 2" || title === undefined || lines.pop() !== "}") throw new Error(`${file} is no ${kind}`);
  return { title, lines };
}

// Reads each line by the first rule whose form it has.
function readLines(file: string, lines: string[], rules: Rule[]): void {
  for (const line of lines.map((l) => l.trim())) {
    try {
      const [m, read] = rules.map(([form, use]) => [form.exec(line), use] as const).find(([found]) => found) ?? [];
      if (!m) throw new Error("unread line");
      read!(m);
    } catch (e) {
      throw new Error(`${file}: ${(e as Error).message}, in: ${line.slice(0, 160)}`);
    }
  }
}

// Takes each name of a file once.
function naming(): (id: string) => string {
  const names = new Set<string>();
  return (id) => {
    if (!/^[a-z_][a-z0-9_]*$/.test(id) || RESERVED.has(id) || names.has(id)) throw new Error(`the name ${id} is taken or not allowed`);
    names.add(id);
    return id;
  };
}

// Reads the file of a part, `<name>.part.txt` of a design's files by name.
export function readPart(name: string, files: ReadonlyMap<string, string>): ReadPart {
  const file = `${name}.part.txt`;
  const { title, lines } = blockOf("part", file, files);
  const part: ReadPart = { title, colour: "", mass: null, centre: null, frames: new Map(), features: new Map(), touching: [] };
  const sketches = new Map<string, { plane: string; at: number; steps: Step[] }>();
  const define = naming();
  const sketch = (v: Value): NonNullable<ReturnType<typeof sketches.get>> => {
    const s = typeof v === "string" ? sketches.get(v) : undefined;
    if (!s) throw new Error(`no sketch ${JSON.stringify(v)}`);
    return s;
  };
  const size = (v: Value | undefined): number => {
    if (!(number(v) > 0)) throw new Error("nothing high or deep");
    return number(v);
  };

  const feature = (c: Call): Feature => {
    const option = (k: string): number => (c.named.has(k) ? number(c.named.get(k)) : 0);
    if (c.f === "extrude") {
      check(c, 2, [], ["from"]);
      const { plane, at, steps } = sketch(c.args[0]);
      const low = at + option("from");
      const high = low + size(c.args[1]);
      return { cut: false, colour: null, box: boxOf(plane, joined(steps), low, high), holds: (p) => {
        const { q, height } = onPlane[plane](p);
        return height >= low && height <= high && filled(steps, q);
      } };
    }
    if (c.f === "cut") {
      check(c, 1, [], ["from", "depth"]);
      const { plane, at, steps } = sketch(c.args[0]);
      const through = !c.named.has("depth");
      const high = at - option("from");
      const low = through ? -Infinity : high - size(c.named.get("depth"));
      return { cut: true, colour: null, box: boxOf(plane, joined(steps), low, through ? Infinity : high), holds: (p) => {
        const { q, height } = onPlane[plane](p);
        return (through || (height >= low && height <= high)) && filled(steps, q);
      } };
    }
    if (c.f !== "loft") throw new Error(`unknown operation ${c.f}`);
    check(c, 1, []);
    if (!Array.isArray(c.args[0]) || c.args[0].length !== 2) throw new Error("a loft takes two sketches");
    const [a, b] = c.args[0].map(sketch);
    const [near, far] = [a, b].map((s) => s.steps.flatMap((x) => x.polygons));
    if ([...a.steps, ...b.steps].some((s) => s.cut) || a.plane !== b.plane || a.at === b.at || near.length !== far.length || near.some((p, i) => p.length !== far[i].length)) throw new Error("a loft of unlike outlines");
    if (sideCloses(near, far)) throw new Error("a loft of which a side closes between its ends");
    return { cut: false, colour: null, box: boxOf(a.plane, [...near, ...far], Math.min(a.at, b.at), Math.max(a.at, b.at)), holds: (p) => {
      const { q, height } = onPlane[a.plane](p);
      const share = (height - a.at) / (b.at - a.at);
      return share >= 0 && share <= 1 && near.some((outline, i) => holds(outline.map((n, k): P2 => [n[0] + (far[i][k][0] - n[0]) * share, n[1] + (far[i][k][1] - n[1]) * share]), q));
    } };
  };

  readLines(file, lines, [
    [/^(?:material "ABS"|bought)$/, () => undefined],
    [/^color "(#[0-9a-f]{6})"$/, (m) => { part.colour = m[1]; }],
    [/^mass (\d+(?:\.\d+)?) g$/, (m) => { part.mass = Number(m[1]); }],
    [/^com (\[.*\])$/, (m) => { part.centre = triple(parse(m[1])); }],
    [/^frame (\w+) = (.*)$/, (m) => { part.frames.set(define(m[1]), frameOf(parse(m[2]))); }],
    [/^sketch (\w+) on (xy|xz|yz)(?:\((-?\d+(?:\.\d+)?)\))? \{ o = (.*) \}$/, (m) => {
      const touching: P2[][] = [];
      const steps = stepsOf(parse(m[4]), (p) => touchesItself(p) && touching.push(p));
      sketches.set(define(m[1]), { plane: m[2], at: Number(m[3] ?? 0), steps });
      if (touching.length > 0) part.touching.push(m[1]);
    }],
    [/^color (\w+) "(#[0-9a-f]{6})"$/, (m) => {
      const f = part.features.get(m[1]);
      if (!f || f.cut) throw new Error(`nothing built is called ${m[1]}`);
      f.colour = m[2];
    }],
    [/^(\w+) = import\("(\w+)\.part"\)$/, (m) => {
      const other = readPart(m[2], files);
      const holdsAll = (p: P3): boolean => inPart(other, p);
      const boxes = [...other.features.values()].filter((f) => !f.cut).map((f) => f.box);
      const box: Box = { min: [0, 1, 2].map((i) => Math.min(...boxes.map((b) => b.min[i]))) as P3, max: [0, 1, 2].map((i) => Math.max(...boxes.map((b) => b.max[i]))) as P3 };
      part.features.set(define(m[1]), { cut: false, colour: null, box, holds: holdsAll });
    }],
    [/^(\w+) = (.*)$/, (m) => { part.features.set(define(m[1]), feature(callOf(parse(m[2])))); }],
  ]);
  return part;
}

// Where something stands: its axes and its origin, mm.
export interface Place extends Frame {
  y: P3;
}

const HERE: Place = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1], origin: [0, 0, 0] };
const AXES = [0, 1, 2] as const;
const directed = ({ x, y, z }: Place, v: P3): P3 => AXES.map((i) => x[i] * v[0] + y[i] * v[1] + z[i] * v[2]) as P3;
export const pointAt = (place: Place, v: P3): P3 => directed(place, v).map((c, i) => c + place.origin[i]) as P3;
const within = (outer: Place, { x, y, z, origin }: Place): Place => ({ x: directed(outer, x), y: directed(outer, y), z: directed(outer, z), origin: pointAt(outer, origin) });
function inverse({ x, y, z, origin }: Place): Place {
  const turned: Place = { x: [x[0], y[0], z[0]], y: [x[1], y[1], z[1]], z: [x[2], y[2], z[2]], origin: [0, 0, 0] };
  return { ...turned, origin: directed(turned, origin).map((c) => -c) as P3 };
}
const placeOf = ({ origin, z, x }: Frame): Place => ({ x, y: [z[1] * x[2] - z[2] * x[1], z[2] * x[0] - z[0] * x[2], z[0] * x[1] - z[1] * x[0]], z, origin });

export interface ReadPlaced {
  file: string;
  part: ReadPart;
  at: Place; // of the part's own axes
}

export interface ReadJoint {
  name: string;
  kind: string;
  closes: boolean;
  free: boolean;
  sides: [string, string]; // the parts it joins, by their paths; "" for a frame of the file itself
  frames: [Place, Place]; // on either side as the design opens, each joint at its `at`
  limit: [number, number] | null; // degrees, or mm of a slide
  follows: { joint: string; ratio: number | null; perTurn: number | null } | null;
}

export interface ReadAssembly {
  title: string;
  notes: string[];
  parts: Map<string, ReadPlaced>; // by their paths: b2.p14 is p14 of the assembly b2
  joints: ReadJoint[];
}

// The parts that a name in a scene covers, by their paths: one part, or all of an assembly, the first of them the one in whose axes a point on the assembly is counted. A name under `loose` frees each of them by itself, so an assembly named there comes apart.
export function coveredBy(name: string, { parts }: ReadAssembly): string[] {
  const covered = [...parts.keys()].filter((path) => path === name || path.startsWith(`${name}.`));
  if (covered.length === 0) throw new Error(`nothing is called ${name}`);
  return covered;
}

const MOVING = ["at", "limit", "free", "follows", "ratio", "per_turn"];
const OPTIONS: Record<string, string[]> = { fixed: [], ball: [], revolute: MOVING, prismatic: MOVING, cylindrical: MOVING };

// Reads the file of an assembly, `<name>.asm.txt` of a design's files by name, with all it uses. Its first part or assembly stands at the origin or on a frame of the file; every other hangs on one joint to what already stands. A name stands above every line that uses it.
export function readAssembly(name: string, files: ReadonlyMap<string, string>): ReadAssembly {
  const file = `${name}.asm.txt`;
  const { title, lines } = blockOf("assembly", file, files);
  const define = naming();
  const frames = new Map<string, Place>();
  const used = new Map<string, { parts: Map<string, ReadPlaced>; at: Place | null }>(); // the parts by their paths in it
  const notes: string[] = [];
  const joints: ReadJoint[] = [];

  // A side of a joint: what the file calls it by, the path of the part and the frame, seen from that thing.
  const sideOf = (v: Value): { own: string; path: string; frame: Place } => {
    if (typeof v !== "string") throw new Error(`no frame ${JSON.stringify(v)}`);
    const own = frames.get(v);
    if (own) return { own: "", path: "", frame: own };
    const [first, ...rest] = v.split(".");
    const seat = rest.pop();
    const placed = used.get(first)?.parts.get(rest.join("."));
    const frame = seat === undefined ? undefined : placed?.part.frames.get(seat);
    if (!placed || !frame) throw new Error(`there is no frame ${v}`);
    return { own: first, path: [first, ...rest].join("."), frame: within(placed.at, placeOf(frame)) };
  };
  const standing = (own: string): Place => {
    if (own === "") return HERE;
    const thing = used.get(own)!;
    if (thing.at === null && own === used.keys().next().value) thing.at = HERE;
    if (thing.at === null) throw new Error(`${own} stands nowhere yet`);
    return thing.at;
  };

  const join = (id: string, closes: boolean, c: Call): void => {
    if (!(c.f in OPTIONS)) throw new Error(`unknown joint ${c.f}`);
    check(c, 2, ["same_way"], closes ? [] : ["offset_a", "offset_b", ...OPTIONS[c.f]]);
    if (c.named.get("same_way") !== "true" || (c.named.has("free") && c.named.get("free") !== "true")) throw new Error(`${id} says neither true nor nothing`);
    const slides = c.f === "prismatic";
    const offset = (k: string): Place => (c.named.has(k) ? placeOf(frameOf(c.named.get(k)!)) : HERE);
    const [a, b] = c.args.map(sideOf);
    const near = within(standing(a.own), within(a.frame, offset("offset_a")));
    const far = within(b.frame, offset("offset_b"));

    const at = c.named.get("at") ?? 0;
    if (typeof at !== "number" && !(typeof at === "object" && "degrees" in at)) throw new Error(`${id} stands at ${JSON.stringify(at)}`);
    if (at !== 0 && (typeof at === "number") !== slides) throw new Error(`${id} stands at the wrong unit`);
    const value = typeof at === "number" ? at : at.degrees;
    const limit = c.named.get("limit");
    if (limit !== undefined && !(typeof limit === "object" && "low" in limit && limit.turns !== slides && limit.low < limit.high && limit.low <= value && value <= limit.high)) throw new Error(`${id} stands outside its limit, or that is none`);
    const turn = (value * Math.PI) / 180;
    const moved: Place = slides ? { ...HERE, origin: [0, 0, value] } : { ...HERE, x: [Math.cos(turn), Math.sin(turn), 0], y: [-Math.sin(turn), Math.cos(turn), 0] };

    let follows: ReadJoint["follows"] = null;
    if (c.named.has("follows")) {
      const leader = joints.find((j) => j.name === c.named.get("follows"));
      if (!leader || leader.closes || leader.follows || !OPTIONS[leader.kind].includes("at")) throw new Error(`${id} follows ${JSON.stringify(c.named.get("follows"))}, which is no joint above it that follows none`);
      if (c.named.has("free")) throw new Error(`${id} follows a joint and is free`);
      const [is, not] = (leader.kind === "prismatic") === slides ? ["ratio", "per_turn"] : ["per_turn", "ratio"];
      if (c.named.has(not)) throw new Error(`${id} follows ${leader.name} by its ${not}`);
      const by = number(c.named.get(is));
      follows = { joint: leader.name, ratio: is === "ratio" ? by : null, perTurn: is === "ratio" ? null : by };
    } else if (c.named.has("ratio") || c.named.has("per_turn")) throw new Error(`${id} follows no joint`);

    if (b.own === "") throw new Error(`${id} joins nothing`);
    if (closes) standing(b.own);
    else {
      const thing = used.get(b.own)!;
      if (thing.at !== null) throw new Error(`${b.own} hangs on two joints`);
      thing.at = within(within(near, moved), inverse(far));
    }
    joints.push({
      name: define(id), kind: c.f, closes, free: c.named.has("free"), sides: [a.path, b.path], frames: [near, within(standing(b.own), far)],
      limit: limit === undefined ? null : [(limit as Span).low, (limit as Span).high], follows,
    });
  };

  readLines(file, lines, [
    [/^\/\/ (.*)$/, (m) => { notes.push(m[1]); }],
    [/^use (\w+) = part\("(\w+)\.part"\)$/, (m) => { used.set(define(m[1]), { parts: new Map([["", { file: m[2], part: readPart(m[2], files), at: HERE }]]), at: null }); }],
    [/^use (\w+) = assembly\("(\w+)\.asm"\)$/, (m) => { used.set(define(m[1]), { parts: readAssembly(m[2], files).parts, at: null }); }],
    [/^frame (\w+) = (.*)$/, (m) => { frames.set(define(m[1]), placeOf(frameOf(parse(m[2])))); }],
    [/^(joint|close) (\w+) = (.*)$/, (m) => { join(m[2], m[1] === "close", callOf(parse(m[3]))); }],
  ]);
  const parts = new Map([...used].flatMap(([own, { parts: held }]) => {
    const at = standing(own);
    return [...held].map(([path, p]): [string, ReadPlaced] => [path === "" ? own : `${own}.${path}`, { ...p, at: within(at, p.at) }]);
  }));
  return { title, notes, parts, joints };
}
