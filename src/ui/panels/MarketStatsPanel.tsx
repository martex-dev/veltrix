/** MSTAT — trades by size range, cumulative delta per size class, speed of tape, and how bar values are distributed. */
import { useMemo, useRef } from 'react';
import type { PanelProps } from './registry';
import { useAsync, useCanvas, useRaf, useSession, useSetting, useVersion } from '../hooks';
import { C, MONO, SERIES_COLORS, clear, fmtTimeTick, hline, timeTicks } from '../canvas/draw';
import { cvdBySize, forOrders, frequency, niceEdges, sizeTable, tapeSpeed } from '../../engines/marketStats';
import { klinesHistory } from '../../data/binance';
import { klineSymbol } from '../../data/instruments';
import { fmtPrice, fmtSize, fmtTime } from '../../core/format';
import { Badge, Check, Num, Seg, SymbolPicker } from '../components/common';
import { setPanelSymbol, useSymbol } from '../../workspace/store';

type View = 'sizes' | 'cvd' | 'speed' | 'bars';
const VIEWS: Record<View, string> = { sizes: 'Trade sizes', cvd: 'Delta by size', speed: 'Speed of tape', bars: 'Bar values' };
const AX = 62;

export default function MarketStatsPanel({ p, update }: PanelProps) {
  const symbol = useSymbol(p);
  const { s, err } = useSession(symbol);
  const st = p.settings;
  const [view, setView] = useSetting<View>(st, update, 'view', 'sizes');
  const [mins, setMins] = useSetting(st, update, 'mins', 30);
  const [merge, setMerge] = useSetting(st, update, 'merge', true);
  const [custom, setCustom] = useSetting(st, update, 'edges', '');
  const [win, setWin] = useSetting(st, update, 'win', 10);
  const [off, setOff] = useSetting<number[]>(st, update, 'off', []);
  useVersion(() => Math.floor(Date.now() / 1000), 1000);
  const now = s?.now() ?? 0;
  const tick = now;
  const t0 = now - mins * 60_000;
  // automatic classes follow the last hour's sizes but change only every minute, so rows do not jump about
  const edgeKey = `${symbol}|${custom}|${merge}|${s ? Math.floor(now / 60_000) : ''}|${s ? Math.floor(Math.log2(s.store.length + 1)) : 0}`;
  const edges = useMemo(() => {
    const mine = custom.split(/[,\s;]+/).map(Number).filter((x) => x > 0).sort((a, b) => a - b);
    if (mine.length) return [0, ...mine];
    if (!s) return [0];
    const sizes: number[] = [];
    forOrders(s.store, s.now() - 3_600_000, s.now(), merge, (o) => sizes.push(o.size));
    return niceEdges(sizes);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edgeKey, s]);
  const from = s?.store.length ? Math.max(t0, s.store.firstTs()) : t0;
  const short = s && s.store.length && s.store.firstTs() > t0 + 60_000;

  return (
    <>
      <div className="ptools">
        <SymbolPicker value={symbol} onChange={(id) => setPanelSymbol(p, id)} />
        <Badge kind={s?.kind === 'replay' ? 'replay' : 'live'} />
        <Seg value={view} options={Object.keys(VIEWS) as View[]} labels={VIEWS} onChange={setView} label="View" />
        {view !== 'bars' && (
          <label>
            last <Num value={mins} min={1} max={1440} w={48} onChange={setMins} /> min
          </label>
        )}
        {(view === 'sizes' || view === 'cvd') && (
          <>
            <Check v={merge} set={setMerge} label="whole orders" title="Count fills with the same time and aggressor as one order" />
            <label title="Lower bounds of the size classes, separated by commas; empty = automatic">
              classes <input value={custom} placeholder="auto" onChange={(e) => setCustom(e.target.value)} style={{ width: 110 }} />
            </label>
          </>
        )}
        {view === 'speed' && (
          <label title="Length of each bar of the histogram">
            every <Num value={win} min={1} max={600} w={44} onChange={setWin} /> s
          </label>
        )}
        {short && view !== 'bars' && <span className="dim">trades loaded from {fmtTime(s.store.firstTs())}</span>}
      </div>
      {err && <div className="pad err">{err}</div>}
      {s && view === 'sizes' && <Sizes rows={sizeTable(s.store, from, now, edges, merge)} tick={s.inst.tickSize} unit={s.inst.base} />}
      {s && view === 'cvd' && <Canvas key="cvd" tick={tick} label="Cumulative delta by size class" draw={(ctx, w, h) => drawCvd(ctx, w, h, s, from, now, edges, merge, off)} />}
      {s && view === 'cvd' && (
        <div className="ptools">
          {edges.map((e, i) => (
            <label key={i} style={{ color: SERIES_COLORS[i % SERIES_COLORS.length] }}>
              <input type="checkbox" checked={!off.includes(i)} onChange={() => setOff(off.includes(i) ? off.filter((x) => x !== i) : [...off, i])} /> {range(e, edges[i + 1] ?? Infinity)}
            </label>
          ))}
        </div>
      )}
      {s && view === 'speed' && <Canvas key="speed" tick={tick} label="Volume per time window" draw={(ctx, w, h) => drawSpeed(ctx, w, h, s, from, now, win * 1000)} />}
      {view === 'bars' && <Bars symbol={symbol} st={st} update={update} />}
    </>
  );
}

