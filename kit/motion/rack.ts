// A pinion on a rack: where a gear stands over a row of teeth, how a turn of the one shifts the other, where the row ends, where the two share room, and what the check tells of a pair that misses or meshes wide.
import type { CatalogPart } from "@brickineer/engine/catalog/types.ts";
import { PLAIN } from "@brickineer/engine/checks/mechanism/kind.ts";
import type { Coupling, MotionKind, Zone } from "@brickineer/engine/checks/mechanism/kind.ts";
import { slides } from "@brickineer/engine/checks/mechanism/network.ts";
import type { Network } from "@brickineer/engine/checks/mechanism/network.ts";
import { against } from "@brickineer/engine/checks/mechanism/sweep.ts";
import type { MotionReport } from "@brickineer/engine/checks/motion.ts";
import type { Finding } from "@brickineer/engine/checks/report.ts";
import { nameOf, refOf } from "@brickineer/engine/checks/view.ts";
import type { ModelView, PartView } from "@brickineer/engine/checks/view.ts";
import { worldPoint } from "@brickineer/engine/dsl/placement.ts";
import { addVec, cross, dot, movePoint, mulVec, PARALLEL, scaleVec, STILL, subVec, ZERO } from "@brickineer/engine/math.ts";
import type { RigidMove, Vec3 } from "@brickineer/engine/math.ts";
import { studs, unitLdu } from "@brickineer/engine/sketch/units.ts";
import { fitOf } from "./spur.ts";
import { band, gearRef, gearsOf, isSlipGear, NEAR_MISS, SPUR_LIKE, TOOTH_BAND } from "./teeth.ts";
import type { Gear } from "./teeth.ts";

export const RACK_LINE = 1.6; // LDU a pinion may stand too far from its rack or too close and mesh without a warning; the closest in official set files stands 1.56 too close
export const RACK_WIDE = 2.5; // LDU beyond the rule up to which it still meshes, with a warning; the widest in official set files, not tested on bricks
const RACK_ACROSS = 0.99; // cosine between a pinion's axis and the direction across its rack
const RACK_EDGE = 0.01; // LDU a pinion may stand past the last tooth of a rack and still be on it
const RACK_WIDTH = 10; // LDU across the row within which a pinion and a rack, or two racks of one row, share teeth
const RACK_TURN = 15; // degrees a pinion turns against its rack between two positions of a sweep
const PINION_WIDTH = 11; // LDU either side of the centre plane of a pinion on a rack: half a stud plus one

interface Row {
  at: Vec3; // its middle on the pitch line
  along: Vec3;
  normal: Vec3;
  wide: Vec3; // across the row, in the plane of its teeth
  pitch: number;
  half: number; // LDU, half the toothed length
}

// The tooth row of a placed rack, moved.
function rowOf(p: PartView, m: RigidMove): Row {
  const { at, along, normal, pitchLdu, length: toothed } = p.catalog.gear!.rack!;
  const [x, y] = [along, normal].map((v) => mulVec(m.rotation, mulVec(p.rotation, v)));
  return { at: movePoint(m, worldPoint(p, at)), along: x, normal: y, wide: cross(x, y), pitch: pitchLdu, half: toothed / 2 };
}

const teethOf = ({ gear }: CatalogPart): number => Math.round(gear!.rack!.length / gear!.rack!.pitchLdu);

const racksOf = (view: ModelView): PartView[] => view.parts.filter((p) => p.catalog.gear?.rack);

// A gear over the teeth of a rack, square to the row.
interface Over {
  rack: PartView;
  pinion: Gear;
  off: number; // LDU by which it stands further from the pitch line than the rule, negative when closer
  fit: ReturnType<typeof fitOf>; // how the two mesh; null: not at all
}

// Every gear over the teeth of a rack, rack by rack.
function overRacks(view: ModelView): Over[] {
  const racks = racksOf(view);
  if (racks.length === 0) return [];
  const pinions = gearsOf(view).gears.filter((g) => SPUR_LIKE.has(g.type));
  return racks.flatMap((rack) => {
    const { at, along, normal, wide, half } = rowOf(rack, STILL);
    return pinions.flatMap((pinion): Over[] => {
      const d = subVec(pinion.centre, at);
      const over = Math.abs(dot(pinion.line.axis, wide)) >= RACK_ACROSS && Math.abs(dot(d, wide)) <= RACK_WIDTH && Math.abs(dot(d, along)) <= half + RACK_EDGE && dot(d, normal) > 0;
      const off = dot(d, normal) - pinion.radius;
      return over ? [{ rack, pinion, off, fit: fitOf(off, RACK_LINE, RACK_WIDE) }] : [];
    });
  });
}

// The pinions that mesh with a rack.
const pairsOf = (view: ModelView): Over[] => overRacks(view).filter((o) => o.fit !== null);

// The pinions that mesh wide with a rack or miss it by little.
export const rackOffsOf = (view: ModelView): Over[] => overRacks(view).filter(({ off, fit }) => fit !== "even" && off <= NEAR_MISS);

