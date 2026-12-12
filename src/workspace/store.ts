/**
 * Workspace state: multiple named workspaces, each a tree of splits whose
 * leaves are tab stacks of panels. Panels belong to a colour LINK GROUP that
 * synchronises instrument (and crosshair time) across panels — the
 * Bloomberg Launchpad / MotiveWave linking model. Persisted to localStorage.
 */
import { create } from 'zustand';
import { normalizeWorkspace } from './importWs';

export type LinkGroup = 0 | 1 | 2 | 3 | 4;
export const LINK_COLORS = ['#626b79', '#62b8ab', '#d9ab58', '#9d8fe0', '#d98aae'];

export interface PanelState {
  id: string;
  type: string;
  link: LinkGroup;
  symbol: string;
  settings: Record<string, any>;
}

export type LayoutNode = { kind: 'split'; id: string; dir: 'row' | 'col'; sizes: number[]; children: LayoutNode[] } | { kind: 'tabs'; id: string; panels: string[]; active: string };

export interface Workspace {
  id: string;
  name: string;
  root: LayoutNode;
  panels: Record<string, PanelState>;
}

// time-based across starts (a saved workspace keeps ids of earlier runs), counted within one
const born = Date.now().toString(36);
let uid = 0;
export const nid = (p = 'n') => `${p}${born}${(uid++).toString(36).padStart(3, '0')}`;

/** pop-out windows show one panel: they never save the workspaces, and their panel lives outside the store */
const POPOUT = typeof location !== 'undefined' && new URLSearchParams(location.search).has('popout');
let popoutSymbol: ((symbol: string) => void) | null = null;
export const onPopoutSymbol = (f: (symbol: string) => void) => void (popoutSymbol = f);

export interface Crosshair {
  t: number;
  price: number;
  src: string;
}

interface WSState {
  workspaces: Workspace[];
  active: string;
  links: Record<number, string>;
  crosshair: Record<number, Crosshair | null>;
  /** bar size shared by the panels of a link group that sync it */
  frames: Record<number, string>;
  recent: string[];
  favorites: string[];
  paletteOpen: boolean;
  helpPanel: string | null;
  setActive: (id: string) => void;
  addWorkspace: (name: string, preset?: string) => void;
  renameWorkspace: (id: string, name: string) => void;
  removeWorkspace: (id: string) => void;
  addPanel: (type: string, opts?: { symbol?: string; link?: LinkGroup; target?: string; settings?: any; dir?: 'row' | 'col' }) => string;
  closePanel: (pid: string) => void;
  updatePanel: (pid: string, patch: Partial<PanelState>) => void;
  updateSettings: (pid: string, patch: Record<string, any>) => void;
  activateTab: (tabsId: string, pid: string) => void;
  movePanel: (pid: string, targetTabs: string, zone: 'center' | 'left' | 'right' | 'top' | 'bottom') => void;
  resize: (splitId: string, sizes: number[]) => void;
  setLink: (g: number, symbol: string) => void;
  setCrosshair: (g: number, c: Crosshair | null) => void;
  setFrame: (g: number, frame: string) => void;
  pushRecent: (cmd: string) => void;
  toggleFavorite: (cmd: string) => void;
  setPalette: (o: boolean) => void;
  resetLayouts: () => void;
  /** validates the file and re-ids its panels; throws on an unusable file */
  importWorkspace: (w: unknown) => void;
}

const P = (type: string, link: LinkGroup = 1, settings: Record<string, any> = {}, symbol = 'BINANCEF:BTCUSDT'): PanelState => ({ id: nid('p'), type, link, symbol, settings });
const tabs = (...ps: PanelState[]): LayoutNode => ({ kind: 'tabs', id: nid('t'), panels: ps.map((p) => p.id), active: ps[0].id });
const split = (dir: 'row' | 'col', sizes: number[], ...children: LayoutNode[]): LayoutNode => ({ kind: 'split', id: nid('s'), dir, sizes, children });

