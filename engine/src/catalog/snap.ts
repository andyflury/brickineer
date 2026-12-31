// LDCad SNAP_* meta parser and resolver. Output is in part coordinates (LDU).
// Metas are documented at https://www.melkert.net/LDCad/tech/meta.
import { normalise } from "./ldraw.ts";
import type { Library } from "./ldraw.ts";
import { addVec, det, IDENTITY, mulMat, mulVec } from "../math.ts";
import type { Mat3, Vec3 } from "../math.ts";

export type SnapKind = "cyl" | "clip" | "finger" | "generic" | "sphere";

export interface Section {
  shape: string; // R, A, S, _L or L_
  radius: number;
  length: number;
}

export interface Snap {
  kind: SnapKind;
  id: string | null;
  group: string | null;
  gender: "M" | "F";
  pos: Vec3;
  ori: Mat3; // column 1 is the local Y axis
  center: boolean;
  caps: string;
  secs: Section[];
  length: number | null;
  bounding: string | null;
  scaleRule: string;
  mirrorRule: string;
  source: string;
}

const EPS = 1e-3;

const norm = (x: number, y: number, z: number): number => Math.hypot(x, y, z);

// Parses "[key=value] [key=value]"; keys are lower-cased.
export function parseAttrs(text: string): Map<string, string> {
  const attrs = new Map<string, string>();
  for (const m of text.matchAll(/\[([A-Za-z_]+)=([^\]]*)\]/g)) attrs.set(m[1].toLowerCase(), m[2].trim());
  return attrs;
}

const numbers = (s: string | undefined): number[] => (s ? s.trim().split(/\s+/).map(Number) : []);

function parseVec(s: string | undefined): Vec3 {
  const n = numbers(s);
  return n.length === 3 ? [n[0], n[1], n[2]] : [0, 0, 0];
}

function parseOri(s: string | undefined): Mat3 {
  const n = numbers(s);
  return n.length === 9 ? (n as Mat3) : IDENTITY;
}

function parseSecs(s: string | undefined): Section[] {
  if (!s) return [];
  const t = s.trim().split(/\s+/);
  const secs: Section[] = [];
  for (let i = 0; i + 2 < t.length; i += 3) secs.push({ shape: t[i], radius: Number(t[i + 1]), length: Number(t[i + 2]) });
  return secs;
}

// Grid offsets in the local X/Z plane, or in local X/Y/Z when the grid gives three counts and three steps. A C before a count centres that axis on pos.
export function gridOffsets(s: string | undefined): Vec3[] {
  if (!s) return [[0, 0, 0]];
  const t = s.trim().split(/\s+/);
  const counts = t.filter((v) => v.toUpperCase() !== "C").length === 6 ? 3 : 2; // "x z xStep zStep" or "x y z xStep yStep zStep"
  let i = 0;
  const readAxis = (): { centred: boolean; count: number } => {
    const centred = t[i].toUpperCase() === "C";
    if (centred) i += 1;
    return { centred, count: Number(t[i++]) };
  };
  const axes = Array.from({ length: counts }, readAxis);
  const steps = axes.map(() => Number(t[i++]));
  if (counts === 2) {
    axes.splice(1, 0, { centred: false, count: 1 });
    steps.splice(1, 0, 0);
  }
  const along = (axis: number, k: number): number => (k - (axes[axis].centred ? (axes[axis].count - 1) / 2 : 0)) * steps[axis];
  const offsets: Vec3[] = [];
  for (let ix = 0; ix < axes[0].count; ix += 1) {
    for (let iy = 0; iy < axes[1].count; iy += 1) {
      for (let iz = 0; iz < axes[2].count; iz += 1) offsets.push([along(0, ix), along(1, iy), along(2, iz)]);
    }
  }
  return offsets;
}

function parseSnap(type: string, attrs: Map<string, string>, source: string): Snap | null {
  const base = {
    id: attrs.get("id") ?? null,
    group: attrs.get("group") ?? null,
    pos: parseVec(attrs.get("pos")),
    ori: parseOri(attrs.get("ori")),
    center: attrs.get("center") === "true",
    source,
  };
  switch (type) {
    case "SNAP_CYL":
      return {
        ...base, kind: "cyl", gender: attrs.get("gender") === "F" ? "F" : "M", caps: attrs.get("caps") ?? "one",
        secs: parseSecs(attrs.get("secs")), length: null, bounding: null,
        scaleRule: attrs.get("scale") ?? "none", mirrorRule: attrs.get("mirror") ?? "cor",
      };
    case "SNAP_CLP":
      return {
        ...base, kind: "clip", gender: "F", caps: "none", secs: [],
        length: Number(attrs.get("length") ?? 8), bounding: null,
        scaleRule: attrs.get("scale") ?? "none", mirrorRule: attrs.get("mirror") ?? "none",
      };
    case "SNAP_FGR":
      return {
        ...base, kind: "finger", gender: attrs.get("genderofs") === "F" ? "F" : "M", caps: "none", secs: [],
        length: numbers(attrs.get("seq")).reduce((a, b) => a + b, 0), bounding: null,
        scaleRule: attrs.get("scale") ?? "none", mirrorRule: attrs.get("mirror") ?? "none",
      };
    case "SNAP_GEN":
      return {
        ...base, kind: "generic", gender: attrs.get("gender") === "F" ? "F" : "M", caps: "none", secs: [],
        length: null, bounding: attrs.get("bounding") ?? null,
        scaleRule: attrs.get("scale") ?? "none", mirrorRule: attrs.get("mirror") ?? (attrs.get("placement") === "free" ? "cor" : "none"), // one that joins at any turn, such as a ball, is its own mirror image
      };
    case "SNAP_SPH":
      return {
        ...base, kind: "sphere", gender: attrs.get("gender") === "F" ? "F" : "M", caps: "none", secs: [],
        length: null, bounding: null,
        scaleRule: attrs.get("scale") ?? "none", mirrorRule: attrs.get("mirror") ?? "none",
      };
    default:
      return null;
  }
}

