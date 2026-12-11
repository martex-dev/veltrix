import { useEffect, useMemo, useState } from 'react';
import { Download, Play, X } from 'lucide-react';
import type { PanelProps } from './registry';
import { useAsync, useCanvas, useRaf, useSetting } from '../hooks';
import { C, MONO, SANS, SERIES_COLORS, clear, xyChart } from '../canvas/draw';
import { INTERVALS, INTERVAL_MS, klinesHistory as klinesRaw, fundingHistory, parseId } from '../../data/binance';
import { klineSymbol } from '../../data/instruments';
/** candles always from Binance (substituting the same base for other venues) */
const klinesHistory = (id: string, i: string, n: number) => klinesRaw(klineSymbol(id).id, i, n);
import { candlesCsv } from '../../quant/csv';
import { nextRunName, packRuns, unpackRuns, type SavedRun } from '../../quant/savedRuns';
import * as St from '../../quant/stats';
import { runBacktest, DEFAULT_BT, type BTConfig, type BTResult } from '../../quant/backtest';
import { STRATEGIES, formulaStrategy } from '../../quant/strategies';
import { optimize, walkForward, monteCarlo, type Objective } from '../../quant/optimize';
import { runOptimisation } from '../../quant/optClient';
import { compile, validate, FORMULA_DOCS, FORMULA_VARS } from '../../engines/formula';
import type { Candle } from '../../core/types';
import { fmtDate, fmtNum, fmtPct, fmtUsd } from '../../core/format';
import { Badge, Check, Num, Seg, SymbolPicker, Tools } from '../components/common';
import { setPanelSymbol, useSymbol, useWS, activeWorkspace } from '../../workspace/store';

const PPY: Record<string, number> = Object.fromEntries(Object.entries(INTERVAL_MS).map(([k, v]) => [k, (365 * 86400_000) / v]));

