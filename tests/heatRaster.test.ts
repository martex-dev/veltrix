/** The incremental heatmap raster must equal a full repaint, pixel for pixel. */
import { describe, it, expect } from 'vitest';
import { HeatRaster, quickselect, type RasterView } from '../src/engines/heatRaster';
import { HeatmapHistory } from '../src/engines/heatmap';
import { OrderBook } from '../src/engines/orderbook';

const rng = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;

function push(hm: HeatmapHistory, ts: number, levels: [number, number][]) {
  const b = new OrderBook(1);
  b.loadSnapshot({ ts, bids: levels.filter(([p]) => p < 1000) as any, asks: levels.filter(([p]) => p >= 1000) as any });
  hm.sample(b, ts);
}
const pixels = (r: HeatRaster) => {
  const out: number[] = [];
  for (let y = 0; y < r.H; y++) for (let x = 0; x < r.W; x++) out.push(r.at(x, y));
  return out;
};

describe('heatmap raster', () => {
  it('places sizes at the right pixels', () => {
    const hm = new HeatmapHistory({ bucketTicks: 1, capacity: 100 });
    push(hm, 100, [[999, 2], [1000, 3]]);
    push(hm, 120, [[999, 5], [1000, 1]]);
    const r = new HeatRaster();
    // 1 px = 10 ms, left edge at 80 ms; 4 rows from price 1002 down to 998
    r.update({ hm, W: 8, H: 4, k: 0.1, t0: 80, piTop: 1002, ppt: 1, depthLast: false, now: 140 });
    const row = (y: number) => Array.from({ length: 8 }, (_, x) => r.at(x, y));
    expect(row(0)).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(row(1)).toEqual([0, 0, 3, 3, 1, 1, 0, 0]); // price 1000–1001
    expect(row(2)).toEqual([0, 0, 2, 2, 5, 5, 0, 0]); // price 999–1000
    expect(row(3)).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
  });

  for (const depthLast of [false, true])
    it(`incremental equals full through scrolling, gaps, late clocks and roll-off (depthLast ${depthLast})`, () => {
      const rnd = rng(depthLast ? 11 : 5);
      const hm = new HeatmapHistory({ bucketTicks: 2, capacity: 60 }); // rolls over during the test
      const inc = new HeatRaster();
      let ts = 1_700_000_000_000;
      for (let step = 0; step < 400; step++) {
        // 0–3 new samples; sometimes a long gap
        for (let n = Math.floor(rnd() * 4); n > 0; n--) {
          ts += rnd() < 0.03 ? 4000 : 250 + Math.floor(rnd() * 120);
          push(hm, ts, [[990 + Math.floor(rnd() * 9), 1 + rnd() * 9], [980 + Math.floor(rnd() * 9), 1 + rnd() * 9], [1001 + Math.floor(rnd() * 9), 1 + rnd() * 9], [1012 + Math.floor(rnd() * 9), 1 + rnd() * 9]]);
        }
        if (!hm.length) continue;
        // local clock ahead of the exchange clock by a varying amount (the newest column is drawn to `now`)
        const now = ts + Math.floor(rnd() * 600);
        const v: RasterView = { hm, W: 47, H: 31, k: 0.0037, t0: now - 12_000 - (rnd() < 0.02 ? 3000 : 0), piTop: 1025 + (step > 200 ? 3.5 : 0), ppt: 0.73, depthLast, now };
        inc.update(v);
        const full = new HeatRaster();
        full.update(v);
        expect(pixels(inc)).toEqual(pixels(full));
      }
      expect(inc.fullRepaints).toBeLessThan(inc.version / 4); // the rest were incremental (the jittered clock steps back at times)
      expect(inc.version).toBeGreaterThan(200);
    });

  it('reports no change for an unchanged or past view, and repaints after a clear', () => {
    const hm = new HeatmapHistory({ bucketTicks: 1 });
    for (let i = 0; i < 50; i++) push(hm, 10_000 + i * 250, [[999, 2], [1000, 3]]);
    const r = new HeatRaster();
    const v: RasterView = { hm, W: 20, H: 4, k: 0.01, t0: 10_000, piTop: 1002, ppt: 1, depthLast: false, now: 22_500 };
    expect(r.update(v)).toBe(true);
    expect(r.update(v)).toBe(false);
    expect(r.update({ ...v, now: 99_999 })).toBe(false); // newest column is right of the view
    hm.clear();
    push(hm, 11_000, [[999, 7], [1000, 7]]);
    r.update(v);
    expect(r.at(0, 1)).toBe(0);
    expect(r.at(10, 1)).toBe(7);
  });

  it('colours across the ring seam and finds the cut-off like a full sort', () => {
    const hm = new HeatmapHistory({ bucketTicks: 1 });
    for (let i = 0; i < 12; i++) push(hm, i * 10 + 1000, [[999, i + 1], [1000, i + 1]]);
    const r = new HeatRaster();
    r.update({ hm, W: 5, H: 1, k: 0.1, t0: 1070, piTop: 1001, ppt: 1, depthLast: false, now: 1120 }); // left = 107: seam at x = 3
    const out = new Uint32Array(5);
    r.colour(out, 12, Uint32Array.from({ length: 13 }, (_, i) => i), 99);
    expect([...out]).toEqual([8, 9, 10, 11, 12]);
    expect(r.cutoff(0.5)).toBe(10);
    const rnd = rng(3);
    for (let t = 0; t < 100; t++) {
      const n = 1 + Math.floor(rnd() * 200);
      const a = Float32Array.from({ length: n }, () => Math.floor(rnd() * 30));
      const k = Math.floor(rnd() * n);
      expect(quickselect(a.slice(), n, k)).toBe([...a].sort((x, y) => x - y)[k]);
    }
  });
});
