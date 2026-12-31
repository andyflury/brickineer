// The scene of a playable copy: the model on a table with a slider for each function, its strings on their drums, what touches, and the things that stand beside it.
import { worldBox } from "../checks/overlap.ts";
import type { Box } from "../checks/overlap.ts";
import { tableParts, tableY } from "../checks/stability.ts";
import type { ModelView, PartView } from "../checks/view.ts";
import type { Thing } from "../choices.ts";
import type { Model } from "../dsl/model.ts";
import { kit } from "../kit.ts";
import { addVec, dot, LDU_MM, mulVec, scaleVec, subVec, transpose } from "../math.ts";
import type { Vec3 } from "../math.ts";
import { partsNamed } from "../render/focus.ts";
import type { Language } from "../settings.ts";
import { heroView } from "../viewer/app/framing.ts";
import { STRINGS } from "../viewer/strings.ts";
import { drawnAt, mm, namedParts, pageAxes } from "./files.ts";
import type { PlayFunction, PlayMechanism, PlayString } from "./mechanism.ts";
import { hexOf, num } from "./partdown.ts";
import { placesFor } from "./places.ts";
import { around, standInsOf, UPRIGHT } from "./touch.ts";
import type { Solid } from "./touch.ts";

export interface Choice {
  things: Thing[]; // to pick up, in the order they get their places
  touch: string[]; // the names of the parts that touch them, as `render --focus` takes them
  load: string | null; // the name of the parts a weight hangs under
}

export interface LeftOut {
  thing: Thing | "load";
  why: string;
}

// The page's format.
const PAGE = { format: "2.0", title: "Try it", show: "world", physics: 6, result: "simulated", place: { like: "desk", without: ["mug", "pencil", "pencil_cup", "book_stack", "desk_plant"] } };
const SECONDS = 30;
const MOST_SLIDERS = 4; // of a scene, which the page refuses with more
const TITLE = 54; // characters of the title of one of several scenes, at most
const LONG = 1000; // characters of a line above which it is broken up

const RATE_PLACES = 6;
const FORCE_PLACES = 3;
const SHORT = 20; // degrees or mm of a slider under which it moves by tenths
const ROPE = 0.8; // mm
const STRING = "#333333";

// The things to pick up, mm and g, each standing on its origin; the brick is the kit's. size: the room it takes; of an egg the page does not say it, and a hen's egg is taken.
const KINDS: Record<Exclude<Thing, "brick">, { size: Vec3; prop: object }> = {
  block: { size: [40, 40, 40], prop: { shapes: [{ box: [40, 40, 40], at: [0, 0, 20], round: 2 }], material: "wood", color: "#c98f4e", grams: 32 } },
  ball: { size: [40, 40, 40], prop: { shapes: [{ ball: 40, at: [0, 0, 20] }], material: "ABS", color: "#ffffff", grams: 2.7, bounce: 0.8 } },
  egg: { size: [60, 45, 45], prop: { model: "egg", grams: 20 } },
};
const kindOf = (thing: Thing): { size: Vec3; prop: object } => (thing === "brick" ? kit().looks.brick : KINDS[thing]);
const WEIGHT = { across: 30, tall: 24, string: 20, room: 50 }; // mm

const LOPSIDED = 25; // LDU by which a model has to reach further out to one side than to the other to be looked at from there
const LOWEST = 5; // degrees above level of the camera
const HIGHEST = 12;
const MARGIN = 1.4; // width of the picture over that of what it shows
const ASPECT = 1.6; // of the picture
const DEGREES = 180 / Math.PI;

const rounded = (v: number, places = 2): number => Number(num(v, places));
const point = (v: Vec3): Vec3 => mm(pageAxes(v)).map((x) => rounded(x)) as Vec3;
const isSlide = (f: Pick<PlayFunction, "unit">): boolean => f.unit === "LDU";
const perUnit = (f: Pick<PlayFunction, "unit">): number => (isSlide(f) ? LDU_MM : 1);

// The degrees about x, then y, then z that turn the page's axes to these.
function turnOf(axes: Solid["axes"]): Vec3 {
  const [a, b, c] = axes.map(pageAxes);
  const y = Math.asin(Math.max(-1, Math.min(1, -a[2])));
  const [x, z] = Math.abs(a[2]) < 1 - 1e-9 ? [Math.atan2(b[2], c[2]), Math.atan2(a[1], a[0])] : [0, Math.atan2(-b[0], b[1])];
  return [x, y, z].map((v) => rounded(v * DEGREES)) as Vec3;
}

