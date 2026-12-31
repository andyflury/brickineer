// The cables of a model: how far each has to reach from where it leaves its part to the nearest socket it fits, and whether there is a way.
import { cableOf, ribbonOf, socketsOf } from "../catalog/limits.ts";
import { worldPoint } from "../dsl/placement.ts";
import { kit } from "../kit.ts";
import { LDU_MM, length, mulVec, subVec, unit } from "../math.ts";
import type { Vec3 } from "../math.ts";
import { placeOf } from "./report.ts";
import type { Finding } from "./report.ts";
import { OUTSIDE, Rooms } from "./rooms.ts";
import { nameOf, refOf } from "./view.ts";
import type { ModelView, PartView } from "./view.ts";

const MAX_NAMED = 3; // cables the message names

interface Socket {
  part: PartView;
  at: Vec3;
}

const socketsIn = (view: ModelView): Socket[] => view.parts.flatMap((part) => socketsOf(part.catalog).map((at) => ({ part, at: worldPoint(part, at) })));

// The sockets that the cable of a part fits, the nearest to a point first.
const fitting = (sockets: Socket[], from: PartView, to: Vec3): (Socket & { ldu: number })[] =>
  sockets.filter((s) => s.part !== from && (from.catalog.motor || kit().parts.is(s.part.catalog).source))
    .map((s) => ({ ...s, ldu: Math.round(length(subVec(s.at, to))) })).sort((a, b) => a.ldu - b.ldu);

// One finding for all cables, the longest run first and before it those that find no socket. A run is the straight distance; what stands between is not looked at.
export function cableRuns(view: ModelView, cable: typeof cableOf = cableOf): Finding[] {
  const sockets = socketsIn(view);
  const runs = view.parts.flatMap((from) => {
    const own = cable(from.catalog);
    return own ? [{ from, nearest: fitting(sockets, from, worldPoint(from, own.exit))[0], cm: own.cm }] : [];
  }).sort((a, b) => (b.nearest?.ldu ?? Infinity) - (a.nearest?.ldu ?? Infinity) || 0); // two without a socket differ by NaN
  if (runs.length === 0) return [];
  const unmeasured = ", length not measured";
  const none = runs.every((r) => r.cm === null); // then it is said once for all
  const named = runs.slice(0, MAX_NAMED).map(({ from, nearest, cm }) => {
    if (!nearest) return `${nameOf(from)} finds no socket`;
    const most = cm === null ? "" : ` of ${Math.round((cm * 10) / LDU_MM)}`;
    return `${nameOf(from)} ${nearest.ldu} LDU${most} to ${nameOf(nearest.part)}${cm === null && !none ? unmeasured : ""}`;
  });
  return [{
    severity: "info", code: "cable-run",
    message: `cables to bridge in a straight line${none ? unmeasured : ""}: ${named.join("; ")}${runs.length > MAX_NAMED ? `; and ${runs.length - MAX_NAMED} more` : ""}`,
    parts: runs.map(({ from }) => refOf(from)),
    fix: "Compare each run with the cable itself, which also goes round what stands between, and add a battery box or a receiver where one finds no socket.",
  }];
}

// An error for each cable that no way leads out of its part to a socket it fits, or, where the model has none, to the outside. The way may be as narrow as the ribbon is thick, so what is refused has none.
export function shutInCables(view: ModelView): Finding[] {
  const cables = view.parts.flatMap((from) => {
    const ribbon = ribbonOf(from.catalog);
    return ribbon ? [{ ...ribbon, from, start: worldPoint(from, ribbon.start), way: mulVec(from.rotation, ribbon.way) }] : [];
  });
  if (cables.length === 0) return [];
  const rooms = new Rooms(view, Math.min(...cables.map((c) => c.thick)));
  const sockets = socketsIn(view);
  return cables.flatMap(({ from, start, way, thick, wide }): Finding[] => {
    const own = new Set<number | null>(rooms.around(start, wide / 2));
    const fits = fitting(sockets, from, start);
    if (fits.length === 0 ? own.has(OUTSIDE) : fits.some((s) => own.has(rooms.at(s.at)))) return [];
    const [socket] = fits;
    const free = own.has(OUTSIDE); // then it is the sockets that are shut in
    const [at, stop] = free ? [socket.at, rooms.first(socket.at, unit(subVec(start, socket.at)), socket.part)] : [start, rooms.first(start, way, from)];
    const location = placeOf(at);
    const what = free ? `the nearest socket it fits, on ${nameOf(socket.part)}` : "where it leaves,";
    return [{
      severity: "error", code: "cable-shut-in",
      message: `the cable of ${nameOf(from)} has no way to a socket: ${what} at ${location.join(" ")}, is shut in on every side for a cable ${Math.round(thick * 10) / 10} LDU thick`,
      parts: [from, ...(stop ? [stop] : [])].map(refOf),
      fix: `Open a way 1 stud wide and 1 plate high from there${stop ? `, where ${nameOf(stop)} stands before it` : ""}, or turn or move the part.`,
      location,
    }];
  });
}
