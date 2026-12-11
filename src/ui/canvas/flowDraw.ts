/**
 * Layers of the footprint around its bars: location context (left, muted), liquidity behind the
 * bars, the CVD pane, the order book on the price axis, and the hover read-out.
 */
import { C, MONO, SANS, hline } from './draw';
import { spread } from './lod';
import type { FlowContext } from '../flowContext';
import type { HeatmapHistory } from '../../engines/heatmap';
import { buildPalette } from '../../engines/heatmap';
import type { OrderBook } from '../../engines/orderbook';
import type { TradeStore } from '../../engines/tradeStore';
import { fmtPrice } from '../../core/format';

type Ctx = CanvasRenderingContext2D;

export interface FlowGeo {
  plotW: number;
  plotH: number;
  rowH: number;
  /** ticks per row */
  g: number;
  tick: number;
  /** top edge of row r (r in ticks, a multiple of g) */
  Y: (r: number) => number;
  /** exact pixel of a price */
  YP: (price: number) => number;
}

export const sizeText = (v: number) => {
  const a = Math.abs(v);
  if (!(a > 0)) return '';
  if (a >= 1e6) return (v / 1e6).toFixed(1) + 'M';
  if (a >= 10000) return (v / 1000).toFixed(0) + 'K';
  if (a >= 1000) return (v / 1000).toFixed(1) + 'K';
  if (a >= 100) return v.toFixed(0);
  if (a >= 10) return v.toFixed(1);
  return a >= 1 ? v.toFixed(2) : v.toFixed(3).replace(/^(-?)0\./, '$1.');
};

// ───────────── location: session profile, VWAP bands, key levels ─────────────

