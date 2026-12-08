/**
 * Chart patterns (session 18): swings, harmonic XABCD patterns, Elliott impulse counts, fair value gaps
 * and candlestick patterns.
 *
 * What is published and what is not (research/MOTIVEWAVE_RESEARCH.md):
 * - harmonic point ratios: Carney's pages (Gartley, Bat, Butterfly, Crab, 5-0); the remaining ranges are the
 *   commonly used ones. MotiveWave publishes neither its tolerances nor its score, so both are Veltrix's.
 * - Elliott: only the three textbook rules are hard; everything else feeds the score. The count is a HEURISTIC:
 *   the same chart usually allows several valid counts.
 * - fair value gap: MotiveWave's documented definition and its four mitigation modes.
 */
type S = number[];

export interface Pivot {
  i: number;
  p: number;
  /** 1 = swing high, −1 = swing low */
  dir: 1 | -1;
  /** bar at which the swing was confirmed; NaN while it can still move */
  ci: number;
}

/** alternating swing points; a swing is confirmed once price reverses by `pct` (0.02 = 2 %). The last one is provisional. */
export function swings(h: S, l: S, pct: number): Pivot[] {
  const out: Pivot[] = [];
  if (!h.length) return out;
  let hi = 0,
    lo = 0,
    dir = 0;
  for (let i = 0; i < h.length; i++) {
    if (dir === 0) {
      if (h[i] > h[hi]) hi = i;
      if (l[i] < l[lo]) lo = i;
      if (hi !== lo || i > 0) {
        // the first swing is whichever extreme is followed by a reversal first
        if (i > hi && l[i] <= h[hi] * (1 - pct)) {
          out.push({ i: hi, p: h[hi], dir: 1, ci: i });
          dir = -1;
          lo = i;
        } else if (i > lo && h[i] >= l[lo] * (1 + pct)) {
          out.push({ i: lo, p: l[lo], dir: -1, ci: i });
          dir = 1;
          hi = i;
        }
      }
    } else if (dir > 0) {
      if (h[i] > h[hi]) hi = i;
      else if (l[i] <= h[hi] * (1 - pct)) {
        out.push({ i: hi, p: h[hi], dir: 1, ci: i });
        dir = -1;
        lo = i;
      }
    } else {
      if (l[i] < l[lo]) lo = i;
      else if (h[i] >= l[lo] * (1 + pct)) {
        out.push({ i: lo, p: l[lo], dir: -1, ci: i });
        dir = 1;
        hi = i;
      }
    }
  }
  if (dir) out.push(dir > 0 ? { i: hi, p: h[hi], dir: 1, ci: NaN } : { i: lo, p: l[lo], dir: -1, ci: NaN });
  return out;
}

// ───────── harmonic patterns ─────────
type R = [number, number];
interface HarmonicDef {
  name: string;
  /** AB / XA */
  b: R;
  /** BC / AB */
  c: R;
  /** CD / BC */
  cd: R;
  /** AD / XA (XD measured from A); null when D is defined otherwise */
  d: R | null;
  /** D as a retracement of X→C (Cypher) */
  xc?: R;
  /** AB = CD family: CD / AB */
  abcd?: R;
}
const at = (x: number): R => [x, x];
export const HARMONICS: HarmonicDef[] = [
  { name: 'Gartley', b: at(0.618), c: [0.382, 0.886], cd: [1.13, 1.618], d: at(0.786) },
  { name: 'Bat', b: [0.382, 0.5], c: [0.382, 0.886], cd: [1.618, 2.618], d: at(0.886) },
  { name: 'Alt Bat', b: at(0.382), c: [0.382, 0.886], cd: [2, 3.618], d: at(1.13) },
  { name: 'Butterfly', b: at(0.786), c: [0.382, 0.886], cd: [1.618, 2.618], d: at(1.27) },
  { name: 'Crab', b: [0.382, 0.618], c: [0.382, 0.886], cd: [2.24, 3.618], d: at(1.618) },
  { name: 'Deep Crab', b: at(0.886), c: [0.382, 0.886], cd: [2, 3.618], d: at(1.618) },
  { name: 'Shark', b: [0.382, 0.618], c: [1.13, 1.618], cd: [1.618, 2.24], d: [0.886, 1.13] },
  { name: 'Cypher', b: [0.382, 0.618], c: [1.272, 2], cd: [1.272, 2], d: null, xc: at(0.786) },
  { name: '5-0', b: [1.13, 1.618], c: [1.618, 2.24], cd: at(0.5), d: null },
  { name: 'AB=CD', b: [0, Infinity], c: [0.382, 0.886], cd: [1.13, 2.618], d: null, abcd: at(1) },
  { name: 'Alt AB=CD', b: [0, Infinity], c: [0.382, 0.886], cd: [1.13, 3.618], d: null, abcd: [1.27, 1.618] },
];

