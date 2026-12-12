import { useEffect, useMemo, useState } from 'react';
import { RotateCw } from 'lucide-react';
import { annualisedFunding, liquidationTotals, oiWeightedFunding8h } from '../../engines/derivStats';
import type { PanelProps } from './registry';
import { useAsync, useCanvas, useRaf, useSetting, useSession, useVersion } from '../hooks';
import { C, MONO, clear, xyChart } from '../canvas/draw';
import { ticker24h, premiumIndex, fundingIntervals, type Liquidation, fundingHistory, openInterestHist, longShortRatio, takerRatio, basisHist, allLiquidations, parseId } from '../../data/binance';
import { getInstrument, klineSymbol } from '../../data/instruments';
import { perpComparison } from '../../data/crossex';
import { allVenueLiquidations, type VenueLiq } from '../../data/liquidations';
import { fetchNews, FEEDS, type NewsItem } from '../../data/news';
import { fmtDate, fmtNum, fmtPct, fmtPrice, fmtPx, fmtTime, fmtUsd, fmtSize } from '../../core/format';
import { Badge, Check, Num, Seg, SymbolPicker, Tools } from '../components/common';
import { setPanelSymbol, useSymbol, useWS } from '../../workspace/store';
import { provenance } from '../../data/provenance';

// ───────── shared 24h tickers (one poll for all monitor/screener panels) ─────────
type TickCache = { t: number; spot: any[]; perp: any[]; funding: Map<string, number>; hours: Map<string, number> | null };
let tickCache: TickCache | null = null;
let tickP: Promise<TickCache> | null = null;
export async function getTickers(): Promise<TickCache> {
  if (tickCache && Date.now() - tickCache.t < 15_000) return tickCache;
  if (tickP) return tickP;
  tickP = (async () => {
    provenance.register({ key: 'BINANCE:*:24h', source: 'REST ticker/24hr + premiumIndex', exchange: 'Binance', instrument: 'ALL', dataType: '24h statistics, funding', kind: 'delayed', tsPrecision: 'ms', updateFrequency: 'polled 15 s', coverage: 'rolling 24h', limitations: ['rolling 24h window, not calendar day'] });
    const [spot, perp, prem, hours] = await Promise.all([ticker24h('spot').catch(() => []), ticker24h('perp').catch(() => []), premiumIndex().catch(() => []), fundingIntervals().catch(() => null)]);
    const funding = new Map<string, number>((prem as any[]).map((x) => [x.symbol, +x.lastFundingRate]));
    tickCache = { t: Date.now(), spot, perp, funding, hours };
    provenance.tick('BINANCE:*:24h');
    tickP = null;
    return tickCache;
  })();
  return tickP;
}

interface Row {
  id: string;
  sym: string;
  base: string;
  last: number;
  chg: number;
  high: number;
  low: number;
  volUsd: number;
  trades: number;
  funding?: number;
  /** hours between settlements (unknown: undefined) */
  fundH?: number;
  range: number;
}

export function rows(tc: TickCache, venue: 'perp' | 'spot'): Row[] {
  const src = venue === 'perp' ? tc.perp : tc.spot;
  return src
    .filter((t: any) => t.symbol.endsWith('USDT') && +t.quoteVolume > 0)
    .map((t: any) => ({ id: `${venue === 'perp' ? 'BINANCEF' : 'BINANCE'}:${t.symbol}`, sym: t.symbol, base: t.symbol.replace(/USDT$/, ''), last: +t.lastPrice, chg: +t.priceChangePercent / 100, high: +t.highPrice, low: +t.lowPrice, volUsd: +t.quoteVolume, trades: +t.count, funding: venue === 'perp' ? tc.funding.get(t.symbol) : undefined, fundH: venue === 'perp' && tc.hours ? (tc.hours.get(t.symbol) ?? 8) : undefined, range: (+t.highPrice - +t.lowPrice) / +t.lowPrice }));
}

const MAJORS = ['BTC', 'ETH', 'SOL', 'XRP', 'BNB', 'DOGE', 'ADA', 'AVAX', 'LINK', 'TON', 'TRX', 'DOT', 'LTC', 'BCH', 'SUI', 'NEAR', 'APT', 'ARB', 'OP', 'UNI'];

