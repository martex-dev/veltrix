import { Suspense, useRef, useState, Component, type ReactNode } from 'react';
import { X, Plus } from 'lucide-react';
import { useWS, LINK_COLORS, type LayoutNode, type PanelState, type LinkGroup } from '../../workspace/store';
import { PANEL_BY_TYPE, PANELS } from '../panels/registry';
import { PanelCtx } from '../renderStats';
import { grabPanel, grabTables } from '../grab';
import { useToasts } from '../components/common';

class Boundary extends Component<{ children: ReactNode; name: string }, { err: string | null }> {
  state = { err: null as string | null };
  static getDerivedStateFromError(e: any) {
    return { err: String(e?.message ?? e) };
  }
  componentDidCatch(e: any) {
    console.error('[panel]', this.props.name, e);
  }
  render() {
    if (this.state.err)
      return (
        <div className="empty">
          <div className="err">Panel “{this.props.name}” crashed</div>
          <div className="mono dim" style={{ fontSize: 11 }}>
            {this.state.err}
          </div>
          <button onClick={() => this.setState({ err: null })}>Reload panel</button>
        </div>
      );
    return this.props.children;
  }
}

export function PanelHost({ p, onUpdate }: { p: PanelState; onUpdate?: (patch: Record<string, any>) => void }) {
  const def = PANEL_BY_TYPE[p.type];
  const updateSettings = useWS((s) => s.updateSettings);
  if (!def) return <div className="empty">Unknown panel type {p.type}</div>;
  const Comp = def.comp as any;
  return (
    <Boundary name={def.title}>
      <Suspense fallback={<div className="empty">Loading {def.title}…</div>}>
        {/* display:contents keeps the panel's flex layout while giving assistive tech a named region */}
        <section aria-label={`${def.title}${p.symbol ? ' — ' + p.symbol : ''}`} style={{ display: 'contents' }}>
          <PanelCtx.Provider value={`${def.title}${p.symbol ? ' · ' + p.symbol : ''} [${p.id}]`}>
            <Comp p={p} update={onUpdate ?? ((patch: Record<string, any>) => updateSettings(p.id, patch))} />
          </PanelCtx.Provider>
        </section>
      </Suspense>
    </Boundary>
  );
}

let dragPid: string | null = null;

