import { useEffect, useMemo, useState } from 'react';
import type { PanelProps } from './registry';
import { useAsync, useCanvas, useRaf, useSetting } from '../hooks';
import { C, MONO, SERIES_COLORS, clear, xyChart } from '../canvas/draw';
import { optionChain, optionTradeStream, recentOptionTrades, dvolHistory } from '../../data/deribit';
import { greekChain, expiries, smile, termStructure, gammaExposure, maxPain, putCallRatios, payoffCurve, positionGreeks, flowScore, ivAtStrike, DEALER_ASSUMPTIONS, type Greeked, type OptionTrade, type DealerAssumption, type Leg } from '../../options/analytics';
import { black76, yearFrac } from '../../options/blackscholes';
import { fmtDate, fmtPct, fmtTime, fmtUsd } from '../../core/format';
import { Badge, Check, Num, Seg } from '../components/common';
import { quantile } from '../../quant/stats';

// ───────────── shared chain cache (one poll per currency for all panels) ─────────────
const chainCache = new Map<string, { t: number; data: Greeked[]; p: Promise<Greeked[]> | null }>();
export async function getChain(cur: string, maxAgeMs = 30_000): Promise<Greeked[]> {
  const c = chainCache.get(cur);
  if (c && Date.now() - c.t < maxAgeMs) return c.data;
  if (c?.p) return c.p;
  const p = optionChain(cur as any).then((q) => {
    const g = greekChain(q, Date.now());
    chainCache.set(cur, { t: Date.now(), data: g, p: null });
    return g;
  });
  chainCache.set(cur, { t: c?.t ?? 0, data: c?.data ?? [], p });
  return p;
}
function useChain(cur: string) {
  return useAsync(() => getChain(cur), [cur], 30_000);
}

// live flow cache shared by OFLOW and GEX(flow)
const flowCache = new Map<string, { trades: OptionTrade[]; stop: () => void; ver: number }>();
function useFlow(cur: string) {
  const [ver, setVer] = useState(0);
  useEffect(() => {
    let f = flowCache.get(cur);
    if (!f) {
      const entry = { trades: [] as OptionTrade[], stop: () => {}, ver: 0 };
      flowCache.set(cur, entry);
      recentOptionTrades(cur, 1000)
        .then((t) => {
          entry.trades = [...t, ...entry.trades].sort((a, b) => a.ts - b.ts);
          entry.ver++;
        })
        .catch(() => {});
      entry.stop = optionTradeStream(cur, (t) => {
        entry.trades.push(t);
        if (entry.trades.length > 20000) entry.trades.splice(0, 5000);
        entry.ver++;
      });
      f = entry;
    }
    const t = setInterval(() => setVer(f!.ver), 1000);
    return () => clearInterval(t);
  }, [cur]);
  return { trades: flowCache.get(cur)?.trades ?? [], ver };
}

const CurPick = ({ v, set }: { v: string; set: (s: string) => void }) => <Seg value={v} options={['BTC', 'ETH', 'SOL']} onChange={set} />;
const expLabel = (e: number) => fmtDate(e).slice(2) + ` (${Math.max(0, (e - Date.now()) / 86400000).toFixed(e - Date.now() < 3 * 86400000 ? 1 : 0)}d)`;

