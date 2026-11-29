/**
 * Bar-level order-flow indicators modelled on the DeepCharts articles read in
 * session 4 (research/DEEPCHARTS_RESEARCH.md → "Session-4 additions"):
 *
 *   Dynamic POC        — POC of the last N bars, with ±% envelopes
 *   Divergence Detector — price breaks a zig-zag swing but volume / delta do not confirm
 *   Stop Spotter       — threshold rule set flagging bars that look like stop runs
 *   Imbalance Rejector — diagonal imbalance against the move at the extreme of a swing bar
 *
 * DeepCharts' exact formulas are not published; these are transparent re-implementations
 * of the described behaviour. Everything here is a HEURISTIC and is labelled as such in the UI.
 * All prices are raw price indices (pi); rows use the footprint row grouping.
 */
import { diagonalImbalances, valueArea, type FPBar } from './footprint';

// ───────────────────────── Dynamic POC ─────────────────────────

export interface DynPocPoint {
  /** bar index the value belongs to (computed over bars [i-n+1 .. i]) */
  i: number;
  /** POC row (price index of the row's bottom) */
  row: number;
}

/**
 * Rolling point of control: the row with the most volume over the last `n` bars,
 * evaluated for each bar index in [from, to]. Ties → the row closest to the last close.
 */
export function dynamicPoc(bars: FPBar[], n: number, from: number, to: number): DynPocPoint[] {
  const out: DynPocPoint[] = [];
  if (n < 1 || !bars.length) return out;
  from = Math.max(0, from);
  to = Math.min(bars.length - 1, to);
  if (from > to) return out;
  const vol = new Map<number, number>();
  const add = (b: FPBar, sgn: 1 | -1) => {
    for (const [r, l] of b.levels) {
      const v = (vol.get(r) ?? 0) + sgn * (l.bid + l.ask);
      if (v <= 1e-12) vol.delete(r);
      else vol.set(r, v);
    }
  };
  // prime the window ending at `from`
  for (let j = Math.max(0, from - n + 1); j <= from; j++) add(bars[j], 1);
  for (let i = from; i <= to; i++) {
    if (i > from) {
      add(bars[i], 1);
      if (i - n >= 0) add(bars[i - n], -1);
    }
    let best = NaN,
      bv = -1;
    const c = bars[i].c;
    for (const [r, v] of vol) if (v > bv + 1e-12 || (Math.abs(v - bv) <= 1e-12 && Math.abs(r - c) < Math.abs(best - c))) (best = r), (bv = v);
    if (isFinite(best)) out.push({ i, row: best });
  }
  return out;
}

// ───────────────────────── Zig-zag swings ─────────────────────────

export interface Swing {
  kind: 'high' | 'low';
  /** bar index of the extreme */
  i: number;
  /** price index of the extreme */
  pi: number;
  /** bar index at which the swing became known (reversal of revTicks completed) */
  ci: number;
}

/**
 * Zig-zag on bar highs/lows: a swing is confirmed once price reverses `revTicks` from the
 * running extreme. A bar that makes a new extreme cannot also confirm the reversal from it
 * (intrabar order is unknown). `pending` is the developing leg's extreme (not confirmed).
 */
export function zigzag(bars: FPBar[], revTicks: number): { swings: Swing[]; pending: Omit<Swing, 'ci'> | null } {
  const swings: Swing[] = [];
  if (!bars.length) return { swings, pending: null };
  let dir = 0; // 1 = up-leg (tracking a high), -1 = down-leg (tracking a low), 0 = undecided
  let hi = bars[0].h,
    hiI = 0,
    lo = bars[0].l,
    loI = 0;
  for (let i = 1; i < bars.length; i++) {
    const b = bars[i];
    if (dir === 0) {
      if (b.h > hi) (hi = b.h), (hiI = i);
      if (b.l < lo) (lo = b.l), (loI = i);
      if (hi - lo >= revTicks) {
        if (hiI < loI) {
          swings.push({ kind: 'high', i: hiI, pi: hi, ci: i });
          dir = -1;
        } else {
          swings.push({ kind: 'low', i: loI, pi: lo, ci: i });
          dir = 1;
        }
      }
    } else if (dir === 1) {
      if (b.h > hi) (hi = b.h), (hiI = i);
      else if (hi - b.l >= revTicks) {
        swings.push({ kind: 'high', i: hiI, pi: hi, ci: i });
        dir = -1;
        (lo = b.l), (loI = i);
      }
    } else {
      if (b.l < lo) (lo = b.l), (loI = i);
      else if (b.h - lo >= revTicks) {
        swings.push({ kind: 'low', i: loI, pi: lo, ci: i });
        dir = 1;
        (hi = b.h), (hiI = i);
      }
    }
  }
  const pending = dir === 1 ? { kind: 'high' as const, i: hiI, pi: hi } : dir === -1 ? { kind: 'low' as const, i: loI, pi: lo } : null;
  return { swings, pending };
}