// Applies a reference transform under the snap's scale and mirror rules. Returns null when the rules drop it.
export function transformSnap(snap: Snap, pos: Vec3, mat: Mat3): Snap | null {
  const m = mulMat(mat, snap.ori);
  const sx = norm(m[0], m[3], m[6]);
  const sy = norm(m[1], m[4], m[7]);
  const sz = norm(m[2], m[5], m[8]);
  if (sx < EPS || sy < EPS || sz < EPS) return null;
  const unit = (a: number): boolean => Math.abs(a - 1) < EPS;
  const radial = Math.abs(sx - sz) < EPS;
  const scaled = !(unit(sx) && unit(sy) && unit(sz));
  if (scaled) {
    const yOnly = unit(sx) && unit(sz);
    const rOnly = unit(sy) && radial;
    const rule = snap.scaleRule.toLowerCase();
    if (rule === "none") return null;
    if (rule === "yonly" && !yOnly) return null;
    if (rule === "ronly" && !rOnly) return null;
    if (rule === "yandr" && !(yOnly || rOnly)) return null;
  }
  const ori: Mat3 = [m[0] / sx, m[1] / sy, m[2] / sz, m[3] / sx, m[4] / sy, m[5] / sz, m[6] / sx, m[7] / sy, m[8] / sz];
  if (det(ori) < 0) {
    if (snap.mirrorRule.toLowerCase() === "none") return null;
    ori[0] = -ori[0];
    ori[3] = -ori[3];
    ori[6] = -ori[6];
  }
  return {
    ...snap,
    pos: addVec(mulVec(mat, snap.pos), pos),
    ori,
    secs: snap.secs.map((s) => ({ shape: s.shape, radius: s.radius * sx, length: s.length * sy })),
    length: snap.length === null ? null : snap.length * sy,
  };
}

// Applies the file's shadow lines in order to the snap list. A SNAP_CLEAR inside an included shadow acts on the includer.
function applyShadow(shadow: Library, file: string, snaps: Snap[], depth: number): Snap[] {
  const lines = shadow.lines(file);
  if (!lines || depth > 16) return snaps;
  let out = snaps;
  let inherited = snaps.length;
  for (const raw of lines) {
    const m = /^0\s+!LDCAD\s+(SNAP_[A-Z]+)(.*)$/.exec(raw.trim());
    if (!m) continue;
    const attrs = parseAttrs(m[2]);
    if (m[1] === "SNAP_CLEAR") {
      const id = attrs.get("id");
      out = id ? out.filter((s) => s.id !== id) : [];
      inherited = 0;
    } else if (m[1] === "SNAP_INCL") {
      const ref = normalise(attrs.get("ref") ?? "");
      const included = applyShadow(shadow, ref, [], depth + 1);
      if (shadowHasFullClear(shadow, ref)) {
        out = out.slice(inherited);
        inherited = 0;
      }
      const pos = parseVec(attrs.get("pos"));
      const ori = parseOri(attrs.get("ori"));
      for (const offset of gridOffsets(attrs.get("grid"))) {
        const at = addVec(pos, mulVec(ori, offset));
        for (const s of included) {
          const t = transformSnap({ ...s, id: attrs.get("id") ?? s.id }, at, ori);
          if (t) out.push(t);
        }
      }
    } else {
      const snap = parseSnap(m[1], attrs, file);
      if (!snap) continue;
      for (const offset of gridOffsets(attrs.get("grid"))) out.push({ ...snap, pos: addVec(snap.pos, mulVec(snap.ori, offset)) });
    }
  }
  return out;
}

function shadowHasFullClear(shadow: Library, file: string): boolean {
  return (shadow.lines(file) ?? []).some((l) => /^0\s+!LDCAD\s+SNAP_CLEAR\s*$/.test(l.trim()));
}

export class SnapResolver {
  private readonly memo = new Map<string, Snap[]>();
  private readonly official: Library;
  private readonly shadow: Library;

  constructor(official: Library, shadow: Library) {
    this.official = official;
    this.shadow = shadow;
  }

  // Inherited snaps from LDraw subfile references, then the file's own shadow metas in order.
  resolve(ref: string): Snap[] {
    const key = normalise(ref);
    const hit = this.memo.get(key);
    if (hit) return hit;
    this.memo.set(key, []);
    const file = this.official.read(key);
    const snaps: Snap[] = [];
    for (const child of file?.refs ?? []) {
      for (const s of this.resolve(child.file)) {
        const t = transformSnap(s, child.pos, child.mat);
        if (t) snaps.push(t);
      }
    }
    const result = applyShadow(this.shadow, key, snaps, 0);
    this.memo.set(key, result);
    return result;
  }
}