// ─────────────────────────────── OMON ───────────────────────────────
export function OptionChainPanel({ p, update }: PanelProps) {
  const [cur, setCur] = useSetting(p.settings, update, 'cur', 'BTC');
  const [exp, setExp] = useSetting(p.settings, update, 'exp', 0);
  const [range, setRange] = useSetting(p.settings, update, 'range', 25);
  const [usd, setUsd] = useSetting(p.settings, update, 'usd', true);
  const { data, err, loading } = useChain(cur);
  const exps = useMemo(() => (data ? expiries(data) : []), [data]);
  const e = exps.includes(exp) ? exp : exps[Math.min(1, exps.length - 1)] ?? 0;
  const rows = useMemo(() => {
    if (!data) return [];
    const ex = data.filter((o) => o.expiry === e);
    const F = ex[0]?.underlying ?? 0;
    const ks = [...new Set(ex.map((o) => o.strike))].sort((a, b) => a - b);
    const atmI = ks.reduce((bi, k, i) => (Math.abs(k - F) < Math.abs(ks[bi] - F) ? i : bi), 0);
    return ks.slice(Math.max(0, atmI - range), atmI + range + 1).map((k) => ({ k, c: ex.find((o) => o.strike === k && o.type === 'C'), p: ex.find((o) => o.strike === k && o.type === 'P'), F }));
  }, [data, e, range]);
  const pc = data ? putCallRatios(data, e) : null;
  const mp = data ? maxPain(data, e) : null;
  const F = rows[0]?.F ?? NaN;
  const idx = data?.[0]?.index ?? NaN;
  const px = (o: Greeked | undefined, k: 'bid' | 'ask' | 'mark') => {
    if (!o || !isFinite(o[k])) return '—';
    return usd ? (o[k] * o.index).toFixed(0) : o[k].toFixed(4);
  };
  const cell = (o: Greeked | undefined, side: 'C' | 'P') => {
    if (!o) return [<td key={side + 'e'} colSpan={8} className="dim" />];
    const itm = side === 'C' ? o.strike < o.underlying : o.strike > o.underlying;
    const st = { background: itm ? 'rgba(90,169,255,0.05)' : undefined };
    const cells = [
      <td key="oi" style={st}>{o.oi ? o.oi.toFixed(0) : ''}</td>,
      <td key="v" style={st}>{o.volume ? o.volume.toFixed(0) : ''}</td>,
      <td key="g" style={st} className="dim">{(o.gamma * o.underlying * 0.01).toFixed(4)}</td>,
      <td key="d" style={st}>{o.delta.toFixed(2)}</td>,
      <td key="iv" style={{ ...st, color: 'var(--acc2)' }}>{(o.markIv * 100).toFixed(1)}</td>,
      <td key="b" style={{ ...st, color: 'var(--buy)' }}>{px(o, 'bid')}</td>,
      <td key="m" style={st}>{px(o, 'mark')}</td>,
      <td key="a" style={{ ...st, color: 'var(--sell)' }}>{px(o, 'ask')}</td>,
    ];
    return side === 'C' ? cells : cells.reverse();
  };
  return (
    <>
      <div className="ptools">
        <CurPick v={cur} set={setCur} />
        <Badge kind="live" title="Deribit chain (polled 30 s)" />
        <Badge kind="calculated" title="Greeks computed by Veltrix: Black-76 on mark IV, r = 0" />
        <select value={e} onChange={(x) => setExp(+x.target.value)}>
          {exps.map((x) => (
            <option key={x} value={x}>
              {expLabel(x)}
            </option>
          ))}
        </select>
        <label>
          ±strikes <Num value={range} min={3} max={80} w={46} onChange={setRange} />
        </label>
        <Check v={usd} set={setUsd} label="USD" title="Show premiums in USD (Deribit quotes in coin)" />
        <span className="grow" />
        <span className="mono dim">
          idx {idx.toFixed(0)} · fwd {F.toFixed(0)} · P/C OI {pc?.oi.toFixed(2)} vol {pc?.volume.toFixed(2)} · max pain {mp?.strike}
        </span>
      </div>
      <div className="grow scroll">
        {err && <div className="pad err">{err}</div>}
        {loading && !data && <div className="pad dim">Loading Deribit chain…</div>}
        <table className="t">
          <thead>
            <tr>
              <th>OI</th>
              <th>Vol</th>
              <th title="dollar gamma per 1% move">Γ$</th>
              <th>Δ</th>
              <th>IV</th>
              <th>Bid</th>
              <th>Mark</th>
              <th>Ask</th>
              <th style={{ textAlign: 'center', color: 'var(--acc)' }}>CALLS · Strike · PUTS</th>
              <th>Bid</th>
              <th>Mark</th>
              <th>Ask</th>
              <th>IV</th>
              <th>Δ</th>
              <th>Γ$</th>
              <th>Vol</th>
              <th>OI</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.k} style={{ borderTop: Math.abs(r.k - F) < (rows[1]?.k - rows[0]?.k || 1) / 2 ? '1px solid var(--acc)' : undefined }}>
                {cell(r.c, 'C')}
                <td style={{ textAlign: 'center', fontWeight: 600, background: 'var(--bg2)', color: r.k === mp?.strike ? 'var(--acc2)' : '#fff' }}>{r.k}</td>
                {cell(r.p, 'P')}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ─────────────────────────────── OVDV ───────────────────────────────
export function VolPanel({ p, update }: PanelProps) {
  const [cur, setCur] = useSetting(p.settings, update, 'cur', 'BTC');
  const [view, setView] = useSetting<'smile' | 'term' | 'surface' | 'dvol'>(p.settings, update, 'view', 'smile');
  const [xAxis, setXAxis] = useSetting<'strike' | 'moneyness' | 'delta'>(p.settings, update, 'xaxis', 'moneyness');
  const { data, err } = useChain(cur);
  const dv = useAsync(() => dvolHistory(cur === 'SOL' ? 'BTC' : cur, 365), [cur]);
  const canvas = useCanvas(() => poke());
  const poke = useRaf(() => draw(), () => false, 4);
  useEffect(() => poke(), [data, view, xAxis, dv.data, poke]);
  function draw() {
    const ci = canvas.get();
    if (!ci) return;
    const { ctx, w, h } = ci;
    clear(ctx, w, h);
    if (view === 'dvol') {
      const d = dv.data ?? [];
      const closes = d.map((x: any) => x.c);
      const last = closes[closes.length - 1];
      const lo = Math.min(...closes),
        hi = Math.max(...closes);
      const rank = (last - lo) / (hi - lo);
      const pct = closes.filter((c: number) => c <= last).length / closes.length;
      xyChart(ctx, { x: 0, y: 0, w, h: h - 20 }, [{ xs: d.map((x: any) => x.t), ys: closes, color: C.acc2, fill: true }], { xFmt: (t) => fmtDate(t).slice(5), title: `${cur === 'SOL' ? 'BTC' : cur} DVOL (30d implied vol index) — 1y`, yMarks: [{ y: last, color: C.acc, label: `now ${last?.toFixed(1)}` }] });
      ctx.fillStyle = C.tx2;
      ctx.font = `11px ${MONO}`;
      ctx.fillText(`IV rank ${(rank * 100).toFixed(0)}%   IV percentile ${(pct * 100).toFixed(0)}%   1y range ${lo.toFixed(1)}–${hi.toFixed(1)}`, 8, h - 6);
      return;
    }
    if (!data) return;
    const exps = expiries(data).filter((e) => e - Date.now() > 3600_000);
    if (view === 'smile') {
      const pick = exps.filter((_, i) => i % Math.max(1, Math.floor(exps.length / 6)) === 0).slice(0, 7);
      const series = pick.map((e, k) => {
        const s = smile(data, e);
        const xs = s.map((q) => (xAxis === 'strike' ? q.strike : xAxis === 'moneyness' ? q.moneyness * 100 : q.type === 'P' ? q.delta * 100 : 100 - q.delta * 100));
        return { xs, ys: s.map((q) => q.iv * 100), color: SERIES_COLORS[k % SERIES_COLORS.length] };
      });
      xyChart(ctx, { x: 0, y: 0, w, h }, series, { xFmt: (v) => (xAxis === 'strike' ? (v / 1000).toFixed(0) + 'k' : v.toFixed(0) + (xAxis === 'moneyness' ? '%' : 'Δ')), yFmt: (v) => v.toFixed(0) + '%', title: `IV smile (OTM wings) · x = ${xAxis === 'moneyness' ? 'ln(K/F) %' : xAxis === 'delta' ? 'put-delta scale (0..100)' : 'strike'}`, xRange: xAxis === 'moneyness' ? [-50, 50] : undefined });
      ctx.font = `10px ${MONO}`;
      pick.forEach((e, k) => {
        ctx.fillStyle = SERIES_COLORS[k % SERIES_COLORS.length];
        ctx.fillText(expLabel(e), 10, 22 + k * 13);
      });
    } else if (view === 'term') {
      const ts = termStructure(data, Date.now()).filter((t) => t.T > 1 / 365 / 24);
      const xs = ts.map((t) => t.T * 365);
      xyChart(ctx, { x: 0, y: 0, w, h: h * 0.6 }, [{ xs, ys: ts.map((t) => t.atmIv * 100), color: C.acc, width: 2 }], { xFmt: (v) => v.toFixed(0) + 'd', yFmt: (v) => v.toFixed(0) + '%', title: 'ATM IV term structure (days to expiry)' });
      xyChart(ctx, { x: 0, y: h * 0.6, w, h: h * 0.4 }, [
        { xs, ys: ts.map((t) => t.rr25 * 100), color: C.sell },
        { xs, ys: ts.map((t) => t.bf25 * 100), color: C.vio },
      ], { xFmt: (v) => v.toFixed(0) + 'd', yFmt: (v) => v.toFixed(1), zeroLine: true, title: '25Δ risk reversal (red, call−put) · 25Δ butterfly (violet), vol pts' });
    } else {
      // surface: rows = expiry, cols = moneyness buckets, colour = IV
      const ms = Array.from({ length: 21 }, (_, i) => -0.5 + i * 0.05);
      const grid = exps.slice(0, 14).map((e) => {
        const s = smile(data, e);
        const F = data.find((o) => o.expiry === e)!.underlying;
        return ms.map((m) => ivAtStrike(s, F * Math.exp(m)));
      });
      const all = grid.flat().filter(isFinite);
      const lo = Math.min(...all),
        hi = Math.max(...all);
      const left = 90,
        top = 22,
        cw = (w - left - 10) / ms.length,
        rh = (h - top - 24) / Math.max(1, grid.length);
      ctx.font = `9.5px ${MONO}`;
      grid.forEach((row, r) => {
        ctx.fillStyle = C.tx3;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(expLabel(exps[r]), left - 4, top + r * rh + rh / 2);
        row.forEach((v, c) => {
          if (!isFinite(v)) return;
          const f = (v - lo) / (hi - lo || 1);
          ctx.fillStyle = `hsl(${220 - f * 220},70%,${30 + f * 25}%)`;
          ctx.fillRect(left + c * cw, top + r * rh, cw - 1, rh - 1);
          if (cw > 34 && rh > 12) {
            ctx.fillStyle = '#fff';
            ctx.textAlign = 'center';
            ctx.fillText((v * 100).toFixed(0), left + c * cw + cw / 2, top + r * rh + rh / 2);
          }
        });
      });
      ctx.fillStyle = C.tx3;
      ctx.textAlign = 'center';
      ms.forEach((m, c) => c % 2 === 0 && ctx.fillText(`${(m * 100).toFixed(0)}%`, left + c * cw + cw / 2, h - 10));
      ctx.textAlign = 'left';
      ctx.fillStyle = C.tx2;
      ctx.fillText(`IV surface · x = ln(K/F) · IV ${(lo * 100).toFixed(0)}%–${(hi * 100).toFixed(0)}% (interpolated between listed strikes)`, left, 10);
    }
  }
  return (
    <>
      <div className="ptools">
        <CurPick v={cur} set={setCur} />
        <Badge kind="live" />
        <Seg value={view} options={['smile', 'term', 'surface', 'dvol']} onChange={setView} labels={{ smile: 'Smile', term: 'Term/Skew', surface: 'Surface', dvol: 'DVOL · IV rank' }} />
        {view === 'smile' && <Seg value={xAxis} options={['moneyness', 'strike', 'delta']} onChange={setXAxis} />}
      </div>
      <div className="canvas-host">
        <canvas ref={canvas.ref} />
        {err && <div className="overlay-msg err">{err}</div>}
      </div>
    </>
  );
}

// ─────────────────────────────── GEX ───────────────────────────────
export function GexPanel({ p, update }: PanelProps) {
  const [cur, setCur] = useSetting(p.settings, update, 'cur', 'BTC');
  const [assume, setAssume] = useSetting<DealerAssumption>(p.settings, update, 'assume', 'classic');
  const [metric, setMetric] = useSetting<'gex' | 'dex' | 'vanna' | 'charm' | 'oi'>(p.settings, update, 'metric', 'gex');
  const [exp, setExp] = useSetting(p.settings, update, 'exp', 0);
  const [span, setSpan] = useSetting(p.settings, update, 'span', 30);
  const { data, err } = useChain(cur);
  const flow = useFlow(cur);
  const flowSign = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of flow.trades) m.set(t.name, (m.get(t.name) ?? 0) + (t.direction === 'buy' ? t.size : -t.size));
    return m;
  }, [flow.ver, flow.trades]);
  const exps = useMemo(() => (data ? expiries(data) : []), [data]);
  const ex = useMemo(() => (data ? gammaExposure(data, data[0]?.index ?? 0, assume, flowSign, exp || undefined) : null), [data, assume, flowSign, exp]);
  const canvas = useCanvas(() => poke());
  const poke = useRaf(() => draw(), () => false, 4);
  useEffect(() => poke(), [ex, metric, span, poke]);
  function draw() {
    const ci = canvas.get();
    if (!ci || !ex || !data) return;
    const { ctx, w, h } = ci;
    clear(ctx, w, h);
    const spot = data[0].index;
    const rows = ex.rows.filter((r) => Math.abs(r.strike / spot - 1) <= span / 100);
    const val = (r: (typeof rows)[0]) => (metric === 'gex' ? r.net : metric === 'dex' ? r.dex : metric === 'vanna' ? r.vannaEx : metric === 'charm' ? r.charmEx : r.callOi - r.putOi);
    const xs = rows.map((r) => r.strike);
    const series =
      metric === 'oi'
        ? [
            { xs, ys: rows.map((r) => r.callOi), color: C.buy, bars: true },
            { xs, ys: rows.map((r) => -r.putOi), color: C.buy, bars: true },
          ]
        : [{ xs, ys: rows.map(val), color: C.acc, bars: true }];
    const marks = [{ x: spot, color: C.acc2, label: `spot ${spot.toFixed(0)}` }];
    if (isFinite(ex.flip) && metric === 'gex') marks.push({ x: ex.flip, color: C.vio, label: `flip ${ex.flip.toFixed(0)}` });
    const mp = maxPain(data, exp || expiries(data)[0]);
    if (metric === 'oi') marks.push({ x: mp.strike, color: C.info, label: `max pain ${mp.strike}` });
    xyChart(ctx, { x: 0, y: 0, w, h: h - 4 }, series, { xFmt: (v) => (v / 1000).toFixed(v >= 10000 ? 0 : 1) + 'k', yFmt: (v) => (metric === 'oi' ? v.toFixed(0) : fmtUsd(v, 1)), xMarks: marks, title: { gex: 'Dealer gamma exposure, $ per 1% move (ESTIMATE)', dex: 'Dealer delta exposure $ (ESTIMATE)', vanna: 'Vanna exposure $ per 1 vol pt (ESTIMATE)', charm: 'Charm exposure $ delta per day (ESTIMATE)', oi: 'Open interest by strike: calls ↑ green / puts ↓ red' }[metric] });
  }
  return (
    <>
      <div className="ptools">
        <CurPick v={cur} set={setCur} />
        <Badge kind="estimated" title="Exposure needs an assumption about who holds the OI — not exchange data" />
        <Seg value={metric} options={['gex', 'dex', 'vanna', 'charm', 'oi']} onChange={setMetric} labels={{ gex: 'GEX', dex: 'DEX', vanna: 'Vanna', charm: 'Charm', oi: 'OI' }} />
        <select value={assume} onChange={(e) => setAssume(e.target.value as DealerAssumption)} title="Dealer positioning assumption">
          <option value="classic">Calls+ / Puts− (classic)</option>
          <option value="dealer-short-all">Dealers short all</option>
          <option value="flow">From observed taker flow</option>
        </select>
        <select value={exp} onChange={(e) => setExp(+e.target.value)}>
          <option value={0}>All expiries</option>
          {exps.map((x) => (
            <option key={x} value={x}>
              {expLabel(x)}
            </option>
          ))}
        </select>
        <label>
          ±<Num value={span} min={2} max={100} w={42} onChange={setSpan} />%
        </label>
        <span className="grow" />
        {ex && <span className="mono" style={{ color: ex.total >= 0 ? 'var(--buy)' : 'var(--sell)' }}>net {fmtUsd(ex.total)}/1%</span>}
      </div>
      <div className="note" style={{ margin: 4 }}>
        Assumption: {DEALER_ASSUMPTIONS[assume]} {assume === 'flow' && `(${flow.trades.length} trades observed since load)`}
      </div>
      <div className="canvas-host">
        <canvas ref={canvas.ref} />
        {err && <div className="overlay-msg err">{err}</div>}
      </div>
    </>
  );
}

