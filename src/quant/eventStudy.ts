/** Event study: what price did after every past bar on which a condition was true, against all bars. */
import { mean, std } from './stats';

export interface EventStudy {
  /** bar indices counted as events */
  at: number[];
  /** true bars left out because an earlier event's window was still running, or the data ends too soon */
  skipped: number;
  /** for 1…H bars after: average, median-free summary of the percentage move */
  rows: { h: number; n: number; mean: number; se: number; t: number; up: number; base: number; baseUp: number }[];
  /** every event's path of percentage moves, 0…H */
  paths: number[][];
}

/**
 * @param cond  non-zero = true
 * @param H     bars to follow
 * @param edge  only the first bar of each run of true bars
 * @param apart leave out events inside the window of the previous one (their moves overlap, so counting
 *              them would make the result look more certain than it is)
 */
export function eventStudy(close: number[], cond: ArrayLike<number>, H: number, o: { edge?: boolean; apart?: boolean; dir?: 1 | -1 } = {}): EventStudy {
  const dir = o.dir ?? 1;
  const n = close.length;
  const at: number[] = [];
  let skipped = 0,
    last = -Infinity;
  for (let i = 0; i < n; i++) {
    if (!cond[i] || !isFinite(cond[i])) continue;
    if (o.edge && i > 0 && cond[i - 1] && isFinite(cond[i - 1])) continue;
    if (i + H >= n || (o.apart && i - last < H)) {
      skipped++;
      continue;
    }
    at.push(i);
    last = i;
  }
  const move = (i: number, h: number) => dir * (close[i + h] / close[i] - 1) * 100;
  const rows: EventStudy['rows'] = [];
  for (let h = 1; h <= H; h++) {
    const x = at.map((i) => move(i, h));
    const all: number[] = [];
    for (let i = 0; i + H < n; i++) all.push(move(i, h));
    const m = mean(x),
      se = x.length > 1 ? std(x) / Math.sqrt(x.length) : NaN,
      b = mean(all);
    rows.push({ h, n: x.length, mean: m, se, t: (m - b) / se, up: x.filter((v) => v > 0).length / x.length, base: b, baseUp: all.filter((v) => v > 0).length / all.length });
  }
  return { at, skipped, rows, paths: at.map((i) => Array.from({ length: H + 1 }, (_, h) => move(i, h))) };
}
