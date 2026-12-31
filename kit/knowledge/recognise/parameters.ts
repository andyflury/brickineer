// The parameters mined from official sets, each defined once, and the facts their values make.
import { byNumber } from "@brickineer/engine/knowledge/mine/order.ts";
import type { KnowledgeFact, Text } from "@brickineer/engine/knowledge/types.ts";
import type { Instance } from "./classes.ts";

const SAME = 0.05; // of a number's unit: values this close are one
const AGREE = 7 / 8; // share of the sets that show a value which is a rule
const SECOND = 1 / 3; // share of the sets above which another value they show is a choice and no exception
const INSIDE = 0.6; // share of the instances that lie in a range
const WIDTH = 3; // times its smallest value below which the largest of a range stays
export const SOURCE = "ldraw-omr"; // in sources.json

interface Parameter {
  class: string; // id in classes.json, where the value does not name one
  id: string; // the end of the fact's id
  unit?: "links" | null; // studs when left out; null: its values are words
  text: (key: string[], value: string) => Required<Text>; // `key` tells the values of one parameter apart; `value` is the word of a value in words
  parts: (key: string[], value: string) => string[];
}

const none = (): string[] => [];
const first = ([part]: string[]): string[] => [part];
const pair = (key: string): string => key.replace("-", ":");
// The article an English number is read with: an eight, an eleven, an eighteen.
const article = (n: string): string => (/^(?:8\d*|11|18)$/.test(n) ? "an" : "a");

