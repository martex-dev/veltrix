/** Session 19: semantic zoom, context, walls, heatmap colours, Flow Desk. */
import { describe, expect, it } from 'vitest';
import { baseRow, lod, LOD_VIEW, magnet, ROW_STEPS, smoothstep, spread } from '../src/ui/canvas/lod';
import { WallTracker } from '../src/engines/walls';
import { flowContext, historyBars } from '../src/ui/flowContext';
import { buildPalette, easeLimit, toneTable } from '../src/engines/heatmap';
import { autoSpan, declutter } from '../src/engines/heatTools';
import { fitColumns } from '../src/engines/ladder';
import { upgradeState, preset, PRESETS, WS_REV } from '../src/workspace/store';
import type { Candle } from '../src/core/types';

describe('semantic zoom', () => {
  it('the three zoom buttons land on their level', () => {
    for (const name of ['macro', 'structure', 'micro'] as const) expect(lod(LOD_VIEW[name].barW, LOD_VIEW[name].rowH).name).toBe(name);
  });
  it('macro has no numbers and no histogram, structure no numbers, micro has numbers', () => {
    const at = (n: keyof typeof LOD_VIEW) => lod(LOD_VIEW[n].barW, LOD_VIEW[n].rowH);
    expect(at('macro')).toMatchObject({ text: 0, hist: 0, candle: 1, bubbles: 1 });
    expect(at('structure')).toMatchObject({ text: 0, hist: 1, candle: 0 });
    expect(at('micro')).toMatchObject({ text: 1, candle: 0, bubbles: 0 });
  });
  it('numbers fade in without a jump and never appear on rows too low to read', () => {
    let prev = 0;
    for (let w = 40; w <= 100; w += 0.5) {
      const t = lod(w, 15).text;
      expect(t).toBeGreaterThanOrEqual(prev);
      expect(t - prev).toBeLessThan(0.1);
      prev = t;
    }
    expect(prev).toBe(1);
    expect(lod(200, 6).text).toBe(0);
    expect(smoothstep(0, 1, 0.5)).toBe(0.5);
  });
});

describe('price rows, magnet, label spacing', () => {
  it('the finest row is about 0.004 % of price and never below one tick', () => {
    expect(baseRow(47_700, 0.1) * 0.1).toBe(2);
    expect(baseRow(0.5, 0.001)).toBe(1);
    expect(baseRow(NaN, 0.1)).toBe(1);
    expect(ROW_STEPS).toEqual([1, 2, 5, 10]);
  });
  it('the magnet takes the nearest level within reach', () => {
    const l = [{ y: 100, label: 'POC' }, { y: 104, label: 'VWAP' }];
    expect(magnet(103, l)?.label).toBe('VWAP');
    expect(magnet(95, l)?.label).toBe('POC');
    expect(magnet(80, l)).toBeNull();
  });
  it('labels keep their distance, the first (most important) wins', () => {
    expect(spread([{ y: 10 }, { y: 15 }, { y: 30 }], 12).map((x) => x.y)).toEqual([10, 30]);
  });
});

describe('walls', () => {
  const col = (ts: number, big: number, side: 'bid' | 'ask' = 'bid') => {
    const rows = Int32Array.from({ length: 20 }, (_, i) => i);
    const bid = new Float32Array(20),
      ask = new Float32Array(20);
    for (let i = 0; i < 20; i++) (i < 10 ? bid : ask)[i] = 1;
    (side === 'bid' ? bid : ask)[side === 'bid' ? 4 : 15] = big;
    return { ts, rows, bid, ask };
  };
  it('finds a wall, keeps its age while it shrinks a little, and drops it once it is gone', () => {
    const w = new WallTracker();
    w.add(col(1000, 50), 10);
    w.add(col(2000, 30), 10);
    expect(w.top(5)).toEqual([{ row: 4, side: 1, size: 30, peak: 50, since: 1000 }]);
    w.add(col(3000, 20), 10); // below half its peak
    expect(w.top(5)).toEqual([]);
    w.add(col(4000, 50), 10); // a new wall, a new age
    expect(w.top(5)[0].since).toBe(4000);
  });
  it('a size only a little above the others is no wall; far rows and old samples do not count', () => {
    const w = new WallTracker();
    w.add(col(1000, 4), 10);
    expect(w.top(5)).toEqual([]);
    w.add(col(900, 50), 10);
    expect(w.top(5)).toEqual([]);
    const near = new WallTracker({ mult: 5, rangeRows: 8 });
    near.add(col(1000, 50, 'ask'), 5); // the wall is ten rows away
    expect(near.top(5)).toEqual([]);
  });
});