// ───────────────────────── Divergence Detector ─────────────────────────

export interface Divergence {
  /** bar that broke the previous swing */
  i: number;
  /** 'bearish' = higher high without confirmation; 'bullish' = lower low without confirmation */
  side: 'bearish' | 'bullish';
  /** which measures failed to confirm */
  on: ('volume' | 'delta')[];
  /** the swing that was broken */
  ref: Swing;
  detail: string;
}

/**
 * Price takes out the previous zig-zag swing high (low) but the breaking bar's
 * volume and/or delta do not exceed the bar that made that swing (delta measured in
 * the direction of the break). `mode` selects which measures must diverge.
 */
export function divergences(bars: FPBar[], revTicks: number, mode: 'volume' | 'delta' | 'both' | 'any' = 'any'): Divergence[] {
  const out: Divergence[] = [];
  const { swings } = zigzag(bars, revTicks);
  let lastHigh: Swing | null = null,
    lastLow: Swing | null = null;
  let si = 0;
  let brokeHigh = false,
    brokeLow = false;
  for (let i = 0; i < bars.length; i++) {
    // a swing becomes a reference level only after the bar that confirmed it (no look-ahead)
    while (si < swings.length && swings[si].ci < i) {
      const s = swings[si++];
      if (s.kind === 'high') (lastHigh = s), (brokeHigh = false);
      else (lastLow = s), (brokeLow = false);
    }
    const b = bars[i];
    const test = (ref: Swing, side: 'bearish' | 'bullish') => {
      const r = bars[ref.i];
      const sgn = side === 'bearish' ? 1 : -1;
      const failed: ('volume' | 'delta')[] = [];
      if (b.vol <= r.vol) failed.push('volume');
      if (sgn * b.delta <= sgn * r.delta) failed.push('delta');
      const ok = mode === 'any' ? failed.length > 0 : mode === 'both' ? failed.length === 2 : failed.includes(mode);
      if (ok)
        out.push({ i, side, on: mode === 'both' || mode === 'any' ? failed : [mode], ref, detail: `${side === 'bearish' ? 'higher high' : 'lower low'}; vol ${b.vol.toFixed(2)} vs ${r.vol.toFixed(2)}, Δ ${b.delta.toFixed(2)} vs ${r.delta.toFixed(2)}` });
    };
    if (lastHigh && !brokeHigh && b.h > lastHigh.pi) {
      brokeHigh = true;
      test(lastHigh, 'bearish');
    }
    if (lastLow && !brokeLow && b.l < lastLow.pi) {
      brokeLow = true;
      test(lastLow, 'bullish');
    }
  }
  return out;
}

// ───────────────────────── Stop Spotter ─────────────────────────

export interface StopSpotterRules {
  /** |delta| / volume ≥ this (0..1); 0 = rule off */
  deltaPct: number;
  /** bar volume ≥ this (base units); 0 = off */
  minVolume: number;
  /** volume ≥ this × previous bar's volume; 0 = off */
  volIncrease: number;
  /** |close − open| ≥ this many ticks; 0 = off */
  bodyTicks: number;
  /** ≥ this many consecutive diagonal imbalances on the delta side; 0 = off */
  consecImb: number;
  imbRatio: number;
}

export const DEFAULT_STOP_RULES: StopSpotterRules = { deltaPct: 0.35, minVolume: 0, volIncrease: 2, bodyTicks: 0, consecImb: 0, imbRatio: 3 };

/**
 * Stop Spotter: every enabled rule must pass. Direction = sign of the bar's delta
 * ('buy' = buy stops run upward, 'sell' = sell stops run downward). Body must agree with delta.
 */