export interface Harmonic {
  name: string;
  /** direction expected after D */
  dir: 1 | -1;
  points: Pivot[]; // X A B C D (D of a forming pattern is a projection)
  /** potential reversal zone for D */
  prz: [number, number];
  state: 'complete' | 'forming';
  /** 0…100: closeness of the ratios to the definition */
  score: number;
  rating: Rating;
  ratios: { ab: number; bc: number; cd: number; ad: number };
}
export type Rating = 'Excellent' | 'Very good' | 'Good' | 'Fair';
export const rate = (s: number): Rating => (s >= 85 ? 'Excellent' : s >= 65 ? 'Very good' : s >= 40 ? 'Good' : 'Fair');

/** 0 inside the range, else the relative distance to its nearest edge */
const miss = (v: number, [lo, hi]: R) => (v < lo ? (lo - v) / lo : v > hi ? (v - hi) / hi : 0);

function judge(def: HarmonicDef, [X, A, B, C, D]: Pivot[], tol: number) {
  const xa = Math.abs(A.p - X.p),
    ab = Math.abs(B.p - A.p),
    bc = Math.abs(C.p - B.p),
    cd = Math.abs(D.p - C.p),
    ad = Math.abs(D.p - A.p),
    xc = Math.abs(C.p - X.p);
  if (!(xa > 0 && ab > 0 && bc > 0 && xc > 0)) return null;
  const r = { ab: ab / xa, bc: bc / ab, cd: cd / bc, ad: ad / xa };
  const errs = [miss(r.ab, def.b), miss(r.bc, def.c), miss(r.cd, def.cd)];
  if (def.d) errs.push(miss(r.ad, def.d));
  if (def.xc) errs.push(miss(cd / xc, def.xc));
  if (def.abcd) errs.push(miss(cd / ab, def.abcd));
  if (errs.some((e) => !(e <= tol))) return null;
  // bullish: X low … D low. D must be below C (and above for bearish), which alternation guarantees
  const score = 100 * (1 - errs.reduce((a, b) => a + b, 0) / (errs.length * tol));
  return { r, score };
}

/** price zone for D implied by the definition, given X A B C */
function zone(def: HarmonicDef, X: Pivot, A: Pivot, B: Pivot, C: Pivot): [number, number] | null {
  const s = -C.dir; // D lies in the opposite direction from C
  const xa = Math.abs(A.p - X.p),
    ab = Math.abs(B.p - A.p),
    bc = Math.abs(C.p - B.p);
  // every rule gives a range for |CD|; the zone is their intersection
  const ranges: R[] = [[def.cd[0] * bc, def.cd[1] * bc]];
  const a2c = Math.abs(C.p - A.p) * (C.dir * (C.p - A.p) > 0 ? 1 : -1); // how far C lies beyond A
  if (def.d) ranges.push([def.d[0] * xa + a2c, def.d[1] * xa + a2c]);
  if (def.xc) ranges.push(def.xc.map((k) => k * Math.abs(C.p - X.p)) as R);
  if (def.abcd) ranges.push(def.abcd.map((k) => k * ab) as R);
  const point = ranges.length > 1 ? ranges[ranges.length - 1] : ranges[0]; // the defining ratio of D
  const lo = Math.max(...ranges.map((x) => x[0] * 0.95)),
    hi = Math.min(...ranges.map((x) => x[1] * 1.05));
  if (lo > hi) return null;
  const d0 = C.p + s * Math.max(lo, point[0] * 0.98),
    d1 = C.p + s * Math.min(hi, point[1] * 1.02);
  return d0 < d1 ? [d0, d1] : [d1, d0];
}

/**
 * Harmonic patterns whose last point is one of the most recent swings.
 * @param tol allowed relative error of each ratio (0.05 = 5 %)
 * @param last price now (to keep only forming patterns that have not overshot their zone)
 */
