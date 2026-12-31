import { test } from "node:test";
import assert from "node:assert/strict";
import { CHAIN, TREAD } from "../motion/track.ts";
import { STUD } from "../parts/measures.ts";
import { toModelJson } from "../../engine/src/dsl/export.ts";
import { connectorOf, Model } from "../../engine/src/dsl/model.ts";
import { worldPoint } from "../../engine/src/dsl/placement.ts";
import type { Placement } from "../../engine/src/dsl/placement.ts";
import { IDENTITY, length, rotationAbout, subVec } from "../../engine/src/math.ts";
import type { Vec3 } from "../../engine/src/math.ts";
import { runChecks } from "../../engine/src/checks/run.ts";
import type { MotionReport } from "../../engine/src/checks/motion.ts";
import { roundOf, trackOf, treadLoops } from "../../engine/src/checks/treads.ts";
import type { Report } from "../../engine/src/checks/report.ts";
import { ModelView } from "../../engine/src/checks/view.ts";
import { getPart } from "../../engine/src/catalog/load.ts";
import type { CatalogPart } from "../../engine/src/catalog/types.ts";
import { chainLinks, pitchOf } from "../../engine/src/sketch/loops.ts";
import type { Gear } from "../../engine/src/sketch/loops.ts";
import { Sketch } from "../../engine/src/sketch/sketch.ts";
import { built } from "../../test/fixtures/models.ts";
import { SET_TRACK, SMALL_TRACK, treadRound, wheelsAt } from "../../test/fixtures/rigs/track.ts";
import type { Track } from "../../test/fixtures/rigs/track.ts";
import { NO_GEOMETRY } from "../../test/fixtures/workspace.ts";
import { buildTrackedVehicle } from "../../test/fixtures/workspace/models/tracked-vehicle/model.ts";

const codes = (r: Report): string[] => r.checks.flatMap((c) => c.findings).map((f) => f.code);

// The distance from each notch of a part to the nearest other one.
function notchesOf(part: CatalogPart): number[] {
  const seats = part.connectors.filter((c) => c.type === "notch");
  return seats.map((c) => Math.min(...seats.filter((o) => o !== c).map((o) => length(subVec(o.mid, c.mid)))));
}

test("sprocket notches sit one link pitch apart at their seat radius", () => {
  for (const id of ["57519", "57520"]) {
    const part = getPart(id);
    const gaps = notchesOf(part);
    assert.equal(gaps.length, part.sprocket!.teeth);
    for (const gap of gaps) assert.ok(Math.abs(gap - pitchOf(TREAD)) < 0.01, `${id} ${gap}`);
  }
});

// How far the bars of link 57518 run from a part's axle, studs, its middle `off` beside theirs, and its teeth.
const roundIn = (id: string, off = 0): [radius: number, teeth: number] | null => {
  const round = roundOf(getPart(id), getPart(TREAD), off * STUD);
  return round && [round.radius / STUD, round.teeth];
};

test("a wheel stands as far from the bars as its links let it, on a run and round a bend, and a sprocket by its teeth", { skip: NO_GEOMETRY }, () => {
  for (const [id, radius, teeth] of [["57519", 2.427, 10], ["57520", 1.5, 6], ["42610", 1.04, 0], ["56902", 1.5, 0], ["3482", 1.54, 0], ["4185", 1.67, 0], ["4185c01", 2.07, 0]] as const) {
    const [far, notches] = roundIn(id)!;
    assert.ok(Math.abs(far - radius) <= (teeth > 0 ? 0.001 : 0.03) && notches === teeth, `${id} ${far} ${notches}`);
  }
  // Beside the middle of the links a wheel may stand nearer, the same to either side; further off no link reaches it.
  const [[on], [beside]] = [roundIn("4185c01")!, roundIn("4185c01", 1.5)!];
  assert.ok(Math.abs(beside - 1.76) <= 0.03 && beside < on, `${beside} ${on}`);
  assert.deepEqual([roundIn("4185c01", -1.5), roundIn("4185c01", 5)], [[beside, 0], null]);
  assert.deepEqual(["3713", "3647"].map((id) => roundIn(id)), [null, null]);
});

test("a bar that passes an empty notch of its sprocket is no collision", { skip: NO_GEOMETRY }, () => {
  const s = new Sketch("notch", { buy: true, stepLimit: null });
  const { links } = treadRound(s, { front: ["57520", [32, 0, 0]], round: [["4185c01", [4.5, -3, 0]], ["4185c01", [27.5, -3, 0]], ["4185", [10.5, 3.5, 0]], ["4185", [21.5, 3.5, 0]]] });
  assert.equal(links, 53);
  s.step("");
  assert.deepEqual(runChecks(toModelJson(s.build()), { only: "collision" }).checks[0].findings.map((f) => f.message), []);
});

