import { test } from "node:test";
import assert from "node:assert/strict";
import { toModelJson } from "../../engine/src/dsl/export.ts";
import type { Model } from "../../engine/src/dsl/model.ts";
import { ModelView } from "../../engine/src/checks/view.ts";
import type { PartView } from "../../engine/src/checks/view.ts";
import { eliminate, solveDamped } from "../../engine/src/checks/mechanism/linear.ts";
import { LOOSE, networkOf, Reduction, SCALE } from "../../engine/src/checks/mechanism/network.ts";
import type { MechanismJoint } from "../../engine/src/checks/mechanism/network.ts";
import { analyse, driveOf, follow, lockedCouplings, Mechanism } from "../../engine/src/checks/mechanism/solver.ts";
import type { Analysis, Drive, Movement, Solved, State } from "../../engine/src/checks/mechanism/solver.ts";
import { compose, worldPoint } from "../../engine/src/dsl/placement.ts";
import { addVec, cross, dot, IDENTITY, length, movePoint, mulMat, mulVec, rotationAbout, subVec } from "../../engine/src/math.ts";
import type { Vec3 } from "../../engine/src/math.ts";
import { Sketch } from "../../engine/src/sketch/sketch.ts";
import { near } from "../../test/fixtures/assert.ts";
import * as f from "../../test/fixtures/models.ts";
import { carriage } from "../../test/fixtures/rigs/carriage.ts";
import { corner } from "../../test/fixtures/rigs/corner.ts";
import { deadPoint } from "../../test/fixtures/rigs/dead-point.ts";
import { differential } from "../../test/fixtures/rigs/differential.ts";
import { elbowGripper } from "../../test/fixtures/rigs/elbow-gripper.ts";
import { gearbox } from "../../test/fixtures/rigs/gearbox.ts";
import { parallelogram } from "../../test/fixtures/rigs/parallelogram.ts";
import { CRANK, LINK, slider } from "../../test/fixtures/rigs/slider.ts";
import { steering } from "../../test/fixtures/rigs/steering.ts";
import { swingingMotor } from "../../test/fixtures/rigs/swinging-motor.ts";
import { smallModels } from "../../test/fixtures/small-models.ts";
import { NO_GEOMETRY } from "../../test/fixtures/workspace.ts";

const SKIP = { skip: NO_GEOMETRY };
const STUD = 20; // LDU
const RADIANS = Math.PI / 180;
const CLOSED = 1e-4; // LDU by which a solved loop may miss
const STILL = 4e-4; // turns per turn of a driver below which a part stands still

// A model with its analysis, its parts found by label.
class Rig {
  readonly view: ModelView;
  readonly an: Analysis;
  constructor(m: Model, slides = false) {
    this.view = new ModelView(toModelJson(m));
    this.an = analyse(this.view, slides);
  }
  part(label: string): PartView {
    const p = this.view.parts.find((x) => x.label === label);
    assert.ok(p, `no part labelled ${label}`);
    return p;
  }
  body(label: string): number {
    return this.an.mech.bodyOf(this.part(label).id);
  }
  // The drive of the joint a motor, a hand or a spring moves; the part's label, else the only one of its kind.
  drive(by: Drive["by"], label?: string): Drive {
    const joints = this.an.net.joints.filter((j) => {
      const ids = by === "motor" ? [j.motor] : by === "hand" ? j.hands : j.spring ? [j.a] : [];
      return label === undefined ? ids.some((id) => id !== null) : ids.includes(this.part(label).id);
    });
    assert.equal(joints.length, 1);
    const d = driveOf(this.an, joints[0], by);
    assert.ok(d, "its joint moves nothing");
    return d;
  }
  // Follows a drive from the built pose to `to`, degrees or LDU, in equal steps, every loop closed, and looks at each pose.
  follow(d: Drive, to: number, steps: number, look: (s: State, at: number) => void = () => {}): Solved {
    const unit = this.an.mech.coords[d.coord].kind === "turn" ? SCALE * RADIANS : 1;
    let pose: Solved = { state: this.an.mech.built(), way: new Float64Array(), miss: 0, worst: null, held: [] };
    for (let k = 1; k <= steps; k += 1) {
      pose = follow(this.an, d, pose.state, (to * unit) / steps);
      assert.ok(pose.miss <= CLOSED, `a loop misses by ${pose.miss} LDU at ${(to * k) / steps}`);
      look(pose.state, (to * k) / steps);
    }
    return pose;
  }
  // How fast a body turns against the ground when a drive or a movement runs, turns per turn of it about an axis.
  turning(label: string, rate: Float64Array, axis: Vec3): number {
    return dot(this.an.mech.velocity(this.an.at, rate)[this.body(label)].w, axis) * SCALE;
  }
  // How far the middle of a part has moved from its built place.
  shift(label: string, s: State): Vec3 {
    const { position } = this.part(label);
    const { rotation, shift } = s.moves[this.body(label)];
    return subVec(addVec(mulVec(rotation, position), shift), position);
  }
  // How far a part has turned from its built place about an axis, degrees, -180 to 180.
  turn(label: string, s: State, axis: Vec3): number {
    return turnAbout(s.moves[this.body(label)].rotation, axis);
  }
  held(kind: Movement["held"]): Movement[] {
    return this.an.movements.filter((m) => m.held === kind);
  }
}

