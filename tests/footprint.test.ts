import { describe, it, expect } from 'vitest';
import { deltaTrades, deltaPocRow, zoneTrigger, uaRevisit, FootprintEngine, diagonalImbalances, stackedImbalances, unfinishedAuction, valueArea, pocRow, nakedPocs, flowSignals, horizontalImbalances } from '../src/engines/footprint';
import { TradeStore } from '../src/engines/tradeStore';

const T = (ts: number, price: number, size: number, side: 1 | -1) => [ts, price, size, side] as const;

describe('FootprintEngine', () => {
  it('splits volume by aggressor per price and computes delta', () => {
    const f = new FootprintEngine({ spec: { type: 'time', value: 60_000 }, tick: 1, group: 1 });
    for (const [ts, p, s, sd] of [T(0, 100, 2, 1), T(1, 100, 1, -1), T(2, 101, 3, 1), T(3, 99, 4, -1)]) f.onTrade(ts, p, s, sd);
    const b = f.bars[0];
    expect(b.levels.get(100)).toEqual({ bid: 1, ask: 2, bt: 1, at: 1 });
    expect(b.vol).toBe(10);
    expect(b.delta).toBe(2 + 3 - 1 - 4);
    expect([b.o, b.h, b.l, b.c]).toEqual([100, 101, 99, 99]);
    expect(b.maxDelta).toBe(4);
    expect(b.minDelta).toBe(0);
  });

  it('time bars align to period boundaries', () => {
    const f = new FootprintEngine({ spec: { type: 'time', value: 60_000 }, tick: 1, group: 1 });
    f.onTrade(59_999, 1, 1, 1);
    f.onTrade(60_000, 1, 1, 1);
    f.onTrade(119_000, 1, 1, 1);
    expect(f.bars.map((b) => b.t0)).toEqual([0, 60_000]);
    expect(f.bars[1].trades).toBe(2);
  });

  it('tick and volume bars', () => {
    const f = new FootprintEngine({ spec: { type: 'tick', value: 3 }, tick: 1, group: 1 });
    for (let i = 0; i < 7; i++) f.onTrade(i, 100, 1, 1);
    expect(f.bars.map((b) => b.trades)).toEqual([3, 3, 1]);
    const v = new FootprintEngine({ spec: { type: 'volume', value: 5 }, tick: 1, group: 1 });
    for (let i = 0; i < 4; i++) v.onTrade(i, 100, 2, 1);
    expect(v.bars.map((b) => b.vol)).toEqual([6, 2]);
  });

  it('range bars never exceed range', () => {
    const f = new FootprintEngine({ spec: { type: 'range', value: 4 }, tick: 1, group: 1 });
    const prices = [100, 101, 103, 104, 105, 102, 99, 98, 97, 101];
    prices.forEach((p, i) => f.onTrade(i, p, 1, 1));
    for (const b of f.bars) expect(b.h - b.l).toBeLessThanOrEqual(4);
    expect(f.bars.length).toBeGreaterThan(1);
  });

  it('delta bars close at |delta| threshold', () => {
    const f = new FootprintEngine({ spec: { type: 'delta', value: 5 }, tick: 1, group: 1 });
    [3, 2, 1].forEach((s, i) => f.onTrade(i, 100, s, 1));
    expect(f.bars.length).toBe(2);
    expect(f.bars[0].delta).toBe(5);
  });

  it('price grouping aggregates rows', () => {
    const f = new FootprintEngine({ spec: { type: 'time', value: 1e9 }, tick: 0.5, group: 4 }); // 2.0 per row
    f.onTrade(0, 100.0, 1, 1);
    f.onTrade(1, 101.5, 1, 1); // pi 203 → row 200
    f.onTrade(2, 102.0, 1, -1); // pi 204 → row 204
    expect([...f.bars[0].levels.keys()].sort()).toEqual([200, 204]);
    expect(f.bars[0].levels.get(200)!.ask).toBe(2);
  });

  it('min/max trade-size filter', () => {
    const f = new FootprintEngine({ spec: { type: 'time', value: 1e9 }, tick: 1, group: 1, minSize: 2 });
    f.onTrade(0, 1, 1, 1);
    f.onTrade(1, 1, 3, 1);
    expect(f.bars[0].vol).toBe(3);
  });

  it('rebuild from store is deterministic', () => {
    const s = new TradeStore(1000);
    const f = new FootprintEngine({ spec: { type: 'tick', value: 5 }, tick: 1, group: 1 });
    for (let i = 0; i < 100; i++) {
      const t = { ts: i * 10, price: 100 + Math.round(Math.sin(i) * 5), size: (i % 7) + 1, side: (i % 3 ? 'buy' : 'sell') as 'buy' | 'sell' };
      s.push(t);
      f.onTrade(t.ts, t.price, t.size, t.side === 'buy' ? 1 : -1);
    }
    const snap = JSON.stringify(f.bars.map((b) => [b.o, b.h, b.l, b.c, b.vol, b.delta, [...b.levels]]));
    f.rebuild(s);
    expect(JSON.stringify(f.bars.map((b) => [b.o, b.h, b.l, b.c, b.vol, b.delta, [...b.levels]]))).toBe(snap);
  });
});