export function preset(name: string): Workspace {
  const panels: PanelState[] = [];
  const mk = (...a: Parameters<typeof P>) => {
    const p = P(...a);
    panels.push(p);
    return p;
  };
  let root: LayoutNode;
  if (name.toLowerCase().startsWith('blank')) return { id: nid('w'), name: 'Blank', root: { kind: 'tabs', id: nid('t'), panels: [], active: '' }, panels: {} };
  switch (name) {
    case 'Flow Desk':
      // read from left to right: where (context) → who is aggressive → execution
      root = split(
        'row',
        // session 23: the context chart and the tape get room for their columns, the heatmap under the footprint a little more height
        [0.24, 0.56, 0.2],
        split('col', [0.5, 0.5], tabs(mk('chart', 1, { interval: '15m' })), tabs(mk('profile', 1), mk('ofstats', 1))),
        split('col', [0.54, 0.46], tabs(mk('footprint', 1)), tabs(mk('heatmap', 1), mk('tick', 1))),
        split('col', [0.55, 0.45], tabs(mk('tape', 1), mk('dom', 1)), tabs(mk('paper', 1), mk('alerts', 0))),
      );
      break;
    case 'Options':
      root = split('row', [0.55, 0.45], split('col', [0.5, 0.5], tabs(mk('omon', 0, {}, 'BTC')), tabs(mk('ovdv', 0, {}, 'BTC'), mk('osb', 0, {}, 'BTC'))), split('col', [0.5, 0.5], tabs(mk('gex', 0, {}, 'BTC')), tabs(mk('oflow', 0, {}, 'BTC'))));
      break;
    case 'Quant':
      root = split('row', [0.6, 0.4], tabs(mk('bt'), mk('quant'), mk('study')), split('col', [0.5, 0.5], tabs(mk('chart', 1, { interval: '1d' })), tabs(mk('corr', 0))));
      break;
    case 'Terminal':
      root = split('row', [0.34, 0.66], split('col', [0.55, 0.45], tabs(mk('wei', 0), mk('ctx', 0)), tabs(mk('news', 0))), split('col', [0.55, 0.45], tabs(mk('chart', 1, { interval: '1h' })), split('row', [0.5, 0.5], tabs(mk('deriv', 1), mk('xven', 1)), tabs(mk('scrn', 0)))));
      break;
    case 'Multibook':
      // cross-venue aggregate on BTC (group 0 panels pinned to AGG:BTC) next to the individual venues
      root = split(
        'row',
        [0.42, 0.3, 0.28],
        split('col', [0.62, 0.38], tabs(mk('heatmap', 0, {}, 'AGG:BTC')), tabs(mk('ofstats', 0, {}, 'AGG:BTC'))),
        split('col', [0.5, 0.5], tabs(mk('footprint', 0, {}, 'AGG:BTC')), tabs(mk('heatmap', 0, {}, 'OKX:BTC-USDT-SWAP'), mk('heatmap', 0, {}, 'BYBIT:BTCUSDT'), mk('heatmap', 0, {}, 'COINBASE:BTC-USD'))),
        split('col', [0.6, 0.4], tabs(mk('dom', 0, { cols: ['nOrd', 'psBid', 'curBid', 'bid', 'price', 'ask', 'curAsk', 'psAsk', 'profile'] }, 'AGG:BTC'), mk('dom', 0, { cols: ['nOrd', 'psBid', 'bid', 'price', 'ask', 'psAsk', 'nOrd'] }, 'OKX:BTC-USDT-SWAP'), mk('dom', 0, { cols: ['maxOrd', 'nOrd', 'bid', 'price', 'ask', 'curAsk', 'delta'], group: 50 }, 'COINBASE:BTC-USD')), tabs(mk('tape', 0, {}, 'AGG:BTC'))),
      );
      break;
    case 'Replay':
      // all panels on link group 4 — the replay controller points group 4 at the replay session
      root = split('row', [0.45, 0.33, 0.22], split('col', [0.65, 0.35], tabs(mk('heatmap', 4)), tabs(mk('replay', 0))), split('col', [0.65, 0.35], tabs(mk('footprint', 4)), tabs(mk('ofstats', 4), mk('profile', 4))), split('col', [0.55, 0.45], tabs(mk('dom', 4)), tabs(mk('tape', 4))));
      break;
    case 'Execution':
      root = split('row', [0.5, 0.2, 0.3], tabs(mk('heatmap', 1)), tabs(mk('dom', 1)), split('col', [0.55, 0.45], tabs(mk('paper', 1)), tabs(mk('tape', 1))));
      break;
    default:
      // Order Flow — the core workspace
      root = split(
        'row',
        [0.42, 0.33, 0.25],
        split('col', [0.62, 0.38], tabs(mk('heatmap', 1)), tabs(mk('chart', 1, { interval: '5m' }))),
        split('col', [0.65, 0.35], tabs(mk('footprint', 1)), tabs(mk('ofstats', 1), mk('profile', 1))),
        split('col', [0.6, 0.4], tabs(mk('dom', 1)), tabs(mk('tape', 1), mk('alerts', 0))),
      );
  }
  return { id: nid('w'), name, root, panels: Object.fromEntries(panels.map((p) => [p.id, p])) };
}

