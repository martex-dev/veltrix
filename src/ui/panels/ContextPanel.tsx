/**
 * CTX — Market Context. What is around the order book: sentiment, the size of the crypto market and its stablecoin
 * supply (the dollars waiting on exchanges and chains), the Bitcoin network, and the macro markets crypto trades with,
 * each with its correlation to BTC. Every figure says what it is compared with.
 */
import { useEffect } from 'react';
import type { PanelProps } from './registry';
import { useAsync, useCanvas, useRaf, useSetting } from '../hooks';
import { C, clear, xyChart } from '../canvas/draw';
import { Badge, Seg, Tools } from '../components/common';
import { btcNetwork, cryptoGlobal, fearGreed, macro, rowDaysBefore, stablecoins, TENOR_YEARS, TENORS, treasuryCurve } from '../../data/context';
import { klines } from '../../data/binance';
import { fmtDate, fmtPct, fmtSize, fmtUsd } from '../../core/format';

const L = { textAlign: 'left' } as const;
const sideCls = (v: number) => (!Number.isFinite(v) || v === 0 ? '' : v > 0 ? 'buy-t' : 'sell-t');

function Stat({ label, value, sub, title }: { label: string; value: string; sub?: React.ReactNode; title?: string }) {
  return (
    <div className="ctx-stat" title={title}>
      <div className="ctx-label">{label}</div>
      <div className="ctx-value">{value}</div>
      {sub && <div className="ctx-sub">{sub}</div>}
    </div>
  );
}

const fngColor = (v: number) => (v <= 25 ? C.sell : v >= 75 ? C.buy : v <= 45 ? '#d9925c' : v >= 55 ? '#a8c46a' : C.tx2);