const range = (a: number, b: number) => (isFinite(b) ? (a > 0 ? `${a} – ${b}` : `under ${b}`) : a > 0 ? `${a} and more` : 'all');

function Sizes({ rows, tick, unit }: { rows: ReturnType<typeof sizeTable>; tick: number; unit: string }) {
  const N = rows.reduce((a, r) => a + r.n, 0),
    V = rows.reduce((a, r) => a + r.buy + r.sell, 0);
  const all = { n: N, buyN: rows.reduce((a, r) => a + r.buyN, 0), buy: rows.reduce((a, r) => a + r.buy, 0), sell: rows.reduce((a, r) => a + r.sell, 0) };
  const pct = (x: number, y: number) => (y > 0 ? `${((x / y) * 100).toFixed(1)}%` : '—');
  const line = (k: string, r: { n: number; buyN: number; buy: number; sell: number; vwap?: number }, b = false) => {
    const v = r.buy + r.sell,
      d = r.buy - r.sell;
    return (
      <tr key={k} style={b ? { fontWeight: 600 } : undefined}>
        <td>{k}</td>
        <td>{r.n.toLocaleString()}</td>
        <td>{pct(r.n, N)}</td>
        <td>{fmtSize(v)}</td>
        <td style={{ background: `linear-gradient(90deg, rgba(90,130,200,0.28) ${V ? (v / V) * 100 : 0}%, transparent 0)` }}>{pct(v, V)}</td>
        <td className="buy-t">{fmtSize(r.buy)}</td>
        <td className="sell-t">{fmtSize(r.sell)}</td>
        <td className={d >= 0 ? 'buy-t' : 'sell-t'}>{`${d >= 0 ? '+' : '−'}${fmtSize(Math.abs(d))}`}</td>
        <td className={d >= 0 ? 'buy-t' : 'sell-t'}>{v > 0 ? `${((d / v) * 100).toFixed(1)}%` : '—'}</td>
        <td>{pct(r.buyN, r.n)}</td>
        <td>{r.vwap !== undefined && isFinite(r.vwap) ? fmtPrice(r.vwap, tick) : ''}</td>
      </tr>
    );
  };
  return (
    <div className="grow scroll">
      <table className="t">
        <thead>
          <tr>
            {[`Size (${unit})`, 'Trades', 'of trades', 'Volume', 'of volume', 'Bought', 'Sold', 'Delta', 'Delta %', 'Buys', 'Average price'].map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => line(range(r.from, r.to), r))}
          {line('All', all, true)}
        </tbody>
      </table>
    </div>
  );
}

function Canvas({ draw, tick, label }: { draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void; tick: unknown; label: string }) {
  const last = useRef<unknown>(null);
  const cv = useCanvas(() => poke());
  const poke = useRaf(
    () => {
      const ci = cv.get();
      if (!ci) return;
      clear(ci.ctx, ci.w, ci.h);
      draw(ci.ctx, ci.w, ci.h);
    },
    () => last.current !== tick && ((last.current = tick), true),
    10,
  );
  return (
    <div className="canvas-host">
      <canvas ref={cv.ref} role="img" aria-label={label} />
    </div>
  );
}

type Ses = NonNullable<ReturnType<typeof useSession>['s']>;

function timeAxis(ctx: CanvasRenderingContext2D, t0: number, t1: number, w: number, h: number) {
  const tt = timeTicks(t0, t1, w / 110);
  ctx.font = `10px ${MONO}`;
  ctx.fillStyle = C.tx3;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (const t of tt.ticks) ctx.fillText(fmtTimeTick(t, tt.step), ((t - t0) / (t1 - t0)) * w, h - 14);
}

