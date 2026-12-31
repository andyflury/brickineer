import { test } from "node:test";
import assert from "node:assert/strict";
import { checkStructure } from "../src/checks/structure.ts";
import { viewOf } from "./slats.ts";

test("a rod is long unsupported from the kit's own limit on", () => {
  // A rod with its middle at 0 and a cog 12.5 LDU before it, which bears nothing, in slats whose middles stand at these units.
  const warned = (...slats: number[]): string[] => checkStructure(viewOf((s) => {
    s.on("rod4", [0, 0, 0], "z");
    s.on("cog12", [0, 0, 0.5], "z");
    for (const z of slats) s.beam("slat5", [0, 0, z], "+x");
  })).findings.filter((f) => f.code.startsWith("axle-")).map((f) => `${f.code}: ${f.message}`);
  assert.deepEqual(warned(1.5, -1.5), []); // 75 LDU between the two
  assert.deepEqual(warned(1.54, -1.5), ["axle-span: p0 (rod4) runs 76 LDU between supports"]);
  assert.deepEqual(warned(0), []); // 50 LDU beyond the only one, either way
  assert.deepEqual(warned(-0.04), ["axle-overhang: p0 (rod4) overhangs 51 LDU beyond its last support"]);
});
