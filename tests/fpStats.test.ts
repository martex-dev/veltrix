import { describe, expect, it } from 'vitest';
import { FootprintEngine, FPBar, type BarSpec } from '../src/engines/footprint';
import { FP_STATS, FP_STAT, FP_STATS_DEFAULT, FpStatCache, auctionGaps, twoSided, volumeSwings } from '../src/engines/fpStats';
import { rng } from '../src/quant/stats';

const eng = (spec: BarSpec) => new FootprintEngine({ spec, tick: 1, group: 1 });
const feed = (e: FootprintEngine, px: number[], size = 1) => px.forEach((p, i) => e.onTrade(1000 + i * 100, p, size, i % 2 ? -1 : 1));
const path = (...stops: number[]) => {
  const o = [stops[0]];
  for (const s of stops.slice(1)) while (o[o.length - 1] !== s) o.push(o[o.length - 1] + Math.sign(s - o[o.length - 1]));
  return o;
};
const bricks = (e: FootprintEngine) => e.bars.filter((b) => b.done).map((b) => [b.bo, b.bc]);

describe('renko bricks (Sierra rules)', () => {
  it('standard: one size to go on, two to turn; a reversal opens at the last brick’s open', () => {
    const e = eng({ type: 'renko', value: 5 });
    feed(e, path(100, 110, 100));
    expect(bricks(e)).toEqual([[100, 105], [105, 110], [105, 100]]);
  });
  it('no reversal before two sizes', () => {
    const e = eng({ type: 'renko', value: 5 });
    feed(e, path(100, 110, 101, 114));
    expect(bricks(e)).toEqual([[100, 105], [105, 110]]);
    feed(e, [115]);
    expect(bricks(e).at(-1)).toEqual([110, 115]);
  });
  it('flex: 4-2-2 opens inside the last brick', () => {
    const e = eng({ type: 'flexrenko', value: 4, trendOff: 2, revOff: 2 });
    feed(e, path(100, 106, 102));
    // up 100→104; the next opens at 102 and completes at 106; the reversal opens at 102+2 = 104 and completes at 100
    expect(bricks(e)).toEqual([[100, 104], [102, 106]]);
    feed(e, path(101, 100));
    expect(bricks(e).at(-1)).toEqual([104, 100]);
  });
  it('flex with zero offsets is standard', () => {
    const r = rng(5);
    const px = [1000];
    for (let i = 0; i < 4000; i++) px.push(px[px.length - 1] + Math.round((r() - 0.5) * 6));
    const a = eng({ type: 'renko', value: 7 }),
      b = eng({ type: 'flexrenko', value: 7 });
    feed(a, px);
    feed(b, px);
    expect(bricks(b)).toEqual(bricks(a));
    expect(bricks(a).length).toBeGreaterThan(20);
    // every brick is one size tall, and no volume is lost
    expect(bricks(a).every(([o, c]) => Math.abs(c - o) === 7)).toBe(true);
    expect(a.bars.reduce((s, x) => s + x.vol, 0)).toBe(px.length);
  });
  it('aligned bricks sit on multiples of the size', () => {
    const e = eng({ type: 'alignedrenko', value: 10 });
    feed(e, path(103, 125));
    expect(bricks(e)).toEqual([[100, 110], [110, 120]]);
  });
  it('a jump over several bricks closes one bar and goes on from where price is', () => {
    const e = eng({ type: 'renko', value: 5 });
    feed(e, [100, 101, 122, 123, 125]);
    expect(e.bars).toHaveLength(2);
    expect(bricks(e)).toEqual([[100, 105], [120, 125]]);
  });
});

describe('other bar types', () => {
  it('range met: the trade that completes the range stays in the bar', () => {
    const e = eng({ type: 'rangemet', value: 3 });
    feed(e, [100, 101, 103, 104, 104]);
    expect(e.bars.map((b) => [b.l, b.h])).toEqual([[100, 103], [104, 104]]);
  });
  it('price changes', () => {
    const e = eng({ type: 'pricechange', value: 2 });
    feed(e, [100, 100, 101, 101, 100, 100, 99]);
    expect(e.bars[0].trades).toBe(6);
    expect(e.bars).toHaveLength(2);
  });
});