export function harmonics(pv: Pivot[], opts: { tol?: number; recent?: number; last?: number; names?: string[] } = {}): Harmonic[] {
  const tol = opts.tol ?? 0.06,
    recent = opts.recent ?? 2;
  const defs = HARMONICS.filter((d) => !opts.names || opts.names.includes(d.name));
  const out: Harmonic[] = [];
  for (let k = Math.max(4, pv.length - recent); k < pv.length; k++) {
    const pts = pv.slice(k - 4, k + 1);
    for (const def of defs) {
      const j = judge(def, pts, tol);
      if (!j) continue;
      const D = pts[4];
      out.push({ name: def.name, dir: D.dir === -1 ? 1 : -1, points: pts, prz: zone(def, pts[0], pts[1], pts[2], pts[3]) ?? [D.p, D.p], state: 'complete', score: j.score, rating: rate(j.score), ratios: j.r });
    }
  }
  // forming: X A B C confirmed, price on its way from C to the zone
  const C = pv[pv.length - 2];
  if (pv.length >= 5 && C && opts.last !== undefined) {
    const [X, A, B] = pv.slice(-5, -2);
    const tip = pv[pv.length - 1];
    for (const def of defs) {
      if (out.some((o) => o.name === def.name && o.points[4].i === tip.i)) continue;
      const z = zone(def, X, A, B, C);
      if (!z) continue;
      const xa = Math.abs(A.p - X.p),
        ab = Math.abs(B.p - A.p),
        bc = Math.abs(C.p - B.p);
      if (!(xa > 0 && ab > 0)) continue;
      const errs = [miss(ab / xa, def.b), miss(bc / ab, def.c)];
      if (errs.some((e) => e > tol)) continue;
      const near = C.dir === 1 ? z[1] : z[0],
        far = C.dir === 1 ? z[0] : z[1];
      const beyond = C.dir === 1 ? Math.min(tip.p, opts.last) < far : Math.max(tip.p, opts.last) > far;
      const gone = C.dir === 1 ? opts.last > C.p : opts.last < C.p;
      if (beyond || gone) continue;
      const score = 100 * (1 - errs.reduce((a, b) => a + b, 0) / (errs.length * tol));
      const D: Pivot = { i: tip.i, p: near, dir: tip.dir, ci: NaN };
      out.push({ name: def.name, dir: C.dir === 1 ? 1 : -1, points: [X, A, B, C, D], prz: z, state: 'forming', score, rating: rate(score), ratios: { ab: ab / xa, bc: bc / ab, cd: Math.abs(near - C.p) / bc, ad: Math.abs(near - A.p) / xa } });
    }
  }
  return out.sort((a, b) => b.points[4].i - a.points[4].i || b.score - a.score);
}

// ───────── Elliott impulse ─────────
export interface ElliottCount {
  dir: 1 | -1;
  /** swing points 0, 1, 2 … n (n = waves labelled so far; the last one may still be provisional) */
  points: Pivot[];
  /** the wave the last point ends (1…5), or 6…8 = A, B, C of the correction */
  wave: number;
  score: number;
  rating: Rating;
  /** price that breaks this count */
  invalidation: number;
}
export const waveName = (k: number) => (k <= 5 ? String(k) : 'ABC'[k - 6]);

/** 1 at the ideal, falling to 0 at the edges of [lo, hi] and outside */
const fit = (v: number, ideal: number, lo: number, hi: number) => (v <= lo || v >= hi ? 0 : v < ideal ? (v - lo) / (ideal - lo) : (hi - v) / (hi - ideal));

