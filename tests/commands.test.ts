import { describe, it, expect } from 'vitest';
import { resolveSymbol, runCommandLine } from '../src/workspace/commands';
import { useWS, activeWorkspace } from '../src/workspace/store';

describe('command line', () => {
  it('resolves symbols, preferring perpetuals', () => {
    expect(resolveSymbol('eth')).toBe('BINANCEF:ETHUSDT');
    expect(resolveSymbol('SOLUSDT')).toBe('BINANCEF:SOLUSDT');
    expect(resolveSymbol('binance:btcusdt')).toBe('BINANCE:BTCUSDT');
    expect(resolveSymbol('$$')).toBeNull();
  });

  it('SYMBOL alone sets link group 1', () => {
    runCommandLine('xrp');
    expect(useWS.getState().links[1]).toBe('BINANCEF:XRPUSDT');
  });

  it('SYMBOL FN opens an unlinked panel on that instrument', () => {
    const before = Object.keys(activeWorkspace().panels).length;
    expect(runCommandLine('ETHUSDT FP')).toBeNull();
    const panels = Object.values(activeWorkspace().panels);
    expect(panels.length).toBe(before + 1);
    const p = panels.find((x) => x.type === 'footprint' && x.symbol === 'BINANCEF:ETHUSDT');
    expect(p?.link).toBe(0);
  });

  it('FN CURRENCY opens currency-based panels', () => {
    runCommandLine('OMON ETH');
    const p = Object.values(activeWorkspace().panels).find((x) => x.type === 'omon' && x.settings.cur === 'ETH');
    expect(p).toBeTruthy();
  });

  it('unknown commands return a helpful error', () => {
    expect(runCommandLine('FOO BAR BAZ')).toMatch(/Unknown command/);
  });

  it('records recent commands', () => {
    runCommandLine('HM');
    expect(useWS.getState().recent[0]).toBe('HM');
  });

  it('panels can be moved between stacks (docking) and closed', () => {
    const st = useWS.getState();
    const w = activeWorkspace();
    const pid = Object.keys(w.panels)[0];
    const findTabs = (n: any): any[] => (n.kind === 'tabs' ? [n] : n.children.flatMap(findTabs));
    const target = findTabs(w.root).find((t: any) => !t.panels.includes(pid));
    st.movePanel(pid, target.id, 'right');
    const after = findTabs(activeWorkspace().root);
    expect(after.some((t: any) => t.panels.length === 1 && t.panels[0] === pid)).toBe(true);
    st.closePanel(pid);
    expect(activeWorkspace().panels[pid]).toBeUndefined();
  });
});
