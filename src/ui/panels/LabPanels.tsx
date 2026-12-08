/** PAIR — pairs trading. VOLF — volatility forecasts. ALLOC — portfolio weights. EVNT — event studies. */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { PanelProps } from './registry';
import { useAsync, useCanvas, useRaf, useSetting } from '../hooks';
import { C, MONO, SERIES_COLORS, clear, xyChart } from '../canvas/draw';
import { klinesHistory as klinesRaw, INTERVAL_MS } from '../../data/binance';
import { klineSymbol } from '../../data/instruments';
import { compile, validate } from '../../engines/formula';
import { egVerdict, fitPair, pairBacktest } from '../../quant/pairs';
import { garchAhead, garchFit, garchVar, scoreForecasts, simulate } from '../../quant/garch';
import { METHODS, allocTest, covMatrix, frontier, pca, portVol, riskShares, weights, type Method } from '../../quant/alloc';
import { eventStudy } from '../../quant/eventStudy';
import { logReturns, mean, perfMetrics, simpleReturns, std } from '../../quant/stats';
import type { Candle } from '../../core/types';
import { fmtDate, fmtDateTime } from '../../core/format';
import { Badge, Check, Num, Seg, SymbolPicker } from '../components/common';
import { setPanelSymbol, useSymbol } from '../../workspace/store';

/** finished candles only */
const klines = (id: string, i: string, n: number) => klinesRaw(klineSymbol(id).id, i, n).then((c) => c.slice(0, -1));
const PPY = (i: string) => (365 * 86_400_000) / (INTERVAL_MS[i] ?? 86_400_000);
const pc = (x: number, d = 1) => (isFinite(x) ? `${(x * 100).toFixed(d)}%` : '—');
const f2 = (x: number, d = 2) => (isFinite(x) ? x.toFixed(d) : '—');

/** closes of several instruments on the bars they all have */
function align(cs: Candle[][]): { t: number[]; c: number[][] } {
  const maps = cs.map((x) => new Map(x.map((k) => [k.t, k.c])));
  const t = (cs[0] ?? []).map((k) => k.t).filter((x) => maps.every((m) => m.has(x)));
  return { t, c: maps.map((m) => t.map((x) => m.get(x)!)) };
}

function Plot({ draw, deps, label }: { draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void; deps: unknown[]; label: string }) {
  const cv = useCanvas(() => poke());
  const poke = useRaf(
    () => {
      const ci = cv.get();
      if (!ci) return;
      clear(ci.ctx, ci.w, ci.h);
      draw(ci.ctx, ci.w, ci.h);
    },
    () => false,
    10,
  );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => poke(), [...deps, poke]);
  return (
    <div className="canvas-host">
      <canvas ref={cv.ref} role="img" aria-label={label} />
    </div>
  );
}

const Cards = ({ rows }: { rows: [string, ReactNode, string?][] }) => (
  <div className="grid-cards" style={{ padding: 4, gridTemplateColumns: 'repeat(auto-fill, minmax(118px, 1fr))', gap: 4, flex: 'none' }}>
    {rows.map(([k, v, title]) => (
      <div key={k} className="card" title={title}>
        <div className="gauge-label">{k}</div>
        <div className="mono">{v}</div>
      </div>
    ))}
  </div>
);

const Ivl = ({ v, set, list = ['5m', '15m', '1h', '4h', '1d'] }: { v: string; set: (s: string) => void; list?: string[] }) => (
  <select value={v} onChange={(e) => set(e.target.value)} title="Bar size">
    {list.map((k) => (
      <option key={k}>{k}</option>
    ))}
  </select>
);

