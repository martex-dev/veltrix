import { useEffect, useMemo, useRef, useState } from 'react';
import { useWS, LINK_COLORS, activeWorkspace, MENU_PRESETS, nid, onPopoutSymbol, useSymbol, type LinkGroup, type PanelState, type Workspace } from '../../workspace/store';
import { COMMANDS, runCommandLine, resolveSymbol, searchCommands } from '../../workspace/commands';
import { Node, PanelHost } from './Layout';
import { UpdateStatus } from './UpdateStatus';
import { Search, X, Plus, Star } from 'lucide-react';
import { Toasts, useToasts, allInstruments, SymbolPicker, Badge } from '../components/common';
import { askText } from '../components/askText';
import { loadInstruments } from '../../data/binance';
import { VENUE_SHORT, venueOf } from '../../data/instruments';
import { provenance } from '../../data/provenance';
import { sessions } from '../../data/session';
import { paper } from '../../paper/instance';
import '../../paper/journalInstance'; // closed simulated trades enter the journal whether or not its panel is open
import { useVersion } from '../hooks';
import { fmtUsd } from '../../core/format';
import type { Instrument } from '../../core/types';
import '../../alerts/alerts';
import { startEcoAlerts } from '../../alerts/eco';

const Logo = () => (
  <div className="logo">
    <svg width="20" height="20" viewBox="0 0 32 32">
      <rect x="0.5" y="0.5" width="31" height="31" rx="8" fill="#1b1f25" stroke="rgba(214,219,227,0.12)" />
      <path d="M8 10l8 13 8-13" fill="none" stroke="#62b8ab" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
      <path d="M13 10h6" stroke="#d9ab58" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
    Veltrix
  </div>
);

function CommandLine() {
  const [v, setV] = useState('');
  const [err, setErr] = useState('');
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.key === '`' || e.key === '/') && !(e.target as HTMLElement)?.closest?.('input,textarea,select')) {
        e.preventDefault();
        ref.current?.focus();
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);
  return (
    <div className="cmdline" title="Bloomberg-style command line: FN, SYMBOL FN, or SYMBOL. Press / to focus.">
      <span className="gt">&gt;</span>
      <input
        ref={ref}
        value={v}
        placeholder="Symbol or function, e.g. ETH FP"
        onFocus={() => void Promise.allSettled([loadInstruments('perp'), loadInstruments('spot')])} // to recognise mistyped symbols
        onChange={(e) => (setV(e.target.value), setErr(''))}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            const r = runCommandLine(v);
            if (r) setErr(r);
            else setV('');
          }
          if (e.key === 'Escape') (setErr(''), (e.target as HTMLInputElement).blur());
        }}
      />
      <span className="kbd">/</span>
      {err && (
        <div className="menu" style={{ position: 'absolute', top: 32, left: 0, right: 0 }}>
          <span className="err">{err}</span>
        </div>
      )}
    </div>
  );
}