function download(name: string, text: string, type = 'text/csv') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ─────────────────────────────── QNT ───────────────────────────────
export function QuantResearchPanel({ p, update }: PanelProps) {
  const symbol = useSymbol(p);
  const [interval, setInterval_] = useSetting(p.settings, update, 'interval', '1d');
  const [bars, setBars] = useSetting(p.settings, update, 'bars', 1000);
  const [win, setWin] = useSetting(p.settings, update, 'win', 30);
  const { data, err, loading } = useAsync(() => klinesHistory(symbol, interval, bars), [symbol, interval, bars]);
  const stats = useMemo(() => {
    if (!data || data.length < 30) return null;
    const c = data.map((x) => x.c);
    const r = St.logReturns(c);
    const ppy = PPY[interval] ?? 365;
    const pm = St.perfMetrics(c, ppy);
    const hv = St.historicalVaR(r, 0.95),
      hv99 = St.historicalVaR(r, 0.99),
      pv = St.parametricVaR(r, 0.95);
    const acf = Array.from({ length: 10 }, (_, k) => St.autocorrelation(r, k + 1));
    const acfAbs = Array.from({ length: 10 }, (_, k) => St.autocorrelation(r.map(Math.abs), k + 1));
    const rollVol = r.map((_, i) => (i >= win ? St.std(r.slice(i - win, i)) * Math.sqrt(ppy) : NaN));
    return { c, r, ppy, pm, hv, hv99, pv, acf, acfAbs, rollVol, hurst: St.hurst(r), park: St.parkinsonVol(data.map((x) => x.h), data.map((x) => x.l), ppy), gk: St.garmanKlassVol(data.map((x) => x.o), data.map((x) => x.h), data.map((x) => x.l), c, ppy) };
  }, [data, interval, win]);
  const canvas = useCanvas(() => poke());
  const poke = useRaf(() => draw(), () => false, 4);
  useEffect(() => poke(), [stats, poke]);
  function draw() {
    const ci = canvas.get();
    if (!ci || !stats || !data) return;
    const { ctx, w, h } = ci;
    clear(ctx, w, h);
    const hw = w / 2,
      hh = h / 2;
    const t = data.map((x) => x.t);
    xyChart(ctx, { x: 0, y: 0, w: hw - 4, h: hh - 4 }, [{ xs: t, ys: stats.c, color: C.acc }], { xFmt: (v) => fmtDate(v).slice(2, 7), title: 'Price', yFmt: (v) => fmtNum(v, v < 10 ? 3 : 0) });
    const dd = St.drawdowns(stats.c).series;
    xyChart(ctx, { x: 0, y: hh, w: hw - 4, h: hh - 4 }, [
      { xs: t.slice(1), ys: stats.rollVol.map((v) => v * 100), color: C.acc2 },
      { xs: t, ys: dd.map((v) => v * 100), color: C.sell, fill: true },
    ], { xFmt: (v) => fmtDate(v).slice(2, 7), yFmt: (v) => v.toFixed(0) + '%', title: `Rolling ${win}-bar ann. vol (amber) · drawdown (red)` });
    // return histogram vs normal
    const H = St.histogram(stats.r, 50);
    const m = St.mean(stats.r),
      s = St.std(stats.r);
    const n = stats.r.length;
    const normal = H.edges.map((e) => ((n * (H.width ?? 1)) / (s * Math.sqrt(2 * Math.PI))) * Math.exp(-(((e + (H.width ?? 0) / 2 - m) / s) ** 2) / 2));
    xyChart(ctx, { x: hw, y: 0, w: hw, h: hh - 4 }, [
      { xs: H.edges.map((e) => (e + (H.width ?? 0) / 2) * 100), ys: H.counts, color: 'rgba(122,167,217,0.9)', bars: true },
      { xs: H.edges.map((e) => (e + (H.width ?? 0) / 2) * 100), ys: normal, color: C.acc2 },
    ], { xFmt: (v) => v.toFixed(1) + '%', title: 'Log-return distribution vs fitted normal', xMarks: [{ x: -stats.hv.var * 100, color: C.sell, label: 'VaR95' }] });
    xyChart(ctx, { x: hw, y: hh, w: hw, h: hh - 4 }, [
      { xs: stats.acf.map((_, i) => i + 1), ys: stats.acf, color: C.acc, bars: true },
      { xs: stats.acfAbs.map((_, i) => i + 1.3), ys: stats.acfAbs, color: C.vio, bars: true },
    ], { title: 'Autocorrelation: returns (teal) · |returns| (violet, vol clustering)', zeroLine: true, yMarks: [{ y: 1.96 / Math.sqrt(n), color: C.line }, { y: -1.96 / Math.sqrt(n), color: C.line }] });
  }
  const pm = stats?.pm;
  return (
    <>
      <Tools>
        <SymbolPicker value={symbol} onChange={(id) => setPanelSymbol(p, id)} />
        <select value={interval} onChange={(e) => setInterval_(e.target.value)}>
          {INTERVALS.map((i) => (
            <option key={i}>{i}</option>
          ))}
        </select>
        <label>
          bars <Num value={bars} min={60} max={5000} step={100} w={60} onChange={setBars} />
        </label>
        <label>
          roll <Num value={win} min={5} max={500} w={48} onChange={setWin} />
        </label>
        <Badge kind="historical" />
        <span className="grow" />
        <button disabled={!data} onClick={() => data && download(`${klineSymbol(symbol).id.replace(':', '_')}_${interval}.csv`, candlesCsv(data))}>
          <Download /> CSV
        </button>
      </Tools>
      {err && <div className="pad err">{err}</div>}
      {loading && <div className="pad dim">Loading…</div>}
      {pm && stats && (
        <div className="grid-cards" style={{ padding: 6, gridTemplateColumns: 'repeat(auto-fill, minmax(118px, 1fr))' }}>
          {[
            ['Total return', fmtPct(pm.totalReturn, 1)],
            ['CAGR', fmtPct(pm.cagr, 1)],
            ['Vol (ann.)', fmtPct(pm.volAnn, 1, false)],
            ['Sharpe', pm.sharpe.toFixed(2)],
            ['Sortino', pm.sortino.toFixed(2)],
            ['Calmar', pm.calmar.toFixed(2)],
            ['Max DD', fmtPct(-pm.maxDD, 1)],
            ['Skew', pm.skew.toFixed(2)],
            ['Excess kurt', pm.kurtosis.toFixed(2)],
            ['VaR 95 (hist)', fmtPct(-stats.hv.var, 2)],
            ['CVaR 95', fmtPct(-stats.hv.cvar, 2)],
            ['VaR 99', fmtPct(-stats.hv99.var, 2)],
            ['VaR 95 (norm)', fmtPct(-stats.pv.var, 2)],
            ['Hurst (R/S)', stats.hurst.toFixed(3)],
            ['Parkinson vol', fmtPct(stats.park, 1, false)],
            ['Garman-Klass', fmtPct(stats.gk, 1, false)],
          ].map(([k, v]) => (
            <div className="card" key={k} style={{ padding: '5px 8px' }}>
              <div className="gauge-label">{k}</div>
              <div className="mono" style={{ color: 'var(--tx)' }}>
                {v}
              </div>
            </div>
          ))}
        </div>
      )}
      <div className="canvas-host">
        <canvas ref={canvas.ref} />
      </div>
    </>
  );
}