// A pinion rolls on its rack and runs out at the last tooth of the row; racks end to end in one line, at most half a tooth apart, are one row.
function rackCoupling({ rack, pinion }: Over, racks: PartView[]): Coupling {
  const built = rowOf(rack, STILL);
  const roll = (pinion.teeth * built.pitch) / (2 * Math.PI);
  const parts = [pinion.part.id, rack.id];
  return {
    ...PLAIN, kind: "rack", parts, shafts: parts, slips: isSlipGear(pinion.part.catalog) ? [pinion.part.id] : [], finer: RACK_TURN, bears: { part: rack.id, towards: built.normal },
    terms: (at) => {
      const { along, normal } = rowOf(rack, at(rack.id));
      const contact = addVec(movePoint(at(pinion.part.id), pinion.centre), scaleVec(normal, -roll));
      return [{ part: pinion.part.id, at: contact, force: along, moment: ZERO }, { part: rack.id, at: contact, force: scaleVec(along, -1), moment: ZERO }];
    },
    ends: {
      text: `the end of the rack ${nameOf(rack)}`,
      at: (at) => movePoint(against(at(rack.id), at(pinion.part.id)), pinion.part.position),
      left: (at) => {
        const own = rowOf(rack, at(rack.id));
        const row = racks.map((r) => rowOf(r, at(r.id))).flatMap((o): [number, number][] => {
          const beside = subVec(o.at, own.at);
          const inLine = dot(o.normal, own.normal) > PARALLEL && Math.abs(dot(o.along, own.along)) > PARALLEL && Math.abs(dot(beside, own.normal)) < RACK_LINE && Math.abs(dot(beside, own.wide)) < RACK_WIDTH;
          return inLine ? [[dot(beside, own.along) - o.half, dot(beside, own.along) + o.half]] : [];
        });
        let [low, high] = [-own.half, own.half];
        for (let reach = 0; reach !== high - low;) {
          reach = high - low;
          for (const [from, to] of row) if (from <= high + own.pitch / 2 && to >= low - own.pitch / 2) [low, high] = [Math.min(low, from), Math.max(high, to)];
        }
        const stands = dot(subVec(movePoint(at(pinion.part.id), pinion.centre), own.at), own.along);
        return Math.min(high - stands, stands - low);
      },
    },
  };
}

// A pinion and a rack are as far apart as the pinion's shaft and the rack's pitch line.
function rackFinding({ pinion, rack, off, fit }: Over): Finding {
  const [way, move] = off > 0 ? ["far from", "towards"] : ["close to", "away from"];
  const at = {
    parts: [gearRef(pinion), refOf(rack)],
    fix: `Move the two ${(Math.abs(off) / unitLdu()).toFixed(3)} studs ${move} each other; \`brickineer lookup gears ${pinion.teeth}:rack\` says how high the pinion belongs.`,
    location: pinion.centre,
  };
  if (fit === "wide") return { severity: "warning", code: "wide-mesh", message: `${pinion.part.part} (${pinion.teeth}t) and rack ${rack.part} mesh ${off.toFixed(2)} LDU wide: they are ${(pinion.radius + off).toFixed(2)} LDU apart, the rule gives ${pinion.radius.toFixed(2)}, so their teeth reach less deep into each other`, ...at };
  return { severity: "error", code: "gear-distance", message: `${nameOf(pinion.part)} with ${pinion.teeth} teeth stands ${Math.abs(off).toFixed(2)} LDU too ${way} the teeth of ${nameOf(rack)} to mesh`, ...at };
}

const sliding = (net: Network, part: string): boolean => net.joints.some((j) => slides(j) && net.body(j.a) !== net.body(j.b) && [j.a, j.b].some((p) => net.body(p) === net.body(part)));

// The teeth of a rack that slides may stand to its pinion's in any phase; on a rack that stands still they must fit as drawn.
function rackZones(view: ModelView, net: (slides: boolean) => Network): [string, string, Zone[]][] {
  return pairsOf(view).filter(({ rack }) => sliding(net(false), rack.id) || sliding(net(true), rack.id)).map(({ rack, pinion }) => {
    const { at, normal } = rowOf(rack, STILL);
    return [pinion.part.id, rack.id, [[[rack.id, (p) => Math.abs(dot(subVec(p, at), normal)) <= TOOTH_BAND]], [[pinion.part.id, band(pinion, PINION_WIDTH)]]]];
  });
}

export const RACK: MotionKind = {
  name: "rack",
  couplings: (view) => {
    const racks = racksOf(view);
    return pairsOf(view).map((pair) => rackCoupling(pair, racks));
  },
  zones: (view, net, teeth) => (teeth ? rackZones(view, net) : []),
  loads: ({ catalog: { gear } }) => gear?.type === "rack",
  misfits: (view) => rackOffsOf(view).map(rackFinding),
  reports: (view): MotionReport["meshes"] => pairsOf(view).map(({ rack, pinion }) => {
    const { at, normal } = rowOf(rack, STILL);
    return { kind: "rack", gears: [gearRef(pinion), refOf(rack)], teeth: [pinion.teeth, teethOf(rack.catalog)], distance: Math.abs(dot(subVec(pinion.centre, at), normal)) };
  }),
  unfollowed: { is: ({ catalog: { gear } }) => gear?.type === "rack" && !gear.rack, text: "is a rack" },
  entry: (part) => (part.gear?.rack ? [{ name: "teeth", kind: "rack", count: teethOf(part), text: `rack, ${teethOf(part)} teeth in a row of ${studs(part.gear.rack.length)}` }] : []),
};
