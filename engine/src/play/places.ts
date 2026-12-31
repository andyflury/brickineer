// Where the things to pick up stand beside a model: where its sliders bring what touches them, and out of the way of each slider moved alone.
import type { State } from "../checks/mechanism/solver.ts";
import { against, coordsOf, solveMotion } from "../checks/mechanism/sweep.ts";
import { worldBox } from "../checks/overlap.ts";
import { tableY } from "../checks/stability.ts";
import type { ModelView, PartView } from "../checks/view.ts";
import { LDU_MM } from "../math.ts";
import type { Vec3 } from "../math.ts";
import { drawnAt } from "./files.ts";
import { wayUp } from "./mechanism.ts";
import type { PlayMechanism } from "./mechanism.ts";
import { bottomOf, isClear, lowPoints, movedBy, placedAt, standingBox, standInsOf } from "./touch.ts";
import type { Solid } from "./touch.ts";

const GAP = 10 / LDU_MM; // LDU a thing keeps from the model, from another thing and from the way of a slider
const PASS = 5 / LDU_MM; // LDU below the top of a thing to which what touches it has to come down
const SUNK = 1 / LDU_MM; // LDU below the table to which it may
const TURNS = [30, -30, 60, -60]; // degrees to the left of where the touching parts stand, in the order they are tried
const LEAN = 0.01; // sine of the lean below which an axis is vertical
const PAIRED = 24; // positions of a slider that are looked at together with those of another
const DEGREES = 180 / Math.PI;

export interface Place {
  solid: Solid; // the room the thing takes, LDU
  degrees: number; // it is turned about the vertical, counter-clockwise from above
}

interface Beside {
  view: ModelView;
  poses: ModelView[]; // as playMechanism was given them
  mechanism: PlayMechanism;
  touching: PartView[]; // the parts that are to pick the things up
  weight: { body: number; solid: Solid } | null; // that hangs under a body of the page
  sizes: Vec3[]; // of the things, LDU, the height last
}