/** check the points 0…n (n ≤ 5) of an impulse; null if a hard rule is broken */
function impulse(q: Pivot[]): { score: number; invalidation: number } | null {
  const d = q[1].dir; // up impulse: point 1 is a high
  const len = (a: number, b: number) => d * (q[b].p - q[a].p); // positive in the impulse direction
  const g: number[] = [];
  let inv = q[0].p;
  const w1 = len(0, 1);
  if (!(w1 > 0)) return null;
  if (q.length > 2) {
    const w2 = -len(1, 2);
    if (!(w2 > 0) || w2 >= w1) return null; // rule 1: wave 2 never passes the start of wave 1
    g.push(fit(w2 / w1, 0.618, 0.1, 1));
  }
  if (q.length > 3) {
    const w3 = len(2, 3);
    if (d * (q[3].p - q[1].p) <= 0) return null; // wave 3 goes beyond wave 1
    g.push(fit(w3 / w1, 1.618, 0.6, 4.5));
    inv = q[1].p; // wave 4 may not enter wave 1
  }
  if (q.length > 4) {
    const w4 = -len(3, 4);
    if (!(w4 > 0) || d * (q[4].p - q[1].p) <= 0) return null; // rule 3: no overlap with wave 1
    g.push(fit(w4 / len(2, 3), 0.382, 0.05, 0.9));
    inv = q[1].p;
  }
  if (q.length > 5) {
    const w3 = len(2, 3),
      w5 = len(4, 5);
    if (!(w5 > 0) || (w3 < w1 && w3 < w5)) return null; // rule 2: wave 3 is never the shortest
    g.push(fit(w5 / w1, 1, 0.2, 3), d * (q[5].p - q[3].p) > 0 ? 1 : 0.2); // a fifth that fails to pass wave 3 is weak
    inv = q[4].p;
  }
  return { score: g.length ? (100 * g.reduce((a, b) => a + b, 0)) / g.length : 0, invalidation: inv };
}

/** Best-scoring Elliott counts that end at the last swing (longest first). */
export function elliott(pv: Pivot[], minWaves = 3): ElliottCount[] {
  const out: ElliottCount[] = [];
  for (let n = 8; n >= minWaves; n--) {
    if (pv.length < n + 1) continue;
    const q = pv.slice(-(n + 1));
    const r = impulse(q.slice(0, Math.min(6, n + 1)));
    if (!r) continue;
    const d = q[1].dir;
    let { score, invalidation } = r;
    if (n > 5) {
      // correction A-B(-C) after five waves: B stays below wave 5, C does not pass the start of the impulse
      if (n >= 7 && d * (q[7].p - q[5].p) >= 0) continue;
      const deepest = n >= 8 ? q[8].p : q[6].p;
      if (d * (deepest - q[0].p) <= 0) continue;
      invalidation = n >= 7 ? (n >= 8 ? q[0].p : q[5].p) : q[0].p;
      score *= 0.95;
    }
    out.push({ dir: d, points: q, wave: n, score, rating: rate(score), invalidation });
  }
  return out;
}

// ───────── fair value gaps ─────────
export interface Fvg {
  dir: 1 | -1;
  /** middle candle */
  i: number;
  lo: number;
  hi: number;
  /** bar that mitigated it (−1 = still open) */
  end: number;
}
export type FvgMode = 'through' | 'close' | 'half' | 'touch';
export function fairValueGaps(d: { o: S; h: S; l: S; c: S }, o: { mode?: FvgMode; min?: number; middleDir?: boolean; atr?: S; atrMult?: number } = {}): Fvg[] {
  const mode = o.mode ?? 'through';
  const n = d.c.length;
  const out: Fvg[] = [];
  // the last bar is still forming: a gap is confirmed only when its third candle has closed
  for (let i = 1; i < n - 2; i++) {
    const up = d.l[i + 1] - d.h[i - 1],
      dn = d.l[i - 1] - d.h[i + 1];
    const dir = up > 0 ? 1 : dn > 0 ? -1 : 0;
    if (!dir || Math.max(up, dn) < (o.min ?? 0)) continue;
    if (o.middleDir && Math.sign(d.c[i] - d.o[i]) !== dir) continue;
    if (o.atr && o.atrMult && !(d.h[i] - d.l[i] > o.atrMult * o.atr[i])) continue;
    const lo = dir > 0 ? d.h[i - 1] : d.h[i + 1],
      hi = dir > 0 ? d.l[i + 1] : d.l[i - 1];
    let end = -1;
    for (let k = i + 2; k < n && end < 0; k++) {
      const x = dir > 0 ? d.l[k] : d.h[k];
      const reach = (p: number) => (dir > 0 ? x <= p : x >= p);
      const far = dir > 0 ? lo : hi,
        near = dir > 0 ? hi : lo;
      if (mode === 'touch' ? reach(near) : mode === 'half' ? reach((lo + hi) / 2) : mode === 'through' ? reach(far) : k < n - 1 && (dir > 0 ? d.c[k] < far : d.c[k] > far)) end = k;
    }
    out.push({ dir: dir as 1 | -1, i, lo, hi, end });
  }
  return out;
}