const PARAMETERS = {
  // Differentials; keys: the case, or the case with the teeth of pinion and ring.
  pinionToAxle: {
    class: "open-differential", id: "pinion-to-axle", parts: first,
    text: ([cage, pinion, ring]) => ({ en: `The ${pinion} tooth pinion on the ${ring} tooth ring of differential ${cage} stands {value} from the line of its axles.`, de: `Das Zahnrad mit ${pinion} Zähnen am Zahnkranz mit ${ring} Zähnen des Differentials ${cage} steht {value} von der Linie seiner Achsen.` }),
  },
  firstBearing: {
    class: "open-differential", id: "first-bearing", parts: first,
    text: ([cage]) => ({ en: `The first bearing of a half shaft stands {value} from the middle of differential ${cage}.`, de: `Das erste Lager einer Halbachse steht {value} von der Mitte des Differentials ${cage}.` }),
  },
  differentialPinionToBearing: {
    class: "open-differential", id: "pinion-to-bearing", parts: none,
    text: () => ({ en: "The gear that drives a differential has its nearest bearing {value} away.", de: "Das Zahnrad, das ein Differential antreibt, hat sein nächstes Lager {value} entfernt." }),
  },
  halfShaftSpan: {
    class: "open-differential", id: "half-shaft-bearings", parts: none,
    text: () => ({ en: "The first and the last bearing of a half shaft stand {value} apart.", de: "Das erste und das letzte Lager einer Halbachse stehen {value} auseinander." }),
  },
  innerJoint: {
    class: "open-differential", id: "inner-joint", parts: none,
    text: () => ({ en: "The inner joint of a half shaft stands {value} from the middle of its differential.", de: "Das innere Gelenk einer Halbachse steht {value} von der Mitte ihres Differentials." }),
  },
  jointToJoint: {
    class: "open-differential", id: "joint-to-joint", parts: none,
    text: () => ({ en: "The inner and the outer joint of a half shaft stand {value} apart.", de: "Das innere und das äussere Gelenk einer Halbachse stehen {value} auseinander." }),
  },
  rimToRim: {
    class: "open-differential", id: "rim-to-rim", parts: none,
    text: () => ({ en: "The two rims a differential drives, of twin rims the outer ones, stand {value} apart, from origin to origin.", de: "Die zwei Felgen, die ein Differential antreibt, bei Zwillingsfelgen die äusseren, stehen {value} auseinander, von Nullpunkt zu Nullpunkt." }),
  },

  // Driving rings; keys: the ring, the catch, or the two pairs of teeth.
  joinerOfRing: {
    class: "clutch-gear-and-driving-ring", id: "joiner", unit: null, parts: (key, joiner) => [key[0], joiner],
    text: ([ring], joiner) => ({ en: `Driving ring ${ring} slides on joiner ${joiner}.`, de: `Schaltring ${ring} gleitet auf Verbinder ${joiner}.` }),
  },
  clutchGearToRing: {
    class: "clutch-gear-and-driving-ring", id: "clutch-gear", parts: first,
    text: ([ring]) => ({ en: `A clutch gear stands {value} from the middle of the joiner on which driving ring ${ring} slides.`, de: `Ein Kupplungszahnrad steht {value} von der Mitte des Verbinders, auf dem Schaltring ${ring} gleitet.` }),
  },
  catchToRing: {
    class: "clutch-gear-and-driving-ring", id: "to-ring", parts: first,
    text: ([catcher]) => ({ en: `The origin of changeover catch ${catcher} stands {value} from the axis of the driving ring it moves.`, de: `Der Nullpunkt von Schalthebel ${catcher} steht {value} von der Achse des Schaltrings, den er bewegt.` }),
  },
  ringToBearing: {
    class: "clutch-gear-and-driving-ring", id: "shaft-bearing", parts: first,
    text: ([ring]) => ({ en: `The shaft of driving ring ${ring} has its nearest bearing on either side {value} from the middle of the joiner.`, de: `Die Achse von Schaltring ${ring} hat auf jeder Seite ihr nächstes Lager {value} von der Mitte des Verbinders.` }),
  },
  pairsOnOneDistance: {
    class: "two-speed-gearbox", id: "shaft-distance", parts: none,
    text: ([a, b]) => ({ en: `The gear pairs ${pair(a)} and ${pair(b)} of a two-speed gearbox fit between the same two shafts, {value} apart.`, de: `Die Zahnradpaare ${pair(a)} und ${pair(b)} eines Getriebes mit zwei Gängen passen zwischen dieselben zwei Achsen, {value} auseinander.` }),
  },

  // Racks; keys: the rack and the pinion's teeth. A rack has one of the two heights, by `footOf` in classes.ts, so their facts share an id.
  pinionOverUnderside: {
    class: "rack-and-pinion", id: "pinion-to-rack", parts: first,
    text: ([rack, teeth]) => ({ en: `The axis of ${article(teeth)} ${teeth} tooth pinion runs {value} above the underside of rack ${rack}.`, de: `Die Achse eines Zahnrads mit ${teeth} Zähnen läuft {value} über der Unterseite von Zahnstange ${rack}.` }),
  },
  pinionOverAxleHoles: {
    class: "rack-and-pinion", id: "pinion-to-rack", parts: first,
    text: ([rack, teeth]) => ({ en: `The axis of ${article(teeth)} ${teeth} tooth pinion runs {value} above the middle of the axle holes in rack ${rack}.`, de: `Die Achse eines Zahnrads mit ${teeth} Zähnen läuft {value} über der Mitte der Achslöcher in Zahnstange ${rack}.` }),
  },
  rackPinionToBearing: {
    class: "rack-and-pinion", id: "pinion-to-bearing", parts: none,
    text: () => ({ en: "The pinion of a rack has its nearest bearing {value} away.", de: "Das Zahnrad einer Zahnstange hat sein nächstes Lager {value} entfernt." }),
  },
  armDirection: {
    class: "parallel-steering", id: "steering-arms", unit: null, parts: none,
    text: (_, way) => ({ en: `Steering arms stand ${way}.`, de: `Lenkhebel stehen ${way === STRAIGHT ? "gerade nach vorn oder nach hinten" : way}.` }),
  },
  steeringArm: {
    class: "parallel-steering", id: "steering-arm", parts: none,
    text: () => ({ en: "A steering arm is {value} long, from the kingpin to the link of the rack.", de: "Ein Lenkhebel ist {value} lang, vom Drehpunkt des Rads bis zur Lenkstange." }),
  },
  kingpins: {
    class: "parallel-steering", id: "kingpin-to-kingpin", parts: none,
    text: () => ({ en: "The two kingpins of a steered axle stand {value} apart.", de: "Die Drehpunkte der zwei gelenkten Räder stehen {value} auseinander." }),
  },
  rimToKingpin: {
    class: "parallel-steering", id: "rim-to-kingpin", parts: none,
    text: () => ({ en: "The origin of a steered wheel's rim stands {value} from the kingpin.", de: "Der Nullpunkt der Felge eines gelenkten Rads steht {value} von seinem Drehpunkt." }),
  },

  wormToBearing: {
    class: "worm-drive-long-worm", id: "worm-to-bearing", parts: none,
    text: () => ({ en: "The worm has its nearest bearing {value} away.", de: "Das Schneckenrad hat sein nächstes Lager {value} entfernt." }),
  },

  // Linear actuators; key: the actuator.
  bracket: {
    class: "large-linear-actuator", id: "bracket", unit: null, parts: (key, holder) => [key[0], holder],
    text: ([actuator], holder) => ({ en: `Bracket ${holder} holds the body of linear actuator ${actuator}.`, de: `Halter ${holder} hält das Gehäuse des Linearantriebs ${actuator}.` }),
  },
  pivotToBase: {
    class: "actuator-boom", id: "pivot-to-base-pin", parts: none,
    text: () => ({ en: "The pivot of the arm stands {value} from the pin that holds the actuator's body.", de: "Der Drehpunkt des Arms steht {value} vom Pin, der das Gehäuse des Linearantriebs hält." }),
  },
  pivotToRod: {
    class: "actuator-boom", id: "pivot-to-rod-pin", parts: none,
    text: () => ({ en: "The pivot of the arm stands {value} from the pin that holds the actuator's rod.", de: "Der Drehpunkt des Arms steht {value} vom Pin, der die Stange des Linearantriebs hält." }),
  },

  jointsOnOneShaft: {
    class: "universal-joint-pair", id: "joint-to-joint", parts: none,
    text: () => ({ en: "Two joints on one shaft stand {value} apart.", de: "Zwei Gelenke auf einer Achse stehen {value} auseinander." }),
  },

  springToPivot: {
    class: "trailing-or-swing-arm", id: "spring-to-pivot", parts: none,
    text: () => ({ en: "The pin of the shock absorber stands {value} from the pivot of the arm it carries.", de: "Der Pin des Stossdämpfers steht {value} vom Drehpunkt des Arms, den er trägt." }),
  },
  pivotToHub: {
    class: "trailing-or-swing-arm", id: "pivot-to-hub", parts: none,
    text: () => ({ en: "The arm is {value} long, from its pivot to the joint or the axle at the wheel.", de: "Der Arm ist {value} lang, von seinem Drehpunkt bis zum Gelenk oder zur Achse am Rad." }),
  },

  // Treads; key: the link.
  treadLinks: {
    class: "tread-drive", id: "links", unit: "links", parts: first,
    text: ([link]) => ({ en: `A tread of link ${link} has {value}.`, de: `Eine Raupenkette aus Kettenglied ${link} hat {value}.` }),
  },
  treadSpan: {
    class: "tread-drive", id: "sprocket-to-sprocket", parts: first,
    text: ([link]) => ({ en: `The outer sprockets of a tread of link ${link} stand {value} apart.`, de: `Die äusseren Kettenräder einer Raupenkette aus Kettenglied ${link} stehen {value} auseinander.` }),
  },

  fourBarCrank: {
    class: "four-bar-crank-rocker", id: "crank", parts: none,
    text: () => ({ en: "The crank is {value} long, from pivot to pivot.", de: "Die Kurbel ist {value} lang, von Drehpunkt zu Drehpunkt." }),
  },
  fourBarCoupler: {
    class: "four-bar-crank-rocker", id: "coupler", parts: none,
    text: () => ({ en: "The link between crank and rocker is {value} long, from pivot to pivot.", de: "Die Stange zwischen Kurbel und Schwinge ist {value} lang, von Drehpunkt zu Drehpunkt." }),
  },
  fourBarRocker: {
    class: "four-bar-crank-rocker", id: "rocker", parts: none,
    text: () => ({ en: "The rocker is {value} long, from pivot to pivot.", de: "Die Schwinge ist {value} lang, von Drehpunkt zu Drehpunkt." }),
  },
  fourBarGround: {
    class: "four-bar-crank-rocker", id: "ground", parts: none,
    text: () => ({ en: "The fixed pivots of crank and rocker stand {value} apart.", de: "Die festen Drehpunkte von Kurbel und Schwinge stehen {value} auseinander." }),
  },

  crankRadius: {
    class: "slider-crank", id: "crank", parts: none,
    text: () => ({ en: "The crank pin runs {value} from the axis of the crankshaft.", de: "Der Kurbelzapfen läuft {value} von der Achse der Kurbelwelle." }),
  },
  pistonRod: {
    class: "slider-crank", id: "rod", parts: none,
    text: () => ({ en: "The rod is {value} long, from the crank pin to the piston's joint.", de: "Die Stange ist {value} lang, vom Kurbelzapfen bis zum Gelenk des Kolbens." }),
  },
} satisfies Record<string, Parameter>;