const [X, Y, Z]: Vec3[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

// How far a rotation turns the direction square to an axis, degrees.
function turnAbout(r: State["moves"][number]["rotation"], axis: Vec3): number {
  const from = cross(axis, Math.abs(axis[0]) < 0.9 ? X : Y);
  const to = mulVec(r, from);
  return Math.atan2(dot(cross(from, to), axis), dot(from, to)) / RADIANS;
}

// Degrees between two angles.
const apart = (a: number, b: number): number => Math.abs(((((a - b + 180) % 360) + 360) % 360) - 180);


// The root of a rising or falling function between two points, by halving.
function root(g: (x: number) => number, low: number, high: number): number {
  const sign = Math.sign(g(low));
  for (let i = 0; i < 60; i += 1) {
    const middle = (low + high) / 2;
    if (Math.sign(g(middle)) === sign) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

test("elimination leaves the highest ranked columns free and takes a small entry for zero", () => {
  const rows = [[1, -2, 0], [0, 1, -3]].map((r) => Float64Array.from(r));
  const { free, motions } = eliminate(rows, 3, [0, 2, 1], 0.01);
  assert.deepEqual([free, motions.map((m) => [...m])], [[1], [[2, 1, 1 / 3]]]);
  assert.deepEqual(eliminate([Float64Array.from([0, 0.02, 0])], 3, [0, 0, 0], 0.03).free, [0, 1, 2]);
});

test("a linkage pushed past its dead point stays in line and is open by what is missing", SKIP, () => {
  for (const side of [1, -1] as const) {
    const r = new Rig(deadPoint(60, side));
    const d = r.drive("hand");
    const crank = (s: State): number => -turnAbout(s.moves[r.body("crank")].rotation, Z); // up from where it is drawn
    const hole = (label: string, name: string, s: State): Vec3 => movePoint(s.moves[r.body(label)], worldPoint(r.part(label), r.part(label).catalog.connectors.find((c) => c.name === name)!.mid));
    const way = Math.sign(crank(r.follow(d, 1, 1).state));
    let { state } = r.follow(d, 29 * way, 29);
    for (const past of [0.2, 0.4, 0.6]) {
      const pose = follow(r.an, d, state, way * (30 + past - crank(state)) * SCALE * RADIANS);
      state = pose.state;
      // From the crank's end to the rocker's hinge, studs.
      const [x, y] = [8 + 6 * Math.sin(past * RADIANS), 6 * Math.cos(past * RADIANS)];
      const missing = Math.hypot(x, y) - 10;
      near(pose.miss, (missing * STUD * x) / Math.hypot(x, y), 0.02, `side ${side}, ${past} degrees past`);
      const [tip, elbow, hinge] = [hole("crank", "hole6", state), hole("rocker", "hole5", state), hole("rocker", "hole0", state)];
      const line = subVec(tip, hinge);
      near(length(cross(subVec(elbow, hinge), line)) / length(line), 0, 3, `side ${side}, ${past} degrees past, LDU of the elbow off the line`);
    }
  }
});

test("the damped solve shares what a condition leaves open by the damping", () => {
  // x + y = 3 with y four times as stiff: x moves four times as far.
  const [x, y] = solveDamped([Float64Array.from([1, 1])], [3], Float64Array.from([1e-9, 4e-9]));
  near(x, 2.4, 1e-6);
  near(y, 0.6, 1e-6);
});

test("a differential's case turns at the mean of its two sides", SKIP, () => {
  const r = new Rig(differential());
  assert.deepEqual(r.an.movements.map((m) => m.held).sort(), ["differential", "driven"]);
  for (const { motion } of r.an.movements) near(r.turning("left wheel", motion, X) + r.turning("right wheel", motion, X) - 2 * r.turning("case", motion, X), 0, 1e-9);
  const { rate, blocked } = r.drive("motor");
  assert.equal(blocked, false);
  near(Math.abs(r.turning("case", rate, X)), 20 / 28, 1e-6);
});

test("a motor's movement is driven, on one side of a differential too", SKIP, () => {
  const r = new Rig(differential(true));
  assert.deepEqual(r.an.movements.map((m) => m.held), ["driven", "driven"]);
  // The side motor turns the right shaft backwards while the case stands.
  const { rate, blocked } = r.drive("motor", "side motor");
  assert.equal(blocked, false);
  assert.deepEqual([r.turning("left", rate, X), r.turning("right", rate, X)].map((v) => Math.round(Math.abs(v) * 1e4)), [1e4, 1e4]);
  near(r.turning("left", rate, X) + r.turning("right", rate, X), 0, 1e-5);
  near(r.turning("case", rate, X), 0, 1e-5);
});

test("a ring turns a clutch gear while its dogs stand 3 LDU or more in the gear's, and no deeper than these are", SKIP, () => {
  for (const [inside, turns] of [[2, false], [4, true], [10, true], [12, false]] as const) {
    const s = new Sketch("ring");
    s.on("6538b", [0, 0, 0], "z");
    s.on("32073", [0, 0, 2.5], "z");
    s.on("6542b", [0, 0, 1.5], "+z");
    s.part("6539", { cyl0: [0, 0, inside / STUD] }, { axis: "z", up: [1, -1, 0] });
    const { couplings } = networkOf(new ModelView(toModelJson(f.built(s))), false);
    assert.deepEqual(couplings.map((c) => c.kind), turns ? ["dogs"] : [], `${inside} LDU`);
  }
});

test("a ring at exactly a limit of the dogs turns its gear wherever it stands", SKIP, () => {
  let seed = 7;
  const next = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1; // -1 to 1
  const places = Array.from({ length: 240 }, () => ({ rotation: mulMat(rotationAbout(X, 180 * next()), rotationAbout(Y, 180 * next())), position: [500 * next(), 500 * next(), 500 * next()] as Vec3 }));
  for (const [inside, turns] of [[2.99, 0], [3, 240], [11, 240], [11.01, 0]] as const) {
    const s = new Sketch("ring");
    s.on("6538b", [0, 0, 0], "z");
    s.on("32073", [0, 0, 2.5], "z");
    s.on("6542b", [0, 0, 1.5], "+z");
    s.part("6539", { cyl0: [0, 0, inside / STUD] }, { axis: "z", up: [1, -1, 0] });
    const json = toModelJson(f.built(s));
    const engaged = places.filter((place) => {
      const parts = json.parts.map((p) => ({ ...p, ...compose(place, p) }));
      return networkOf(new ModelView({ ...json, parts }), false).couplings.some((c) => c.kind === "dogs");
    });
    assert.equal(engaged.length, turns, `${inside} LDU`);
  }
});

test("a gearbox drives 1:1 high, 0.6 low, and leaves its output loose in neutral", SKIP, () => {
  for (const [speed, freedoms, ratio] of [["high", 2, 1], ["low", 2, 0.6], ["neutral", 3, 0]] as const) {
    const r = new Rig(gearbox(speed));
    assert.equal(r.an.movements.length, freedoms, speed);
    near(Math.abs(r.turning("output", r.drive("motor").rate, Z)), ratio, 1e-5, speed);
    assert.equal(r.held("free").some((m) => m.bodies.includes(r.body("output"))), speed === "neutral");
    assert.equal(r.held("detent").length, 1);
    assert.deepEqual(lockedCouplings(r.an), [], speed);
  }
  // With its catch held in place the engaged ring keeps still against its gear, which is no lock.
  const held = new Rig(gearbox("high", (s) => {
    s.part("6632", { axlehole0: [1.25, 0, 0], axlehole1: [1.25, 0, 2] }, { axis: "x" });
    s.on("43093", [1.5, 0, 2], "x");
  }));
  assert.deepEqual(held.an.movements.map((m) => m.held), ["driven"]);
  assert.deepEqual(held.an.net.couplings.map((c) => c.kind).filter((k) => k === "dogs" || k === "catch"), ["dogs", "catch"]);
  assert.deepEqual(lockedCouplings(held.an), []);
});

test("rack steering follows its closed form", SKIP, () => {
  const r = new Rig(steering());
  const servo = r.drive("motor");
  // The rack's ball stands at (s, 40) from its middle, the portal's 40 beside its kingpin, 100 away: the turn t for which the link stays 100 long.
  const portal = (s: number): number => root((t) => Math.hypot(100 + 40 * Math.sin(t) - s, 40 * Math.cos(t) - 40) - 100, -1.4, 1.4) / RADIANS;
  const ends = [90, -90].map((to) => {
    const { state } = r.follow(servo, to, 36, (s, at) => {
      const rack = r.shift("rack", s)[0];
      near(Math.abs(rack), (128 * Math.abs(at)) / 360, 1e-3, "rack");
      near(r.turn("right portal", s, Y), portal(rack), 1e-3, "right");
      near(-r.turn("left portal", s, Y), portal(-rack), 1e-3, "left");
    });
    return Math.abs(r.turn("right portal", state, Y));
  }).sort((a, b) => a - b);
  near(ends[0], 50.6, 0.05);
  near(ends[1], 57.5, 0.05);
  assert.equal(r.held("rolls").length, 2, "both wheels roll");
});

test("a wheel on two arms follows its closed form", SKIP, () => {
  const r = new Rig(corner());
  const spring = r.drive("spring");
  assert.deepEqual(spring.joint.range, [-9, 6]);
  // Arms of 100; the shock absorber from 80 along the upper one to 40 in and 96 up from the end of that length.
  for (const to of [-9, 6]) r.follow(spring, to, 15, (s, at) => {
    const angle = root((a) => Math.hypot(100 - 80 * Math.cos(a) - 60, 96 - 80 * Math.sin(a)) - Math.hypot(40, 96) - at, -0.6, 0.6);
    const [x, y, z] = r.shift("bearing", s);
    near(x, 100 - 100 * Math.cos(angle), 1e-4, "x");
    near(y, -100 * Math.sin(angle), 1e-4, "y");
    near(z, 0, 1e-4, "z");
  });
});

test("a wheel that nothing steers is not called rolling", SKIP, () => {
  const free = new Rig(corner("free"));
  assert.ok(free.held("free").some((m) => m.bodies.includes(free.body("wheel"))));
  assert.deepEqual(free.held("rolls"), []);
  assert.deepEqual(new Rig(corner()).held("free"), []);
});

test("a universal joint turns unevenly by its closed form", SKIP, () => {
  const LEADS = { 15: 0.98, 30: 4.1, 45: 9.88 }; // degrees, by the bend
  // Bent about x the joint's output leads its input at first, bent about y it lags.
  for (const [bend, lead] of Object.entries(LEADS)) for (const about of ["x", "y"] as const) {
    const angle = Number(bend);
    const s = new Sketch("cardan");
    s.beam("32316", [-2, 0, 1.5], "+x", { axis: "z", label: "near" });
    s.on("3705", [0, 0, 2], "z", { label: "input" });
    s.on("9244c01", [0, 0, 0], "+z", { up: "+y", bend: about === "x" ? [angle, 0] : [0, angle] });
    s.at([0, 0, 0], { rotate: [about, about === "x" ? angle : -angle] }, () => {
      s.on("3705", [0, 0, -2], "z", { label: "output" });
      s.beam("32316", [-2, 0, -2.5], "+x", { axis: "z", label: "far" });
    });
    const view = new ModelView(toModelJson(f.built(s)));
    const part = (label: string): PartView => view.parts.find((p) => p.label === label)!;
    // The two bearings stand on one frame, which is not drawn.
    const net = new Reduction(view, false, LOOSE);
    net.union(part("near").id, part("far").id);
    net.tidy();
    const mech = new Mechanism(net);
    const [input, output] = ["input", "output"].map((l) => mech.bodyOf(part(l).id));
    const drive = mech.coords.findIndex((c) => c.kind === "turn" && [c.joint.a, c.joint.b].some((p) => mech.bodyOf(p) === input));
    const along = mulVec(part("output").rotation, X);
    const axis: Vec3 = dot(along, Z) < 0 ? subVec([0, 0, 0], along) : along;
    const ratio = Math.cos(angle * RADIANS) ** (about === "x" ? -1 : 1);
    let state = mech.built();
    let most = 0;
    for (let k = 1; k <= 36; k += 1) {
      const solved = mech.step(state, mech.whole, drive, 10 * RADIANS * SCALE, new Float64Array(mech.coords.length).fill(1), []);
      state = solved.state;
      assert.ok(solved.miss <= CLOSED);
      const [into, out] = [turnAbout(state.moves[input].rotation, Z), turnAbout(state.moves[output].rotation, axis)];
      near(apart(out, Math.atan2(Math.sin(into * RADIANS) * ratio, Math.cos(into * RADIANS)) / RADIANS), 0, 1e-3, `bend ${bend}, turned ${into}`);
      most = Math.max(most, apart(out, into));
    }
    near(most, lead, 0.01, `lead at ${bend}`);
  }
});

// `slider.ts` over a full turn of its crank from where it is drawn. The rod stands where the closed form puts it: the crank's end on its circle, the link from there to the rod's line.
function runSlider(r: Rig, from: number): void {
  const motor = r.drive("motor");
  assert.equal(motor.blocked, false);
  const reach = (t: number): number => STUD * (CRANK * Math.cos(t) + Math.sqrt(LINK ** 2 - (CRANK * Math.sin(t)) ** 2));
  let turned = 0;
  let last = 0;
  r.follow(motor, 1800, 180, (s) => {
    const now = r.turn("crank", s, Z);
    turned += ((now - last + 540) % 360) - 180;
    last = now;
    const [x, y, z] = r.shift("rod", s);
    near(x, reach((from + turned) * RADIANS) - reach(from * RADIANS), 1e-3, `rod at ${turned}`);
    near(Math.hypot(y, z), 0, 1e-3, "aside");
  });
  near(Math.abs(turned), 360, 1e-3);
}

test("a rod hung on a pin and guided in a hole is a slider", SKIP, () => {
  const r = new Rig(slider(), true);
  runSlider(r, 0);
});

test("two bars that turn alike for a moment stay two", SKIP, () => {
  const r = new Rig(slider(true), true);
  assert.equal(new Set(["crank", "link", "rod"].map((l) => r.body(l))).size, 3);
  runSlider(r, -90); // LDraw's y points down
});

test("two equal cranks keep one freedom when all their bars lie on one line", SKIP, () => {
  for (const flat of [false, true]) {
    const r = new Rig(parallelogram(flat));
    assert.deepEqual(r.an.movements.map((m) => m.held), ["driven"], flat ? "flat" : "square");
    assert.equal(new Set(["base", "driven crank", "rod", "crank"].map((l) => r.body(l))).size, 4);
  }
});

test("a truss is one body, and without its diagonal a four-bar", SKIP, () => {
  const bodiesOf = (m: Model): { of: (key: string) => number; all: Analysis } => {
    const all = analyse(new ModelView(toModelJson(m)), false);
    return { of: (key) => all.mech.bodyOf(key), all };
  };
  for (const [name, { m, bars }, bodies] of [
    ["truss", f.truss(true), 1], ["without its diagonal", f.truss(false), 4], ["pin triangle", f.pinTriangle(), 1],
    ["four-bar", f.doubledBar([1]), 4], ["with a doubled bar", f.doubledBar([1, -1]), 4],
  ] as const) {
    const { of, all } = bodiesOf(m);
    assert.equal(new Set(bars.map((b) => of(b.key))).size, bodies, name);
    assert.deepEqual(all.movements.map((x) => x.held), bodies === 1 ? [] : ["friction"], name);
  }
  assert.equal(bodiesOf(f.twoPins()).all.mech.ids.length, 1);
  const hinged = bodiesOf(f.onePin()).all;
  assert.deepEqual([hinged.mech.ids.length, hinged.movements.map((x) => x.held)], [2, ["free"]]);
});

test("bodies follow from the rank of all joints at once", SKIP, async () => {
  for (const [name, { default: build }] of [...await smallModels(), ["elbow-gripper", { default: elbowGripper }]] as const) {
    const { view, an } = new Rig(build());
    // Every pin, axle and bush a body of its own, and what moves alike under all joints together one body.
    const net = new Reduction(view, false, LOOSE);
    const mech = new Mechanism(net);
    const { motions } = mech.motions(mech.built(), { ...mech.whole, couplings: [] }, mech.coords.map(() => 0));
    const alike = new Map(mech.alike(mech.built(), motions).flatMap((l) => l.map((b) => [b, l[0]] as const)));
    const links = new Set(net.loops.flatMap((l) => l.links));
    const isShaft = (p: PartView): boolean => p.catalog.connectors.every((c) => ["axle", "pin", "bar-hole"].includes(c.type)) || /\bBush\b/.test(p.catalog.name);
    const rows = view.parts.filter((p) => !links.has(p)).map((p) => ({ p, all: alike.get(mech.bodyOf(p.id)) ?? mech.bodyOf(p.id), own: an.mech.bodyOf(p.id) }));
    for (const list of Map.groupBy(rows, (x) => x.all).values()) assert.equal(new Set(list.map((x) => x.own)).size, 1, `${name}: ${list[0].p.id} and what is joined to it are split`);
    // A shaft may travel with one of its holes.
    for (const list of Map.groupBy(rows, (x) => x.own).values()) {
      const joined = [...Map.groupBy(list, (x) => x.all).values()].filter((l) => !l.every((x) => isShaft(x.p)));
      assert.ok(joined.length <= 1, `${name}: ${joined.map((l) => l[0].p.id).join(" and ")} are one body`);
    }
  }
});

test("the network of a view stays as its joints alone reduce it, whatever is solved on it", SKIP, () => {
  const { m, bars } = f.truss(true);
  const view = new ModelView(toModelJson(m));
  const net = networkOf(view, false);
  assert.equal(new Set(bars.map((b) => net.body(b.key))).size, bars.length);
  assert.equal(analyse(view, false).mech.ids.length, 1);
  assert.equal(networkOf(view, false), net);
  assert.equal(net.bodies().size, bars.length);
});

test("a part on two axles through round holes slides when pushed and not before", SKIP, () => {
  assert.equal(new Rig(carriage()).an.mech.ids.length, 1);
  const r = new Rig(carriage(), true);
  assert.notEqual(r.body("carriage"), r.body("wall"));
  assert.equal(r.body("rod"), r.body("wall"), "the bushes hold the axles in the walls");
  assert.deepEqual(r.an.movements.map((m) => m.held), ["friction"]);
  const speeds = r.an.mech.velocity(r.an.at, r.an.movements[0].motion);
  const [moved, still] = [speeds[r.body("carriage")], speeds[r.body("wall")]];
  near(length(subVec(moved.w, still.w)), 0, 1e-9);
  near(length(cross(subVec(moved.v([0, 0, 0]), still.v([0, 0, 0])), Z)), 0, 1e-9);
  // Bushes on the axles, one at each end of the carriage, leave it no way to slide.
  assert.equal(new Rig(carriage({ collars: [-2.5, 2.5] }), true).an.mech.ids.length, 1);
  assert.equal(new Rig(carriage({ collars: [-2.5] }), true).an.mech.ids.length, 2);
});

test("a flat contact stops what slides", SKIP, () => {
  // Two bricks joined to nothing, one 2 LDU before either end of the carriage, their sides `x` LDU less 20 from its middle: the carriage reaches to 40.
  const between = (x: number): Analysis => {
    const json = toModelJson(carriage());
    [62, -62].forEach((z, k) => json.parts.push({ id: `brick ${k}`, part: "3003", color: 0, rotation: IDENTITY, position: [x, -64, z] }));
    return analyse(new ModelView(json), true);
  };
  const slides = ({ net }: Analysis): boolean => {
    const [own, wall] = ["carriage", "wall"].map((label) => net.body(net.view.parts.find((p) => p.label === label)!.id));
    return own !== wall;
  };
  assert.equal(slides(between(59)), false, "1 LDU of either brick stands in its way");
  assert.equal(slides(between(60)), true, "the bricks stand beside it");
});

test("a hand pushes a part along its axles where it cannot turn it", SKIP, () => {
  const r = new Rig(carriage({ hand: true }), true);
  const push = r.drive("hand");
  assert.deepEqual([r.an.mech.coords[push.coord].kind, push.blocked], ["slide", false]);
  const { state } = r.follow(push, 30, 10);
  near(length(r.shift("carriage", state)), 30, 1e-6);
});

test("a rail that carries something beside its line slides", SKIP, () => {
  assert.equal(lockedCouplings(new Rig(elbowGripper()).an).filter((c) => c.kind === "rack").length, 2);
  const r = new Rig(elbowGripper(), true);
  assert.deepEqual(lockedCouplings(r.an), []);
  const servo = r.drive("motor", "gripper motor");
  const racks = r.view.parts.filter((p) => p.label === "rack");
  const { state } = r.follow(servo, 90, 30, (s) => {
    for (const p of racks) near(turnAbout(s.moves[r.an.mech.bodyOf(p.id)].rotation, Z), 0, 1e-3, "a rack turns");
  });
  const [a, b] = racks.map((p) => {
    const m = state.moves[r.an.mech.bodyOf(p.id)];
    return subVec(addVec(mulVec(m.rotation, p.position), m.shift), p.position);
  });
  near(length(a), 25.4, 0.1);
  near(length(addVec(a, b)), 0, 1e-3, "the racks run apart by different ways");
});

test("racks end to end are one row", SKIP, () => {
  const r = new Rig(carriage({ racks: 2 }), true);
  const crank = r.drive("hand");
  const rows = r.an.net.couplings.filter((c) => c.kind === "rack");
  assert.ok(rows.length > 0);
  const pitch = r.part("rack").catalog.gear!.rack!.pitchLdu;
  const perTurn = r.part("pinion").catalog.gear!.teeth! * pitch;
  // 30 LDU to either side of the seam, where each rack alone ends.
  for (const way of [1, -1]) {
    const { state } = r.follow(crank, (way * 30 * 360) / perTurn, 20, (s) => {
      for (const c of rows) assert.ok(c.ends!.left((p) => s.moves[r.an.mech.bodyOf(p)]) > 0, "the pinion runs off the row");
    });
    near(length(r.shift("carriage", state)), 30, 1e-3);
  }
  const [first] = rows;
  near(first.ends!.left((p) => r.an.mech.built().moves[r.an.mech.bodyOf(p)]), 80, 1e-6, "LDU to the end of the row");
});

test("an axle that swings under two shock absorbers is not locked", SKIP, () => {
  const s = new Sketch("live-axle", { stepLimit: null });
  s.at([0, 0, -0.5], {}, () => {
    for (const level of [0, 13]) s.brick("3895", [-6, 0], level);
    for (const level of [3, 6, 9]) s.brick("3010", [-2, 0], level);
    s.brick("3710", [-2, 0], 12);
  });
  s.on("3673", [0, 0.7, 0.5], "z");
  s.beam("32525", [-5, 0.7, 1], "+x", { axis: "z", label: "axle" });
  for (const [x, label] of [[-5, "left"], [5, "right"]] as const) {
    s.on("3673", [x, 0.7, 1.5], "z");
    s.on("32556", [x, 5.9, 1], "z");
    s.part("731c05", { hole0: [x, 5.9, 2], hole1: [x, 0.7, 2] }, { axis: "z", label });
  }
  const r = new Rig(f.built(s));
  assert.deepEqual(r.an.movements.map((m) => m.held), ["driven"]);
  assert.ok(r.an.movements[0].bodies.includes(r.body("axle")));
  const spring = r.drive("spring", "left");
  assert.equal(spring.blocked, false);
  for (const way of [1, -1]) {
    const { state } = r.follow(spring, way * 5, 10);
    near(Math.abs(r.turn("axle", state, Z)), 5 / 100 / RADIANS, 0.1);
  }
});

test("a slow train is not locked", SKIP, () => {
  // Four stages of 8:40, each shaft three studs beside the one before.
  const s = new Sketch("slow-train", { stepLimit: null });
  s.beam("3703", [-1, 0, 0], "+x");
  for (const x of [-1, 1]) s.on("2780", [x, 0, -0.5], "z");
  s.on("99499c01", [0, 0, -1], "z", { up: "+y", front: "+z", label: "motor" });
  for (let k = 0; k <= 4; k += 1) {
    s.on("3706", [3 * k, 0, k === 0 ? 1.5 : 2.5], "z", { label: `shaft ${k}` });
    if (k > 0) s.on("3649", [3 * k, 0, k], "z");
    if (k < 4) s.on("3647", [3 * k, 0, k + 1], "z");
  }
  const r = new Rig(f.built(s));
  const shafts = [0, 1, 2, 3, 4].map((k) => `shaft ${k}`);
  assert.equal(new Set(["motor", ...shafts].map((l) => r.body(l))).size, 6);
  assert.deepEqual(lockedCouplings(r.an), []);
  const { rate, blocked } = r.drive("motor");
  assert.equal(blocked, false);
  shafts.forEach((l, k) => near(Math.abs(r.turning(l, rate, Z)) * 5 ** k, 1, 1e-3, l));
});

// The gear train with beams on an axle in its 40 tooth gear, the first at z 3.
function hung(at: [x: number, y: number], more: (s: Sketch, x: number, y: number) => void): Rig {
  return new Rig(f.threeGearTrain((s) => {
    s.on("32073", [...at, 3], "z");
    more(s, ...at);
  }));
}

test("a part that only teeth join to the rest is turned by them", SKIP, () => {
  // The motor's 8 tooth gear on the ring of a turntable that stands beside it, joined to nothing.
  const s = new Sketch("ring", { stepLimit: null });
  s.beam("3703", [-7, -0.5, 0], "+x");
  s.brick("58120c01", [-4, -5.5], 0, { label: "motor" });
  s.on("3705", [-3, 1.5, 1.5], "z");
  s.on("3647", [-3, 1.5, 1], "z");
  const turntable = s.on("48452cx1", [-7, 1.5, 2.025], "x", { up: "-z", front: "-y", label: "turntable" });
  s.on("2780", turntable.hole("hole7", 0.5), "+x", { label: "pin" });
  const r = new Rig(f.built(s));
  const motor = r.drive("motor");
  assert.equal(motor.blocked, false);
  near(Math.abs(r.turning("pin", motor.rate, Z)), 1 / 7, 1e-5);
  near(r.turning("turntable", motor.rate, Z), 0, STILL);
});

test("two sprockets on no axle are locked by their chain", SKIP, () => {
  const s = new Sketch("chain", { stepLimit: null });
  s.chain(s.on("x187", [0, 0, 0], "z"), s.on("x187", [0, 4, 0], "z"));
  assert.deepEqual(lockedCouplings(new Rig(f.built(s)).an).map((c) => c.kind), ["chain"]);
});

test("what hangs hangs level, however its axle is held", SKIP, () => {
  const places: Record<string, [number, number]> = { "a cross hole": [2, -0.5], "a round hole": [1.5, -2] };
  const stands = (r: Rig, labels: string[], what: string): void => {
    const motor = r.drive("motor");
    r.follow(motor, 1800, 60, (s, at) => {
      for (const l of labels) near(r.turn(l, s, Z), 0, 1e-3, `${what}, ${l} at ${at}`);
    });
    near(Math.abs(r.turning("wheel", motor.rate, Z)), 0.2, 1e-5);
  };
  for (const [what, at] of Object.entries(places)) {
    const two = hung(at, (s, x, y) => {
      s.beam("32524", [x, y, 3], "-y", { axis: "z", label: "first" });
      s.on("3673", [x, y - 6, 3.5], "z");
      s.beam("32524", [x, y - 6, 4], "-y", { axis: "z", label: "second" });
    });
    assert.equal(two.held("hangs").length, 2, what);
    assert.deepEqual(two.held("free"), []);
    stands(two, ["first", "second"], what);

    const upright = hung(at, (s, x, y) => s.beam("32524", [x, y, 3], "+y", { axis: "z", label: "boom" }));
    assert.deepEqual(upright.an.movements.map((m) => m.held).sort(), ["driven", "free"], what);

    const seat = hung(at, (s, x, y) => {
      for (const [z, label] of [[2, "back"], [4, "front"]] as const) s.beam("32524", [x, y, z], "-y", { axis: "z", label });
      for (const z of [2.5, 3.5]) s.on("2780", [x, y - 6, z], "z");
      s.part("3700", { hole0: [x, y - 6, 3] }, { axis: "z", up: "+y", label: "seat" });
    });
    assert.ok(seat.held("hangs").length > 0 && seat.held("free").length === 0, what);
    stands(seat, ["back", "front", "seat"], what);
  }
});

test("without a motor the heaviest body stands, however few parts it has", SKIP, () => {
  const s = new Sketch("frame-of-one", { stepLimit: null });
  s.beam("32278", [-7, 0, 0], "+x", { axis: "z", label: "frame" });
  s.on("3673", [0, 0, 0.5], "z");
  s.beam("32523", [0, 0, 1], "-y", { axis: "z", label: "pendulum" });
  for (const y of [-1, -2]) s.on("3673", [0, y, 0.5 + (y === -1 ? 0 : 1)], "z");
  const r = new Rig(f.built(s));
  assert.ok(r.an.mech.partsOf(r.body("pendulum")).length > r.an.mech.partsOf(r.body("frame")).length);
  assert.deepEqual(r.an.movements.map((m) => [m.held, m.bodies]), [["hangs", [r.body("pendulum")]]]);
});

test("loose parts keep still while a shaft turns through them", SKIP, () => {
  const r = new Rig(f.threeGearTrain((s) => {
    s.beam("32316", [1, -0.5, 2.5], "-y", { hole: 2, axis: "z", label: "balanced" });
    s.beam("32524", [1, -0.5, 3.4], "+y", { axis: "z", label: "wall" });
  }));
  const { rate, stages } = r.drive("motor");
  near(Math.abs(r.turning("wheel", rate, Z)), 0.2, 1e-5);
  for (const label of ["balanced", "wall"]) {
    near(r.turning(label, rate, Z), 0, STILL, label);
    assert.ok(stages[0].coords.includes(r.an.mech.tree[r.body(label)]!.coords[0]), `${label}: its hinge is held`);
  }
});

test("a loose part of a loop stands still while the driver moves its load", SKIP, () => {
  const r = new Rig(swingingMotor());
  assert.deepEqual(r.an.movements.map((m) => m.held).sort(), ["driven", "free"]);
  const servo = r.drive("motor");
  assert.equal(servo.blocked, false);
  assert.equal(servo.stages.length, 6, "it moves with everything loose held");
  assert.ok(servo.stages[0].coords.length < servo.stages[1].coords.length);
  assert.deepEqual(new Rig(swingingMotor("Arm", "2780")).an.movements.map((m) => m.held).sort(), ["driven", "friction"]);
});

test("friction pins of a loop give way before it stays open", SKIP, () => {
  const r = new Rig(f.actuatorArm({ drive: "58121c01" }).m);
  const lift = r.drive("motor");
  assert.equal(lift.blocked, false);
  for (const way of [1, -1]) r.follow(lift, way * 600, 12);
});

test("a sprocket on a tread is held by it, one in a chain is not", SKIP, async () => {
  const models = new Map(await smallModels());
  const hingesOf = (r: Rig, kind: "tread" | "chain"): MechanismJoint[] => {
    const own = new Set(r.an.net.loops.filter((l) => l.kind === kind).flatMap((l) => l.sprockets.map((p) => r.an.net.body(p.id))));
    assert.ok(own.size > 0, kind);
    return r.an.net.joints.filter((j) => r.an.net.body(j.a) !== r.an.net.body(j.b) && j.type === "revolute" && !j.motor && (own.has(r.an.net.body(j.a)) || own.has(r.an.net.body(j.b))));
  };
  const tread = hingesOf(new Rig(models.get("tracked-vehicle")!.default()), "tread");
  assert.ok(tread.length > 0 && tread.every((j) => j.hold === "friction"), tread.map((j) => j.hold).join());
  const chain = hingesOf(new Rig(models.get("wheel")!.default()), "chain");
  assert.ok(chain.length > 0 && chain.every((j) => j.hold === "free"), chain.map((j) => j.hold).join());
});

test("a crank on a motor's own shaft is a drive of its own", SKIP, () => {
  const r = new Rig(f.threeGearTrain((s) => s.beam("6632", [-3, 1.5, 2.25], "+y", { axis: "z", function: "By hand", label: "crank" })));
  const [motor, hand] = [r.drive("motor"), r.drive("hand")];
  assert.equal(motor.joint, hand.joint);
  assert.deepEqual([motor.joint.motor, motor.joint.hands], [r.part("motor").id, [r.part("crank").id]]);
  for (const d of [motor, hand]) {
    assert.equal(d.blocked, false);
    near(Math.abs(r.turning("output", d.rate, Z)), 0.2, 1e-5, d.by);
  }
  assert.ok(hand.stiff[hand.coord] < motor.stiff[motor.coord], "the motor does not resist the hand");
});

test("a hand turns a motor along with what it drives, a motor holds another", SKIP, () => {
  const r = new Rig(f.threeGearTrain((s) => s.beam("6632", [1, -0.5, 2.25], "+y", { axis: "z", function: "By hand", label: "crank" })));
  const hand = r.drive("hand");
  assert.deepEqual([hand.blocked, hand.stages.length], [false, 6]);
  near(Math.abs(hand.rate[r.drive("motor").coord]), 5, 1e-3);
});

test("two things that nothing joins stay two", SKIP, () => {
  const s = new Sketch("apart");
  for (const x of [0, 10]) {
    s.beam("32524", [x, 0, 0], "+y", { axis: "z", label: `post ${x}` });
    s.on("3673", [x, 0, 0.5], "z");
    s.beam("32316", [x, 0, 1], "+x", { axis: "z" });
  }
  const r = new Rig(f.built(s));
  assert.deepEqual([r.an.mech.ids.length, r.an.movements.length], [4, 2]);
  assert.notEqual(r.body("post 0"), r.body("post 10"));
});

test("gears and screws that nothing lets move against each other are locked", SKIP, () => {
  const s = new Sketch("fixed");
  const arm = s.beam("6632", [0, 0, 0], "-z", { axis: "y" });
  f.shaft(s, arm.hole("axlehole0"), "3647");
  f.shaft(s, arm.hole("axlehole1"), "x187");
  assert.deepEqual(lockedCouplings(new Rig(f.built(s)).an).map((c) => c.kind), ["spur"]);
  // Two actuators on one arm: side by side they lift it, turned against each other they hold it.
  for (const [second, locked] of [["alike", false], ["opposite", true]] as const) {
    const { m, actuator, second: other } = f.actuatorArm({ drive: "58121c01", second });
    const r = new Rig(m);
    const screws = lockedCouplings(r.an).filter((c) => c.kind === "screw").map((c) => c.parts[1]);
    assert.deepEqual(screws.sort(), locked ? [actuator.key, other!.key].sort() : [], second);
    assert.equal(r.drive("motor").blocked, locked, second);
  }
});

test("a screw moves its rod by its advance a turn, and one that nothing turns holds it", SKIP, () => {
  const { m, actuator, arm, ground } = f.actuatorArm({ drive: "58121c01" });
  const r = new Rig(m);
  const rod = r.view.parts.find((p) => p.record === actuator.key && p.id !== actuator.key)!;
  const { advanceLdu } = r.view.part(actuator.key).catalog.actuator!;
  const motor = r.drive("motor");
  assert.equal(motor.blocked, false);
  const { mech } = r.an;
  const speeds = mech.velocity(r.an.at, motor.rate);
  const [runs, stays] = [rod.id, actuator.key].map((p) => speeds[mech.bodyOf(p)].v(r.view.part(actuator.key).position));
  const along = mulVec(r.view.part(actuator.key).rotation, r.view.part(actuator.key).catalog.slide!.axis);
  near(Math.abs(dot(subVec(runs, stays), along)) * 2 * Math.PI * SCALE, advanceLdu, 1e-3);
  assert.notEqual(mech.bodyOf(arm.key), mech.bodyOf(ground.key));
  const idle = analyse(new ModelView(toModelJson(f.actuatorArm().m)), false);
  assert.equal(idle.mech.bodyOf(rod.id), idle.mech.bodyOf(actuator.key));
});

test("a pose of two movements at once takes each body's own", SKIP, () => {
  // A crank on the output, and on the crank's end a gear on an axle of its own that a hand turns.
  const r = new Rig(f.threeGearTrain((s) => {
    s.beam("6632", [1, -0.5, 2.25], "+x", { axis: "z", label: "arm" });
    s.on("4519", [2, -0.5, 3], "z");
    s.on("3647", [2, -0.5, 4], "z", { function: "Knob", label: "knob" });
  }));
  const { mech } = r.an;
  const [motor, hand] = [r.drive("motor"), r.drive("hand")];
  const turned = r.follow(motor, 450, 30).state; // a quarter turn of the output
  const spun = r.follow(hand, 40, 4).state;
  const both = mech.combine(turned, [motor.coord, ...mech.partOf([motor.coord]).coords], spun);
  near(Math.abs(r.turn("arm", both, Z)), 90, 1e-3);
  near(apart(r.turn("knob", both, Z), r.turn("arm", both, Z) + r.turn("knob", spun, Z)), 0, 1e-3);
  near(length(subVec(r.shift("knob", both), r.shift("knob", turned))), 0, 1e-3);
});
