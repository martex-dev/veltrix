import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { DataKind } from '../../core/types';
import { KIND_LABEL } from '../../data/provenance';
import { loadInstruments } from '../../data/binance';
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

export function Seg<T extends string | number>({ value, options, onChange, labels }: { value: T; options: T[]; onChange: (v: T) => void; labels?: Record<string, string> }) {
  return (
    <span className="seg">
      {options.map((o) => (
        <button key={String(o)} className={o === value ? 'on' : ''} onClick={() => onChange(o)}>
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

let instPromise: Promise<Instrument[]> | null = null;
export function allInstruments() {
  if (!instPromise)
    instPromise = Promise.all([loadInstruments('perp').catch(() => []), loadInstruments('spot').catch(() => [])]).then(([p, s]) => {
      const pri = (i: Instrument) => (['USDT', 'USDC', 'FDUSD'].includes(i.quote) ? 0 : 1);
      return [...p, ...s].sort((a, b) => pri(a) - pri(b));
    });
  return instPromise;
}

const POPULAR = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'BNB', 'ADA', 'AVAX', 'LINK', 'SUI'];

export function SymbolPicker({ value, onChange, onlyPerp }: { value: string; onChange: (id: string) => void; onlyPerp?: boolean }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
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
    let l = list.filter((i) => !onlyPerp || i.type === 'perp');
    if (Q) l = l.filter((i) => i.symbol.includes(Q) || i.base === Q || i.id.includes(Q));
    else l = l.filter((i) => POPULAR.includes(i.base) && i.quote === 'USDT');
    return l.slice(0, 60);
  }, [q, list, onlyPerp]);
  const [ex, sym] = value.split(':');
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <span className="sym" onClick={() => setOpen(!open)} title="Change instrument">
        {sym ?? value}
        <span className="dim" style={{ marginLeft: 5, fontSize: 9.5 }}>
          {ex === 'BINANCEF' ? 'PERP' : ex === 'BINANCE' ? 'SPOT' : ex}
        </span>
      </span>
      {open && (
        <div className="menu" style={{ position: 'absolute', top: 24, left: 0, width: 300, maxHeight: 360, overflow: 'auto' }}>
          <input autoFocus placeholder="Search symbol (e.g. ETH, SOLUSDT)" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: '100%', marginBottom: 4 }} onKeyDown={(e) => e.key === 'Enter' && res[0] && (onChange(res[0].id), setOpen(false))} />
          {!list.length && <div className="dim pad">Loading instruments…</div>}
          {res.map((i) => (
            <div key={i.id} className="mi" onClick={() => (onChange(i.id), setOpen(false))}>
              <span className="mono">{i.symbol}</span>
              <span className="dim">{i.type === 'perp' ? 'Binance Perp' : 'Binance Spot'}</span>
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
    <div className="toast-host">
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
