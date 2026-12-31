// Gears in mesh: every pair of a model once, in the order of its parts, each read by the file of its kind of mesh, with what misses, what stands wide, and what the check tells of them.
import { PLAIN, rolling } from "@brickineer/engine/checks/mechanism/kind.ts";
import type { Coupling, MotionKind } from "@brickineer/engine/checks/mechanism/kind.ts";
import type { Finding } from "@brickineer/engine/checks/report.ts";
import { nameOf, oncePerView } from "@brickineer/engine/checks/view.ts";
import { dot } from "@brickineer/engine/math.ts";
import { unitLdu } from "@brickineer/engine/sketch/units.ts";
import { BEVEL } from "./bevel.ts";
import { crossingMesh } from "./crossing.ts";
import { CROWN } from "./crown.ts";
import { catalogFacts, entryFacts } from "./gear-facts.ts";
import { SPUR, wideFinding } from "./spur.ts";
import { gearRef, gearsOf, isSlipGear } from "./teeth.ts";
import type { Gear, Mesh, Meshed, MeshKind, MeshRule, NearMiss } from "./teeth.ts";
import { WORM } from "./worm.ts";

const RULES: Record<MeshKind, MeshRule> = { spur: SPUR, bevel: BEVEL, crown: CROWN, worm: WORM };

export function findMeshes(gears: Gear[]): Meshed {
  const out: Meshed = { meshes: [], nearMisses: [] };
  for (let i = 0; i < gears.length; i += 1) for (let j = i + 1; j < gears.length; j += 1) {
    const [a, b] = [gears[i], gears[j]];
    if (a.part.id === b.part.id) continue;
    const c = Math.abs(dot(a.line.axis, b.line.axis));
    const kind = c > 0.999 ? "spur" : c < 0.01 ? crossingMesh(a, b) : null;
    if (kind) RULES[kind].stand(a, b, out);
  }
  return out;
}

// The meshes and near misses of a view, found once.
export const meshesIn = oncePerView((view) => findMeshes(gearsOf(view).gears));

function coupling(m: Mesh): Coupling {
  const parts = [m.a.part.id, m.b.part.id];
  return { ...PLAIN, kind: m.kind, parts, shafts: parts, signKnown: m.signKnown, slips: [m.a, m.b].filter((g) => isSlipGear(g.part.catalog)).map((g) => g.part.id), terms: rolling(m.a, m.b), ...RULES[m.kind].traits?.(m) };
}

function nearMissFinding(n: NearMiss): Finding {
  if (n.away.length > 0) {
    const named = (gears: Gear[]): string => gears.map((g) => nameOf(g.part)).join(" and ");
    return {
      severity: "error",
      code: "gear-facing",
      message: `bevel gears ${named([n.a, n.b])} do not mesh: the teeth of ${named(n.away)} look away from the axis crossing`,
      parts: [gearRef(n.a), gearRef(n.b)],
      fix: `Turn ${named(n.away)} round on ${n.away.length > 1 ? "their axles" : "its axle"}, so that the teeth look towards the crossing.`,
      location: n.away[0].centre,
    };
  }
  if (n.crossing !== undefined) {
    const [stands, wants] = [n.distance, n.expected].map((v) => (v / unitLdu()).toFixed(3));
    const [gear, other] = (n.crossing === n.b ? [n.b, n.a] : [n.a, n.b]).map((g) => nameOf(g.part));
    return {
      severity: "error",
      code: "gear-distance",
      message: n.crossing ? `${gear} stands ${stands} studs from where its shaft crosses that of ${other}, and meshes at ${wants}` : `the shafts of gears ${gear} and ${other} pass ${stands} studs beside each other, and have to cross`,
      parts: [gearRef(n.a), gearRef(n.b)],
      fix: n.crossing ? `Move ${gear} along its shaft to ${wants} studs from the crossing.` : `Move one shaft by ${stands} studs, so that the two lines meet.`,
      location: (n.crossing ?? n.a).centre,
    };
  }
  return {
    severity: "error",
    code: "gear-distance",
    message: `${n.a.part.part} (${n.a.teeth}t) and ${n.b.part.part} (${n.b.teeth}t) are ${n.distance.toFixed(2)} LDU apart, the mesh needs ${n.expected.toFixed(2)}: ${n.rule}`,
    parts: [gearRef(n.a), gearRef(n.b)],
    fix: `Change the spacing to ${(n.expected / unitLdu()).toFixed(3)} studs, or pick tooth counts that fit ${(n.distance / unitLdu()).toFixed(3)} studs.`,
    location: n.a.centre,
  };
}

export const GEARS: MotionKind = {
  name: "gears",
  couplings: (view) => meshesIn(view).meshes.map(coupling),
  zones: (view, _, teeth) => (teeth ? meshesIn(view).meshes : []).map((m) => [m.a.part.id, m.b.part.id, RULES[m.kind].zones(m)]),
  rings: (part) => gearsOf({ parts: [part] }).gears,
  idles: (part) => part.catalog.clutch?.dogs !== undefined,
  misfits: (view) => meshesIn(view).nearMisses.map(nearMissFinding),
  doubts: (view) => meshesIn(view).meshes.flatMap((m) => (m.wide === undefined ? [] : [wideFinding(m, m.wide)])),
  reports: (view) => meshesIn(view).meshes.map(({ kind, a, b, distance }) => ({ kind, gears: [gearRef(a), gearRef(b)], teeth: [a.teeth, b.teeth], distance })),
  unfollowed: {
    is: (part) => {
      const { gear, clutch } = part.catalog;
      return (clutch?.freeSpin === true && !clutch.dogs) || (gear !== undefined && gear.type !== "rack" && gearsOf({ parts: [part] }).gears.length === 0);
    },
    text: "shows no toothed face",
  },
  entry: entryFacts,
  facts: catalogFacts,
};