// A stand-in as the page writes it, in the axes of its part.
function shapeText({ round, centre, axes, half }: Solid): object {
  const [a, b, c] = half.map((v) => rounded(2 * v * LDU_MM));
  const turn = turnOf(axes);
  return { ...(round ? { cylinder: [a, c] } : { box: [a, b, c] }), at: point(centre), ...(turn.some((v) => v !== 0) ? { turn } : {}) };
}

// JSON with a line for each entry of what would be a long line.
function written(value: unknown): string {
  const short = JSON.stringify(value);
  if (short.length <= LONG || typeof value !== "object" || value === null) return short;
  const [open, close, entries] = Array.isArray(value) ? ["[", "]", value.map(written)] : ["{", "}", Object.entries(value).map(([k, v]) => `${JSON.stringify(k)}:${written(v)}`)];
  return `${open}\n${entries.join(",\n")}\n${close}`;
}

// How far a function's slider goes, in the unit it shows.
export interface Slide {
  name: string;
  from: number;
  to: number;
  unit: "°" | "mm";
}

interface Slider {
  name: string;
  id: string;
}

// The sliders in their order, cut into as few scenes as hold them with those in `always`, which stand in each, and as evenly as they go.
function cut(sliders: Slider[], always: Slider[]): Slider[][] {
  const scenes = Math.max(1, Math.ceil(sliders.length / (MOST_SLIDERS - always.length)));
  const from = (i: number): number => Math.ceil((i * sliders.length) / scenes);
  return Array.from({ length: scenes }, (_, i) => [...sliders.slice(from(i), from(i + 1)), ...always]);
}

// The names of a scene's sliders, as many as fit; an ellipsis stands for the rest.
function titleOf(names: string[]): string {
  const whole = names.join(", ");
  if (whole.length <= TITLE) return whole;
  const kept = names.map((_, i) => `${names.slice(0, i + 1).join(", ")}, …`).findLast((title) => title.length <= TITLE);
  return kept ?? `${names[0].slice(0, TITLE - 1).trimEnd()}…`;
}

// A slider for each function and what it asks of its joint: its own value, or 0 in a scene without that slider, and the share of each other joint that moves this one too.
function controls({ functions }: PlayMechanism): { slides: Slide[]; sliders: Slider[]; electronics: (shown: Slider[]) => object; joints: object } {
  const heard = [...new Set(functions.flatMap((f) => f.also.map((x) => x.joint)))];
  const stepOf = (f: PlayFunction): number => ((f.range[1] - f.range[0]) * perUnit(f) < SHORT ? 0.1 : 1);
  const slides = functions.map((f): Slide => {
    const [low, high] = f.range.map((v) => (v * perUnit(f)) / stepOf(f));
    return { name: f.name, from: rounded(Math.ceil(low - 1e-6) * stepOf(f)), to: rounded(Math.floor(high + 1e-6) * stepOf(f)), unit: isSlide(f) ? "mm" : "°" };
  });
  const sliders = slides.map(({ name, from, to, unit }, i) => ({ name, id: `to_${functions[i].joint}`, range: [from, to], value: 0, step: stepOf(functions[i]), unit }));
  const outputsWith = (shown: Slider[]): object[] => functions.map((f, i) => ({
    motor: f.joint,
    to: [shown.includes(sliders[i]) ? sliders[i].id : "0", ...f.also.map(({ joint, per }) => {
      const share = (per * perUnit(f)) / perUnit(functions.find((x) => x.joint === joint)!);
      return `${share < 0 ? "-" : "+"} ${num(Math.abs(share), RATE_PLACES)} * at_${joint}`;
    })].join(" "),
    speed: `${num(f.speed * perUnit(f))} ${isSlide(f) ? "mm" : "deg"}/s`,
    most: `${num(f.most, FORCE_PLACES)} ${isSlide(f) ? "N" : "N·m"}`,
  }));
  return {
    slides, sliders,
    electronics: (shown) => ({ ...(heard.length > 0 ? { sensors: Object.fromEntries(heard.map((joint) => [`at_${joint}`, { joint }])) } : {}), loop: {}, outputs: outputsWith(shown) }),
    joints: Object.fromEntries(functions.map((f) => [f.joint, { sound: "motor" }])),
  };
}