// ─────────────────────────────── CORR / COMP ───────────────────────────────
const DEFAULT_BASKET = ['BTC', 'ETH', 'SOL', 'XRP', 'BNB', 'DOGE', 'ADA', 'AVAX', 'LINK', 'SUI'];
export function CorrelationPanel({ p, update }: PanelProps) {
  const [basket, setBasket] = useSetting<string[]>(p.settings, update, 'basket', DEFAULT_BASKET);
  const [interval, setInterval_] = useSetting(p.settings, update, 'interval', '1d');
  const [bars, setBars] = useSetting(p.settings, update, 'bars', 180);
  const [view, setView] = useSetting<'matrix' | 'comp' | 'rolling'>(p.settings, update, 'view', 'matrix');
  const [txt, setTxt] = useState(basket.join(' '));
  const [pair, setPair] = useState<[number, number]>([0, 1]);
  const { data, err, loading } = useAsync(
    async () => {
      const series = await Promise.all(basket.map((b) => klinesHistory(`BINANCE:${b}USDT`, interval, bars).catch(() => [] as Candle[])));
      // align on common timestamps (inner join) to avoid look-ahead / misalignment
      const sets = series.map((s) => new Map(s.map((c) => [c.t, c.c])));
      const ts = [...(sets[0]?.keys() ?? [])].filter((t) => sets.every((m) => m.has(t))).sort((a, b) => a - b);
      return { ts, closes: sets.map((m) => ts.map((t) => m.get(t)!)) };
    },
    [basket.join(), interval, bars],
  );
  const calc = useMemo(() => {
    if (!data || data.ts.length < 10) return null;
    const rets = data.closes.map((c) => St.logReturns(c));
    return { rets, M: St.correlationMatrix(rets), betas: rets.map((r) => St.beta(r, rets[0])), vols: rets.map((r) => St.std(r) * Math.sqrt(PPY[interval] ?? 365)) };
  }, [data, interval]);
  const canvas = useCanvas(() => poke());
  const poke = useRaf(() => draw(), () => false, 4);
  useEffect(() => poke(), [calc, view, pair, poke]);
  function draw() {
    const ci = canvas.get();
    if (!ci || !calc || !data) return;
    const { ctx, w, h } = ci;
    clear(ctx, w, h);
    if (view === 'matrix') {
      const n = basket.length;
      const left = 60,
        top = 24;
      const cs = Math.min((w - left - 10) / n, (h - top - 10) / n);
      ctx.font = `10px ${MONO}`;
      basket.forEach((b, i) => {
        ctx.fillStyle = C.tx2;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(b, left - 6, top + i * cs + cs / 2);
        ctx.textAlign = 'center';
        ctx.fillText(b, left + i * cs + cs / 2, top - 10);
        for (let j = 0; j < n; j++) {
          const v = calc.M[i][j];
          const a = Math.abs(v);
          ctx.fillStyle = v >= 0 ? `rgba(98,184,171,${a * 0.85})` : `rgba(224,98,108,${a * 0.85})`;
          ctx.fillRect(left + j * cs, top + i * cs, cs - 1, cs - 1);
          if (cs > 26) {
            ctx.fillStyle = a > 0.6 ? '#121417' : '#dde1e8';
            ctx.fillText(v.toFixed(2), left + j * cs + cs / 2, top + i * cs + cs / 2);
          }
        }
      });
    } else if (view === 'comp') {
      xyChart(ctx, { x: 0, y: 0, w, h }, data.closes.map((c, k) => ({ xs: data.ts, ys: c.map((v) => (v / c[0] - 1) * 100), color: SERIES_COLORS[k % SERIES_COLORS.length] })), { xFmt: (v) => fmtDate(v).slice(5), yFmt: (v) => v.toFixed(0) + '%', zeroLine: true, title: 'COMP — normalised return since start' });
      ctx.font = `10px ${MONO}`;
      basket.forEach((b, k) => {
        ctx.fillStyle = SERIES_COLORS[k % SERIES_COLORS.length];
        ctx.fillText(`${b} ${((data.closes[k][data.closes[k].length - 1] / data.closes[k][0] - 1) * 100).toFixed(1)}%`, 10, 24 + k * 13);
      });
    } else {
      const [a, b] = pair;
      const rc = St.rollingCorrelation(calc.rets[a], calc.rets[b], 30);
      xyChart(ctx, { x: 0, y: 0, w, h }, [{ xs: data.ts.slice(1), ys: rc, color: C.acc }], { xFmt: (v) => fmtDate(v).slice(5), yRange: [-1, 1], zeroLine: true, title: `30-bar rolling correlation ${basket[a]} vs ${basket[b]}` });
    }
  }
  return (
    <>
      <Tools>
        <Seg value={view} options={['matrix', 'comp', 'rolling']} onChange={setView} labels={{ matrix: 'CORR matrix', comp: 'COMP', rolling: 'Rolling ρ' }} />
        <select value={interval} onChange={(e) => setInterval_(e.target.value)}>
          {['1h', '4h', '1d', '1w'].map((i) => (
            <option key={i}>{i}</option>
          ))}
        </select>
        <label>
          bars <Num value={bars} min={20} max={1000} w={54} onChange={setBars} />
        </label>
        <input value={txt} onChange={(e) => setTxt(e.target.value)} onBlur={() => setBasket(txt.toUpperCase().split(/[\s,]+/).filter(Boolean).slice(0, 20))} style={{ width: 220 }} title="Basket (spot USDT pairs)" />
        {view === 'rolling' && (
          <>
            <select value={pair[0]} onChange={(e) => setPair([+e.target.value, pair[1]])}>
              {basket.map((b, i) => (
                <option key={b} value={i}>
                  {b}
                </option>
              ))}
            </select>
            <select value={pair[1]} onChange={(e) => setPair([pair[0], +e.target.value])}>
              {basket.map((b, i) => (
                <option key={b} value={i}>
                  {b}
                </option>
              ))}
            </select>
          </>
        )}
        <Badge kind="calculated" />
      </Tools>
      {err && <div className="pad err">{err}</div>}
      {loading && <div className="pad dim">Loading basket…</div>}
      <div className="row grow" style={{ minHeight: 0, alignItems: 'stretch' }}>
        <div className="canvas-host">
          <canvas ref={canvas.ref} />
        </div>
        {calc && (
          <div className="scroll" style={{ width: 210 }}>
            <table className="t">
              <thead>
                <tr>
                  <th>Asset</th>
                  <th title={`OLS beta vs ${basket[0]}`}>β {basket[0]}</th>
                  <th>Vol ann.</th>
                </tr>
              </thead>
              <tbody>
                {basket.map((b, i) => (
                  <tr key={b}>
                    <td>{b}</td>
                    <td>{calc.betas[i].toFixed(2)}</td>
                    <td>{fmtPct(calc.vols[i], 0, false)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="dim pad" style={{ fontSize: 11 }}>
              {data?.ts.length} aligned bars (inner join on timestamps).
            </div>
          </div>
        )}
      </div>
    </>
  );
}

// ─────────────────────────────── BT ───────────────────────────────
const SAVED_LS = 'veltrix.bt.runs.v1';

export function BacktestPanel({ p, update }: PanelProps) {
  const symbol = useSymbol(p);
  const s = p.settings;
  const [interval, setInterval_] = useSetting(s, update, 'interval', '4h');
  const [bars, setBars] = useSetting(s, update, 'bars', 2000);
  const [strat, setStrat] = useSetting(s, update, 'strat', 'ma-cross');
  const [params, setParams] = useSetting<Record<string, number>>(s, update, 'params', {});
  const [cfg, setCfg] = useSetting<Partial<BTConfig>>(s, update, 'cfg', {});
  const [f, setF] = useSetting(s, update, 'formulas', { le: 'crossover(ema(close,12), ema(close,26))', lx: 'crossunder(ema(close,12), ema(close,26))', se: '', sx: '' });
  const [useFunding, setUseFunding] = useSetting(s, update, 'useFunding', true);
  const [tab, setTab] = useState<'result' | 'trades' | 'opt' | 'wf' | 'mc' | 'runs'>('result');
  const [obj, setObj] = useState<Objective>('sharpe');
  const [res, setRes] = useState<BTResult | null>(null);
  const [opt, setOpt] = useState<{ rows: { params: Record<string, number>; score: number }[]; keys: string[] } | null>(null);
  const [wf, setWf] = useState<ReturnType<typeof walkForward> | null>(null);
  const [mc, setMc] = useState<ReturnType<typeof monteCarlo> | null>(null);
  const [busy, setBusy] = useState('');
  const [runs, setRuns] = useState<SavedRun[]>(() => {
    return unpackRuns(localStorage.getItem(SAVED_LS));
  });
  /** change the stored list (another Backtest panel may have added to it since this one opened) */
  const storeRuns = (f: (r: SavedRun[]) => SavedRun[]) => {
    const next = f(unpackRuns(localStorage.getItem(SAVED_LS))).slice(0, 100);
    localStorage.setItem(SAVED_LS, packRuns(next));
    setRuns(next);
  };
  const loadRun = (r: SavedRun) => {
    if (!r.setup) return;
    update({ interval: r.interval, bars: r.setup.bars, strat: r.setup.strat, params: r.params, cfg: r.cfg, useFunding: r.setup.useFunding, ...(r.setup.formulas ? { formulas: r.setup.formulas } : {}) });
    setPanelSymbol(p, r.symbol);
    setRes(null);
    setTab('result');
  };
  const { data: candles, err, loading } = useAsync(() => klinesHistory(symbol, interval, bars), [symbol, interval, bars]);
  const { v } = parseId(klineSymbol(symbol).id);
  const funding = useAsync(async () => (v === 'perp' ? fundingHistory(parseId(klineSymbol(symbol).id).symbol, 1000, candles?.[0]?.t).catch(() => []) : []), [symbol, candles?.[0]?.t]);
  const mk = () => (strat === 'formula' ? formulaStrategy(f.le, f.lx, f.se, f.sx) : STRATEGIES[strat]());
  const defParams = strat === 'formula' ? {} : STRATEGIES[strat]().params;
  const P = { ...defParams, ...params };
  const conf: Partial<BTConfig> = { ...cfg, periodsPerYear: PPY[interval] ?? 365, fundingRates: useFunding && funding.data?.length ? funding.data : undefined, constantFundingRate: v === 'perp' ? cfg.constantFundingRate ?? 0.0001 : 0 };
  const C_ = { ...DEFAULT_BT, ...cfg };
  const fErr = strat === 'formula' ? [f.le, f.lx, f.se, f.sx].map((x) => (x.trim() ? validate(x) : null)).find(Boolean) : null;

  const run = () => {
    if (!candles) return;
    setBusy('running…');
    setTimeout(() => {
      try {
        const r = runBacktest(candles, mk(), conf, P);
        setRes(r);
        setMc(null);
        setTab('result');
      } catch (e: any) {
        setBusy('error: ' + e.message);
        return;
      }
      setBusy('');
    }, 10);
  };
  const keys = Object.keys(P).slice(0, 2);
  const runOpt = (genetic = false) => {
    if (!candles || !keys.length) return;
    setBusy('optimising in background worker…');
    const ranges = keys.map((k) => {
      const v0 = P[k];
      const step = v0 >= 10 ? Math.max(1, Math.round(v0 / 5)) : v0 >= 1 ? 1 : v0 / 4 || 0.1;
      return { key: k, from: Math.max(step, v0 - 4 * step), to: v0 + 5 * step, step };
    });
    runOptimisation({ kind: genetic ? 'genetic' : 'grid', candles, strat, formulas: f, ranges, cfg: conf, obj })
      .then((rows) => {
        setOpt({ rows, keys });
        setTab('opt');
        setBusy('');
      })
      .catch((e) => setBusy('error: ' + e.message));
  };
  const runWf = () => {
    if (!candles || !keys.length) return;
    setBusy('walk-forward in background worker…');
    const ranges = keys.map((k) => {
      const v0 = P[k];
      const step = v0 >= 10 ? Math.max(1, Math.round(v0 / 4)) : 1;
      return { key: k, from: Math.max(step, v0 - 2 * step), to: v0 + 3 * step, step };
    });
    const n = candles.length;
    runOptimisation({ kind: 'wf', candles, strat, formulas: f, ranges, cfg: conf, obj, isBars: Math.floor(n * 0.3), oosBars: Math.floor(n * 0.14) })
      .then((r) => {
        setWf(r);
        setTab('wf');
        setBusy('');
      })
      .catch((e) => setBusy('error: ' + e.message));
  };
  const runMc = () => {
    if (!res) return;
    setMc(monteCarlo(res, 1000, 42));
    setTab('mc');
  };
  const save = () => {
    if (!res) return;
    storeRuns((all) => [{ id: Math.random().toString(36).slice(2, 8), name: nextRunName(all, res.strategy), ts: Date.now(), symbol, interval, strategy: res.strategy, params: res.params, cfg, metrics: res.metrics, stats: res.tradeStats, setup: { strat, bars, useFunding, formulas: strat === 'formula' ? f : undefined } }, ...all]);
  };

  const canvas = useCanvas(() => poke());
  const poke = useRaf(() => draw(), () => false, 4);
  useEffect(() => poke(), [res, opt, wf, mc, tab, poke]);
  function draw() {
    const ci = canvas.get();
    if (!ci) return;
    const { ctx, w, h } = ci;
    clear(ctx, w, h);
    if (tab === 'result' && res) {
      const eqH = h * 0.68;
      xyChart(ctx, { x: 0, y: 0, w, h: eqH }, [
        { xs: res.t, ys: res.benchmark.equity, color: C.tx3, dash: [4, 3] },
        { xs: res.t, ys: res.equity, color: C.acc, width: 1.8 },
      ], { xFmt: (v) => fmtDate(v).slice(2), yFmt: (v) => fmtUsd(v, 1), title: `Equity (teal) vs buy & hold (grey) — ${res.strategy}` });
      const dd = St.drawdowns(res.equity).series;
      xyChart(ctx, { x: 0, y: eqH, w, h: h - eqH }, [{ xs: res.t, ys: dd.map((x) => x * 100), color: C.sell, fill: true }], { xFmt: (v) => fmtDate(v).slice(2), yFmt: (v) => v.toFixed(0) + '%', title: 'Drawdown' });
    } else if (tab === 'opt' && opt) {
      // 2D heat map of objective (or 1D line)
      const [k1, k2] = opt.keys;
      const xs = [...new Set(opt.rows.map((r) => r.params[k1]))].sort((a, b) => a - b);
      const ys = k2 ? [...new Set(opt.rows.map((r) => r.params[k2]))].sort((a, b) => a - b) : [0];
      const sc = opt.rows.map((r) => r.score).filter(isFinite);
      const lo = Math.min(...sc),
        hi = Math.max(...sc);
      const left = 60,
        top = 24,
        cw = (w - left - 10) / xs.length,
        rh = (h - top - 30) / ys.length;
      ctx.font = `9.5px ${MONO}`;
      for (const r of opt.rows) {
        const i = xs.indexOf(r.params[k1]),
          j = k2 ? ys.indexOf(r.params[k2]) : 0;
        if (i < 0 || j < 0) continue;
        const fr = isFinite(r.score) ? (r.score - lo) / (hi - lo || 1) : 0;
        ctx.fillStyle = `hsl(${fr * 150},65%,${22 + fr * 30}%)`;
        ctx.fillRect(left + i * cw, top + j * rh, cw - 1, rh - 1);
        if (cw > 34 && rh > 13) {
          ctx.fillStyle = '#dde1e8';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(isFinite(r.score) ? r.score.toFixed(2) : '—', left + i * cw + cw / 2, top + j * rh + rh / 2);
        }
      }
      ctx.fillStyle = C.tx3;
      ctx.textAlign = 'center';
      xs.forEach((x, i) => ctx.fillText(String(x), left + i * cw + cw / 2, h - 18));
      ctx.textAlign = 'right';
      ys.forEach((y, j) => k2 && ctx.fillText(String(y), left - 6, top + j * rh + rh / 2));
      ctx.textAlign = 'left';
      ctx.fillStyle = C.tx2;
      ctx.font = `11px ${SANS}`;
      ctx.fillText(`${obj} by ${k1}${k2 ? ' (x) × ' + k2 + ' (y)' : ''} — look for broad plateaus, not isolated peaks`, left, 12);
    } else if (tab === 'wf' && wf) {
      xyChart(ctx, { x: 0, y: 0, w, h }, [{ xs: wf.stitched.map((_, i) => i), ys: wf.stitched, color: C.acc, width: 1.6 }], { yFmt: (v) => fmtUsd(v, 1), title: `Walk-forward stitched OUT-OF-SAMPLE equity · ${wf.windows.length} windows · WF efficiency ${isFinite(wf.efficiency) ? wf.efficiency.toFixed(2) : '—'} (OOS/IS score)` });
    } else if (tab === 'mc' && mc) {
      const series = mc.paths.map((pth) => ({ xs: pth.map((_, i) => i), ys: pth, color: 'rgba(98,184,171,0.18)', width: 1 }));
      xyChart(ctx, { x: 0, y: 0, w, h: h * 0.6 }, series, { yFmt: (v) => v.toFixed(2) + '×', title: `Monte Carlo: 1000 bootstrap resamples of ${res?.trades.length} trade returns (60 shown)` });
      const H = St.histogram(mc.finals, 40);
      xyChart(ctx, { x: 0, y: h * 0.6, w, h: h * 0.4 }, [{ xs: H.edges, ys: H.counts, color: C.info, bars: true }], { xFmt: (v) => v.toFixed(2) + '×', title: 'Final equity multiple distribution', xMarks: [{ x: mc.p5, color: C.sell, label: 'p5' }, { x: mc.p50, color: C.acc2, label: 'p50' }, { x: mc.p95, color: C.buy, label: 'p95' }] });
    }
  }

  const m = res?.metrics,
    ts = res?.tradeStats;
  return (
    <>
      <Tools>
        <SymbolPicker value={symbol} onChange={(id) => setPanelSymbol(p, id)} />
        <select value={interval} onChange={(e) => setInterval_(e.target.value)}>
          {INTERVALS.map((i) => (
            <option key={i}>{i}</option>
          ))}
        </select>
        <label>
          bars <Num value={bars} min={200} max={10000} step={100} w={60} onChange={setBars} />
        </label>
        <select value={strat} onChange={(e) => (setStrat(e.target.value), setParams({}))}>
          {Object.entries(STRATEGIES).map(([k, f2]) => (
            <option key={k} value={k}>
              {f2().name}
            </option>
          ))}
          <option value="formula">Formula (VFL)…</option>
        </select>
        {Object.entries(P).map(([k, v2]) => (
          <label key={k}>
            {k} <Num value={v2} step={v2 < 1 ? 0.01 : 1} w={50} onChange={(x) => setParams({ ...params, [k]: x })} />
          </label>
        ))}
        <span className="sep" />
        <button className="on" disabled={!candles || !!fErr} onClick={run}>
          <Play /> Run
        </button>
        <select value={obj} onChange={(e) => setObj(e.target.value as Objective)} title="Optimisation objective">
          {['sharpe', 'sortino', 'calmar', 'totalReturn', 'profitFactor'].map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
        <button disabled={!candles || !keys.length} onClick={() => runOpt(false)} title="Exhaustive grid over first two parameters">
          Optimise
        </button>
        <button disabled={!candles || !keys.length} onClick={() => runOpt(true)} title="Genetic optimiser (seeded)">
          Genetic
        </button>
        <button disabled={!candles || !keys.length} onClick={runWf}>
          Walk-fwd
        </button>
        <button disabled={!res} onClick={runMc}>
          Monte Carlo
        </button>
        <button disabled={!res} onClick={save} title="Save this run (strategy versioning / comparison)">
          Save
        </button>
        {busy && <span className="warn-t">{busy}</span>}
        {loading && <span className="dim">loading data…</span>}
        {err && <span className="err">{err}</span>}
      </Tools>
      <div className="ptools">
        <label>
          fee bps <Num value={C_.feeTakerBps} step={0.5} min={0} w={46} onChange={(x) => setCfg({ ...cfg, feeTakerBps: x })} />
        </label>
        <label>
          slip bps <Num value={C_.slippageBps} step={0.5} min={0} w={46} onChange={(x) => setCfg({ ...cfg, slippageBps: x })} />
        </label>
        <label>
          lev <Num value={C_.leverage} step={0.5} min={0.1} max={20} w={42} onChange={(x) => setCfg({ ...cfg, leverage: x })} />
        </label>
        <select value={C_.sizing} onChange={(e) => setCfg({ ...cfg, sizing: e.target.value as any })}>
          <option value="fixed-fraction">fixed fraction</option>
          <option value="vol-target">vol target</option>
        </select>
        {C_.sizing === 'vol-target' && (
          <label>
            σ* <Num value={C_.volTarget ?? 0.4} step={0.05} w={46} onChange={(x) => setCfg({ ...cfg, volTarget: x })} />
          </label>
        )}
        <label title="Daily loss limit (fraction)">
          day-loss <Num value={cfg.maxDailyLoss ?? 0} step={0.01} min={0} w={48} onChange={(x) => setCfg({ ...cfg, maxDailyLoss: x || undefined })} />
        </label>
        {v === 'perp' && <Check v={useFunding} set={setUseFunding} label={`historical funding (${funding.data?.length ?? 0})`} />}
        <span className="grow" />
        <Seg value={tab} options={['result', 'trades', 'opt', 'wf', 'mc', 'runs']} onChange={setTab} labels={{ result: 'Equity', trades: 'Trades', opt: 'Optimiser', wf: 'Walk-fwd', mc: 'MC', runs: `Runs (${runs.length})` }} />
      </div>
      {strat === 'formula' && (
        <div className="ptools">
          {(['le', 'lx', 'se', 'sx'] as const).map((k) => (
            <label key={k}>
              {{ le: 'long entry', lx: 'long exit', se: 'short entry', sx: 'short exit' }[k]}
              <input value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} style={{ width: 190, fontFamily: 'var(--mono)' }} />
            </label>
          ))}
          {fErr && <span className="err">{fErr}</span>}
        </div>
      )}
      {m && ts && tab !== 'runs' && (
        <div className="grid-cards" style={{ padding: 4, gridTemplateColumns: 'repeat(auto-fill, minmax(100px, 1fr))', gap: 4 }}>
          {[
            ['Return', fmtPct(m.totalReturn, 1), m.totalReturn >= 0],
            ['B&H', fmtPct(res!.benchmark.metrics.totalReturn, 1), res!.benchmark.metrics.totalReturn >= 0],
            ['CAGR', fmtPct(m.cagr, 1), m.cagr >= 0],
            ['Sharpe', m.sharpe.toFixed(2), m.sharpe >= 0],
            ['Sortino', m.sortino.toFixed(2), m.sortino >= 0],
            ['Calmar', m.calmar.toFixed(2), m.calmar >= 0],
            ['Max DD', fmtPct(-m.maxDD, 1), false],
            ['Trades', String(ts.count), true],
            ['Win rate', fmtPct(ts.winRate, 1, false), ts.winRate >= 0.5],
            ['Profit factor', isFinite(ts.profitFactor) ? ts.profitFactor.toFixed(2) : '∞', ts.profitFactor >= 1],
            ['Expectancy', fmtUsd(ts.expectancy), ts.expectancy >= 0],
            ['Payoff', isFinite(ts.payoff) ? ts.payoff.toFixed(2) : '—', ts.payoff >= 1],
            ['Exposure', fmtPct(res!.exposure, 0, false), true],
            ['Fees', fmtUsd(res!.totalFees), false],
            ['Funding', fmtUsd(res!.totalFunding), res!.totalFunding <= 0],
            ['CVaR95/bar', fmtPct(-m.cvar95, 2), false],
          ].map(([k, val, good]) => (
            <div key={k as string} className="card" style={{ padding: '4px 7px' }}>
              <div className="gauge-label">{k}</div>
              <div className="mono" style={{ color: good ? 'var(--buy)' : 'var(--sell)' }}>
                {val}
              </div>
            </div>
          ))}
        </div>
      )}
      {tab === 'trades' && res ? (
        <div className="grow scroll">
          <table className="t">
            <thead>
              <tr>
                <th>Entry</th>
                <th>Exit</th>
                <th>Side</th>
                <th>Entry px</th>
                <th>Exit px</th>
                <th>P&L</th>
                <th>Ret</th>
                <th>Fees</th>
                <th>Funding</th>
                <th>Bars</th>
                <th>Reason</th>
              </tr>
            </thead>
            <tbody>
              {res.trades.map((t, i) => (
                <tr key={i}>
                  <td>{fmtDate(t.entryT)}</td>
                  <td>{fmtDate(t.exitT)}</td>
                  <td className={t.side > 0 ? 'buy-t' : 'sell-t'}>{t.side > 0 ? 'LONG' : 'SHORT'}</td>
                  <td>{fmtNum(t.entry, 2)}</td>
                  <td>{fmtNum(t.exit, 2)}</td>
                  <td className={t.pnl >= 0 ? 'buy-t' : 'sell-t'}>{fmtNum(t.pnl, 2)}</td>
                  <td>{fmtPct(t.ret, 2)}</td>
                  <td className="dim">{t.fees.toFixed(2)}</td>
                  <td className="dim">{t.funding.toFixed(2)}</td>
                  <td>{t.bars}</td>
                  <td className="dim">{t.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : tab === 'runs' ? (
        <div className="grow scroll">
          <table className="t">
            <thead>
              <tr>
                <th>Run</th>
                <th>Symbol</th>
                <th>TF</th>
                <th>Params</th>
                <th>Return</th>
                <th>Sharpe</th>
                <th>MaxDD</th>
                <th>Trades</th>
                <th>PF</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => (
                <tr key={r.id}>
                  <td>{r.name}</td>
                  <td>{r.symbol.split(':')[1]}</td>
                  <td>{r.interval}</td>
                  <td className="dim">{JSON.stringify(r.params)}</td>
                  <td className={r.metrics.totalReturn >= 0 ? 'buy-t' : 'sell-t'}>{fmtPct(r.metrics.totalReturn, 1)}</td>
                  <td>{isFinite(r.metrics.sharpe) ? r.metrics.sharpe.toFixed(2) : '—'}</td>
                  <td>{fmtPct(-r.metrics.maxDD, 1)}</td>
                  <td>{r.stats.count}</td>
                  <td>{isFinite(r.stats.profitFactor) ? r.stats.profitFactor.toFixed(2) : r.stats.profitFactor === Infinity ? '∞' : '—'}</td>
                  <td>
                    {r.setup && (
                      <button className="ghost" title="Load this run's instrument, interval, strategy and parameters" onClick={() => loadRun(r)}>
                        load
                      </button>
                    )}
                    <button className="ghost" title="Delete this run" onClick={() => storeRuns((all) => all.filter((x) => x.id !== r.id))}>
                      <X />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!runs.length && <div className="pad dim">Save runs to compare strategy versions side by side.</div>}
        </div>
      ) : (
        <div className="canvas-host">
          <canvas ref={canvas.ref} />
          {!res && tab === 'result' && <div className="overlay-msg">Choose a strategy and press Run. Signals are evaluated at bar close and filled at the next bar's open.</div>}
        </div>
      )}
      {res && tab === 'result' && (
        <details style={{ padding: '2px 8px 6px' }}>
          <summary className="dim" style={{ cursor: 'pointer' }}>
            Assumptions disclosed for this backtest ({res.assumptions.length})
          </summary>
          <ul style={{ margin: '4px 0', paddingLeft: 18, color: 'var(--tx2)', fontSize: 11 }}>
            {res.assumptions.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </details>
      )}
      {wf && tab === 'wf' && (
        <div className="scroll" style={{ maxHeight: 140 }}>
          <table className="t">
            <thead>
              <tr>
                <th>IS window</th>
                <th>OOS window</th>
                <th>Best params (IS)</th>
                <th>IS score</th>
                <th>OOS score</th>
                <th>OOS return</th>
              </tr>
            </thead>
            <tbody>
              {wf.windows.map((w2, i) => (
                <tr key={i}>
                  <td>
                    {fmtDate(w2.isFrom)} → {fmtDate(w2.isTo)}
                  </td>
                  <td>
                    {fmtDate(w2.oosFrom)} → {fmtDate(w2.oosTo)}
                  </td>
                  <td className="dim">{JSON.stringify(w2.best)}</td>
                  <td>{w2.isScore.toFixed(2)}</td>
                  <td>{isFinite(w2.oosScore) ? w2.oosScore.toFixed(2) : '—'}</td>
                  <td className={w2.oosReturn >= 0 ? 'buy-t' : 'sell-t'}>{fmtPct(w2.oosReturn, 1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {mc && tab === 'mc' && (
        <div className="row pad mono" style={{ gap: 16 }}>
          <span>p5 {mc.p5.toFixed(2)}×</span>
          <span>median {mc.p50.toFixed(2)}×</span>
          <span>p95 {mc.p95.toFixed(2)}×</span>
          <span className="sell-t">MaxDD p95 {fmtPct(-mc.ddP95, 1)}</span>
          <span>P(loss) {fmtPct(mc.probLoss, 1, false)}</span>
        </div>
      )}
    </>
  );
}

// ─────────────────────────────── STUDY (VFL editor) ───────────────────────────────
export function StudyEditorPanel({ p, update }: PanelProps) {
  const symbol = useSymbol(p);
  const [src, setSrc] = useSetting(p.settings, update, 'src', 'delta / volume * 100');
  const [interval, setInterval_] = useSetting(p.settings, update, 'interval', '1h');
  const err = validate(src);
  const { data } = useAsync(() => klinesHistory(symbol, interval, 500), [symbol, interval]);
  const out = useMemo(() => {
    if (err || !data) return null;
    try {
      return compile(src)({ o: data.map((x) => x.o), h: data.map((x) => x.h), l: data.map((x) => x.l), c: data.map((x) => x.c), v: data.map((x) => x.v), vb: data.map((x) => x.vb ?? NaN), t: data.map((x) => x.t) });
    } catch {
      return null;
    }
  }, [src, err, data]);
  const canvas = useCanvas(() => poke());
  const poke = useRaf(() => draw(), () => false, 4);
  useEffect(() => poke(), [out, poke]);
  function draw() {
    const ci = canvas.get();
    if (!ci || !out || !data) return;
    const { ctx, w, h } = ci;
    clear(ctx, w, h);
    xyChart(ctx, { x: 0, y: 0, w, h: h / 2 }, [{ xs: data.map((x) => x.t), ys: data.map((x) => x.c), color: C.tx2 }], { xFmt: (v) => fmtDate(v).slice(5), title: 'close' });
    xyChart(ctx, { x: 0, y: h / 2, w, h: h / 2 }, [{ xs: data.map((x) => x.t), ys: out, color: C.acc }], { xFmt: (v) => fmtDate(v).slice(5), zeroLine: true, title: src });
  }
  const addToCharts = (pane: 'sub' | 'overlay') => {
    const ws = activeWorkspace();
    const st = useWS.getState();
    for (const panel of Object.values(ws.panels))
      if (panel.type === 'chart' && panel.link === p.link) st.updateSettings(panel.id, { studies: [...(panel.settings.studies ?? []), { id: Math.random().toString(36).slice(2, 7), sid: 'vfl', params: {}, formula: src, name: src.slice(0, 28), pane }] });
  };
  return (
    <>
      <Tools>
        <SymbolPicker value={symbol} onChange={(id) => setPanelSymbol(p, id)} />
        <select value={interval} onChange={(e) => setInterval_(e.target.value)}>
          {INTERVALS.map((i) => (
            <option key={i}>{i}</option>
          ))}
        </select>
        <Badge kind="calculated" />
        <span className="grow" />
        <button disabled={!!err} onClick={() => addToCharts('sub')}>
          add to linked charts (pane)
        </button>
        <button disabled={!!err} onClick={() => addToCharts('overlay')}>
          (overlay)
        </button>
      </Tools>
      <div className="row grow" style={{ alignItems: 'stretch', minHeight: 0 }}>
        <div className="col grow" style={{ padding: 6, minWidth: 0 }}>
          <textarea value={src} onChange={(e) => setSrc(e.target.value)} rows={4} spellCheck={false} />
          <div className={err ? 'err' : 'buy-t'} style={{ fontSize: 11 }}>
            {err ?? `✓ valid — last value ${out ? out[out.length - 1]?.toFixed(4) : '…'}`}
          </div>
          <div className="canvas-host" style={{ minHeight: 160 }}>
            <canvas ref={canvas.ref} />
          </div>
        </div>
        <div className="scroll" style={{ width: 260, borderLeft: '1px solid var(--line)', padding: 6, fontSize: 11 }}>
          <div className="gauge-label">Variables</div>
          <div className="mono dim2" style={{ marginBottom: 6 }}>
            {FORMULA_VARS.join(' ')}
          </div>
          <div className="gauge-label">Operators</div>
          <div className="mono dim2" style={{ marginBottom: 6 }}>
            + − * / % ^ &gt; &lt; &gt;= &lt;= == != and or not ?: x[n]
          </div>
          <div className="gauge-label">Functions</div>
          {FORMULA_DOCS.map((d) => (
            <div key={d.name} className="mono" style={{ padding: '1px 0', cursor: 'pointer' }} onClick={() => setSrc(src + ' ' + d.name + '()')}>
              <span className="acc-t">{d.name}</span> <span className="dim">{d.doc.replace(d.name, '')}</span>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}
