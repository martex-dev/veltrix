/**
 * Command system (Bloomberg-style mnemonics + modern command palette).
 *   "FP"            → open footprint on link group 1's instrument
 *   "ETHUSDT FP"    → open footprint on BINANCEF:ETHUSDT (perp preferred)
 *   "BINANCE:ETHUSDT HM" → explicit venue
 *   "OMON ETH"      → options monitor for ETH
 *   "ETH"           → set link group 1 to ETHUSDT perp
 */
import { PANELS, PANEL_BY_MNEMONIC } from '../ui/panels/registry';
import { useWS, PRESETS } from './store';

export interface Command {
  key: string;
  title: string;
  desc: string;
  group: string;
  run: (arg?: string) => void;
}

const open = (type: string, symbol?: string, settings?: any, link?: number) => {
  const s = useWS.getState();
  const def = PANELS.find((p) => p.type === type)!;
  const isCur = def.symbolKind === 'currency';
  s.addPanel(type, { symbol: !isCur && symbol ? symbol : s.links[1], link: (link ?? (symbol && !isCur ? 0 : def.symbolKind === 'instrument' ? 1 : 0)) as any, settings: isCur && symbol ? { cur: symbol, ...settings } : settings });
};

export const COMMANDS: Command[] = [
  ...PANELS.map((p) => ({ key: p.mnemonic, title: p.title, desc: p.desc, group: p.group, run: (arg?: string) => open(p.type, arg) })),
  { key: 'IMAP', title: 'Market heat map', desc: 'Majors heat map by 24h change', group: 'Terminal', run: () => open('wei', undefined, { mode: 'heat' }) },
  { key: 'MOST', title: 'Most active', desc: 'Screener sorted by volume', group: 'Terminal', run: () => open('scrn') },
  { key: 'TOP', title: 'Top news', desc: 'News aggregator', group: 'Terminal', run: () => open('news') },
  { key: 'COMP', title: 'Comparative returns', desc: 'Normalised performance of a basket', group: 'Quant', run: () => open('corr', undefined, { view: 'comp' }) },
  { key: 'LIQ', title: 'Liquidations', desc: 'Market-wide liquidation feed (sampled)', group: 'Derivatives', run: () => open('deriv', undefined, { view: 'liq' }) },
  { key: 'FUND', title: 'Funding comparison', desc: 'Cross-exchange funding / OI / basis', group: 'Derivatives', run: () => open('deriv', undefined, { view: 'xex' }) },
  { key: 'TPO', title: 'Market profile (TPO)', desc: 'TPO profile', group: 'Order flow', run: (a) => open('profile', a, { kind: 'tpo' }) },
  { key: 'HIVG', title: 'Historical implied vol', desc: 'DVOL history, IV rank & percentile', group: 'Options', run: (a) => open('ovdv', a ?? 'BTC', { view: 'dvol' }) },
  { key: 'SKEW', title: 'Term structure & skew', desc: '25Δ risk reversals & butterflies', group: 'Options', run: (a) => open('ovdv', a ?? 'BTC', { view: 'term' }) },
  { key: 'WS:MULTIBOOK', title: 'New workspace: Multibook', desc: 'Aggregated Binance+Bybit+OKX+Coinbase book & tape next to the individual venues', group: 'Workspace', run: () => useWS.getState().addWorkspace('Multibook', 'Multibook') },
  {
    key: 'MB',
    title: 'Multibook heatmap',
    desc: 'Cross-venue aggregated heatmap for an asset (e.g. MB ETH)',
    group: 'Order flow',
    run: (a?: string) => {
      const base = (a ?? useWS.getState().links[1] ?? 'BTC').split(':').pop()!.replace(/USDT$|-USDT-SWAP$|-USD$/, '');
      useWS.getState().addPanel('heatmap', { symbol: `AGG:${base}`, link: 0 });
    },
  },
  {
    key: 'MBS',
    title: 'Spot Multibook heatmap',
    desc: 'Binance spot (USDT→USD) + Coinbase spot (USD) aggregated heatmap (e.g. MBS ETH)',
    group: 'Order flow',
    run: (a?: string) => {
      const base = (a ?? useWS.getState().links[1] ?? 'BTC').split(':').pop()!.replace(/USDT$|-USDT-SWAP$|-USD$/, '');
      useWS.getState().addPanel('heatmap', { symbol: `AGGS:${base}`, link: 0 });
    },
  },
  { key: 'WS:REPLAY', title: 'New workspace: Replay', desc: 'Heatmap, footprint, DOM, tape and dashboard following the replay (link group 4)', group: 'Workspace', run: () => useWS.getState().addWorkspace('Replay', 'Replay') },
  ...PRESETS.map((n) => ({ key: 'WS:' + n.toUpperCase().replace(/\s/g, ''), title: `New workspace: ${n}`, desc: 'Create a workspace from this preset', group: 'Workspace', run: () => useWS.getState().addWorkspace(n, n) })),
  { key: 'RESET', title: 'Reset layouts', desc: 'Restore all preset workspaces (discards layout changes)', group: 'Workspace', run: () => confirm('Reset all workspaces to presets?') && useWS.getState().resetLayouts() },
];

const BY_KEY = new Map(COMMANDS.map((c) => [c.key, c]));

/** normalise a user symbol token to an instrument id (perp preferred) */
export function resolveSymbol(tok: string): string | null {
  const t = tok.toUpperCase();
  if (t.includes(':')) return t;
  if (/^[A-Z0-9]{2,12}(USDT|USDC|FDUSD|BTC|ETH)$/.test(t)) return `BINANCEF:${t}`;
  if (/^[A-Z0-9]{2,10}$/.test(t)) return `BINANCEF:${t}USDT`;
  return null;
}

export function runCommandLine(line: string): string | null {
  const toks = line.trim().toUpperCase().split(/\s+/).filter(Boolean);
  if (!toks.length) return null;
  const st = useWS.getState();
  st.pushRecent(line.trim().toUpperCase());
  // FN [ARG]
  const c0 = BY_KEY.get(toks[0]);
  if (c0) {
    const arg = toks[1] ? (PANEL_BY_MNEMONIC[toks[0]]?.symbolKind === 'currency' ? toks[1] : resolveSymbol(toks[1]) ?? undefined) : undefined;
    c0.run(arg);
    return null;
  }
  // SYMBOL FN
  if (toks.length >= 2 && BY_KEY.get(toks[1])) {
    const def = PANEL_BY_MNEMONIC[toks[1]];
    const arg = def?.symbolKind === 'currency' ? toks[0].replace(/USDT$/, '') : resolveSymbol(toks[0]) ?? undefined;
    BY_KEY.get(toks[1])!.run(arg);
    return null;
  }
  // SYMBOL alone → link group 1
  const sym = resolveSymbol(toks[0]);
  if (sym && toks.length === 1) {
    st.setLink(1, sym);
    return null;
  }
  return `Unknown command "${line}". Try FP, HM, DOM, GP, OMON, BT… or ETHUSDT FP. F1 for help.`;
}
