// Small dense linear algebra for mechanisms: free columns and motions by elimination, and a damped least-squares solve.

export interface Elimination {
  free: number[]; // columns left without a pivot
  motions: Float64Array[]; // per free column, the value every column takes when that one moves by 1 and the other free ones stay
}

// Gauss-Jordan elimination of rows of `n` entries, each pivot the largest entry left. Columns take pivots in the order of `rank`, lowest first, so that high-ranked columns stay free where the rows allow it. Entries at or below `tolerance` count as zero.
export function eliminate(rows: Float64Array[], n: number, rank: number[], tolerance: number): Elimination {
  const m = rows.map((r) => Float64Array.from(r));
  const pivotRow = new Int32Array(n).fill(-1);
  const used = new Uint8Array(m.length);
  const [most, at] = [new Float64Array(m.length), new Int32Array(m.length)]; // per row, its largest entry that may still be a pivot, and its column
  const filled = new Int32Array(n);
  for (const level of [...new Set(rank)].sort((a, b) => a - b)) {
    const columns = Int32Array.from(rank.flatMap((r, j) => (r === level ? [j] : [])));
    const measure = (i: number): void => {
      const row = m[i];
      let [best, bj] = [tolerance, -1];
      for (let c = 0; c < columns.length; c += 1) {
        const j = columns[c];
        const v = Math.abs(row[j]);
        if (v > best && pivotRow[j] < 0) {
          best = v;
          bj = j;
        }
      }
      most[i] = best;
      at[i] = bj;
    };
    for (let i = 0; i < m.length; i += 1) if (!used[i]) measure(i);
    for (;;) {
      let [best, bi] = [tolerance, -1];
      for (let i = 0; i < m.length; i += 1) if (!used[i] && most[i] > best) {
        best = most[i];
        bi = i;
      }
      if (bi < 0) break;
      const bj = at[bi];
      used[bi] = 1;
      pivotRow[bj] = bi;
      const p = m[bi];
      const k = 1 / p[bj];
      let count = 0;
      for (let j = 0; j < n; j += 1) if (p[j] !== 0) {
        p[j] *= k;
        filled[count] = j;
        count += 1;
      }
      for (let i = 0; i < m.length; i += 1) {
        const f = i === bi ? 0 : m[i][bj];
        if (f === 0) continue;
        const row = m[i];
        for (let c = 0; c < count; c += 1) row[filled[c]] -= f * p[filled[c]];
        row[bj] = 0;
        if (!used[i]) measure(i);
      }
    }
  }
  const free = Array.from({ length: n }, (_, j) => j).filter((j) => pivotRow[j] < 0);
  const motions = free.map((f) => Float64Array.from({ length: n }, (_, j) => (j === f ? 1 : pivotRow[j] >= 0 ? -m[pivotRow[j]][f] : 0)));
  return { free, motions };
}

// The x that minimises |A x - b|^2 + sum of damp[j] * x[j]^2, by Cholesky on the normal equations. Every damp is above 0.
export function solveDamped(rows: Float64Array[], b: number[], damp: Float64Array): Float64Array {
  const n = damp.length;
  const h = new Float64Array(n * n); // the lower triangle of the normal matrix, then its factor
  const x = new Float64Array(n);
  rows.forEach((row, r) => {
    const at: number[] = [];
    for (let j = 0; j < n; j += 1) if (row[j] !== 0) at.push(j);
    for (const i of at) {
      x[i] += row[i] * b[r];
      for (const j of at) {
        if (j > i) break;
        h[i * n + j] += row[i] * row[j];
      }
    }
  });
  const first = new Int32Array(n); // per row of the triangle, its first column that is not 0, which the factor shares
  for (let i = 0; i < n; i += 1) {
    h[i * n + i] += damp[i];
    while (first[i] < i && h[i * n + first[i]] === 0) first[i] += 1;
    for (let j = first[i]; j <= i; j += 1) {
      let s = h[i * n + j];
      for (let k = Math.max(first[i], first[j]); k < j; k += 1) s -= h[i * n + k] * h[j * n + k];
      h[i * n + j] = i === j ? Math.sqrt(Math.max(s, Number.MIN_VALUE)) : s / h[j * n + j];
    }
  }
  for (let i = 0; i < n; i += 1) {
    let s = x[i];
    for (let k = first[i]; k < i; k += 1) s -= h[i * n + k] * x[k];
    x[i] = s / h[i * n + i];
  }
  for (let i = n - 1; i >= 0; i -= 1) {
    let s = x[i];
    for (let k = i + 1; k < n; k += 1) s -= h[k * n + i] * x[k];
    x[i] = s / h[i * n + i];
  }
  return x;
}
