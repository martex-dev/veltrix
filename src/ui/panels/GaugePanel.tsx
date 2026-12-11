/** GAUGE — up to four speed gauges with a one-minute history (MotiveWave Speed Gauge functional equivalent). */
import { X as XIcon } from 'lucide-react';
import { useRef } from 'react';
import type { PanelProps } from './registry';
import { useCanvas, useInterval, useRaf, useSession, useSetting } from '../hooks';
import { C, MONO, SANS, clear } from '../canvas/draw';
import { GAUGE_STATS, dialScale, gaugeSeries, isBookStat, windowStat, type GaugeStat } from '../../engines/gauge';
import { fmtPrice, fmtSize } from '../../core/format';
import { Badge, Num, SymbolPicker, Tools } from '../components/common';
import { setPanelSymbol, useSymbol } from '../../workspace/store';

interface G {
  stat: GaugeStat;
  secs: number;
}
const DEF: G[] = [
  { stat: 'ticks', secs: 5 },
  { stat: 'volume', secs: 5 },
  { stat: 'delta', secs: 10 },
  { stat: 'dom', secs: 5 },
];
const SCALE_SEC = 300;

export default function GaugePanel({ p, update }: PanelProps) {
  const symbol = useSymbol(p);
  const { s, err } = useSession(symbol);
  const [gs, setGs] = useSetting<G[]>(p.settings, update, 'gauges', DEF);
  /** per gauge: the value each second (trade statistics are recomputed from the tape, book statistics collected) */
  const hist = useRef<{ key: string; x: number[]; scale: number }[]>([]);
  const ver = useRef(0);

  const bookStat = (g: G): number => {
    if (!s) return NaN;
    const b = s.book.top(1, 1)[0],
      a = s.book.top(-1, 1)[0];
    if (!a || !b) return NaN;
    if (g.stat === 'spread') return b[1] - a[1];
    const within = Math.max(1, Math.round((s.book.mid() * 0.001) / s.inst.tickSize));
    return s.book.depthWithin(1, within) - s.book.depthWithin(-1, within);
  };
  useInterval(
    () => {
      if (!s) return;
      const now = s.now();
      hist.current = gs.map((g, i) => {
        const key = `${symbol}|${g.stat}|${g.secs}`;
        const old = hist.current[i]?.key === key ? hist.current[i].x : [];
        let x: number[];
        if (isBookStat(g.stat)) x = [...old, bookStat(g)].slice(-SCALE_SEC);
        else if (old.length < 30) x = gaugeSeries(s.store, g.stat, g.secs, now, SCALE_SEC);
        else x = [...old, windowStat(s.store, g.stat, now - g.secs * 1000)].slice(-SCALE_SEC);
        return { key, x, scale: dialScale(x) };
      });
      ver.current++;
    },
    1000,
    [s, JSON.stringify(gs), symbol],
  );

  const canvas = useCanvas(() => poke());
  const poke = useRaf(
    () => {
      const ci = canvas.get();
      if (!ci) return;
      const { ctx, w, h } = ci;
      clear(ctx, w, h);
      if (!s) return;
      const n = gs.length;
      const cols = w > h * 1.4 ? Math.min(n, w > h * 3 ? 4 : 2) : 1;
      const rows = Math.ceil(n / cols);
      gs.forEach((g, i) => dial(ctx, (i % cols) * (w / cols), Math.floor(i / cols) * (h / rows), w / cols, h / rows, g, hist.current[i]));
    },
    () => !!s,
    8,
  );
  function dial(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, g: G, H?: { x: number[]; scale: number }) {
    const def = GAUGE_STATS[g.stat];
    const v = isBookStat(g.stat) ? bookStat(g) : windowStat(s!.store, g.stat, s!.now() - g.secs * 1000);
    const scale = H?.scale ?? 1;
    const hH = Math.min(34, h * 0.22);
    const R = Math.max(10, Math.min(w / 2 - 12, h - hH - 44));
    const cx = x + w / 2,
      cy = y + 22 + R;
    const f = def.signed ? Math.max(0, Math.min(1, 0.5 + v / (2 * scale))) : Math.max(0, Math.min(1, v / scale));
    ctx.textAlign = 'center';
    ctx.fillStyle = C.tx2;
    ctx.font = `11px ${SANS}`;
    ctx.fillText(`${def.name}${isBookStat(g.stat) ? (g.stat === 'dom' ? ' within 0.1 %' : '') : ` · ${g.secs} s`}`, cx, y + 14);
    const grad = ctx.createLinearGradient(cx - R, 0, cx + R, 0);
    const cl = def.signed ? ['#e0626c', '#5a6473', '#45b583'] : ['#45b583', '#d9ab58', '#e0626c'];
    cl.forEach((c, k) => grad.addColorStop(k / 2, c));
    ctx.lineWidth = Math.max(5, R * 0.14);
    ctx.strokeStyle = grad;
    ctx.globalAlpha = 0.28;
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.9, Math.PI, 2 * Math.PI);
    ctx.stroke();
    ctx.globalAlpha = 1;
    if (isFinite(v)) {
      const from = def.signed ? 1.5 * Math.PI : Math.PI,
        to = Math.PI * (1 + f);
      ctx.beginPath();
      ctx.arc(cx, cy, R * 0.9, Math.min(from, to), Math.max(from, to));
      ctx.stroke();
      ctx.strokeStyle = '#dde1e8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(to) * R * 0.78, cy + Math.sin(to) * R * 0.78);
      ctx.stroke();
    }
    ctx.fillStyle = '#dde1e8';
    ctx.font = `500 ${Math.max(11, Math.min(18, R * 0.24))}px ${MONO}`;
    const txt = !isFinite(v) ? '—' : g.stat === 'ticks' ? String(v) : def.unit === 'price' ? fmtPrice(v, s!.inst.tickSize) : fmtSize(v);
    ctx.fillText((def.signed && v > 0 ? '+' : '') + txt, cx, cy + 16);
    // the last minute
    const X = H?.x.slice(-60) ?? [];
    if (X.length > 1) {
      const x0 = x + 10,
        hw = w - 20,
        yb = y + h - 4;
      const Y = (q: number) => (def.signed ? yb - hH / 2 - (Math.max(-1, Math.min(1, q / scale)) * hH) / 2 : yb - Math.min(1, q / scale) * hH);
      ctx.strokeStyle = C.grid;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x0, Y(0));
      ctx.lineTo(x0 + hw, Y(0));
      ctx.stroke();
      ctx.strokeStyle = C.acc;
      ctx.beginPath();
      X.forEach((q, i) => (isFinite(q) ? ctx.lineTo(x0 + hw * ((i + 60 - X.length) / 59), Y(q)) : 0));
      ctx.stroke();
    }
    ctx.textAlign = 'left';
  }

  const set = (i: number, patch: Partial<G>) => setGs(gs.map((g, k) => (k === i ? { ...g, ...patch } : g)));
  return (
    <>
      <Tools>
        <SymbolPicker value={symbol} onChange={(x) => setPanelSymbol(p, x)} />
        <Badge kind="calculated" title={`Full scale: the 99th percentile of the last ${SCALE_SEC / 60} minutes. The line below each dial is the last minute.`} />
        {gs.map((g, i) => (
          <span key={i} className="row" style={{ gap: 2 }}>
            <select value={g.stat} aria-label={`Gauge ${i + 1}`} onChange={(e) => set(i, { stat: e.target.value as GaugeStat })}>
              {(Object.keys(GAUGE_STATS) as GaugeStat[]).map((k) => (
                <option key={k} value={k}>
                  {GAUGE_STATS[k].name}
                </option>
              ))}
            </select>
            {!isBookStat(g.stat) && <Num value={g.secs} min={1} max={60} onChange={(v) => set(i, { secs: Math.max(1, Math.min(60, Math.round(v))) })} w={40} title="Seconds" />}
            {gs.length > 1 && (
              <button className="ghost" aria-label={`Remove gauge ${i + 1}`} onClick={() => setGs(gs.filter((_, k) => k !== i))}>
                <XIcon />
              </button>
            )}
          </span>
        ))}
        {gs.length < 4 && (
          <button className="ghost" onClick={() => setGs([...gs, { stat: 'volume', secs: 5 }])}>
            + gauge
          </button>
        )}
      </Tools>
      {err && <div className="pad err">{err}</div>}
      <div className="canvas-host">
        <canvas ref={canvas.ref} role="img" aria-label={`Speed gauges for ${symbol}: ${gs.map((g) => GAUGE_STATS[g.stat].name).join(', ')}`} />
      </div>
    </>
  );
}