export function MarketMonitorPanel({ p, update }: PanelProps) {
  const [venue, setVenue] = useSetting<'perp' | 'spot'>(p.settings, update, 'venue', 'perp');
  const [mode, setMode] = useSetting<'table' | 'heat'>(p.settings, update, 'mode', 'table');
  const { data, err } = useAsync(getTickers, [], 15_000);
  const setLink = useWS((s) => s.setLink);
  const list = useMemo(() => {
    if (!data) return [];
    const r = rows(data, venue);
    return MAJORS.map((b) => r.find((x) => x.base === b)).filter(Boolean) as Row[];
  }, [data, venue]);
  return (
    <>
      <Tools>
        <Seg value={venue} options={['perp', 'spot']} onChange={setVenue} labels={{ perp: 'Perps', spot: 'Spot' }} />
        <Seg value={mode} options={['table', 'heat']} onChange={setMode} labels={{ table: 'Monitor', heat: 'Heat map' }} />
        <Badge kind="delayed" title="24h tickers polled every 15 s" />
        <span className="grow" />
        <span className="dim">click → link group 1</span>
      </Tools>
      {err && <div className="pad err">{err}</div>}
      {mode === 'heat' ? (
        <div className="grow" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(92px, 1fr))', gap: 3, padding: 4, alignContent: 'start', overflow: 'auto' }}>
          {list.map((r) => {
            const a = Math.min(1, Math.abs(r.chg) / 0.08);
            return (
              <div key={r.id} onClick={() => setLink(1, r.id)} style={{ cursor: 'pointer', borderRadius: 4, padding: '8px 6px', background: r.chg >= 0 ? `rgba(69,181,131,${0.1 + a * 0.55})` : `rgba(224,98,108,${0.1 + a * 0.55})`, minHeight: 30 + Math.log10(r.volUsd) * 4 }}>
                <div style={{ fontWeight: 600, color: 'var(--tx)' }}>{r.base}</div>
                <div className="mono">{fmtPct(r.chg)}</div>
                <div className="mono dim" style={{ fontSize: 10 }}>
                  {fmtUsd(r.volUsd, 1)}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="grow scroll">
          <table className="t">
            <thead>
              <tr>
                <th>Asset</th>
                <th>Last</th>
                <th>24h %</th>
                <th>High</th>
                <th>Low</th>
                <th>Range</th>
                <th>Vol 24h</th>
                {venue === 'perp' && <th>Funding</th>}
                {venue === 'perp' && <th>Ann.</th>}
              </tr>
            </thead>
            <tbody>
              {list.map((r) => (
                <tr key={r.id} onClick={() => setLink(1, r.id)} style={{ cursor: 'pointer' }}>
                  <td style={{ color: 'var(--tx)', fontWeight: 500 }}>{r.base}</td>
                  <td>{fmtNum(r.last, r.last < 1 ? 5 : r.last < 100 ? 3 : 2)}</td>
                  <td className={r.chg >= 0 ? 'buy-t' : 'sell-t'}>{fmtPct(r.chg)}</td>
                  <td className="dim">{fmtNum(r.high, r.high < 1 ? 5 : 2)}</td>
                  <td className="dim">{fmtNum(r.low, r.low < 1 ? 5 : 2)}</td>
                  <td>{fmtPct(r.range, 1, false)}</td>
                  <td>{fmtUsd(r.volUsd, 1)}</td>
                  {venue === 'perp' && <td className={(r.funding ?? 0) >= 0 ? 'buy-t' : 'sell-t'}>{r.funding !== undefined ? (r.funding * 100).toFixed(4) + '%' : ''}</td>}
                  {venue === 'perp' && <td className="dim">{r.funding !== undefined && r.fundH ? fmtPct(annualisedFunding(r.funding, r.fundH), 1) : ''}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

type SortKey = keyof Row;
export function ScreenerPanel({ p, update }: PanelProps) {
  const [venue, setVenue] = useSetting<'perp' | 'spot'>(p.settings, update, 'venue', 'perp');
  const [minVol, setMinVol] = useSetting(p.settings, update, 'minVol', 20e6);
  const [minChg, setMinChg] = useSetting(p.settings, update, 'minChg', -100);
  const [maxChg, setMaxChg] = useSetting(p.settings, update, 'maxChg', 100);
  const [fundAbs, setFundAbs] = useSetting(p.settings, update, 'fundAbs', 0);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<{ k: SortKey; d: number }>({ k: 'volUsd', d: -1 });
  const { data, err } = useAsync(getTickers, [], 15_000);
  const setLink = useWS((s) => s.setLink);
  const list = useMemo(() => {
    if (!data) return [];
    return rows(data, venue)
      .filter((r) => r.volUsd >= minVol && r.chg * 100 >= minChg && r.chg * 100 <= maxChg && (!fundAbs || Math.abs((r.funding ?? 0) * 100) >= fundAbs) && (!q || r.sym.includes(q.toUpperCase())))
      .sort((a, b) => (((a[sort.k] as number) ?? 0) - ((b[sort.k] as number) ?? 0)) * sort.d);
  }, [data, venue, minVol, minChg, maxChg, fundAbs, q, sort]);
  const H = ({ k, children }: { k: SortKey; children: string }) => (
    <th className="sortable" onClick={() => setSort({ k, d: sort.k === k ? -sort.d : -1 })}>
      {children}
      {sort.k === k ? (sort.d > 0 ? ' ▲' : ' ▼') : ''}
    </th>
  );
  return (
    <>
      <Tools>
        <Seg value={venue} options={['perp', 'spot']} onChange={setVenue} />
        <input placeholder="filter" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 80 }} />
        <label>
          vol≥$ <Num value={minVol} step={1e6} min={0} w={90} onChange={setMinVol} />
        </label>
        <label>
          chg% <Num value={minChg} w={50} onChange={setMinChg} />…<Num value={maxChg} w={50} onChange={setMaxChg} />
        </label>
        {venue === 'perp' && (
          <label title="|funding| ≥ (%)">
            |fund|≥ <Num value={fundAbs} step={0.005} min={0} w={60} onChange={setFundAbs} />%
          </label>
        )}
        <span className="grow" />
        <span className="dim mono">{list.length} matches</span>
      </Tools>
      {err && <div className="pad err">{err}</div>}
      <div className="grow scroll">
        <table className="t">
          <thead>
            <tr>
              <H k="sym">Symbol</H>
              <H k="last">Last</H>
              <H k="chg">24h %</H>
              <H k="range">Range</H>
              <H k="volUsd">Volume</H>
              <H k="trades">Trades</H>
              {venue === 'perp' && <H k="funding">Funding</H>}
            </tr>
          </thead>
          <tbody>
            {list.slice(0, 400).map((r) => (
              <tr key={r.id} onClick={() => setLink(1, r.id)} style={{ cursor: 'pointer' }}>
                <td style={{ color: 'var(--tx)' }}>{r.sym}</td>
                <td>{r.last < 1 ? r.last.toPrecision(5) : fmtNum(r.last, 2)}</td>
                <td className={r.chg >= 0 ? 'buy-t' : 'sell-t'}>{fmtPct(r.chg)}</td>
                <td>{fmtPct(r.range, 1, false)}</td>
                <td>{fmtUsd(r.volUsd, 1)}</td>
                <td className="dim">{fmtSize(r.trades, 1)}</td>
                {venue === 'perp' && <td className={(r.funding ?? 0) >= 0 ? 'buy-t' : 'sell-t'}>{r.funding !== undefined ? (r.funding * 100).toFixed(4) + '%' : ''}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ─────────────────────────────── NEWS ───────────────────────────────
export function NewsPanel({ p, update }: PanelProps) {
  const [q, setQ] = useState('');
  const [tag, setTag] = useSetting(p.settings, update, 'tag', '');
  const [feeds, setFeeds] = useSetting<string[]>(p.settings, update, 'feeds', FEEDS.map((f) => f.id));
  const { data, err, loading, reload } = useAsync(() => fetchNews(feeds), [feeds.join()], 120_000);
  const [sel, setSel] = useState<NewsItem | null>(null);
  const items = (data?.items ?? []).filter((i) => (!tag || i.tags.includes(tag)) && (!q || (i.title + ' ' + i.summary).toLowerCase().includes(q.toLowerCase())));
  const tags = ['BTC', 'ETH', 'SOL', 'ETF', 'REG', 'MACRO', 'DERIV', 'HACK', 'STABLE'];
  return (
    <>
      <Tools>
        <input placeholder="search headlines (NSE)" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 160 }} />
        <select value={tag} onChange={(e) => setTag(e.target.value)}>
          <option value="">all topics</option>
          {tags.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <Badge kind="delayed" title="Public RSS headlines via local proxy, polled every 2 min" />
        <span className="grow" />
        {FEEDS.map((f) => (
          <Check key={f.id} v={feeds.includes(f.id)} label={f.name.split(' ')[0]} set={(on) => setFeeds(on ? [...feeds, f.id] : feeds.filter((x) => x !== f.id))} />
        ))}
        <button onClick={reload} aria-label="Reload" title="Reload">
          <RotateCw />
        </button>
      </Tools>
      {err && <div className="pad err">{err}</div>}
      {data?.errors.length ? <div className="note" style={{ margin: 4 }}>Unavailable feeds: {data.errors.join('; ')}</div> : null}
      <div className="row grow" style={{ minHeight: 0, alignItems: 'stretch' }}>
        <div className="grow scroll">
          {loading && !data && <div className="pad dim">Loading news…</div>}
          {items.map((i) => (
            <div key={i.id} onClick={() => setSel(i)} style={{ padding: '6px 8px', borderBottom: '1px solid var(--line)', cursor: 'pointer', background: sel?.id === i.id ? 'var(--bg2)' : undefined }}>
              <div className="row" style={{ gap: 6 }}>
                <span className="mono dim" style={{ fontSize: 11 }}>
                  {fmtTime(i.ts).slice(0, 5)}
                </span>
                <span className="acc-t" style={{ fontSize: 11 }}>
                  {i.source}
                </span>
                {i.tags.map((t) => (
                  <span key={t} className="tag">
                    {t}
                  </span>
                ))}
              </div>
              <div style={{ color: 'var(--tx)', marginTop: 2 }}>{i.title}</div>
            </div>
          ))}
        </div>
        {sel && (
          <div className="card scroll" style={{ width: '42%', margin: 4 }}>
            <h4>
              {sel.source} · {new Date(sel.ts).toLocaleString()}
            </h4>
            <div style={{ color: 'var(--tx)', fontSize: 13, fontWeight: 500, marginBottom: 6 }}>{sel.title}</div>
            <div className="dim2" style={{ lineHeight: 1.5 }}>
              {sel.summary}
            </div>
            <div style={{ marginTop: 8 }}>
              <a href={sel.link} target="_blank" rel="noreferrer noopener">
                Open article ↗
              </a>
            </div>
          </div>
        )}
      </div>
    </>
  );
}

// ─────────────────────────────── DERIV ───────────────────────────────
export function DerivativesPanel({ p, update }: PanelProps) {
  const symbol = useSymbol(p);
  const ks = klineSymbol(symbol);
  const { v, symbol: sym } = parseId(ks.substituted ? ks.id.replace('BINANCE:', 'BINANCEF:') : symbol);
  const perpSym = sym;
  const base = perpSym.replace(/USDT$|USDC$|FDUSD$/, '');
  const [period, setPeriod] = useSetting(p.settings, update, 'period', '1h');
  const [view, setView] = useSetting<'charts' | 'xex' | 'liq'>(p.settings, update, 'view', 'charts');
  const charts = useAsync(
    async () => {
      const [fund, oi, ls, top, taker, basis] = await Promise.all([fundingHistory(perpSym, 200).catch(() => []), openInterestHist(perpSym, period, 200).catch(() => []), longShortRatio(perpSym, 'global', period, 200).catch(() => []), longShortRatio(perpSym, 'topPosition', period, 200).catch(() => []), takerRatio(perpSym, period, 200).catch(() => []), basisHist(perpSym, period, 200).catch(() => [])]);
      return { fund, oi, ls, top, taker, basis };
    },
    [perpSym, period],
    60_000,
  );
  const xex = useAsync(() => perpComparison(base), [base, view === 'xex'], 20_000);
  const canvas = useCanvas(() => poke());
  const poke = useRaf(() => draw(), () => false, 4);
  useEffect(() => poke(), [charts.data, view, poke]);
  function draw() {
    const ci = canvas.get();
    if (!ci || !charts.data || view !== 'charts') return;
    const { ctx, w, h } = ci;
    clear(ctx, w, h);
    const d = charts.data;
    const rows = 3,
      cols = 2;
    const cw = w / cols,
      rh = h / rows;
    const fmtT = (t: number) => fmtDate(t).slice(5);
    const box = (i: number) => ({ x: (i % cols) * cw, y: Math.floor(i / cols) * rh, w: cw - 4, h: rh - 4 });
    xyChart(ctx, box(0), [{ xs: d.fund.map((x) => x.t), ys: d.fund.map((x) => x.rate * 100), color: C.acc, bars: true }], { xFmt: fmtT, yFmt: (v) => v.toFixed(3) + '%', zeroLine: true, title: `Funding rate per settlement (${d.fund.length})` });
    xyChart(ctx, box(1), [{ xs: d.oi.map((x) => x.t), ys: d.oi.map((x) => x.oiUsd), color: C.info, fill: true }], { xFmt: fmtT, yFmt: (v) => fmtUsd(v, 1), title: `Open interest (USD, ${period})` });
    xyChart(ctx, box(2), [
      { xs: d.ls.map((x) => x.t), ys: d.ls.map((x) => x.ratio), color: C.acc2 },
      { xs: d.top.map((x) => x.t), ys: d.top.map((x) => x.ratio), color: C.vio },
    ], { xFmt: fmtT, yFmt: (v) => v.toFixed(2), yMarks: [{ y: 1, color: C.line }], title: 'Long/short ratio: all accounts (amber) · top traders by position (violet)' });
    xyChart(ctx, box(3), [{ xs: d.taker.map((x) => x.t), ys: d.taker.map((x) => x.ratio - 1), color: C.buy, bars: true }], { xFmt: fmtT, yFmt: (v) => (v + 1).toFixed(2), zeroLine: true, title: 'Taker buy/sell volume ratio (−1 offset)' });
    xyChart(ctx, box(4), [{ xs: d.basis.map((x) => x.t), ys: d.basis.map((x) => x.rate * 100), color: C.acc2, fill: true }], { xFmt: fmtT, yFmt: (v) => v.toFixed(3) + '%', zeroLine: true, title: 'Perp basis (futures − index) / index' });
    // annualised funding cumulative
    let cum = 0;
    xyChart(ctx, box(5), [{ xs: d.fund.map((x) => x.t), ys: d.fund.map((x) => (cum += x.rate * 100)), color: C.sell }], { xFmt: fmtT, yFmt: (v) => v.toFixed(2) + '%', title: 'Cumulative funding paid by longs (%)' });
  }
  return (
    <>
      <Tools>
        <SymbolPicker value={symbol} onChange={(id) => setPanelSymbol(p, id)} onlyPerp />
        <Seg value={view} options={['charts', 'xex', 'liq']} onChange={setView} labels={{ charts: 'Positioning', xex: 'Cross-exchange', liq: 'Liquidations' }} />
        {view === 'charts' && <Seg value={period} options={['5m', '15m', '1h', '4h', '1d']} onChange={setPeriod} />}
        <Badge kind="historical" title="Binance futures/data endpoints: last 30 days only" />
        {(v !== 'perp' || ks.substituted) && <span className="warn-t">showing Binance {perpSym} perpetual data (positioning history is Binance-only)</span>}
      </Tools>
      {view === 'charts' && (
        <div className="canvas-host">
          <canvas ref={canvas.ref} />
          {charts.err && <div className="overlay-msg err">{charts.err}</div>}
        </div>
      )}
      {view === 'xex' && (
        <div className="grow scroll pad">
          {xex.data?.errors.filter((e) => !/not listed|no inverse/.test(e)).map((e) => (
            <div key={e} className="note">
              {e}
            </div>
          ))}
          <table className="t">
            <thead>
              <tr>
                <th>Venue</th>
                <th>Mark</th>
                <th>Index</th>
                <th>Basis</th>
                <th>Funding</th>
                <th>Interval</th>
                <th>Funding ann.</th>
                <th>OI</th>
                <th>OI $</th>
                <th title="Share of the open interest of all venues listed">OI share</th>
                <th>Vol 24h</th>
              </tr>
            </thead>
            <tbody>
              {xex.data?.rows.map((r) => (
                <tr key={r.exchange}>
                  <td style={{ color: 'var(--tx)' }}>{r.exchange}</td>
                  <td>{fmtPx(r.mark)}</td>
                  <td className="dim">{fmtPx(r.index)}</td>
                  <td className={r.basis >= 0 ? 'buy-t' : 'sell-t'}>{fmtPct(r.basis, 3)}</td>
                  <td className={r.funding >= 0 ? 'buy-t' : 'sell-t'}>{(r.funding * 100).toFixed(4)}%</td>
                  <td>{r.intervalH > 0 ? `${r.intervalH}h` : '—'}</td>
                  <td>{fmtPct(annualisedFunding(r.funding, r.intervalH), 1)}</td>
                  <td>{fmtSize(r.oi)}</td>
                  <td>{fmtUsd(r.oiUsd, 1)}</td>
                  <td className="dim">{fmtPct(r.oiUsd / xex.data!.rows.reduce((a, x) => a + (x.oiUsd || 0), 0), 1, false)}</td>
                  <td>{fmtUsd(r.vol24hUsd, 1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {xex.data && (
            <div className="dim" style={{ marginTop: 6 }}>
              {(() => { const miss = xex.data.errors.filter((e) => /not listed|no inverse/.test(e)).map((e) => e.split(':')[0]); return miss.length ? `Not listed on ${miss.join(', ')}. ` : ''; })()}
              Aggregate OI {fmtUsd(xex.data.rows.reduce((s, r) => s + r.oiUsd, 0), 2)} · OI-weighted funding {(() => { const f = oiWeightedFunding8h(xex.data.rows); return Number.isFinite(f) ? (f * 100).toFixed(4) + '%' : '—'; })()} per 8h
            </div>
          )}
        </div>
      )}
      {view === 'liq' && <LiquidationFeed symbol={symbol} perpSym={perpSym} p={p} update={update} />}
    </>
  );
}

const liqStore: { list: (Liquidation & { venue?: string })[]; v: number; started: boolean } = { list: [], v: 0, started: false };
const LIQ_VENUES = ['Binance', 'OKX', 'Bitfinex'] as const;
function LiquidationFeed({ symbol, perpSym, p, update }: { symbol: string; perpSym: string } & PanelProps) {
  const [only, setOnly] = useSetting(p.settings, update, 'liqOnly', false);
  // Bybit publishes every liquidation of one instrument; Binance (a sample), OKX and Bitfinex all of theirs
  const bybit = only && symbol.startsWith('BYBIT:');
  const { s } = useSession(bybit ? symbol : null);
  useEffect(() => {
    if (!liqStore.started) {
      liqStore.started = true;
      allVenueLiquidations((l: VenueLiq) => {
        liqStore.list.push(l);
        if (liqStore.list.length > 3000) liqStore.list.splice(0, 1000);
        liqStore.v++;
      });
    }
  }, []);
  useVersion(() => liqStore.v + (s?.liqs.length ?? 0), 500);
  const [min, setMin] = useState(10_000);
  const src: (Liquidation & { venue?: string })[] = bybit ? (s?.liqs ?? []).map((l) => ({ ...l, symbol: s!.inst.symbol, venue: 'Bybit' })) : only ? liqStore.list.filter((l) => l.symbol === perpSym) : liqStore.list;
  const byVenue = (bybit ? ['Bybit'] : LIQ_VENUES).map((v) => ({ v, ...liquidationTotals(src.filter((l) => l.venue === v), Date.now() - 3600_000) }));
  const rows = src.filter((l) => l.price * l.size >= min).slice(-300).reverse();
  const { longs, shorts } = liquidationTotals(src, Date.now() - 3600_000);
  return (
    <div className="col grow" style={{ minHeight: 0 }}>
      <div className="ptools">
        <Badge kind="live" />
        <label>
          ≥$ <Num value={min} step={5000} min={0} w={80} onChange={setMin} />
        </label>
        <Check v={only} set={setOnly} label={`only ${bybit ? symbol.split(':')[1] + ' (Bybit)' : perpSym}`} title="Only the panel's instrument" />
        <span className="mono">
          since open (≤1h): <span className="sell-t">longs liq {fmtUsd(longs, 1)}</span> · <span className="buy-t">shorts liq {fmtUsd(shorts, 1)}</span>
        </span>
      </div>
      <div className="note" style={{ margin: 4 }}>
        {bybit ? 'Bybit liquidations of this instrument since it was opened.' : 'Binance, OKX and Bitfinex, every contract. Binance pushes at most one liquidation per symbol per second, so totals are a LOWER BOUND. Bybit: tick only and pick a BYBIT: instrument.'}
        <span className="mono" style={{ marginLeft: 8 }}>
          {byVenue.map((x) => (
            <span key={x.v} style={{ marginRight: 12 }}>
              {x.v.toLowerCase()} <span className="sell-t">{fmtUsd(x.longs, 1)}</span>/<span className="buy-t">{fmtUsd(x.shorts, 1)}</span>
            </span>
          ))}
        </span>
      </div>
      <div className="grow scroll">
        <table className="t">
          <thead>
            <tr>
              <th>Time</th>
              <th>Venue</th>
              <th>Symbol</th>
              <th>Liquidated</th>
              <th>Price</th>
              <th>Size</th>
              <th>Notional</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((l, i) => (
              <tr key={i}>
                <td className="dim">{fmtTime(l.ts)}</td>
                <td className="dim">{l.venue?.toLowerCase() ?? ''}</td>
                <td style={{ color: 'var(--tx)' }}>{l.symbol}</td>
                <td className={l.side === 'sell' ? 'sell-t' : 'buy-t'}>{l.side === 'sell' ? 'LONG' : 'SHORT'}</td>
                <td>{l.price}</td>
                <td>{l.size}</td>
                <td>{fmtUsd(l.price * l.size, 1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <div className="pad dim">Waiting for liquidations…</div>}
      </div>
    </div>
  );
}

// ─────────────────────────────── DES ───────────────────────────────
export function DescriptionPanel({ p }: PanelProps) {
  const symbol = useSymbol(p);
  const { data, err } = useAsync(() => getInstrument(symbol), [symbol]);
  const inst = data?.id === symbol ? data : null; // not the previous instrument while the new one loads
  const { s } = useSession(symbol);
  useVersion(() => (s ? Math.floor(s.version / 50) : 0), 1000);
  const last = s && s.store.length ? s.store.price[s.store.idx(s.store.length - 1)] : NaN;
  return (
    <>
      <Tools>
        <SymbolPicker value={symbol} onChange={(id) => setPanelSymbol(p, id)} />
      </Tools>
      {err && <div className="pad err">{err}</div>}
      {inst && (
        <div className="pad col">
          <div className="kv card">
            <span>Instrument</span>
            <span>{inst.id}</span>
            <span>Exchange</span>
            <span>{inst.exchange}</span>
            <span>Type</span>
            <span>{inst.type}</span>
            <span>Base / Quote</span>
            <span>
              {inst.base} / {inst.quote}
            </span>
            <span>Tick size</span>
            <span>{inst.tickSize}</span>
            <span>Lot size</span>
            <span>{inst.lotSize}</span>
            <span>Multiplier</span>
            <span>{inst.multiplier}</span>
            {inst.fundingIntervalH && (
              <>
                <span>Funding interval</span>
                <span>{inst.fundingIntervalH}h</span>
              </>
            )}
            <span>Last</span>
            <span>{isFinite(last) ? fmtPrice(last, inst.tickSize) : '—'}</span>
            {s?.mark && (
              <>
                <span>Mark / Index</span>
                <span>
                  {fmtPx(s.mark.mark)} / {fmtPx(s.mark.index)}
                </span>
                <span>Funding (next)</span>
                <span>
                  {(s.mark.funding * 100).toFixed(4)}% @ {fmtTime(s.mark.nextFunding)}
                </span>
              </>
            )}
            <span>Tick value</span>
            <span>{isFinite(last) ? `${+(inst.tickSize * inst.lotSize).toPrecision(3)} ${inst.quote} per lot` : '—'}</span>
          </div>
          <div className="card">
            <h4>Data streams</h4>
            {provenance
              .all()
              .filter((x) => x.key.startsWith(symbol))
              .map((x) => (
                <div key={x.key} className="row" style={{ gap: 6, marginBottom: 3 }}>
                  <Badge kind={x.kind} />
                  <span>{x.dataType}</span>
                  <span className="dim">{x.source}</span>
                </div>
              ))}
          </div>
        </div>
      )}
    </>
  );
}

void MONO;