export type ParameterName = keyof typeof PARAMETERS;
export const STRAIGHT = "straight fore and aft"; // the value of armDirection for arms square to the rack

interface Shown {
  value: number | string;
  hits: number;
  sets: string[]; // by number
}

const mostShown = (a: Shown, b: Shown): number => b.sets.length - a.sets.length || b.hits - a.hits || (a.value < b.value ? -1 : 1);

// The different values, those shown by most sets first. Numbers within SAME of a commoner one are that one.
function shown(list: { value: number | string; set: string }[]): Shown[] {
  const single = [...Map.groupBy(list, (x) => x.value)].map(([value, own]): Shown => ({ value, hits: own.length, sets: [...new Set(own.map((x) => x.set))] }));
  const out: Shown[] = [];
  for (const next of single.sort((a, b) => b.hits - a.hits || (a.value < b.value ? -1 : 1))) {
    const same = out.find((o) => (typeof o.value === "number" && typeof next.value === "number" ? Math.abs(o.value - next.value) <= SAME + 1e-9 : o.value === next.value));
    if (!same) out.push(next);
    else [same.hits, same.sets] = [same.hits + next.hits, [...new Set([...same.sets, ...next.sets])]];
  }
  for (const o of out) o.sets.sort(byNumber);
  return out.sort(mostShown);
}

