/**
 * Price-only chart transforms (time is not on the x-axis): Point & Figure, Kagi, Line Break.
 * Sierra Chart and MotiveWave both offer these bar types. Each output element is shaped
 * like a Candle (t = time the element started, o/c = start/end price, h/l = extent,
 * v = volume aggregated over the source candles) plus type-specific fields, so the chart's
 * scales, crosshair and studies keep working.
 *
 * Inputs are closed candles; the last element may still change while its candle develops.
 */
import type { Candle } from '../core/types';

// ───────────────────────── Point & Figure ─────────────────────────

export interface PFColumn extends Candle {
  /** +1 = X column (rising), −1 = O column (falling) */
  dir: 1 | -1;
  /** box size in price */
  box: number;
  /** number of marks in the column */
  boxes: number;
}

/**
 * High/low method on a fixed box grid (levels = multiples of `box`).
 * X column: a new X each time the high reaches the next level up; reversal to O when the low
 * falls `reversal` boxes below the top X. O column mirrors it. The first column's direction
 * is set by whichever side first moves one box from the first close's level.
 */
export function pointFigure(candles: Candle[], box: number, reversal = 3): PFColumn[] {
  const out: PFColumn[] = [];
  if (!candles.length || !(box > 0)) return out;
  const up = (p: number) => Math.floor(p / box + 1e-9) * box; // highest level ≤ p
  const dn = (p: number) => Math.ceil(p / box - 1e-9) * box; // lowest level ≥ p
  const fix = (x: number) => +x.toFixed(10);
  const start = up(candles[0].c);
  let cur: PFColumn | null = null;
  let preV = 0; // volume before the first column is decided goes into it
  for (const k of candles) {
    if (!cur) {
      preV += k.v;
      // undecided: wait for a one-box move from the start level
      if (up(k.h) >= start + box) cur = { t: k.t, o: start, c: up(k.h), h: up(k.h), l: start, v: 0, dir: 1, box, boxes: 0 };
      else if (dn(k.l) <= start - box) cur = { t: k.t, o: start, c: dn(k.l), h: start, l: dn(k.l), v: 0, dir: -1, box, boxes: 0 };
      if (!cur) continue;
      cur.v = preV - k.v; // k.v is added below
      out.push(cur);
    } else if (cur.dir === 1) {
      if (up(k.h) > cur.h) cur.h = cur.c = up(k.h);
      else if (k.l <= cur.h - reversal * box) {
        const top: number = cur.h - box;
        cur = { t: k.t, o: top, c: dn(k.l), h: top, l: dn(k.l), v: 0, dir: -1, box, boxes: 0 };
        out.push(cur);
      }
    } else {
      if (dn(k.l) < cur.l) cur.l = cur.c = dn(k.l);
      else if (k.h >= cur.l + reversal * box) {
        const bot: number = cur.l + box;
        cur = { t: k.t, o: bot, c: up(k.h), h: up(k.h), l: bot, v: 0, dir: 1, box, boxes: 0 };
        out.push(cur);
      }
    }
    cur.v += k.v;
  }
  for (const c of out) {
    c.h = fix(c.h);
    c.l = fix(c.l);
    c.o = fix(c.o);
    c.c = fix(c.c);
    c.boxes = Math.round((c.h - c.l) / box) + 1;
  }
  return out;
}

// ───────────────────────── Kagi ─────────────────────────

export interface KagiLine extends Candle {
  dir: 1 | -1;
  /** thickness at the start of the line (true = yang/thick, false = yin/thin) */
  yangStart: boolean;
  /** price where the thickness flips inside this line (previous shoulder or waist), NaN if none */
  flipAt: number;
  yangEnd: boolean;
}

/**
 * Close-based Kagi with an absolute reversal amount. A line continues while price extends in its
 * direction and reverses after a move of `rev` against it. Thickness: the line turns yang (thick)
 * when it rises above the previous shoulder (top of the prior up line) and yin (thin) when it
 * falls below the previous waist (bottom of the prior down line).
 */
export function kagi(candles: Candle[], rev: number): KagiLine[] {
  const segs: { t: number; from: number; to: number; dir: 1 | -1; v: number }[] = [];
  if (!candles.length || !(rev > 0)) return [];
  const p0 = candles[0].c;
  let cur: (typeof segs)[number] | null = null;
  for (const k of candles) {
    const p = k.c;
    if (!cur) {
      if (Math.abs(p - p0) >= rev) {
        cur = { t: k.t, from: p0, to: p, dir: p > p0 ? 1 : -1, v: k.v };
        segs.push(cur);
      }
      continue;
    }
    if (cur.dir === 1 ? p > cur.to : p < cur.to) cur.to = p;
    else if (Math.abs(p - cur.to) >= rev) {
      cur = { t: k.t, from: cur.to, to: p, dir: cur.dir === 1 ? -1 : 1, v: 0 };
      segs.push(cur);
    }
    cur.v += k.v;
  }
  // thickness pass
  const out: KagiLine[] = [];
  let yang = segs.length ? segs[0].dir === 1 : true;
  let shoulder = NaN, // top of the previous up line
    waist = NaN; // bottom of the previous down line
  for (const s of segs) {
    const yangStart = yang;
    let flipAt = NaN;
    if (s.dir === 1 && !yang && isFinite(shoulder) && s.to > shoulder) {
      flipAt = shoulder;
      yang = true;
    } else if (s.dir === -1 && yang && isFinite(waist) && s.to < waist) {
      flipAt = waist;
      yang = false;
    }
    out.push({ t: s.t, o: s.from, c: s.to, h: Math.max(s.from, s.to), l: Math.min(s.from, s.to), v: s.v, dir: s.dir, yangStart, flipAt, yangEnd: yang });
    if (s.dir === 1) shoulder = s.to;
    else waist = s.to;
  }
  return out;
}

// ───────────────────────── Line Break ─────────────────────────

/**
 * N-line break (default 3) on closes. A new line in the current direction is added when the close
 * exceeds the last line's end; a reversal line needs the close to break the extreme of the last N
 * lines and is drawn from the start of the last line.
 */
export function lineBreak(candles: Candle[], n = 3): Candle[] {
  const out: Candle[] = [];
  if (candles.length < 2) return out;
  const ref = candles[0].c;
  let k0 = 1;
  // first line: first close that differs from the first close
  for (; k0 < candles.length && out.length === 0; k0++) {
    const k = candles[k0];
    if (k.c !== ref) out.push({ t: k.t, o: ref, c: k.c, h: Math.max(ref, k.c), l: Math.min(ref, k.c), v: k.v });
  }
  for (let i = k0; i < candles.length; i++) {
    const k = candles[i];
    const last = out[out.length - 1];
    const up = last.c > last.o;
    const recent = out.slice(-n);
    const hi = Math.max(...recent.map((x) => x.h)),
      lo = Math.min(...recent.map((x) => x.l));
    let line: Candle | null = null;
    if (up && k.c > last.c) line = { t: k.t, o: last.c, c: k.c, h: k.c, l: last.c, v: 0 };
    else if (!up && k.c < last.c) line = { t: k.t, o: last.c, c: k.c, h: last.c, l: k.c, v: 0 };
    else if (up && k.c < lo) line = { t: k.t, o: last.o, c: k.c, h: last.o, l: k.c, v: 0 };
    else if (!up && k.c > hi) line = { t: k.t, o: last.o, c: k.c, h: k.c, l: last.o, v: 0 };
    if (line) out.push(line);
    out[out.length - 1].v += k.v;
  }
  return out;
}