export const PRESETS = ['Flow Desk', 'Order Flow', 'Options', 'Quant', 'Terminal', 'Execution'];
/** presets offered in the ＋ menu (Multibook and Replay also have their own WS: commands) */
export const MENU_PRESETS = [...PRESETS, 'Multibook', 'Replay'];

function findTabs(n: LayoutNode, pred: (t: Extract<LayoutNode, { kind: 'tabs' }>) => boolean): Extract<LayoutNode, { kind: 'tabs' }> | null {
  if (n.kind === 'tabs') return pred(n) ? n : null;
  for (const c of n.children) {
    const r = findTabs(c, pred);
    if (r) return r;
  }
  return null;
}

function mapNode(n: LayoutNode, f: (n: LayoutNode) => LayoutNode | null): LayoutNode | null {
  const r = f(n);
  if (r !== n) return r;
  if (n.kind === 'split') {
    const kids: LayoutNode[] = [];
    const sizes: number[] = [];
    n.children.forEach((c, i) => {
      const m = mapNode(c, f);
      if (m) {
        kids.push(m);
        sizes.push(n.sizes[i]);
      }
    });
    if (!kids.length) return null;
    if (kids.length === 1) return kids[0];
    const tot = sizes.reduce((a, b) => a + b, 0);
    return { ...n, children: kids, sizes: sizes.map((s) => s / tot) };
  }
  return n;
}

function removeFromTree(root: LayoutNode, pid: string): LayoutNode | null {
  return mapNode(root, (n) => {
    if (n.kind !== 'tabs' || !n.panels.includes(pid)) return n;
    const panels = n.panels.filter((x) => x !== pid);
    if (!panels.length) return null;
    // closing the active tab shows its neighbour
    return { ...n, panels, active: n.active === pid ? panels[Math.min(n.panels.indexOf(pid), panels.length - 1)] : n.active };
  });
}

const LS = 'veltrix.workspaces.v1';

function load(): Partial<WSState> | null {
  try {
    const j = JSON.parse(localStorage.getItem(LS) ?? 'null');
    const s = restoreState(j);
    return POPOUT ? s : upgradeState(s, j?.rev);
  } catch {
    return null;
  }
}

/** revision of the preset workspaces that the saved state has seen */
export const WS_REV = 3;

/** the Flow Desk dividers before session 23; a Flow Desk whose dividers were never moved gets the new ones */
const OLD_FLOW_SIZES = '0.22,0.6,0.18|0.5,0.5|0.58,0.42|0.5,0.5';
const sizesOf = (n: LayoutNode): string[] => (n.kind === 'split' ? [n.sizes.join(','), ...n.children.flatMap(sizesOf)] : []);
const withSizes = (n: LayoutNode, from: LayoutNode): LayoutNode =>
  n.kind === 'split' && from.kind === 'split' && n.children.length === from.children.length ? { ...n, sizes: [...from.sizes], children: n.children.map((c, i) => withSizes(c, from.children[i])) } : n;
export function freshFlowDesk(w: Workspace): Workspace {
  if (w.name !== 'Flow Desk' || sizesOf(w.root).join('|') !== OLD_FLOW_SIZES) return w;
  return { ...w, root: withSizes(w.root, preset('Flow Desk').root) };
}

const OLD_HEATMAP: Record<string, unknown> = { palette: 'veltrix', span: 300_000, smooth: 0, cutoff: 0.97, cutLow: 0 };
/** saved heatmap settings that only repeat the former defaults give way to the new ones */
function freshHeatmap(w: Workspace): Workspace {
  const panels = Object.fromEntries(Object.entries(w.panels).map(([id, p]) => [id, p.type !== 'heatmap' ? p : { ...p, settings: Object.fromEntries(Object.entries(p.settings ?? {}).filter(([k, v]) => !(k in OLD_HEATMAP) || OLD_HEATMAP[k] !== v)) }]));
  return { ...w, panels };
}