// ─────────────────────────────── PAIR ───────────────────────────────
export function PairsPanel({ p, update }: PanelProps) {
  const st = p.settings;
  const [a, setA] = useSetting(st, update, 'a', 'BINANCEF:ETHUSDT');
  const [b, setB] = useSetting(st, update, 'b', 'BINANCEF:BTCUSDT');
  const [ivl, setIvl] = useSetting(st, update, 'ivl', '1h');
  const [n, setN] = useSetting(st, update, 'n', 1500);
  const [win, setWin] = useSetting(st, update, 'window', 120);
  const [entry, setEntry] = useSetting(st, update, 'entry', 2);
  const [exit, setExit] = useSetting(st, update, 'exit', 0.5);
  const [stop, setStop] = useSetting(st, update, 'stop', 4);
  const [bps, setBps] = useSetting(st, update, 'bps', 7);
  const { data, err, loading } = useAsync(async () => align(await Promise.all([klines(a, ivl, n), klines(b, ivl, n)])), [a, b, ivl, n], 300_000);
  const same = klineSymbol(a).id === klineSymbol(b).id;
  const ok = !!data && !same && data.t.length > win + 20;
  const fit = useMemo(() => (ok ? fitPair(data!.c[0], data!.c[1]) : null), [data, ok]);
  const bt = useMemo(() => (ok ? pairBacktest(data!.c[0], data!.c[1], { window: win, entry, exit, stop, cost: bps / 10_000 }) : null), [data, ok, win, entry, exit, stop, bps]);
  const perf = useMemo(() => bt && perfMetrics(bt.equity, PPY(ivl)), [bt, ivl]);
  const wins = bt?.trades.filter((t) => t.ret > 0).length ?? 0;
  return (
    <>
      <div className="ptools">
        <SymbolPicker value={a} onChange={setA} /> <span className="dim">against</span> <SymbolPicker value={b} onChange={setB} />
        <Badge kind="calculated" />
        <Ivl v={ivl} set={setIvl} />
        <label>
          bars <Num value={n} min={200} max={8000} step={100} w={58} onChange={setN} />
        </label>
        <label title="Bars used for the hedge ratio and the z-score">
          window <Num value={win} min={20} max={2000} w={52} onChange={setWin} />
        </label>
        <label title="Enter when the z-score is this far from zero">
          in at z <Num value={entry} step={0.25} min={0.25} w={44} onChange={setEntry} />
        </label>
        <label title="Leave when it is back within this">
          out at z <Num value={exit} step={0.25} min={0} w={44} onChange={setExit} />
        </label>
        <label title="Give up beyond this z-score (0 = never)">
          stop z <Num value={stop} step={0.5} min={0} w={44} onChange={setStop} />
        </label>
        <label title="Fee and slippage for each unit traded, in hundredths of a percent">
          cost bp <Num value={bps} step={1} min={0} w={44} onChange={setBps} />
        </label>
      </div>
      {err && <div className="pad err">{err}</div>}
      {loading && !data && <div className="pad dim">Loading…</div>}
      {same && <div className="pad warn-t">Choose two different instruments.</div>}
      {data && !same && !ok && <div className="pad warn-t">Only {data.t.length} bars in common; the window needs more.</div>}
      {data && fit && bt && (
        <>
          <Cards
            rows={[
              ['z-score now', f2(bt.z[bt.z.length - 1])],
              ['Hedge ratio now', f2(bt.beta[bt.beta.length - 1], 3), 'Move of the first (in %) that goes with 1% of the second, over the window'],
              ['Cointegration', egVerdict(fit.adf?.t ?? NaN), `Engle–Granger test on the whole sample: t = ${f2(fit.adf?.t ?? NaN)}, ${fit.adf?.lags} lags (5% level: −3.34)`],
              ['Half-life', isFinite(fit.halfLife) ? `${fit.halfLife.toFixed(0)} bars` : 'does not revert', 'How long a deviation takes to halve'],
              ['R²', f2(fit.r2, 3)],
              ['Result after costs', pc(bt.equity[bt.equity.length - 1] - 1)],
              ['Sharpe', f2(perf?.sharpe ?? NaN)],
              ['Deepest fall', pc(perf?.maxDD ?? NaN)],
              ['Trades / won', `${bt.trades.length} / ${bt.trades.length ? Math.round((wins / bt.trades.length) * 100) : 0}%`],
            ]}
          />
          <Plot
            label="z-score of the spread and the back-test equity"
            deps={[bt, data]}
            draw={(ctx, w, h) => {
              const t = data.t;
              const xFmt = (v: number) => (ivl === '1d' ? fmtDate(v).slice(2, 7) : fmtDate(v).slice(5));
              xyChart(ctx, { x: 0, y: 0, w, h: h * 0.55 }, [{ xs: t, ys: bt.z, color: C.acc }], { xFmt, zeroLine: true, title: 'z-score of the spread', yMarks: [entry, -entry].map((y) => ({ y, color: C.acc2 })) });
              xyChart(ctx, { x: 0, y: h * 0.55, w, h: h * 0.45 }, [{ xs: t, ys: bt.equity.map((x) => (x - 1) * 100), color: C.buy, width: 1.6 }], { xFmt, yFmt: (v) => v.toFixed(1) + '%', zeroLine: true, title: 'back-test after costs (funding not included)' });
            }}
          />
          <div className="pad dim">Signals use only the bars up to them and fill at that close; real fills on two markets are worse. The cointegration test covers the whole sample: it describes the past.</div>
        </>
      )}
    </>
  );
}