// The facts of the instances, by id. What the sets show decides the kind of each, over the values that two sets show at least. The commonest is a rule, with every other value as an exception, when it is a word, or when AGREE of the sets show it and no more than SECOND of them another. Else a range runs between the smallest and the largest, when INSIDE of the instances lie in it and the largest stays below WIDTH times the smallest.
export function factsOf(instances: Instance[]): KnowledgeFact[] {
  const values = instances.flatMap((i) => i.values.map((v) => ({ ...v, set: i.set, class: v.class ?? PARAMETERS[v.of].class })));
  const facts = [...Map.groupBy(values, (v) => [v.of, v.class, ...v.key].join("|")).values()].flatMap((own): KnowledgeFact[] => {
    const [{ of, class: group, key }] = own;
    const parameter: Parameter = PARAMETERS[of];
    const all = shown(own);
    const common = all.filter((s) => s.sets.length >= 2);
    if (common.length === 0) return [];
    const [{ value: most, sets }, second] = common;
    const count = new Set(own.map((v) => v.set)).size;
    const kind = typeof most === "string" || (sets.length >= AGREE * count && (second?.sets.length ?? 0) <= SECOND * count) ? "rule" : "range";
    if (kind === "range" && common.length < 2) return [];
    const numbers = common.map((s) => s.value as number);
    const value = kind === "rule" ? most : ([Math.min(...numbers), Math.max(...numbers)] as [number, number]);
    const inside = kind === "rule" ? [common[0]] : all.filter((s) => (s.value as number) >= Math.min(...numbers) && (s.value as number) <= Math.max(...numbers));
    const hits = inside.reduce((n, s) => n + s.hits, 0);
    if (Array.isArray(value) && (hits < INSIDE * own.length || value[1] >= WIDTH * value[0])) return [];
    const word = typeof value === "string" ? value : "";
    return [{
      id: [group, ...key, parameter.id].join("-").toLowerCase(), class: group, parts: parameter.parts(key, word), kind, text: parameter.text(key, word), unit: parameter.unit === undefined ? "studs" : parameter.unit,
      evidence: [{
        source: SOURCE, basis: "sets", ...(typeof value === "string" ? {} : { value }),
        seen: {
          hits, of: own.length, sets: [...new Set(inside.flatMap((s) => s.sets))].sort(byNumber),
          exceptions: all.filter((s) => !inside.includes(s)).map((s) => ({ value: String(s.value), sets: s.sets })),
        },
      }],
    }];
  });
  return facts.sort((a, b) => (a.id < b.id ? -1 : 1));
}