// ─────────────────────────────── OFLOW ───────────────────────────────
export function OptionsFlowPanel({ p, update }: PanelProps) {
  const [cur, setCur] = useSetting(p.settings, update, 'cur', 'BTC');
  const [minPrem, setMinPrem] = useSetting(p.settings, update, 'minPrem', 10_000);
  const [onlyUnusual, setOnlyUnusual] = useSetting(p.settings, update, 'unusual', false);
  const [typeF, setTypeF] = useSetting<'all' | 'C' | 'P'>(p.settings, update, 'typeF', 'all');
  const { trades } = useFlow(cur);
  const { data: chain } = useChain(cur);
  const oiMap = useMemo(() => new Map((chain ?? []).map((o) => [o.name, o])), [chain]);
  const p95 = useMemo(() => quantile(trades.slice(-3000).map((t) => t.size), 0.95), [trades.length]);
  const rows = [];
  let callPrem = 0,
    putPrem = 0,
    buyPrem = 0,
    sellPrem = 0;
  for (let i = trades.length - 1; i >= 0 && rows.length < 300; i--) {
    const t = trades[i];
    const o = oiMap.get(t.name);
    const sc = flowScore({ ...t, delta: o?.delta }, o?.oi ?? 0, p95);
    if (t.premiumUsd < minPrem) continue;
    if (typeF !== 'all' && t.type !== typeF) continue;
    if (onlyUnusual && sc.score < 2) continue;
    rows.push({ t, o, sc });
  }
  const cutoff = Date.now() - 3600_000;
  for (const t of trades)
    if (t.ts >= cutoff) {
      if (t.type === 'C') callPrem += t.premiumUsd;
      else putPrem += t.premiumUsd;
      if (t.direction === 'buy') buyPrem += t.premiumUsd;
      else sellPrem += t.premiumUsd;
    }
  return (
    <>
      <div className="ptools">
        <CurPick v={cur} set={setCur} />
        <Badge kind="live" title="Deribit trades stream" />
        <label>
          prem ≥ $<Num value={minPrem} step={5000} min={0} w={72} onChange={setMinPrem} />
        </label>
        <Seg value={typeF} options={['all', 'C', 'P']} onChange={setTypeF} />
        <Check v={onlyUnusual} set={setOnlyUnusual} label="unusual only" title="score ≥ 2: size ≥ p95, premium ≥ $100k/$1M, size/OI ≥ 25%, block" />
        <span className="grow" />
        <span className="mono dim" title="Premium traded in the last hour">
          1h: C {fmtUsd(callPrem, 1)} / P {fmtUsd(putPrem, 1)} · taker buy {fmtUsd(buyPrem, 1)} / sell {fmtUsd(sellPrem, 1)}
        </span>
      </div>
      <div className="note" style={{ margin: 4 }}>
        Taker side (BUY/SELL) is exchange-reported. Opening/closing is not published by Deribit; “bull/bear est.” = sign(taker side × option delta) is an ESTIMATE that ignores hedges & spreads.
      </div>
      <div className="grow scroll">
        <table className="t">
          <thead>
            <tr>
              <th>Time</th>
              <th>Instrument</th>
              <th>Side</th>
              <th>Size</th>
              <th>Price</th>
              <th>IV</th>
              <th>Premium</th>
              <th>Size/OI</th>
              <th>Δ</th>
              <th>Score</th>
              <th>Est.</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ t, o, sc }, i) => (
              <tr key={i} style={{ background: sc.score >= 3 ? 'rgba(245,181,68,0.08)' : undefined }}>
                <td className="dim">{fmtTime(t.ts)}</td>
                <td style={{ color: t.type === 'C' ? 'var(--buy)' : 'var(--sell)' }}>
                  {t.name}
                  {t.block && <span className="warn-t"> BLK</span>}
                </td>
                <td className={t.direction === 'buy' ? 'buy-t' : 'sell-t'}>{t.direction.toUpperCase()}</td>
                <td>{t.size}</td>
                <td>{t.price.toFixed(4)}</td>
                <td>{(t.iv * 100).toFixed(1)}</td>
                <td>{fmtUsd(t.premiumUsd, 1)}</td>
                <td>{isFinite(sc.volOi) ? fmtPct(sc.volOi, 0, false) : 'new'}</td>
                <td>{o ? o.delta.toFixed(2) : ''}</td>
                <td className={sc.score >= 3 ? 'warn-t' : ''}>{'●'.repeat(sc.score)}</td>
                <td className={sc.directional === 'bullish-est' ? 'buy-t' : 'sell-t'}>{sc.directional === 'bullish-est' ? 'bull' : 'bear'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <div className="pad dim">Waiting for option trades… (filters may hide small trades)</div>}
      </div>
    </>
  );
}

