/**
 * Session 13: Large Trades Alert tracker, volatility regime, block-trade threshold,
 * workspace import normalisation.
 */
import { describe, it, expect } from 'vitest';
import { LargeTradeTracker } from '../src/alerts/rules';
import { volRegime } from '../src/engines/volRegime';
import { TapeEngine } from '../src/engines/tape';
import { normalizeWorkspace } from '../src/workspace/importWs';

describe('Large Trades Alert tracker', () => {
  it('tape mode merges same-side fills with one matching timestamp before checking the size', () => {
    const tr = new LargeTradeTracker('tape', 5);
    expect(tr.push(1000, 100, 2, 1)).toBeNull();
    expect(tr.push(1000, 101, 2, 1)).toBeNull();
    expect(tr.push(1000, 102, 2, 1)).toBeNull(); // 6 so far, still open
    const h = tr.push(1001, 102, 1, -1)!; // next order closes the tape
    expect([h.side, h.size, h.fills, h.levels]).toEqual([1, 6, 3, 3]);
    expect(h.price).toBeCloseTo(101, 10);
    expect(tr.flush(5000, 300)).toBeNull(); // the 1-lot sell is below the threshold
  });
  it('trade mode checks every individual fill; idle flush closes a pending tape', () => {
    const t = new LargeTradeTracker('trade', 5);
    expect(t.push(1, 100, 4, 1)).toBeNull();
    expect(t.push(1, 100, 5, 1)!.size).toBe(5);
    const tp = new LargeTradeTracker('tape', 5);
    tp.push(1, 100, 3, -1, 10_000);
    tp.push(1, 99, 3, -1, 10_010);
    expect(tp.flush(10_100, 300)).toBeNull(); // not idle yet
    expect(tp.flush(10_400, 300)!.size).toBe(6);
  });
});

describe('volatility regime', () => {
  it('reads a calm last half hour as a low percentile and a volatile one as high', () => {
    const walk = (n: number, amp: (i: number) => number) => {
      const c = [100];
      for (let i = 1; i < n; i++) c.push(c[i - 1] * Math.exp((i % 2 ? 1 : -1) * amp(i)));
      return c;
    };
    const calmEnd = volRegime(walk(181, (i) => (i > 150 ? 0.0001 : 0.002)));
    const wildEnd = volRegime(walk(181, (i) => (i > 150 ? 0.01 : 0.002)));
    expect(calmEnd.pct).toBeLessThan(0.2);
    expect(wildEnd.pct).toBe(1);
    expect(wildEnd.rv).toBeGreaterThan(calmEnd.rv);
    expect(volRegime([100, 101]).rv).toBeNaN(); // too little history: unknown, not 0
    expect(volRegime(walk(40, () => 0.001)).pct).toBeNaN();
  });
});

describe('block / large trade highlight threshold', () => {
  it('auto threshold is the 99th percentile of recent print sizes', () => {
    const t = new TapeEngine({ reconstruct: false });
    expect(t.sizePercentile(0.99)).toBe(Infinity); // nothing highlighted before data
    for (let i = 1; i <= 100; i++) t.onTrade(i, 100, i, 'buy');
    expect(t.sizePercentile(0.99)).toBe(100);
    expect(t.sizePercentile(0.5)).toBe(51);
  });
});

describe('workspace import', () => {
  let n = 0;
  const id = (p: string) => `${p}${++n}`;
  const file = {
    id: 'w1',
    name: 'Mine',
    root: { kind: 'split', id: 's1', dir: 'col', sizes: [3, 1, 1], children: [{ kind: 'tabs', id: 't1', panels: ['a', 'b'], active: 'b' }, { kind: 'tabs', id: 't2', panels: ['ghost'], active: 'ghost' }, { kind: 'tabs', id: 't3', panels: ['c'], active: 'c' }] },
    panels: { a: { id: 'a', type: 'HM', link: 1, symbol: 'X', settings: { z: 1 } }, b: { id: 'b', type: 'DOM', link: 9, symbol: 'X', settings: null }, c: { id: 'c', type: 'FP', link: 2, symbol: 'Y', settings: {} }, orphan: { id: 'orphan', type: 'GP', link: 0, symbol: '', settings: {} } },
  };
  it('re-ids every panel and node, drops dangling tabs and orphan panels, renormalises sizes', () => {
    const w = normalizeWorkspace(JSON.parse(JSON.stringify(file)), id);
    expect(Object.keys(w.panels).some((k) => ['a', 'b', 'c', 'orphan'].includes(k))).toBe(false);
    expect(Object.values(w.panels).map((p) => p.type).sort()).toEqual(['DOM', 'FP', 'HM']);
    const root = w.root as any;
    expect(root.kind).toBe('split');
    expect(root.dir).toBe('col');
    expect(root.children.length).toBe(2);
    expect(root.sizes).toEqual([0.75, 0.25]);
    expect(w.panels[root.children[0].active].type).toBe('DOM'); // active tab mapped through
    expect(Object.values(w.panels).find((p) => p.type === 'DOM')!.link).toBe(0); // invalid link group
    expect(w.name).toBe('Mine');
  });
  it('rejects files without a usable layout', () => {
    expect(() => normalizeWorkspace(null, id)).toThrow();
    expect(() => normalizeWorkspace({ root: { kind: 'tabs', panels: ['x'] }, panels: {} }, id)).toThrow(/no panels/);
  });
});
