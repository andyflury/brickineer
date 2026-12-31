import { test } from "node:test";
import assert from "node:assert/strict";
import { gridOffsets, parseAttrs, SnapResolver, transformSnap } from "../src/catalog/snap.ts";
import { dedupe, toConnectors } from "../src/catalog/connectors.ts";
import type { Connector } from "../src/catalog/connectors.ts";
import { forEachTriangle } from "../src/catalog/geometry.ts";
import { Library } from "../src/catalog/ldraw.ts";
import { det } from "../src/math.ts";
import type { Mat3 } from "../src/math.ts";
import type { Snap } from "../src/catalog/snap.ts";
import { nameConnectors } from "../src/catalog/build.ts";

const AXIS_X: Mat3 = [0, -1, 0, 1, 0, 0, 0, 0, 1];

function snap(over: Partial<Snap>): Snap {
  return {
    kind: "cyl", id: null, group: null, gender: "M", pos: [0, 0, 0], ori: AXIS_X, center: true, caps: "none",
    secs: [], length: null, bounding: null, scaleRule: "none", mirrorRule: "cor", source: "t", ...over,
  };
}

test("parseAttrs lower-cases keys", () => {
  assert.equal(parseAttrs("[ID=x] [secs=R 8 2]").get("id"), "x");
});

test("gridOffsets centres on C axes", () => {
  assert.deepEqual(gridOffsets("C 2 1 20 0"), [[-10, 0, 0], [10, 0, 0]]);
});

test("gridOffsets reads a grid of three counts and three steps as X, Y and Z", () => {
  assert.deepEqual(gridOffsets("C 2 C 2 1 20 20 0"), [[-10, -10, 0], [-10, 10, 0], [10, -10, 0], [10, 10, 0]]);
  assert.deepEqual(gridOffsets("1 C 2 1 0 110 0"), [[0, -55, 0], [0, 55, 0]]);
});

test("a collared pin splits into two outward ends sharing a seat at the collar", () => {
  const list = toConnectors(snap({
    secs: [{ shape: "L_", radius: 6.25, length: 2 }, { shape: "R", radius: 6, length: 16 }, { shape: "R", radius: 8, length: 4 }, { shape: "R", radius: 6, length: 16 }, { shape: "_L", radius: 6.25, length: 2 }],
  }));
  assert.equal(list.length, 2);
  assert.deepEqual(list.map((c) => c.type), ["pin", "pin"]);
  assert.deepEqual(list[0].axis, [-1, 0, 0]);
  assert.deepEqual(list[1].axis, [1, 0, 0]);
  assert.deepEqual(list[0].base, [0, 0, 0]);
  assert.deepEqual(list[1].base, [0, 0, 0]);
});

test("a 3L pin seats its long end two modules behind the tip", () => {
  const list = toConnectors(snap({
    secs: [{ shape: "R", radius: 6, length: 18 }, { shape: "R", radius: 8, length: 4 }, { shape: "R", radius: 6, length: 38 }],
  }));
  const long = list.find((c) => c.length === 38);
  assert.ok(long);
  const tip = long.mid[0] + long.axis[0] * long.length / 2;
  assert.equal(Math.abs(tip - long.base[0]), 40);
});

test("an axle pin yields one axle end and one pin end", () => {
  const list = toConnectors(snap({
    secs: [{ shape: "R", radius: 6, length: 18 }, { shape: "R", radius: 8, length: 2 }, { shape: "A", radius: 6, length: 20 }],
  }));
  assert.deepEqual(list.map((c) => c.type).sort(), ["axle", "pin"]);
});

test("a blind hole keeps its mouth at the snap position", () => {
  const [c] = toConnectors(snap({ gender: "F", center: false, caps: "one", secs: [{ shape: "R", radius: 6, length: 4 }] }));
  assert.deepEqual(c.base, [0, 0, 0]);
  assert.deepEqual(c.axis, [1, 0, 0]);
  assert.equal(c.through, false);
});

test("caps A on a hole closes the snap end, so the mouth is the far end", () => {
  const [c] = toConnectors(snap({ gender: "F", center: false, caps: "A", secs: [{ shape: "R", radius: 4, length: 3 }] }));
  assert.deepEqual(c.base, [3, 0, 0]);
  assert.deepEqual(c.axis, [-1, 0, 0]);
});

test("through holes point along the positive axis whichever way the snap runs", () => {
  const flipped: Mat3 = [0, 1, 0, -1, 0, 0, 0, 0, 1];
  const [c] = toConnectors(snap({ gender: "F", ori: flipped, secs: [{ shape: "R", radius: 8, length: 20 }] }));
  assert.deepEqual(c.axis, [1, 0, 0]);
  assert.ok(c.through);
});

test("a mirrored reference keeps the snap axis line and a proper orientation under mirror=cor", () => {
  const mirror: Mat3 = [-1, 0, 0, 0, 1, 0, 0, 0, 1];
  const t = transformSnap(snap({ pos: [10, 0, 0], ori: [1, 0, 0, 0, 1, 0, 0, 0, 1], secs: [{ shape: "A", radius: 6, length: 20 }] }), [0, 5, 0], mirror);
  assert.ok(t);
  assert.ok(det(t.ori) > 0);
  assert.deepEqual(t.pos, [-10, 5, 0]);
  assert.deepEqual([t.ori[1], t.ori[4], t.ori[7]], [0, 1, 0]);
});