// ─────────────────────────────── OSB (strategy builder) ───────────────────────────────
const TEMPLATES: Record<string, (F: number, e: number, step: number) => Omit<Leg, 'price' | 'iv'>[]> = {
  'Long call': (F, e) => [{ type: 'C', strike: F, expiry: e, qty: 1 }],
  'Long put': (F, e) => [{ type: 'P', strike: F, expiry: e, qty: 1 }],
  Straddle: (F, e) => [{ type: 'C', strike: F, expiry: e, qty: 1 }, { type: 'P', strike: F, expiry: e, qty: 1 }],
  Strangle: (F, e, s) => [{ type: 'C', strike: F + 2 * s, expiry: e, qty: 1 }, { type: 'P', strike: F - 2 * s, expiry: e, qty: 1 }],
  'Bull call spread': (F, e, s) => [{ type: 'C', strike: F, expiry: e, qty: 1 }, { type: 'C', strike: F + 2 * s, expiry: e, qty: -1 }],
  'Bear put spread': (F, e, s) => [{ type: 'P', strike: F, expiry: e, qty: 1 }, { type: 'P', strike: F - 2 * s, expiry: e, qty: -1 }],
  'Iron condor': (F, e, s) => [
    { type: 'P', strike: F - 3 * s, expiry: e, qty: 1 },
    { type: 'P', strike: F - s, expiry: e, qty: -1 },
    { type: 'C', strike: F + s, expiry: e, qty: -1 },
    { type: 'C', strike: F + 3 * s, expiry: e, qty: 1 },
  ],
  'Butterfly (calls)': (F, e, s) => [{ type: 'C', strike: F - s, expiry: e, qty: 1 }, { type: 'C', strike: F, expiry: e, qty: -2 }, { type: 'C', strike: F + s, expiry: e, qty: 1 }],
  'Risk reversal': (F, e, s) => [{ type: 'C', strike: F + 2 * s, expiry: e, qty: 1 }, { type: 'P', strike: F - 2 * s, expiry: e, qty: -1 }],
  'Covered call': (F, e, s) => [{ type: 'F', strike: 0, expiry: e, qty: 1 }, { type: 'C', strike: F + 2 * s, expiry: e, qty: -1 }],
};