// The place of each thing, or why it has none.
export function placesFor({ view, poses: further, mechanism, touching, weight, sizes }: Beside): (Place | string)[] {
  const { bodies, joints, functions } = mechanism;
  const { analysis, drivers } = solveMotion(view, [view, ...further]);
  const { mech } = analysis;
  const table = tableY(view);
  const inMm = (v: number): number => Math.round(v * LDU_MM);
  const base = mech.bodyOf(bodies[0].parts[0]);
  const up = wayUp(mechanism);
  const onString = (page: number): number | undefined => up(page).findLast((j) => j.kind === "fixed")?.a; // the body that a string which holds this one last runs over
  const at = ({ moves }: State, { body, solid }: { body: number; solid: Solid }): Solid => movedBy(solid, against(moves[base], moves[body]));

  const grips = touching.flatMap((p) => {
    const { own, at: stands } = drawnAt(p);
    const page = bodies.findIndex(({ parts }) => parts.includes(p.id));
    return standInsOf(own).map((s) => ({ page, body: mech.bodyOf(p.id), solid: placedAt(s, stands) }));
  });
  if (grips.some(({ page }) => onString(page) !== undefined)) return sizes.map(() => "what touches it hangs on a string, and where a string swings is not worked out");
  const swung = weight ? [{ body: mech.bodyOf(bodies[onString(weight.body) ?? weight.body].parts[0]), solid: weight.solid }] : [];

  const runs = functions.map((f) => {
    const [run] = drivers.find((d) => d.id === f.driver)!.runs;
    return { joint: joints.find((j) => j.name === f.joint)!, range: f.range, states: run.states, coords: coordsOf(mech, run), ways: [...grips, ...swung].map((x) => run.states.map((s) => at(s, x))) };
  });
  type Slider = (typeof runs)[number];
  const turning = runs.find(({ joint: { kind, axis }, joint }) => kind === "revolute" && Math.hypot(axis[0], axis[2]) <= LEAN && grips.every(({ page }) => up(page).includes(joint)));

  // The touching parts by their bodies in a state, the body that stays highest last.
  const held = (s: State): { solids: Solid[]; bottom: number }[] => [...Map.groupBy(grips, (g) => g.page).values()].map((own) => {
    const solids = own.map((g) => at(s, g));
    return { solids, bottom: Math.max(...solids.map(bottomOf)) };
  }).sort((a, b) => b.bottom - a.bottom);
  const some = (states: State[]): State[] => states.filter((_, i) => i % Math.ceil(states.length / PAIRED) === 0 || i === states.length - 1);
  const lowering = runs.filter((r) => r !== turning);
  const poses = [mech.built(), ...lowering.flatMap((r) => r.states), ...lowering.flatMap((a, i) => lowering.slice(i + 1).flatMap((b) => {
    if (a.coords.some((c) => b.coords.includes(c))) return [];
    return some(a.states).flatMap((s) => some(b.states).map((t) => mech.combine(s, a.coords, t)));
  }))].map(held).filter(([lowest]) => lowest.bottom <= table + SUNK);
  // Where one slider or two together bring all of these bodies lowest, each with the middle of what of it comes down furthest.
  const down = poses.reduce((best, x) => (x.at(-1)!.bottom > best.at(-1)!.bottom ? x : best)).map(({ solids, bottom }) => {
    const tips = solids.flatMap(lowPoints).filter((q) => q[1] >= bottom - PASS);
    const [x, z] = [0, 2].map((i) => (Math.min(...tips.map((q) => q[i])) + Math.max(...tips.map((q) => q[i]))) / 2);
    return { bottom, x, z };
  });
  const deepest = Math.max(...poses.map(([lowest]) => lowest.bottom));

  const standing = [...view.parts.map((p) => standingBox(p.catalog, p)), ...(weight ? [weight.solid] : [])];
  const isFree = ({ solid }: Place): boolean => standing.every((s) => isClear(solid, [s], GAP));
  const isPassed = ({ solid }: Place, { ways }: Slider): boolean => ways.some((way) => way.some((s, i) => !isClear(solid, i + 1 < way.length ? [s, way[i + 1]] : [s], GAP)));
  const foot = bodies[0].parts.map((id) => worldBox(view.part(id).catalog, view.part(id)));
  const [cx, , cz] = turning?.joint.point ?? [0, 1, 2].map((i) => (Math.min(...foot.map((b) => b.min[i])) + Math.max(...foot.map((b) => b.max[i]))) / 2);

  return sizes.map(([long, wide, tall]) => {
    const reaching = down.filter(({ bottom }) => bottom >= table - tall + PASS);
    if (reaching.length === 0) return `it is ${inMm(tall)} mm high, and what touches it comes down to ${inMm(table - deepest)} mm above the table`;
    const [x, z] = (["x", "z"] as const).map((k) => reaching.reduce((sum, b) => sum + b[k], 0) / reaching.length);
    const [out, ahead] = [Math.hypot(x - cx, z - cz), Math.atan2(z - cz, x - cx) * DEGREES];
    const turned = (by: number): Place => {
      const [c, s] = [Math.cos((ahead + by) / DEGREES), Math.sin((ahead + by) / DEGREES)];
      return { degrees: ahead + by, solid: { round: false, centre: [cx + out * c, table - tall / 2, cz + out * s], axes: [[c, 0, s], [-s, 0, c], [0, -1, 0]], half: [long / 2, wide / 2, tall / 2] } };
    };
    // A turn to the left is one about the upward axis, and LDraw's y points down.
    const round = turning ? TURNS.filter((by) => turning.range[0] <= -by * turning.joint.axis[1] && -by * turning.joint.axis[1] <= turning.range[1]).map(turned) : [];
    // Where nothing turns, or the turning itself passes every place, only the place straight ahead is left.
    const place = !turning || round.every((p) => isPassed(p, turning)) ? [turned(0)].find(isFree) : round.find((p) => isFree(p) && !runs.some((r) => isPassed(p, r)));
    if (!place) return `every place for it is taken, or less than ${inMm(GAP)} mm from the model or from the way of a slider`;
    standing.push(place.solid);
    return place;
  });
}