function drawCvd(ctx: CanvasRenderingContext2D, w: number, h: number, s: Ses, t0: number, t1: number, edges: number[], merge: boolean, off: number[]) {
  const W = w - AX,
    H = h - 18;
  if (W < 40 || H < 30 || t1 <= t0) return;
  const d = cvdBySize(s.store, t0, t1, edges, Math.max(1000, (t1 - t0) / Math.max(50, W / 2)), merge);
  const X = (t: number) => ((t - t0) / (t1 - t0)) * W;
  // price behind, on its own scale
  const ps = d.price.filter(isFinite);
  if (ps.length) {
    const lo = Math.min(...ps),
      hi = Math.max(...ps);
    ctx.strokeStyle = 'rgba(255,255,255,0.28)';
    ctx.beginPath();
    let pen = false;
    d.price.forEach((v, i) => {
      if (!isFinite(v)) return;
      const y = H - 6 - ((v - lo) / (hi - lo || 1)) * (H - 12);
      pen ? ctx.lineTo(X(d.t[i]), y) : ctx.moveTo(X(d.t[i]), y);
      pen = true;
    });
    ctx.stroke();
  }
  let lo = 0,
    hi = 0;
  d.cvd.forEach((x, k) => {
    if (off.includes(k)) return;
    for (const v of x) ((lo = Math.min(lo, v)), (hi = Math.max(hi, v)));
  });
  const pad = (hi - lo || 1) * 0.06;
  lo -= pad;
  hi += pad;
  const Y = (v: number) => ((hi - v) / (hi - lo)) * H;
  hline(ctx, Y(0), 0, W, 'rgba(255,255,255,0.2)');
  ctx.font = `10px ${MONO}`;
  ctx.textBaseline = 'middle';
  let lastY = -99;
  d.cvd
    .map((x, k) => ({ x, k, end: x[x.length - 1] }))
    .filter((q) => !off.includes(q.k))
    .sort((a, b) => b.end - a.end)
    .forEach(({ x, k, end }) => {
      const col = SERIES_COLORS[k % SERIES_COLORS.length];
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      x.forEach((v, i) => (i ? ctx.lineTo(X(d.t[i]), Y(v)) : ctx.moveTo(X(d.t[i]), Y(v))));
      ctx.stroke();
      ctx.lineWidth = 1;
      ctx.fillStyle = col;
      ctx.textAlign = 'left';
      lastY = Math.max(Y(end), lastY + 11);
      ctx.fillText(`${end >= 0 ? '+' : '−'}${fmtSize(Math.abs(end), 1)}`, W + 5, lastY);
    });
  ctx.fillStyle = C.tx3;
  ctx.textBaseline = 'top';
  ctx.fillText('cumulative delta since the left edge; grey = price', 6, 4);
  timeAxis(ctx, t0, t1, W, h);
}

