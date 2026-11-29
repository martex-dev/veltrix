import type { PanelProps } from './registry';
import { useCanvas, useRaf, useSession, useSetting, useVersion } from '../hooks';
import { C, MONO, SANS, clear, xyChart, fmtTimeTick } from '../canvas/draw';
import { orderBookImbalance, liquiditySentiment } from '../../engines/orderflow';
import { fmtTime } from '../../core/format';
import { Badge, Num, SymbolPicker } from '../components/common';
import { setPanelSymbol, useSymbol } from '../../workspace/store';
import { mean, std, quantile } from '../../quant/stats';

function Gauge({ label, value, min, max, fmt, color, title, sub }: { label: string; value: number; min: number; max: number; fmt: (v: number) => string; color?: string; title?: string; sub?: string }) {
  const f = isFinite(value) ? Math.max(0, Math.min(1, (value - min) / (max - min))) : 0;
  const center = min < 0 && max > 0;
  const zero = center ? (0 - min) / (max - min) : 0;
  const c = color ?? (value >= 0 ? 'var(--buy)' : 'var(--sell)');
  return (
    <div className="card" title={title}>
      <div className="gauge-label">{label}</div>
      <div className="stat" style={{ color: c }}>
        {isFinite(value) ? fmt(value) : '—'}
      </div>
      <div style={{ height: 5, background: 'var(--bg)', borderRadius: 3, position: 'relative', marginTop: 4 }}>
        <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${Math.min(zero, f) * 100}%`, width: `${Math.abs(f - zero) * 100}%`, background: c, borderRadius: 3 }} />
        {center && <div style={{ position: 'absolute', left: `${zero * 100}%`, top: -2, bottom: -2, width: 1, background: 'var(--tx3)' }} />}
      </div>
      {sub && <div className="dim" style={{ fontSize: 10, marginTop: 3 }}>{sub}</div>}
    </div>
  );
}

export default function OrderFlowStatsPanel({ p, update }: PanelProps) {
  const symbol = useSymbol(p);
  const { s, err } = useSession(symbol);
  const [lookback, setLookback] = useSetting(p.settings, update, 'lookback', 20);
  const [cvdMin, setCvdMin] = useSetting(p.settings, update, 'cvdMin', 30);
  useVersion(() => s?.version ?? 0, 500);
  const canvas = useCanvas(() => poke());
  let lastV = -1;
  const poke = useRaf(
    () => drawCvd(),
    () => {
      const v = s?.version ?? 0;
      if (v - lastV > 20 || (v !== lastV && Date.now() % 1000 < 40)) {
        lastV = v;
        return true;
      }
      return false;
    },
    4,
  );

  function drawCvd() {
    const ci = canvas.get();
    if (!ci || !s) return;
    const { ctx, w, h } = ci;
    clear(ctx, w, h);
    const now = s.now();
    const t0 = now - cvdMin * 60_000;
    const bucket = Math.max(1000, Math.round((cvdMin * 60_000) / 300));
    const xs: number[] = [],
      cvd: number[] = [],
      px: number[] = [];
    let c = 0;
    let bt = -1;
    const k0 = s.store.lowerBound(t0);
    for (let k = k0; k < s.store.length; k++) {
      const i = s.store.idx(k);
      c += s.store.side[i] * s.store.size[i];
      const b = Math.floor(s.store.ts[i] / bucket);
      if (b !== bt) {
        bt = b;
        xs.push(b * bucket);
        cvd.push(c);
        px.push(s.store.price[i]);
      } else {
        cvd[cvd.length - 1] = c;
        px[px.length - 1] = s.store.price[i];
      }
    }
    const half = Math.floor(h / 2);
    xyChart(ctx, { x: 0, y: 0, w, h: half }, [{ xs, ys: px, color: C.tx2 }], { xFmt: (t) => fmtTimeTick(t, 60e3), yFmt: (v) => v.toFixed(s.inst.tickSize < 1 ? 1 : 0), title: `Price · ${cvdMin}m` });
    xyChart(ctx, { x: 0, y: half, w, h: h - half }, [{ xs, ys: cvd, color: C.acc, fill: true }], { xFmt: (t) => fmtTimeTick(t, 60e3), zeroLine: true, title: 'CVD (cumulative taker buy − sell)', yFmt: (v) => (Math.abs(v) >= 1000 ? (v / 1000).toFixed(1) + 'K' : v.toFixed(1)) });
  }

  if (!s) return <div className="empty">{err || 'Connecting…'}</div>;
  const now = s.now();
  const pace = s.tape.pace(now, lookback * 1000, 20 * 60_000);
  const obi = s.book.ready ? orderBookImbalance(s.book, 50, 10) : NaN;
  const ls = s.book.ready ? liquiditySentiment(s.book, Math.round(s.book.midPi() * 0.001), Math.round(s.book.midPi() * 0.01)) : null;
  // regime: realised vol of 1-min returns over last 60 min, percentile vs last 6h of rolling windows (store-limited)
  const ret: number[] = [];
  const mins = new Map<number, number>();
  const k0 = s.store.lowerBound(now - 6 * 3600_000);
  for (let k = k0; k < s.store.length; k++) {
    const i = s.store.idx(k);
    mins.set(Math.floor(s.store.ts[i] / 60_000), s.store.price[i]);
  }
  const closes = [...mins.entries()].sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  for (let i = 1; i < closes.length; i++) ret.push(Math.log(closes[i] / closes[i - 1]));
  const rv = ret.length > 10 ? std(ret.slice(-60)) * Math.sqrt(525600) : NaN;
  const rolls: number[] = [];
  for (let i = 30; i <= ret.length; i += 5) rolls.push(std(ret.slice(i - 30, i)));
  const curRoll = ret.length >= 30 ? std(ret.slice(-30)) : NaN;
  const regimePct = rolls.length > 3 ? rolls.filter((r) => r <= curRoll).length / rolls.length : NaN;
  const sizes: number[] = s.tape.prints.slice(-2000).map((x) => x.size);
  const events = s.flow.events.slice(-60).reverse();
  const share: { venue: string; bid: number; ask: number }[] = (s.feed as any)?.venueShare?.(0.005) ?? [];
  const shareTot = share.reduce((a, x) => a + x.bid + x.ask, 0);
  return (
    <>
      <div className="ptools">
        <SymbolPicker value={symbol} onChange={(id) => setPanelSymbol(p, id)} />
        <Badge kind="calculated" />
        <label>
          lookback <Num value={lookback} min={5} max={300} w={48} onChange={setLookback} />s
        </label>
        <label>
          CVD <Num value={cvdMin} min={5} max={360} w={48} onChange={setCvdMin} />m
        </label>
      </div>
      <div className="col grow" style={{ padding: 6, gap: 6, minHeight: 0 }}>
        <div className="grid-cards">
          <Gauge label="Pace of tape" value={pace.rate} min={0} max={Math.max(1, pace.peak)} fmt={(v) => `${v.toFixed(1)}/s`} color={pace.pct > 0.85 ? 'var(--acc2)' : 'var(--acc)'} sub={`p${Math.round(pace.pct * 100)} of 20m · avg ${pace.avg.toFixed(1)}/s`} title="Jigsaw-style Smart Gauge: trades/sec vs its recent distribution" />
          <Gauge label="Market balance" value={pace.balance} min={-1} max={1} fmt={(v) => `${(v * 100).toFixed(0)}%`} sub={`buy ${pace.buy.toFixed(2)} / sell ${pace.sell.toFixed(2)}`} title="(taker buy − sell)/(buy+sell) volume over lookback" />
          <Gauge label="Book imbalance" value={obi} min={-1} max={1} fmt={(v) => `${(v * 100).toFixed(0)}%`} sub="50 lvls, half-life 10 ticks" title="Distance-weighted order-book imbalance (Bookmap OBI)" />
          <Gauge label="Near liquidity" value={ls?.near ?? NaN} min={-1} max={1} fmt={(v) => `${(v * 100).toFixed(0)}%`} sub="within 0.1% of inside" title="(bid − ask) resting size near the inside — observable, not a forecast" />
          <Gauge label="Far liquidity" value={ls?.far ?? NaN} min={-1} max={1} fmt={(v) => `${(v * 100).toFixed(0)}%`} sub="0.1%–1% from inside" />
          <Gauge label="Vol regime" value={regimePct} min={0} max={1} fmt={(v) => `p${Math.round(v * 100)}`} color={regimePct > 0.8 ? 'var(--sell)' : regimePct < 0.2 ? 'var(--info)' : 'var(--acc)'} sub={`RV ${isFinite(rv) ? (rv * 100).toFixed(0) + '%' : '—'} ann. · 30m vs ${(closes.length / 60).toFixed(1)}h`} title="Percentile of 30-minute realised vol among rolling windows in loaded history" />
          <Gauge label="Median print" value={quantile(sizes, 0.5)} min={0} max={Math.max(1e-9, quantile(sizes, 0.99))} fmt={(v) => v.toFixed(4)} color="var(--info)" sub={`p99 ${quantile(sizes, 0.99).toFixed(3)} · mean ${mean(sizes).toFixed(3)}`} />
          {share.length > 0 && (
            <div className="card" title="Resting size within ±0.5% of each venue's mid">
              <div className="gauge-label">Venue liquidity ±0.5%</div>
              {(s.feed as any)?.spot && (
                <div className="mono dim" style={{ fontSize: 10 }} title={(s.feed as any).fx.source}>
                  USDT→USD {((s.feed as any).fx.rate as number).toFixed(5)} · {Math.round((Date.now() - (s.feed as any).fx.ts) / 1000)}s ago · residual basis {((s.feed as any).basisBps() as number).toFixed(1)} bps
                </div>
              )}
              {share.map((x) => (
                <div key={x.venue} className="row mono" style={{ fontSize: 10.5, gap: 4 }}>
                  <span style={{ width: 62 }}>{x.venue.split(':')[0]}</span>
                  <div style={{ flex: 1, height: 5, background: 'var(--bg)', borderRadius: 3 }}>
                    <div style={{ width: `${((x.bid + x.ask) / shareTot) * 100}%`, height: 5, background: 'var(--info)', borderRadius: 3 }} />
                  </div>
                  <span>{(((x.bid + x.ask) / shareTot) * 100).toFixed(0)}%</span>
                </div>
              ))}
            </div>
          )}
          <Gauge label="Session VWAP" value={s.dayVwap.vwap} min={0} max={1} fmt={(v) => v.toFixed(s.inst.tickSize < 1 ? 2 : 0)} color="var(--acc2)" sub={`σ ${s.dayVwap.sd.toFixed(2)} · UTC day`} />
        </div>
        <div className="row grow" style={{ minHeight: 0, gap: 6, alignItems: 'stretch' }}>
          <div className="card grow" style={{ padding: 0, display: 'flex' }}>
            <div className="canvas-host">
              <canvas ref={canvas.ref} />
            </div>
          </div>
          <div className="card scroll" style={{ width: 320, padding: 0 }}>
            <table className="t">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Event</th>
                  <th>Price</th>
                  <th>Size</th>
                </tr>
              </thead>
              <tbody>
                {events.map((e) => (
                  <tr key={e.id} title={e.detail}>
                    <td className="dim">{fmtTime(e.ts)}</td>
                    <td style={{ color: e.side === 'buy' || e.side === 'bid' ? 'var(--buy)' : 'var(--sell)' }}>
                      {e.kind}
                      {e.certainty === 'heuristic' && <span className="warn-t"> ~</span>}
                    </td>
                    <td>{e.price}</td>
                    <td>{e.size.toFixed(3)}</td>
                  </tr>
                ))}
                {!events.length && (
                  <tr>
                    <td colSpan={4} className="dim">
                      No events yet. Large trades, sweeps, liquidity pulled/added and iceberg candidates (~ heuristic) appear here.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </>
  );
}

void MONO;
void SANS;
