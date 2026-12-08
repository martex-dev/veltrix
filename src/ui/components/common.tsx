import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { DataKind } from '../../core/types';
import { KIND_LABEL } from '../../data/provenance';
import { loadVenue, VENUE_LABEL, VENUE_SHORT, venueOf, type Venue } from '../../data/instruments';
import type { Instrument } from '../../core/types';
import { create } from 'zustand';

export function Badge({ kind, title }: { kind: DataKind; title?: string }) {
  return (
    <span className={`badge ${kind}`} title={title ?? kindTitle(kind)}>
      {KIND_LABEL[kind]}
    </span>
  );
}

export function kindTitle(k: DataKind) {
  return {
    live: 'Live exchange data',
    delayed: 'Delayed / polled data',
    historical: 'Historical data from the exchange',
    reconstructed: 'Reconstructed from exchange data with a documented method',
    calculated: 'Calculated by Veltrix from exchange data',
    estimated: 'Heuristic / model estimate — not directly observed',
    simulated: 'Simulated — not real market execution',
    replay: 'Replay of recorded or historical data',
    unavailable: 'Not available from free data sources',
  }[k];
}

/** segmented control = an ARIA radio group: one tab stop, arrow keys move the choice */
export function Seg<T extends string | number>({ value, options, onChange, labels, label }: { value: T; options: T[]; onChange: (v: T) => void; labels?: Record<string, string>; label?: string }) {
  const move = (e: React.KeyboardEvent<HTMLSpanElement>) => {
    const k = e.key;
    if (k !== 'ArrowRight' && k !== 'ArrowLeft' && k !== 'ArrowDown' && k !== 'ArrowUp' && k !== 'Home' && k !== 'End') return;
    e.preventDefault();
    const i = Math.max(0, options.indexOf(value));
    const j = k === 'Home' ? 0 : k === 'End' ? options.length - 1 : (i + (k === 'ArrowRight' || k === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
    onChange(options[j]);
    const btns = e.currentTarget.querySelectorAll('button');
    (btns[j] as HTMLButtonElement | undefined)?.focus();
  };
  return (
    <span className="seg" role="radiogroup" aria-label={label} onKeyDown={move}>
      {options.map((o) => (
        <button key={String(o)} role="radio" aria-checked={o === value} tabIndex={o === value ? 0 : -1} className={o === value ? 'on' : ''} onClick={() => onChange(o)}>
          {labels?.[String(o)] ?? String(o)}
        </button>
      ))}
    </span>
  );
}

export function Num({ value, onChange, step = 1, min, max, w = 64, title }: { value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number; w?: number; title?: string }) {
  const [txt, setTxt] = useState(String(value));
  useEffect(() => setTxt(String(value)), [value]);
  return (
    <input
      type="number"
      title={title}
      aria-label={title}
      style={{ width: w }}
      value={txt}
      step={step}
      min={min}
      max={max}
      onChange={(e) => {
        setTxt(e.target.value);
        const v = parseFloat(e.target.value);
        if (isFinite(v)) onChange(v);
      }}
    />
  );
}

export function Check({ v, set, label, title }: { v: boolean; set: (b: boolean) => void; label: string; title?: string }) {
  return (
    <label title={title}>
      <input type="checkbox" checked={v} onChange={(e) => set(e.target.checked)} />
      {label}
    </label>
  );
}

/**
 * Panel toolbar that always takes one row. Controls that do not fit wrap out of sight; the button at
 * the end opens the whole set over the panel (so the chart never changes size). `end` stays visible.
 */
export function Tools({ children, end, label }: { children: React.ReactNode; end?: React.ReactNode; label?: string }) {
  const [open, setOpen] = useState(false);
  const [over, setOver] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = bar.current;
    if (!el || open) return;
    const check = () => setOver(el.scrollHeight > el.clientHeight + 6);
    const ro = new ResizeObserver(check);
    ro.observe(el);
    const mo = new MutationObserver(check);
    mo.observe(el, { childList: true, subtree: true });
    check();
    return () => (ro.disconnect(), mo.disconnect());
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const out = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', out);
    document.addEventListener('keydown', esc);
    return () => (document.removeEventListener('mousedown', out), document.removeEventListener('keydown', esc));
  }, [open]);
  return (
    <div className={`tools${open ? ' open' : ''}`} ref={box}>
      <div
        className="ptools"
        ref={bar}
        role="toolbar"
        aria-label={label}
        // a control of a hidden row that receives the keyboard focus opens the bar
        onFocus={(e) => !open && bar.current && e.target.getBoundingClientRect().top > bar.current.getBoundingClientRect().top + 27 && setOpen(true)}
        onScroll={(e) => !open && (e.currentTarget.scrollTop = 0)}
      >
        {children}
      </div>
      {(over || open || end) && (
        <div className="tools-end">
          {end}
          {(over || open) && (
            <button className={open ? 'on' : 'ghost'} aria-expanded={open} title={open ? 'Close' : 'More controls'} aria-label="More controls" onClick={(e) => {
                // the opened bar reaches over the whole width: keep its controls clear of these buttons
                box.current?.style.setProperty('--end', `${e.currentTarget.parentElement!.offsetWidth}px`);
                setOpen(!open);
              }}
            >
              {open ? '✕' : '⋯'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** grouped settings that open over a panel */
export function SettingsSheet({ children, onClose, label }: { children: React.ReactNode; onClose: () => void; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    ref.current?.focus();
    // the button that opens the sheet closes it itself
    const out = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && !(e.target as Element).closest?.('[data-sheet], dialog, .menu') && close.current();
    document.addEventListener('mousedown', out);
    return () => document.removeEventListener('mousedown', out);
  }, []);
  return (
    <div className="sheet-set" ref={ref} tabIndex={-1} role="dialog" aria-label={label} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      {children}
    </div>
  );
}

export function SetGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h5>{title}</h5>
      <div className="g">{children}</div>
    </section>
  );
}

let instPromise: Promise<Instrument[]> | null = null;
const VENUES: Venue[] = ['AGG', 'AGGS', 'BINANCEF', 'BINANCE', 'BYBIT', 'OKX', 'COINBASE'];
/** all instruments across venues (failures of one venue do not block the others) */
export function allInstruments() {
  if (!instPromise)
    instPromise = Promise.all(VENUES.map((v) => loadVenue(v).catch(() => [] as Instrument[]))).then((lists) => {
      const pri = (i: Instrument) => (['USDT', 'USDC', 'FDUSD', 'USD', 'USD*'].includes(i.quote) ? 0 : 1);
      return lists.flat().sort((a, b) => pri(a) - pri(b));
    });
  return instPromise;
}

const POPULAR = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'BNB', 'ADA', 'AVAX', 'LINK', 'SUI'];

export function SymbolPicker({ value, onChange, onlyPerp }: { value: string; onChange: (id: string) => void; onlyPerp?: boolean }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [venue, setVenue] = useState<Venue | ''>('');
  const [list, setList] = useState<Instrument[]>([]);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) allInstruments().then(setList);
  }, [open]);
  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, []);
  const res = useMemo(() => {
    const Q = q.trim().toUpperCase();
    let l = list.filter((i) => (!onlyPerp || i.type === 'perp') && (!venue || venueOf(i.id) === venue));
    if (Q) l = l.filter((i) => i.symbol.toUpperCase().includes(Q) || i.base === Q || i.id.includes(Q));
    else l = l.filter((i) => POPULAR.includes(i.base) && ['USDT', 'USD', 'USD*'].includes(i.quote));
    return l.slice(0, 80);
  }, [q, list, onlyPerp, venue]);
  // the list is placed on the window: toolbars cut off what sticks out of them
  const at = open ? ref.current?.getBoundingClientRect() : undefined;
  const v = venueOf(value);
  const sym = value.split(':')[1] ?? value;
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <span className="sym" onClick={() => setOpen(!open)} title={value ? `${VENUE_LABEL[v] ?? v} — change instrument` : 'Choose an instrument'}>
        {sym || 'choose…'}
        <span className="dim" style={{ marginLeft: 5, fontSize: 9.5 }}>
          {VENUE_SHORT[v] ?? v}
        </span>
      </span>
      {open && (
        <div className="menu" style={{ position: 'fixed', top: Math.max(8, Math.min((at?.bottom ?? 0) + 4, window.innerHeight - 300)), left: Math.max(8, Math.min(at?.left ?? 0, window.innerWidth - 340)), width: 330, maxHeight: Math.min(400, window.innerHeight - 40), overflow: 'auto' }}>
          <input autoFocus placeholder="Search symbol (e.g. ETH, SOLUSDT, BTC-USD)" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: '100%', marginBottom: 4 }} onKeyDown={(e) => e.key === 'Enter' && res[0] && (onChange(res[0].id), setOpen(false))} />
          <div className="row wrap" style={{ gap: 2, marginBottom: 4 }}>
            {(['', ...VENUES] as const).map((x) => (
              <button key={x} className={venue === x ? 'on' : 'ghost'} style={{ fontSize: 10, padding: '1px 5px' }} onClick={() => setVenue(x)}>
                {x ? VENUE_SHORT[x] : 'ALL'}
              </button>
            ))}
          </div>
          {!list.length && <div className="dim pad">Loading instruments…</div>}
          {res.map((i) => (
            <div key={i.id} className="mi" onClick={() => (onChange(i.id), setOpen(false))}>
              <span className="mono">{i.symbol}</span>
              <span className="dim">{VENUE_LABEL[venueOf(i.id)]}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ───────────────── toasts ─────────────────
interface Toast {
  id: number;
  text: string;
  color?: string;
}
export const useToasts = create<{ list: Toast[]; push: (t: string, color?: string) => void }>((set) => ({
  list: [],
  push: (text, color) => {
    const id = Math.random();
    set((s) => ({ list: [...s.list.slice(-4), { id, text, color }] }));
    setTimeout(() => set((s) => ({ list: s.list.filter((x) => x.id !== id) })), 6000);
  },
}));

export function Toasts() {
  const list = useToasts((s) => s.list);
  return (
    <div className="toast-host" role="status" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className="toast" style={{ borderLeftColor: t.color }}>
          {t.text}
        </div>
      ))}
    </div>
  );
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Spark({ data, w = 80, h = 22, color = 'var(--acc)' }: { data: number[]; w?: number; h?: number; color?: string }) {
  const f = data.filter(isFinite);
  if (f.length < 2) return <svg width={w} height={h} />;
  const lo = Math.min(...f),
    hi = Math.max(...f);
  const pts = data.map((v, i) => `${(i / (data.length - 1)) * w},${h - ((v - lo) / (hi - lo || 1)) * (h - 2) - 1}`).join(' ');
  return (
    <svg width={w} height={h}>
      <polyline points={pts} fill="none" stroke={color} strokeWidth="1.2" />
    </svg>
  );
}

/**
 * Accessible text alternative for canvas panels: a real <table> with a caption and column
 * headers, shown under the canvas when the panel's "table" toggle is on.
 */
export function DataTable({ caption, columns, rows, mark }: { caption: string; columns: string[]; rows: (string | number)[][]; mark?: (row: (string | number)[], i: number) => string | undefined }) {
  return (
    <div className="scroll" style={{ maxHeight: 220, borderTop: '1px solid var(--line)' }}>
      <table className="t" aria-live="off">
        <caption style={{ textAlign: 'left', fontSize: 10.5, color: 'var(--tx3)', padding: '2px 4px' }}>{caption}</caption>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c} scope="col">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const m = mark?.(r, i);
            return (
              <tr key={i} className={m ? 'marked' : undefined} aria-label={m}>
                {r.map((v, k) => (k === 0 ? <th key={k} scope="row">{v}</th> : <td key={k}>{v}</td>))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
