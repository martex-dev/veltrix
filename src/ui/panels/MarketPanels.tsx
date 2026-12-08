/** Bloomberg-style market screens: HP, SEAG, BTMM, EMI, FXC, MOV, ECO. */
import { useEffect, useMemo, useState } from 'react';
import type { PanelProps } from './registry';
import { useAsync, useCanvas, useRaf, useSetting } from '../hooks';
import { C, clear, xyChart } from '../canvas/draw';
import { getTickers, rows } from './TerminalPanels';
import { INTERVALS, klinesHistory, knownInstruments, loadInstruments } from '../../data/binance';
import { klineSymbol } from '../../data/instruments';
import { perpComparison } from '../../data/crossex';
import { ecoCalendar, exchangeVolumes, futuresCurve } from '../../data/markets';
import { ecoAlertCfg, setEcoAlertCfg, type EcoAlertCfg } from '../../alerts/eco';
import { optionChain } from '../../data/deribit';
import { annualisedFunding } from '../../engines/derivStats';
import { byClock, contributions, crossRates, monthlyReturns, yearPath, type Stat } from '../../engines/seasonality';
import { candlesCsv } from '../../quant/csv';
import { fmtDateTime, fmtNum, fmtPct, fmtPx, fmtSize, fmtUsd } from '../../core/format';
import { Badge, Check, Num, Seg, SymbolPicker } from '../components/common';
import { setPanelSymbol, useSymbol, useWS } from '../../workspace/store';

const L = { textAlign: 'left' } as const;
const DAY = 86_400_000;