// What the connection check says of the treads of a model, its parts by their labels.
function treadsSaid(m: Model): [code: string, severity: string, message: string, fix: string][] {
  const json = toModelJson(m);
  const named = (text: string): string => text.replace(/\bp\d+\b/g, (id) => json.parts.find((p) => p.id === id)!.label ?? id);
  return runChecks(json, { only: "connection" }).checks[0].findings.filter((f) => f.code.startsWith("tread")).map((f) => [f.code, f.severity, named(f.message), named(f.fix)]);
}

// The same of a tread laid round wheels, the rear sprocket at the origin.
const trackSaid = (track: Track): ReturnType<typeof treadsSaid> => {
  const s = new Sketch("track", { buy: true });
  treadRound(s, track);
  return treadsSaid(built(s));
};

const LAY = "Lay the track round its wheels where they stand with `tread`, the further ones in `round`.";
const SEAT = "Lay the track round it where it stands with `tread`, and turn it with its shaft by its entry of the `turns` that `tread` returns.";

test("a tread too short or too slack for its wheels is named with how far, and one as official sets draw it is not", { skip: NO_GEOMETRY }, () => {
  // The front sprocket drawn further out or nearer than the links were laid for.
  const lengthOf = (front: number, drawn: number): string[][] => trackSaid({ front: [front, 0, 0], drawn: { front: [drawn, 0, 0] } }).filter(([code]) => code === "tread-short" || code === "tread-slack");
  assert.deepEqual(lengthOf(15, 15.27), [["tread-short", "error", "tread of 30 link(s) from tread[1] is 0.54 studs shorter than the way round its wheels", LAY]]);
  assert.deepEqual(lengthOf(42, 41.55), [["tread-slack", "warning", "tread of 66 link(s) from tread[1] is 0.9 studs longer than the way round its wheels, more than the 0.69 it may be", LAY]]);
  assert.deepEqual([14.7, 15.05].map((x) => lengthOf(15, x)), [[], []], "inside the limits");
  // The wheels of sets 8275 and 42042.
  for (const track of [
    SET_TRACK,
    { front: [26, 0, 0], round: [...wheelsAt("42610", -2, 3, 7, 9, 11, 15, 17, 19, 23), ...wheelsAt("42610", 3, 6, 20)] },
  ] as Track[]) assert.deepEqual(trackSaid(track), []);
});

test("a loop has in the check the slack the call gave it, whichever wheels it goes round", { skip: NO_GEOMETRY }, () => {
  const tracks: [Track, links: number][] = [
    [{ front: [20, 0, 0], round: wheelsAt("4185", -3, 3, 17) }, 38],
    [SMALL_TRACK, 37],
    [{ front: ["57520", [32, 0, 0]], round: [["4185c01", [4.5, -3, 0]], ["4185c01", [27.5, -3, 0]], ["4185", [10.5, 3.5, 0]], ["4185", [21.5, 3.5, 0]]] }, 53],
    [{ front: [20, 0, 0], round: [["4185c01", [10, -3, 1.5]]] }, 0],
  ];
  for (const [track, links] of tracks) {
    const s = new Sketch("slack", { buy: true, stepLimit: null });
    const laid = s.at([3, 2, 1], { rotate: ["y", 37] }, () => treadRound(s, track));
    assert.ok(links === 0 || laid.links === links, String(laid.links));
    const json = toModelJson(built(s));
    const view = new ModelView(json);
    const [loop] = treadLoops(view);
    const { wheels, slack } = trackOf(view, loop);
    assert.ok(loop.closed);
    assert.ok(Math.abs(slack! - laid.slack) <= 0.001, `${slack} in the check, ${laid.slack} of the call`);
    assert.equal(wheels.length, 2 + track.round!.length);
  }
});

test("an open chain of links is reported", () => {
  const s = new Sketch("open");
  s.on("57519", [0, 0, 0], "z");
  s.tread([0, 0, 0], [15, 0, 0], { links: [0, 2] });
  assert.deepEqual(treadsSaid(built(s)).map(([code, , , fix]) => [code, fix]), [["tread-open", LAY], ["tread-unseated", SEAT]]);
});

