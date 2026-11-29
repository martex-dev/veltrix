import { describe, it, expect } from 'vitest';
import { ivRankPercentile, annualisedFunding, oiWeightedFunding8h } from '../src/engines/derivStats';

describe('IV rank / percentile', () => {
  it('rank against the range, percentile against the distribution', () => {
    const r = ivRankPercentile([40, 60, 50, 80, 45, 50]);
    expect([r.lo, r.hi, r.last]).toEqual([40, 80, 50]);
    expect(r.rank).toBeCloseTo(0.25, 12);
    expect(r.pct).toBeCloseTo(4 / 6, 12); // 40, 50, 45, 50 are ≤ 50
  });
  it('flat or empty windows are unknown, and gaps are ignored', () => {
    expect(ivRankPercentile([50, 50, 50]).rank).toBeNaN();
    expect(ivRankPercentile([]).pct).toBeNaN();
    expect(ivRankPercentile([40, NaN, 80, null as any, 60]).rank).toBeCloseTo(0.5, 12);
  });
});

describe('funding normalisation', () => {
  it('annualises per-interval funding and weights 8-hour funding by open interest', () => {
    expect(annualisedFunding(0.0001, 8)).toBeCloseTo(0.1095, 10);
    expect(annualisedFunding(0.0001, 4)).toBeCloseTo(0.219, 10);
    expect(annualisedFunding(0.0001, 0)).toBeNaN();
    // 4-hour venue counts double per 8 h
    const f = oiWeightedFunding8h([
      { funding: 0.0001, intervalH: 8, oiUsd: 300 },
      { funding: 0.0001, intervalH: 4, oiUsd: 100 },
      { funding: 0.5, intervalH: 8, oiUsd: 0 }, // no OI: ignored
    ]);
    expect(f).toBeCloseTo((0.0001 * 300 + 0.0002 * 100) / 400, 12);
    expect(oiWeightedFunding8h([])).toBeNaN();
  });
});
