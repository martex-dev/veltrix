import { Play } from 'lucide-react';
/**
 * PORT — portfolio-level (multi-asset) bar backtest: one strategy, several assets,
 * capital sleeves with weights, optional rebalancing, correlation of sleeve returns.
 */
import { useEffect, useState } from 'react';
import type { PanelProps } from './registry';
import { useCanvas, useRaf, useSetting } from '../hooks';
import { C, SERIES_COLORS, clear, xyChart } from '../canvas/draw';
import { INTERVALS, INTERVAL_MS, klinesHistory } from '../../data/binance';
import { STRATEGIES } from '../../quant/strategies';
import { portfolioBacktest, optimisePortfolio, type PortfolioResult, type PortfolioOptRow } from '../../quant/portfolio';
import { sweepAxis } from '../../quant/tickBacktest';
import type { Candle } from '../../core/types';
import { fmtDate, fmtPct, fmtUsd } from '../../core/format';
import { Badge, Num, Tools } from '../components/common';

const PPY: Record<string, number> = Object.fromEntries(Object.entries(INTERVAL_MS).map(([k, v]) => [k, (365 * 86400_000) / v]));

export default function PortfolioPanel({ p, update }: PanelProps) {
  const st = p.settings;
  const [assets, setAssets] = useSetting(st, update, 'assets', 'BTC:2, ETH:1, SOL:1');
  const [market, setMarket] = useSetting<'perp' | 'spot'>(st, update, 'market', 'perp');
  const [interval, setInterval_] = useSetting(st, update, 'interval', '4h');
  const [bars, setBars] = useSetting(st, update, 'bars', 1500);
  const [strat, setStrat] = useSetting(st, update, 'strat', 'ma-cross');
  const [rebDays, setRebDays] = useSetting(st, update, 'rebDays', 0);
  const [fee, setFee] = useSetting(st, update, 'fee', 5);
  const [params, setParams] = useSetting<Record<string, number>>(st, update, 'params', {});
  const [res, setRes] = useState<PortfolioResult | null>(null);
  const [opt, setOpt] = useState<PortfolioOptRow[] | null>(null);
  const def = STRATEGIES[strat]?.() ?? STRATEGIES['ma-cross']();
  const P = { ...def.params, ...params };
  const [busy, setBusy] = useState('');

  const parse = () =>
    assets
      .split(/[,\s]+/)
      .filter(Boolean)
      .map((x) => {
        const [b, w] = x.split(':');
        return { base: b.toUpperCase().replace(/USDT$/, ''), weight: w ? Math.max(0, +w) || 1 : 1 };
      });

  const cfgNow = () => ({ periodsPerYear: PPY[interval] ?? 365, feeTakerBps: fee, constantFundingRate: market === 'perp' ? 0.0001 : 0 });
  const loadLegs = async () => {
    const list = parse();
    if (list.length < 2) throw new Error('enter at least two assets, e.g. BTC:2, ETH:1');
    setBusy(`loading ${list.length} × ${bars} ${interval} bars…`);
    const pre = market === 'perp' ? 'BINANCEF' : 'BINANCE';
    const series: Candle[][] = await Promise.all(list.map((a) => klinesHistory(`${pre}:${a.base}USDT`, interval, bars).catch((e) => Promise.reject(new Error(`${a.base}: ${e.message ?? e}`)))));
    return list.map((a, i) => ({ id: a.base, candles: series[i], weight: a.weight }));
  };
  const run = async (override?: Record<string, number>) => {
    try {
      const legs = await loadLegs();
      setBusy('backtesting…');
      await new Promise((r) => setTimeout(r, 0));
      const r = portfolioBacktest(legs, () => STRATEGIES[strat](), cfgNow(), override ?? P, rebDays > 0 ? rebDays * 86_400_000 : 0);
      setRes(r);
      setBusy('');
    } catch (e: any) {
      setBusy('error: ' + (e?.message ?? e));
    }
  };
  /** grid over the first two parameters (5 values each around the current ones), ranked by portfolio Sharpe */
  const optimise = async () => {
    try {
      const legs = await loadLegs();
      const keys = Object.keys(P).slice(0, 2);
      setBusy(`optimising ${keys.join(' × ')} (25 portfolio runs)…`);
      await new Promise((r) => setTimeout(r, 0));
      const rows = optimisePortfolio(legs, () => STRATEGIES[strat](), cfgNow(), P, keys.map((k) => sweepAxis(k, P[k])), rebDays > 0 ? rebDays * 86_400_000 : 0);
      setOpt(rows);
      setBusy('');
    } catch (e: any) {
      setBusy('error: ' + (e?.message ?? e));
    }
  };

  const canvas = useCanvas(() => poke());
  const poke = useRaf(
    () => {
      const ci = canvas.get();
      if (!ci || !res) return;
      clear(ci.ctx, ci.w, ci.h);
      const series = [
        { xs: res.t, ys: res.equity, color: C.acc, width: 1.6 },
        { xs: res.t, ys: res.benchmark.equity, color: C.tx3, dash: [4, 3] },
      ];
      xyChart(ci.ctx, { x: 0, y: 0, w: ci.w, h: ci.h }, series, { xFmt: (t) => fmtDate(t).slice(2, 10), yFmt: (v) => fmtUsd(v, 0), title: `Portfolio equity (solid) vs buy-and-hold same weights (dashed)` });
    },
    () => false,
    2,
  );
  useEffect(() => poke(), [res, poke]);

  const m = res?.metrics;
  return (
    <>
      <Tools>
        <Badge kind="calculated" />
        <label title="Assets with optional weights, e.g. BTC:2, ETH:1, SOL:1 (Binance USDT markets)">
          assets <input value={assets} onChange={(e) => setAssets(e.target.value)} style={{ width: 170 }} />
        </label>
        <select value={market} onChange={(e) => setMarket(e.target.value as any)}>
          <option value="perp">USD-M perps</option>
          <option value="spot">spot</option>
        </select>
        <select value={interval} onChange={(e) => setInterval_(e.target.value)}>
          {INTERVALS.map((i) => (
            <option key={i}>{i}</option>
          ))}
        </select>
        <label>
          bars <Num value={bars} min={100} max={5000} step={100} w={56} onChange={setBars} />
        </label>
        <select value={strat} onChange={(e) => (setStrat(e.target.value), setParams({}), setOpt(null))} title="Strategy">
          {Object.entries(STRATEGIES).map(([k, f]) => (
            <option key={k} value={k}>
              {f().name}
            </option>
          ))}
        </select>
        {Object.entries(P).map(([k, v]) => (
          <label key={k} title={`strategy parameter ${k}`}>
            {k} <Num value={v} step={v >= 10 ? 1 : v >= 1 ? 0.5 : 0.01} w={46} onChange={(x) => setParams({ ...params, [k]: x })} />
          </label>
        ))}
        <label title="Rebalance to target weights every N days (0 = never, weights drift)">
          rebal <Num value={rebDays} min={0} max={365} w={40} onChange={setRebDays} />d
        </label>
        <label title="Taker fee, bps">
          fee <Num value={fee} min={0} step={0.5} w={40} onChange={setFee} />bp
        </label>
        <button className="on" onClick={() => run()} disabled={!!busy && !busy.startsWith('error')}>
          <Play /> Run
        </button>
        <button onClick={optimise} disabled={!!busy && !busy.startsWith('error')} title="Grid of the first two strategy parameters (5 × 5) run on the whole portfolio, ranked by portfolio Sharpe — in-sample">
          Optimise
        </button>
        {busy && <span className={busy.startsWith('error') ? 'err' : 'warn-t'}>{busy}</span>}
      </Tools>
      {res && m && (
        <div className="grid-cards" style={{ padding: 4, gridTemplateColumns: 'repeat(auto-fill, minmax(100px, 1fr))', gap: 4 }}>
          {(
            [
              ['Return', fmtPct(m.totalReturn), m.totalReturn >= 0],
              ['Buy & hold', fmtPct(res.benchmark.metrics.totalReturn), res.benchmark.metrics.totalReturn >= 0],
              ['CAGR', fmtPct(m.cagr), m.cagr >= 0],
              ['Sharpe', m.sharpe.toFixed(2), m.sharpe >= 0],
              ['Sortino', m.sortino.toFixed(2), m.sortino >= 0],
              ['Max DD', fmtPct(-m.maxDD), false],
              ['Rebalances', String(res.rebalances), true],
            ] as [string, string, boolean][]
          ).map(([k, v, good]) => (
            <div key={k} className="card">
              <div className="gauge-label">{k}</div>
              <div className={'mono ' + (good ? 'pos' : 'neg')}>{v}</div>
            </div>
          ))}
        </div>
      )}
      <div className="canvas-host" style={{ minHeight: 160 }}>
        <canvas ref={canvas.ref} />
        {!res && <div className="overlay-msg">Runs the strategy on every asset with its own capital sleeve and combines them; shows sleeve contributions and the correlation of sleeve returns.</div>}
      </div>
      {opt && (
        <div style={{ padding: 4, maxHeight: 200, overflow: 'auto' }}>
          <div className="warn-t" style={{ fontSize: 11, marginBottom: 2 }}>
            In-sample ranking over the loaded history — the best row is fitted to the past; check it out of sample (walk-forward in BT) before trusting it. Click a row to run it.
          </div>
          <table className="t" style={{ width: 'auto' }}>
            <thead>
              <tr>
                <th>#</th>
                <th>Parameters</th>
                <th>Sharpe</th>
                <th>Return</th>
                <th>Max DD</th>
                <th>Trades</th>
              </tr>
            </thead>
            <tbody>
              {opt.slice(0, 10).map((r, i) => (
                <tr key={i} style={{ cursor: 'pointer' }} onClick={() => (setParams(r.params), run(r.params))}>
                  <td>{i + 1}</td>
                  <td className="mono">{Object.entries(r.params).map(([k, v]) => `${k}=${v}`).join(' ')}</td>
                  <td>{isFinite(r.sharpe) ? r.sharpe.toFixed(2) : '—'}</td>
                  <td className={r.ret >= 0 ? 'pos' : 'neg'}>{fmtPct(r.ret)}</td>
                  <td>{fmtPct(-r.maxDD)}</td>
                  <td>{r.trades}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {res && (
        <div className="row" style={{ gap: 8, padding: 4, alignItems: 'flex-start', flexWrap: 'wrap' }}>
          <table className="t" style={{ width: 'auto' }}>
            <thead>
              <tr>
                <th>Sleeve</th>
                <th>Weight</th>
                <th title="return-driven P&amp;L inside the portfolio; rebalancing transfers excluded">P&amp;L</th>
                <th>Contribution</th>
                <th title="the sleeve's own return on its starting capital (no rebalancing)">Return</th>
                <th>Sharpe</th>
                <th>Max DD</th>
                <th>Trades</th>
              </tr>
            </thead>
            <tbody>
              {res.legs.map((l, i) => (
                <tr key={l.id}>
                  <td style={{ color: SERIES_COLORS[i % SERIES_COLORS.length] }}>{l.id}</td>
                  <td>{(l.weight * 100).toFixed(0)}%</td>
                  <td className={l.pnl >= 0 ? 'pos' : 'neg'}>{fmtUsd(l.pnl, 0)}</td>
                  <td>{(l.contribution * 100).toFixed(0)}%</td>
                  <td className={l.result.metrics.totalReturn >= 0 ? 'pos' : 'neg'}>{fmtPct(l.result.metrics.totalReturn)}</td>
                  <td>{l.result.metrics.sharpe.toFixed(2)}</td>
                  <td>{fmtPct(-l.result.metrics.maxDD)}</td>
                  <td>{l.result.tradeStats.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <table className="t" style={{ width: 'auto' }} title="Correlation of per-bar sleeve returns">
            <thead>
              <tr>
                <th>ρ</th>
                {res.correlation.ids.map((id) => (
                  <th key={id}>{id}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {res.correlation.matrix.map((row, i) => (
                <tr key={i}>
                  <td>{res.correlation.ids[i]}</td>
                  {row.map((v, j) => (
                    <td key={j} style={{ background: i === j ? undefined : `rgba(${v >= 0 ? '90,169,255' : '255,111,168'},${Math.min(0.6, Math.abs(v) * 0.6)})` }}>
                      {isFinite(v) ? v.toFixed(2) : '—'}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="note" style={{ flex: 1, minWidth: 260 }}>
            {res.assumptions.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