describe('heatmap colours', () => {
  const pal = buildPalette('ember');
  it('the log scale is dark up to the low limit and brightest from the high one', () => {
    const t = toneTable(pal, 1, 100);
    expect(t[0]).toBe(pal[0]);
    expect(t[Math.floor((1 / 100) * 4095)]).toBe(pal[0]);
    expect(t[4095]).toBe(pal[255]);
    // ten times the low limit is half way on a log scale
    const mid = t[Math.round((10 / 100) * 4095)];
    expect(Math.abs(pal.indexOf(mid) - 128)).toBeLessThanOrEqual(2);
  });
  it('limits follow slowly, and jump only when they are far off', () => {
    const a = easeLimit(100, 110);
    expect(a).toBeGreaterThan(100);
    expect(a).toBeLessThan(102);
    expect(easeLimit(100, 500)).toBe(500);
    expect(easeLimit(0, 7)).toBe(7);
  });
  it('overlapping marks become one with a count, small ones of a kind are left out', () => {
    const m = declutter(
      [
        { x: 1, y: 1, kind: 'iceberg', side: 'bid', size: 2 },
        { x: 5, y: 3, kind: 'iceberg', side: 'bid', size: 5 },
        { x: 5, y: 3, kind: 'iceberg', side: 'ask', size: 1 },
        { x: 200, y: 3, kind: 'pulled', side: 'ask', size: 1 },
        { x: 300, y: 3, kind: 'pulled', side: 'ask', size: 9 },
      ],
      26,
      16,
      { pulled: 1 },
    );
    expect(m.find((e) => e.kind === 'iceberg' && e.side === 'bid')).toEqual({ x: 5, y: 3, kind: 'iceberg', side: 'bid', size: 7, n: 2 });
    expect(m.filter((e) => e.kind === 'pulled').map((e) => e.size)).toEqual([9]);
    expect(m).toHaveLength(3);
  });
  it('the automatic time span grows with the recording', () => {
    expect([0, 40_000, 60_000, 150_000, 3_600_000].map((r) => autoSpan(r))).toEqual([60_000, 60_000, 120_000, 180_000, 300_000]);
  });
});

describe('footprint context', () => {
  const DAY = 86_400_000;
  const mk = (t: number, p: number, vb = 6): Candle => ({ t, o: p, h: p + 1, l: p - 1, c: p, v: 10, vb }) as Candle;
  it('profile and VWAP are today only; yesterday gives its high and low only when complete', () => {
    const now = 20_000 * DAY + 3 * 60_000;
    const y = Array.from({ length: 1440 }, (_, i) => mk(19_999 * DAY + i * 60_000, 200));
    const today = [0, 1, 2].map((i) => mk(20_000 * DAY + i * 60_000, 100));
    const c = flowContext([...y, ...today], now, 1)!;
    const level = (l: string) => c.levels.find((x) => x.label === l)?.price;
    expect([level('PDH'), level('PDL'), level('Open')]).toEqual([201, 199, 100]);
    expect(c.t).toHaveLength(3);
    expect(c.vwap[2]).toBeCloseTo(100, 6);
    expect(level('POC')!).toBeGreaterThan(98);
    expect(level('POC')!).toBeLessThan(102);
    const part = flowContext([...y.slice(700), ...today], now, 1)!;
    expect(part.levels.some((x) => x.label === 'PDH')).toBe(false);
    expect(flowContext([], now, 1)).toBeNull();
  });
  it('minute candles join into bars that end before the first trade', () => {
    const b = historyBars([0, 1, 2, 3, 4, 5].map((i) => mk(i * 60_000, 100 + i)), 120_000, 4 * 60_000 + 1);
    expect(b.map((x) => x.t0)).toEqual([0, 120_000]);
    expect(b[0]).toMatchObject({ o: 100, c: 101, h: 102, l: 99, v: 20, delta: 4 });
    expect(historyBars([mk(0, 1)], 15_000, 1e9)).toEqual([]);
  });
});

describe('narrow ladder', () => {
  it('drops the least important columns, never price and book', () => {
    const cols = ['orders', 'snapBid', 'curBid', 'bid', 'price', 'ask', 'curAsk', 'snapAsk', 'ltq', 'profile'];
    const w = () => 50;
    expect(fitColumns(cols, w, 500)).toEqual(cols);
    expect(fitColumns(cols, w, 300)).toEqual(['orders', 'curBid', 'bid', 'price', 'ask', 'curAsk']);
    expect(fitColumns(cols, w, 60)).toEqual(['bid', 'price', 'ask']);
  });
});

describe('Flow Desk', () => {
  it('is the first preset and reads location → aggression → execution', () => {
    expect(PRESETS[0]).toBe('Flow Desk');
    const w = preset('Flow Desk');
    const cols = (w.root as any).children.map((c: any) => JSON.stringify(c).match(/p[^"]*/g) && c.children.flatMap((t: any) => t.panels.map((id: string) => w.panels[id].type)));
    expect(cols).toEqual([['chart', 'profile', 'ofstats'], ['footprint', 'heatmap', 'tick'], ['tape', 'dom', 'paper', 'alerts']]);
    expect(Object.values(w.panels).filter((p) => p.link !== 1).map((p) => p.type)).toEqual(['alerts']);
  });
  it('existing workspaces get it once, in front, and keep everything else', () => {
    const mine = { workspaces: [preset('Quant')], active: 'x' };
    const up = upgradeState(mine, undefined)!;
    expect(up.workspaces!.map((w) => w.name)).toEqual(['Flow Desk', 'Quant']);
    expect(up.workspaces![1]).toEqual(mine.workspaces[0]);
    expect(up.active).toBe(up.workspaces![0].id);
    expect(upgradeState(mine, WS_REV)).toBe(mine); // closed by the user: not brought back
    expect(upgradeState(up, undefined)!.workspaces).toHaveLength(2);
    expect(upgradeState(null, undefined)).toBeNull();
  });
  it('old default heatmap settings give way to the new look, chosen ones stay', () => {
    const w = preset('Order Flow');
    const hm = Object.values(w.panels).find((p) => p.type === 'heatmap')!;
    hm.settings = { palette: 'veltrix', span: 900_000, trades: false };
    const up = upgradeState({ workspaces: [w], active: w.id }, undefined)!;
    expect(up.workspaces![1].panels[hm.id].settings).toEqual({ span: 900_000, trades: false });
  });
});
