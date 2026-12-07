/** Workspaces: restoring a saved state, layout operations, link groups, recents. */
import { describe, it, expect, beforeEach } from 'vitest';
import { useWS, activeWorkspace, restoreState, preset, nid, setPanelSymbol, type LayoutNode } from '../src/workspace/store';
import { COMMANDS, resolveSymbol, runCommandLine, searchCommands } from '../src/workspace/commands';

const S = () => useWS.getState();
const leaves = (n: LayoutNode): Extract<LayoutNode, { kind: 'tabs' }>[] => (n.kind === 'tabs' ? [n] : n.children.flatMap(leaves));
beforeEach(() => S().resetLayouts());

describe('restoring the saved workspaces', () => {
  const good = () => JSON.parse(JSON.stringify({ workspaces: [preset('Order Flow'), preset('Options')], active: 'x', links: { 1: 'BINANCE:ETHUSDT', 2: 7 }, recent: ['HM', 3], favorites: ['FP'] }));

  it('round-trips; an unknown active workspace becomes the first', () => {
    const j = good();
    const r = restoreState(j)!;
    expect(r.workspaces).toEqual(j.workspaces);
    expect(r.active).toBe(j.workspaces[0].id);
    expect(r.links).toEqual({ 1: 'BINANCE:ETHUSDT' });
    expect(r.recent).toEqual(['HM']);
    j.active = j.workspaces[1].id;
    expect(restoreState(j)!.active).toBe(j.workspaces[1].id);
  });

  it('drops only the damaged workspaces', () => {
    const j = good();
    j.workspaces[0].root.children[0].children[0].panels.push('gone'); // tab without a panel
    expect(restoreState(j)!.workspaces!.map((w) => w.name)).toEqual(['Options']);
    for (const bad of [null, 5, {}, { workspaces: [] }, { workspaces: [null, { id: 'a' }] }, { workspaces: 'x' }]) expect(restoreState(bad)).toBeNull();
    const k = good();
    k.workspaces[1].root.sizes = [1];
    expect(restoreState(k)!.workspaces!.map((w) => w.name)).toEqual(['Order Flow']);
  });

  it('replay instruments do not survive a restart', () => {
    const j = good();
    j.links[4] = 'REPLAY:BTCUSDT';
    expect(restoreState(j)!.links![4]).toBe('BINANCEF:BTCUSDT');
  });
});

describe('layout', () => {
  it('a panel added to a blank workspace fills it', () => {
    S().addWorkspace('Mine', 'Blank');
    const pid = S().addPanel('dom');
    const w = activeWorkspace();
    expect(w.name).toBe('Mine');
    expect(w.root).toMatchObject({ kind: 'tabs', panels: [pid], active: pid });
    S().addPanel('tape');
    expect(leaves(activeWorkspace().root)).toHaveLength(2);
  });

  it('closing the active tab shows its neighbour; closing the last one collapses the split', () => {
    S().addWorkspace('Mine', 'Blank');
    const a = S().addPanel('dom');
    const tid = leaves(activeWorkspace().root)[0].id;
    const [b, c] = ['tape', 'chart'].map((t) => S().addPanel(t, { target: tid }));
    const solo = S().addPanel('heatmap');
    S().activateTab(tid, b);
    S().closePanel(b);
    expect(leaves(activeWorkspace().root)[0]).toMatchObject({ panels: [a, c], active: c });
    S().closePanel(c);
    expect(leaves(activeWorkspace().root)[0].active).toBe(a);
    S().closePanel(a);
    expect(activeWorkspace().root).toMatchObject({ kind: 'tabs', panels: [solo] });
    S().closePanel(solo);
    expect(activeWorkspace().root).toMatchObject({ kind: 'tabs', panels: [] });
    expect(activeWorkspace().panels).toEqual({});
  });

  it('resizing stores the new shares; closing a panel renormalises them', () => {
    const root = activeWorkspace().root as Extract<LayoutNode, { kind: 'split' }>;
    S().resize(root.id, [0.2, 0.5, 0.3]);
    expect((activeWorkspace().root as typeof root).sizes).toEqual([0.2, 0.5, 0.3]);
    for (const t of leaves(root.children[0])) for (const p of t.panels) S().closePanel(p);
    const s = (activeWorkspace().root as typeof root).sizes;
    expect(s).toHaveLength(2);
    expect(s[0]).toBeCloseTo(0.625, 12);
    expect(s[0] + s[1]).toBeCloseTo(1, 12);
  });

  it('every id is unique, and a late update of a closed panel does not bring it back', () => {
    const ids = Array.from({ length: 5000 }, () => nid('p'));
    expect(new Set(ids).size).toBe(5000);
    const pid = Object.keys(activeWorkspace().panels)[0];
    S().closePanel(pid);
    S().updatePanel(pid, { symbol: 'X' });
    S().updateSettings(pid, { a: 1 });
    expect(activeWorkspace().panels[pid]).toBeUndefined();
  });

  it('workspaces can be renamed and removed; the last one is replaced', () => {
    const id = S().active;
    S().renameWorkspace(id, 'Scalping');
    expect(activeWorkspace().name).toBe('Scalping');
    for (const w of [...S().workspaces]) S().removeWorkspace(w.id);
    expect(S().workspaces).toHaveLength(1);
    expect(activeWorkspace().name).toBe('Order Flow');
  });
});

