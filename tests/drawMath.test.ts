import { describe, expect, it } from 'vitest';
import { extend, legRatios, magnet, pitchfork, regression, riskReward, segDist, snapAngle, timeZones } from '../src/engines/drawMath';
import { TOOLS, finishPts, renderTool } from '../src/ui/canvas/drawTools';

describe('drawing tool geometry', () => {
  it('extends a line to the edges it points at', () => {
    const [a, b] = extend({ x: 10, y: 10 }, { x: 20, y: 20 }, 0, 100, true, true);
    expect([a, b]).toEqual([{ x: 0, y: 0 }, { x: 100, y: 100 }]);
    // drawn leftwards: "beyond the second point" is the left edge
    expect(extend({ x: 20, y: 20 }, { x: 10, y: 10 }, 0, 100, false, true)[1]).toEqual({ x: 0, y: 0 });
    // already outside: stays
    expect(extend({ x: 10, y: 10 }, { x: 120, y: 20 }, 0, 100, false, true)[1]).toEqual({ x: 120, y: 20 });
    expect(extend({ x: 5, y: 1 }, { x: 5, y: 2 }, 0, 100, false, true, 0, 50)[1]).toEqual({ x: 5, y: 50 });
  });
  it('pitchfork medians start where each variant says', () => {
    const a = { x: 0, y: 0 },
      b = { x: 10, y: 20 },
      c = { x: 14, y: 4 };
    expect(pitchfork(a, b, c, 'andrews')).toEqual({ from: a, mid: { x: 12, y: 12 }, dir: { x: 12, y: 12 } });
    expect(pitchfork(a, b, c, 'schiff').from).toEqual({ x: 0, y: 10 });
    expect(pitchfork(a, b, c, 'modified').from).toEqual({ x: 5, y: 10 });
  });
  it('regression finds the line and the spread around it', () => {
    const r = regression([1, 3, 5, 7]);
    expect([r.a, r.b, r.sd, r.r2]).toEqual([1, 2, 0, 1]);
    expect(regression([1, -1, 1, -1]).sd).toBeGreaterThan(0.8);
  });
  it('time zones', () => {
    expect(timeZones('fib', 15)).toEqual([1, 2, 3, 5, 8, 13]);
    expect(timeZones('lucas', 20)).toEqual([1, 3, 4, 7, 11, 18]);
    expect(timeZones('cycle', 4)).toEqual([1, 2, 3, 4]);
    expect(timeZones('cycle', 1)).toEqual([1]);
  });
  it('a trade plan gives its side, multiple and size', () => {
    expect(riskReward(100, 110, 95, 50, 1)).toMatchObject({ side: 'buy', valid: true, r: 2, qty: 10 });
    expect(riskReward(100, 90, 104, 10, 1)).toMatchObject({ side: 'sell', valid: true, r: 2.5, qty: 2 });
    expect(riskReward(100, 110, 101, 10).valid).toBe(false);
    expect(finishPts('rr', [{ t: 0, p: 100 }, { t: 1, p: 110 }])[2]).toEqual({ t: 1, p: 95 });
  });
  it('snaps to the nearest price in reach and to 45° steps', () => {
    const Y = (p: number) => 100 - p;
    expect(magnet([10, 20, 30], Y, 78)).toBe(20);
    expect(magnet([10, 20, 30], Y, 50)).toBeNull();
    expect(snapAngle({ x: 0, y: 0 }, { x: 10, y: 2 })).toEqual({ x: 10, y: 0 });
    expect(snapAngle({ x: 0, y: 0 }, { x: 1, y: -10 })).toEqual({ x: 0, y: -10 });
    expect(snapAngle({ x: 0, y: 0 }, { x: -9, y: 11 })).toEqual({ x: -10, y: 10 });
  });
  it('distances and leg ratios', () => {
    expect(segDist({ x: 5, y: 3 }, [0, 0, 10, 0])).toBe(3);
    expect(segDist({ x: 13, y: 4 }, [0, 0, 10, 0])).toBe(5);
    expect(legRatios([0, 10, 5, 8])).toEqual([0.5, 0.6]);
  });
});

describe('every drawing tool', () => {
  // a canvas that accepts anything and remembers coordinates that are not numbers
  const bad: string[] = [];
  const ctx: any = new Proxy(
    {},
    {
      get: (_, k) => (k === 'measureText' ? () => ({ width: 10 }) : (...a: unknown[]) => a.forEach((v) => typeof v === 'number' && !isFinite(v) && bad.push(String(k)))),
      set: () => true,
    },
  );
  const bars = Array.from({ length: 100 }, (_, i) => ({ t: i * 60_000, o: 100 + i / 10, h: 101 + i / 10, l: 99 + i / 10, c: 100.5 + i / 10, v: 5, vb: 3 }));
  const env = { X: (i: number) => i * 5, Y: (p: number) => 300 - p, idx: (t: number) => t / 60_000, plotW: 500, mainH: 300, bars: bars as any, ivl: 60_000, risk: 100, lot: 0.01 };
  for (const t of TOOLS)
    it(`${t.name}: draws finite lines that can be clicked, also while only part of its points are placed`, () => {
      bad.length = 0;
      const n = t.n || 6;
      const pts = Array.from({ length: n }, (_, k) => ({ t: (10 + k * 8) * 60_000, p: 100 + (k % 2 ? 8 : k) }));
      for (let k = 1; k < n; k++) renderTool(ctx, { kind: t.kind, pts: pts.slice(0, k) }, env);
      const segs = renderTool(ctx, { kind: t.kind, pts: finishPts(t.kind, pts) }, env);
      expect(segs.length).toBeGreaterThan(0);
      expect(segs.flat().every(isFinite)).toBe(true);
      // both points on the same spot, or outside the loaded bars
      renderTool(ctx, { kind: t.kind, pts: pts.map(() => pts[0]) }, env);
      renderTool(ctx, { kind: t.kind, pts: pts.map((q) => ({ ...q, t: q.t + 1e9 })) }, env);
      expect(bad).toEqual([]);
    });
});