function Palette() {
  const open = useWS((s) => s.paletteOpen);
  const setOpen = useWS((s) => s.setPalette);
  const recent = useWS((s) => s.recent);
  const favs = useWS((s) => s.favorites);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const [inst, setInst] = useState<Instrument[]>([]);
  useEffect(() => {
    if (open) {
      setQ('');
      setSel(0);
      allInstruments().then(setInst);
    }
  }, [open]);
  const items = useMemo(() => {
    const Q = q.trim().toUpperCase();
    const out: { k: string; t: string; d: string; g: string; run: () => void }[] = [];
    const st = useWS.getState();
    if (!Q) {
      for (const r of recent.slice(0, 6)) out.push({ k: r, t: 'Recent', d: '', g: 'Recent', run: () => runCommandLine(r) });
      for (const f of favs) {
        const c = COMMANDS.find((x) => x.key === f);
        if (c) out.push({ k: c.key, t: c.title, d: c.desc, g: 'Favourites', run: () => runCommandLine(c.key) });
      }
    }
    for (const c of searchCommands(Q)) out.push({ k: c.key, t: c.title, d: c.group, g: 'Functions', run: () => runCommandLine(c.key) });
    for (const w of st.workspaces) if (!Q || w.name.toUpperCase().includes(Q)) out.push({ k: 'WS', t: w.name, d: 'switch workspace', g: 'Workspaces', run: () => st.setActive(w.id) });
    if (Q.length >= 2) for (const i of inst.filter((i) => i.symbol.startsWith(Q) || i.base === Q).slice(0, 12)) out.push({ k: VENUE_SHORT[venueOf(i.id)], t: i.symbol, d: 'set link group 1', g: 'Instruments', run: () => st.setLink(1, i.id) });
    if (Q.includes(' ')) out.unshift({ k: 'Enter', t: `Run "${Q}"`, d: 'command line', g: 'Command', run: () => runCommandLine(Q) });
    return out.slice(0, 80);
  }, [q, inst, recent, favs]);
  // keep the keyboard selection in view
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    listRef.current?.querySelector('.it.sel')?.scrollIntoView({ block: 'nearest' }); // newer browsers return a promise: not a clean-up
  }, [sel, items]);
  if (!open) return null;
  const run = (i: number) => {
    const it = items[i];
    if (!it) return;
    setOpen(false);
    it.run();
  };
  let lastG = '';
  return (
    <div className="palette-bg" onMouseDown={() => setOpen(false)}>
      <div className="palette" onMouseDown={(e) => e.stopPropagation()}>
        <input
          autoFocus
          placeholder="Search functions, panels, symbols and workspaces"
          value={q}
          onChange={(e) => (setQ(e.target.value), setSel(0))}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') (e.preventDefault(), setSel(Math.min(items.length - 1, sel + 1)));
            if (e.key === 'ArrowUp') (e.preventDefault(), setSel(Math.max(0, sel - 1)));
            if (e.key === 'Enter') run(sel);
            if (e.key === 'Escape') setOpen(false);
          }}
        />
        <div className="items" ref={listRef}>
          {items.map((it, i) => {
            const head = it.g !== lastG ? ((lastG = it.g), <div className="grp" key={'g' + i}>{it.g}</div>) : null;
            return (
              <div key={i}>
                {head}
                <div className={'it' + (i === sel ? ' sel' : '')} onMouseMove={() => sel !== i && setSel(i)} onClick={() => run(i)}>
                  <span className="k">{it.k}</span>
                  <span>{it.t}</span>
                  <span className="d">{it.d}</span>
                  {COMMANDS.some((c) => c.key === it.k) && (
                    <span
                      className={'fav' + (favs.includes(it.k) ? ' on' : '')}
                      title={favs.includes(it.k) ? 'Remove from favourites' : 'Add to favourites'}
                      onClick={(e) => (e.stopPropagation(), useWS.getState().toggleFavorite(it.k))}
                    >
                      <Star fill={favs.includes(it.k) ? 'currentColor' : 'none'} />
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function StatusBar() {
  useVersion(() => provenance.version + Math.floor(Date.now() / 1000), 1000);
  const all = provenance.all();
  const ok = all.filter((p) => p.status === 'ok').length;
  const bad = all.filter((p) => p.status === 'down' || p.status === 'degraded').length;
  const resync = all.filter((p) => p.status === 'resyncing' || p.status === 'connecting').length;
  const ss = sessions.all();
  const msgs = ss.reduce((a, s) => a + (s.feed?.socket?.messages ?? 0), 0);
  const lat = ss.map((s) => s.feed?.socket?.latency).filter((x): x is number => x !== undefined && isFinite(x));
  const eq = paper.equity();
  const [clock, setClock] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => setClock(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="statusbar">
      <span className="row">
        <span className="dot" style={{ background: bad ? 'var(--sell)' : resync ? 'var(--warn)' : ok ? 'var(--buy)' : 'var(--tx3)' }} />
        <span>
          streams <b>{ok}</b> ok{resync ? ` · ${resync} syncing` : ''}
          {bad ? ` · ${bad} down` : ''}
        </span>
      </span>
      <span>
        sessions <b>{ss.length}</b>
      </span>
      <span>
        msgs <b>{msgs.toLocaleString()}</b>
      </span>
      <span title="exchange event time → local receive (includes clock offset)">
        latency <b>{lat.length ? Math.round(lat.reduce((a, b) => a + b, 0) / lat.length) + ' ms' : '—'}</b>
      </span>
      <span className="row" title="Simulated paper account">
        <Badge kind="simulated" title="Simulated paper account" />
        <span>
          equity <b>{fmtUsd(eq)}</b>
        </span>
      </span>
      <span className="grow" />
      <span>free public data · no exchange keys</span>
      <UpdateStatus />
      <span>
        {clock.toLocaleTimeString()} · UTC {clock.toISOString().slice(11, 19)}
      </span>
    </div>
  );
}

function WsTabs() {
  const workspaces = useWS((s) => s.workspaces);
  const active = useWS((s) => s.active);
  const { setActive, addWorkspace, removeWorkspace, renameWorkspace, importWorkspace } = useWS.getState();
  const [menu, setMenu] = useState(false);
  return (
    <div className="wstabs" role="tablist" aria-label="Workspaces">
      {workspaces.map((w, i) => (
        <div
          key={w.id}
          className={'wstab' + (w.id === active ? ' active' : '')}
          role="tab"
          aria-selected={w.id === active}
          tabIndex={0}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setActive(w.id))}
          onClick={() => setActive(w.id)}
          onDoubleClick={() => void askText('Rename workspace', w.name, 40).then((n) => n && renameWorkspace(w.id, n))}
          title={`${i < 9 ? `Alt+${i + 1} · ` : ''}double-click to rename`}
        >
          {w.name}
          {workspaces.length > 1 && w.id === active && (
            <span className="x" role="button" aria-label="Close workspace" title="Close workspace" onClick={(e) => (e.stopPropagation(), confirm(`Close workspace "${w.name}"?`) && removeWorkspace(w.id))}>
              <X />
            </span>
          )}
        </div>
      ))}
      <div style={{ position: 'relative' }}>
        <div className="wstab add" role="button" tabIndex={0} aria-label="New workspace" title="New workspace" aria-expanded={menu} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setMenu(!menu))} onClick={() => setMenu(!menu)} style={{ height: '100%' }}>
          <Plus />
        </div>
        {menu && (
          <div className="menu" style={{ position: 'absolute', top: 32, left: 0 }} onMouseLeave={() => setMenu(false)}>
            <div className="mh">New from preset</div>
            {MENU_PRESETS.map((p) => (
              <div key={p} className="mi" role="menuitem" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && (addWorkspace(p, p), setMenu(false))} onClick={() => (addWorkspace(p, p), setMenu(false))}>
                {p}
              </div>
            ))}
            <div className="mi" onClick={() => (addWorkspace('Blank', 'blank-none'), setMenu(false))}>
              Blank
            </div>
            <div className="mh">Layout files</div>
            <div
              className="mi"
              onClick={() => {
                const w = activeWorkspace();
                const a = document.createElement('a');
                a.href = URL.createObjectURL(new Blob([JSON.stringify(w, null, 2)], { type: 'application/json' }));
                a.download = `veltrix-workspace-${w.name}.json`;
                a.click();
                setMenu(false);
              }}
            >
              Export current…
            </div>
            <div
              className="mi"
              onClick={() => {
                const inp = document.createElement('input');
                inp.type = 'file';
                inp.accept = 'application/json';
                inp.onchange = async () => {
                  try {
                    importWorkspace(JSON.parse(await inp.files![0].text()));
                  } catch (e) {
                    alert('Invalid workspace file: ' + (e instanceof Error ? e.message : String(e)));
                  }
                };
                inp.click();
                setMenu(false);
              }}
            >
              Import…
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function LinkBar() {
  const links = useWS((s) => s.links);
  const setLink = useWS((s) => s.setLink);
  return (
    <div className="row" style={{ gap: 8 }}>
      {[1, 2, 3, 4].map((g) => (
        <div key={g} className="row" style={{ gap: 4 }} title={`Link group ${g}`}>
          <span className="linkdot" style={{ background: LINK_COLORS[g] }} />
          <SymbolPicker value={links[g] ?? ''} onChange={(id) => setLink(g, id)} />
        </div>
      ))}
    </div>
  );
}

export default function App() {
  // selected slices only: the store also carries the crosshair, which changes with every mouse move
  const workspaces = useWS((s) => s.workspaces);
  const active = useWS((s) => s.active);
  const setPalette = useWS((s) => s.setPalette);
  const ws = workspaces.find((w) => w.id === active) ?? workspaces[0];
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPalette(true);
      } else if (e.key === 'F1') {
        e.preventDefault();
        setPalette(true);
      } else if (e.altKey && /^[1-9]$/.test(e.key)) {
        const w = useWS.getState().workspaces[+e.key - 1];
        if (w) useWS.getState().setActive(w.id);
      } else if (e.key === 'Escape') setPalette(false);
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [setPalette]);
  useEffect(() => startEcoAlerts(), []);
  useEffect(() => {
    useToasts.getState().push('Ctrl K opens the command palette, / the command line. HELP lists every feature and its data source.', '#62b8ab');
  }, []);
  return (
    <div className="app">
      <div className="topbar">
        <Logo />
        <CommandLine />
        <button className="ghost palette-btn" onClick={() => setPalette(true)} title="Command palette (Ctrl+K)">
          <Search />
          Commands
          <span className="row" style={{ gap: 2 }}>
            <span className="kbd">Ctrl</span>
            <span className="kbd">K</span>
          </span>
        </button>
        <span className="grow" />
        <LinkBar />
      </div>
      <WsTabs />
      <div className="ws">{ws && <Node node={ws.root} panels={ws.panels} />}</div>
      <StatusBar />
      <Palette />
      <Toasts />
    </div>
  );
}

/** stand-alone panel window (multi-monitor pop-out); it stays in its link group, settings edits stay local to the window */
export function PopoutApp({ type, symbol, settings, shared, link = 0 }: { type: string; symbol: string; settings: any; shared?: boolean; link?: LinkGroup }) {
  const [p, setP] = useState<PanelState>(() => {
    const sym = resolveSymbol(symbol) ?? symbol;
    // the group's symbol as the main window has it now (what is saved may be older)
    if (link) useWS.setState((s) => ({ links: { ...s.links, [link]: sym } }));
    return { id: nid('popout'), type, link, symbol: sym, settings };
  });
  const sym = useSymbol(p);
  useEffect(() => onPopoutSymbol((id) => setP((x) => ({ ...x, symbol: id }))), []);
  useEffect(() => {
    document.title = `VELTRIX · ${type.toUpperCase()} · ${sym}${shared ? '' : ' · own connection'}`;
  }, [type, sym, shared]);
  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <div className="tabs" style={{ borderRadius: 0 }}>
        <div className="panelbody">
          <PanelHost p={p} onUpdate={(patch) => setP((x) => ({ ...x, settings: { ...x.settings, ...patch } }))} />
        </div>
      </div>
      <div className="popout-conn" title={shared ? "This window uses the main window's data connections, paper account and provenance registry" : 'Main window not available: this window opened its own data connections'}>
        <button
          className="linkdot"
          style={{ background: LINK_COLORS[p.link], opacity: p.link ? 1 : 0.5 }}
          aria-label="Link group"
          title={p.link ? `Link group ${p.link}: symbol, crosshair and synced bar size follow the other windows (click to cycle)` : 'Unlinked (click to link with the other windows)'}
          onClick={() => setP((x) => ({ ...x, link: ((x.link + 1) % 5) as LinkGroup, symbol: sym }))}
        />
        {shared ? 'shared feed' : 'own feed'}
      </div>
      <Toasts />
    </div>
  );
}
