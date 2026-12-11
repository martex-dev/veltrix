/**
 * DOMP — depth & flow sub-charts from the session's recorded data (since the session connected):
 *  · DOM Power (MotiveWave): total resting ask size (up) and bid size (down) near the market + delta
 *  · Liquidity Tracker (Bookmap): exponentially distance-weighted bid / ask liquidity + imbalance
 *  · Stops & Icebergs (Bookmap): accumulated volume of stop-run and iceberg events (heuristics on MBP data)
 */
import { useRef } from 'react';
import type { PanelProps } from './registry';
import { useCanvas, useRaf, useSession, useSetting } from '../hooks';
import { C, MONO, clear, hline } from '../canvas/draw';
import { domPower } from '../../engines/heatmap';
import { liquidityTracker, accumulate, stopsIcebergsSeries, type AccumMode } from '../../engines/bookmapAddons';
import { fmtSize, fmtTime } from '../../core/format';
import { Badge, Check, Num, Seg, SymbolPicker, Tools } from '../components/common';
import { setPanelSymbol, useSymbol } from '../../workspace/store';

export default function DomPowerPanel({ p, update }: PanelProps) {
  const symbol = useSymbol(p);
  const { s, err } = useSession(symbol);
  const st = p.settings;
  const [pct, setPct] = useSetting(st, update, 'pct', 0.25); // ± % of mid
  const [mode, setMode] = useSetting<'power' | 'lt' | 'si'>(st, update, 'mode', 'power');
  const [half, setHalf] = useSetting(st, update, 'half', 100); // LT half-life in ticks
  const [money, setMoney] = useSetting(st, update, 'money', false);
  const [avg, setAvg] = useSetting(st, update, 'avg', false);
  const [acc, setAcc] = useSetting<AccumMode>(st, update, 'acc', 'exp');
  const [accT, setAccT] = useSetting(st, update, 'accT', 300); // seconds
  const canvas = useCanvas(() => poke());
  const drawn = useRef(false); // keep redrawing until a frame has actually reached the canvas
  let lastV = -1;
  const poke = useRaf(
    () => draw(),
    () => {
      const v = s?.heat.version ?? 0;
      if (!drawn.current || v - lastV >= 4 || lastV < 0) {
        lastV = v;
        return true;
      }
      return false;
    },
    4,
  );

  function draw() {
    const ci = canvas.get();
    if (!ci) return;
    const { ctx, w, h } = ci;
    clear(ctx, w, h);
    drawn.current = !!s && s.heat.length >= 2;
    if (!s || s.heat.length < 2) {
      ctx.fillStyle = C.tx3;
      ctx.font = `12px "IBM Plex Sans"`;
      ctx.fillText('Recording order-book history…', 16, 26);
      return;
    }
    if (mode === 'lt') return drawLT(ctx, w, h);
    if (mode === 'si') return drawSI(ctx, w, h);
    const d = domPower(s.heat, pct / 100, Math.max(50, Math.floor(w)));
    const n = d.t.length;
    if (!n) return;
    const axW = 58;
    const pw = w - axW;
    let mx = 0;
    for (let i = 0; i < n; i++) mx = Math.max(mx, d.bid[i], d.ask[i]);
    mx = mx || 1;
    const mid = h / 2;
    const half = h / 2 - 14;
    const bw = Math.max(1, pw / n);
    const X = (i: number) => (i / n) * pw;
    // asks above zero, bids below (MotiveWave orientation)
    for (let i = 0; i < n; i++) {
      const a = (d.ask[i] / mx) * half,
        b = (d.bid[i] / mx) * half;
      ctx.fillStyle = C.sellA(0.55);
      ctx.fillRect(X(i), mid - a, Math.max(1, bw - 0.5), a);
      ctx.fillStyle = C.buyA(0.55);
      ctx.fillRect(X(i), mid, Math.max(1, bw - 0.5), b);
    }
    // delta (bid − ask) line on the same scale
    ctx.strokeStyle = C.acc2;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const y = mid - (d.delta[i] / mx) * half;
      if (i) ctx.lineTo(X(i) + bw / 2, y);
      else ctx.moveTo(X(i) + bw / 2, y);
    }
    ctx.stroke();
    ctx.lineWidth = 1;
    hline(ctx, mid, 0, pw, C.line);
    // axis
    ctx.font = `10px ${MONO}`;
    ctx.fillStyle = C.tx3;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`ask ${fmtSize(mx)}`, pw + 4, 10);
    ctx.fillText('0', pw + 4, mid);
    ctx.fillText(`bid ${fmtSize(mx)}`, pw + 4, h - 10);
    const last = n - 1;
    ctx.fillStyle = C.tx2;
    ctx.fillText(`${fmtTime(d.t[0]).slice(0, 8)} → ${fmtTime(d.t[last]).slice(0, 8)} · now bid ${fmtSize(d.bid[last])} / ask ${fmtSize(d.ask[last])} · Δ ${fmtSize(d.delta[last])} (amber)`, 6, 10);
  }

  /** simple multi-line time chart */
  function lines(ctx: CanvasRenderingContext2D, w: number, h: number, t: number[], series: { v: number[]; col: string; label: string; width?: number }[], zero: boolean) {
    const axW = 64,
      pw = w - axW,
      top = 18,
      ph = h - top - 6;
    let lo = Infinity,
      hi = -Infinity;
    for (const sr of series) for (const v of sr.v) if (isFinite(v)) (lo = Math.min(lo, v)), (hi = Math.max(hi, v));
    if (zero) (lo = Math.min(lo, 0)), (hi = Math.max(hi, 0));
    if (!isFinite(lo) || !t.length) return;
    if (hi === lo) (hi += 1), (lo -= 1);
    const t0 = t[0],
      t1 = Math.max(t[t.length - 1], t0 + 1);
    const X = (x: number) => ((x - t0) / (t1 - t0)) * pw;
    const Y = (v: number) => top + ((hi - v) / (hi - lo)) * ph;
    if (zero) hline(ctx, Y(0), 0, pw, C.line);
    for (const sr of series) {
      ctx.strokeStyle = sr.col;
      ctx.lineWidth = sr.width ?? 1.3;
      ctx.beginPath();
      let pen = false;
      for (let i = 0; i < t.length; i++) {
        const v = sr.v[i];
        if (!isFinite(v)) continue;
        if (pen) ctx.lineTo(X(t[i]), Y(v));
        else ctx.moveTo(X(t[i]), Y(v)), (pen = true);
      }
      ctx.stroke();
    }
    ctx.lineWidth = 1;
    ctx.font = `10px ${MONO}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = C.tx3;
    ctx.fillText(fmtSize(hi), pw + 4, top);
    ctx.fillText(fmtSize(lo), pw + 4, top + ph);
    let x = 6;
    for (const sr of series) {
      const last = sr.v[sr.v.length - 1];
      const txt = `${sr.label} ${isFinite(last) ? fmtSize(last) : '—'}`;
      ctx.fillStyle = sr.col;
      ctx.fillText(txt, x, 9);
      x += ctx.measureText(txt).width + 14;
    }
  }

  function drawLT(ctx: CanvasRenderingContext2D, w: number, h: number) {
    if (!s) return;
    const lt = liquidityTracker(s.heat, half, s.inst.tickSize, { money, average: avg, maxPoints: Math.max(50, Math.floor(w)) });
    const ih = Math.round(h * 0.28);
    lines(ctx, w, h - ih, lt.t, [
      { v: lt.bid, col: C.buy, label: 'LT-Bid' },
      { v: lt.ask, col: C.sell, label: 'LT-Ask' },
    ], false);
    ctx.save();
    ctx.translate(0, h - ih);
    lines(ctx, w, ih, lt.t, [{ v: lt.imb, col: C.acc2, label: 'imbalance (bid−ask)/(bid+ask)' }], true);
    ctx.restore();
  }

  function drawSI(ctx: CanvasRenderingContext2D, w: number, h: number) {
    if (!s) return;
    const { stops, ice } = stopsIcebergsSeries(s.flow.events);
    const ev = [...stops.map((e) => ({ ...e, k: 'S' })), ...ice.map((e) => ({ ...e, k: 'I' }))].sort((a, b) => a.t - b.t);
    if (!ev.length) {
      ctx.fillStyle = C.tx3;
      ctx.font = `12px "IBM Plex Sans"`;
      ctx.fillText('No stop-run or iceberg events detected yet (heuristics on market-by-price data).', 16, 26);
      return;
    }
    // evaluate both lines on the merged timeline, ending at "now"
    const T = Math.max(1, accT) * 1000;
    const sv = accumulate(stops, acc, T),
      iv = accumulate(ice, acc, T);
    const t: number[] = [],
      a: number[] = [],
      b: number[] = [];
    let si = -1,
      ii = -1;
    for (const e of ev) {
      while (si + 1 < stops.length && stops[si + 1].t <= e.t) si++;
      while (ii + 1 < ice.length && ice[ii + 1].t <= e.t) ii++;
      t.push(e.t);
      a.push(si >= 0 ? sv[si] : 0);
      b.push(ii >= 0 ? iv[ii] : 0);
    }
    lines(ctx, w, h, t, [
      { v: a, col: '#ff9f43', label: `Stops (${stops.length})` },
      { v: b, col: '#4fd1ff', label: `Icebergs (${ice.length})` },
    ], true);
  }

  return (
    <>
      <Tools>
        <SymbolPicker value={symbol} onChange={(id) => setPanelSymbol(p, id)} />
        <Badge kind="live" />
        <Seg value={mode} options={['power', 'lt', 'si']} onChange={(v) => (setMode(v), poke())} labels={{ power: 'DOM Power', lt: 'Liquidity Tracker', si: 'Stops & Icebergs' }} />
        {mode === 'power' && (
          <label title="Depth included: ± this % of the mid price">
            ± <Num value={pct} step={0.05} min={0.01} max={3} w={50} onChange={(v) => (setPct(v), poke())} />%
          </label>
        )}
        {mode === 'lt' && (
          <>
            <label title="Half-life in ticks ('market depth' in Bookmap): weight halves every N ticks from the best price">
              half-life <Num value={half} min={1} max={1e6} step={10} w={60} onChange={(v) => (setHalf(v), poke())} />t
            </label>
            <Check v={money} set={(v) => (setMoney(v), poke())} label="Money" title="Compute in money units (size × price)" />
            <Check v={avg} set={(v) => (setAvg(v), poke())} label="Avg/level" title="Average per non-empty price level (divide by the sum of weights)" />
          </>
        )}
        {mode === 'si' && (
          <>
            <select value={acc} onChange={(e) => (setAcc(e.target.value as AccumMode), poke())} title="Accumulation (Bookmap Stops & Icebergs)">
              <option value="sum">SUM</option>
              <option value="exp">EXPONENTIAL (half-life T)</option>
              <option value="reset">RESET every T</option>
              <option value="sliding">SLIDING window T</option>
              <option value="same-side">SAME_SIDE_SUM</option>
            </select>
            {acc !== 'sum' && acc !== 'same-side' && (
              <label>
                T <Num value={accT} min={1} max={86400} w={54} onChange={(v) => (setAccT(v), poke())} />s
              </label>
            )}
            <span className="warn-t" title="Crypto feeds are market-by-price: stops are inferred from sweep follow-through, icebergs from refills/hidden fills">heuristic</span>
          </>
        )}
        <span className="dim" title="From the session's recorded order book and flow events since the connection opened; no history before that">
          since connect
        </span>
      </Tools>
      <div className="canvas-host">
        <canvas ref={canvas.ref} />
        {err && <div className="overlay-msg err">{err}</div>}
      </div>
    </>
  );
}
