// How much solid stands in the way of what arrives in a step, on the collision check's solids.
import { builtZones } from "../checks/mechanism/zones.ts";
import { boxesTouch, overlap, worldBox } from "../checks/overlap.ts";
import type { Box } from "../checks/overlap.ts";
import { ModelView } from "../checks/view.ts";
import type { PartView } from "../checks/view.ts";
import { toModelJson } from "../dsl/export.ts";
import type { Model } from "../dsl/model.ts";
import { addVec, length, scaleVec } from "../math.ts";
import type { Vec3 } from "../math.ts";

const STEP = 4; // LDU between two looks along a way
const STRIDE = 4; // cells of the solids between two samples: 2 LDU
const GRAZE = 150; // LDU^3 of overlap up to which a way only grazes a part, as a chain link's does the teeth of the gear it is laid on

// The largest overlap, LDU^3, of a body of `arriving` with one of `standing` on the way to its place from `offset` away: 0 for a clear way, Infinity for any over GRAZE. Bodies by their ids in the checks' view of the model; contact at a mate's own connectors does not count.
export type InTheWay = (arriving: string[], offset: Vec3, standing: string[]) => number;

export function solidInTheWay(model: Model): InTheWay {
  const view = new ModelView(toModelJson(model));
  const keep = builtZones(view, { teeth: false });
  const boxes = new Map<string, Box>();
  const boxOf = (p: PartView): Box => {
    const box = boxes.get(p.id) ?? worldBox(p.catalog, p);
    boxes.set(p.id, box);
    return box;
  };
  return (arriving, offset, standing) => {
    const looks = Math.ceil(length(offset) / STEP);
    const others = standing.map((id) => view.part(id));
    let most = 0;
    for (const a of arriving.map((id) => view.part(id))) {
      const { min, max } = boxOf(a);
      const swept: Box = { min: min.map((v, i) => v + Math.min(0, offset[i])) as Vec3, max: max.map((v, i) => v + Math.max(0, offset[i])) as Vec3 };
      for (const b of others.filter((o) => boxesTouch(swept, boxOf(o)))) {
        const counts = keep(a, b);
        for (let k = 1; k <= looks; k += 1) {
          const at = { rotation: a.rotation, position: addVec(a.position, scaleVec(offset, k / looks)) };
          most = Math.max(most, overlap(a.catalog, at, b.catalog, b, STRIDE, counts)?.volume ?? 0);
          if (most > GRAZE) return Infinity;
        }
      }
    }
    return most;
  };
}
