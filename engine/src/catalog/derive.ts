// Connectors derived from LDraw hole primitives that the shadow library leaves without a connector.
import type { Library } from "./ldraw.ts";
import { dedupe, direction, roundVec } from "./connectors.ts";
import type { Connector } from "./connectors.ts";
import { forEachTriangle } from "./geometry.ts";
import type { Evidence } from "./geometry.ts";
import { round } from "../geometry/holes.ts";
import { across, dot, mulVec, pointAlong, polar } from "../math.ts";
import type { Vec3 } from "../math.ts";

export const DERIVED = "derived:"; // source prefix of a derived connector, followed by the primitive file

const MOUTH = 10; // LDU: a primitive shorter than this along its axis is a hole mouth, not a bore
const MODULE = 20; // LDU: depth of a hole whose far end the primitives do not show
const LINE = 0.75; // LDU off a mouth's axis that still counts as its line
const ONE_SIDED = new Set(["connhol3.dat"]); // bores closed at their far end

// Extent of the primitive's mesh along its axis, relative to its origin.
function extent(lib: Library, e: Evidence): [number, number] {
  let lo = Infinity;
  let hi = -Infinity;
  forEachTriangle(lib, e.primitive, (a, b, c) => {
    for (const v of [a, b, c]) {
      const along = dot(mulVec(e.mat, v), e.axis);
      lo = Math.min(lo, along);
      hi = Math.max(hi, along);
    }
  });
  return lo <= hi ? [lo, hi] : [0, 0];
}

// A unit vector perpendicular to axis, from the primitive's X column.
function refOf(e: Evidence): Vec3 {
  const x: Vec3 = [e.mat[0], e.mat[3], e.mat[6]];
  const r = across(x, e.axis);
  const n = Math.hypot(...r);
  if (n > 1e-6) return [r[0] / n, r[1] / n, r[2] / n];
  return Math.abs(e.axis[1]) < 0.9 ? [e.axis[2], 0, -e.axis[0]].map((v) => v / Math.hypot(e.axis[2], e.axis[0])) as Vec3 : [1, 0, 0];
}

function hole(e: Evidence, mouth: Vec3, axis: Vec3, length: number, through: boolean, piece: number | undefined): Connector {
  let base = mouth;
  let dir = axis;
  if (through && (roundVec(axis).find((a) => a !== 0) ?? 1) < 0) {
    base = pointAlong(mouth, length, axis);
    dir = [-axis[0], -axis[1], -axis[2]];
  }
  const pin = e.kind === "pin-hole";
  const secs = !pin ? `A 6 ${round(length)}` : through && Math.abs(length - MODULE) < 0.5 ? "R 8 2 R 6 16 R 8 2" : `R 8 2 R 6 ${round(length - 2)}`;
  return {
    type: pin ? "pin-hole" : "axle-hole",
    base: roundVec(base),
    mid: roundVec(pointAlong(base, length / 2, dir)),
    axis: direction(dir),
    ref: direction(refOf(e)),
    length: round(length),
    gender: "F",
    through,
    secs,
    group: null,
    source: `${DERIVED}${e.primitive}`,
    body: piece,
  };
}

// Hole connectors for pin-hole and axle-hole primitives: a bore primitive spans its own mesh; two mouths facing each other on one line within a module bound a through hole; a lone mouth opens a blind hole one module deep. `body` of each is the piece that holds its primitives, none where its two mouths are of two pieces.
export function deriveHoles(lib: Library, evidence: Evidence[]): Connector[] {
  const out: Connector[] = [];
  const mouths: Evidence[] = [];
  for (const e of evidence) {
    if (e.kind !== "pin-hole" && e.kind !== "axle-hole") continue;
    const [lo, hi] = extent(lib, e);
    if (hi - lo < MOUTH) mouths.push(e);
    else out.push(hole(e, pointAlong(e.point, lo, e.axis), e.axis, hi - lo, !ONE_SIDED.has(e.primitive), e.piece));
  }
  const paired = new Set<Evidence>();
  for (const m of mouths) {
    if (paired.has(m)) continue;
    const partner = mouths.filter((o) => o !== m && !paired.has(o) && o.kind === m.kind && dot(o.axis, m.axis) < -0.999).map((o) => {
      const [along, off] = polar(o.point, m.point, m.axis);
      return { o, along, off };
    }).filter((x) => x.off < LINE && x.along > 0 && x.along <= MODULE + 0.5).sort((a, b) => a.along - b.along)[0];
    paired.add(m);
    if (partner) paired.add(partner.o);
    out.push(partner ? hole(m, m.point, m.axis, partner.along, true, partner.o.piece === m.piece ? m.piece : undefined) : hole(m, m.point, m.axis, MODULE, false, m.piece));
  }
  return dedupe(out);
}
