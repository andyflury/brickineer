// The free motions of a linear system and its damped solution, on rows that are mostly 0, as a mechanism's are.
import { test } from "node:test";
import assert from "node:assert/strict";
import { eliminate, solveDamped } from "../src/checks/mechanism/linear.ts";
import type { Elimination } from "../src/checks/mechanism/linear.ts";

const N = 24;
// Each row holds a few numbers in two places far apart; the last one repeats the sum of the first two.
const chain = Array.from({ length: 15 }, (_, r) => Float64Array.from({ length: N }, (_, j) => (j === r ? 2 : j === r + 1 ? -1 - r / 7 : j === (r * 5 + 9) % N ? 0.5 : 0)));
const rows = [...chain, chain[0].map((v, j) => v + chain[1][j])];
const times = (row: Float64Array, x: Float64Array): number => row.reduce((sum, v, j) => sum + v * x[j], 0);

test("every free motion keeps all rows at 0, and there is one for each column the rows leave", () => {
  const rank = Array.from({ length: N }, (_, j) => (j % 6 === 0 ? 1 : 0));
  const { free, motions } = eliminate(rows, N, rank, 1e-9);
  assert.equal(free.length, N - chain.length);
  assert.ok([0, 6, 12, 18].every((j) => free.includes(j)), `the columns of high rank stay free: ${free.join(" ")}`);
  motions.forEach((x, k) => {
    free.forEach((j, l) => assert.equal(x[j], k === l ? 1 : 0));
    for (const row of rows) assert.ok(Math.abs(times(row, x)) < 1e-9);
  });
});

// The same elimination with every entry left looked at for each pivot, the first of the largest by row and then by column.
function plain(rows: Float64Array[], n: number, rank: number[], tolerance: number): Elimination {
  const m = rows.map((r) => [...r]);
  const pivotRow: number[] = Array(n).fill(-1);
  for (const level of [...new Set(rank)].sort((a, b) => a - b)) for (;;) {
    let [best, bi, bj] = [tolerance, -1, -1];
    m.forEach((row, i) => row.forEach((v, j) => {
      if (rank[j] === level && pivotRow[j] < 0 && !pivotRow.includes(i) && Math.abs(v) > best) [best, bi, bj] = [Math.abs(v), i, j];
    }));
    if (bi < 0) break;
    pivotRow[bj] = bi;
    const k = 1 / m[bi][bj];
    m[bi] = m[bi].map((v) => v * k);
    const pivot = m[bi];
    m.forEach((row, i) => {
      const f = row[bj];
      if (i === bi || f === 0) return;
      pivot.forEach((v, j) => (row[j] -= f * v));
      row[bj] = 0;
    });
  }
  const free = pivotRow.flatMap((i, j) => (i < 0 ? [j] : []));
  return { free, motions: free.map((f) => Float64Array.from(pivotRow, (i, j) => (j === f ? 1 : i >= 0 ? -m[i][f] : 0))) };
}

test("each pivot is the largest entry left, on sparse rows with entries about the tolerance", () => {
  let seed = 7;
  const next = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < 48; k += 1) {
    const sparse = Array.from({ length: 18 }, () => Float64Array.from({ length: N }, () => (next() < 0.15 ? (next() - 0.5) * (next() < 0.3 ? 0.1 : 2) : 0)));
    const rank = Array.from({ length: N }, () => Math.floor(3 * next()));
    const [fast, slow] = [eliminate(sparse, N, rank, 0.03), plain(sparse, N, rank, 0.03)];
    assert.deepEqual(fast.free, slow.free, `matrix ${k}`);
    fast.motions.forEach((x, c) => x.forEach((v, j) => assert.ok(v === slow.motions[c][j], `matrix ${k}, motion ${c}, column ${j}: ${v}, not ${slow.motions[c][j]}`)));
  }
});

test("the damped solution leaves the sum it minimises without a slope", () => {
  const b = rows.map((_, r) => Math.sin(r + 1));
  const damp = Float64Array.from({ length: N }, (_, j) => 0.01 * (1 + (j % 3)));
  const x = solveDamped(rows, b, damp);
  const miss = rows.map((row, r) => times(row, x) - b[r]);
  for (let j = 0; j < N; j += 1) assert.ok(Math.abs(rows.reduce((sum, row, r) => sum + row[j] * miss[r], 0) + damp[j] * x[j]) < 1e-9, `column ${j}`);
  assert.ok(x.some((v) => Math.abs(v) > 0.1));
});