// Bar positions of a closed 3711 loop around a 16 tooth gear at the origin and a 40 tooth gear on its seat symmetry line: four chords on the small gear, eleven on the large one, two runs of nine links.
function chainPath(): { bars: Vec3[]; large: number[]; largeCentre: Vec3 } {
  const [ra, rb] = [pitchOf(CHAIN) / (2 * Math.sin(Math.PI / 8)), pitchOf(CHAIN) / (2 * Math.sin(Math.PI / 20))];
  const axis = 11.25; // a seat of 4019 lies on this line
  const rad = (d: number): number => ((d + axis) * Math.PI) / 180;
  const run = 9;
  const across = rb * Math.sin((99 * Math.PI) / 180) - ra;
  const d = Math.sqrt((run * pitchOf(CHAIN)) ** 2 - across ** 2) - rb * Math.cos((99 * Math.PI) / 180);
  const centre: Vec3 = [d * Math.cos(rad(0)), d * Math.sin(rad(0)), 0];
  const onA = (deg: number): Vec3 => [ra * Math.cos(rad(deg)), ra * Math.sin(rad(deg)), 0];
  const onB = (deg: number): Vec3 => [centre[0] + rb * Math.cos(rad(deg)), centre[1] + rb * Math.sin(rad(deg)), 0];
  const between = (p: Vec3, q: Vec3): Vec3[] => Array.from({ length: run - 1 }, (_, k) => p.map((v, i) => v + ((q[i] - v) * (k + 1)) / run) as Vec3);
  const small = [90, 135, 180, 225, 270].map(onA);
  const large = Array.from({ length: 12 }, (_, k) => onB(-99 + 18 * k));
  const bars = [...small, ...between(small[4], large[0]), ...large, ...between(large[11], small[0])];
  return { bars, large: large.map((_, k) => 5 + run - 1 + k), largeCentre: centre };
}

test("chain gears seat a 3711 bar every second tooth gap, one chain pitch apart", () => {
  for (const id of ["4019", "x187", "3649"]) {
    const part = getPart(id);
    const gaps = notchesOf(part);
    assert.equal(gaps.length, part.gear!.teeth! / 2);
    assert.equal(part.sprocket!.teeth, gaps.length);
    for (const gap of gaps) assert.ok(Math.abs(gap - pitchOf(CHAIN)) < 0.01, `${id} ${gap}`);
  }
});

const treadsOf = (r: Report): [number, boolean, number][] =>
  (r.checks.find((c) => c.check === "kinematics")!.data as MotionReport).treads.map((t) => [t.links, t.closed, t.sprockets.length]);

test("chain 3711 closes round a 16 and a 40 tooth gear where the runs are whole pitches", { skip: NO_GEOMETRY }, () => {
  const { bars, large, largeCentre } = chainPath();
  const [small, big, link] = ["4019", "3649", "3711"].map((id) => getPart(id));
  const seat = connectorOf(big, "notch0").mid;
  const target = subVec(bars[large[0]], largeCentre);
  const turn = ((Math.atan2(target[1], target[0]) - Math.atan2(seat[1], seat[0])) * 180) / Math.PI;
  const gears: Gear[] = [{ part: small, rotation: IDENTITY, position: [0, 0, 0] }, { part: big, rotation: rotationAbout([0, 0, 1], turn), position: largeCentre }];
  const links = chainLinks(gears[0], gears[1]);
  assert.equal(links.length, bars.length);
  for (const [i, l] of links.entries()) assert.ok(length(subVec(worldPoint(l, connectorOf(link, "bar1").mid), bars[i])) < 0.5, `link ${i} on the path`);
  const m = Model.fromPlacements("chain", [{ text: "Chain", items: [...gears.map((g) => ({ color: 71, ...g })), ...links.map((p) => ({ part: link, color: 0, ...p }))] }]);
  const r = runChecks(toModelJson(m));
  assert.deepEqual(treadsOf(r), [[33, true, 2]]);
  assert.ok(!codes(r).some((c) => ["tread-open", "tread-unseated", "collision"].includes(c)), codes(r).join(" "));
});

test("a chain loop beside a gear without notches is unseated", () => {
  const [bare, notched, link] = ["3647", "x187", "3711"].map((id) => getPart(id));
  assert.ok(!bare.connectors.some((c) => c.type === "notch"));
  // The links as they lie round two gears with notches, with the gear without in the place of one and nothing in that of the other.
  const at = (x: number): Placement => ({ rotation: IDENTITY, position: [x, 0, 0] });
  const links = chainLinks({ part: notched, ...at(0) }, { part: notched, ...at(80) });
  const m = Model.fromPlacements("bare", [{ text: "Chain", items: [{ part: bare, color: 71, ...at(0) }, ...links.map((p) => ({ part: link, color: 0, ...p }))] }]);
  assert.deepEqual(treadsSaid(m).map(([code, , , fix]) => [code, fix]), [["tread-unseated", "Lay the chain round its two gears where they stand with `chain`."]]);
});

