// What is seen of a model from its sides and above: the share of its outside that each shape and colour has, and the facts that official sets make of these shares.
import { categoryOf } from "../parts/category.ts";
import { NEUTRAL, plainColour } from "./colours.ts";
import { forEachTriangle } from "@brickineer/engine/catalog/geometry.ts";
import { COLOURS } from "@brickineer/engine/catalog/ldraw.ts";
import type { Library } from "@brickineer/engine/catalog/ldraw.ts";
import type { ModelView } from "@brickineer/engine/checks/view.ts";
import { compose } from "@brickineer/engine/dsl/placement.ts";
import type { Placement } from "@brickineer/engine/dsl/placement.ts";
import { ldrawId } from "@brickineer/engine/import/map.ts";
import type { LdrawDocument, LdrawRef } from "@brickineer/engine/import/parse.ts";
import { IDENTITY } from "@brickineer/engine/math.ts";
import type { KnowledgeFact, Text } from "@brickineer/engine/knowledge/types.ts";
import type { Looks, SeenPart, Shares } from "@brickineer/engine/knowledge/mine/shapes.ts";
import { byNumber } from "@brickineer/engine/knowledge/mine/order.ts";
import { SOURCE } from "../knowledge/recognise/parameters.ts";

const POINT = 4; // LDU between two points at which a side is looked at
const INHERIT = 16; // LDraw's colour for that of the line that places the section
const MAIN_COLOUR = 71; // which INHERIT is in the main section
const TURNED = [0.03, 0.985]; // an entry of its rotation between these turns a part off the axes

type Kind = "panel" | "beam" | "brick" | "plate" | "tile" | "slope";

// The kind of a part by its LDraw title: the first rule that matches decides.
const KINDS: [Kind | null, RegExp][] = [
  ["panel", /^(?:Technic (?:Panel|Slope|Mudguard|Wing)|Panel )/],
  ["beam", /^Technic (?:Beam|Connector Beam|Connector Block|Triangle|Brick\s+5 x\s+3)/],
  [null, /Gear|Turntable|Differential|Worm|Driving Ring|Transmission|Sprocket|Knob|Clutch|Pulley|Belt Wheel|Cam |Electric|Pneumatic|Linear Actuator|Hose|Flex-System|Motor|Shock Absorber/],
  ["plate", /^(?:Technic Plate|Plate|Wedge Plate|Wing|Bracket|Hinge Plate|Hinge Tile)/],
  ["tile", /^Tile/],
  ["slope", /^(?:Slope|Wedge)/],
  ["brick", /^(?:Technic Brick|Brick|Cylinder|Cone|Arch|Hinge Brick|Dish|Dome)/],
];
const kindOf = (title: string): Kind | null => KINDS.find(([, is]) => is.test(title.replace(/^[=~_|]+/, "")))?.[0] ?? null;

const HOSE = /hose|flex|string|cable|rubber|thread|rope/i; // in the name of a section that a hose generator wrote

// Every line of the file that places a part or draws a piece of one, in the frame of the model.
interface Line {
  dat: string;
  at: Placement;
  colour: number;
  counts: boolean; // false: a piece LDraw draws parts from, or in a hose; it hides what is behind it and is no part
}

function linesOf(doc: LdrawDocument, isPart: (dat: string) => boolean, titleOf: (dat: string) => string): Line[] {
  const refsOf = (section: string): LdrawRef[] => doc.files.get(section)!.steps.flat();
  const datOf = (r: LdrawRef): string => `${ldrawId(r.file)}.dat`;
  const isPiece = (dat: string): boolean => !isPart(dat) || titleOf(dat).startsWith("~");
  const isHose = (section: string): boolean => HOSE.test(section) && refsOf(section).every((r) => (doc.files.has(r.file) ? isHose(r.file) : isPiece(datOf(r))));
  const place = (section: string, at: Placement, colour: number, hose: boolean): Line[] => refsOf(section).flatMap((r) => {
    const own = { at: compose(at, r), colour: r.color === INHERIT ? colour : r.color };
    return doc.files.has(r.file) ? place(r.file, own.at, own.colour, hose || isHose(r.file)) : [{ dat: datOf(r), ...own, counts: !hose && isPart(datOf(r)) }];
  });
  return place(doc.main, { rotation: IDENTITY, position: [0, 0, 0] }, MAIN_COLOUR, false);
}

