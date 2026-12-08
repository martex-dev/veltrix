/** Geometry and statistics behind the chart drawing tools (no canvas). */

export interface Pt {
  x: number;
  y: number;
}

/** the two ends of the line through a and b, extended to the vertical edges x0 and x1 on the sides asked for */
export function extend(a: Pt, b: Pt, x0: number, x1: number, left: boolean, right: boolean, y0 = -1e5, y1 = 1e5): [Pt, Pt] {
  const dx = b.x - a.x,
    dy = b.y - a.y;
  if (Math.abs(dx) < 1e-9) return [left ? { x: a.x, y: dy >= 0 ? y0 : y1 } : a, right ? { x: b.x, y: dy >= 0 ? y1 : y0 } : b];
  // "right" is beyond b in the direction a→b, "left" beyond a
  const beyond = (p: Pt, dir: 1 | -1): Pt => {
    const x = dx * dir > 0 ? x1 : x0;
    return (x - p.x) * dx * dir <= 0 ? p : { x, y: p.y + (dy / dx) * (x - p.x) };
  };
  return [left ? beyond(a, -1) : a, right ? beyond(b, 1) : b];
}

/** Andrews pitchfork and its Schiff variants: where the median starts, and the middle of the two outer points */
export function pitchfork(a: Pt, b: Pt, c: Pt, kind: 'andrews' | 'schiff' | 'modified'): { from: Pt; mid: Pt; dir: Pt } {
  const from = kind === 'andrews' ? a : kind === 'schiff' ? { x: a.x, y: (a.y + b.y) / 2 } : { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const mid = { x: (b.x + c.x) / 2, y: (b.y + c.y) / 2 };
  return { from, mid, dir: { x: mid.x - from.x, y: mid.y - from.y } };
}

/** least-squares line through the values at 0, 1, 2 … and the standard deviation around it */
export function regression(ys: number[]): { a: number; b: number; sd: number; r2: number } {
  const n = ys.length;
  if (n < 2) return { a: ys[0] ?? NaN, b: 0, sd: 0, r2: NaN };
  const mx = (n - 1) / 2,
    my = ys.reduce((s, y) => s + y, 0) / n;
  let sxy = 0,
    sxx = 0,
    syy = 0;
  ys.forEach((y, i) => {
    sxy += (i - mx) * (y - my);
    sxx += (i - mx) ** 2;
    syy += (y - my) ** 2;
  });
  const b = sxy / sxx,
    a = my - b * mx;
  const sse = ys.reduce((s, y, i) => s + (y - a - b * i) ** 2, 0);
  return { a, b, sd: Math.sqrt(sse / n), r2: syy > 0 ? 1 - sse / syy : NaN };
}

/** multiples of the unit at which time zones fall */
export function timeZones(kind: 'fib' | 'lucas' | 'cycle', max: number): number[] {
  const out: number[] = kind === 'lucas' ? [1, 3] : [1, 2];
  if (kind === 'cycle') {
    for (let k = 3; k <= max && k < 500; k++) out.push(k);
    return out.filter((k) => k <= max);
  }
  while (out[out.length - 1] < max && out.length < 60) out.push(out[out.length - 1] + out[out.length - 2]);
  return out.filter((k) => k <= max);
}

/** risk/reward of a planned trade; `qty` puts `money` at risk, rounded down to whole lots */
export function riskReward(entry: number, target: number, stop: number, money: number, lot = 0) {
  const risk = Math.abs(entry - stop),
    reward = Math.abs(target - entry);
  const side: 'buy' | 'sell' = target >= entry ? 'buy' : 'sell';
  // a stop on the profit side is not a stop
  const valid = side === 'buy' ? stop < entry : stop > entry;
  const raw = risk > 0 ? money / risk : 0;
  return { side, valid, r: risk > 0 ? reward / risk : NaN, qty: lot > 0 ? +(Math.floor(raw / lot + 1e-9) * lot).toFixed(10) : raw, riskPct: risk / entry, rewardPct: reward / entry };
}

/** nearest of the bar's prices to `y` within `px` pixels, or null */
export function magnet(prices: number[], Y: (p: number) => number, y: number, px = 8): number | null {
  let best: number | null = null,
    d = px;
  for (const p of prices) {
    const e = Math.abs(Y(p) - y);
    if (e <= d) {
      d = e;
      best = p;
    }
  }
  return best;
}

/** Shift while drawing: keep to horizontal, vertical or 45° from the previous point */
export function snapAngle(from: Pt, to: Pt): Pt {
  const dx = to.x - from.x,
    dy = to.y - from.y;
  const a = Math.abs(dx),
    b = Math.abs(dy);
  if (b < a * 0.414) return { x: to.x, y: from.y };
  if (a < b * 0.414) return { x: from.x, y: to.y };
  const m = (a + b) / 2;
  return { x: from.x + Math.sign(dx) * m, y: from.y + Math.sign(dy) * m };
}

/** distance from a point to a segment */
export function segDist(p: Pt, s: [number, number, number, number]): number {
  const [ax, ay, bx, by] = s;
  const dx = bx - ax,
    dy = by - ay;
  const t = dx || dy ? Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(p.x - (ax + t * dx), p.y - (ay + t * dy));
}

/** leg ratios of a pattern's points: each leg against the one before it */
export function legRatios(p: number[]): number[] {
  const out: number[] = [];
  for (let i = 2; i < p.length; i++) out.push(Math.abs(p[i] - p[i - 1]) / (Math.abs(p[i - 1] - p[i - 2]) || NaN));
  return out;
}