/** `xs`: centre pixel and end time of every visible bar, left to right */
export function drawContext(ctx: Ctx, G: FlowGeo, fc: FlowContext, xs: { x: number; t: number }[], o: { profile: boolean; vwap: boolean; levels: boolean }) {
  const { plotW, plotH } = G;
  const pw = Math.min(190, plotW * 0.24);
  if (o.profile && fc.profile.maxVol > 0) {
    const P = fc.profile;
    const rh = Math.max(1, G.YP(0) - G.YP(fc.step));
    for (const [r, q] of P.rows) {
      const y = G.YP((r + 1) * fc.step);
      if (y > plotH || y + rh < 0) continue;
      const inVa = r >= P.val && r <= P.vah;
      const bw = (q.vol / P.maxVol) * pw;
      ctx.fillStyle = inVa ? 'rgba(138,147,162,0.17)' : 'rgba(138,147,162,0.08)';
      ctx.fillRect(0, y, bw, Math.max(1, rh - (rh > 3 ? 1 : 0)));
      if (r === P.poc) {
        ctx.strokeStyle = 'rgba(232,191,88,0.5)';
        ctx.strokeRect(0.5, y + 0.5, bw, Math.max(2, rh - 1));
      }
    }
  }
  if (o.vwap && fc.t.length && xs.length > 1) {
    const at = (t: number) => {
      const i = Math.floor((t - fc.t[0]) / 60_000);
      return i < 0 ? -1 : Math.min(fc.t.length - 1, i);
    };
    const pts = xs.map((p) => ({ x: p.x, i: at(p.t) })).filter((p) => p.i >= 0);
    const line = (k: number) => pts.forEach((p, n) => ctx[n ? 'lineTo' : 'moveTo'](p.x, G.YP(fc.vwap[p.i] + k * fc.sd[p.i])));
    if (pts.length > 1) {
      ctx.beginPath();
      line(1);
      [...pts].reverse().forEach((p) => ctx.lineTo(p.x, G.YP(fc.vwap[p.i] - fc.sd[p.i])));
      ctx.fillStyle = 'rgba(122,167,217,0.05)';
      ctx.fill();
      for (const k of [0, 1, -1, 2, -2, 3, -3]) {
        ctx.strokeStyle = k === 0 ? 'rgba(122,167,217,0.65)' : `rgba(122,167,217,${[0, 0.3, 0.2, 0.15][Math.abs(k)]})`;
        ctx.setLineDash(k === 0 ? [] : [4, 4]);
        ctx.lineWidth = k === 0 ? 1.4 : 1;
        ctx.beginPath();
        line(k);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.lineWidth = 1;
    }
  }
  if (o.levels) {
    ctx.font = `9.5px ${SANS}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    const vis = fc.levels.map((l) => ({ ...l, y: G.YP(l.price) })).filter((l) => l.y > 8 && l.y < plotH);
    for (const l of vis) hline(ctx, l.y, 0, plotW, l.label === 'POC' ? 'rgba(217,171,88,0.35)' : 'rgba(138,147,162,0.28)', [2, 4]);
    ctx.fillStyle = C.tx3;
    for (const l of spread(vis, 11)) ctx.fillText(l.label, 5, l.y - 1);
  }
}

/** price of VWAP and its bands now */
export function vwapLevels(fc: FlowContext | null): { price: number; label: string }[] {
  if (!fc?.vwap.length) return [];
  const v = fc.vwap[fc.vwap.length - 1],
    sd = fc.sd[fc.sd.length - 1];
  return [0, 1, -1, 2, -2, 3, -3].map((k) => ({ price: v + k * sd, label: k ? `VWAP ${k > 0 ? '+' : '−'}${Math.abs(k)}σ` : 'VWAP' }));
}

// ───────────── liquidity behind the bars ─────────────

const HEAT_STEPS = 48;
const HEAT_FILL = (() => {
  const lut = buildPalette('ember');
  return Array.from({ length: HEAT_STEPS }, (_, i) => {
    const c = lut[Math.round((i / (HEAT_STEPS - 1)) * 255)];
    return `rgb(${c & 255},${(c >>> 8) & 255},${(c >>> 16) & 255})`;
  });
})();

interface Strip {
  n: number;
  at: number;
  cols: (Map<number, number> | null)[];
}

/** resting size per footprint row, sampled a few times inside each bar; finished bars are sampled once */
export class FlowHeat {
  private strips = new Map<number, Strip>();
  private key = '';
  private cap = 0;

  draw(ctx: Ctx, G: FlowGeo, hm: HeatmapHistory, bars: { t0: number; t1: number; x: number; w: number; live: boolean }[], alpha: number, now: number) {
    if (!hm.length || alpha <= 0.02) return;
    const bt = hm.opts.bucketTicks,
      g = G.g;
    const key = `${g}|${bt}|${hm.tsAt(0) > 0}`;
    if (key !== this.key) {
      this.strips.clear();
      this.key = key;
    }
    if (this.strips.size > 600) this.strips.clear();
    const first = hm.tsAt(0);
    for (const b of bars) {
      if (b.t1 < first) continue;
      const n = Math.max(1, Math.min(10, Math.round(b.w / 9)));
      const s = this.strips.get(b.t0);
      if (s && s.n === n && (!b.live || now - s.at < 1000)) continue;
      const cols: Strip['cols'] = [];
      for (let k = 0; k < n; k++) {
        const t = b.t0 + ((k + 0.5) / n) * (b.t1 - b.t0);
        if (t < first || t > now + 500) {
          cols.push(null);
          continue;
        }
        const c = hm.col(Math.max(0, hm.lowerBound(t) - 1));
        const m = new Map<number, number>();
        for (let j = 0; j < c.rows.length; j++) {
          const q = c.bid[j] + c.ask[j];
          const p = c.rows[j] * bt;
          if (bt <= g) {
            const r = Math.floor(p / g) * g;
            m.set(r, (m.get(r) ?? 0) + q);
          } else for (let r = Math.floor(p / g) * g; r < p + bt; r += g) m.set(r, (m.get(r) ?? 0) + (q * g) / bt);
        }
        cols.push(m);
      }
      this.strips.set(b.t0, { n, at: now, cols });
    }
    // brightness follows the visible sizes, slowly, so the picture does not flicker
    const vals: number[] = [];
    for (const b of bars) {
      const m = this.strips.get(b.t0)?.cols.find((c) => c);
      if (m) for (const [r, q] of m) if (G.Y(r) > -G.rowH && G.Y(r) < G.plotH) vals.push(q);
    }
    if (!vals.length) return;
    vals.sort((a, b) => a - b);
    const want = vals[Math.min(vals.length - 1, Math.floor(vals.length * 0.985))];
    this.cap = this.cap > 0 && want / this.cap < 4 && this.cap / want < 4 ? this.cap * 0.95 + want * 0.05 : want;
    const lo = Math.max(1e-9, vals[Math.floor(vals.length * 0.3)]);
    const lr = Math.log(Math.max(1.01, this.cap / lo));
    ctx.globalAlpha = alpha;
    for (const b of bars) {
      const s = this.strips.get(b.t0);
      if (!s) continue;
      const cw = b.w / s.n;
      s.cols.forEach((m, k) => {
        if (!m) return;
        // whole pixels: overlapping half-transparent strips drew bright seams between them
        const x = Math.round(b.x + k * cw),
          xw = Math.round(b.x + (k + 1) * cw) - x;
        for (const [r, q] of m) {
          const y = G.Y(r);
          if (y + G.rowH < 0 || y > G.plotH || q <= lo) continue;
          const f = Math.min(1, Math.log(q / lo) / lr);
          ctx.fillStyle = HEAT_FILL[Math.round(f * (HEAT_STEPS - 1))];
          ctx.fillRect(x, y, xw, Math.max(1, G.rowH));
        }
      });
    }
    ctx.globalAlpha = 1;
  }
}

// ───────────── CVD pane ─────────────

export function drawCvd(ctx: Ctx, r: { x: number; y: number; w: number; h: number; axis: number }, bars: { x: number; w: number; cvd: number; hi: number; lo: number; delta: number }[], hover: number, style: 'candles' | 'line' = 'candles', divs: { x0: number; v0: number; x1: number; v1: number; col: string }[] = []) {
  ctx.fillStyle = C.bg2;
  ctx.fillRect(r.x, r.y, r.w, r.h);
  hline(ctx, r.y, r.x, r.x + r.w, C.grid2);
  if (!bars.length) return;
  let lo = Infinity,
    hi = -Infinity;
  for (const b of bars) {
    lo = Math.min(lo, b.cvd, b.lo);
    hi = Math.max(hi, b.cvd, b.hi);
  }
  if (!(hi > lo)) (hi += 1), (lo -= 1);
  const pad = 5;
  const Y = (v: number) => r.y + pad + ((hi - v) / (hi - lo)) * (r.h - 2 * pad);
  ctx.save();
  ctx.beginPath();
  ctx.rect(r.x, r.y, r.w, r.h);
  ctx.clip();
  if (lo < 0 && hi > 0) hline(ctx, Y(0), r.x, r.x + r.w, C.grid2, [3, 3]);
  if (style === 'line') {
    ctx.strokeStyle = C.info;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    bars.forEach((b, i) => ctx[i ? 'lineTo' : 'moveTo'](b.x + b.w / 2, Y(b.cvd)));
    ctx.stroke();
    ctx.lineWidth = 1;
  }
  // each bar as a candle of cumulative delta: from the previous close to its own, wick = extremes inside the bar
  else bars.forEach((b, i) => {
    const prev = i ? bars[i - 1].cvd : b.cvd - b.delta;
    const up = b.cvd >= prev;
    ctx.fillStyle = up ? C.buyA(i === hover ? 0.95 : 0.55) : C.sellA(i === hover ? 0.95 : 0.55);
    const cx = b.x + b.w / 2,
      bw = Math.max(1, Math.min(22, b.w * 0.6));
    ctx.fillRect(Math.round(cx), Y(b.hi), 1, Math.max(1, Y(b.lo) - Y(b.hi)));
    ctx.fillRect(cx - bw / 2, Math.min(Y(prev), Y(b.cvd)), bw, Math.max(1, Math.abs(Y(prev) - Y(b.cvd))));
  });
  for (const d of divs) {
    ctx.strokeStyle = d.col;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(d.x0, Y(d.v0));
    ctx.lineTo(d.x1, Y(d.v1));
    ctx.stroke();
    ctx.lineWidth = 1;
  }
  ctx.restore();
  // read-out on the axis: the bar under the pointer, else the newest
  const b = bars[hover >= 0 ? hover : bars.length - 1];
  ctx.font = `10px ${MONO}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = C.tx3;
  ctx.fillText('CVD', r.axis + 5, r.y + 11);
  ctx.fillStyle = b.cvd >= 0 ? C.buy : C.sell;
  ctx.fillText(`${b.cvd >= 0 ? '+' : ''}${sizeText(b.cvd) || '0'}`, r.axis + 5, r.y + 24);
  if (hover >= 0) hline(ctx, Y(b.cvd), r.x, r.x + r.w, 'rgba(214,219,227,0.25)', [3, 3]);
}

// ───────────── order book on the price axis ─────────────

export interface DomGeo {
  /** left edges and widths; price sits between bid and ask */
  bidX: number;
  bidW: number;
  priceX: number;
  priceW: number;
  askX: number;
  askW: number;
  trX: number;
  trW: number;
}

/** column layout for a panel `w` pixels wide */
export function domLayout(w: number, axisW: number, dom: boolean): DomGeo & { width: number } {
  const side = !dom || w < 360 ? 0 : w < 620 ? 44 : 58;
  const tr = side && w >= 500 ? (w < 820 ? 46 : 62) : 0;
  const width = side * 2 + axisW + tr;
  const x = w - width;
  return { width, bidX: x, bidW: side, priceX: x + side, priceW: axisW, askX: x + side + axisW, askW: side, trX: x + side * 2 + axisW, trW: tr };
}

/** volume traded per row in the last `ms`, per side */
export class RecentVolume {
  private at = 0;
  private key = '';
  rows = new Map<number, { buy: number; sell: number }>();
  get(store: TradeStore, now: number, ms: number, tick: number, g: number) {
    const key = `${ms}|${g}|${tick}`;
    if (now - this.at < 250 && key === this.key && this.at <= now) return this.rows;
    this.at = now;
    this.key = key;
    this.rows = new Map();
    for (let k = store.lowerBound(now - ms); k < store.length; k++) {
      const i = store.idx(k);
      const r = Math.floor(Math.round(store.price[i] / tick) / g) * g;
      let q = this.rows.get(r);
      if (!q) this.rows.set(r, (q = { buy: 0, sell: 0 }));
      if (store.side[i] > 0) q.buy += store.size[i];
      else q.sell += store.size[i];
    }
    return this.rows;
  }
}

export interface DomRows {
  bid: Map<number, number>;
  ask: Map<number, number>;
}

export function bookRows(book: OrderBook, g: number, lo: number, hi: number): DomRows {
  const agg = (m: Map<number, number>) => {
    const out = new Map<number, number>();
    for (const [pi, q] of m)
      if (pi >= lo && pi <= hi) {
        const r = Math.floor(pi / g) * g;
        out.set(r, (out.get(r) ?? 0) + q);
      }
    return out;
  };
  return { bid: agg(book.bids), ask: agg(book.asks) };
}

export function drawDom(ctx: Ctx, G: FlowGeo, D: DomGeo, rows: DomRows, recent: Map<number, { buy: number; sell: number }>, best: { bid: number; ask: number }, secs: number) {
  if (!D.bidW) return;
  const { plotH, rowH } = G;
  const x0 = D.bidX,
    x1 = D.trX + D.trW;
  ctx.fillStyle = C.bg2;
  ctx.fillRect(x0, 0, D.bidW, plotH);
  ctx.fillRect(D.askX, 0, x1 - D.askX, plotH);
  const all = [...rows.bid.values(), ...rows.ask.values()].sort((a, b) => a - b);
  // one huge order must not flatten all the others
  const mx = all.length ? all[Math.floor((all.length - 1) * 0.97)] : 1;
  const median = all.length ? all[all.length >> 1] : 0;
  const text = rowH >= 10;
  const fs = Math.max(8, Math.min(11, rowH - 3));
  const labels: { x: number; y: number; t: string; align: CanvasTextAlign; col: string; bold: boolean; q: number }[] = [];
  const side = (m: Map<number, number>, buy: boolean) => {
    for (const [r, q] of m) {
      const y = G.Y(r);
      if (y + rowH < 0 || y > plotH) continue;
      const wall = median > 0 && q >= median * 4 && q >= mx * 0.9;
      const W = buy ? D.bidW : D.askW;
      const bw = Math.min(1, q / mx) * (W - 3);
      ctx.fillStyle = buy ? C.buyA(wall ? 0.5 : 0.2) : C.sellA(wall ? 0.5 : 0.2);
      // bids grow towards the price from the left, asks from the right: size reads as length as well as colour
      const bx = buy ? D.bidX + D.bidW - bw : D.askX;
      ctx.fillRect(bx, y + (rowH > 4 ? 0.5 : 0), bw, Math.max(1, rowH - (rowH > 4 ? 1 : 0)));
      if (wall && rowH > 5) {
        ctx.strokeStyle = buy ? C.hot.buyA(0.75) : C.hot.sellA(0.75);
        ctx.strokeRect(bx + 0.5, y + 1, bw - 1, rowH - 2);
      }
      labels.push({ x: buy ? D.bidX + D.bidW - 4 : D.askX + 4, y: y + rowH / 2, t: sizeText(q), align: buy ? 'right' : 'left', col: wall ? C.tx : C.num, bold: wall, q });
    }
  };
  side(rows.bid, true);
  side(rows.ask, false);
  if (D.trW) {
    let tm = 0;
    for (const q of recent.values()) tm = Math.max(tm, q.buy + q.sell);
    for (const [r, q] of recent) {
      const y = G.Y(r);
      if (y + rowH < 0 || y > plotH || !tm) continue;
      const tot = q.buy + q.sell;
      const full = (tot / tm) * (D.trW - 4),
        ws = (q.sell / tot) * full;
      ctx.fillStyle = C.sellA(0.4);
      ctx.fillRect(D.trX + 2, y + 1, ws, Math.max(1, rowH - 2));
      ctx.fillStyle = C.buyA(0.4);
      ctx.fillRect(D.trX + 2 + ws, y + 1, full - ws, Math.max(1, rowH - 2));
      labels.push({ x: D.trX + 5, y: y + rowH / 2, t: sizeText(tot), align: 'left', col: C.num, bold: false, q: 0 });
    }
  }
  ctx.textBaseline = 'middle';
  // too thin for a number in every row: only the largest resting sizes, spaced out
  const shown = text ? labels : spread(labels.filter((l) => l.q > 0).sort((a, b) => b.q - a.q).slice(0, 14), 11);
  for (const l of shown) {
    if (l.y < 6 || l.y > plotH - 4) continue;
    ctx.font = `${l.bold ? '500 ' : ''}${text ? fs : 9.5}px ${MONO}`;
    ctx.textAlign = l.align;
    ctx.fillStyle = l.col;
    ctx.fillText(l.t, l.x, l.y);
  }
  // spread: where bids end and asks begin
  for (const [pi, buy] of [
    [best.bid, true],
    [best.ask, false],
  ] as const) {
    if (!isFinite(pi)) continue;
    const y = G.Y(Math.floor(pi / G.g) * G.g);
    ctx.strokeStyle = buy ? C.buyA(0.6) : C.sellA(0.6);
    ctx.strokeRect((buy ? D.bidX : D.askX) + 0.5, y + 0.5, (buy ? D.bidW : D.askW) - 1, Math.max(2, rowH - 1));
  }
  ctx.font = `9px ${SANS}`;
  ctx.textBaseline = 'top';
  ctx.textAlign = 'center';
  for (const [x, w, t] of [
    [D.bidX, D.bidW, 'Bids'],
    [D.askX, D.askW, 'Asks'],
    [D.trX, D.trW, `Traded ${secs}s`],
  ] as const) {
    if (!w) continue;
    ctx.fillStyle = 'rgba(22,25,30,0.92)';
    ctx.fillRect(x, 0, w, 14);
    ctx.fillStyle = C.tx3;
    ctx.fillText(t, x + w / 2, 3, w - 4);
  }
}

// ───────────── hover read-out ─────────────

export type HudLine = { k: string; v: string; col?: string } | null;

/** floating box beside the pointer; a null line is a divider */
export function drawHud(ctx: Ctx, x: number, y: number, title: string, lines: HudLine[], bounds: { w: number; h: number }) {
  const lh = 15,
    pad = 9;
  ctx.font = `10.5px ${MONO}`;
  let kw = 0,
    vw = 0;
  for (const l of lines) if (l) ((kw = Math.max(kw, ctx.measureText(l.k).width)), (vw = Math.max(vw, ctx.measureText(l.v).width)));
  ctx.font = `600 11px ${SANS}`;
  const W = Math.max(kw + vw + 18, ctx.measureText(title).width) + pad * 2;
  const H = pad * 2 + 17 + lines.reduce((a, l) => a + (l ? lh : 7), 0);
  let bx = x + 18,
    by = y + 14;
  if (bx + W > bounds.w - 4) bx = x - W - 18;
  if (by + H > bounds.h - 4) by = Math.max(4, bounds.h - H - 4);
  bx = Math.max(4, bx);
  ctx.fillStyle = 'rgba(27,31,37,0.96)';
  ctx.strokeStyle = '#323945';
  ctx.beginPath();
  ctx.roundRect(bx + 0.5, by + 0.5, W, H, 6);
  ctx.fill();
  ctx.stroke();
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = C.tx;
  ctx.fillText(title, bx + pad, by + pad + 6);
  ctx.font = `10.5px ${MONO}`;
  let yy = by + pad + 24;
  for (const l of lines) {
    if (!l) {
      hline(ctx, yy - 5, bx + pad, bx + W - pad, '#323945');
      yy += 7;
      continue;
    }
    ctx.textAlign = 'left';
    ctx.fillStyle = C.tx3;
    ctx.fillText(l.k, bx + pad, yy);
    ctx.textAlign = 'right';
    ctx.fillStyle = l.col ?? C.tx;
    ctx.fillText(l.v, bx + W - pad, yy);
    yy += lh;
  }
}

export const hudPrice = (pi: number, tick: number) => fmtPrice(pi * tick, tick);