/** people who already have workspaces get the Flow Desk once, in front of their own, whose layouts stay as they are */
export function upgradeState(s: Partial<WSState> | null, rev: unknown): Partial<WSState> | null {
  if (!s?.workspaces || (typeof rev === 'number' && rev >= WS_REV)) return s;
  const seen = typeof rev === 'number' ? rev : 0;
  const own = s.workspaces.map((w) => freshFlowDesk(seen < 2 ? freshHeatmap(w) : w));
  if (seen >= 2 || own.some((w) => w.name === 'Flow Desk')) return { ...s, workspaces: own };
  const w = preset('Flow Desk');
  return { ...s, workspaces: [w, ...own], active: w.id };
}

/** saved state → usable state: damaged workspaces are dropped, an unknown active workspace becomes the first one */
export function restoreState(j: any): Partial<WSState> | null {
  if (!j || !Array.isArray(j.workspaces)) return null;
  const workspaces: Workspace[] = j.workspaces.filter((w: any) => w && typeof w.id === 'string' && typeof w.name === 'string' && w.panels && typeof w.panels === 'object' && validNode(w.root, w.panels));
  if (!workspaces.length) return null;
  const strings = (x: any): string[] | undefined => (Array.isArray(x) ? x.filter((s) => typeof s === 'string') : undefined);
  const links = j.links && typeof j.links === 'object' ? Object.fromEntries(Object.entries(j.links).filter(([, v]) => typeof v === 'string')) : undefined;
  // replay sessions do not survive a reload: point any replay-linked group back at the live instrument
  for (const k of Object.keys(links ?? {})) if ((links as any)[k].startsWith('REPLAY:')) (links as any)[k] = 'BINANCEF:' + (links as any)[k].slice(7);
  return { workspaces, active: workspaces.some((w) => w.id === j.active) ? j.active : workspaces[0].id, links: links as any, recent: strings(j.recent), favorites: strings(j.favorites) };
}

function validNode(n: any, panels: any): boolean {
  if (!n || typeof n.id !== 'string') return false;
  if (n.kind === 'tabs') return Array.isArray(n.panels) && n.panels.every((p: any) => typeof panels[p]?.type === 'string');
  return n.kind === 'split' && Array.isArray(n.children) && n.children.length > 0 && Array.isArray(n.sizes) && n.sizes.length === n.children.length && n.sizes.every((x: any) => x > 0) && n.children.every((c: any) => validNode(c, panels));
}

const initial = load();
const defaults = PRESETS.map(preset);

