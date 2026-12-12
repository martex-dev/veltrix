/**
 * XVEN — Venue Lens. One asset on eleven venues at once (six spot books including Upbit in won, five perpetuals),
 * every price brought to USD: premium of each venue against the composite, spread, depth, taker flow, spot against
 * perpetual delta, which venue moves first; and in History the Coinbase and Korea premiums hour by hour.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { PanelProps } from './registry';
import { useAsync, useCanvas, useRaf, useSetting, useVersion } from '../hooks';
import { C, clear, SERIES_COLORS, xyChart } from '../canvas/draw';
import { Badge, Seg, SymbolPicker, Tools } from '../components/common';
import { setPanelSymbol, useSymbol } from '../../workspace/store';
import { baseOf } from '../../data/instruments';
import { sessions, type MarketSession } from '../../data/session';
import { fiatRates, toUsdFactor, usdtUsd } from '../../data/fx';
import { coinbasePremium, koreaPremium } from '../../data/premiums';
import { every } from '../../core/clock';
import { bps, compositePrice, LeadLag, PremiumHistory, VenueFlow, type LensRow } from '../../engines/venueLens';
import { fmtDate, fmtPct, fmtPx, fmtTime, fmtUsd } from '../../core/format';

interface LensVenue {
  key: string;
  label: string;
  id: string;
  type: 'spot' | 'perp';
  regional?: boolean;
}

export function lensVenues(b: string): LensVenue[] {
  return [
    { key: 'BINANCE', label: 'binance', id: `BINANCE:${b}USDT`, type: 'spot' },
    { key: 'COINBASE', label: 'coinbase', id: `COINBASE:${b}-USD`, type: 'spot' },
    { key: 'KRAKEN', label: 'kraken', id: `KRAKEN:${b}USD`, type: 'spot' },
    { key: 'BITSTAMP', label: 'bitstamp', id: `BITSTAMP:${b}USD`, type: 'spot' },
    { key: 'BITFINEX', label: 'bitfinex', id: `BITFINEX:${b}USD`, type: 'spot' },
    { key: 'UPBIT', label: 'upbit', id: `UPBIT:KRW-${b}`, type: 'spot', regional: true },
    { key: 'BINANCEF', label: 'binance perp', id: `BINANCEF:${b}USDT`, type: 'perp' },
    { key: 'BYBIT', label: 'bybit', id: `BYBIT:${b}USDT`, type: 'perp' },
    { key: 'OKX', label: 'okx', id: `OKX:${b}-USDT-SWAP`, type: 'perp' },
    { key: 'BITGET', label: 'bitget', id: `BITGET:${b}USDT`, type: 'perp' },
    { key: 'HYPER', label: 'hyperliquid', id: `HYPER:${b}`, type: 'perp' },
  ];
}

/** resting USD notional within ± frac of the mid, each side */
function depthUsd(s: MarketSession, frac: number, f: number) {
  const mid = s.book.mid();
  const t = s.inst.tickSize;
  let bid = 0,
    ask = 0;
  if (!(mid > 0)) return { bid: NaN, ask: NaN };
  for (const [pi, q] of s.book.bids) {
    const p = pi * t;
    if (p >= mid * (1 - frac)) bid += p * q;
  }
  for (const [pi, q] of s.book.asks) {
    const p = pi * t;
    if (p <= mid * (1 + frac)) ask += p * q;
  }
  return { bid: bid * f, ask: ask * f };
}

const WINDOWS: Record<string, number> = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600 };

export function VenueLensPanel({ p, update }: PanelProps) {
  const symbol = useSymbol(p);
  const base = baseOf(symbol);
  const [view, setView] = useSetting<'live' | 'history'>(p.settings, update, 'view', 'live');
  const [win, setWin] = useSetting(p.settings, update, 'win', '5m');
  return (
    <>
      <Tools>
        <SymbolPicker value={symbol} onChange={(x) => setPanelSymbol(p, x)} />
        <b>{base}</b>
        <Seg value={view} options={['live', 'history']} onChange={setView} labels={{ live: 'Live', history: 'Premium history' }} />
        {view === 'live' && <Seg value={win} options={Object.keys(WINDOWS)} onChange={setWin} label="Flow window" />}
        <Badge kind="calculated" title="Composite, premiums, flow and lead/lag are calculated by Veltrix from each venue's live book and trades" />
      </Tools>
      {view === 'live' ? <LiveLens key={base} base={base} win={WINDOWS[win] ?? 300} /> : <PremiumHistoryView key={base} base={base} />}
    </>
  );
}