function drawSpeed(ctx: CanvasRenderingContext2D, w: number, h: number, s: Ses, t0: number, t1: number, winMs: number) {
  const W = w - AX,
    H = h - 18;
  if (W < 40 || H < 30) return;
  const bins = tapeSpeed(s.store, t0, t1, winMs);
  const a = bins[0].t,
    b = bins[bins.length - 1].t + winMs;
  const X = (t: number) => ((t - a) / (b - a)) * W;
  const tot = bins.map((x) => x.buy + x.sell);
  // the scale ends at the 99.5th percentile so that one burst does not flatten everything else
  const sorted = [...tot].sort((x, y) => x - y);
  const top = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.995))] * 1.1 || 1;
  const full = tot.slice(0, -1);
  const avg = full.length ? full.reduce((x, y) => x + y, 0) / full.length : NaN;
  const bw = Math.max(1, W / bins.length - 0.5);
  bins.forEach((x, i) => {
    if (!tot[i]) return;
    const d = (x.buy - x.sell) / tot[i],
      y = H - Math.min(1, tot[i] / top) * (H - 14);
    ctx.fillStyle = d >= 0 ? C.buyA(0.35 + 0.6 * d) : C.sellA(0.35 - 0.6 * d);
    ctx.fillRect(X(x.t), y, bw, H - y);
    if (tot[i] > top) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(X(x.t), y, bw, 2);
    }
  });
  ctx.font = `10px ${MONO}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  if (isFinite(avg)) {
    const y = H - (avg / top) * (H - 14);
    hline(ctx, y, 0, W, C.acc2, [4, 4]);
    ctx.fillStyle = C.acc2;
    ctx.fillText(`avg ${fmtSize(avg, 1)}`, W + 4, y);
  }
  const last = bins[bins.length - 1],
    lt = last.buy + last.sell;
  ctx.fillStyle = C.tx;
  ctx.textBaseline = 'top';
  ctx.fillText(`this ${winMs / 1000} s so far: ${fmtSize(lt)} in ${last.n} trades, delta ${last.buy - last.sell >= 0 ? '+' : '−'}${fmtSize(Math.abs(last.buy - last.sell))} · stronger colour = more one-sided · white cap = beyond the scale`, 6, 2);
  timeAxis(ctx, a, b, W, h);
}

const FIELDS = { range: 'Range %', change: 'Change %', volume: 'Volume', delta: 'Delta', deltaPct: 'Delta %', trades: 'Trades' } as const;
function Bars({ symbol, st, update }: { symbol: string; st: any; update: any }) {
  const [field, setField] = useSetting<keyof typeof FIELDS>(st, update, 'field', 'range');
  const [ivl, setIvl] = useSetting(st, update, 'ivl', '5m');
  const [count, setCount] = useSetting(st, update, 'count', 2000);
  const [bins, setBins] = useSetting(st, update, 'bins', 20);
  const id = klineSymbol(symbol).id;
  const { data, err } = useAsync(() => klinesHistory(id, ivl, Math.min(10_000, count)), [id, ivl, count], 300_000);
  const rows = useMemo(() => {
    const cs = (data ?? []).slice(0, -1); // the running bar is not finished
    const val = cs.map((c) => {
      const d = 2 * (c.vb ?? NaN) - c.v;
      return { range: ((c.h - c.l) / c.o) * 100, change: (c.c / c.o - 1) * 100, volume: c.v, delta: d, deltaPct: c.v > 0 ? (d / c.v) * 100 : NaN, trades: c.trades ?? NaN }[field];
    });
    const sorted = val.filter(isFinite).sort((a, b) => a - b);
    const q = (f: number) => sorted[Math.min(sorted.length - 1, Math.floor(f * sorted.length))];
    return { rows: frequency(val, cs.map((c) => c.c > c.o), bins), n: sorted.length, q: sorted.length ? [0.05, 0.25, 0.5, 0.75, 0.95].map((f) => [f, q(f)] as const) : [], last: val[val.length - 1] };
  }, [data, field, bins]);
  const mx = Math.max(1, ...rows.rows.map((r) => r.n));
  const f = (v: number) => (Math.abs(v) >= 1000 ? fmtSize(v, 1) : v.toFixed(field === 'range' || field === 'change' ? 3 : 2));
  let cum = 0;
  return (
    <>
      <div className="ptools">
        <select value={field} onChange={(e) => setField(e.target.value as any)}>
          {Object.entries(FIELDS).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
        <select value={ivl} onChange={(e) => setIvl(e.target.value)}>
          {['1m', '5m', '15m', '1h', '4h', '1d'].map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <label>
          bars <Num value={count} min={100} max={10_000} step={100} w={58} onChange={setCount} />
        </label>
        <label>
          ranges <Num value={bins} min={4} max={60} w={40} onChange={setBins} />
        </label>
        {rows.q.map(([k, v]) => (
          <span key={k} className="mono dim">
            {k === 0.5 ? 'median' : `${k * 100}%`} {f(v)}
          </span>
        ))}
        {isFinite(rows.last) && <span className="mono">last {f(rows.last)}</span>}
      </div>
      {err && <div className="pad err">{String(err)}</div>}
      <div className="grow scroll">
        <table className="t">
          <thead>
            <tr>
              {[FIELDS[field], 'Bars', 'Share', 'Up to here', 'Closed up', ''].map((h, i) => (
                <th key={i} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.rows.map((r) => {
              cum += r.n;
              const here = rows.last >= r.from && rows.last <= r.to;
              return (
                <tr key={r.from} style={here ? { background: 'rgba(51,225,194,0.10)' } : undefined}>
                  <td>
                    {f(r.from)} – {f(r.to)}
                  </td>
                  <td>{r.n}</td>
                  <td>{((r.n / rows.n) * 100).toFixed(1)}%</td>
                  <td>{((cum / rows.n) * 100).toFixed(1)}%</td>
                  <td>{r.n ? `${((r.up / r.n) * 100).toFixed(0)}%` : '—'}</td>
                  <td style={{ width: '40%', background: `linear-gradient(90deg, rgba(90,130,200,0.4) ${(r.n / mx) * 100}%, transparent 0)` }} />
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