function save(name: string, text: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const heat = (v: number, full: number) =>
  isFinite(v) ? (v >= 0 ? `rgba(47,214,160,${0.06 + 0.5 * Math.min(1, v / full)})` : `rgba(255,84,112,${0.06 + 0.5 * Math.min(1, -v / full)})`) : undefined;
const sideCls = (v: number) => (v > 0 ? 'buy-t' : v < 0 ? 'sell-t' : 'dim');
const baseOf = (id: string) =>
  id
    .split(':')
    .pop()!
    .replace(/^1000(?=[A-Z])/, '')
    .replace(/(-?USDT?|-?USDC|FDUSD)(-SWAP)?$/, '');

// ───────── HP ─────────
export function HistPricePanel({ p, update }: PanelProps) {
  const symbol = useSymbol(p);
  const id = klineSymbol(symbol).id;
  const [tf, setTf] = useSetting(p.settings, update, 'tf', '1d');
  const [n, setN] = useSetting(p.settings, update, 'n', 365);
  const { data, err, loading } = useAsync(async () => ({ id, tf, c: await klinesHistory(id, tf, Math.max(10, Math.min(5000, n))) }), [id, tf, n], 60_000);
  const c = data && data.id === id && data.tf === tf ? data.c : [];
  const hi = c.reduce((a, x) => (x.h > a.h ? x : a), c[0]);
  const lo = c.reduce((a, x) => (x.l < a.l ? x : a), c[0]);
  return (
    <>
      <div className="ptools">
        <SymbolPicker value={symbol} onChange={(x) => setPanelSymbol(p, x)} />
        <Badge kind="historical" />
        {id !== symbol && <span className="warn-t">prices: {id}</span>}
        <select value={tf} aria-label="Bar size" onChange={(e) => setTf(e.target.value)}>
          {INTERVALS.map((i) => (
            <option key={i}>{i}</option>
          ))}
        </select>
        <label>
          bars <Num value={n} min={10} max={5000} step={100} onChange={(v) => setN(Math.round(v))} />
        </label>
        <span className="grow" />
        {c.length > 1 && (
          <span className="dim mono">
            high {fmtPx(hi.h)} · low {fmtPx(lo.l)} · {fmtPct(c[c.length - 1].c / c[0].o - 1)}
          </span>
        )}
        <button disabled={!c.length} onClick={() => save(`${id.replace(':', '-')}-${tf}.csv`, candlesCsv(c))}>
          CSV
        </button>
      </div>
      {err && <div className="pad err">{err}</div>}
      <div className="grow scroll">
        <table className="t">
          <thead>
            <tr>
              <th style={L}>Bar (local time)</th>
              <th>Open</th>
              <th>High</th>
              <th>Low</th>
              <th>Close</th>
              <th>Change</th>
              <th>Range</th>
              <th>Volume</th>
              <th title="Taker buys − taker sells">Delta</th>
            </tr>
          </thead>
          <tbody>
            {[...c]
              .reverse()
              .slice(0, 1000)
              .map((x, k) => {
                const prev = c[c.length - 2 - k];
                const ch = prev ? x.c / prev.c - 1 : NaN;
                const delta = x.vb !== undefined ? 2 * x.vb - x.v : NaN;
                return (
                  <tr key={x.t}>
                    <td style={L}>
                      {fmtDateTime(x.t)}
                      {k === 0 ? ' (forming)' : ''}
                    </td>
                    <td>{fmtPx(x.o)}</td>
                    <td>{fmtPx(x.h)}</td>
                    <td>{fmtPx(x.l)}</td>
                    <td style={{ color: '#fff' }}>{fmtPx(x.c)}</td>
                    <td className={sideCls(ch)}>{isFinite(ch) ? fmtPct(ch) : ''}</td>
                    <td>{fmtPct(x.h / x.l - 1, 2, false)}</td>
                    <td>{fmtSize(x.v)}</td>
                    <td className={sideCls(delta)}>{isFinite(delta) ? fmtSize(delta) : ''}</td>
                  </tr>
                );
              })}
          </tbody>
        </table>
        {loading && !c.length && <div className="pad dim">Loading…</div>}
        {c.length > 1000 && <div className="pad dim">The newest 1000 of {c.length} bars; the CSV has all.</div>}
      </div>
    </>
  );
}

// ───────── SEAG ─────────
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export function SeasonalityPanel({ p, update }: PanelProps) {
  const symbol = useSymbol(p);
  const base = baseOf(symbol);
  const [view, setView] = useSetting<'month' | 'path' | 'weekday' | 'hour'>(p.settings, update, 'view', 'month');
  const tf = view === 'hour' ? '1h' : '1d';
  // spot has the longest history; fall back to the perpetual where there is no spot market
  const { data, err, loading } = useAsync(async () => {
    const spot = knownInstruments('spot') ?? (await loadInstruments('spot'));
    const id = spot.some((i) => i.symbol === base + 'USDT') ? `BINANCE:${base}USDT` : klineSymbol(symbol).id;
    return { base, tf, id, c: await klinesHistory(id, tf, tf === '1h' ? 8760 : 5000) };
  }, [base, tf]);
  const d = data && data.base === base && data.tf === tf ? data : null;
  const months = useMemo(() => (d && view === 'month' ? monthlyReturns(d.c) : null), [d, view]);
  const clock: Stat[] = useMemo(() => (d && (view === 'hour' || view === 'weekday') ? byClock(d.c, view) : []), [d, view]);
  const path = useMemo(() => (d && view === 'path' ? yearPath(d.c) : null), [d, view]);
  const canvas = useCanvas(() => poke());
  const poke = useRaf(
    () => {
      const ci = canvas.get();
      if (!ci) return;
      const { ctx, w, h } = ci;
      clear(ctx, w, h);
      if (path) {
        const xs = Array.from({ length: 365 }, (_, i) => i);
        const yr = new Date().getUTCFullYear();
        xyChart(
          ctx,
          { x: 4, y: 4, w: w - 8, h: h - 8 },
          [
            { xs, ys: path.avg.map((v) => v * 100), color: C.info, width: 1.6 },
            { xs, ys: path.proj.map((v) => v * 100), color: C.acc2, dash: [4, 4] },
            { xs, ys: path.cur.map((v) => v * 100), color: C.acc, width: 1.8 },
          ],
          {
            xFmt: (v) => new Date(Date.UTC(2025, 0, 1 + Math.round(v))).toISOString().slice(5, 10),
            yFmt: (v) => v.toFixed(0) + '%',
            zeroLine: true,
            title: `${base}: average of ${path.years.length} years (blue) · ${yr} (green) · ${yr} continued along the average (amber) — history, not a forecast`,
          },
        );
      } else if (clock.length) {
        xyChart(ctx, { x: 4, y: 4, w: w - 8, h: h * 0.58 }, [{ xs: clock.map((_, i) => i), ys: clock.map((v) => v.mean * 100), color: C.acc, bars: true }], {
          xFmt: (v) => (view === 'hour' ? `${Math.round(v)}:00` : (WD[Math.round(v)] ?? '')),
          yFmt: (v) => v.toFixed(3) + '%',
          zeroLine: true,
          title: `${base}: average return by ${view === 'hour' ? 'hour of day (UTC), last year' : 'day of the week (UTC)'}`,
        });
      }
    },
    () => false,
    4,
  );
  useEffect(() => poke(), [path, clock, poke]);
  return (
    <>
      <div className="ptools">
        <SymbolPicker value={symbol} onChange={(x) => setPanelSymbol(p, x)} />
        <Badge kind="historical" />
        <Seg value={view} options={['month', 'path', 'weekday', 'hour']} onChange={setView} labels={{ month: 'Monthly', path: 'Year path', weekday: 'Weekday', hour: 'Hour' }} />
        <span className="grow" />
        {d && (
          <span className="dim mono">
            {d.id.replace(':', ' ')} · {d.c.length} bars since {d.c.length ? new Date(d.c[0].t).toISOString().slice(0, 10) : '—'}
          </span>
        )}
      </div>
      {err && <div className="pad err">{err}</div>}
      {view === 'month' ? (
        <div className="grow scroll">
          {loading && !months && <div className="pad dim">Loading…</div>}
          {months && (
            <table className="t">
              <thead>
                <tr>
                  <th>Year</th>
                  {MON.map((m) => (
                    <th key={m}>{m}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[...months.rows].reverse().map((r) => (
                  <tr key={r.year}>
                    <td style={{ color: '#fff' }}>{r.year}</td>
                    {r.m.map((v, i) => {
                      const run = `${r.year}-${i}` === months.running;
                      return (
                        <td key={i} style={{ background: heat(v, 0.3) }} title={run ? 'month in progress' : undefined}>
                          {isFinite(v) ? fmtPct(v, 1) + (run ? '*' : '') : ''}
                        </td>
                      );
                    })}
                  </tr>
                ))}
                {(
                  [
                    ['Mean', (s: Stat) => fmtPct(s.mean, 1), (s: Stat) => sideCls(s.mean)],
                    ['Median', (s: Stat) => fmtPct(s.median, 1), (s: Stat) => sideCls(s.median)],
                    ['Up', (s: Stat) => `${Math.round(s.hit * s.n)}/${s.n}`, () => ''],
                    ['t-stat', (s: Stat) => (isFinite(s.t) ? s.t.toFixed(1) : '—'), () => ''],
                  ] as [string, (s: Stat) => string, (s: Stat) => string][]
                ).map(([lab, f, cls]) => (
                  <tr key={lab}>
                    <td className="acc-t">{lab}</td>
                    {months.stats.map((s, i) => (
                      <td key={i} className={cls(s)}>
                        {s.n ? f(s) : ''}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="pad dim" style={{ fontSize: 10.5 }}>
            * month in progress, not in the averages. A handful of years is a small sample: below |t| ≈ 2 an average cannot be told from chance.
          </div>
        </div>
      ) : (
        <div className="canvas-host" style={{ position: 'relative' }}>
          <canvas ref={canvas.ref} role="img" aria-label="Seasonality chart" />
          {loading && !d && <div className="overlay-msg">Loading history…</div>}
          {clock.length > 0 && (
            <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: '38%', overflow: 'auto' }}>
              <table className="t">
                <thead>
                  <tr>
                    <th>{view === 'hour' ? 'UTC hour' : 'Day'}</th>
                    <th>Mean</th>
                    <th>Median</th>
                    <th>Up</th>
                    <th>t-stat</th>
                    <th>n</th>
                  </tr>
                </thead>
                <tbody>
                  {clock.map((s, i) => (
                    <tr key={i}>
                      <td>{view === 'hour' ? `${i}:00` : WD[i]}</td>
                      <td className={sideCls(s.mean)}>{fmtPct(s.mean, 3)}</td>
                      <td>{fmtPct(s.median, 3)}</td>
                      <td>{fmtPct(s.hit, 0, false)}</td>
                      <td style={{ color: Math.abs(s.t) >= 2 ? '#fff' : undefined }}>{isFinite(s.t) ? s.t.toFixed(1) : '—'}</td>
                      <td className="dim">{s.n}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </>
  );
}

// ───────── BTMM ─────────
const FUND_BASES = ['BTC', 'ETH', 'SOL', 'XRP', 'BNB', 'DOGE'];
const FUND_EX = ['Binance', 'Bybit', 'OKX'];
export function RatesPanel({ p, update }: PanelProps) {
  const [cur, setCur] = useSetting<'BTC' | 'ETH'>(p.settings, update, 'cur', 'BTC');
  const curve = useAsync(async () => ({ cur, c: await futuresCurve(cur) }), [cur], 30_000);
  const fund = useAsync(
    async () => {
      const r = await Promise.allSettled(FUND_BASES.map((b) => perpComparison(b)));
      return FUND_BASES.map((b, i) => {
        const x = r[i];
        return { b, rows: x.status === 'fulfilled' ? x.value.rows : [] };
      });
    },
    [],
    60_000,
  );
  const c = useMemo(() => (curve.data?.cur === cur ? curve.data.c : []), [curve.data, cur]);
  const canvas = useCanvas(() => poke());
  const poke = useRaf(
    () => {
      const ci = canvas.get();
      if (!ci) return;
      clear(ci.ctx, ci.w, ci.h);
      if (c.length)
        xyChart(
          ci.ctx,
          { x: 4, y: 4, w: ci.w - 8, h: ci.h - 8 },
          [{ xs: c.map((x) => (x.expiry - Date.now()) / DAY), ys: c.map((x) => x.ann * 100), color: C.acc, width: 2 }],
          { xFmt: (v) => `${v.toFixed(0)}d`, yFmt: (v) => v.toFixed(1) + '%', zeroLine: true, title: `${cur} futures: annualised basis by days to expiry (Deribit)` },
        );
    },
    () => false,
    4,
  );
  useEffect(() => poke(), [c, poke]);
  return (
    <>
      <div className="ptools">
        <Seg value={cur} options={['BTC', 'ETH']} onChange={setCur} />
        <Badge kind="delayed" title="Polled: futures 30 s, funding 60 s" />
        <span className="dim">dated-futures curve and perpetual funding, annualised (simple)</span>
      </div>
      {(curve.err || fund.err) && <div className="pad err">{curve.err || fund.err}</div>}
      <div className="canvas-host" style={{ flex: '0 0 34%' }}>
        <canvas ref={canvas.ref} role="img" aria-label="Futures basis curve; the values are in the table below" />
      </div>
      <div className="grow scroll">
        <table className="t">
          <thead>
            <tr>
              <th style={L}>Future</th>
              <th>Days</th>
              <th>Mark</th>
              <th>Index</th>
              <th>Basis</th>
              <th>Annualised</th>
              <th>Open interest</th>
              <th>Volume 24h</th>
            </tr>
          </thead>
          <tbody>
            {c.map((x) => (
              <tr key={x.name}>
                <td style={{ ...L, color: '#fff' }}>{x.name}</td>
                <td>{((x.expiry - Date.now()) / DAY).toFixed(1)}</td>
                <td>{fmtPx(x.mark)}</td>
                <td>{fmtPx(x.index)}</td>
                <td className={sideCls(x.basis)}>{fmtPct(x.basis)}</td>
                <td className={sideCls(x.ann)}>{fmtPct(x.ann, 1)}</td>
                <td>{fmtUsd(x.oiUsd, 1)}</td>
                <td>{fmtUsd(x.volUsd, 1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <table className="t" style={{ marginTop: 8 }}>
          <thead>
            <tr>
              <th style={L}>Perpetual funding</th>
              {FUND_EX.map((e) => (
                <th key={e}>{e} / yr</th>
              ))}
              <th title="Highest minus lowest annualised rate">Spread</th>
            </tr>
          </thead>
          <tbody>
            {(fund.data ?? []).map(({ b, rows: r }) => {
              const a = FUND_EX.map((e) => {
                const x = r.find((q) => q.exchange === e);
                return x ? annualisedFunding(x.funding, x.intervalH) : NaN;
              });
              const f = a.filter((v) => isFinite(v));
              return (
                <tr key={b}>
                  <td style={{ ...L, color: '#fff' }}>{b}</td>
                  {a.map((v, i) => (
                    <td key={i} className={sideCls(v)}>
                      {isFinite(v) ? fmtPct(v, 1) : '—'}
                    </td>
                  ))}
                  <td>{f.length > 1 ? fmtPct(Math.max(...f) - Math.min(...f), 1, false) : ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ───────── EMI ─────────
export function ExchangeVolumePanel({ p }: PanelProps) {
  const symbol = useSymbol(p);
  const base = baseOf(symbol);
  const { data, err, loading } = useAsync(async () => ({ base, ...(await exchangeVolumes(base)) }), [base], 30_000);
  const d = data?.base === base ? data : null;
  const tot = d?.rows.reduce((a, r) => a + r.volUsd, 0) ?? 0;
  const spot = d?.rows.filter((r) => r.type === 'spot').reduce((a, r) => a + r.volUsd, 0) ?? 0;
  const mid = d && d.rows.length ? d.rows.map((r) => r.last).sort((a, b) => a - b)[d.rows.length >> 1] : NaN;
  return (
    <>
      <div className="ptools">
        <SymbolPicker value={symbol} onChange={(x) => setPanelSymbol(p, x)} />
        <Badge kind="delayed" title="24 h tickers polled every 30 s" />
        <b>{base}</b>
        <span className="grow" />
        {d && (
          <span className="mono">
            {fmtUsd(tot, 2)} in 24 h · spot {fmtPct(tot ? spot / tot : 0, 0, false)}
          </span>
        )}
      </div>
      {err && <div className="pad err">{err}</div>}
      <div className="grow scroll">
        {loading && !d && <div className="pad dim">Loading…</div>}
        <table className="t">
          <thead>
            <tr>
              <th style={L}>Exchange</th>
              <th>Market</th>
              <th>Type</th>
              <th>Last</th>
              <th title="Against the median price of the listed markets">vs median</th>
              <th>Volume 24h</th>
              <th>Share</th>
              <th aria-label="Share bar" />
            </tr>
          </thead>
          <tbody>
            {d?.rows.map((r) => (
              <tr key={r.exchange + r.type + r.market}>
                <td style={{ ...L, color: '#fff' }}>{r.exchange}</td>
                <td className="dim">{r.market}</td>
                <td>{r.type}</td>
                <td>{fmtPx(r.last)}</td>
                <td className={sideCls(r.last / mid - 1)}>{fmtPct(r.last / mid - 1, 3)}</td>
                <td>{fmtUsd(r.volUsd, 2)}</td>
                <td>{fmtPct(tot ? r.volUsd / tot : 0, 1, false)}</td>
                <td style={{ width: '22%' }}>
                  <div style={{ height: 8, width: `${(100 * r.volUsd) / (d.rows[0].volUsd || 1)}%`, background: r.type === 'spot' ? C.acc2 : C.acc }} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {d && d.missing.length > 0 && <div className="pad dim">Not listed or not reachable: {d.missing.join(', ')}. Volumes are as each exchange reports them.</div>}
      </div>
    </>
  );
}

// ───────── FXC ─────────
export function CrossRatePanel({ p, update }: PanelProps) {
  const [list, setList] = useSetting(p.settings, update, 'list', 'BTC ETH SOL BNB XRP USDT EUR');
  const [mode, setMode] = useSetting<'rate' | 'chg'>(p.settings, update, 'mode', 'rate');
  const { data, err } = useAsync(getTickers, [], 15_000);
  const coins = [...new Set(list.toUpperCase().split(/[\s,]+/).filter(Boolean))].slice(0, 14);
  const { px, chg } = useMemo(() => {
    const r = data ? rows(data, 'spot') : [];
    const px = new Map(r.map((x) => [x.base, x.last] as [string, number]));
    const chg = new Map(r.map((x) => [x.base, x.chg] as [string, number]));
    px.set('USDT', 1);
    chg.set('USDT', 0);
    return { px, chg };
  }, [data]);
  const m = crossRates(px, coins);
  const bad = data ? coins.filter((x) => !px.has(x)) : [];
  return (
    <>
      <div className="ptools">
        <Badge kind="delayed" title="Binance spot tickers, polled every 15 s" />
        <input value={list} onChange={(e) => setList(e.target.value)} style={{ width: 260 }} aria-label="Assets" />
        <Seg value={mode} options={['rate', 'chg']} onChange={setMode} labels={{ rate: 'Rate', chg: '24 h change' }} />
        <span className="dim">one unit of the row in the column</span>
        {bad.length > 0 && <span className="warn-t">no USDT market: {bad.join(', ')}</span>}
      </div>
      {err && <div className="pad err">{err}</div>}
      <div className="grow scroll">
        <table className="t">
          <thead>
            <tr>
              <th />
              {coins.map((c) => (
                <th key={c}>{c}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {coins.map((r, i) => (
              <tr key={r}>
                <td style={{ color: '#fff' }}>{r}</td>
                {coins.map((c, j) => {
                  const x = (1 + (chg.get(r) ?? NaN)) / (1 + (chg.get(c) ?? NaN)) - 1;
                  const v = m[i][j];
                  return (
                    <td key={c} style={{ background: i === j ? 'var(--bg2)' : mode === 'chg' ? heat(x, 0.08) : undefined }}>
                      {i === j || !isFinite(v) ? '' : mode === 'rate' ? (v >= 1000 ? fmtNum(v, 2) : String(+v.toPrecision(6))) : fmtPct(x)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ───────── MOV ─────────
const STABLE = /^(USDC|FDUSD|TUSD|USD1|USDE|DAI|EUR|XUSD|BFUSD|RLUSD|PYUSD)$/;
export function MoversPanel({ p, update }: PanelProps) {
  const [venue, setVenue] = useSetting<'perp' | 'spot'>(p.settings, update, 'venue', 'perp');
  const [n, setN] = useSetting(p.settings, update, 'n', 100);
  const { data, err } = useAsync(getTickers, [], 15_000);
  const setLink = useWS((s) => s.setLink);
  const m = useMemo(() => {
    if (!data) return null;
    const top = rows(data, venue)
      .filter((r) => !STABLE.test(r.base))
      .sort((a, b) => b.volUsd - a.volUsd)
      .slice(0, n);
    return contributions(top.map((r) => ({ ...r, sym: r.base })));
  }, [data, venue, n]);
  const max = m ? Math.max(1e-9, ...m.rows.map((r) => Math.abs(r.contrib))) : 1;
  return (
    <>
      <div className="ptools">
        <Seg value={venue} options={['perp', 'spot']} onChange={setVenue} />
        <label>
          top <Num value={n} min={10} max={400} step={10} onChange={(v) => setN(Math.round(v))} w={54} />
        </label>
        <Badge kind="calculated" title="Weights are shares of 24 h traded value, not market capitalisation (which no exchange publishes)" />
        <span className="grow" />
        {m && (
          <span className="mono">
            volume-weighted move <b className={sideCls(m.total)}>{fmtPct(m.total)}</b> · {m.adv} up, {m.dec} down
          </span>
        )}
      </div>
      {err && <div className="pad err">{err}</div>}
      <div className="grow scroll">
        <table className="t">
          <thead>
            <tr>
              <th style={L}>Asset</th>
              <th>24h %</th>
              <th title="Share of the traded value">Weight</th>
              <th>Contribution</th>
              <th aria-label="Contribution bar" />
            </tr>
          </thead>
          <tbody>
            {m?.rows.slice(0, 60).map((r) => (
              <tr key={r.id} style={{ cursor: 'pointer' }} title="Show on link group 1" onClick={() => setLink(1, r.id)}>
                <td style={{ ...L, color: '#fff' }}>{r.sym}</td>
                <td className={sideCls(r.chg)}>{fmtPct(r.chg)}</td>
                <td>{fmtPct(r.weight, 1, false)}</td>
                <td className={sideCls(r.contrib)}>{fmtPct(r.contrib, 3)}</td>
                <td style={{ width: '35%' }}>
                  <div
                    style={{
                      height: 8,
                      marginLeft: r.contrib < 0 ? `${50 - (50 * -r.contrib) / max}%` : '50%',
                      width: `${(50 * Math.abs(r.contrib)) / max}%`,
                      background: r.contrib > 0 ? 'var(--buy)' : 'var(--sell)',
                    }}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ───────── ECO ─────────
const IMPACTS = ['High', 'Medium', 'Low', 'Holiday'];
export function CalendarPanel({ p, update }: PanelProps) {
  const [view, setView] = useSetting<'eco' | 'exp'>(p.settings, update, 'view', 'eco');
  const [impact, setImpact] = useSetting<string[]>(p.settings, update, 'impact', ['High', 'Medium']);
  const [usdOnly, setUsdOnly] = useSetting(p.settings, update, 'usd', true);
  const [cur, setCur] = useSetting<'BTC' | 'ETH'>(p.settings, update, 'cur', 'BTC');
  const [remind, setRemind] = useState(ecoAlertCfg);
  const saveRemind = (x: Partial<EcoAlertCfg>) => {
    setEcoAlertCfg(x);
    setRemind(ecoAlertCfg());
  };
  const eco = useAsync(ecoCalendar, [], 3_600_000);
  const exp = useAsync(
    async () => {
      if (view !== 'exp') return null;
      const g = new Map<number, { c: number; p: number; usd: number }>();
      for (const o of await optionChain(cur)) {
        const x = g.get(o.expiry) ?? { c: 0, p: 0, usd: 0 };
        x[o.type === 'C' ? 'c' : 'p'] += o.oi;
        x.usd += o.oi * o.underlying;
        g.set(o.expiry, x);
      }
      return { cur, rows: [...g].sort((a, b) => a[0] - b[0]) };
    },
    [view, cur],
    300_000,
  );
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  const left = (t: number) => {
    const m = Math.round((t - now) / 60_000);
    return m < 0 ? 'past' : m < 60 ? `${m} min` : m < 2880 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.floor(m / 1440)} days`;
  };
  const ev = (eco.data?.events ?? []).filter((e) => (!usdOnly || e.country === 'USD') && impact.includes(IMPACTS.includes(e.impact) ? e.impact : 'Low'));
  const next = ev.find((e) => e.ts > now);
  const stamp: Intl.DateTimeFormatOptions = { weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' };
  return (
    <>
      <div className="ptools">
        <Seg value={view} options={['eco', 'exp']} onChange={setView} labels={{ eco: 'Economic releases', exp: 'Option expiries' }} />
        {view === 'eco' ? (
          <>
            {IMPACTS.map((k) => (
              <Check key={k} v={impact.includes(k)} set={(on) => setImpact(on ? [...impact, k] : impact.filter((x) => x !== k))} label={k} />
            ))}
            <Check v={usdOnly} set={setUsdOnly} label="US only" />
            <span className="sep" />
            <span title="Reminders 5 minutes before, 1 minute before and at the release, in every workspace. They cover what the boxes on the left show at the moment you switch them on.">
              <Check
                v={remind.on}
                set={(on) => saveRemind({ on, impact: impact.filter((x) => x !== 'Holiday'), usdOnly })}
                label={remind.on ? `remind me (${remind.impact.join(', ').toLowerCase()}${remind.usdOnly ? ', US' : ''})` : 'remind me'}
              />
            </span>
            {remind.on && <Check v={remind.voice} set={(voice) => saveRemind({ voice })} label="voice" />}
          </>
        ) : (
          <Seg value={cur} options={['BTC', 'ETH']} onChange={setCur} />
        )}
        <Badge
          kind="delayed"
          title={view === 'eco' ? "Forex Factory's public weekly export, fetched at most hourly. Schedule, forecast and previous value; actual results are not in the export." : 'Deribit option chain'}
        />
        <span className="grow" />
        {view === 'eco' && next && (
          <span className="mono">
            next: {next.title} in {left(next.ts)}
          </span>
        )}
      </div>
      <div className="grow scroll">
        {view === 'eco' ? (
          <>
            {eco.err && <div className="pad err">{eco.err}</div>}
            <table className="t">
              <thead>
                <tr>
                  <th style={L}>Local time</th>
                  <th>In</th>
                  <th>Area</th>
                  <th>Impact</th>
                  <th style={L}>Release</th>
                  <th>Forecast</th>
                  <th>Previous</th>
                </tr>
              </thead>
              <tbody>
                {ev.map((e, i) => (
                  <tr key={i} style={{ opacity: e.ts < now ? 0.5 : 1, background: e === next ? 'var(--bg2)' : undefined }}>
                    <td style={L}>{new Date(e.ts).toLocaleString([], stamp)}</td>
                    <td className="dim">{left(e.ts)}</td>
                    <td>{e.country}</td>
                    <td className={e.impact === 'High' ? 'sell-t' : e.impact === 'Medium' ? 'warn-t' : 'dim'}>{e.impact}</td>
                    <td style={{ ...L, color: '#fff' }}>{e.title}</td>
                    <td>{e.forecast}</td>
                    <td className="dim">{e.previous}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {eco.data && !ev.length && <div className="pad dim">Nothing matches this week.</div>}
            {eco.data && (
              <div className="pad dim" style={{ fontSize: 10.5 }}>
                Current week only · source: Forex Factory weekly export · fetched {new Date(eco.data.at).toLocaleTimeString()}
              </div>
            )}
          </>
        ) : (
          <>
            {exp.err && <div className="pad err">{exp.err}</div>}
            <table className="t">
              <thead>
                <tr>
                  <th style={L}>Expiry (local)</th>
                  <th>In</th>
                  <th>Calls</th>
                  <th>Puts</th>
                  <th>Put / call</th>
                  <th>Notional</th>
                </tr>
              </thead>
              <tbody>
                {(exp.data?.cur === cur ? exp.data.rows : []).map(([t, x]) => (
                  <tr key={t}>
                    <td style={{ ...L, color: '#fff' }}>{new Date(t).toLocaleString([], { ...stamp, year: '2-digit' })}</td>
                    <td>{left(t)}</td>
                    <td>{fmtSize(x.c)}</td>
                    <td>{fmtSize(x.p)}</td>
                    <td>{x.c > 0 ? (x.p / x.c).toFixed(2) : '—'}</td>
                    <td>{fmtUsd(x.usd, 2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </div>
    </>
  );
}
