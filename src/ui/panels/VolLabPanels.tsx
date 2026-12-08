/** OVME — option calculator. CONE — volatility cone, implied against realised volatility, implied probabilities. */
import { useEffect, useMemo, useState } from 'react';
import type { PanelProps } from './registry';
import { useAsync, useCanvas, useRaf, useSetting } from '../hooks';
import { C, MONO, clear, xyChart } from '../canvas/draw';
import { CurPick, expLabel, useChain } from './OptionsPanels';
import { expiries, smile, termStructure } from '../../options/analytics';
import { black76, impliedVol, ncdf, yearFrac, type OptType } from '../../options/blackscholes';
import { distQuantile, forwardVol, impliedDistribution, probAbove, rollingVol, volCone } from '../../options/volatility';
import { dvolHistory } from '../../data/deribit';
import { klinesHistory } from '../../data/binance';
import { logReturns, mean, quantile } from '../../quant/stats';
import { fmtDate, fmtUsd } from '../../core/format';
import { Badge, Num, Seg } from '../components/common';

const pc = (x: number, d = 1) => (isFinite(x) ? `${(x * 100).toFixed(d)}%` : '—');
const num = (x: number, d = 2) => (isFinite(x) ? x.toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: d }) : '—');

// ─────────────────────────────── OVME ───────────────────────────────
export function OptionCalcPanel({ p, update }: PanelProps) {
  const st = p.settings;
  const [cur, setCur] = useSetting(st, update, 'cur', 'BTC');
  const [type, setType] = useSetting<OptType>(st, update, 'type', 'C');
  const [exp, setExp] = useSetting(st, update, 'exp', 0);
  const [strike, setStrike] = useSetting(st, update, 'strike', 0);
  // typed-in values; empty = take the market's
  const [my, setMy] = useState<{ F?: number; days?: number; iv?: number; price?: number }>({});
  const [r, setR] = useSetting(st, update, 'r', 0);
  const [qty, setQty] = useSetting(st, update, 'qty', 1);
  const [grid, setGrid] = useSetting<'iv' | 'time'>(st, update, 'grid', 'iv');
  const { data, err } = useChain(cur);
  const now = Date.now();
  const exps = useMemo(() => (data ? expiries(data).filter((e) => e > Date.now()) : []), [data]);
  const e = exps.includes(exp) ? exp : exps[Math.min(exps.length - 1, 3)];
  const chain = (data ?? []).filter((o) => o.expiry === e && o.type === type).sort((a, b) => a.strike - b.strike);
  const fwd = chain[0]?.underlying ?? NaN;
  const near = chain.length ? chain.reduce((a, b) => (Math.abs(b.strike - fwd) < Math.abs(a.strike - fwd) ? b : a)) : null;
  const opt = chain.find((o) => o.strike === strike) ?? near;
  const K = opt?.strike ?? NaN;
  const F = my.F ?? fwd;
  const T = my.days !== undefined ? my.days / 365 : e ? yearFrac(now, e) : NaN;
  // a typed price sets the volatility; otherwise a typed or the market's volatility sets the price
  const ivOfPrice = my.price !== undefined ? impliedVol(type, my.price, F, K, T, r / 100) : NaN;
  const iv = my.price !== undefined ? ivOfPrice : my.iv !== undefined ? my.iv / 100 : (opt?.markIv ?? NaN);
  const g = black76(type, F, K, T, iv, r / 100);
  const usd = my.price ?? g.price;
  const be = type === 'C' ? K + usd : K - usd;
  const itm = type === 'C' ? ncdf(g.d2) : ncdf(-g.d2);
  const sd = iv * Math.sqrt(T);
  // probability of finishing beyond break-even, lognormal at this volatility
  const dbe = (Math.log(F / be) - (sd * sd) / 2) / sd;
  const pBe = be > 0 ? (type === 'C' ? ncdf(dbe) : ncdf(-dbe)) : 0;
  const moves = [-0.2, -0.1, -0.05, -0.02, 0, 0.02, 0.05, 0.1, 0.2],
    ivs = [-0.2, -0.1, 0, 0.1, 0.2],
    passed = [0, 0.25, 0.5, 0.75, 1];
  const worth = (m: number, k: number) => (grid === 'iv' ? black76(type, F * (1 + m), K, T, Math.max(0.01, iv + k), r / 100) : black76(type, F * (1 + m), K, T * (1 - k), iv, r / 100)).price;
  const bad = my.price !== undefined && !isFinite(ivOfPrice);
  const edit = (key: keyof typeof my, v: number) => setMy({ ...my, [key]: v, ...(key === 'iv' ? { price: undefined } : key === 'price' ? { iv: undefined } : {}) });
  const reset = () => setMy({});
  return (
    <>
      <div className="ptools">
        <CurPick v={cur} set={(v) => (setCur(v), reset())} />
        <Badge kind="calculated" />
        <Seg value={type} options={['C', 'P']} labels={{ C: 'Call', P: 'Put' }} onChange={(v) => (setType(v), reset())} label="Type" />
        <select value={e ?? ''} onChange={(ev) => (setExp(+ev.target.value), reset())} title="Expiry">
          {exps.map((x) => (
            <option key={x} value={x}>
              {expLabel(x)}
            </option>
          ))}
        </select>
        <select value={K || ''} onChange={(ev) => (setStrike(+ev.target.value), reset())} title="Strike">
          {chain.map((o) => (
            <option key={o.strike}>{o.strike}</option>
          ))}
        </select>
        <label>
          quantity <Num value={qty} step={1} w={48} onChange={setQty} />
        </label>
        <button onClick={reset} disabled={!Object.values(my).some((v) => v !== undefined)}>
          market values
        </button>
      </div>
      {err && <div className="pad err">{err}</div>}
      {!data && !err && <div className="pad dim">Loading options…</div>}
      {data && !opt && <div className="pad warn-t">No options listed for {cur}.</div>}
      {opt && (
        <div className="grow scroll">
          <div className="ptools">
            <label title="Forward price for this expiry">
              forward <Num value={+F.toFixed(2)} step={10} w={84} onChange={(v) => edit('F', v)} />
            </label>
            <label>
              days left <Num value={+(T * 365).toFixed(3)} step={1} min={0} w={64} onChange={(v) => edit('days', v)} />
            </label>
            <label title="Implied volatility, % a year. Typing it sets the price.">
              IV % <Num value={+(iv * 100).toFixed(2) || 0} step={1} min={0.1} w={60} onChange={(v) => edit('iv', v)} />
            </label>
            <label title="Price in US dollars. Typing it sets the implied volatility.">
              price $ <Num value={+usd.toFixed(2)} step={10} min={0} w={84} onChange={(v) => edit('price', v)} />
            </label>
            <label title="Interest rate, % a year">
              rate % <Num value={r} step={0.5} w={48} onChange={setR} />
            </label>
            {bad && <span className="warn-t">no volatility gives this price (below its intrinsic value or above the forward)</span>}
          </div>
          <div className="grid-cards" style={{ padding: 4, gridTemplateColumns: 'repeat(auto-fill, minmax(112px, 1fr))', gap: 4 }}>
            {(
              [
                ['Price', `$${num(usd * qty)}`],
                [`Price (${cur})`, num((usd / F) * qty, 5)],
                ['Market bid / ask', `${isFinite(opt.bid) ? opt.bid : '—'} / ${isFinite(opt.ask) ? opt.ask : '—'}`],
                ['Time value', `$${num((usd - Math.max(0, type === 'C' ? F - K : K - F)) * qty)}`],
                ['Break-even at expiry', `$${num(be, 0)}`],
                ['Finishes in the money', pc(itm)],
                ['Beyond break-even', pc(pBe)],
                ['±1σ at expiry', `${num(F * Math.exp(-sd), 0)} – ${num(F * Math.exp(sd), 0)}`],
                ['Delta', num(g.delta * qty, 4)],
                ['Gamma per $', num(g.gamma * qty, 7)],
                ['Vega per vol point', `$${num((g.vega / 100) * qty)}`],
                ['Theta per day', `$${num((g.theta / 365) * qty)}`],
                ['Vanna per vol point', num((g.vanna / 100) * qty, 5)],
                ['Charm per day', num((g.charm / 365) * qty, 5)],
                ['Rho per 1%', `$${num((g.rho / 100) * qty)}`],
              ] as [string, string][]
            ).map(([k, v]) => (
              <div key={k} className="card">
                <div className="gauge-label">{k}</div>
                <div className="mono">{bad && k !== 'Market bid / ask' ? '—' : v}</div>
              </div>
            ))}
          </div>
          <div className="ptools">
            <span>Profit or loss against the price above, if the forward moves and</span>
            <Seg value={grid} options={['iv', 'time']} labels={{ iv: 'volatility changes', time: 'time passes' }} onChange={setGrid} label="Grid" />
          </div>
          <table className="t">
            <thead>
              <tr>
                <th scope="col">Forward</th>
                {(grid === 'iv' ? ivs : passed).map((k) => (
                  <th key={k} scope="col">
                    {grid === 'iv' ? `IV ${pc(Math.max(0.01, iv + k), 0)}` : k === 1 ? 'at expiry' : `${num(T * 365 * (1 - k), 1)} days left`}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {moves.map((m) => (
                <tr key={m}>
                  <th scope="row">
                    {num(F * (1 + m), 0)}{' '}
                    <span className="dim">
                      ({m > 0 ? '+' : ''}
                      {(m * 100).toFixed(0)}%)
                    </span>
                  </th>
                  {(grid === 'iv' ? ivs : passed).map((k) => {
                    const v = (worth(m, k) - usd) * qty;
                    return (
                      <td key={k} className={v >= 0 ? 'buy-t' : 'sell-t'}>
                        {isFinite(v) ? `${v >= 0 ? '+' : '−'}${fmtUsd(Math.abs(v))}` : '—'}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <div className="pad dim">Black-76, European exercise (as on Deribit). Probabilities assume a lognormal price at this volatility; they are what the option price implies, not a forecast.</div>
        </div>
      )}
    </>
  );
}

// ─────────────────────────────── CONE ───────────────────────────────
type CView = 'cone' | 'vrp' | 'dist';
export function VolConePanel({ p, update }: PanelProps) {
  const st = p.settings;
  const [cur, setCur] = useSetting(st, update, 'cur', 'BTC');
  const [view, setView] = useSetting<CView>(st, update, 'view', 'cone');
  const [exp, setExp] = useSetting(st, update, 'exp', 0);
  const [level, setLevel] = useSetting(st, update, 'level', 0);
  const { data, err } = useChain(cur);
  const cs = useAsync(() => klinesHistory(`BINANCE:${cur}USDT`, '1d', 1500), [cur], 3_600_000);
  const dv = useAsync(() => (cur === 'SOL' ? Promise.resolve([]) : dvolHistory(cur, 1000)), [cur], 3_600_000);
  const daily = useMemo(() => (cs.data ?? []).slice(0, -1), [cs.data]); // today's candle is not finished
  const ret = useMemo(() => logReturns(daily.map((c) => c.c)), [daily]);
  const cone = useMemo(() => volCone(ret), [ret]);
  const term = useMemo(() => (data ? termStructure(data, Date.now()).filter((t) => t.T > 2 / 365) : []), [data]);
  const exps = useMemo(() => (data ? expiries(data).filter((x) => x - Date.now() > 6 * 3600_000) : []), [data]);
  const e = exps.includes(exp) ? exp : exps[Math.min(exps.length - 1, 4)];
  const dist = useMemo(() => {
    const F = data?.find((o) => o.expiry === e)?.underlying;
    if (!data || !e || !F) return null;
    const d = impliedDistribution(smile(data, e).map((q) => ({ strike: q.strike, iv: q.iv })), F, yearFrac(Date.now(), e));
    return d && { d, F };
  }, [data, e]);
  // implied volatility (DVOL, 30 days) against what was then realised over the next 30 days
  const vrp = useMemo(() => {
    const fw = new Map<number, number>(),
      bk = new Map<number, number>();
    const f = forwardVol(ret, 30),
      b = rollingVol(ret, 30);
    ret.forEach((_, i) => {
      const t = daily[i + 1].t;
      fw.set(t, f[i]);
      bk.set(t, b[i]);
    });
    const rows = ((dv.data ?? []) as { t: number; c: number }[]).map((x) => {
      const t = Math.floor(x.t / 86_400_000) * 86_400_000;
      return { t, iv: x.c / 100, fwd: fw.get(t) ?? NaN, back: bk.get(t) ?? NaN };
    });
    return { rows, done: rows.filter((x) => isFinite(x.fwd)) };
  }, [dv.data, ret, daily]);
  const canvas = useCanvas(() => poke());
  const poke = useRaf(() => draw(), () => false, 4);
  useEffect(() => poke(), [data, view, cone, term, vrp, dist, level, poke]);
  function draw() {
    const ci = canvas.get();
    if (!ci) return;
    const { ctx, w, h } = ci;
    clear(ctx, w, h);
    if (view === 'cone') {
      if (!cone.length) return;
      // square-root spacing of days keeps the short horizons apart
      const X = cone.map((c) => Math.sqrt(c.days));
      const maxD = cone[cone.length - 1].days;
      const it = term.filter((t) => t.T * 365 <= maxD * 1.1 && t.T * 365 >= 5);
      const s = (k: 'min' | 'q10' | 'q25' | 'med' | 'q75' | 'q90' | 'max' | 'now', color: string, dash?: number[], width?: number) => ({ xs: X, ys: cone.map((c) => c[k] * 100), color, dash, width });
      xyChart(ctx, { x: 0, y: 0, w, h }, [s('min', '#4a5568', [2, 3]), s('q10', '#718096'), s('q25', '#8f7bff'), s('med', '#e0e0e0', [], 1.8), s('q75', '#8f7bff'), s('q90', '#718096'), s('max', '#4a5568', [2, 3]), s('now', C.acc, [], 2.4), { xs: it.map((t) => Math.sqrt(t.T * 365)), ys: it.map((t) => t.atmIv * 100), color: C.acc2, width: 2.4 }], {
        xFmt: (v) => `${Math.round(v * v)}d`,
        yFmt: (v) => v.toFixed(0) + '%',
      });
      legend(ctx, w, [['realised now', C.acc], ['implied now (at the money)', C.acc2], ['median of the past', '#e0e0e0'], ['middle half', '#8f7bff'], ['10–90%', '#718096'], ['lowest / highest', '#6b7688']]);
    } else if (view === 'vrp') {
      const r = vrp.rows;
      xyChart(
        ctx,
        { x: 0, y: 0, w, h: h * 0.6 },
        [
          { xs: r.map((x) => x.t), ys: r.map((x) => x.iv * 100), color: C.acc2 },
          { xs: r.map((x) => x.t), ys: r.map((x) => x.back * 100), color: C.acc },
        ],
        { xFmt: (t) => fmtDate(t).slice(2, 7), yFmt: (v) => v.toFixed(0) + '%' },
      );
      legend(ctx, w, [['DVOL (implied, next 30 days)', C.acc2], ['realised, past 30 days', C.acc]]);
      xyChart(ctx, { x: 0, y: h * 0.6, w, h: h * 0.4 }, [{ xs: r.map((x) => x.t), ys: r.map((x) => (x.iv - x.fwd) * 100), color: C.buy, bars: true }], { xFmt: (t) => fmtDate(t).slice(2, 7), yFmt: (v) => v.toFixed(0), title: 'implied minus what the next 30 days realised, vol points (above zero: options were dear)' });
    } else if (dist) {
      const { d, F } = dist;
      const lo = distQuantile(d, 0.005),
        hi = distQuantile(d, 0.995);
      const ix = d.x.map((x, i) => [x, i] as const).filter(([x]) => x >= lo && x <= hi).map(([, i]) => i);
      xyChart(ctx, { x: 0, y: 0, w, h }, [{ xs: ix.map((i) => d.x[i]), ys: ix.map((i) => d.pdf[i] * F), color: C.acc, fill: true, width: 1.8 }], {
        xFmt: (v) => (v >= 10_000 ? (v / 1000).toFixed(0) + 'k' : v.toFixed(0)),
        yFmt: () => '',
        zeroLine: true,
        xMarks: [{ x: F, color: '#ffffff', label: 'forward' }, ...(level > 0 ? [{ x: level, color: C.acc2, label: `${pc(probAbove(d, level))} above` }] : []), { x: distQuantile(d, 0.1), color: '#8a97aa', label: '10%' }, { x: distQuantile(d, 0.9), color: '#8a97aa', label: '90%' }],
      });
    }
  }
  const K = level > 0 ? level : dist ? Math.round(dist.F) : 0;
  const prem = vrp.done.map((x) => x.iv - x.fwd);
  return (
    <>
      <div className="ptools">
        <CurPick v={cur} set={setCur} />
        <Badge kind="calculated" />
        <Seg value={view} options={['cone', 'vrp', 'dist']} labels={{ cone: 'Volatility cone', vrp: 'Implied vs realised', dist: 'Implied probabilities' }} onChange={setView} label="View" />
        {view === 'dist' && (
          <>
            <select value={e ?? ''} onChange={(ev) => setExp(+ev.target.value)} title="Expiry">
              {exps.map((x) => (
                <option key={x} value={x}>
                  {expLabel(x)}
                </option>
              ))}
            </select>
            <label>
              level <Num value={K} step={100} min={0} w={76} onChange={setLevel} />
            </label>
          </>
        )}
      </div>
      {(err || cs.err) && <div className="pad err">{err || cs.err}</div>}
      <div className="canvas-host">
        <canvas ref={canvas.ref} role="img" aria-label="Volatility research chart; the main figures are listed below" />
      </div>
      <div className="ptools mono">
        {view === 'cone' && cone.map((c) => <span key={c.days} title={`${c.n} overlapping windows`}>{`${c.days}d: ${pc(c.now, 0)} (80% of the time ${pc(c.q10, 0)}–${pc(c.q90, 0)})`}</span>)}
        {view === 'vrp' &&
          (cur === 'SOL' ? (
            <span className="dim">Deribit publishes no volatility index for SOL</span>
          ) : prem.length ? (
            <span>{`Implied was above what followed on ${pc(prem.filter((x) => x > 0).length / prem.length, 0)} of ${prem.length} days, by ${(mean(prem) * 100).toFixed(1)} points on average (worst day ${(quantile(prem, 0) * 100).toFixed(0)}). Days overlap: about ${Math.round(prem.length / 30)} independent months.`}</span>
          ) : (
            <span className="dim">loading…</span>
          ))}
        {view === 'dist' && dist && (
          <>
            <span>above {K.toLocaleString()}: {pc(probAbove(dist.d, K))}</span>
            <span>below: {pc(1 - probAbove(dist.d, K))}</span>
            <span>half: {num(distQuantile(dist.d, 0.25), 0)} – {num(distQuantile(dist.d, 0.75), 0)}</span>
            <span>80%: {num(distQuantile(dist.d, 0.1), 0)} – {num(distQuantile(dist.d, 0.9), 0)}</span>
            <span className="dim">what option prices imply (they include a premium for protection), not a forecast; tails beyond {num(dist.d.quote[0], 0)}–{num(dist.d.quote[1], 0)} are extrapolated</span>
            {dist.d.bad > 0.02 && <span className="warn-t">quotes are noisy: {pc(dist.d.bad, 0)} of the raw probability was negative</span>}
          </>
        )}
      </div>
    </>
  );
}

function legend(ctx: CanvasRenderingContext2D, w: number, items: [string, string][]) {
  ctx.font = `10px ${MONO}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  items.forEach(([t, c], i) => {
    ctx.fillStyle = c;
    ctx.fillText(t, w - 66, 6 + i * 13);
  });
  ctx.textAlign = 'left';
}