function LiveLens({ base, win }: { base: string; win: number }) {
  const venues = useMemo(() => lensVenues(base), [base]);
  const [ses, setSes] = useState<Record<string, MarketSession | null>>({});
  const [missing, setMissing] = useState<Record<string, string>>({});
  const fx = useRef({ usdt: NaN, krw: NaN, krwDate: '' });
  const st = useRef({ flow: new VenueFlow(3600), ll: new LeadLag(200, 1500), prem: new PremiumHistory(3600), v: 0, startedAt: Date.now() });

  // acquire every venue's session (each one is shared with any other panel on it)
  useEffect(() => {
    let alive = true;
    const held: string[] = [];
    for (const v of venues)
      sessions
        .acquire(v.id)
        .then((s) => {
          if (!alive) return sessions.release(v.id);
          held.push(v.id);
          setSes((o) => ({ ...o, [v.key]: s }));
        })
        .catch((e) => alive && setMissing((o) => ({ ...o, [v.key]: String(e?.message ?? e) })));
    return () => {
      alive = false;
      held.forEach((id) => sessions.release(id));
    };
  }, [venues]);

  // conversion rates
  useEffect(() => {
    let alive = true;
    const pull = () => {
      usdtUsd().then((r) => alive && (fx.current.usdt = r)).catch(() => {});
      fiatRates().then((r) => alive && ((fx.current.krw = r.rates.KRW), (fx.current.krwDate = r.date))).catch(() => {});
    };
    pull();
    const stop = every(pull, 15_000);
    return () => {
      alive = false;
      stop();
    };
  }, []);

  const factor = (v: LensVenue, s: MarketSession) => toUsdFactor(s.inst.quote, fx.current);

  // trades → flow buckets
  useEffect(() => {
    const offs = venues.flatMap((v) => {
      const s = ses[v.key];
      if (!s) return [];
      return [s.on('trade', (t) => st.current.flow.add(v.key, t.ts, t.price * t.size * factor(v, s), t.side))];
    });
    return () => offs.forEach((f) => f());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ses, venues]);

  // mids every 200 ms for lead/lag, premiums every second
  useEffect(() => {
    let n = 0;
    const stop = every(() => {
      const mids = new Map<string, number>();
      for (const v of venues) {
        const s = ses[v.key];
        if (!s?.book.ready || v.regional) continue;
        mids.set(v.key, s.book.mid() * factor(v, s));
      }
      st.current.ll.push(mids);
      if (++n % 5) return;
      const rows = lensRows();
      const comp = compositePrice(rows);
      st.current.prem.push(Date.now(), new Map(rows.filter((r) => !r.regional).map((r) => [r.venue, bps(r.usdMid, comp)])));
      st.current.v++;
    }, 200);
    return stop;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ses, venues]);

  function lensRows(): LensRow[] {
    const now = Date.now();
    return venues.flatMap((v) => {
      const s = ses[v.key];
      if (!s?.book.ready) return [];
      const f = st.current.flow.sums(v.key, now, 300);
      return [{ venue: v.key, type: v.type, regional: v.regional, usdMid: s.book.mid() * factor(v, s), weight: f.buy + f.sell }];
    });
  }

  useVersion(() => st.current.v, 1000);
  const now = Date.now();
  const rows = lensRows();
  const comp = compositePrice(rows);
  const flows = venues.map((v) => ({ v, ...st.current.flow.sums(v.key, now, win) }));
  const totFlow = flows.reduce((a, x) => a + x.buy + x.sell, 0);
  const spotKeys = venues.filter((v) => v.type === 'spot' && !v.regional).map((v) => v.key);
  const perpKeys = venues.filter((v) => v.type === 'perp').map((v) => v.key);
  const avg = (keys: string[]) => {
    const xs = rows.filter((r) => keys.includes(r.venue)).map((r) => r.usdMid);
    return xs.length ? xs.reduce((a, x) => a + x, 0) / xs.length : NaN;
  };
  const basis = bps(avg(perpKeys), avg(spotKeys));
  const usdOf = (k: string) => rows.find((r) => r.venue === k)?.usdMid ?? NaN;
  const cbPrem = bps(usdOf('COINBASE'), usdOf('BINANCE'));
  const krPrem = bps(usdOf('UPBIT'), comp);
  const leads = venues.filter((v) => !v.regional && ses[v.key]?.book.ready).map((v) => ({ v, ...st.current.ll.lead(v.key) }));
  const leader = leads.filter((x) => x.lagMs > 0 && x.corr > 0.1).sort((a, b) => b.corr * b.lagMs - a.corr * a.lagMs)[0];
  const sumKeys = (keys: string[]) => flows.filter((x) => keys.includes(x.v.key)).reduce((a, x) => a + x.buy - x.sell, 0);

  const canvas = useCanvas(() => poke());
  const poke = useRaf(() => draw(), () => false, 2);
  useEffect(() => poke(), [st.current.v, win, poke]);
  function draw() {
    const ci = canvas.get();
    if (!ci) return;
    const { ctx, w, h } = ci;
    clear(ctx, w, h);
    const ph = st.current.prem;
    const lo = now - win * 1000;
    const idx = ph.t.findIndex((t) => t >= lo);
    const ts = idx < 0 ? [] : ph.t.slice(idx);
    const series = venues
      .filter((v) => !v.regional && ph.series.has(v.key))
      .map((v, i) => ({ xs: ts, ys: ph.series.get(v.key)!.slice(idx), color: SERIES_COLORS[i % SERIES_COLORS.length], width: v.type === 'perp' ? 1 : 1.5, dash: v.type === 'perp' ? [3, 3] : undefined }));
    const half = Math.floor(w / 2);
    xyChart(ctx, { x: 0, y: 0, w: half - 6, h }, series, { xFmt: (t) => fmtTime(t).slice(0, 5), yFmt: (v) => v.toFixed(1), zeroLine: true, title: 'Premium against the composite (bp) · spot solid, perpetuals dashed' });
    const spot = st.current.flow.cvd(spotKeys, now, win, Math.max(1, Math.round(win / 240)));
    const perp = st.current.flow.cvd(perpKeys, now, win, Math.max(1, Math.round(win / 240)));
    xyChart(
      ctx,
      { x: half + 6, y: 0, w: w - half - 6, h },
      [
        { xs: spot.map((x) => x.t), ys: spot.map((x) => x.v), color: C.acc2, width: 1.5 },
        { xs: perp.map((x) => x.t), ys: perp.map((x) => x.v), color: C.info, width: 1.5 },
      ],
      { xFmt: (t) => fmtTime(t).slice(0, 5), yFmt: (v) => fmtUsd(v, 1), zeroLine: true, title: 'Cumulative taker delta (USD) · spot amber, perpetuals blue' },
    );
  }

  const ready = Object.values(ses).filter((s) => s?.book.ready).length;
  const color = (k: string) => {
    const i = venues.filter((v) => !v.regional).findIndex((v) => v.key === k);
    return i < 0 ? C.tx3 : SERIES_COLORS[i % SERIES_COLORS.length];
  };
  return (
    <div className="col grow" style={{ minHeight: 0 }}>
      <div className="ptools mono" style={{ flexWrap: 'wrap', gap: 16 }}>
        <span title="Median of the spot venues' USD mids weighted by their taker volume over 5 minutes (Upbit left out); a perpetual's premium against it is its basis">composite {fmtPx(comp)}</span>
        <span title="Average perpetual mid against average spot mid">perp basis <span className={basis >= 0 ? 'buy-t' : 'sell-t'}>{Number.isFinite(basis) ? basis.toFixed(1) : '—'} bp</span></span>
        <span title="Coinbase USD mid against Binance USDT mid converted at the Coinbase USDT-USD rate">coinbase premium <span className={cbPrem >= 0 ? 'buy-t' : 'sell-t'}>{Number.isFinite(cbPrem) ? cbPrem.toFixed(1) : '—'} bp</span></span>
        <span title={`Upbit KRW mid converted at the ECB USD-KRW fix of ${fx.current.krwDate || '…'} against the composite`}>korea premium <span className={krPrem >= 0 ? 'buy-t' : 'sell-t'}>{Number.isFinite(krPrem) ? fmtPct(krPrem / 1e4, 2) : '—'}</span></span>
        <span title="Taker delta over the window">
          Δ spot <span className={sumKeys(spotKeys) >= 0 ? 'buy-t' : 'sell-t'}>{fmtUsd(sumKeys(spotKeys), 1)}</span> · perp <span className={sumKeys(perpKeys) >= 0 ? 'buy-t' : 'sell-t'}>{fmtUsd(sumKeys(perpKeys), 1)}</span>
        </span>
        <span title="The venue whose price changes precede the others' most strongly over the last 5 minutes">{leader ? `moves first: ${leader.v.label} (+${leader.lagMs} ms, ρ ${leader.corr.toFixed(2)})` : leads.some((x) => Number.isFinite(x.lagMs)) ? 'moves first: none, all move within 200 ms' : 'moves first: not enough movement yet'}</span>
        <span className="dim">
          {ready}/{venues.length} books · usdt {Number.isFinite(fx.current.usdt) ? fx.current.usdt.toFixed(4) : '…'}
        </span>
      </div>
      <div className="scroll" style={{ flex: '0 1 auto', maxHeight: '58%' }}>
        <table className="t">
          <thead>
            <tr>
              <th style={{ textAlign: 'left' }}>Venue</th>
              <th>Price</th>
              <th>USD</th>
              <th title="Against the spot composite; for a perpetual this is its basis">Premium</th>
              <th>Spread</th>
              <th title="Resting notional within 0.5 % of the mid">Bids ±0.5%</th>
              <th title="Resting notional within 0.5 % of the mid">Asks ±0.5%</th>
              <th>Taker vol</th>
              <th>Share</th>
              <th>Buy</th>
              <th>Delta</th>
              <th title="Lag of the strongest correlation with the other venues' price changes; positive = this venue moves first">Lead</th>
            </tr>
          </thead>
          <tbody>
            {venues.map((v) => {
              const s = ses[v.key];
              if (!s || !s.book.ready)
                return (
                  <tr key={v.key}>
                    <td style={{ textAlign: 'left' }}>
                      <span className="vdot" style={{ background: color(v.key) }} />
                      {v.label}
                    </td>
                    <td colSpan={11} className="dim" style={{ textAlign: 'left' }}>
                      {missing[v.key] ? (/unknown instrument/.test(missing[v.key]) ? 'not listed' : missing[v.key]) : 'connecting…'}
                    </td>
                  </tr>
                );
              const f = factor(v, s);
              const mid = s.book.mid();
              const usd = mid * f;
              const prem = bps(usd, comp);
              const spr = ((s.book.toPrice(s.book.bestAsk) - s.book.toPrice(s.book.bestBid)) / mid) * 1e4;
              const d = depthUsd(s, 0.005, f);
              const fl = flows.find((x) => x.v.key === v.key)!;
              const vol = fl.buy + fl.sell;
              const ld = leads.find((x) => x.v.key === v.key);
              return (
                <tr key={v.key}>
                  <td style={{ textAlign: 'left', color: 'var(--tx)' }}>
                    <span className="vdot" style={{ background: color(v.key) }} />
                    {v.label}
                    <span className="dim"> {v.type === 'perp' ? (v.label.endsWith('perp') ? '' : 'perp') : s.inst.quote.toLowerCase()}</span>
                  </td>
                  <td>{fmtPx(mid)}</td>
                  <td>{fmtPx(usd)}</td>
                  <td className={prem >= 0 ? 'buy-t' : 'sell-t'}>{Number.isFinite(prem) ? (v.regional ? fmtPct(prem / 1e4, 2) : prem.toFixed(1) + ' bp') : '—'}</td>
                  <td className="dim">{spr.toFixed(spr < 0.1 ? 3 : 2)} bp</td>
                  <td>{fmtUsd(d.bid, 1)}</td>
                  <td>{fmtUsd(d.ask, 1)}</td>
                  <td>{fmtUsd(vol, 1)}</td>
                  <td className="dim">{totFlow ? fmtPct(vol / totFlow, 1, false) : '—'}</td>
                  <td className={vol ? (fl.buy / vol >= 0.5 ? 'buy-t' : 'sell-t') : 'dim'}>{vol ? fmtPct(fl.buy / vol, 0, false) : '—'}</td>
                  <td className={fl.buy - fl.sell >= 0 ? 'buy-t' : 'sell-t'}>{fmtUsd(fl.buy - fl.sell, 1)}</td>
                  <td className="dim" title={ld && ld.moves ? `${ld.moves} price changes in the window; ρ ${Number.isFinite(ld.corr) ? ld.corr.toFixed(2) : '—'}` : ''}>
                    {v.regional ? '—' : ld && Number.isFinite(ld.lagMs) ? `${ld.lagMs > 0 ? '+' : ''}${ld.lagMs} ms` : '…'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="pad dim" style={{ fontSize: 11 }}>
          Since this panel opened ({Math.round((now - st.current.startedAt) / 60000)} min). USDT legs converted at the Coinbase USDT-USD mid; Upbit at the ECB USD-KRW fix ({fx.current.krwDate || '…'}), so its premium includes the won&apos;s moves since that fix. Depth counts only what each venue publishes (Hyperliquid 20 levels, Upbit 15, Bitstamp 100).
        </div>
      </div>
      <div className="canvas-host grow" style={{ minHeight: 140 }}>
        <canvas ref={canvas.ref} />
      </div>
    </div>
  );
}

function PremiumHistoryView({ base }: { base: string }) {
  const cb = useAsync(() => coinbasePremium(base, 240), [base], 300_000);
  const kr = useAsync(() => koreaPremium(base, 200), [base], 300_000);
  const canvas = useCanvas(() => poke());
  const poke = useRaf(() => draw(), () => false, 2);
  useEffect(() => poke(), [cb.data, kr.data, poke]);
  function draw() {
    const ci = canvas.get();
    if (!ci) return;
    const { ctx, w, h } = ci;
    clear(ctx, w, h);
    const third = Math.floor(h / 3);
    const fmtT = (t: number) => fmtDate(t).slice(5);
    const c = cb.data ?? [];
    xyChart(ctx, { x: 0, y: 0, w, h: third - 6 }, [{ xs: c.map((x) => x.t), ys: c.map((x) => x.v * 1e4), color: C.acc2, bars: true }], { xFmt: fmtT, yFmt: (v) => v.toFixed(1), zeroLine: true, title: `Coinbase premium, bp (Coinbase ${base}-USD against Binance ${base}USDT × USDT-USD, hourly)` });
    const k = kr.data;
    if (k) {
      xyChart(
        ctx,
        { x: 0, y: third, w, h: third - 6 },
        [
          { xs: k.vsFx.map((x) => x.t), ys: k.vsFx.map((x) => x.v * 100), color: C.acc2, width: 1.5 },
          { xs: k.vsUsdt.map((x) => x.t), ys: k.vsUsdt.map((x) => x.v * 100), color: C.info, width: 1.5 },
        ],
        { xFmt: fmtT, yFmt: (v) => v.toFixed(2) + '%', zeroLine: true, title: `Korea premium, % · against the ECB USD-KRW fix (amber) and against Upbit's own KRW-USDT (blue)` },
      );
      xyChart(ctx, { x: 0, y: 2 * third, w, h: h - 2 * third }, [{ xs: k.usdt.map((x) => x.t), ys: k.usdt.map((x) => x.v * 100), color: C.vio, fill: true }], { xFmt: fmtT, yFmt: (v) => v.toFixed(2) + '%', zeroLine: true, title: `USDT premium in Korea, % (Upbit KRW-USDT against USDT-USD × ECB fix of ${k.fxDate})` });
    }
  }
  const last = (a?: { v: number }[]) => (a && a.length ? a[a.length - 1].v : NaN);
  return (
    <div className="col grow" style={{ minHeight: 0 }}>
      <div className="ptools mono" style={{ gap: 16 }}>
        <Badge kind="calculated" title="Hourly closes from Coinbase, Binance and Upbit candles; ECB reference rate for the won" />
        <span>coinbase {Number.isFinite(last(cb.data ?? undefined)) ? (last(cb.data ?? undefined) * 1e4).toFixed(1) + ' bp' : '…'}</span>
        <span>korea {Number.isFinite(last(kr.data?.vsFx)) ? fmtPct(last(kr.data?.vsFx), 2) : '…'}</span>
        <span>korea vs usdt {Number.isFinite(last(kr.data?.vsUsdt)) ? fmtPct(last(kr.data?.vsUsdt), 2) : '…'}</span>
        {(cb.err || kr.err) && <span className="err">{cb.err || kr.err}</span>}
      </div>
      <div className="canvas-host grow">
        <canvas ref={canvas.ref} />
        {(cb.loading || kr.loading) && !cb.data && <div className="overlay-msg">Loading candles…</div>}
      </div>
    </div>
  );
}
