import { describe, it, expect } from 'vitest';
import { FootprintEngine } from '../src/engines/footprint';
import { dynamicPoc, zigzag, divergences, stopSpotter, imbalanceRejections, DEFAULT_STOP_RULES } from '../src/engines/deepIndicators';

/** one bar per array entry: list of [price, size, side(+1 buy / -1 sell)] trades; tick = 1, group = 1 */
function barsOf(spec: [number, number, number][][]) {
  const f = new FootprintEngine({ spec: { type: 'time', value: 1000 }, tick: 1, group: 1 });
  spec.forEach((trades, k) => trades.forEach(([p, s, sd], j) => f.onTrade(k * 1000 + j, p, s, sd)));
  return f.bars;
}
/** a bar moving from o to c with total volume v and delta d spread as one print per tick */
function bar(o: number, h: number, l: number, c: number, buy = 1, sell = 1): [number, number, number][] {
  return [
    [o, buy / 4, 1],
    [h, buy / 4, 1],
    [l, sell / 2, -1],
    [h, buy / 4, 1],
    [c, buy / 4 + sell / 2, c >= o ? 1 : -1],
  ];
}

describe('Dynamic POC', () => {
  it('rolls the POC over the last N bars', () => {
    const bars = barsOf([
      [[100, 10, 1]],
      [[100, 1, 1], [101, 2, 1]],
      [[101, 5, 1]],
      [[105, 1, 1]],
      [[105, 9, 1]],
    ]);
    const pts = dynamicPoc(bars, 2, 0, 4).map((p) => p.row);
    // windows: [0]→100 ; [0,1]→100 (11 vs 2) ; [1,2]→101 (7) ; [2,3]→101 (5 vs 1) ; [3,4]→105
    expect(pts).toEqual([100, 100, 101, 101, 105]);
    // a window larger than the data equals the cumulative POC
    expect(dynamicPoc(bars, 99, 4, 4)[0].row).toBe(100); // 11 @100 vs 10 @105 vs 7 @101
  });
});

describe('zig-zag', () => {
  it('confirms swings only after a reversal of revTicks, with confirmation index', () => {
    const bars = barsOf([[[100, 1, 1]], [[105, 1, 1]], [[110, 1, 1]], [[104, 1, -1]], [[101, 1, -1]], [[107, 1, 1]]]);
    const { swings, pending } = zigzag(bars, 5);
    expect(swings[0]).toMatchObject({ kind: 'low', i: 0, pi: 100, ci: 1 });
    expect(swings[1]).toMatchObject({ kind: 'high', i: 2, pi: 110, ci: 3 });
    expect(swings[2]).toMatchObject({ kind: 'low', i: 4, pi: 101, ci: 5 });
    expect(pending).toMatchObject({ kind: 'high', i: 5 });
  });
});

describe('Divergence Detector', () => {
  it('flags a higher high made on weaker delta/volume than the swing high it breaks', () => {
    const bars = barsOf([
      bar(100, 100, 100, 100),
      bar(100, 110, 100, 110, 10, 1), // strong up bar makes swing high 110
      bar(110, 110, 103, 103, 1, 5), // reversal confirms the high
      bar(103, 112, 103, 112, 2, 1.5), // breaks 110 on far less volume and delta
    ]);
    const d = divergences(bars, 5, 'any');
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ i: 3, side: 'bearish' });
    expect(d[0].on.sort()).toEqual(['delta', 'volume']);
    // a confirmed break (more volume and delta) is not a divergence
    const ok = barsOf([bar(100, 100, 100, 100), bar(100, 110, 100, 110, 10, 1), bar(110, 110, 103, 103, 1, 5), bar(103, 112, 103, 112, 30, 1)]);
    expect(divergences(ok, 5, 'any')).toHaveLength(0);
  });
  it('does not use a swing before it is confirmed (no look-ahead)', () => {
    // bar 2 breaks the bar-1 high before any reversal confirmed it → no reference yet
    const bars = barsOf([bar(100, 100, 100, 100), bar(100, 110, 100, 110, 10, 1), bar(110, 112, 110, 112, 1, 1)]);
    expect(divergences(bars, 5, 'any')).toHaveLength(0);
  });
});

describe('Stop Spotter', () => {
  it('requires every enabled rule, and the body to agree with delta', () => {
    const bars = barsOf([
      [[100, 1, 1], [100, 1, -1]],
      [[100, 1, 1], [101, 3, 1], [102, 3, 1], [103, 1, -1]], // vol 8 (8× prev), delta +6 (75%), up close
      [[103, 4, 1], [101, 4, 1]], // delta +8 but closes down → rejected
    ]);
    expect(stopSpotter(bars, 1, DEFAULT_STOP_RULES, 1)).toBe('buy');
    expect(stopSpotter(bars, 2, { ...DEFAULT_STOP_RULES, volIncrease: 0 }, 1)).toBeNull();
    expect(stopSpotter(bars, 1, { ...DEFAULT_STOP_RULES, minVolume: 100 }, 1)).toBeNull();
    expect(stopSpotter(bars, 1, { ...DEFAULT_STOP_RULES, bodyTicks: 5 }, 1)).toBeNull();
  });
});

describe('Imbalance Rejector', () => {
  it('marks a sell imbalance at the top of a new swing high as a bearish rejection', () => {
    const bars = barsOf([
      [[100, 1, 1], [102, 1, -1]],
      [[101, 1, 1], [103, 1, 1], [104, 0.5, 1], [103, 6, -1]], // new high 104; bid 6 @103 vs ask 0.5 @104 → sell imbalance 12×
    ]);
    const r = imbalanceRejections(bars, 0, 1, { lookback: 5, nearRows: 1, ratio: 3, group: 1 });
    expect(r).toEqual([{ i: 1, side: 'bearish', row: 103 }]);
    // far from the extreme → not a rejection
    expect(imbalanceRejections(bars, 0, 1, { lookback: 5, nearRows: 0, ratio: 3, group: 1 })).toEqual([]);
  });
});
