/**
 * Indicators behind the MotiveWave built-in strategies (docs.motivewave.com, session 8).
 * All are causal: the value at bar i uses bars ≤ i only. Where the MotiveWave page gives no
 * guide levels, the zero line (or the oscillator's natural centre) is used and stated.
 */
import { ema, sma, wma, roc, stdev, trueRange, type S } from './indicators';

/** Vortex: VI+ = Σ|H − L₋₁| / ΣTR, VI− = Σ|L − H₋₁| / ΣTR over n bars */
export function vortex(h: S, l: S, c: S, n = 21) {
  const tr = trueRange(h, l, c);
  const vp: S = [],
    vm: S = [];
  let sp = 0,
    sm = 0,
    st = 0;
  const p = h.map((x, i) => (i ? Math.abs(x - l[i - 1]) : NaN));
  const m = l.map((x, i) => (i ? Math.abs(x - h[i - 1]) : NaN));
  for (let i = 0; i < h.length; i++) {
    if (i >= 1) {
      sp += p[i];
      sm += m[i];
      st += tr[i];
    }
    if (i > n) {
      sp -= p[i - n];
      sm -= m[i - n];
      st -= tr[i - n];
    }
    const ok = i >= n && st > 0;
    vp.push(ok ? sp / st : NaN);
    vm.push(ok ? sm / st : NaN);
  }
  return { viPlus: vp, viMinus: vm };
}

/** Coppock curve: WMA(ROC(r1) + ROC(r2), w) */
export function coppock(c: S, r1 = 14, r2 = 11, w = 10) {
  const a = roc(c, r1),
    b = roc(c, r2);
  const s = a.map((x, i) => x + b[i]);
  const first = s.findIndex((x) => isFinite(x));
  if (first < 0) return s.map(() => NaN);
  const tail = wma(s.slice(first), w);
  return [...s.slice(0, first).map(() => NaN), ...tail];
}

/** Elder Ray: MA = EMA(midpoint, n); bull = H − MA, bear = L − MA */
export function elderRay(h: S, l: S, n = 13) {
  const ma = ema(h.map((x, i) => (x + l[i]) / 2), n);
  return { ma, bull: h.map((x, i) => x - ma[i]), bear: l.map((x, i) => x - ma[i]) };
}

/**
 * Klinger volume oscillator: trend = sign of the change in H+L+C; dm = H − L; cm accumulates dm
 * while the trend persists (restarts from the previous dm + dm on a trend change);
 * VF = V · |2·dm/cm − 1| · trend · 100; KO = EMA(VF, fast) − EMA(VF, slow); signal = EMA(KO, sig).
 */
export function klinger(h: S, l: S, c: S, v: S, fast = 34, slow = 55, sig = 13) {
  const n = h.length;
  const vf: S = new Array(n).fill(0);
  let trendPrev = 0,
    cm = 0,
    dmPrev = 0;
  for (let i = 0; i < n; i++) {
    const dm = h[i] - l[i];
    const trend = i === 0 ? 0 : h[i] + l[i] + c[i] > h[i - 1] + l[i - 1] + c[i - 1] ? 1 : -1;
    cm = trend === trendPrev ? cm + dm : dmPrev + dm;
    vf[i] = i === 0 || cm === 0 ? 0 : v[i] * Math.abs(2 * (dm / cm) - 1) * trend * 100;
    trendPrev = trend;
    dmPrev = dm;
  }
  const ef = ema(vf, fast),
    es = ema(vf, slow);
  const ko = ef.map((x, i) => x - es[i]);
  return { ko, signal: ema(ko, sig) };
}

/**
 * Ehlers Center of Gravity on the midpoint, re-centred so that 0 is the middle of the window:
 * cog = (n + 1)/2 − Σ(k+1)·p[i−k] / Σp[i−k]; rises when recent prices are higher. Signal = EMA(cog, sig).
 */
export function centerOfGravity(h: S, l: S, n = 10, sig = 5) {
  const p = h.map((x, i) => (x + l[i]) / 2);
  const cog = p.map((_, i) => {
    if (i < n - 1) return NaN;
    let num = 0,
      den = 0;
    for (let k = 0; k < n; k++) {
      num += (k + 1) * p[i - k];
      den += p[i - k];
    }
    return den ? (n + 1) / 2 - num / den : NaN;
  });
  const first = cog.findIndex((x) => isFinite(x));
  const s = first < 0 ? cog.map(() => NaN) : [...cog.slice(0, first).map(() => NaN), ...ema(cog.slice(first), sig)];
  return { cog, signal: s };
}

/** Ease of Movement: midpoint move ÷ ((V / 1e6) / (H − L)), smoothed with an SMA of n */
export function easeOfMovement(h: S, l: S, v: S, n = 14) {
  const raw = h.map((x, i) => {
    if (!i) return NaN;
    const move = (x + l[i]) / 2 - (h[i - 1] + l[i - 1]) / 2;
    const range = x - l[i];
    const box = range > 0 ? v[i] / 1e6 / range : NaN;
    return box > 0 ? move / box : 0;
  });
  const first = raw.findIndex((x) => isFinite(x));
  return first < 0 ? raw : [...raw.slice(0, first).map(() => NaN), ...sma(raw.slice(first), n)];
}

/** VIDYA (Chande): k = α·σ(n)/MA(σ, n), clamped to [0, 1]; v = k·c + (1 − k)·v₋₁ */
export function vidya(c: S, alpha: number, n = 20) {
  const sd = stdev(c, n);
  const sdMa = sma(sd.map((x) => (isFinite(x) ? x : 0)), n);
  const out: S = [];
  let prev = NaN;
  for (let i = 0; i < c.length; i++) {
    const r = sdMa[i] > 0 && isFinite(sd[i]) ? sd[i] / sdMa[i] : NaN;
    if (!isFinite(r)) {
      out.push(NaN);
      continue;
    }
    const k = Math.min(1, Math.max(0, alpha * r));
    prev = isFinite(prev) ? k * c[i] + (1 - k) * prev : c[i];
    out.push(prev);
  }
  return out;
}

/** Ehlers Fisher transform of the midpoint normalised over n bars; signal = Fisher lagged by `lag` bars */
export function fisherTransform(h: S, l: S, n = 10, lag = 1) {
  const fish: S = [];
  let val = 0,
    prevF = 0;
  for (let i = 0; i < h.length; i++) {
    if (i < n - 1) {
      fish.push(NaN);
      continue;
    }
    let hh = -Infinity,
      ll = Infinity;
    for (let k = 0; k < n; k++) {
      hh = Math.max(hh, h[i - k]);
      ll = Math.min(ll, l[i - k]);
    }
    const mid = (h[i] + l[i]) / 2;
    val = 0.66 * (hh > ll ? (mid - ll) / (hh - ll) - 0.5 : 0) + 0.67 * val;
    val = Math.max(-0.999, Math.min(0.999, val));
    const f = 0.5 * Math.log((1 + val) / (1 - val)) + 0.5 * prevF;
    prevF = f;
    fish.push(f);
  }
  return { fisher: fish, signal: fish.map((_, i) => (i >= lag ? fish[i - lag] : NaN)) };
}
