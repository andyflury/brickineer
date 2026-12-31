import { test } from "node:test";
import assert from "node:assert/strict";
import { getPart } from "../src/catalog/load.ts";
import { checkConnection } from "../src/checks/connection.ts";
import { networkOf } from "../src/checks/mechanism/network.ts";
import { checkMotion } from "../src/checks/motion.ts";
import type { MotionReport } from "../src/checks/motion.ts";
import type { Finding } from "../src/checks/report.ts";
import { canMate } from "../src/dsl/compat.ts";
import type { Sketch } from "../src/sketch/sketch.ts";
import { viewOf } from "./slats.ts";

const found = (draw: (s: Sketch) => void): Finding[] => checkConnection(viewOf(draw)).findings;

test("a plug holds firm where the table says so, and a rod in the same hole turns and slides", () => {
  const plugged = networkOf(viewOf((s) => s.join([s.beam("slat5", [0, 0, 0], "+x"), s.beam("slat5", [0, 0, 0.5], "+x")], { pins: 1 })), true);
  assert.equal(plugged.bodies().size, 1);
  assert.deepEqual(plugged.joints, []);

  const loose = networkOf(viewOf((s) => {
    s.beam("slat5", [0, 0, 0], "+x");
    s.on("rod4", [2, 0, 0], "z");
  }), true);
  assert.equal(loose.bodies().size, 2);
  const [joint, ...others] = loose.joints;
  assert.deepEqual(others, []);
  assert.deepEqual([joint.type, joint.bore, joint.hold], ["cylindrical", true, "free"]);
  assert.deepEqual(joint.range, [-50, 50]); // half of the rod and of the hole are 56.25, of which half the hole, 6.25, has to stay in it

  // Pushed nowhere, the rod goes with one of two slats and the other turns on it.
  const pair = networkOf(viewOf((s) => {
    for (const z of [0.5, -0.5]) s.beam("slat5", [0, 0, z], "+x");
    s.on("rod4", [2, 0, 0], "z");
  }), false);
  assert.equal(pair.bodies().size, 2);
  assert.notEqual(pair.body("p0"), pair.body("p1"));
});

test("a hand on a cog turns the rod it sits on, and the two only pass a turn on", () => {
  const { findings, data } = checkMotion(viewOf((s) => {
    s.beam("slat5", [0, 0, 0], "+x");
    s.on("rod4", [2, 0, 0], "z");
    s.on("cog12", [2, 0, 0.6], "z", { function: "Turn" });
    s.on("cog30", [2, 0, -0.6], "z");
  }));
  assert.deepEqual(findings.map((f) => f.code), ["function-still"]);
  assert.match(findings[0].message, /moves nothing but its own shaft$/);
  assert.deepEqual((data as MotionReport).trains.map((t) => t.moves), [["p1", "p2", "p3"]]);
});

// A rod `deep` LDU in the output of a turner, whose mouth looks to the front.
const inOutput = (deep: number) => (s: Sketch): void => {
  s.part("turner", { socket0: [0, 0, 0] }, { axis: "-z", up: "+y" });
  s.on("rod4", [0, 0, 0.5 + 2 - deep / 25], "z");
};

test("a rod that sits less deep than the table asks is shallow, and one that sits a third in is not", () => {
  assert.deepEqual(found(inOutput(25 / 3)), []);
  const [shallow, ...others] = found(inOutput(8));
  assert.deepEqual(others, []);
  assert.equal(shallow.code, "shallow");
  assert.match(shallow.message, /bar engages 8\.0 LDU, wants 8\.3$/);
  const apart = found(inOutput(5));
  assert.deepEqual(apart.map((f) => f.code), ["undeclared", "floating"]);
  assert.match(apart[0].message, /reaches less than a quarter into/);
});

test("a pair the table lacks does not mate, though the ends are drawn alike", () => {
  const inCog = (id: string) => (s: Sketch): void => {
    s.on("cog12", [0, 0, 0], "z");
    s.on(id, [0, 0, 0], "z");
  };
  const [[rod], [plug], [socket]] = ["rod4", "plug", "cog12"].map((id) => getPart(id).connectors);
  assert.equal(rod.secs.split(" ")[1], plug.secs.split(" ")[1]);
  assert.deepEqual([canMate(rod, socket), canMate(plug, socket), canMate(socket, plug)], [true, false, false]);
  assert.deepEqual(found(inCog("rod4")), []);
  const findings = found(inCog("plug"));
  assert.deepEqual(findings.map((f) => f.code), ["undeclared-invalid", "floating"]);
  assert.match(findings[0].message, /pin cannot mate with socket$/);
});

test("a slat that nothing holds floats, and one on two plugs does not", () => {
  const two = (plugged: boolean) => (s: Sketch): void => {
    const slats = [0, 0.5].map((z) => s.beam("slat5", [0, 0, z], "+x"));
    if (plugged) s.join(slats, { pins: 2 });
  };
  assert.deepEqual(found(two(false)).map((f) => [f.severity, f.code]), [["error", "floating"]]);
  assert.deepEqual(found(two(true)), []);
});
