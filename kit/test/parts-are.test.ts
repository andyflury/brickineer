import { test } from "node:test";
import assert from "node:assert/strict";
import { is, MISLEADING } from "../parts/is.ts";
import { catalogPart } from "../../engine/src/catalog/load.ts";
import type { PartIs } from "../../engine/src/kit.ts";

// For each field a part that has it, with its value, and one of a like name that has not.
const ROWS: [field: keyof PartIs, id: string, value: PartIs[keyof PartIs], unlike: string][] = [
  ["wheel", "56145c01", true, "2741"], // a steering wheel
  ["wheel", "4185c01", true, "3736"], // a tyre on a belt wheel; a steering pulley
  ["wheel", "2695", true, "5405"], // a knob wheel
  ["pulley", "3736", true, "4185c01"],
  ["sleeve", "3713", true, "32039"], // an axle connector
  ["joiner", "6538c", true, "3651"], // an axle and pin connector
  ["carried", "3736", true, "4261"], // a steering arm
  ["shaft", "2780", true, "32069"], // a steering arm with pins
  ["source", "58119c01", true, "58123c01"], // the receiver
  ["pin", "2780", true, "15100"], // a connector hub with a pin
  ["pin", "3749", true, "3040"], // a slope with a pin in its foot
  ["bar", "32523", true, "39793"], // a connector beam
  ["bar", "2391", true, "3702"], // a Technic brick
  ["sheet", "15458", { wide: 3, long: 11 }, "18945"], // tapered
  ["sheet", "64782", { wide: 5, long: 11 }, "18944"], // curved
  ["piece", "3001", { kind: "brick", wide: 2, long: 4 }, "3941"], // round
  ["piece", "3795", { kind: "plate", wide: 2, long: 6 }, "2420"], // a corner
  ["strut", "32525", "bar", "6632"], // thin
  ["strut", "3702", "brick", "73230"], // with an axle hole
  ["printed", "32523pb11", true, "32523"],
];

test("each part of the catalog is what its name says, and one with a misleading name what the list says", (t) => {
  for (const [field, id, value, unlike] of ROWS) {
    const [has, hasNot] = [id, unlike].map(catalogPart);
    assert.deepEqual(is(has)[field], value, `${field} of ${id} ${has.name}`);
    assert.equal(is(hasNot)[field] || null, null, `${field} of ${unlike} ${hasNot.name}`);
  }
  assert.deepEqual(Object.keys(is(catalogPart("3001"))).filter((field) => !ROWS.some((row) => row[0] === field)), [], "fields without a row");

  assert.equal(is({ id: "47994", name: "Technic Pin Double Triangle 1 x 3 with 2 Clips Completely Round Pinholes" }).pin, false, "a connector named a pin");

  const wheel = catalogPart("2741");
  const named = is(wheel);
  t.after(() => delete MISLEADING[wheel.id]);
  MISLEADING[wheel.id] = { wheel: true };
  assert.deepEqual(is(wheel), { ...named, wheel: true }, "what the list leaves out follows from the name");
  assert.deepEqual(is({ ...wheel, id: "another" }), named, "another part of that name");
});