export const useWS = create<WSState>((set, get) => {
  const patchWs = (fn: (w: Workspace) => Workspace) => set((s) => ({ workspaces: s.workspaces.map((w) => (w.id === s.active ? fn(w) : w)) }));
  return {
    workspaces: (initial?.workspaces as Workspace[]) ?? defaults,
    active: initial?.active ?? defaults[0].id,
    links: (initial?.links as any) ?? { 1: 'BINANCEF:BTCUSDT', 2: 'BINANCE:ETHUSDT', 3: 'BINANCEF:SOLUSDT', 4: 'BINANCE:BTCUSDT' },
    crosshair: {},
    frames: {},
    recent: (initial?.recent as string[]) ?? [],
    favorites: (initial?.favorites as string[]) ?? ['FP', 'HM', 'DOM', 'OMON', 'BT'],
    paletteOpen: false,
    helpPanel: null,
    setActive: (id) => set({ active: id }),
    addWorkspace: (name, p) => {
      const w = preset(p ?? name);
      w.name = name;
      set((s) => ({ workspaces: [...s.workspaces, w], active: w.id }));
    },
    renameWorkspace: (id, name) => set((s) => ({ workspaces: s.workspaces.map((w) => (w.id === id ? { ...w, name } : w)) })),
    removeWorkspace: (id) =>
      set((s) => {
        const ws = s.workspaces.filter((w) => w.id !== id);
        if (!ws.length) ws.push(preset(PRESETS[0]));
        return { workspaces: ws, active: s.active === id ? ws[0].id : s.active };
      }),
    addPanel: (type, o = {}) => {
      const p: PanelState = { id: nid('p'), type, link: o.link ?? 1, symbol: o.symbol ?? 'BINANCEF:BTCUSDT', settings: o.settings ?? {} };
      patchWs((w) => {
        const panels = { ...w.panels, [p.id]: p };
        let root = w.root;
        const target = o.target ? findTabs(root, (t) => t.id === o.target) : null;
        if (target) {
          root = mapNode(root, (n) => (n.id === target.id && n.kind === 'tabs' ? { ...n, panels: [...n.panels, p.id], active: p.id } : n))!;
        } else if (root.kind === 'tabs' && !root.panels.length) {
          // an empty workspace: the panel takes all of it
          root = { ...root, panels: [p.id], active: p.id };
        } else {
          // split the root: new panel on the right
          root = { kind: 'split', id: nid('s'), dir: o.dir ?? 'row', sizes: [0.7, 0.3], children: [root, { kind: 'tabs', id: nid('t'), panels: [p.id], active: p.id }] };
        }
        return { ...w, root, panels };
      });
      return p.id;
    },
    closePanel: (pid) =>
      patchWs((w) => {
        const panels = { ...w.panels };
        delete panels[pid];
        const root = removeFromTree(w.root, pid) ?? { kind: 'tabs', id: nid('t'), panels: [], active: '' };
        return { ...w, root, panels };
      }),
    updatePanel: (pid, patch) => patchWs((w) => (w.panels[pid] ? { ...w, panels: { ...w.panels, [pid]: { ...w.panels[pid], ...patch } } } : w)),
    updateSettings: (pid, patch) => patchWs((w) => (w.panels[pid] ? { ...w, panels: { ...w.panels, [pid]: { ...w.panels[pid], settings: { ...w.panels[pid].settings, ...patch } } } } : w)),
    activateTab: (tid, pid) => patchWs((w) => ({ ...w, root: mapNode(w.root, (n) => (n.id === tid && n.kind === 'tabs' ? { ...n, active: pid } : n))! })),
    movePanel: (pid, targetTabs, zone) =>
      patchWs((w) => {
        const tgt = findTabs(w.root, (t) => t.id === targetTabs);
        if (!tgt) return w;
        if (zone === 'center' && tgt.panels.includes(pid)) return w;
        if (zone !== 'center' && tgt.panels.length === 1 && tgt.panels[0] === pid) return w;
        let root = removeFromTree(w.root, pid);
        if (!root) return w;
        const newTabs: LayoutNode = { kind: 'tabs', id: nid('t'), panels: [pid], active: pid };
        root = mapNode(root, (n) => {
          if (n.id !== targetTabs || n.kind !== 'tabs') return n;
          if (zone === 'center') return { ...n, panels: [...n.panels, pid], active: pid };
          const dir = zone === 'left' || zone === 'right' ? 'row' : 'col';
          const first = zone === 'left' || zone === 'top';
          return { kind: 'split', id: nid('s'), dir, sizes: [0.5, 0.5], children: first ? [newTabs, n] : [n, newTabs] };
        });
        return { ...w, root: root! };
      }),
    resize: (sid, sizes) => patchWs((w) => ({ ...w, root: mapNode(w.root, (n) => (n.id === sid && n.kind === 'split' ? { ...n, sizes } : n))! })),
    setLink: (g, symbol) => set((s) => ({ links: { ...s.links, [g]: symbol } })),
    setCrosshair: (g, c) => {
      // panels publish on every frame: only a real change may wake the subscribers
      const o = get().crosshair[g];
      if (o === c || (!o && !c) || (o && c && o.t === c.t && o.price === c.price && o.src === c.src)) return;
      set((s) => ({ crosshair: { ...s.crosshair, [g]: c } }));
    },
    setFrame: (g, frame) => get().frames[g] !== frame && set((s) => ({ frames: { ...s.frames, [g]: frame } })),
    pushRecent: (cmd) => set((s) => ({ recent: [cmd, ...s.recent.filter((x) => x !== cmd)].slice(0, 20) })),
    toggleFavorite: (cmd) => set((s) => ({ favorites: s.favorites.includes(cmd) ? s.favorites.filter((x) => x !== cmd) : [...s.favorites, cmd] })),
    setPalette: (o) => set({ paletteOpen: o }),
    resetLayouts: () => {
      const d = PRESETS.map(preset);
      set({ workspaces: d, active: d[0].id });
    },
    importWorkspace: (w) => {
      const ws = normalizeWorkspace(w, nid);
      set((s) => ({ workspaces: [...s.workspaces, ws], active: ws.id }));
    },
  };
});