describe('footprint analytics', () => {
  const mkBar = (rows: [number, number, number][]) => {
    const f = new FootprintEngine({ spec: { type: 'time', value: 1e12 }, tick: 1, group: 1 });
    let t = 0;
    for (const [p, bid, ask] of rows) {
      if (bid) f.onTrade(t++, p, bid, -1);
      if (ask) f.onTrade(t++, p, ask, 1);
    }
    return f.bars[0];
  };

  it('diagonal imbalance compares ask[p] with bid[p-1] and bid[p] with ask[p+1]', () => {
    // price: bid x ask
    const b = mkBar([
      [100, 10, 2],
      [101, 1, 40], // ask 40 vs bid@100=10 → 4x buy imbalance
      [102, 30, 5], // bid 30 vs ask@103=1 → 30x sell imbalance
      [103, 2, 1],
    ]);
    const im = diagonalImbalances(b, { ratio: 3, minVol: 0, zerosAsOnes: false, step: 1 });
    expect(im).toContainEqual({ row: 101, side: 'buy', ratio: 4 });
    expect(im).toContainEqual({ row: 102, side: 'sell', ratio: 30 });
    expect(im.find((x) => x.row === 100 && x.side === 'sell')).toBeUndefined(); // bid 10 vs ask@101 40 → no
  });

  it('zeros-as-ones toggle', () => {
    const b = mkBar([
      [100, 0, 0.0001],
      [101, 0, 5],
    ]);
    expect(diagonalImbalances(b, { ratio: 3, minVol: 1, zerosAsOnes: false, step: 1 }).length).toBe(0);
    expect(diagonalImbalances(b, { ratio: 3, minVol: 1, zerosAsOnes: true, step: 1 }).length).toBe(1);
  });

  it('horizontal imbalance', () => {
    const b = mkBar([[100, 1, 6]]);
    expect(horizontalImbalances(b, { ratio: 3, minVol: 0, zerosAsOnes: false, step: 1 })).toEqual([{ row: 100, side: 'buy', ratio: 6 }]);
  });

  it('stacked imbalances finds consecutive runs', () => {
    const z = stackedImbalances(
      [100, 101, 102, 105, 106].map((r) => ({ row: r, side: 'buy' as const, ratio: 4 })),
      3,
      1,
    );
    expect(z).toEqual([{ side: 'buy', from: 100, to: 102, count: 3 }]);
  });

  it('unfinished auction at high when both sides traded', () => {
    const b = mkBar([
      [100, 5, 5],
      [101, 2, 3],
      [102, 1, 0],
    ]);
    expect(unfinishedAuction(b, 1)).toEqual({ high: false, low: true });
  });

  it('value area 70% expands from POC toward larger neighbour', () => {
    const vols = new Map([
      [1, 5],
      [2, 10],
      [3, 30],
      [4, 20],
      [5, 15],
      [6, 20],
    ]);
    // total 100, target 70: POC 3(30) → up 4(20)=50 → compare up 5(15) vs dn 2(10) → 5 → 65 → up 6(20) vs dn 2(10) → 6 → 85
    expect(valueArea(vols, 0.7, 1)).toEqual({ poc: 3, vah: 6, val: 3 });
  });

  it('POC tie broken by lower price', () => {
    expect(pocRow(new Map([[5, { bid: 1, ask: 1, bt: 1, at: 1 }], [3, { bid: 2, ask: 0, bt: 1, at: 0 }]]))).toBe(3);
  });

  it('naked POCs exclude revisited levels', () => {
    const f = new FootprintEngine({ spec: { type: 'tick', value: 3 }, tick: 1, group: 1 });
    // bar0 POC 100 ; bar1 trades 110..112 (POC 111) ; bar2 trades 105..107
    [100, 100, 101].forEach((p, i) => f.onTrade(i, p, 5, 1));
    [110, 111, 111].forEach((p, i) => f.onTrade(10 + i, p, 5, 1));
    [105, 106, 107].forEach((p, i) => f.onTrade(20 + i, p, 1, 1));
    const n = nakedPocs(f.bars).map((x) => x.row);
    expect(n).toContain(100);
    expect(n).toContain(111);
  });

  it('flags absorption heuristic and delta divergence', () => {
    // heavy selling at the low but close near high, negative delta on up bar
    const f = new FootprintEngine({ spec: { type: 'time', value: 1e12 }, tick: 1, group: 1 });
    f.onTrade(0, 101, 1, 1); // open 101
    f.onTrade(1, 100, 50, -1);
    f.onTrade(2, 100, 30, -1);
    f.onTrade(3, 102, 1, 1);
    f.onTrade(4, 103, 2, 1);
    f.onTrade(5, 104, 1, 1); // close at high
    const s = flowSignals(f.bars[0], { group: 1, absorbMult: 2, exhaustMax: 1, closeFrac: 0.3 });
    expect(s.some((x) => x.kind === 'absorption' && x.side === 'sell')).toBe(true);
    expect(s.some((x) => x.kind === 'delta-divergence')).toBe(true);
  });
});