test("a mirrored reference drops a snap with mirror=none", () => {
  const mirror: Mat3 = [-1, 0, 0, 0, 1, 0, 0, 0, 1];
  assert.equal(transformSnap(snap({ ori: [1, 0, 0, 0, 1, 0, 0, 0, 1], mirrorRule: "none" }), [0, 0, 0], mirror), null);
});

test("a file is read and parsed once, and its lines are drawn in the file's order", () => {
  const files: Record<string, string> = {
    "parts/link.dat": "0 Link\n3 4 0 0 0 1 0 0 0 1 0\n1 2 0 0 10 1 0 0 0 1 0 0 0 1 S\\Half.dat\n4 16 0 0 0 1 0 0 1 1 0 0 1 0\n3 4 0 0 0 1 0 0 0 1",
    "parts/s/half.dat": "0 ~Half\n3 16 0 0 0 1 0 0 0 1 0\n3 7 0 0 1 1 0 1 0 1 1",
  };
  const asked: string[] = [];
  const library = new Library({ keys: () => Object.keys(files), text: (key) => {
    asked.push(key);
    return files[key];
  } });
  const drawn = (skip?: string[]): number[][] => {
    const out: number[][] = [];
    forEachTriangle(library, "link.dat", (a, b, c, colour) => out.push([colour, ...a, ...b, ...c]), skip);
    return out;
  };
  assert.deepEqual(drawn(), [
    [4, 0, 0, 0, 1, 0, 0, 0, 1, 0],
    [2, 0, 0, 10, 1, 0, 10, 0, 1, 10],
    [7, 0, 0, 11, 1, 0, 11, 0, 1, 11],
    [16, 0, 0, 0, 1, 0, 0, 1, 1, 0],
    [16, 0, 0, 0, 1, 1, 0, 0, 1, 0],
  ], "the line with too few numbers is left out");
  assert.deepEqual(drawn(["s/half.dat"]).map(([colour]) => colour), [4, 16, 16]);
  assert.equal(library.read("Link.dat"), library.read("link.dat"));
  assert.deepEqual(asked, ["parts/link.dat", "parts/s/half.dat"]);
});

test("a mirrored reference keeps a ball that turns freely, and drops a clip, which LDCad does not mirror", () => {
  const library = (files: Record<string, string[]>): Library => new Library({ keys: () => Object.keys(files), text: (key) => files[key].join("\n") });
  const official = library({
    "parts/link.dat": ["0 Link", "1 16 0 0 0 0 0 -1 0 1 0 -1 0 0 s\\half.dat", "1 16 0 0 140 0 0 -1 0 1 0 1 0 0 s\\half.dat"],
    "parts/s/half.dat": ["0 ~Half", "3 16 0 0 0 1 0 0 0 1 0"],
  });
  const shadow = library({ "parts/s/half.dat": ["0 !LDCAD SNAP_GEN [gender=F] [bounding=sph 8] [placement=free]", "0 !LDCAD SNAP_GEN [gender=F] [bounding=sph 6] [group=nudge1]", "0 !LDCAD SNAP_GEN [gender=F] [bounding=sph 8] [placement=free] [mirror=none] [pos=5 0 0]", "0 !LDCAD SNAP_CLP [pos=0 5 0]"] });
  const found = new SnapResolver(official, shadow).resolve("link.dat");
  const at = (z: number): string[] => found.filter((s) => Math.abs(s.pos[2] - z) <= 5).map((s) => `${s.kind} ${s.bounding}`);
  assert.deepEqual(at(0), ["generic sph 8"], "the mirrored half");
  assert.deepEqual(at(140), ["generic sph 8", "generic sph 6", "generic sph 8", "clip null"]);
});

test("dedupe merges two balls at one place, and keeps sockets, plugs and balls that are not the same", () => {
  const point = (over: Partial<Snap>): Connector => toConnectors(snap({ kind: "generic", center: false, ...over }))[0];
  const ball = point({ bounding: "sph 8", pos: [0, 0, -10] });
  assert.equal(ball.type, "towball");
  assert.deepEqual(dedupe([ball, { ...ball, axis: [1, 0, 0], source: "u" }]), [ball], "however the two are turned");
  assert.equal(dedupe([ball, point({ bounding: "sph 8", pos: [0, 0, 10] })]).length, 2);
  const plug = (gender: "M" | "F", group: string): Connector => point({ gender, group });
  assert.equal(dedupe([plug("M", "pfc"), plug("F", "pfc"), plug("M", "other")]).length, 3);
});

test("dedupe merges overlapping connectors on one line and keeps separate modules", () => {
  const hole = (x: number, len: number) => toConnectors(snap({ gender: "F", pos: [x, 0, 0], secs: [{ shape: "R", radius: 8, length: 2 }, { shape: "R", radius: 6, length: len }, { shape: "R", radius: 8, length: 2 }] }))[0];
  assert.equal(dedupe([hole(0, 16), hole(0.5, 15)]).length, 1);
  assert.equal(dedupe([hole(0, 16), hole(20, 16)]).length, 2);
});

test("names are indexed per type in position order", () => {
  const hole = (x: number) => toConnectors(snap({ gender: "F", pos: [x, 0, 0], secs: [{ shape: "R", radius: 8, length: 2 }, { shape: "R", radius: 6, length: 16 }, { shape: "R", radius: 8, length: 2 }] }))[0];
  const named = nameConnectors([hole(40), hole(-40)]);
  assert.deepEqual(named.map((c) => c.name), ["hole0", "hole1"]);
  assert.equal(named[0].mid[0], -40);
});
