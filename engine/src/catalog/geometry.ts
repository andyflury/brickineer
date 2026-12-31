// Independent evidence from LDraw geometry: where hole, axle and stud primitives actually sit in a part.
import type { Library } from "./ldraw.ts";
import { addVec, dot, IDENTITY, mulMat, mulVec, polar } from "../math.ts";
import type { Mat3, Vec3 } from "../math.ts";
import { radiiOf } from "./connectors.ts";
import type { Connector } from "./connectors.ts";

export interface Evidence {
  kind: "pin-hole" | "axle-hole" | "axle" | "stud";
  point: Vec3;
  axis: Vec3;
  primitive: string;
  mat: Mat3; // the primitive's placement in part coordinates; column 1 is the axis, scaled
  piece: number; // which of the lines that place a file in the part's own leads to it, from 0
}

const PIN = /^(peghole|peghol|connhol|connhole|beamhol|beamhole)\d*\.dat$/;
const AXLE_HOLE = /^(axlehol|axl\dhol|axl\dhole|axlehole)[0-9a-z]*\.dat$/;
const AXLE = /^axle\.dat$/;
const STUD = /^stud(2|2a|5|6|6a|7|7a|10|13|15|16|18a)?\.dat$/;

function kindOf(file: string): Evidence["kind"] | null {
  const name = file.replace(/^.*\//, "");
  if (PIN.test(name)) return "pin-hole";
  if (AXLE_HOLE.test(name)) return "axle-hole";
  if (AXLE.test(name)) return "axle";
  if (STUD.test(name)) return "stud";
  return null;
}

export function collectEvidence(lib: Library, ref: string): Evidence[] {
  const out: Evidence[] = [];
  const walk = (file: string, pos: Vec3, mat: Mat3, depth: number, of: number): void => {
    if (depth > 12) return;
    for (const [i, r] of (lib.read(file)?.refs ?? []).entries()) {
      const piece = depth === 0 ? i : of;
      const childPos = addVec(mulVec(mat, r.pos), pos);
      const childMat = mulMat(mat, r.mat);
      const kind = kindOf(r.file);
      if (kind) {
        const y: Vec3 = [childMat[1], childMat[4], childMat[7]];
        const n = Math.hypot(...y) || 1;
        out.push({ kind, point: childPos, axis: [y[0] / n, y[1] / n, y[2] / n], primitive: r.file, mat: childMat, piece });
      } else walk(r.file, childPos, childMat, depth + 1, piece);
    }
  };
  walk(ref, [0, 0, 0], IDENTITY, 0, 0);
  return out;
}

// True when the primitive point lies on the connector's axis within its length.
function covers(c: Connector, e: Evidence): boolean {
  const [along, off] = polar(e.point, c.mid, c.axis);
  const parallel = Math.abs(dot(c.axis, e.axis)) > 0.98;
  return parallel && off < 0.75 && Math.abs(along) <= c.length / 2 + 2.5;
}

// The primitives that no connector covers.
export function unmatched(evidence: Evidence[], connectors: Connector[]): Evidence[] {
  return evidence.filter((e) => {
    const accepted = e.kind === "pin-hole" ? ["pin-hole", "axle-hole"] : e.kind === "axle" ? ["axle"] : e.kind === "stud" ? ["stud", "pin", "anti-stud", "other-cyl"] : ["axle-hole", "pin-hole", "axle"];
    return !connectors.some((c) => accepted.includes(c.type) && covers(c, e));
  });
}

type TriangleVisitor = (a: Vec3, b: Vec3, c: Vec3, colour: number) => void;
type PrimitiveVisitor = (file: string, mat: Mat3, pos: Vec3, colour: number) => void; // a point p of the file stands at mat * p + pos

// Visits every triangle of a part in part coordinates with its colour code, 16 for the colour the part is placed in; quads split in two. `primitive` hears of every file of LDraw's p/ folder on the way, those inside another one too. Subfiles named in `skip` are left out at any depth.
export function forEachTriangle(lib: Library, ref: string, visit: TriangleVisitor, skip: readonly string[] = [], primitive?: PrimitiveVisitor): void {
  const walk = (file: string, pos: Vec3, mat: Mat3, colour: number, depth: number): void => {
    if (depth > 12) return;
    const xf = (x: number, y: number, z: number): Vec3 => addVec(mulVec(mat, [x, y, z]), pos);
    for (const d of lib.read(file)?.drawn ?? []) {
      const own = d.colour === 16 ? colour : d.colour;
      if ("corners" in d) {
        const n = d.corners;
        const [a, b, c] = [xf(n[0], n[1], n[2]), xf(n[3], n[4], n[5]), xf(n[6], n[7], n[8])];
        visit(a, b, c, own);
        if (n.length === 12) visit(a, c, xf(n[9], n[10], n[11]), own);
      } else if (!skip.includes(d.file)) {
        const [at, turn] = [addVec(mulVec(mat, d.pos), pos), mulMat(mat, d.mat)];
        if (primitive && lib.find(d.file)?.startsWith("p/")) primitive(d.file, turn, at, own);
        walk(d.file, at, turn, own, depth + 1);
      }
    }
  };
  walk(ref, [0, 0, 0], IDENTITY, 16, 0);
}

// Flattens a part to sample points: triangle corners, edge midpoints and centroids.
export function samplePoints(lib: Library, ref: string): Vec3[] {
  const pts: Vec3[] = [];
  const mid = (p: Vec3, q: Vec3): Vec3 => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2];
  forEachTriangle(lib, ref, (a, b, c) => {
    pts.push(a, b, c, mid(a, b), mid(b, c), mid(a, c), [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3]);
  });
  return pts;
}

// The core of a pin hole or axle hole, which is empty: the space within `radius` of its line, `reach` to either side of its middle, LDU.
export function coreOf(hole: Connector): { radius: number; reach: number } {
  return { radius: hole.type === "pin-hole" ? Math.min(4.5, Math.min(...radiiOf(hole.secs)) - 1.5) : 1.5, reach: hole.length / 2 - 1.5 };
}

// Any mesh sample inside the core of a hole means the connector sits in solid material.
export function blockedBores(points: Vec3[], connectors: Connector[]): string[] {
  const out: string[] = [];
  for (const c of connectors) {
    if (c.type !== "pin-hole" && c.type !== "axle-hole") continue;
    const { radius, reach } = coreOf(c);
    let hits = 0;
    for (const p of points) {
      const d: Vec3 = [p[0] - c.mid[0], p[1] - c.mid[1], p[2] - c.mid[2]];
      const along = d[0] * c.axis[0] + d[1] * c.axis[1] + d[2] * c.axis[2];
      if (Math.abs(along) > reach) continue;
      if (Math.hypot(d[0] - along * c.axis[0], d[1] - along * c.axis[1], d[2] - along * c.axis[2]) < radius) hits += 1;
    }
    if (hits > 0) out.push(`${c.type}@${c.mid.join(" ")}(${hits})`);
  }
  return out;
}