describe('DeepCharts-style bar analytics', () => {
  it('COT High / COT Low reset on new lows / highs', () => {
    const f = new FootprintEngine({ spec: { type: 'time', value: 1e12 }, tick: 1, group: 1 });
    f.onTrade(0, 100, 2, 1); // open; cotH=cotL=+2
    f.onTrade(1, 99, 3, -1); // new low → cotHigh restarts: −3 ; cotL = −1
    f.onTrade(2, 100, 5, 1); // cotH = +2 ; cotL = +4
    f.onTrade(3, 101, 1, 1); // new high → cotLow restarts: +1 ; cotH = +3
    const b = f.bars[0];
    expect([b.cotHigh, b.cotLow]).toEqual([3, 1]);
  });
  it('Sierra pullback column: volume since the latest new high/low, released when the bar closes', () => {
    const f = new FootprintEngine({ spec: { type: 'tick', value: 6 }, tick: 1, group: 1 });
    f.onTrade(0, 100, 1, 1); // open → pb {100}
    f.onTrade(1, 101, 2, 1); // new high → reset → pb {101: ask 2}
    f.onTrade(2, 100, 3, -1); // pullback 1 tick → two levels (Sierra doc example)
    let b = f.bars[0];
    expect(b.pbFrom).toBe('high');
    expect([...b.pb!.keys()].sort()).toEqual([100, 101]);
    expect(b.pb!.get(100)!.bid).toBe(3);
    f.onTrade(3, 99, 4, -1); // new low → reset
    expect(b.pbFrom).toBe('low');
    expect([...b.pb!.entries()]).toEqual([[99, { bid: 4, ask: 0, bt: 1, at: 0 }]]);
    f.onTrade(4, 100, 1, 1);
    f.onTrade(5, 100, 1, 1);
    f.onTrade(6, 100, 1, 1); // 7th trade → new bar, previous pb released
    expect(f.bars[0].pb).toBeNull();
    b = f.bars[1];
    expect(b.pb!.size).toBe(1);
  });
  it('delta trades and delta POC', () => {
    const f = new FootprintEngine({ spec: { type: 'time', value: 1e12 }, tick: 1, group: 1 });
    f.onTrade(0, 100, 1, 1);
    f.onTrade(1, 100, 1, 1);
    f.onTrade(2, 101, 9, -1);
    f.onTrade(3, 102, 4, 1);
    const b = f.bars[0];
    expect(deltaTrades(b)).toBe(2); // 3 at ask − 1 at bid
    expect(deltaPocRow(b)).toBe(101); // |−9| is the largest
  });
  it('imbalance zones become triggered when traded through; UA revisits', () => {
    const f = new FootprintEngine({ spec: { type: 'tick', value: 2 }, tick: 1, group: 1 });
    [[100, 1], [104, 1], [103, 1], [105, 1], [99, 1], [101, 1]].forEach(([p, s], i) => f.onTrade(i, p, s, 1));
    // bars: [100..104], [103..105], [99..101]
    expect(zoneTrigger(f.bars, 0, 'buy', 101, 102)).toBe(2); // bar 2 trades below 101
    expect(zoneTrigger(f.bars, 0, 'sell', 103, 104)).toBe(1); // bar 1 trades above 104
    expect(zoneTrigger(f.bars, 1, 'buy', 90, 95)).toBe(-1); // still fresh
    expect(uaRevisit(f.bars, 0, 'high')).toBe(1);
    expect(uaRevisit(f.bars, 1, 'high')).toBe(-1);
    expect(uaRevisit(f.bars, 0, 'low')).toBe(2);
  });
});