// Points, three numbers each, moved from a part's frame to where it stands.
function standing(points: number[], { rotation: r, position }: Placement): Float32Array {
  const out = new Float32Array(points.length);
  for (let i = 0; i < out.length; i += 3) for (let k = 0; k < 3; k += 1) out[i + k] = r[3 * k] * points[i] + r[3 * k + 1] * points[i + 1] + r[3 * k + 2] * points[i + 2] + position[k];
  return out;
}

// For each shape, a list of triangles in LDU, the points at which it is the nearest from the four sides and above.
function seenOf(shapes: Float32Array[]): number[] {
  const seen = shapes.map(() => 0);
  const [low, high] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]];
  for (const c of shapes) for (let i = 0; i < c.length; i += 1) {
    if (c[i] < low[i % 3]) low[i % 3] = c[i];
    if (c[i] > high[i % 3]) high[i % 3] = c[i];
  }
  // LDraw's y points down, so along it only the side of its lower end is looked at.
  for (const [axis, across, up, ...sides] of [[0, 2, 1, 1, -1], [1, 0, 2, 1], [2, 0, 1, 1, -1]]) for (const side of sides) {
    const [width, height] = [across, up].map((k) => Math.ceil((high[k] - low[k]) / POINT) + 1);
    const [left, top] = [across, up].map((k) => low[k] + POINT / 2); // the first point
    const depth = new Float32Array(width * height).fill(Infinity);
    const nearest = new Int32Array(width * height).fill(-1);
    for (const [n, s] of shapes.entries()) for (let i = 0; i < s.length; i += 9) {
      const ax = (s[i + across] - left) / POINT, bx = (s[i + 3 + across] - left) / POINT, cx = (s[i + 6 + across] - left) / POINT;
      const ay = (s[i + up] - top) / POINT, by = (s[i + 3 + up] - top) / POINT, cy = (s[i + 6 + up] - top) / POINT;
      const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
      if (Math.abs(area) < 1e-6) continue; // seen edge on
      for (let y = Math.max(0, Math.ceil(Math.min(ay, by, cy))); y <= Math.max(ay, by, cy); y += 1) for (let x = Math.max(0, Math.ceil(Math.min(ax, bx, cx))); x <= Math.max(ax, bx, cx); x += 1) {
        const b = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / area;
        const c = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / area;
        if (b < -1e-6 || c < -1e-6 || b + c > 1 + 1e-6) continue;
        const z = side * (s[i + axis] * (1 - b - c) + s[i + 3 + axis] * b + s[i + 6 + axis] * c);
        const at = y * width + x;
        if (z >= depth[at]) continue;
        depth[at] = z;
        nearest[at] = n;
      }
    }
    for (const n of nearest) if (n >= 0) seen[n] += 1;
  }
  return seen;
}

// The parts of a model file as `readDocument` gives it, each with what is seen of it. What the library lacks is seen nowhere.
export function seenParts(doc: LdrawDocument, library: Library): SeenPart[] {
  const isPart = (dat: string): boolean => /^parts\/(?!s\/)/.test(library.find(dat) ?? "");
  const titleOf = (dat: string): string => {
    const { title, isMovedTo } = library.read(dat)!;
    return isMovedTo === null ? title : titleOf(`${isMovedTo.replace(/\.dat$/i, "")}.dat`);
  };
  const clear = new Set([...(library.text(COLOURS) ?? "").matchAll(/^0 !COLOUR .*?\bCODE\s+(\d+).*\bALPHA\b/gm)].map((m) => Number(m[1])));
  const lines = linesOf(doc, isPart, titleOf);
  const triangles = new Map([...new Set(lines.map((l) => l.dat))].map((dat) => {
    const corners: number[] = [];
    forEachTriangle(library, dat, (a, b, c) => corners.push(...a, ...b, ...c));
    return [dat, corners];
  }));
  const seen = seenOf(lines.map((l) => standing(triangles.get(l.dat)!, l.at)));
  return lines.flatMap((l, i) => {
    if (!l.counts) return [];
    const title = titleOf(l.dat);
    const turned = l.at.rotation.some((v) => Math.abs(v) > TURNED[0] && Math.abs(v) < TURNED[1]);
    return [{ title, kind: kindOf(title), colour: plainColour(l.colour), clear: clear.has(l.colour), turned, seen: seen[i] }];
  });
}

