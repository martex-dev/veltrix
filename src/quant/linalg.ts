/** Small dense linear algebra for research panels (tens of rows, not thousands). */
export type Mat = number[][];

/** solve A·x = b (Gaussian elimination with pivoting); null when A is singular */
export function solve(A: Mat, b: number[]): number[] | null {
  const n = b.length;
  const m = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
    if (!(Math.abs(m[p][c]) > 1e-14)) return null;
    [m[c], m[p]] = [m[p], m[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = m[r][c] / m[c][c];
      if (f) for (let k = c; k <= n; k++) m[r][k] -= f * m[c][k];
    }
  }
  return m.map((r, i) => r[n] / r[i]);
}

export interface Ols {
  b: number[];
  se: number[];
  t: number[];
  r2: number;
  resid: number[];
  /** residual sum of squares */
  rss: number;
}

/** least squares of y on the columns of X (add a column of ones for a constant); null when singular or too few rows */
export function ols(y: number[], X: Mat): Ols | null {
  const n = y.length,
    k = X[0]?.length ?? 0;
  if (n <= k || !k) return null;
  const XtX: Mat = Array.from({ length: k }, () => new Array(k).fill(0));
  const Xty = new Array<number>(k).fill(0);
  for (let i = 0; i < n; i++)
    for (let a = 0; a < k; a++) {
      Xty[a] += X[i][a] * y[i];
      for (let c = 0; c < k; c++) XtX[a][c] += X[i][a] * X[i][c];
    }
  const b = solve(XtX, Xty);
  if (!b) return null;
  const resid = y.map((v, i) => v - X[i].reduce((s, x, j) => s + x * b[j], 0));
  const rss = resid.reduce((s, e) => s + e * e, 0);
  const my = y.reduce((s, v) => s + v, 0) / n;
  const tss = y.reduce((s, v) => s + (v - my) ** 2, 0);
  const s2 = rss / (n - k);
  const se = b.map((_, j) => {
    const col = solve(XtX, b.map((_, i) => (i === j ? 1 : 0)));
    return col ? Math.sqrt(Math.max(0, s2 * col[j])) : NaN;
  });
  return { b, se, t: b.map((v, j) => v / se[j]), r2: tss > 0 ? 1 - rss / tss : NaN, resid, rss };
}

/** eigenvalues (descending) and eigenvectors (rows, sign fixed so the largest component is positive) of a symmetric matrix (Jacobi) */
export function eigenSym(A: Mat): { values: number[]; vectors: Mat } {
  const n = A.length;
  const a = A.map((r) => [...r]);
  const v: Mat = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += a[p][q] ** 2;
    if (off < 1e-22) break;
    for (let p = 0; p < n; p++)
      for (let q = p + 1; q < n; q++) {
        if (Math.abs(a[p][q]) < 1e-300) continue;
        const th = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = (th >= 0 ? 1 : -1) / (Math.abs(th) + Math.sqrt(th * th + 1));
        const c = 1 / Math.sqrt(t * t + 1),
          s = t * c;
        for (let k = 0; k < n; k++) {
          const x = a[k][p],
            y = a[k][q];
          a[k][p] = c * x - s * y;
          a[k][q] = s * x + c * y;
        }
        for (let k = 0; k < n; k++) {
          const x = a[p][k],
            y = a[q][k];
          a[p][k] = c * x - s * y;
          a[q][k] = s * x + c * y;
          const u = v[k][p],
            w = v[k][q];
          v[k][p] = c * u - s * w;
          v[k][q] = s * u + c * w;
        }
      }
  }
  const order = a.map((r, i) => [r[i], i] as const).sort((x, y) => y[0] - x[0]);
  return {
    values: order.map(([x]) => x),
    vectors: order.map(([, i]) => {
      const e = v.map((r) => r[i]);
      const big = e.reduce((m, x) => (Math.abs(x) > Math.abs(m) ? x : m), 0);
      return big < 0 ? e.map((x) => -x) : e;
    }),
  };
}