describe('link groups', () => {
  it('a linked panel moves its whole group, an unlinked one only itself', () => {
    const [a] = Object.values(activeWorkspace().panels).filter((p) => p.link === 1);
    setPanelSymbol(a, 'BINANCEF:SOLUSDT');
    expect(S().links[1]).toBe('BINANCEF:SOLUSDT');
    S().updatePanel(a.id, { link: 0 });
    setPanelSymbol(activeWorkspace().panels[a.id], 'BINANCE:XRPUSDT');
    expect(activeWorkspace().panels[a.id].symbol).toBe('BINANCE:XRPUSDT');
    expect(S().links[1]).toBe('BINANCEF:SOLUSDT');
  });

  it('a crosshair that did not move wakes nobody', () => {
    let n = 0;
    const off = useWS.subscribe(() => n++);
    for (let i = 0; i < 5; i++) S().setCrosshair(1, { t: 5, price: 100, src: 'a' });
    expect(n).toBe(1);
    S().setCrosshair(1, { t: 6, price: 100, src: 'a' });
    S().setCrosshair(1, null);
    S().setCrosshair(1, null);
    S().setCrosshair(2, null);
    expect(n).toBe(3);
    off();
  });
});

describe('command line', () => {
  it('only commands that worked become recents', () => {
    runCommandLine('HM');
    runCommandLine('NONSENSE COMMAND HERE');
    runCommandLine('  ethusdt   fp ');
    runCommandLine('hm');
    expect(S().recent.slice(0, 2)).toEqual(['HM', 'ETHUSDT FP']);
    expect(S().recent.join()).not.toMatch(/NONSENSE/);
  });

  it('the palette puts the exact command first, whatever the descriptions contain', () => {
    for (const c of COMMANDS) expect(searchCommands(c.key)[0].key).toBe(c.key);
    expect(searchCommands('HEATMAP').slice(0, 2).map((c) => c.key)).toContain('HM');
    expect(searchCommands('')).toBe(COMMANDS);
    expect(searchCommands('ZZZZ')).toEqual([]);
  });

  it('a symbol that is not listed is refused once the lists are known', () => {
    const l = (...s: string[]) => s.map((symbol) => ({ symbol })) as any;
    const perp = l('BTCUSDT', 'ETHUSDT', 'ETHBTC', '1000PEPEUSDT', 'WBTCUSDT'),
      spot = l('BTCUSDT', 'PEPEUSDT', 'ARKUSDT');
    const r = (t: string) => resolveSymbol(t, perp, spot);
    expect(['btc', 'ethusdt', 'ethbtc', 'pepe', 'wbtc', 'ark', 'OKX:BTC-USDT-SWAP'].map(r)).toEqual(['BINANCEF:BTCUSDT', 'BINANCEF:ETHUSDT', 'BINANCEF:ETHBTC', 'BINANCEF:1000PEPEUSDT', 'BINANCEF:WBTCUSDT', 'BINANCE:ARKUSDT', 'OKX:BTC-USDT-SWAP']);
    expect(['FXPIP', 'HLEP', '$$', 'X'].map(r)).toEqual([null, null, null, null]);
    expect(resolveSymbol('ARK', null, spot)).toBe('BINANCE:ARKUSDT');
    expect(resolveSymbol('NEWCOIN', null, spot)).toBe('BINANCEF:NEWCOINUSDT'); // not known yet: believed
  });

  it('options panels take the currency of any symbol form', () => {
    for (const line of ['OMON ETHUSDT', 'OMON ETH-USDT-SWAP', 'BINANCEF:ETHUSDT OMON', 'OMON ETH', 'ETH-USD OMON', 'OMON ETHUSDC', 'SKEW ETHUSDT', 'HIVG ETH', 'ETH SKEW']) {
      S().resetLayouts();
      const before = new Set(Object.keys(activeWorkspace().panels));
      expect(runCommandLine(line), line).toBeNull();
      const p = Object.values(activeWorkspace().panels).find((x) => !before.has(x.id))!;
      expect(p.settings.cur, line).toBe('ETH');
    }
  });
});