// ───────── candlestick patterns ─────────
/** per pattern a series of 1 (bullish), −1 (bearish), 0. Doji: 1 = present (no direction). */
export function candlePatterns(o: S, h: S, l: S, c: S): Record<string, S> {
  const n = c.length;
  const keys = ['doji', 'hammer', 'star', 'engulfing', 'harami', 'piercing', 'threestar', 'soldiers', 'inside', 'outside', 'pinbar', 'marubozu'] as const;
  const r = Object.fromEntries(keys.map((k) => [k, new Array(n).fill(0)])) as Record<(typeof keys)[number], S>;
  const body = (i: number) => Math.abs(c[i] - o[i]),
    rng = (i: number) => h[i] - l[i],
    up = (i: number) => c[i] > o[i],
    dn = (i: number) => c[i] < o[i],
    top = (i: number) => Math.max(o[i], c[i]),
    bot = (i: number) => Math.min(o[i], c[i]);
  for (let i = 0; i < n; i++) {
    const R = rng(i),
      B = body(i);
    if (!(R > 0)) continue;
    if (B <= 0.05 * R) r.doji[i] = 1;
    const uw = h[i] - top(i),
      lw = bot(i) - l[i];
    // trend before the bar: five-bar change of close
    const tr = i >= 5 ? Math.sign(c[i - 1] - c[i - 5]) : 0;
    if (B > 0.05 * R && lw >= 2 * B && uw <= 0.15 * R && tr < 0) r.hammer[i] = 1;
    if (B > 0.05 * R && uw >= 2 * B && lw <= 0.15 * R && tr > 0) r.star[i] = -1;
    if (lw >= 0.66 * R) r.pinbar[i] = 1;
    else if (uw >= 0.66 * R) r.pinbar[i] = -1;
    if (B >= 0.95 * R) r.marubozu[i] = up(i) ? 1 : -1;
    if (i < 1) continue;
    const p = i - 1;
    if (up(i) && dn(p) && c[i] >= o[p] && o[i] <= c[p] && B > body(p)) r.engulfing[i] = 1;
    if (dn(i) && up(p) && c[i] <= o[p] && o[i] >= c[p] && B > body(p)) r.engulfing[i] = -1;
    if (body(p) > 0.6 * rng(p) && top(i) <= top(p) && bot(i) >= bot(p) && B < 0.5 * body(p)) r.harami[i] = dn(p) ? 1 : -1;
    const mid = (o[p] + c[p]) / 2;
    if (dn(p) && up(i) && o[i] <= c[p] && c[i] > mid && c[i] < o[p] && body(p) > 0.5 * rng(p)) r.piercing[i] = 1;
    if (up(p) && dn(i) && o[i] >= c[p] && c[i] < mid && c[i] > o[p] && body(p) > 0.5 * rng(p)) r.piercing[i] = -1;
    if (h[i] < h[p] && l[i] > l[p]) r.inside[i] = up(p) ? 1 : -1;
    if (h[i] > h[p] && l[i] < l[p]) r.outside[i] = up(i) ? 1 : -1;
    if (i < 2) continue;
    const q = i - 2;
    const small = body(p) < 0.35 * body(q) && body(q) > 0.5 * rng(q);
    if (small && dn(q) && up(i) && c[i] > (o[q] + c[q]) / 2 && top(p) <= mid2(o[q], c[q])) r.threestar[i] = 1;
    if (small && up(q) && dn(i) && c[i] < (o[q] + c[q]) / 2 && bot(p) >= mid2(o[q], c[q])) r.threestar[i] = -1;
    const run = (f: (k: number) => boolean) => f(i) && f(p) && f(q) && [i, p, q].every((k) => body(k) > 0.5 * rng(k));
    if (run(up) && c[i] > c[p] && c[p] > c[q] && o[i] > o[p] && o[p] > o[q]) r.soldiers[i] = 1;
    if (run(dn) && c[i] < c[p] && c[p] < c[q] && o[i] < o[p] && o[p] < o[q]) r.soldiers[i] = -1;
  }
  return r;
}
const mid2 = (a: number, b: number) => (a + b) / 2;
export const CANDLE_LABEL: Record<string, string> = { doji: 'Doji', hammer: 'Hammer', star: 'Shooting star', engulfing: 'Engulfing', harami: 'Harami', piercing: 'Piercing / dark cloud', threestar: 'Morning / evening star', soldiers: 'Three soldiers / crows', inside: 'Inside bar', outside: 'Outside bar', pinbar: 'Pin bar', marubozu: 'Marubozu' };