export function ContextPanel({ p, update }: PanelProps) {
  const [view, setView] = useSetting<'overview' | 'charts'>(p.settings, update, 'view', 'overview');
  const fng = useAsync(() => fearGreed(), [], 3_600_000);
  const glob = useAsync(() => cryptoGlobal(), [], 300_000);
  const st = useAsync(() => stablecoins(), [], 3_600_000);
  const net = useAsync(() => btcNetwork(), [], 60_000);
  const mac = useAsync(() => macro(), [], 900_000);
  const ust = useAsync(() => treasuryCurve(), [], 3_600_000);

  const f = fng.data ?? [];
  const fNow = f[f.length - 1];
  const fWeek = f[f.length - 8];
  const g = glob.data;
  const s = st.data;
  const n = net.data;
  const curve = ust.data ?? [];
  const cNow = curve[curve.length - 1];
  const cMonth = rowDaysBefore(curve, 30);
  const cYear = rowDaysBefore(curve, 365);
  const spread = (r?: { y: Record<string, number> }) => (r ? r.y['10 Yr'] - r.y['2 Yr'] : NaN);
  const errs = [fng.err && `Fear & Greed: ${fng.err}`, glob.err && `Market: ${glob.err}`, st.err && `Stablecoins: ${st.err}`, net.err && `Bitcoin network: ${net.err}`, mac.err && `Macro: ${mac.err}`, ust.err && `Treasury: ${ust.err}`, ...(mac.data?.errors ?? [])].filter(Boolean);

  return (
    <>
      <Tools>
        <Seg value={view} options={['overview', 'charts']} onChange={setView} labels={{ overview: 'Overview', charts: 'Charts' }} />
        <Badge kind="delayed" title="Public sources polled from every minute (Bitcoin network) to every hour (sentiment, stablecoins, yields)" />
        <span className="dim">alternative.me · coingecko · defillama · mempool.space · yahoo (unofficial) · us treasury</span>
      </Tools>
      {view === 'overview' ? (
        <div className="grow scroll pad">
          <div className="ctx-grid">
            <Stat label="Fear & Greed" value={fNow ? String(fNow.v) : '…'} sub={fNow ? <><span style={{ color: fngColor(fNow.v) }}>{fNow.label.toLowerCase()}</span>{fWeek && <span className="dim"> · {fWeek.v} a week ago</span>}</> : undefined} title="alternative.me index, 0 = extreme fear, 100 = extreme greed; daily" />
            <Stat label="Crypto market cap" value={g ? fmtUsd(g.mcap, 2) : '…'} sub={g ? <><span className={sideCls(g.mcapChg24h)}>{fmtPct(g.mcapChg24h, 1)}</span><span className="dim"> vs 24 h ago</span></> : undefined} title="CoinGecko total of the coins it tracks" />
            <Stat label="Bitcoin dominance" value={g ? fmtPct(g.btcDom, 1, false) : '…'} sub={g ? <span className="dim">ether {fmtPct(g.ethDom, 1, false)} · volume {fmtUsd(g.vol, 1)} 24 h</span> : undefined} />
            <Stat label="Stablecoin supply" value={s ? fmtUsd(s.total, 1) : '…'} sub={s ? <><span className={sideCls(s.total - s.prevWeek)}>{fmtUsd(s.total - s.prevWeek, 1)}</span><span className="dim"> vs a week ago · </span><span className={sideCls(s.total - s.prevMonth)}>{fmtUsd(s.total - s.prevMonth, 1)}</span><span className="dim"> vs a month</span></> : undefined} title="USD-pegged stablecoins on all chains (DefiLlama). New supply is dollars that can buy crypto" />
            <Stat label="Bitcoin fees" value={n ? `${n.fees.fastest} sat/vB` : '…'} sub={n ? <span className="dim">30 min {n.fees.halfHour} · 1 h {n.fees.hour} · mempool {fmtSize(n.mempool.count, 0)} tx</span> : undefined} title="mempool.space fee estimate for the next block" />
            <Stat label="Hashrate" value={n ? `${(n.currentHashrate / 1e18).toFixed(0)} EH/s` : '…'} sub={n ? <span className="dim">difficulty {n.adj.change >= 0 ? '+' : ''}{(n.adj.change * 100).toFixed(1)}% in {n.adj.remainingBlocks} blocks (est. {fmtDate(n.adj.retarget)})</span> : undefined} title="Estimated from block times (mempool.space)" />
            <Stat label="US 2s10s" value={cNow ? `${(spread(cNow) * 100).toFixed(0)} bp` : '…'} sub={cNow ? <span className="dim">10-year {cNow.y['10 Yr']?.toFixed(2)}% · {cMonth ? `${((spread(cNow) - spread(cMonth)) * 100).toFixed(0)} bp vs a month ago` : ''}</span> : undefined} title="10-year minus 2-year Treasury par yield" />
          </div>

          <table className="t" style={{ marginTop: 12 }}>
            <thead>
              <tr>
                <th style={L}>Macro</th>
                <th>Last</th>
                <th>1 day</th>
                <th>30 days</th>
                <th title="Correlation of daily returns with BTC over the last 30 shared trading days">ρ BTC 30d</th>
                <th title="Correlation of daily returns with BTC over the last 90 shared trading days">ρ BTC 90d</th>
              </tr>
            </thead>
            <tbody>
              {(mac.data?.rows ?? []).map((r) => (
                <tr key={r.sym}>
                  <td style={{ ...L, color: 'var(--tx)' }}>
                    {r.name} <span className="dim">{r.sym}</span>
                  </td>
                  <td>{r.isYield ? `${r.last.toFixed(3)}%` : fmtSize(r.last, 2)}</td>
                  <td className={sideCls(r.chg1d)}>{r.isYield ? `${(r.chg1d * 100).toFixed(1)} bp` : fmtPct(r.chg1d, 2)}</td>
                  <td className={sideCls(r.chg30d)}>{r.isYield ? `${(r.chg30d * 100).toFixed(0)} bp` : fmtPct(r.chg30d, 1)}</td>
                  <td className={sideCls(r.corr30)}>{Number.isFinite(r.corr30) ? r.corr30.toFixed(2) : '—'}</td>
                  <td className={sideCls(r.corr90)}>{Number.isFinite(r.corr90) ? r.corr90.toFixed(2) : '—'}</td>
                </tr>
              ))}
              {mac.loading && !mac.data && (
                <tr>
                  <td colSpan={6} className="dim" style={L}>
                    Loading…
                  </td>
                </tr>
              )}
            </tbody>
          </table>

          <div className="ctx-cols" style={{ marginTop: 12 }}>
            <table className="t">
              <thead>
                <tr>
                  <th style={L}>Stablecoin</th>
                  <th>Supply</th>
                  <th>vs a week</th>
                  <th>vs a month</th>
                </tr>
              </thead>
              <tbody>
                {(s?.top ?? []).map((x) => (
                  <tr key={x.symbol}>
                    <td style={{ ...L, color: 'var(--tx)' }}>
                      {x.symbol} <span className="dim">{x.name}</span>
                    </td>
                    <td>{fmtUsd(x.now, 2)}</td>
                    <td className={sideCls(x.now - x.prevWeek)}>{fmtUsd(x.now - x.prevWeek, 1)}</td>
                    <td className={sideCls(x.now - x.prevMonth)}>{fmtUsd(x.now - x.prevMonth, 1)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <table className="t">
              <thead>
                <tr>
                  <th style={L}>Treasury par yield</th>
                  <th>{cNow?.date ?? 'latest'}</th>
                  <th>vs a month</th>
                  <th>vs a year</th>
                </tr>
              </thead>
              <tbody>
                {['3 Mo', '2 Yr', '5 Yr', '10 Yr', '30 Yr'].map((k) => (
                  <tr key={k}>
                    <td style={{ ...L, color: 'var(--tx)' }}>{k.replace('Mo', 'month').replace('Yr', 'year')}</td>
                    <td>{cNow?.y[k] !== undefined ? `${cNow.y[k].toFixed(2)}%` : '—'}</td>
                    <td className={sideCls(cNow && cMonth ? cNow.y[k] - cMonth.y[k] : NaN)}>{cNow && cMonth && cMonth.y[k] !== undefined ? `${((cNow.y[k] - cMonth.y[k]) * 100).toFixed(0)} bp` : '—'}</td>
                    <td className={sideCls(cNow && cYear ? cNow.y[k] - cYear.y[k] : NaN)}>{cNow && cYear && cYear.y[k] !== undefined ? `${((cNow.y[k] - cYear.y[k]) * 100).toFixed(0)} bp` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {errs.length > 0 && (
            <div className="pad dim" style={{ fontSize: 11 }}>
              Not available right now: {errs.join(' · ')}
            </div>
          )}
        </div>
      ) : (
        <ContextCharts />
      )}
    </>
  );
}

function ContextCharts() {
  const fng = useAsync(() => fearGreed(), [], 3_600_000);
  const btc = useAsync(() => klines('BINANCE:BTCUSDT', '1d', 400), [], 3_600_000);
  const st = useAsync(() => stablecoins(), [], 3_600_000);
  const net = useAsync(() => btcNetwork(), [], 600_000);
  const ust = useAsync(() => treasuryCurve(), [], 3_600_000);
  const canvas = useCanvas(() => poke());
  const poke = useRaf(() => draw(), () => false, 2);
  useEffect(() => poke(), [fng.data, btc.data, st.data, net.data, ust.data, poke]);
  function draw() {
    const ci = canvas.get();
    if (!ci) return;
    const { ctx, w, h } = ci;
    clear(ctx, w, h);
    const hw = Math.floor(w / 2),
      hh = Math.floor(h / 2);
    const fmtT = (t: number) => fmtDate(t).slice(2, 7);
    const f = fng.data ?? [];
    const lo = f.length ? f[0].t : 0;
    const b = (btc.data ?? []).filter((k) => k.t >= lo);
    // index on its own 0-100 scale; BTC drawn on the same axis after scaling to that range
    const bMin = Math.min(...b.map((k) => k.c)),
      bMax = Math.max(...b.map((k) => k.c));
    xyChart(
      ctx,
      { x: 0, y: 0, w: hw - 6, h: hh - 6 },
      [
        { xs: f.map((x) => x.t), ys: f.map((x) => x.v), color: C.acc2, width: 1.5 },
        { xs: b.map((k) => k.t), ys: b.map((k) => ((k.c - bMin) / (bMax - bMin || 1)) * 100), color: C.tx3, width: 1, dash: [2, 3] },
      ],
      { xFmt: fmtT, yFmt: (v) => v.toFixed(0), yRange: [0, 100], yMarks: [{ y: 25, color: C.line }, { y: 75, color: C.line }], title: `Fear & Greed (amber), BTC ${fmtSize(bMin, 0)}-${fmtSize(bMax, 0)} (grey)` },
    );
    const s = st.data?.history ?? [];
    xyChart(ctx, { x: hw + 6, y: 0, w: w - hw - 6, h: hh - 6 }, [{ xs: s.map((x) => x.t), ys: s.map((x) => x.v), color: C.info, fill: true }], { xFmt: fmtT, yFmt: (v) => fmtUsd(v, 0), title: 'Stablecoin supply (DefiLlama)' });
    const hr = net.data?.hashrate ?? [];
    xyChart(ctx, { x: 0, y: hh + 6, w: hw - 6, h: h - hh - 6 }, [{ xs: hr.map((x) => x.t), ys: hr.map((x) => x.v / 1e18), color: C.vio, width: 1.5 }], { xFmt: (t) => fmtDate(t).slice(5), yFmt: (v) => v.toFixed(0), title: 'Bitcoin hashrate, EH/s, daily' });
    const rows = ust.data ?? [];
    const now = rows[rows.length - 1],
      month = rowDaysBefore(rows, 30),
      year = rowDaysBefore(rows, 365);
    const line = (r: typeof now | undefined) => {
      const ks = TENORS.filter((k) => r?.y[k] !== undefined);
      return { xs: ks.map((k) => Math.log(TENOR_YEARS[k] * 12)), ys: ks.map((k) => r!.y[k]) };
    };
    const tenorLabel = (v: number) => {
      const m = Math.exp(v);
      return m < 12 ? `${Math.round(m)}m` : `${Math.round(m / 12)}y`;
    };
    if (now)
      xyChart(
        ctx,
        { x: hw + 6, y: hh + 6, w: w - hw - 6, h: h - hh - 6 },
        [
          { ...line(year), color: C.tx3, width: 1, dash: [2, 3] },
          { ...line(month), color: C.info, width: 1 },
          { ...line(now), color: C.acc2, width: 2 },
        ],
        { xFmt: tenorLabel, yFmt: (v) => v.toFixed(2) + '%', title: `Treasury curve ${now.date.slice(5)}: 1 m ago blue, 1 y grey` },
      );
  }
  return (
    <div className="canvas-host grow">
      <canvas ref={canvas.ref} />
    </div>
  );
}