function Tabs({ node, panels }: { node: Extract<LayoutNode, { kind: 'tabs' }>; panels: Record<string, PanelState> }) {
  const { activateTab, closePanel, movePanel, updatePanel, addPanel } = useWS.getState();
  const links = useWS((s) => s.links);
  const [zone, setZone] = useState<null | 'center' | 'left' | 'right' | 'top' | 'bottom'>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; pid?: string } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const active = panels[node.active] ? node.active : node.panels[0];
  const calcZone = (e: React.DragEvent) => {
    const r = ref.current!.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width,
      y = (e.clientY - r.top) / r.height;
    if (x < 0.22) return 'left';
    if (x > 0.78) return 'right';
    if (y < 0.22) return 'top';
    if (y > 0.78) return 'bottom';
    return 'center';
  };
  const zoneStyle: Record<string, React.CSSProperties> = { center: { inset: '20%' }, left: { left: 0, top: 0, bottom: 0, width: '50%' }, right: { right: 0, top: 0, bottom: 0, width: '50%' }, top: { left: 0, right: 0, top: 0, height: '50%' }, bottom: { left: 0, right: 0, bottom: 0, height: '50%' } };
  return (
    <div
      className="tabs"
      ref={ref}
      onDragOver={(e) => {
        if (!dragPid) return;
        e.preventDefault();
        setZone(calcZone(e));
      }}
      onDragLeave={(e) => {
        if (!ref.current?.contains(e.relatedTarget as Node)) setZone(null);
      }}
      onDrop={(e) => {
        e.preventDefault();
        if (dragPid && zone) movePanel(dragPid, node.id, zone);
        dragPid = null;
        setZone(null);
      }}
    >
      <div className="tabbar" role="tablist" aria-label="Panels in this stack" onDoubleClick={(e) => e.target === e.currentTarget && setMenu({ x: e.clientX, y: e.clientY })}>
        {node.panels.map((pid) => {
          const p = panels[pid];
          if (!p) return null;
          const def = PANEL_BY_TYPE[p.type];
          const sym = def?.symbolKind === 'instrument' ? (p.link ? links[p.link] : p.symbol)?.split(':')[1] : def?.symbolKind === 'currency' ? p.settings.cur ?? 'BTC' : '';
          return (
            <div
              key={pid}
              className={'tab' + (pid === active ? ' active' : '')}
              role="tab"
              aria-selected={pid === active}
              tabIndex={pid === active ? 0 : -1}
              onKeyDown={(e) => {
                // Enter/Space activate; Arrow keys move between tabs; the context menu key / Shift+F10 open the panel menu
                if (e.key === 'Enter' || e.key === ' ') (e.preventDefault(), activateTab(node.id, pid));
                else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                  e.preventDefault();
                  const i = node.panels.indexOf(pid);
                  const j = (i + (e.key === 'ArrowRight' ? 1 : -1) + node.panels.length) % node.panels.length;
                  activateTab(node.id, node.panels[j]);
                  const tabs = (e.currentTarget.parentElement?.querySelectorAll('[role=tab]') ?? []) as NodeListOf<HTMLElement>;
                  tabs[j]?.focus();
                } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
                  e.preventDefault();
                  const r = e.currentTarget.getBoundingClientRect();
                  setMenu({ x: r.left, y: r.bottom, pid });
                }
              }}
              draggable
              onDragStart={(e) => {
                dragPid = pid;
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', pid);
              }}
              onDragEnd={() => (dragPid = null)}
              onClick={() => activateTab(node.id, pid)}
              onContextMenu={(e) => (e.preventDefault(), setMenu({ x: e.clientX, y: e.clientY, pid }))}
              onAuxClick={(e) => e.button === 1 && closePanel(pid)}
            >
              {def?.symbolKind !== 'none' && (
                <span
                  className="linkdot"
                  title={p.link ? `Link group ${p.link} (click to cycle, 0 = unlinked)` : 'Unlinked (click to link)'}
                  style={{ background: LINK_COLORS[p.link], opacity: p.link ? 1 : 0.5 }}
                  onClick={(e) => {
                    e.stopPropagation();
                    const next = ((p.link + 1) % 5) as LinkGroup;
                    const cur = p.link ? useWS.getState().links[p.link] : p.symbol;
                    updatePanel(pid, { link: next, symbol: cur ?? p.symbol });
                  }}
                />
              )}
              <span className="mn">{def?.mnemonic}</span>
              <span>{def?.title ?? p.type}</span>
              {sym && <span className="dim mono" style={{ fontSize: 11 }}>{sym}</span>}
              <span className="x" role="button" aria-label="Close panel" onClick={(e) => (e.stopPropagation(), closePanel(pid))} title="Close">
                <X />
              </span>
            </div>
          );
        })}
        <button className="ghost add" title="Add panel to this stack" aria-label="Add panel to this stack" onClick={(e) => setMenu({ x: e.clientX, y: e.clientY })}>
          <Plus />
        </button>
      </div>
      <div className="panelbody">{active && panels[active] && <PanelHost key={active} p={panels[active]} />}</div>
      {zone && (
        <div className="dropzone">
          <div className="z" style={zoneStyle[zone]} />
        </div>
      )}
      {menu && (
        <>
          <div style={{ position: 'fixed', inset: 0, zIndex: 110 }} onClick={() => setMenu(null)} onContextMenu={(e) => (e.preventDefault(), setMenu(null))} />
          <div className="menu" style={{ left: Math.min(menu.x, window.innerWidth - 230), top: Math.min(menu.y, window.innerHeight - 420), maxHeight: 420, overflow: 'auto' }}>
            {menu.pid && (
              <>
                <div
                  className="mi"
                  onClick={() => {
                    const p = panels[menu.pid!];
                    const sym = p.link ? useWS.getState().links[p.link] : p.symbol;
                    const q = new URLSearchParams({ popout: p.type, symbol: sym ?? '', link: String(p.link), settings: btoa(unescape(encodeURIComponent(JSON.stringify(p.settings)))) });
                    window.open(`${location.pathname}?${q}`, '_blank', 'width=1100,height=760');
                    setMenu(null);
                  }}
                >
                  Pop out (new window) <span className="dim">multi-monitor</span>
                </div>
                {(['png', 'csv'] as const).map((kind) => (
                  <div
                    key={kind}
                    className="mi"
                    onClick={async () => {
                      const pid = menu.pid!;
                      setMenu(null);
                      if (pid !== active) {
                        activateTab(node.id, pid); // only the tab in front is drawn
                        await new Promise((r) => setTimeout(r, 1500));
                      }
                      const body = ref.current?.querySelector<HTMLElement>('.panelbody');
                      const p = panels[pid];
                      const cap = [(p.link ? links[p.link] : p.symbol) ?? '', PANEL_BY_TYPE[p.type]?.title].filter(Boolean).join(' ');
                      const got = body && (kind === 'png' ? await grabPanel(body, cap) : grabTables(body, cap));
                      useToasts.getState().push(!got ? 'Nothing to save: this panel shows no chart or table' : kind === 'png' && got === 'csv' ? 'This panel has no chart: its table was saved as CSV' : `Saved ${cap} (${kind.toUpperCase()})`);
                    }}
                  >
                    {kind === 'png' ? 'Save image (PNG)' : 'Save tables (CSV)'} <span className="dim">{kind === 'png' ? 'GRAB' : ''}</span>
                  </div>
                ))}
                <div className="mi" onClick={() => (closePanel(menu.pid!), setMenu(null))}>
                  Close panel
                </div>
                <div className="mh">Add to this stack</div>
              </>
            )}
            {PANELS.map((d) => (
              <div key={d.type} className="mi" onClick={() => (addPanel(d.type, { target: node.id, link: d.symbolKind === 'instrument' ? 1 : 0 }), setMenu(null))}>
                <span>{d.title}</span>
                <span className="mono acc-t">{d.mnemonic}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function Split({ node, panels }: { node: Extract<LayoutNode, { kind: 'split' }>; panels: Record<string, PanelState> }) {
  const resize = useWS((s) => s.resize);
  const ref = useRef<HTMLDivElement>(null);
  const [dragK, setDragK] = useState(-1);
  const onDown = (k: number) => (e: React.MouseEvent) => {
    e.preventDefault();
    const r = ref.current!.getBoundingClientRect();
    const total = node.dir === 'row' ? r.width : r.height;
    const start = node.dir === 'row' ? e.clientX : e.clientY;
    const s0 = [...node.sizes];
    setDragK(k);
    const move = (ev: MouseEvent) => {
      const d = ((node.dir === 'row' ? ev.clientX : ev.clientY) - start) / total;
      const a = Math.max(0.05, s0[k] + d),
        b = Math.max(0.05, s0[k + 1] - d);
      const sizes = [...s0];
      const sum = s0[k] + s0[k + 1];
      sizes[k] = (a / (a + b)) * sum;
      sizes[k + 1] = (b / (a + b)) * sum;
      resize(node.id, sizes);
    };
    const up = () => {
      setDragK(-1);
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };
  return (
    <div ref={ref} className={'split' + (node.dir === 'col' ? ' col' : '')}>
      {node.children.map((c, i) => (
        <div key={c.id} style={{ display: 'contents' }}>
          <div style={{ flex: `${node.sizes[i]} 1 0`, minWidth: 0, minHeight: 0, display: 'flex' }}>
            <Node node={c} panels={panels} />
          </div>
          {i < node.children.length - 1 && <div className={'gutter' + (dragK === i ? ' drag' : '')} onMouseDown={onDown(i)} />}
        </div>
      ))}
    </div>
  );
}

export function Node({ node, panels }: { node: LayoutNode; panels: Record<string, PanelState> }) {
  if (node.kind === 'split') return <Split node={node} panels={panels} />;
  if (!node.panels.length)
    return (
      <div className="tabs">
        <div className="empty">
          Empty workspace — press <span className="mono acc-t">Ctrl+K</span> or type a command like <span className="mono acc-t">FP</span> in the command line.
        </div>
      </div>
    );
  return <Tabs node={node} panels={panels} />;
}