export function StrategyBuilderPanel({ p, update }: PanelProps) {
  const [cur, setCur] = useSetting(p.settings, update, 'cur', 'BTC');
  const [tpl, setTpl] = useSetting(p.settings, update, 'tpl', 'Straddle');
  const [exp, setExp] = useSetting(p.settings, update, 'exp', 0);
  const [daysFwd, setDaysFwd] = useSetting(p.settings, update, 'days', 0);
  const [ivShift, setIvShift] = useSetting(p.settings, update, 'ivShift', 0);
  const { data } = useChain(cur);
  const exps = useMemo(() => (data ? expiries(data).filter((e) => e > Date.now() + 86400000) : []), [data]);
  const e = exps.includes(exp) ? exp : exps[2] ?? exps[0] ?? 0;
  const legs: Leg[] = useMemo(() => {
    if (!data || !e) return [];
    const ex = data.filter((o) => o.expiry === e);
    if (!ex.length) return [];
    const F = ex[0].underlying;
    const ks = [...new Set(ex.map((o) => o.strike))].sort((a, b) => a - b);
    const atm = ks.reduce((b, k) => (Math.abs(k - F) < Math.abs(b - F) ? k : b), ks[0]);
    const i = ks.indexOf(atm);
    const step = (ks[Math.min(ks.length - 1, i + 1)] - ks[Math.max(0, i - 1)]) / 2 || atm * 0.02;
    return TEMPLATES[tpl](atm, e, step).map((l) => {
      if (l.type === 'F') return { ...l, price: F, iv: 0 };
      const k = ks.reduce((b, x) => (Math.abs(x - l.strike) < Math.abs(b - l.strike) ? x : b), ks[0]);
      const o = ex.find((q) => q.strike === k && q.type === l.type)!;
      const iv = o?.markIv ?? 0.6;
      // entry at mark (USD) — bid/ask spread cost shown separately
      return { ...l, strike: k, iv, price: o ? o.mark * o.index : black76(l.type as any, F, k, yearFrac(Date.now(), e), iv).price };
    });
  }, [data, e, tpl]);
  const F = data?.find((o) => o.expiry === e)?.underlying ?? NaN;
  const canvas = useCanvas(() => poke());
  const poke = useRaf(() => draw(), () => false, 4);
  useEffect(() => poke(), [legs, daysFwd, ivShift, poke]);
  const at = Date.now() + daysFwd * 86400_000;
  function draw() {
    const ci = canvas.get();
    if (!ci || !legs.length) return;
    const { ctx, w, h } = ci;
    clear(ctx, w, h);
    const pts = payoffCurve(legs, F * 0.6, F * 1.4, Math.min(at, e - 1), ivShift / 100, 240);
    const be: number[] = [];
    for (let i = 1; i < pts.length; i++) if (Math.sign(pts[i].expiry) !== Math.sign(pts[i - 1].expiry)) be.push(pts[i].S);
    xyChart(ctx, { x: 0, y: 0, w, h }, [
      { xs: pts.map((q) => q.S), ys: pts.map((q) => q.expiry), color: C.acc, width: 2 },
      { xs: pts.map((q) => q.S), ys: pts.map((q) => q.pnl), color: C.acc2, dash: [5, 3] },
    ], { xFmt: (v) => (v / 1000).toFixed(0) + 'k', yFmt: (v) => fmtUsd(v, 1), zeroLine: true, xMarks: [{ x: F, color: C.tx2, label: 'F' }, ...be.map((b) => ({ x: b, color: C.vio, label: `BE ${b.toFixed(0)}` }))], title: `P&L at expiry (teal) · at T+${daysFwd}d, IV ${ivShift >= 0 ? '+' : ''}${ivShift} pts (amber)` });
  }
  const g = legs.length ? positionGreeks(legs, F, at) : null;
  const cost = legs.reduce((s, l) => s + l.qty * l.price, 0);
  return (
    <>
      <div className="ptools">
        <CurPick v={cur} set={setCur} />
        <Badge kind="calculated" />
        <select value={tpl} onChange={(x) => setTpl(x.target.value)}>
          {Object.keys(TEMPLATES).map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <select value={e} onChange={(x) => setExp(+x.target.value)}>
          {exps.map((x) => (
            <option key={x} value={x}>
              {expLabel(x)}
            </option>
          ))}
        </select>
        <label title="Scenario: days forward">
          T+ <Num value={daysFwd} min={0} max={365} w={44} onChange={setDaysFwd} />d
        </label>
        <label title="Scenario: IV shift in vol points">
          IV± <Num value={ivShift} min={-50} max={100} w={44} onChange={setIvShift} />
        </label>
      </div>
      <div className="row" style={{ padding: 6, gap: 6, flexWrap: 'wrap' }}>
        <table className="t" style={{ width: 'auto' }}>
          <thead>
            <tr>
              <th>Qty</th>
              <th>Type</th>
              <th>Strike</th>
              <th>IV</th>
              <th>Entry $</th>
            </tr>
          </thead>
          <tbody>
            {legs.map((l, i) => (
              <tr key={i}>
                <td className={l.qty > 0 ? 'buy-t' : 'sell-t'}>{l.qty > 0 ? '+' + l.qty : l.qty}</td>
                <td>{l.type === 'F' ? 'Future' : l.type === 'C' ? 'Call' : 'Put'}</td>
                <td>{l.type === 'F' ? '—' : l.strike}</td>
                <td>{l.type === 'F' ? '' : (l.iv * 100).toFixed(1)}</td>
                <td>{l.price.toFixed(0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {g && (
          <div className="kv card" style={{ minWidth: 200 }}>
            <span>Net debit/credit</span>
            <span className={cost > 0 ? 'sell-t' : 'buy-t'}>{fmtUsd(cost)}</span>
            <span>Δ (coin)</span>
            <span>{g.delta.toFixed(3)}</span>
            <span>Γ per $1</span>
            <span>{g.gamma.toExponential(2)}</span>
            <span>Vega $/vol pt</span>
            <span>{g.vega.toFixed(2)}</span>
            <span>Θ $/day</span>
            <span>{g.theta.toFixed(2)}</span>
          </div>
        )}
      </div>
      <div className="canvas-host">
        <canvas ref={canvas.ref} />
      </div>
    </>
  );
}
