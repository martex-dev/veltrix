/** Chart drawing tools placed point by point. Every tool returns its line segments, for hit-testing. */
import type { Candle } from '../../core/types';
import { extend, legRatios, pitchfork, regression, riskReward, timeZones, type Pt } from '../../engines/drawMath';
import { candleProfile } from '../../engines/levels';
import { fmtDuration, fmtPx, fmtSize } from '../../core/format';
import { C, MONO, SANS, niceStep } from './draw';
import { keyNodes } from '../../engines/sessionProfiles';

export interface ToolDef {
  kind: string;
  name: string;
  group: 'Lines' | 'Shapes' | 'Fibonacci' | 'Gann and time' | 'Waves and patterns' | 'Measure';
  /** points to click; 0 = drawn freehand */
  n: number;
  hint?: string;
}
export const TOOLS: ToolDef[] = [
  { kind: 'vline', name: 'Vertical line', group: 'Lines', n: 1 },
  { kind: 'ray', name: 'Ray', group: 'Lines', n: 2, hint: 'extended beyond the second point' },
  { kind: 'xline', name: 'Extended line', group: 'Lines', n: 2 },
  { kind: 'arrow', name: 'Arrow', group: 'Lines', n: 2 },
  { kind: 'regch', name: 'Regression channel', group: 'Lines', n: 2, hint: 'least-squares line of the closes between the two points, ±2 standard deviations' },
  { kind: 'pitchfork', name: 'Andrews pitchfork', group: 'Lines', n: 3 },
  { kind: 'schiff', name: 'Schiff pitchfork', group: 'Lines', n: 3 },
  { kind: 'mschiff', name: 'Modified Schiff pitchfork', group: 'Lines', n: 3 },
  { kind: 'ellipse', name: 'Ellipse', group: 'Shapes', n: 2 },
  { kind: 'tri', name: 'Triangle', group: 'Shapes', n: 3 },
  { kind: 'brush', name: 'Freehand', group: 'Shapes', n: 0 },
  { kind: 'plabel', name: 'Price label', group: 'Shapes', n: 1 },
  { kind: 'fibext3', name: 'Extension from three points', group: 'Fibonacci', n: 3, hint: 'the move A to B, projected from C' },
  { kind: 'fibch', name: 'Fibonacci channel', group: 'Fibonacci', n: 3, hint: 'A to B is the base line, C sets the width' },
  { kind: 'fibfan', name: 'Fibonacci fan', group: 'Fibonacci', n: 2 },
  { kind: 'fibarc', name: 'Fibonacci arcs', group: 'Fibonacci', n: 2 },
  { kind: 'fibtime', name: 'Fibonacci time zones', group: 'Fibonacci', n: 2, hint: 'the two points set the unit' },
  { kind: 'lucastime', name: 'Lucas time zones', group: 'Fibonacci', n: 2 },
  { kind: 'gannbox', name: 'Gann box', group: 'Gann and time', n: 2 },
  { kind: 'cycle', name: 'Cycle lines', group: 'Gann and time', n: 2, hint: 'repeats the distance between the two points' },
  { kind: 'ew5', name: 'Elliott impulse 1-2-3-4-5', group: 'Waves and patterns', n: 6 },
  { kind: 'ew3', name: 'Elliott correction A-B-C', group: 'Waves and patterns', n: 4 },
  { kind: 'ewt', name: 'Elliott triangle A-B-C-D-E', group: 'Waves and patterns', n: 6 },
  { kind: 'abcd', name: 'ABCD', group: 'Waves and patterns', n: 4 },
  { kind: 'xabcd', name: 'XABCD', group: 'Waves and patterns', n: 5 },
  { kind: 'hs', name: 'Head and shoulders', group: 'Waves and patterns', n: 7, hint: 'start, shoulder, neck, head, neck, shoulder, end' },
  { kind: 'measure', name: 'Ruler', group: 'Measure', n: 2, hint: 'price change, bars, time and volume between two points' },
  { kind: 'rr', name: 'Trade plan (risk and reward)', group: 'Measure', n: 2, hint: 'entry, then target; the stop can be dragged afterwards' },
  { kind: 'frvp', name: 'Volume profile of a range', group: 'Measure', n: 2, hint: 'estimated from the candles between the two points' },
];
export const TOOL_BY_KIND = new Map(TOOLS.map((t) => [t.kind, t]));

