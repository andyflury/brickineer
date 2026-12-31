// How the pieces of a model are cut into numbered bags.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bagsOf } from "../engine/src/order/bags.ts";
import { bagged } from "../engine/src/order/prepare.ts";
import { piecesOf, stepsOf, wholeOf } from "../engine/src/order/list.ts";
import { buildOrder } from "../engine/src/viewer/steps.ts";
import { smallModels } from "./fixtures/small-models.ts";
import { NO_GEOMETRY } from "./fixtures/workspace.ts";

const sum = (ns: number[]): number => ns.reduce((a, b) => a + b, 0);
const sizesOf = (sizes: number[], starts: number[]): number[] => starts.map((s, i) => sum(sizes.slice(s, starts[i + 1])));

test("the bags of 1 to 1000 pieces hold 100 to 140 each, and fewer where no number of bags does", () => {
  for (let total = 1; total <= 1000; total += 1) {
    const sizes = Array<number>(total).fill(1);
    const bags = sizesOf(sizes, bagsOf(sizes));
    assert.equal(sum(bags), total);
    assert.ok(Math.max(...bags) - Math.min(...bags) <= 1, `${total}: ${bags}`);
    const [few, many] = [Math.ceil(total / 140), Math.floor(total / 100)];
    if (few > many) assert.equal(bags.length, total < 100 ? 1 : total < 200 ? 2 : 3, String(total));
    else {
      assert.ok(Math.min(...bags) >= 100 && Math.max(...bags) <= 140, `${total}: ${bags}`);
      for (let n = few; n <= many; n += 1) assert.ok(Math.abs(bags.length - total / 122) <= Math.abs(n - total / 122) + 1e-9, `${total}: ${bags.length} or ${n}`);
    }
  }
});

test("no other cut is nearer to the mean, and of equal ones the first bag that differs begins earlier", () => {
  let seed = 7;
  const random = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
  for (let run = 0; run < 200; run += 1) {
    const sizes = Array.from({ length: 3 + random(8) }, () => random(4) * 25);
    const starts = bagsOf(sizes);
    if (starts.length < 2) continue;
    const at = sizes.flatMap((s, i) => (s > 0 ? [i] : []));
    const cuts = (from: number, more: number): number[][] => (more === 0 ? [[]] : at.flatMap((s, i) => (i < from ? [] : cuts(i + 1, more - 1).map((rest) => [s, ...rest]))));
    const all = cuts(1, starts.length - 1).map((rest) => [at[0], ...rest]);
    const mean = sum(sizes) / starts.length;
    const far = (cut: number[]): number => Math.round(sum(sizesOf(sizes, cut).map((n) => (n - mean) ** 2)) * 1e6);
    const least = Math.min(...all.map(far));
    assert.deepEqual(starts, all.find((cut) => far(cut) === least), sizes.join()); // `all` runs from the earliest cut on
    assert.deepEqual(bagsOf(sizes), starts);
  }
});

test("a step is never split, one without a piece begins no bag, and there are at most 100 bags", () => {
  assert.deepEqual(bagsOf([200]), [0]);
  assert.deepEqual(bagsOf([10, 200, 10]).length, 2);
  assert.deepEqual(bagsOf([0, 60, 0, 60, 0, 60, 60, 0]), [1, 5]);
  assert.deepEqual(bagsOf([0, 0]), []);
  assert.deepEqual(bagsOf([]), []);
  assert.equal(bagsOf(Array<number>(300).fill(100)).length, 100);
});

test("the bags of a model add up to their lines, and what a line is short of is missing from its last bags", { skip: NO_GEOMETRY }, async () => {
  let cut = 0;
  for (const [name, module] of await smallModels()) {
    const model = module.default();
    const count = stepsOf(model).length;
    assert.deepEqual(stepsOf(model).map((s) => s.length), buildOrder(model).steps.map((s) => sum(s.lines.map((l) => l.count))), `${name}: the viewer's steps`);
    const pieces = piecesOf(name, model);
    const { wants } = wholeOf(pieces);
    const settled = (short: number): Parameters<typeof bagged>[2] => {
      const sent = new Map(wants.map((w) => [w, { colour: w.colour, count: Math.max(0, w.count - short) }]));
      return { sent, lines: wants.flatMap((w) => (sent.get(w)!.count === 0 ? [] : [{ part: w.part, colour: w.colour, count: sent.get(w)!.count }])) };
    };
    const whole = bagged(pieces, count, settled(0));
    if (whole.starts === undefined) continue;
    cut += 1;
    assert.ok(whole.steps!.length === count && sum(whole.steps!) === pieces.length);
    assert.equal(sum(whole.sizes), sum(wants.map((w) => w.count)));
    for (const l of whole.lines) assert.equal(sum(l.bags!.map((b) => b.count)), l.count);
    whole.sizes.forEach((size, i) => assert.equal(sum(whole.lines.flatMap((l) => l.bags!.filter((b) => b.bag === i + 1).map((b) => b.count))), size));
    const less = settled(1);
    const short = bagged(pieces, count, less);
    if (short.starts) for (const l of short.lines) {
      const want = wants.find((w) => w.part === l.part && w.colour === l.colour)!;
      const bagOf = (step: number): number => short.starts!.findLastIndex((s) => s <= step) + 1;
      assert.equal(Math.max(...l.bags!.map((b) => b.bag)), bagOf(want.pieces[want.count - 2].step), l.part);
    }
  }
  assert.ok(cut > 0, "one model has bags");
});
