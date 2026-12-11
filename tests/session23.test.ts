import { describe, expect, it } from 'vitest';
import { freshFlowDesk, preset, upgradeState, type LayoutNode, type Workspace } from '../src/workspace/store';
import { buildPalette, toneTable } from '../src/engines/heatmap';
import { C, SERIES_COLORS } from '../src/ui/canvas/draw';

const sizes = (n: LayoutNode): number[][] => (n.kind === 'split' ? [n.sizes, ...n.children.flatMap(sizes)] : []);
/** the Flow Desk as it was saved before session 23 */
function oldFlowDesk(): Workspace {
  const w = preset('Flow Desk');
  const old = [[0.22, 0.6, 0.18], [0.5, 0.5], [0.58, 0.42], [0.5, 0.5]];
  let k = 0;
  const set = (n: LayoutNode): LayoutNode => (n.kind === 'split' ? { ...n, sizes: old[k++], children: n.children.map(set) } : n);
  return { ...w, root: set(w.root) };
}

describe('session 23: Flow Desk proportions', () => {
  it('a Flow Desk whose dividers were never moved gets the new ones, panels untouched', () => {
    const w = oldFlowDesk();
    const up = freshFlowDesk(w);
    expect(sizes(up.root)).toEqual(sizes(preset('Flow Desk').root));
    expect(up.panels).toBe(w.panels);
    expect(up.id).toBe(w.id);
  });
  it('dividers the user moved stay where they are', () => {
    const w = oldFlowDesk();
    if (w.root.kind === 'split') w.root.sizes = [0.3, 0.5, 0.2];
    expect(freshFlowDesk(w)).toBe(w);
    const other = { ...preset('Order Flow') };
    expect(freshFlowDesk(other)).toBe(other);
  });
  it('the upgrade runs once for state saved by 1.1 (rev 2)', () => {
    const w = oldFlowDesk();
    const up = upgradeState({ workspaces: [w], active: w.id }, 2)!;
    expect(up.workspaces).toHaveLength(1);
    expect(sizes(up.workspaces![0].root)[0]).toEqual([0.24, 0.56, 0.2]);
  });
});

describe('session 23: data colours', () => {
  it('the heatmap keeps ordinary liquidity near the background and saves light for the largest sizes', () => {
    const lut = buildPalette('ember');
    const rgb = (c: number) => [c & 255, (c >>> 8) & 255, (c >>> 16) & 255];
    const lum = (c: number) => rgb(c).reduce((a, v) => a + v, 0) / 3;
    // the lower third is within a few steps of the background
    expect(lum(lut[Math.round(0.3 * 255)])).toBeLessThan(30);
    // brightness rises monotonically
    for (let i = 1; i < 256; i++) expect(lum(lut[i])).toBeGreaterThanOrEqual(lum(lut[i - 1]) - 0.5);
    // the top is warm: red over blue
    const [r, , b] = rgb(lut[255]);
    expect(r).toBeGreaterThan(b);
    expect(toneTable(lut, 1, 100)[0]).toBe(lut[0]);
  });
  it('the anomaly colours stay brighter than ordinary buying and selling, without neon', () => {
    const sat = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
      const mx = Math.max(r, g, b),
        mn = Math.min(r, g, b);
      return mx === 0 ? 0 : (mx - mn) / mx;
    };
    for (const h of [C.hot.buy, C.hot.sell, C.hot.cyan, C.hot.yellow]) expect(sat(h)).toBeLessThan(0.65);
    expect(sat(C.hot.buy)).toBeGreaterThan(sat(C.buy) - 0.1);
  });
  it('a study line never takes the accent colour first', () => {
    expect(SERIES_COLORS[0]).not.toBe(C.acc);
    expect(new Set(SERIES_COLORS).size).toBe(SERIES_COLORS.length);
  });
});