export function stopSpotter(bars: FPBar[], i: number, r: StopSpotterRules, group: number): 'buy' | 'sell' | null {
  const b = bars[i];
  if (!b || b.vol <= 0 || b.delta === 0) return null;
  const side = b.delta > 0 ? 'buy' : 'sell';
  if ((side === 'buy' && b.c < b.o) || (side === 'sell' && b.c > b.o)) return null;
  if (r.deltaPct > 0 && Math.abs(b.delta) / b.vol < r.deltaPct) return null;
  if (r.minVolume > 0 && b.vol < r.minVolume) return null;
  if (r.volIncrease > 0) {
    const p = bars[i - 1];
    if (!p || b.vol < r.volIncrease * p.vol) return null;
  }
  if (r.bodyTicks > 0 && Math.abs(b.c - b.o) < r.bodyTicks) return null;
  if (r.consecImb > 0) {
    const imbs = diagonalImbalances(b, { ratio: r.imbRatio, minVol: 0, zerosAsOnes: false, step: Math.max(1, group) })
      .filter((m) => m.side === side)
      .map((m) => m.row)
      .sort((x, y) => x - y);
    let run = imbs.length ? 1 : 0,
      best = run;
    for (let k = 1; k < imbs.length; k++) {
      run = imbs[k] - imbs[k - 1] === Math.max(1, group) ? run + 1 : 1;
      best = Math.max(best, run);
    }
    if (best < r.consecImb) return null;
  }
  return side;
}

// ───────────────────────── Imbalance Rejector ─────────────────────────

export interface Rejection {
  i: number;
  /** 'bearish' at a swing high (sell imbalance near the top), 'bullish' at a swing low */
  side: 'bearish' | 'bullish';
  row: number;
}

/**
 * Imbalance Rejector: bar i makes the highest high (lowest low) of the last `lookback` bars
 * AND carries a diagonal imbalance AGAINST the move within `nearRows` rows of that extreme
 * (sell imbalance at the high → bearish rejection; buy imbalance at the low → bullish).
 */
export function imbalanceRejections(bars: FPBar[], from: number, to: number, o: { lookback: number; nearRows: number; ratio: number; group: number }): Rejection[] {
  const out: Rejection[] = [];
  const g = Math.max(1, o.group);
  for (let i = Math.max(1, from); i <= Math.min(to, bars.length - 1); i++) {
    const b = bars[i];
    let isHigh = true,
      isLow = true;
    for (let j = Math.max(0, i - o.lookback); j < i; j++) {
      if (bars[j].h >= b.h) isHigh = false;
      if (bars[j].l <= b.l) isLow = false;
    }
    if (!isHigh && !isLow) continue;
    const imbs = diagonalImbalances(b, { ratio: o.ratio, minVol: 0, zerosAsOnes: false, step: g });
    const topRow = Math.floor(b.h / g) * g,
      botRow = Math.floor(b.l / g) * g;
    if (isHigh) {
      const m = imbs.find((x) => x.side === 'sell' && topRow - x.row <= o.nearRows * g);
      if (m) out.push({ i, side: 'bearish', row: m.row });
    }
    if (isLow) {
      const m = imbs.find((x) => x.side === 'buy' && x.row - botRow <= o.nearRows * g);
      if (m) out.push({ i, side: 'bullish', row: m.row });
    }
  }
  return out;
}

// ───────────────────────── Developing POC / value area ─────────────────────────

/**
 * Sierra VbP "Calculate Developing POC and Value Area": for every bar, the POC / VAH / VAL of all
 * volume since the last reset (UTC-aligned `resetMs`, e.g. one day) up to and including that bar.
 * Rows are the footprint rows (bucket bottoms).
 */
export function developingValueArea(bars: FPBar[], resetMs: number, vaPct: number, group: number): { poc: number; vah: number; val: number }[] {
  const out: { poc: number; vah: number; val: number }[] = [];
  const vols = new Map<number, number>();
  let period = NaN;
  for (const b of bars) {
    const p = resetMs > 0 ? Math.floor(b.t0 / resetMs) : 0;
    if (p !== period) {
      period = p;
      vols.clear();
    }
    for (const [r, l] of b.levels) vols.set(r, (vols.get(r) ?? 0) + l.bid + l.ask);
    out.push(valueArea(vols, vaPct, Math.max(1, group)));
  }
  return out;
}