export interface ToolDrawing {
  kind: string;
  pts: { t: number; p: number }[];
  color?: string;
  w?: number;
  dash?: boolean;
}
export interface ToolEnv {
  X: (i: number) => number;
  Y: (p: number) => number;
  idx: (t: number) => number;
  plotW: number;
  mainH: number;
  bars: Candle[];
  ivl: number;
  /** money at risk for the trade plan, and the lot size */
  risk: number;
  lot: number;
}
export type Seg = [number, number, number, number];

const FIBS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618];
const LABELS: Record<string, string[]> = { ew5: ['0', '1', '2', '3', '4', '5'], ew3: ['0', 'A', 'B', 'C'], ewt: ['0', 'A', 'B', 'C', 'D', 'E'], abcd: ['A', 'B', 'C', 'D'], xabcd: ['X', 'A', 'B', 'C', 'D'], hs: ['', 'S', '', 'H', '', 'S', ''] };

/** finish a drawing whose points are all placed (a trade plan gets its stop: half the target's distance) */
export function finishPts(kind: string, pts: { t: number; p: number }[]) {
  return kind === 'rr' && pts.length === 2 ? [...pts, { t: pts[1].t, p: pts[0].p - (pts[1].p - pts[0].p) / 2 }] : pts;
}

export function renderTool(ctx: CanvasRenderingContext2D, d: ToolDrawing, e: ToolEnv): Seg[] {
  const segs: Seg[] = [];
  const col = d.color ?? C.acc2;
  const P = d.pts.map((q) => ({ x: e.X(e.idx(q.t)), y: e.Y(q.p), i: e.idx(q.t), p: q.p, t: q.t }));
  const [A, B, K] = P;
  if (!A) return segs;
  const base = () => {
    ctx.strokeStyle = col;
    ctx.lineWidth = d.w ?? 1.2;
    ctx.setLineDash(d.dash ? [6, 4] : []);
  };
  ctx.save();
  base();
  ctx.font = `9.5px ${MONO}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  const line = (a: Pt, b: Pt, rec = true) => {
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    if (rec) segs.push([a.x, a.y, b.x, b.y]);
  };
  const ext = (a: Pt, b: Pt, left: boolean, right: boolean) => line(...extend(a, b, 0, e.plotW, left, right));
  const text = (s: string, x: number, y: number, c = col) => {
    ctx.fillStyle = c;
    ctx.fillText(s, x, y);
  };
  const tone = (a: number) => {
    ctx.globalAlpha = a;
  };
  const box = (x0: number, y0: number, x1: number, y1: number, fill?: string) => {
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
    }
    for (const s of [[x0, y0, x1, y0], [x1, y0, x1, y1], [x1, y1, x0, y1], [x0, y1, x0, y0]] as Seg[]) line({ x: s[0], y: s[1] }, { x: s[2], y: s[3] });
  };
  const v = (x: number, label = '') => {
    if (x < -20 || x > e.plotW) return;
    line({ x, y: 0 }, { x, y: e.mainH });
    if (label) text(label, x + 3, 30);
  };
  /** text on a dark plate */
  const plate = (lines: string[], x: number, y: number, c = C.tx) => {
    ctx.font = `10px ${MONO}`;
    const w = Math.max(...lines.map((s) => ctx.measureText(s).width)) + 10;
    // kept on the chart, below the price line at the top
    y = Math.max(20, Math.min(e.mainH - lines.length * 13 - 6, y));
    x = Math.max(w / 2, Math.min(e.plotW - w / 2, x));
    ctx.fillStyle = 'rgba(18,20,23,0.92)';
    ctx.fillRect(x - w / 2, y, w, lines.length * 13 + 5);
    ctx.fillStyle = c;
    ctx.textAlign = 'center';
    lines.forEach((s, k) => ctx.fillText(s, x, y + 12 + k * 13));
    ctx.textAlign = 'left';
  };
  const two = B !== undefined;
  switch (d.kind) {
    case 'vline':
      v(A.x);
      break;
    case 'plabel': {
      const s = fmtPx(A.p);
      ctx.font = `10px ${MONO}`;
      const w = ctx.measureText(s).width + 10;
      ctx.fillStyle = col;
      ctx.fillRect(A.x + 8, A.y - 9, w, 18);
      ctx.beginPath();
      ctx.moveTo(A.x, A.y);
      ctx.lineTo(A.x + 8, A.y - 5);
      ctx.lineTo(A.x + 8, A.y + 5);
      ctx.fill();
      text(s, A.x + 13, A.y + 4, '#121417');
      segs.push([A.x, A.y, A.x + 8 + w, A.y]);
      break;
    }
    case 'ray':
      if (two) ext(A, B, false, true);
      break;
    case 'xline':
      if (two) ext(A, B, true, true);
      break;
    case 'arrow':
      if (two) {
        line(A, B);
        const a = Math.atan2(B.y - A.y, B.x - A.x);
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.moveTo(B.x, B.y);
        ctx.lineTo(B.x - 10 * Math.cos(a - 0.4), B.y - 10 * Math.sin(a - 0.4));
        ctx.lineTo(B.x - 10 * Math.cos(a + 0.4), B.y - 10 * Math.sin(a + 0.4));
        ctx.fill();
      }
      break;
    case 'ellipse':
      if (two) {
        const cx = (A.x + B.x) / 2,
          cy = (A.y + B.y) / 2,
          rx = Math.abs(B.x - A.x) / 2,
          ry = Math.abs(B.y - A.y) / 2;
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
        ctx.stroke();
        tone(0.08);
        ctx.fillStyle = col;
        ctx.fill();
        for (let k = 0; k < 24; k++) {
          const a = (k / 24) * 2 * Math.PI,
            b = ((k + 1) / 24) * 2 * Math.PI;
          segs.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a), cx + rx * Math.cos(b), cy + ry * Math.sin(b)]);
        }
      }
      break;
    case 'tri':
    case 'brush':
      P.forEach((q, k) => k && line(P[k - 1], q));
      if (d.kind === 'tri' && P.length === 3) {
        line(P[2], A);
        tone(0.08);
        ctx.fillStyle = col;
        ctx.beginPath();
        P.forEach((q, k) => (k ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
        ctx.fill();
      }
      break;
    case 'regch':
      if (two) {
        const a = Math.max(0, Math.round(Math.min(A.i, B.i))),
          b = Math.min(e.bars.length - 1, Math.round(Math.max(A.i, B.i)));
        if (b - a < 2) {
          line(A, B);
          break;
        }
        const r = regression(e.bars.slice(a, b + 1).map((k) => k.c));
        for (const s of [0, 2, -2]) {
          const at = (i: number) => ({ x: e.X(i), y: e.Y(r.a + r.b * (i - a) + s * r.sd) });
          ctx.setLineDash(s ? [] : [5, 4]);
          line(at(a), at(b));
          tone(0.4);
          line(at(b), extend(at(a), at(b), 0, e.plotW, false, true)[1], false);
          tone(1);
        }
        text(`r² ${r.r2.toFixed(2)}`, e.X(a), e.Y(r.a + 2 * r.sd) - 4);
      }
      break;
    case 'pitchfork':
    case 'schiff':
    case 'mschiff':
      if (two && !K) line(A, B);
      if (K) {
        const f = pitchfork(A, B, K, d.kind === 'pitchfork' ? 'andrews' : d.kind === 'schiff' ? 'schiff' : 'modified');
        line(B, K);
        ext(f.from, f.mid, false, true);
        for (const q of [B, K]) ext(q, { x: q.x + f.dir.x, y: q.y + f.dir.y }, false, true);
        if (d.kind !== 'pitchfork') {
          tone(0.4);
          ctx.setLineDash([2, 3]);
          line(A, B, false);
        }
      }
      break;
    case 'fibext3':
      P.forEach((q, k) => k && line(P[k - 1], q));
      if (K)
        for (const r of [0, 0.382, 0.618, 1, 1.272, 1.618, 2, 2.618]) {
          const p = K.p + (B.p - A.p) * r;
          const y = e.Y(p);
          tone(r === 1 || r === 1.618 ? 1 : 0.6);
          ctx.setLineDash([3, 3]);
          line({ x: K.x, y }, { x: e.plotW, y });
          text(`${r} ${fmtPx(p)}`, K.x + 3, y - 3);
        }
      break;
    case 'fibch':
      if (two && !K) line(A, B);
      if (K) {
        // the third point is measured straight up or down from the base line
        const slope = (B.y - A.y) / (B.x - A.x || 1e-9);
        const h = K.y - (A.y + slope * (K.x - A.x));
        for (const r of FIBS) {
          const a = { x: A.x, y: A.y + h * r },
            b = { x: B.x, y: B.y + h * r };
          tone(r === 0 || r === 1 ? 1 : 0.6);
          ctx.setLineDash(r === 0 || r === 1 ? [] : [4, 4]);
          ext(a, b, false, true);
          text(String(r), a.x + 3, a.y - 3);
        }
      }
      break;
    case 'fibfan':
      if (two) {
        line(A, B);
        for (const r of [0.236, 0.382, 0.5, 0.618, 0.786]) {
          tone(0.7);
          const q = { x: B.x, y: e.Y(B.p + (A.p - B.p) * r) };
          ext(A, q, false, true);
          text(String(r), q.x + 3, q.y - 3);
        }
      }
      break;
    case 'fibarc':
      if (two) {
        line(A, B);
        const R = Math.hypot(A.x - B.x, A.y - B.y);
        const up = A.y < B.y;
        for (const r of [0.236, 0.382, 0.5, 0.618, 0.786, 1]) {
          tone(0.7);
          ctx.beginPath();
          ctx.arc(B.x, B.y, R * r, up ? Math.PI : 0, up ? 2 * Math.PI : Math.PI);
          ctx.stroke();
          text(String(r), B.x + 3, B.y + (up ? -1 : 1) * R * r - 3);
          for (let k = 0; k < 12; k++) {
            const t = (j: number) => (up ? Math.PI : 0) + (j / 12) * Math.PI;
            segs.push([B.x + R * r * Math.cos(t(k)), B.y + R * r * Math.sin(t(k)), B.x + R * r * Math.cos(t(k + 1)), B.y + R * r * Math.sin(t(k + 1))]);
          }
        }
      }
      break;
    case 'fibtime':
    case 'lucastime':
    case 'cycle':
      if (two) {
        const u = B.i - A.i;
        v(A.x, '0');
        if (Math.abs(u) > 0.2) {
          const per = Math.abs(e.X(1) - e.X(0)) * Math.abs(u);
          const max = Math.ceil((e.plotW + Math.abs(A.x)) / per) + 1;
          tone(0.75);
          for (const k of timeZones(d.kind === 'cycle' ? 'cycle' : d.kind === 'fibtime' ? 'fib' : 'lucas', max)) v(e.X(A.i + u * k), String(k));
        }
      }
      break;
    case 'gannbox':
      if (two) {
        box(A.x, A.y, B.x, B.y);
        line(A, B);
        line({ x: A.x, y: B.y }, { x: B.x, y: A.y });
        tone(0.5);
        for (const r of [0.25, 0.382, 0.5, 0.618, 0.75]) {
          const x = A.x + (B.x - A.x) * r,
            p = A.p + (B.p - A.p) * r;
          line({ x, y: A.y }, { x, y: B.y }, false);
          line({ x: A.x, y: e.Y(p) }, { x: B.x, y: e.Y(p) }, false);
          text(String(r), Math.min(A.x, B.x) + 2, e.Y(p) - 2);
        }
      }
      break;
    case 'ew5':
    case 'ew3':
    case 'ewt':
    case 'abcd':
    case 'xabcd':
    case 'hs': {
      P.forEach((q, k) => k && line(P[k - 1], q));
      const names = LABELS[d.kind];
      const ratios = legRatios(P.map((q) => q.p));
      ctx.textAlign = 'center';
      P.forEach((q, k) => {
        const above = k ? q.p >= P[k - 1].p : P[1] ? q.p > P[1].p : true;
        ctx.font = `500 11px ${SANS}`;
        if (names[k]) text(names[k], q.x, q.y + (above ? -7 : 16));
        if (k >= 2 && d.kind !== 'hs') {
          ctx.font = `9px ${MONO}`;
          text(ratios[k - 2].toFixed(3), (q.x + P[k - 1].x) / 2 + 14, (q.y + P[k - 1].y) / 2, C.tx2);
        }
      });
      ctx.textAlign = 'left';
      if (d.kind === 'hs' && P.length >= 5) {
        ctx.setLineDash([5, 4]);
        ext(P[2], P[4], false, true);
        const neck = P[2].p + ((P[4].p - P[2].p) * (P[3].i - P[2].i)) / (P[4].i - P[2].i || 1);
        const tgt = P[4].p - (P[3].p - neck);
        line({ x: P[4].x, y: e.Y(tgt) }, { x: e.plotW, y: e.Y(tgt) }, false);
        text(`target ${fmtPx(tgt)}`, P[4].x + 3, e.Y(tgt) - 3);
      }
      break;
    }
    case 'measure':
      if (two) {
        const up = B.p >= A.p;
        ctx.strokeStyle = up ? C.buy : C.sell;
        box(A.x, A.y, B.x, B.y, up ? C.buyA(0.08) : C.sellA(0.08));
        const i0 = Math.max(0, Math.round(Math.min(A.i, B.i))),
          i1 = Math.min(e.bars.length - 1, Math.round(Math.max(A.i, B.i)));
        let vol = 0,
          delta = 0;
        for (let k = i0; k <= i1; k++) {
          vol += e.bars[k].v;
          delta += e.bars[k].vb !== undefined ? 2 * e.bars[k].vb! - e.bars[k].v : NaN;
        }
        const dp = B.p - A.p;
        plate([`${dp >= 0 ? '+' : '−'}${fmtPx(Math.abs(dp))} (${dp >= 0 ? '+' : ''}${((dp / A.p) * 100).toFixed(2)}%)`, `${Math.round(Math.abs(B.i - A.i))} bars · ${fmtDuration(Math.abs(B.t - A.t))}`, `vol ${fmtSize(vol)}${isFinite(delta) ? ` · Δ ${fmtSize(delta)}` : ''}`], (A.x + B.x) / 2, up ? B.y - 48 : B.y + 4, up ? C.buy : C.sell);
      }
      break;
    case 'rr':
      if (two) {
        const pts = finishPts('rr', d.pts);
        const stop = pts[2].p;
        const x1 = Math.max(B.x, A.x + 40),
          ys = e.Y(stop);
        const r = riskReward(A.p, B.p, stop, e.risk, e.lot);
        ctx.strokeStyle = C.buy;
        box(A.x, A.y, x1, B.y, C.buyA(0.12));
        ctx.strokeStyle = C.sell;
        box(A.x, A.y, x1, ys, C.sellA(0.12));
        const m = (A.x + x1) / 2,
          up = r.side === 'buy';
        plate([`target ${fmtPx(B.p)}  ${(r.rewardPct * 100).toFixed(2)}%`], m, up ? B.y - 20 : B.y + 2, C.buy);
        plate([`stop ${fmtPx(stop)}  ${(r.riskPct * 100).toFixed(2)}%`], m, up ? ys + 2 : ys - 20, C.sell);
        plate([r.valid ? `${r.side} ${fmtPx(A.p)} · ${r.r.toFixed(2)} R · ${fmtSize(r.qty)} for $${Math.round(e.risk)}` : 'the stop is on the wrong side'], m, A.y - 9, r.valid ? C.tx : C.sell);
      }
      break;
    case 'frvp':
      if (two) {
        const i0 = Math.max(0, Math.round(Math.min(A.i, B.i))),
          i1 = Math.min(e.bars.length - 1, Math.round(Math.max(A.i, B.i)));
        const xs = [e.X(i0 - 0.5), e.X(i1 + 0.5)];
        if (i1 < i0) break;
        const cs = e.bars.slice(i0, i1 + 1);
        let lo = Infinity,
          hi = -Infinity;
        for (const c of cs) {
          lo = Math.min(lo, c.l);
          hi = Math.max(hi, c.h);
        }
        const step = niceStep(Math.max(hi - lo, hi * 1e-6), 48);
        const vp = candleProfile(cs, step);
        const w = Math.max(60, (xs[1] - xs[0]) * 0.6);
        for (const [row, q] of vp.rows) {
          const y0 = e.Y((row + 1) * step),
            y1 = e.Y(row * step);
          const inVa = row >= vp.val && row <= vp.vah;
          const L = (q.vol / vp.maxVol) * w,
            bw = L * (q.vol ? q.buy / q.vol : 0);
          ctx.fillStyle = C.buyA(inVa ? 0.45 : 0.2);
          ctx.fillRect(xs[0], y0, bw, Math.max(1, y1 - y0 - 0.5));
          ctx.fillStyle = C.sellA(inVa ? 0.45 : 0.2);
          ctx.fillRect(xs[0] + bw, y0, L - bw, Math.max(1, y1 - y0 - 0.5));
        }
        for (const [row, lab] of [[vp.poc, 'POC'], [vp.vah + 0.5, 'VAH'], [vp.val - 0.5, 'VAL']] as const) {
          const p = (row + 0.5) * step,
            y = e.Y(p);
          ctx.setLineDash(lab === 'POC' ? [] : [4, 4]);
          line({ x: xs[0], y }, { x: Math.max(xs[1], xs[0] + w), y });
          text(`${lab} ${fmtPx(p)} est.`, Math.max(xs[1], xs[0] + w) + 3, y + 3);
        }
        const nodes = keyNodes(vp);
        tone(0.55);
        for (const [list, lab] of [[nodes.hvn, 'HVN'], [nodes.lvn, 'LVN']] as const)
          for (const row of list) {
            const y = e.Y((row + 0.5) * step);
            ctx.setLineDash(lab === 'HVN' ? [8, 3] : [1, 3]);
            line({ x: xs[0], y }, { x: xs[0] + w, y }, false);
            text(lab, xs[0] + w + 3, y + 3);
          }
        tone(0.4);
        ctx.setLineDash([]);
        for (const x of xs) line({ x, y: e.Y(hi) }, { x, y: e.Y(lo) });
      }
      break;
  }
  ctx.restore();
  return segs;
}