// ─────────────────────────────── VOLF ───────────────────────────────
export function VolForecastPanel({ p, update }: PanelProps) {
  const symbol = useSymbol(p);
  const st = p.settings;
  const [ivl, setIvl] = useSetting(st, update, 'ivl', '1d');
  const [ahead, setAhead] = useSetting(st, update, 'ahead', 30);
  const { data, err, loading } = useAsync(() => klines(symbol, ivl, 2000), [symbol, ivl], 600_000);
  const m = useMemo(() => {
    if (!data || data.length < 120) return null;
    const r = logReturns(data.map((c) => c.c));
    const g = garchFit(r);
    if (!g) return null;
    const h = garchVar(r, g);
    return { r, g, h, f: garchAhead(g, h[h.length - 1], ahead), score: scoreForecasts(r), fan: simulate(r, g, ahead, 2000, 7), ahead };
  }, [data, ahead]);
  const ann = (v: number) => Math.sqrt(v * PPY(ivl));
  const last = data?.length ? data[data.length - 1].c : NaN;
  const pers = m ? m.g.alpha + m.g.beta : NaN;
  const total = m ? Math.sqrt(m.f.reduce((x, y) => x + y, 0)) : NaN;
  return (
    <>
      <div className="ptools">
        <SymbolPicker value={symbol} onChange={(id) => setPanelSymbol(p, id)} />
        <Badge kind="calculated" />
        <Ivl v={ivl} set={setIvl} list={['15m', '1h', '4h', '1d']} />
        <label>
          bars ahead <Num value={ahead} min={2} max={200} w={50} onChange={setAhead} />
        </label>
      </div>
      {err && <div className="pad err">{err}</div>}
      {loading && !data && <div className="pad dim">Loading…</div>}
      {data && !m && <div className="pad warn-t">Too little history for a forecast ({data.length} bars).</div>}
      {data && m && (
        <>
          <Cards
            rows={[
              ['Next bar', `±${pc(Math.sqrt(m.h[m.h.length - 1]), 2)}`, 'Expected size of the next move (one standard deviation)'],
              ['Annualised now', pc(ann(m.h[m.h.length - 1]), 0)],
              ['Long-run level', pc(ann(m.g.lr), 0)],
              [`Over ${m.ahead} bars`, `±${pc(total)}`, 'One standard deviation of the total move'],
              ['α + β', f2(pers, 3), `α ${f2(m.g.alpha, 3)}, β ${f2(m.g.beta, 3)}: how long shocks last`],
              ['Shock half-life', pers > 0 && pers < 1 ? `${(-Math.LN2 / Math.log(pers)).toFixed(0)} bars` : '—'],
              [`90% range in ${m.ahead}`, `${(last * (1 + m.fan.q[0][m.ahead - 1])).toPrecision(5)} – ${(last * (1 + m.fan.q[4][m.ahead - 1])).toPrecision(5)}`],
              ['Chance of −10%', pc(m.fan.final.filter((x) => x <= -0.1).length / m.fan.final.length), 'Share of the simulated paths ending at least 10% lower'],
            ]}
          />
          <Plot
            label="Volatility history and forecast, and the simulated price range"
            deps={[m, data]}
            draw={(ctx, w, h) => {
              const k = Math.max(0, m.h.length - 400);
              const t = data.slice(1).map((c) => c.t),
                step = INTERVAL_MS[ivl];
              const ft = m.f.map((_, i) => t[t.length - 1] + (i + 1) * step);
              const xFmt = (v: number) => fmtDate(v).slice(5);
              xyChart(
                ctx,
                { x: 0, y: 0, w, h: h * 0.48 },
                [
                  { xs: t.slice(k), ys: m.r.slice(k).map((x) => ann(x * x) * 100), color: '#2c3442', bars: true },
                  { xs: t.slice(k), ys: m.h.slice(k, m.r.length).map((v) => ann(v) * 100), color: C.acc, width: 1.6 },
                  { xs: ft, ys: m.f.map((v) => ann(v) * 100), color: C.acc2, width: 2 },
                ],
                { xFmt, yFmt: (v) => v.toFixed(0) + '%', title: 'GARCH volatility, annualised (teal), forecast (amber); grey = size of each move' },
              );
              const past = data.slice(Math.max(0, data.length - Math.max(60, m.ahead * 2)));
              const q = (i: number, color: string, dash?: number[]) => ({ xs: [past[past.length - 1].t, ...ft], ys: [last, ...m.fan.q[i].map((x) => last * (1 + x))], color, dash });
              xyChart(ctx, { x: 0, y: h * 0.5, w, h: h * 0.5 }, [{ xs: past.map((c) => c.t), ys: past.map((c) => c.c), color: '#e0e0e0' }, q(0, '#8a97aa'), q(1, '#8f7bff'), q(2, C.acc2, [4, 4]), q(3, '#8f7bff'), q(4, '#8a97aa')], { xFmt, title: 'price, and where 50% (violet) and 90% (grey) of 2,000 simulated paths stay; no direction assumed' });
            }}
          />
          {m.score && (
            <div className="scroll" style={{ maxHeight: 140, flex: 'none' }}>
              <table className="t">
                <caption style={{ textAlign: 'left', fontSize: 10.5, color: 'var(--tx3)', padding: '2px 4px' }}>Forecasts of the last {m.score.n} bars from a model fitted on the bars before them; best first</caption>
                <thead>
                  <tr>
                    <th scope="col">Method</th>
                    <th scope="col" title="Forecast error (QLIKE); lower is better">
                      Error
                    </th>
                    <th scope="col" title="1 = right on average; above 1 = moves were larger than forecast">
                      Realised ÷ forecast
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {m.score.rows.map((x) => (
                    <tr key={x.name}>
                      <th scope="row">{x.name}</th>
                      <td>{f2(x.qlike, 4)}</td>
                      <td>{f2(x.ratio)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </>
  );
}

// ─────────────────────────────── ALLOC ───────────────────────────────
const ALL: Method[] = ['equal', 'minvar', 'sharpe', 'riskparity'];
export function AllocPanel({ p, update }: PanelProps) {
  const st = p.settings;
  const [basket, setBasket] = useSetting(st, update, 'basket', 'BTC ETH SOL BNB XRP');
  const [txt, setTxt] = useState(basket);
  const [view, setView] = useSetting<'test' | 'frontier' | 'pca'>(st, update, 'view', 'test');
  const [n, setN] = useSetting(st, update, 'n', 1000);
  const [win, setWin] = useSetting(st, update, 'win', 180);
  const [every, setEvery] = useSetting(st, update, 'every', 30);
  const [bps, setBps] = useSetting(st, update, 'bps', 10);
  const ids = useMemo(() => [...new Set(basket.toUpperCase().split(/[\s,]+/).filter(Boolean))].slice(0, 15), [basket]);
  const { data, err, loading } = useAsync(
    async () => {
      const got = await Promise.all(ids.map((b) => klines(`BINANCE:${b}USDT`, '1d', n).then((c) => [b, c] as const).catch(() => [b, [] as Candle[]] as const)));
      const fine = got.filter(([, c]) => c.length > 60);
      return { names: fine.map(([b]) => b), missing: got.filter(([, c]) => c.length <= 60).map(([b]) => b), ...align(fine.map(([, c]) => c)) };
    },
    [ids.join(), n],
    3_600_000,
  );
  const m = useMemo(() => {
    if (!data || data.names.length < 2 || data.t.length < win + 30) return null;
    const r = data.c.map(simpleReturns);
    const recent = r.map((x) => x.slice(-win));
    const M = covMatrix(recent);
    const mu = recent.map(mean);
    return {
      rows: ALL.map((k) => {
        const test = allocTest(k, r, win, every, bps / 10_000);
        const w = weights(k, recent);
        return { k, test, w, risk: riskShares(w, M), perf: perfMetrics(test.equity, 365), ret: w.reduce((s, x, i) => s + x * mu[i], 0), vol: portVol(w, M) };
      }),
      fr: frontier(recent),
      pca: pca(recent),
      single: recent.map((x) => ({ ret: mean(x), vol: std(x) })),
    };
  }, [data, win, every, bps]);
  return (
    <>
      <div className="ptools">
        <input value={txt} onChange={(e) => setTxt(e.target.value)} onBlur={() => setBasket(txt)} onKeyDown={(e) => e.key === 'Enter' && setBasket(txt)} style={{ width: 200 }} title="Assets, separated by spaces (daily spot prices on Binance)" aria-label="Assets" />
        <Badge kind="calculated" />
        <Seg value={view} options={['test', 'frontier', 'pca']} labels={{ test: 'Walk-forward', frontier: 'Frontier', pca: 'Common factors' }} onChange={setView} label="View" />
        <label>
          days <Num value={n} min={200} max={3000} step={100} w={56} onChange={setN} />
        </label>
        <label title="Days used to work out the weights">
          window <Num value={win} min={30} max={730} w={50} onChange={setWin} />
        </label>
        <label title="Days between rebalances">
          every <Num value={every} min={1} max={365} w={44} onChange={setEvery} />
        </label>
        <label title="Cost for each unit traded, in hundredths of a percent">
          cost bp <Num value={bps} min={0} w={44} onChange={setBps} />
        </label>
      </div>
      {err && <div className="pad err">{err}</div>}
      {loading && !data && <div className="pad dim">Loading…</div>}
      {data && data.missing.length > 0 && <div className="pad warn-t">No usable history for {data.missing.join(', ')}.</div>}
      {data && !m && <div className="pad warn-t">Needs at least two assets with {win + 30} days in common ({data.t.length} now).</div>}
      {data && m && (
        <>
          <Plot
            label="Portfolio research chart; figures in the table below"
            deps={[m, view]}
            draw={(ctx, w, h) => {
              const key = (items: [string, string][]) => {
                ctx.font = `10px ${MONO}`;
                ctx.textAlign = 'left';
                ctx.textBaseline = 'top';
                items.forEach(([t, c], i) => {
                  ctx.fillStyle = c;
                  ctx.fillText(t, 8, 18 + i * 13);
                });
              };
              if (view === 'test') {
                const t = data.t.slice(win); // equity[0] is the close before the first day held
                xyChart(ctx, { x: 0, y: 0, w, h }, m.rows.map((x, i) => ({ xs: t, ys: x.test.equity.map((v) => (v - 1) * 100), color: SERIES_COLORS[i], width: 1.5 })), { xFmt: (v) => fmtDate(v).slice(2, 7), yFmt: (v) => v.toFixed(0) + '%', zeroLine: true, title: 'weights from the past only, rebalanced, after costs' });
                key(m.rows.map((x, i) => [`${METHODS[x.k]} ${((x.test.equity[x.test.equity.length - 1] - 1) * 100).toFixed(0)}%`, SERIES_COLORS[i]]));
              } else if (view === 'frontier') {
                const A = (x: number) => x * 365 * 100,
                  V = (x: number) => x * Math.sqrt(365) * 100;
                const pts = [...m.single.map((s, i) => ({ x: V(s.vol), y: A(s.ret), t: data.names[i], c: '#e0e0e0' })), ...m.rows.map((x, i) => ({ x: V(x.vol), y: A(x.ret), t: METHODS[x.k], c: SERIES_COLORS[i] }))];
                // points drawn as short thick lines
                const sx = (Math.max(...pts.map((q) => q.x)) - Math.min(...pts.map((q) => q.x)) || 1) * 0.006;
                xyChart(ctx, { x: 0, y: 0, w, h }, [{ xs: m.fr.map((f) => V(f.vol)), ys: m.fr.map((f) => A(f.ret)), color: '#8a97aa', width: 2 }, ...pts.map((q) => ({ xs: [q.x - sx, q.x + sx], ys: [q.y, q.y], color: q.c, width: 7 }))], { xFmt: (v) => v.toFixed(0) + '%', yFmt: (v) => v.toFixed(0) + '%', title: `past return (up) against volatility (right), a year, over the last ${win} days; line: best mixes` });
                key(pts.map((q) => [`${q.t}: ${q.y.toFixed(0)}% at ${q.x.toFixed(0)}%`, q.c]));
              } else {
                const k = Math.min(3, m.pca.share.length);
                const rowH = Math.min(26, (h - 40) / data.names.length),
                  colW = (w - 70) / k;
                ctx.font = `10px ${MONO}`;
                ctx.textBaseline = 'middle';
                ctx.textAlign = 'left';
                for (let c = 0; c < k; c++) {
                  const left = 60 + c * colW;
                  ctx.fillStyle = C.tx2;
                  ctx.fillText(`factor ${c + 1}: ${(m.pca.share[c] * 100).toFixed(0)}% of all movement`, left, 14);
                  data.names.forEach((nm, i) => {
                    const y = 30 + i * rowH,
                      v = m.pca.loadings[c][i],
                      x0 = left + 40 + (colW - 50) * 0.4;
                    if (!c) {
                      ctx.fillStyle = C.tx2;
                      ctx.fillText(nm, 10, y + rowH / 2);
                    }
                    const len = v * (colW - 50) * 0.4;
                    ctx.fillStyle = v >= 0 ? C.buyA(0.7) : C.sellA(0.7);
                    ctx.fillRect(Math.min(x0, x0 + len), y + 2, Math.abs(len), rowH - 4);
                    ctx.fillStyle = C.tx3;
                    ctx.fillText(v.toFixed(2), left, y + rowH / 2);
                  });
                }
              }
            }}
          />
          <div className="scroll" style={{ maxHeight: 190, flex: 'none' }}>
            <table className="t">
              <caption style={{ textAlign: 'left', fontSize: 10.5, color: 'var(--tx3)', padding: '2px 4px' }}>
                Weights from the last {win} days (share of the risk in brackets), and how each method did walking forward over {data.t.length - 1 - win} days
              </caption>
              <thead>
                <tr>
                  {['Method', ...data.names, 'A year', 'Volatility', 'Sharpe', 'Deepest fall', 'Turnover'].map((x) => (
                    <th key={x} scope="col">
                      {x}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {m.rows.map((x) => (
                  <tr key={x.k}>
                    <th scope="row">{METHODS[x.k]}</th>
                    {x.w.map((v, i) => (
                      <td key={i}>
                        {pc(v, 0)} <span className="dim">({pc(x.risk[i], 0)})</span>
                      </td>
                    ))}
                    <td className={x.perf.cagr >= 0 ? 'buy-t' : 'sell-t'}>{pc(x.perf.cagr, 0)}</td>
                    <td>{pc(x.perf.volAnn, 0)}</td>
                    <td>{f2(x.perf.sharpe)}</td>
                    <td>{pc(x.perf.maxDD, 0)}</td>
                    <td>{f2(x.test.turnover, 1)}×</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}

// ─────────────────────────────── EVNT ───────────────────────────────
export const EVENT_EXAMPLES: [string, string][] = [
  ['RSI below 30', 'rsi(close, 14) < 30'],
  ['New 50-bar high', 'close > highest(high, 50)[1]'],
  ['Very large volume', 'zscore(volume, 100) > 3'],
  ['Heavy selling (delta)', 'zscore(delta, 100) < -3'],
  ['Moving averages cross up', 'crossover(ema(close, 20), ema(close, 50))'],
];
export function EventStudyPanel({ p, update }: PanelProps) {
  const symbol = useSymbol(p);
  const st = p.settings;
  const [src, setSrc] = useSetting(st, update, 'src', EVENT_EXAMPLES[0][1]);
  const [txt, setTxt] = useState(src);
  const [ivl, setIvl] = useSetting(st, update, 'ivl', '1h');
  const [n, setN] = useSetting(st, update, 'n', 5000);
  const [H, setH] = useSetting(st, update, 'h', 24);
  const [edge, setEdge] = useSetting(st, update, 'edge', true);
  const [apart, setApart] = useSetting(st, update, 'apart', true);
  const [dir, setDir] = useSetting<'up' | 'down'>(st, update, 'dir', 'up');
  useEffect(() => setTxt(src), [src]);
  const { data, err, loading } = useAsync(() => klines(symbol, ivl, n), [symbol, ivl, n], 600_000);
  const res = useMemo((): { s?: ReturnType<typeof eventStudy>; error?: string } => {
    if (!data) return {};
    if (data.length < H + 50) return { error: `Only ${data.length} bars: too few to follow ${H}.` };
    const bad = validate(src);
    if (bad) return { error: bad };
    try {
      const d = { o: data.map((c) => c.o), h: data.map((c) => c.h), l: data.map((c) => c.l), c: data.map((c) => c.c), v: data.map((c) => c.v), vb: data.map((c) => c.vb ?? NaN), t: data.map((c) => c.t) };
      return { s: eventStudy(d.c, compile(src)(d), H, { edge, apart, dir: dir === 'up' ? 1 : -1 }) };
    } catch (e: any) {
      return { error: String(e?.message ?? e) };
    }
  }, [data, src, H, edge, apart, dir]);
  const s = res.s ?? null;
  const end = s?.rows[s.rows.length - 1];
  const marks = s ? [...new Set([1, 2, 3, 5, 8, 12, 18, 24, 36, 48, 72, 100, 150, 200, s.rows.length].filter((h) => h <= s.rows.length))].sort((x, y) => x - y) : [];
  return (
    <>
      <div className="ptools">
        <SymbolPicker value={symbol} onChange={(id) => setPanelSymbol(p, id)} />
        <Badge kind="calculated" />
        <Ivl v={ivl} set={setIvl} />
        <label>
          bars <Num value={n} min={300} max={20_000} step={500} w={60} onChange={setN} />
        </label>
        <label title="How many bars to follow after each event">
          follow <Num value={H} min={1} max={300} w={46} onChange={setH} />
        </label>
        <Seg value={dir} options={['up', 'down']} labels={{ up: 'as a buy', down: 'as a sell' }} onChange={setDir} label="Direction" />
        <Check v={edge} set={setEdge} label="first bar only" title="Count only the first bar of each run of bars on which the condition is true" />
        <Check v={apart} set={setApart} label="no overlap" title="Leave out events that fall inside the window of the one before" />
      </div>
      <div className="ptools">
        <input value={txt} onChange={(e) => setTxt(e.target.value)} onBlur={() => setSrc(txt)} onKeyDown={(e) => e.key === 'Enter' && setSrc(txt)} style={{ flex: 1, minWidth: 220, fontFamily: MONO }} aria-label="Condition (Veltrix formula)" spellCheck={false} />
        <select value="" onChange={(e) => e.target.value && setSrc(e.target.value)} title="Examples">
          <option value="">examples…</option>
          {EVENT_EXAMPLES.map(([k, v]) => (
            <option key={k} value={v}>
              {k}
            </option>
          ))}
        </select>
      </div>
      {err && <div className="pad err">{err}</div>}
      {res.error && <div className="pad err">{res.error}</div>}
      {loading && !data && <div className="pad dim">Loading…</div>}
      {s && !s.at.length && <div className="pad warn-t">The condition was never true in these {data!.length.toLocaleString()} bars{s.skipped ? ` (apart from ${s.skipped} too close to the end)` : ''}.</div>}
      {s && end && s.at.length > 0 && (
        <>
          <Cards
            rows={[
              ['Events', `${s.at.length}${s.skipped ? ` (+${s.skipped} left out)` : ''}`],
              [`Average after ${end.h}`, `${end.mean >= 0 ? '+' : ''}${f2(end.mean)}%`],
              ['All bars', `${end.base >= 0 ? '+' : ''}${f2(end.base)}%`, 'The same measure over every bar: what happens anyway'],
              ['Gained', `${pc(end.up, 0)} (all ${pc(end.baseUp, 0)})`],
              ['t against all bars', f2(end.t), 'Beyond ±2 is unusual by chance; but trying many conditions finds some by luck'],
              ['Last event', fmtDateTime(data![s.at[s.at.length - 1]].t)],
            ]}
          />
          {s.at.length < 20 && <div className="pad warn-t">Only {s.at.length} events: too few to conclude anything.</div>}
          <Plot
            label="Average move after the event"
            deps={[s]}
            draw={(ctx, w, h) => {
              const xs = [0, ...s.rows.map((r) => r.h)];
              const z = (f: (r: ReturnType<typeof eventStudy>["rows"][0]) => number) => [0, ...s.rows.map(f)];
              xyChart(
                ctx,
                { x: 0, y: 0, w, h },
                [
                  ...s.paths.slice(-60).map((q) => ({ xs, ys: q, color: 'rgba(140,150,165,0.14)' })),
                  { xs, ys: z((r) => r.base), color: '#e0e0e0', dash: [4, 4] },
                  { xs, ys: z((r) => r.mean - 2 * r.se), color: '#8f7bff' },
                  { xs, ys: z((r) => r.mean + 2 * r.se), color: '#8f7bff' },
                  { xs, ys: z((r) => r.mean), color: C.acc, width: 2.4 },
                ],
                { xFmt: (v) => v.toFixed(0), yFmt: (v) => v.toFixed(1) + '%', zeroLine: true, title: 'move after the event (teal = average, violet = ±2 standard errors, dashed = all bars, grey = single events)', yRange: yRange(s) },
              );
            }}
          />
          <div className="scroll" style={{ maxHeight: 160, flex: 'none' }}>
            <table className="t">
              <thead>
                <tr>
                  {['Bars after', 'Average', '± 2 s.e.', 'All bars', 't', 'Gained', 'All gained'].map((x) => (
                    <th key={x} scope="col">
                      {x}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {marks.map((k) => {
                  const r = s.rows[k - 1];
                  return (
                    <tr key={k}>
                      <th scope="row">{k}</th>
                      <td className={r.mean >= 0 ? 'buy-t' : 'sell-t'}>{f2(r.mean, 3)}%</td>
                      <td>{f2(2 * r.se, 3)}</td>
                      <td>{f2(r.base, 3)}%</td>
                      <td>{f2(r.t)}</td>
                      <td>{pc(r.up, 0)}</td>
                      <td>{pc(r.baseUp, 0)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}

/** vertical range of the event chart: the average and its band, not the single events */
function yRange(s: { rows: { mean: number; se: number; base: number }[] }): [number, number] {
  let lo = 0,
    hi = 0;
  for (const r of s.rows) {
    const e = isFinite(r.se) ? 2.5 * r.se : 1;
    lo = Math.min(lo, r.mean - e, r.base);
    hi = Math.max(hi, r.mean + e, r.base);
  }
  return [lo - (hi - lo) * 0.3, hi + (hi - lo) * 0.3];
}