const BODY = 0.1; // of the structure: what a colour that is none of them covers at least to be the body's

export function sharesOf(parts: SeenPart[]): Shares {
  const seen = (of: SeenPart[]): number => of.reduce((n, p) => n + p.seen, 0);
  const structure = parts.filter((p) => p.kind !== null);
  const [all, own] = [parts, structure].map((of) => seen(of) || 1); // 1: nothing is seen, and every share is 0
  const colours = [...Map.groupBy(structure, (p) => p.colour)].map(([colour, of]) => ({ neutral: NEUTRAL.includes(colour), colour, seen: seen(of) })).sort((a, b) => b.seen - a.seen || a.colour - b.colour);
  const bright = colours.filter((c) => !c.neutral);
  const main = bright.length > 0 && bright[0].seen >= BODY * own ? bright[0] : colours[0];
  const body = main?.seen ?? 0;
  const neutral = colours.filter((c) => c.neutral && c !== main).reduce((n, c) => n + c.seen, 0);
  const accent = bright.find((c) => c !== main)?.seen ?? 0;
  return {
    shaped: seen(structure.filter((p) => p.kind === "panel" || p.kind === "slope" || p.turned || p.title.includes("Bent"))) / own,
    panels: seen(parts.filter((p) => p.kind === "panel")) / all,
    bricks: seen(structure.filter((p) => p.kind !== "panel" && p.kind !== "beam")) / all,
    body: body / own, neutral: neutral / own, accent: accent / own, covered: (body + neutral + accent) / own,
    lamps: parts.filter((p) => p.clear).length,
  };
}

// For each panel with two holes or more, how many pins and axles sit in it.
export function panelsHeld(view: ModelView): number[] {
  const holders = new Map<string, Set<string>>(); // by the panel's id
  for (const p of view.parts) if (kindOf(p.catalog.ldrawTitle) === "panel" && p.catalog.connectors.filter((c) => c.type === "pin-hole" || c.type === "axle-hole").length >= 2) holders.set(p.id, new Set());
  for (const c of view.connections) if (c.relation === "mate") for (const [panel, other] of [[c.a, c.b], [c.b, c.a]]) {
    const { record, catalog } = view.part(other.part);
    if (["pins", "axles"].includes(categoryOf(catalog.name))) holders.get(panel.part)?.add(record);
  }
  return [...holders.values()].map((h) => h.size);
}

// For each pair of panels that are each other's mirror image and of which the model has one, how many it has of either, the fewer first.
export function panelPairs(view: ModelView): [fewer: number, more: number][] {
  const panels = view.parts.filter((p) => kindOf(p.catalog.ldrawTitle) === "panel");
  const pairs = new Map(panels.flatMap(({ part, catalog: { mirrorOf } }) => (mirrorOf === undefined ? [] : [[[part, mirrorOf].sort().join(), [part, mirrorOf]]] as const)));
  const count = (id: string): number => panels.filter((p) => p.part === id).length;
  return [...pairs.values()].map(([a, b]) => [Math.min(count(a), count(b)), Math.max(count(a), count(b))]);
}

interface Shown {
  set: string;
  value: number | string;
  inside: boolean; // shows what the fact says
}