describe('bar statistics', () => {
  const e = eng({ type: 'time', value: 60_000 });
  // buys 3@100, sells 1@100, buys 4@102 (high), sells 6@99 (low), buys 1@100
  const t: [number, number, number][] = [[100, 3, 1], [100, 1, -1], [102, 4, 1], [99, 6, -1], [100, 1, 1]];
  t.forEach(([p, s, d], i) => e.onTrade(60_000 + i * 1000, p, s, d));
  const v = (id: string) => FP_STAT.get(id)!.f(e.bars[0], { bars: e.bars, i: 0, group: 1 });
  it('ids are unique and the default exists', () => {
    expect(new Set(FP_STATS.map((s) => s.id)).size).toBe(FP_STATS.length);
    expect(FP_STATS_DEFAULT.every((id) => FP_STAT.has(id))).toBe(true);
  });
  it.each([
    ['vol', 15], ['ask', 8], ['bid', 7], ['delta', 1], ['posDelta', 7], ['negDelta', -6], ['maxDelta', 6], ['minDelta', 0], ['maxToClose', 5], ['minToClose', -1],
    ['toExt', 1], ['trades', 5], ['dTrades', 1], ['avgTrade', 3], ['avgAsk', 8 / 3], ['avgBid', 3.5], ['up', 5], ['down', 6], ['upDown', -1], ['changes', 3],
    ['poc', 99], ['pocVol', 6], ['abovePoc', 9], ['belowPoc', 0], ['volRow', 5], ['medAsk', 4], ['nzBid', 3.5], ['range', 3], ['dur', 4000], ['sinceHigh', 2000], ['sinceLow', 1000],
    ['lowBid', 1 / 6], ['highAsk', 1], ['cotHigh', -5], ['cvdH', 6], ['cvdL', 0], ['domPct', 8 / 15],
  ] as [string, number][])('%s = %s', (id, want) => expect(v(id)).toBeCloseTo(want));
  it('diagonal sums', () => {
    // ask[r] − bid[r−1]: r=99:0−0, 100: 4−6=−2, 101: 0−1=−1, 102: 4−0=4, 103: 0
    expect(v('posDiag')).toBeCloseTo(4);
    expect(v('negDiag')).toBeCloseTo(3);
  });
  it('finish: the high came after the low (which stayed at the start)', () => expect(v('finish')).toBeCloseTo(-5));
  it('cached values equal fresh ones; a running bar is not cached', () => {
    const c = new FpStatCache();
    e.onTrade(130_000, 100, 2, 1);
    expect(c.get('delta', e.bars, 0, 1)).toBe(1);
    expect(c.get('delta', e.bars, 0, 1)).toBe(1);
    expect(c.get('volChg', e.bars, 1, 1)).toBe(-13);
    e.onTrade(131_000, 100, 2, 1);
    expect(c.get('volChg', e.bars, 1, 1)).toBe(-11);
    expect(c.get('nope', e.bars, 1, 1)).toBeNaN();
  });
  it('every statistic is a number on real-looking bars', () => {
    const r = rng(9);
    const f = eng({ type: 'tick', value: 50 });
    for (let i = 0; i < 1000; i++) f.onTrade(i * 200, 500 + Math.round((r() - 0.5) * 20), r() + 0.01, r() > 0.5 ? 1 : -1);
    for (const s of FP_STATS) f.bars.forEach((b, i) => expect(Number.isFinite(s.f(b, { bars: f.bars, i, group: 1 })), s.id).toBe(true));
  });
});

describe('auction gaps', () => {
  const b = new FPBar(0, 100);
  [[100, 2, 1], [101, 2, 1], [102, 2, 1], [103, 1, 1], [103, 1, -1], [99, 1, -1], [98, 1, -1], [96, 1, -1]].forEach(([p, s, d]) => b.add(1, p, p, s, d));
  it('one-sided runs, both directions', () => {
    expect(auctionGaps(b, 1, { minRun: 2, maxOpp: 0, minVol: 0 })).toEqual([{ side: 'buy', from: 100, to: 102, count: 3 }, { side: 'sell', from: 98, to: 99, count: 2 }]);
  });
  it('tolerance and minimum volume', () => {
    expect(auctionGaps(b, 1, { minRun: 4, maxOpp: 1, minVol: 0 })).toEqual([{ side: 'buy', from: 100, to: 103, count: 4 }]);
    expect(auctionGaps(b, 1, { minRun: 2, maxOpp: 0, minVol: 2 })).toEqual([{ side: 'buy', from: 100, to: 102, count: 3 }]);
  });
});

describe('volume swings', () => {
  const mk = (px: number[], vol: number[]) =>
    px.map((p, i) => {
      const b = new FPBar(i, p);
      b.add(i, p, p, vol[i], 1);
      return b;
    });
  it('splits volume between swings without overlap', () => {
    const s = volumeSwings(mk([100, 105, 110, 106, 102, 108, 115], [1, 2, 3, 4, 5, 6, 7]), 5);
    expect(s.map((x) => [x.from, x.to, x.dir, x.vol])).toEqual([[0, 2, 1, 5], [2, 4, -1, 9], [4, 6, 1, 13]]);
    expect(s[0].volPerTick).toBeCloseTo(0.5);
  });
  it('NOE: further on less volume; NOR: more volume, no further', () => {
    expect(volumeSwings(mk([100, 110, 102, 115], [1, 10, 5, 3]), 5).at(-1)!.mark).toBe('NOE');
    expect(volumeSwings(mk([100, 110, 102, 109], [1, 10, 5, 30]), 5).at(-1)!.mark).toBe('NOR');
  });
  it('too little movement: nothing', () => expect(volumeSwings(mk([100, 101, 102], [1, 1, 1]), 5)).toEqual([]));
});

it('two-sided fight', () => {
  const b = new FPBar(0, 1);
  b.add(1, 1, 1, 5, 1);
  b.add(2, 1, 1, 11, -1);
  expect(twoSided(b, 5)).toBe(true);
  expect(twoSided(b, 6)).toBe(false);
  expect(twoSided(b, 0)).toBe(false);
});
