/**
 * Volatility regime (DeepCharts-style meter): realised volatility of 1-minute log returns,
 * annualised over the last 60 returns, and the percentile of the current 30-minute window's
 * volatility among rolling 30-minute windows (step 5) in the loaded history.
 */
import { std } from '../quant/stats';

export interface VolRegime {
  /** annualised realised vol of the last ≤ 60 one-minute returns (NaN with ≤ 10 returns) */
  rv: number;
  /** percentile (0–1) of the current 30-min window among rolling windows (NaN with < 4 windows) */
  pct: number;
  /** number of minute closes used */
  minutes: number;
}

export function volRegime(closes: number[]): VolRegime {
  const ret: number[] = [];
  for (let i = 1; i < closes.length; i++) ret.push(Math.log(closes[i] / closes[i - 1]));
  const rv = ret.length > 10 ? std(ret.slice(-60)) * Math.sqrt(525_600) : NaN;
  const rolls: number[] = [];
  for (let i = 30; i <= ret.length; i += 5) rolls.push(std(ret.slice(i - 30, i)));
  const cur = ret.length >= 30 ? std(ret.slice(-30)) : NaN;
  const pct = rolls.length > 3 ? rolls.filter((r) => r <= cur).length / rolls.length : NaN;
  return { rv, pct, minutes: closes.length };
}