// The scene's file, how far its sliders go, and what of the choice it leaves out. `look`: the direction towards the camera that the model exports as its view, null for the viewer's own. `poses`: as playMechanism was given them. Things that nothing could pick up and a name the model lacks are refused.
export function sceneTab(model: Model, view: ModelView, mechanism: PlayMechanism, choice: Choice, language: Language, look: Vec3 | null, poses: ModelView[] = []): { text: string; slides: Slide[]; leftOut: LeftOut[] } {
  const { bodies, joints, strings } = mechanism;
  if (choice.things.length > 0 && choice.touch.length === 0) throw new Error(`nothing could pick up the ${choice.things.join(", ")}: name the parts that touch them`);
  const named = (name: string): PartView[] => {
    const keys = new Set(partsNamed(model, name).map((p) => p.key));
    return view.parts.filter((p) => keys.has(p.record));
  };
  const touching = [...new Set(choice.touch.flatMap(named))];
  const under = choice.load === null ? [] : named(choice.load);

  const table = tableY(view);
  const onTable = ([x, y, z]: Vec3): Vec3 => point([x, y - table, z]);
  const parts = namedParts(view, mechanism);
  const seats = parts.map(([main]) => drawnAt(main.p).at);
  // A point on a body, as the page counts it from the main part of the body.
  const on = (body: number, q: Vec3): [string, ...Vec3] => [`b${body + 1}`, ...point(mulVec(transpose(seats[body].rotation), subVec(q, seats[body].position)))];

  const touches = new Set([...tableParts(view), ...touching]);
  const standIns = Object.fromEntries(parts.flatMap((own, k) => own.map(({ name, p }) => [`b${k + 1}.${name}`, touches.has(p) ? standInsOf(drawnAt(p).own).map(shapeText) : []])));

  // A string over its points; one that a drum winds comes from the axis of the drum.
  const ropeOf = ({ points, color, drum }: PlayString): object => {
    const rope = { color: hexOf(color), d: ROPE };
    const path = (list: PlayString["points"]): object[] => list.map(({ body, at }) => on(body, at));
    if (!drum) return { path: path(points), ...rope };
    const { point: q, axis } = joints.find((j) => j.name === drum.joint)!;
    const [{ body: wound, at: start }] = points;
    const middle = addVec(q, scaleVec(axis, dot(subVec(start, q), axis)));
    return { path: [on(wound, middle), ...path(points.slice(points.findIndex(({ body }) => body !== wound)))], ...rope, winds: { joint: drum.joint, d: rounded(2 * drum.radius * LDU_MM), way: drum.way } };
  };
  const ropes = strings.map(ropeOf);
  // What hangs on a string alone is named by its main part, to which its others are fixed: the page frees every part that a loose name covers from all the others.
  const loose = strings.flatMap(({ carries }) => (carries === null ? [] : [`b${carries + 1}.b`]));

  const { slides, sliders, electronics, joints: sounds } = controls(mechanism);
  const always: Slider[] = []; // in every scene, because what they set stands in every one
  const props: Record<string, object> = {};
  const leftOut: LeftOut[] = [];
  const boxes = view.parts.map((p) => ({ body: bodies.findIndex((b) => b.parts.includes(p.id)), ...worldBox(p.catalog, p) }));
  const shown: Box[] = [...boxes];

  // The weight on its string, under the lowest of the named parts and all of its body that stands below that.
  let weight: { body: number; solid: Solid } | null = null;
  if (under.length > 0) {
    const { body, min, max } = under.map((p) => boxes[view.parts.indexOf(p)]).reduce((a, b) => (b.max[1] > a.max[1] ? b : a));
    const [x, z] = [0, 2].map((i) => (min[i] + max[i]) / 2);
    const beneath = (by: number, own: boolean): Box[] => boxes.filter((b) => (b.body === body) === own && b.min[0] < x + by && b.max[0] > x - by && b.min[2] < z + by && b.max[2] > z - by);
    const start = Math.max(...beneath(0, true).map((b) => b.max[1]));
    const [r, h] = [WEIGHT.across, WEIGHT.tall].map((v) => v / 2 / LDU_MM);
    const floor = Math.min(table, ...beneath(r, false).filter((b) => b.max[1] > start + 1).map((b) => Math.max(start, b.min[1])));
    const room = Math.floor((floor - start) * LDU_MM);
    if (room < WEIGHT.room) leftOut.push({ thing: "load", why: `there is ${room} mm of room below it, and the weight on its string needs ${WEIGHT.room}` });
    else {
      weight = { body, solid: { round: true, centre: [x, start + WEIGHT.string / LDU_MM + h, z], axes: UPRIGHT, half: [r, r, h] } };
      shown.push(around(weight.solid));
      props.load = { shapes: [{ cylinder: [WEIGHT.across, WEIGHT.tall], color: "#6b7075" }], material: "1018 steel", grams: "load_g", at: onTable(weight.solid.centre) };
      ropes.push({ path: [on(body, [x, start, z]), ["load", 0, 0, WEIGHT.tall / 2]], color: STRING, d: ROPE });
      const load = { name: STRINGS[language].load, id: "load_g", range: ["5 g", "1000 g"], value: "50 g", step: "5 g", shownAs: "mass (g)", on: "load" };
      always.push(load);
    }
  }

  const places = choice.things.length === 0 ? [] : placesFor({ view, poses, mechanism, touching, weight, sizes: choice.things.map((t) => scaleVec(kindOf(t).size, 1 / LDU_MM)) });
  for (const [i, place] of places.entries()) {
    const thing = choice.things[i];
    if (typeof place === "string") {
      leftOut.push({ thing, why: place });
      continue;
    }
    const { centre: [x, , z] } = place.solid;
    const many = choice.things.filter((t) => t === thing).length > 1;
    props[many ? `${thing}${choice.things.slice(0, i + 1).filter((t) => t === thing).length}` : thing] = { ...kindOf(thing).prop, at: onTable([x, table, z]), turn: [0, 0, rounded(place.degrees)] };
    shown.push(around(place.solid));
  }

  // The camera sees the model and what stands beside it. It looks from the front, the place having its wall at the back: as far round as the model's own view, or else the viewer's, on the side to which what moves reaches further out than what stands, or on that of the view where it reaches alike.
  const [low, high] = ([[Math.min, "min"], [Math.max, "max"]] as const).map(([end, k]) => [0, 1, 2].map((i) => end(...shown.map((b) => b[k][i]))) as Vec3);
  const [wide, tall, deep] = subVec(high, low);
  const [x, y, z] = heroView({ heroView: look }).normalize();
  const [stands, moves] = [boxes.filter((b) => b.body === 0), boxes.filter((b) => b.body > 0)].map((own) => Math.min(...own.map((b) => b.min[0])) + Math.max(...own.map((b) => b.max[0])));
  const side = Math.sign(Math.abs(moves - stands) > LOPSIDED ? moves - stands : x) || 1;
  const camera = {
    from: [side * Math.atan2(Math.abs(x), Math.abs(z)), Math.asin(y)].map((v, i) => rounded(i === 0 ? v * DEGREES : Math.min(HIGHEST, Math.max(LOWEST, v * DEGREES)), 0)),
    at: onTable(scaleVec(addVec(low, high), 0.5)).map((v) => rounded(v, 0)),
    span: rounded(MARGIN * LDU_MM * Math.max(Math.hypot(wide, deep), ASPECT * tall), 0),
  };

  const shares = cut(sliders, always);
  const tab = {
    ...PAGE, about: STRINGS[language].playingAbout,
    design: { at: [0, 0, 0], ...(loose.length > 0 ? { loose } : {}), flexible: bodies.map((_, k) => `b${k + 1}`), standIns },
    joints: sounds, props, ...(ropes.length > 0 ? { ropes } : {}), camera,
    scenes: shares.map((own) => ({ title: shares.length === 1 ? STRINGS[language].playing : titleOf(own.filter((s) => !always.includes(s)).map((s) => s.name)), seconds: SECONDS, sliders: own, electronics: electronics(own), steps: [] })),
  };
  return { text: `${written(tab)}\n`, slides, leftOut };
}