test("a sprocket that holds no bar is named and sent to the call that lays the track, and turned as that says it holds", { skip: NO_GEOMETRY }, () => {
  for (const axis of ["z", "-z", "x"] as const) {
    const front: Track["front"] = ["57520", axis === "x" ? [0, 2, 14] : [14, 2, 0]];
    const said = (turns?: number[]): ReturnType<typeof trackSaid> => trackSaid({ front, axis, drawn: { turns } });
    assert.deepEqual(said([0, 0]), [["tread-unseated", "error", "sprocket front (57520) holds no bar of the tread", SEAT]]);
    assert.deepEqual(said(), []);
  }
  // A gear that takes a chain is a sprocket of a tread 3873 only where it holds its bars.
  const [drive, inner, link] = ["3649", "4019", "3873"].map((id) => getPart(id));
  const at = (x: number): Gear => ({ part: drive, rotation: IDENTITY, position: [x, 0, 0] });
  const links = chainLinks(at(0), at(160));
  const m = Model.fromPlacements("small tread", [{ text: "Tread", items: [at(0), at(160), { ...at(80), part: inner }].map((g) => ({ color: 71, ...g })).concat(links.map((p) => ({ part: link, color: 0, ...p }))) }]);
  assert.deepEqual(treadsSaid(m), []);
});

test("a sprocket beside the bars of a tread is none of its wheels, and one in their plane is", { skip: NO_GEOMETRY }, () => {
  // On the line of the sprockets between the runs, clear of every link.
  const beside = (z: number): string[] => trackSaid({ front: [15, 0, 0], drawn: { round: [["57520", [7.5, 0, z]]] } }).map(([code, , message]) => `${code} ${message}`);
  for (const z of [1.5, -2.5]) assert.deepEqual(beside(z), []);
  assert.deepEqual(beside(0), ["tread-unseated sprocket wheel (57520) holds no bar of the tread"]);
});

test("a wheel half a stud clear of its tread is a warning with the gap, and one a grid step nearer is none", { skip: NO_GEOMETRY }, () => {
  // Over the lower run of a flat tread and under the upper one.
  const wheelAt = (y: number): ReturnType<typeof trackSaid> => trackSaid({ front: [15, 0, 0], drawn: { round: wheelsAt("42610", y, 7) } });
  for (const side of [1, -1]) {
    assert.deepEqual(wheelAt(0.5 * side), [["tread-clear", "warning", "wheel wheel (42610) stands 0.89 studs clear of the links of its tread", "Move it 0.89 studs towards the links, or leave it if it is no road wheel: it carries nothing, and a spring presses it there."]]);
    assert.deepEqual(wheelAt(side), []);
  }
});

test("a spare link carried on a hull is no tread, and two joined ones are", { skip: NO_GEOMETRY }, () => {
  const s = new Sketch("spare", { buy: true });
  for (const z of [0, 2]) {
    s.beam("32278", [0, 0, z], "+x", { axis: "y", label: "rail" });
    for (const x of [2, 4, 8]) s.on("2780", [x, 0.5, z], "y", { label: "pin" });
  }
  for (const x of [2, 8]) s.beam("32523", [x, 1, 0], "+z", { axis: "y", label: "cross" });
  s.part("57518", { hole0: [4, 1, 0], hole1: [4, 1, 2] }, { axis: "+y", label: "spare" });
  const report = runChecks(toModelJson(built(s)));
  assert.deepEqual(report.checks.flatMap((c) => c.findings).filter((f) => f.severity === "error").map((f) => f.message), []);
  assert.deepEqual(treadsOf(report), []);
  const two = new Sketch("two");
  two.tread([0, 0, 0], [15, 0, 0], { links: [0, 2], label: "tread" });
  assert.deepEqual(treadsSaid(built(two)).map(([code]) => code), ["tread-open", "tread-unseated"]);
});

test("the vehicle links drive sprocket and idler at 1:1 and reports the tread as unswept", { skip: NO_GEOMETRY }, () => {
  const r = runChecks(toModelJson(buildTrackedVehicle()));
  const k = r.checks.find((c) => c.check === "kinematics")!;
  const data = k.data as MotionReport;
  assert.equal(data.treads.length, 2);
  for (const t of data.treads) {
    assert.equal(t.links, 30);
    assert.ok(t.closed);
    assert.equal(t.sprockets.length, 2);
  }
  for (const train of data.trains) {
    assert.ok(!train.locked);
    const sprockets = train.shafts.filter((o) => o.parts.some((p) => data.treads.some((t) => t.sprockets.includes(p))));
    assert.equal(sprockets.length, 2);
    for (const o of sprockets) {
      assert.ok(Math.abs(o.ratio - 5) < 1e-6);
      assert.equal(o.direction, "same");
      assert.ok(Math.abs(Math.abs(o.rpm) - 81) < 1e-4);
    }
  }
  assert.equal(k.findings.filter((f) => f.code === "tread-unswept").length, 2);
  assert.ok(!codes(r).some((c) => c === "collision" || c === "sweep-collision" || c === "locked" || c === "axle-overhang"));
});
