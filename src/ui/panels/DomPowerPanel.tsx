/**
 * DOMP — MotiveWave "DOM Power": history of total resting ask size (above zero) and bid size
 * (below zero) near the market, with the bid − ask delta line, from the session's recorded
 * order-book columns (available from the moment the session connected).
 */
import type { PanelProps } from './registry';
import { useCanvas, useRaf, useSession, useSetting } from '../hooks';
import { C, MONO, clear, hline } from '../canvas/draw';
import { domPower } from '../../engines/heatmap';
import { fmtSize, fmtTime } from '../../core/format';
import { Badge, Num, SymbolPicker } from '../components/common';
import { setPanelSymbol, useSymbol } from '../../workspace/store';

export default function DomPowerPanel({ p, update }: PanelProps) {
  const symbol = useSymbol(p);
  const { s, err } = useSession(symbol);
  const st = p.settings;
  const [pct, setPct] = useSetting(st, update, 'pct', 0.25); // ± % of mid
  const canvas = useCanvas(() => poke());
  let lastV = -1;
  const poke = useRaf(
    () => draw(),
    () => {
      const v = s?.heat.version ?? 0;
      if (v - lastV >= 4 || lastV < 0) {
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
    if (!s || s.heat.length < 2) {
      ctx.fillStyle = C.tx3;
      ctx.font = `12px Inter`;
      ctx.fillText('Recording order-book history…', 16, 26);
      return;
    }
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

  return (
    <>
      <div className="ptools">
        <SymbolPicker value={symbol} onChange={(id) => setPanelSymbol(p, id)} />
        <Badge kind="live" />
        <label title="Depth included: ± this % of the mid price">
          ± <Num value={pct} step={0.05} min={0.01} max={3} w={50} onChange={(v) => (setPct(v), poke())} />%
        </label>
        <span className="dim" title="From the session's recorded order-book columns (sampled every 250 ms since the connection opened); no history before that">
          DOM Power · since connect
        </span>
      </div>
      <div className="canvas-host">
        <canvas ref={canvas.ref} />
        {err && <div className="overlay-msg err">{err}</div>}
      </div>
    </>
  );
}