const SHARES: { id: string; class: string; share: keyof Shares; every?: true; text: Required<Text> }[] = [ // every: the span holds every set
  { id: "shaped-share", class: "panel-bodywork", share: "shaped", text: { en: "Panels, slopes, bent beams and parts set at an angle make {value} of the visible beams, panels, bricks and plates.", de: "Paneele, Schrägsteine, gebogene Balken und schräg gesetzte Teile machen {value} der sichtbaren Balken, Paneele, Steine und Platten aus." } },
  { id: "panel-share", class: "panel-bodywork", share: "panels", text: { en: "Panels make {value} of what is seen of a set from the sides and above.", de: "Paneele machen {value} dessen aus, was man von den Seiten und von oben sieht." } },
  { id: "brick-share", class: "panel-bodywork", share: "bricks", every: true, text: { en: "Bricks, plates, tiles and slopes make {value} of what is seen.", de: "Steine, Platten, Fliesen und Schrägsteine machen {value} des Sichtbaren aus." } },
  { id: "scheme-share", class: "body-colour-scheme", share: "covered", text: { en: "One body colour, black and grey, and one accent colour cover {value} of the visible structure.", de: "Eine Farbe der Hülle, Schwarz und Grau und eine Akzentfarbe bedecken {value} der sichtbaren Bauteile." } },
  { id: "body-colour-share", class: "body-colour-scheme", share: "body", text: { en: "The body colour covers {value} of the visible structure.", de: "Die Farbe der Hülle bedeckt {value} der sichtbaren Bauteile." } },
  { id: "black-and-grey-share", class: "body-colour-scheme", share: "neutral", text: { en: "Black and grey cover {value} of the visible structure.", de: "Schwarz und Grau bedecken {value} der sichtbaren Bauteile." } },
  { id: "accent-share", class: "body-colour-scheme", share: "accent", text: { en: "The accent colour covers {value} of the visible structure.", de: "Die Akzentfarbe bedeckt {value} der sichtbaren Bauteile." } },
];

const hundredths = (v: number): number => Math.round(v * 100) / 100;

// The facts of the looks of official sets. A share's span runs from the tenth to the ninetieth of a hundred sets. What is not inside is an exception by its value, a share to the nearest .05, a pair of panels as "8:9". A fact that fewer than two sets show is none.
export function looksOf(sets: Looks[]): KnowledgeFact[] {
  const fact = (id: string, group: string, text: Required<Text>, shown: Shown[], value?: [number, number]): KnowledgeFact => {
    const setsOf = (of: Shown[]): string[] => [...new Set(of.map((s) => s.set))].sort(byNumber);
    const inside = shown.filter((s) => s.inside);
    const exceptions = [...Map.groupBy(shown.filter((s) => !s.inside), (s) => String(s.value))].sort(([a], [b]) => parseFloat(a) - parseFloat(b) || byNumber(a, b)).map(([v, of]) => ({ value: v, sets: setsOf(of) }));
    return { id, class: group, parts: [], kind: value ? "range" : "rule", text, unit: value ? "share" : null, evidence: [{ source: SOURCE, basis: "sets", ...(value && { value }), seen: { hits: inside.length, of: shown.length, sets: setsOf(inside), exceptions } }] };
  };
  const shares = SHARES.map(({ id, class: group, share, every, text }) => {
    const order = sets.map((s) => s.shares[share]).sort((a, b) => a - b);
    const [low, high] = (every ? [0, 1] : [0.1, 0.9]).map((q) => order[Math.round(q * (order.length - 1))]);
    return fact(id, group, text, sets.map(({ set, shares: { [share]: v } }) => ({ set, value: Math.round(v * 20) / 20, inside: v >= low && v <= high })), [hundredths(low), hundredths(high)]);
  });
  return [
    ...shares,
    fact("panel-fasteners", "panel-bodywork", { en: "At least two pins or axles hold a panel.", de: "Mindestens zwei Pins oder Achsen halten ein Paneel." }, sets.flatMap(({ set, held }) => held.map((n) => ({ set, value: n, inside: n >= 2 })))),
    fact("panel-pairs", "panel-bodywork", { en: "A panel with a mirror image comes in equal numbers of both, one for the left and one for the right.", de: "Ein Paneel mit einem Spiegelbild kommt gleich oft in beiden Formen vor, einmal für links und einmal für rechts." }, sets.flatMap(({ set, pairs }) => pairs.map(([fewer, more]) => ({ set, value: `${fewer}:${more}`, inside: fewer === more })))),
    fact("lamps-transparent", "lamps", { en: "A set shows its lamps as transparent parts.", de: "Ein Set zeigt seine Lampen mit durchsichtigen Teilen." }, sets.map(({ set, shares: { lamps } }) => ({ set, value: lamps, inside: lamps > 0 }))),
  ].filter((f) => f.evidence[0].seen!.sets.length >= 2);
}
