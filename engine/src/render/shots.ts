// Which views of a model a render shows, in which order, under which titles, and in how many pictures.
import { solveMotion } from "../checks/mechanism/sweep.ts";
import { worldBox } from "../checks/overlap.ts";
import type { Box } from "../checks/overlap.ts";
import { ModelView } from "../checks/view.ts";
import { toModelJson } from "../dsl/export.ts";
import type { Model } from "../dsl/model.ts";
import type { Vec3 } from "../math.ts";
import { directionOf } from "../viewer/app/framing.ts";
import { boxFocus, focusBox } from "./focus.ts";
import type { Focus } from "./focus.ts";

const SIDES = ["iso", "iso-back", "front", "right"];
const CLOSE = ["iso", "front"]; // of a pose or a focus asked for without views
const MAX_MOTORS = 5; // whose drives are shown in section
const PER_PICTURE = 12; // four rows, 2,080 px: a model sees at most 2,576 px unscaled
const COLUMNS = 3;
const MAX_NAME = 80; // characters of a picture's name

export interface ShotRequest {
  poses?: string[];
  focus?: string[]; // each a part's, submodel's or string's name, or a point "x,y,z" in studs, see focusBox
  distance?: number; // studs from the middle of a focus to the edge of its view
  views?: string[];
  bare?: boolean; // without covers
  camera?: string; // "azimuth,elevation" in degrees, see towardsCamera: one picture in perspective instead of views
}

export interface ShotBuild {
  pose: string | null; // null: the default build
  model: Model | null; // null for a model file, which holds no names and no motors
}

export interface Shot {
  build: number; // index of the build it shows
  title: string;
  view: string; // a view page.js knows
  focus: Focus | null; // null: the whole model
}

export const asksNothing = ({ poses = [], focus = [], views, camera }: ShotRequest): boolean => poses.length === 0 && focus.length === 0 && views === undefined && camera === undefined;

// The direction from the model towards the camera a request asks for, in display coordinates, or null for views: azimuth 0 looks at the front, 90 at the right side and 180 at the back; elevation is the angle above the table.
export function towardsCamera({ camera, poses = [], focus, distance, views }: ShotRequest): Vec3 | null {
  if (camera === undefined) return null;
  const other = focus !== undefined ? "--focus" : views !== undefined ? "--views" : distance !== undefined ? "--distance" : poses.length > 1 ? "a second --pose" : null;
  if (other !== null) throw new Error(`--camera goes with one --pose and with --bare, not with ${other}`);
  const angles = camera.split(",").map((t) => (t.trim() === "" ? NaN : Number(t)));
  const [azimuth, elevation] = angles;
  if (angles.length !== 2 || !angles.every(Number.isFinite) || Math.abs(elevation) >= 90) throw new Error("--camera takes an azimuth and an elevation in degrees, such as 139,18, the elevation between -90 and 90");
  return directionOf(azimuth, elevation).toArray();
}

// Two sections through the middle of each motor that drives something, across its axis where it lies and from above, framed round it and the gears of its train, or all parts of its shafts where it has no gear.
function sectionsOf(model: Model): Omit<Shot, "build">[] {
  const view = new ModelView(toModelJson(model));
  const motors = solveMotion(view).drivers.filter((d) => d.by === "motor").map((d) => {
    const motor = view.part(d.id);
    const turned = d.train!.shafts.flatMap((s) => s.parts).map((id) => view.part(id));
    const gears = turned.filter((p) => p.catalog.gear);
    return { motor, name: [motor.function ?? motor.label, motor.id].filter((t) => t).join(" "), axis: d.joint.axis, train: gears.length > 0 ? gears : turned };
  });
  const [shown, left] = [motors.slice(0, MAX_MOTORS), motors.slice(MAX_MOTORS)];
  return shown.flatMap(({ motor, name, axis, train }, k) => {
    const body = worldBox(motor.catalog, motor);
    const boxes: Box[] = [body, ...train.map((p) => worldBox(p.catalog, p))];
    const across = Math.abs(axis[0]) > Math.hypot(axis[1], axis[2]) ? "front" : "right";
    const more = k === shown.length - 1 && left.length > 0 ? `; not shown: ${left.map((m) => m.name).join(", ")}` : "";
    return [
      { title: `${name}: section from the ${across}`, view: across, focus: section(boxes, body, across === "front" ? 2 : 0) },
      { title: `${name}: section from above${more}`, view: "top", focus: section(boxes, body, 1) },
    ];
  });
}

// The box round `boxes`, one LDU deep along a world axis through the middle of `body`.
function section(boxes: Box[], body: Box, axis: number): Focus {
  const { centre, half } = boxFocus(boxes);
  const across = half.filter((_, i) => i !== axis);
  const at = (v: Vec3, value: number): Vec3 => v.map((w, i) => (i === axis ? value : w)) as Vec3;
  return { centre: at(centre, boxFocus([body]).centre[axis]), half: at(half, 0.5), reach: Math.max(...across) * 1.1 };
}

// The views asked for of each build: of each name in `focus`, else of the whole; without either and without poses four sides, the drives in section and every pose.
export function shotsOf(request: ShotRequest, builds: ShotBuild[]): Shot[] {
  const { focus = [], distance, views } = request;
  const shots = (build: number, of: string[], name?: string): Shot[] => {
    const at = name === undefined ? null : focusBox(builds[build].model, name, distance);
    return of.map((view) => ({ build, title: [builds[build].pose, name, view].filter((t) => t).join(", "), view, focus: at }));
  };
  if (asksNothing(request)) {
    const [{ model }, ...poses] = builds;
    return [...shots(0, SIDES), ...(model ? sectionsOf(model).map((s) => ({ build: 0, ...s })) : []), ...poses.flatMap((_, k) => shots(k + 1, ["iso"]))];
  }
  return builds.flatMap((_, k) => (focus.length > 0 ? focus.flatMap((name) => shots(k, views ?? CLOSE, name)) : shots(k, views ?? CLOSE)));
}

// The shots of each picture, in order.
export const picturesOf = (shots: Shot[]): Shot[][] => Array.from({ length: Math.ceil(shots.length / PER_PICTURE) }, (_, k) => shots.slice(k * PER_PICTURE, (k + 1) * PER_PICTURE));

export const columnsOf = (cells: number): number => (cells === 4 ? 2 : Math.min(cells, COLUMNS));

// The name of a request's picture without its ending: the model's, then "bare" without covers and the poses, focus names, views and camera asked for.
export function pictureName(model: string, { poses = [], focus = [], views = [], camera, bare }: ShotRequest): string {
  const asked = [poses, focus, views, camera === undefined ? [] : [camera]].filter((g) => g.length > 0).map((g) => g.map((n) => n.replace(/[^\p{L}\p{N}.+-]+/gu, "_")).join("+"));
  return [model, ...(bare ? ["bare"] : []), ...asked].join("-").slice(0, MAX_NAME);
}