// persistence (debounced)
let saveT: any = null;
function save() {
  saveT = null;
  const s = useWS.getState();
  try {
    localStorage.setItem(LS, JSON.stringify({ rev: WS_REV, workspaces: s.workspaces, active: s.active, links: s.links, recent: s.recent, favorites: s.favorites }));
  } catch {
    /* storage full / unavailable */
  }
}
if (!POPOUT) {
  useWS.subscribe((s, o) => {
    if (s.workspaces === o.workspaces && s.active === o.active && s.links === o.links && s.recent === o.recent && s.favorites === o.favorites) return;
    clearTimeout(saveT);
    saveT = setTimeout(save, 400);
  });
  // closing the window right after a change must not lose it
  if (typeof window !== 'undefined') window.addEventListener('pagehide', () => saveT !== null && (clearTimeout(saveT), save()));
}

/**
 * Link groups reach across windows (pop-outs on other monitors, a second browser window): symbol,
 * bar size and crosshair of each group are passed on to every open Veltrix window.
 */
export interface LinkMessage {
  links?: Record<number, string>;
  frames?: Record<number, string>;
  crosshair?: Record<number, Crosshair | null>;
}
const changed = <T,>(a: Record<number, T>, b: Record<number, T>): Record<number, T> | undefined => {
  const d = Object.entries(a).filter(([k, v]) => b[+k] !== v);
  return d.length ? (Object.fromEntries(d) as Record<number, T>) : undefined;
};
/** what another window needs to hear after a change of this one */
export function linkMessage(s: Pick<WSState, 'links' | 'frames' | 'crosshair'>, o: Pick<WSState, 'links' | 'frames' | 'crosshair'>): LinkMessage | null {
  const m: LinkMessage = {};
  const l = s.links !== o.links ? changed(s.links, o.links) : undefined,
    f = s.frames !== o.frames ? changed(s.frames, o.frames) : undefined,
    c = s.crosshair !== o.crosshair ? changed(s.crosshair, o.crosshair) : undefined;
  if (l) m.links = l;
  if (f) m.frames = f;
  if (c) m.crosshair = c;
  return l || f || c ? m : null;
}
/** `shared`: this window borrows the sender's sessions, so it can also show a replay */
export function applyLinkMessage(s: Pick<WSState, 'links' | 'frames' | 'crosshair'>, m: LinkMessage, shared: boolean): Partial<WSState> {
  const out: Partial<WSState> = {};
  if (m.links) {
    const l = Object.fromEntries(Object.entries(m.links).filter(([, v]) => typeof v === 'string' && (shared || !v.startsWith('REPLAY:'))));
    if (Object.keys(l).length) out.links = { ...s.links, ...l };
  }
  if (m.frames) out.frames = { ...s.frames, ...m.frames };
  if (m.crosshair) out.crosshair = { ...s.crosshair, ...m.crosshair };
  return out;
}
if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
  const ch = new BroadcastChannel('veltrix.link');
  let hearing = false;
  useWS.subscribe((s, o) => {
    if (hearing) return;
    const m = linkMessage(s, o);
    if (m) ch.postMessage(m);
  });
  ch.onmessage = (e) => {
    hearing = true;
    try {
      useWS.setState(applyLinkMessage(useWS.getState(), e.data ?? {}, POPOUT));
    } finally {
      hearing = false;
    }
  };
}

export function activeWorkspace() {
  const s = useWS.getState();
  return s.workspaces.find((w) => w.id === s.active)!;
}

/** symbol a panel should display (link group overrides own symbol) */
export function useSymbol(p: PanelState): string {
  const link = useWS((s) => (p.link ? s.links[p.link] : undefined));
  return p.link ? link ?? p.symbol : p.symbol;
}

export function setPanelSymbol(p: PanelState, symbol: string) {
  const s = useWS.getState();
  if (p.link) s.setLink(p.link, symbol);
  else if (POPOUT && popoutSymbol) popoutSymbol(symbol);
  else s.updatePanel(p.id, { symbol });
}
