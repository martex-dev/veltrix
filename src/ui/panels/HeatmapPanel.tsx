import { useMemo, useRef, useState } from 'react';
import type { PanelProps } from './registry';
import { useCanvas, useRaf, useSession, useSetting, useVersion } from '../hooks';
import { C, MONO, SANS, axisLabel, clear, fmtTimeTick, hline, timeTicks, ticks, vline } from '../canvas/draw';
import { buildPalette, type PaletteName } from '../../engines/heatmap';
import { bigTrades } from '../../engines/tape';
import { absorptionMarks, sweepMarks, autoThreshold, liquidityChanges, maxLiquidityLevels, outsideLiquidity, type LiquidityChange } from '../../engines/bookmapAddons';
import { fmtPrice, fmtSize, fmtTime } from '../../core/format';
import { Badge, Check, DataTable, Num, SymbolPicker } from '../components/common';
import { domPower } from '../../engines/heatmap';
import { setPanelSymbol, useSymbol, useWS } from '../../workspace/store';

const AXIS_W = 66;
const COB_W = 70;
const VOL_H = 46;
const TIME_H = 18;

export default function HeatmapPanel({ p, update }: PanelProps) {
  const symbol = useSymbol(p);
  const { s, err } = useSession(symbol);
  const st = p.settings;
  const [palette, setPalette] = useSetting<PaletteName>(st, update, 'palette', 'veltrix');
  const [cut, setCut] = useSetting(st, update, 'cutoff', 0.97);
  const [gamma, setGamma] = useSetting(st, update, 'gamma', 0.6);
  const [showTrades, setShowTrades] = useSetting(st, update, 'trades', true);
  const [minTrade, setMinTrade] = useSetting(st, update, 'minTrade', 0);
  const [bubble, setBubble] = useSetting(st, update, 'bubble', 1);
  const [showCob, setShowCob] = useSetting(st, update, 'cob', true);
  // COB column: size per level, or cumulative size from the best bid/ask outward (Bookmap aggregated/cumulative view)
  const [cobCum, setCobCum] = useSetting(st, update, 'cobCum', false);
  const [showTable, setShowTable] = useSetting(st, update, 'table', false);
  useVersion(() => (showTable ? Math.floor(Date.now() / 2000) : 0), 2000);
  // Sierra Market Depth Historical Graph: per pixel column show the MAX size seen (default) or the LAST sampled size
  const [depthLast, setDepthLast] = useSetting(st, update, 'depthLast', false);
  // Bookmap Absorption & Sweeps add-ons: window, size (0 = automatic: SD multiplier × σ of window volumes over the SD interval)
  const [absOn, setAbsOn] = useSetting(st, update, 'absOn', false);
  const [swOn, setSwOn] = useSetting(st, update, 'swOn', false);
  const [abWin, setAbWin] = useSetting(st, update, 'abWin', 1000);
  const [abMin, setAbMin] = useSetting(st, update, 'abMin', 0);
  const [swMin, setSwMin] = useSetting(st, update, 'swMin', 0);
  const [swLevels, setSwLevels] = useSetting(st, update, 'swLevels', 3);
  const [sdMult, setSdMult] = useSetting(st, update, 'sdMult', 4);
  // Bookmap Liquidity Marker / Max Liquidity Levels / Outside Liquidity
  const [lmOn, setLmOn] = useSetting(st, update, 'lmOn', false);
  const [lmTop, setLmTop] = useSetting(st, update, 'lmTop', 20);
  const [lmMin, setLmMin] = useSetting(st, update, 'lmMin', 0);
  const [lmBbo, setLmBbo] = useSetting(st, update, 'lmBbo', 3);
  const [maxLiqN, setMaxLiqN] = useSetting(st, update, 'maxLiqN', 0);
  const [outOn, setOutOn] = useSetting(st, update, 'outOn', false);
  // Bookmap Trade Impact (order-level venues): tape threshold = manual size, or the given percentile of recent tapes
  const [tiOn, setTiOn] = useSetting(st, update, 'tiOn', false);
  const [tiMin, setTiMin] = useSetting(st, update, 'tiMin', 0);
  const [tiPct, setTiPct] = useSetting(st, update, 'tiPct', 99);
  const lmCache = useRef<{ at: number; key: string; data: LiquidityChange[] }>({ at: 0, key: '', data: [] });
  const thrCache = useRef<{ at: number; key: string; abs: number; sw: number }>({ at: 0, key: '', abs: NaN, sw: NaN });
  const [showEvents, setShowEvents] = useSetting(st, update, 'events', true);
  const [span, setSpan] = useSetting(st, update, 'span', 5 * 60_000);
  const [cluster, setCluster] = useSetting<'smart' | 'price' | 'none' | 'big'>(st, update, 'cluster', 'smart');
  // MotiveWave Big Trades: aggregation window and up to five size tiers (base units)
  const [bigAgg, setBigAgg] = useSetting(st, update, 'bigAgg', 250);
  const [bigTiers, setBigTiers] = useSetting(st, update, 'bigTiers', '1, 5, 10, 25, 50');
  const lut = useMemo(() => buildPalette(palette), [palette]);
  useVersion(() => Math.floor((s?.heat.length ?? 0) / 20), 1000);
  const view = useRef({ follow: true, end: 0, center: NaN, ppt: NaN as number, drag: null as null | { x: number; y: number; end: number; center: number; mode: 'pan' | 'price' } });
  const mouse = useRef<{ x: number; y: number } | null>(null);
  const img = useRef<ImageData | null>(null);
  /** heatmap image cache: rebuilt only when a column arrives, the view moves by a pixel or a setting changes */
  const imgCache = useRef<{ key: string; buf: Float32Array | null; glut: Uint32Array | null; gkey: string }>({ key: '', buf: null, glut: null, gkey: '' });
  const [hover, setHover] = useState<string>('');
  const linkG = p.link;
  const setCross = useWS((x) => x.setCrosshair);

  const canvas = useCanvas(() => poke());
  let lastV = -1;
  const poke = useRaf(
    () => draw(),
    () => {
      const v = (s?.version ?? 0) + (s?.heat.version ?? 0);
      if (v !== lastV) {
        lastV = v;
        return true;
      }
      return false;
    },
    30,
  );

  function draw() {
    const ci = canvas.get();
    if (!ci) return;
    const { ctx, w, h } = ci;
    clear(ctx, w, h);
    if (!s) return;
    const tick = s.inst.tickSize;
    const plotW = Math.max(10, w - AXIS_W - (showCob ? COB_W : 0));
    const plotH = Math.max(10, h - VOL_H - TIME_H);
    const V = view.current;
    const now = s.now();
    if (V.follow) V.end = now + span * 0.06;
    const t1 = V.end,
      t0 = t1 - span;
    // price viewport (in raw ticks)
    const midPi = s.book.ready ? s.book.midPi() : s.store.length ? s.store.price[s.store.idx(s.store.length - 1)] / tick : NaN;
    if (!isFinite(midPi)) {
      ctx.fillStyle = C.tx3;
      ctx.font = `12px ${SANS}`;
      ctx.fillText('Waiting for order book…', 20, 30);
      return;
    }
    if (!isFinite(V.ppt)) V.ppt = Math.max(0.5, plotH / ((midPi * 0.004) || 200)); // ±0.2% initially
    if (V.follow || !isFinite(V.center)) {
      // auto-recentre when price leaves the middle 60% (Bookmap BBO re-centring with tolerance)
      if (!isFinite(V.center) || Math.abs(midPi - V.center) * V.ppt > plotH * 0.3) V.center = midPi;
    }
    const piTop = V.center + plotH / 2 / V.ppt;
    const Y = (pi: number) => (piTop - pi) * V.ppt;
    const X = (t: number) => ((t - t0) / span) * plotW;
    const PI = (y: number) => piTop - y / V.ppt;

    // ── heatmap image ──
    const hm = s.heat;
    const bt = hm.opts.bucketTicks;
    if (!img.current || img.current.width !== Math.ceil(plotW * ci.dpr) || img.current.height !== Math.ceil(plotH * ci.dpr)) img.current = ctx.createImageData(Math.ceil(plotW * ci.dpr), Math.ceil(plotH * ci.dpr));
    const im = img.current;
    const IW = im.width,
      IH = im.height,
      dpr = ci.dpr;
    const firstTs = hm.length ? hm.col(0).ts : Infinity;
    const i0 = Math.max(0, hm.lowerBound(t0) - 1),
      i1 = hm.lowerBound(t1);
    const cache = imgCache.current;
    // the image only changes with a new/updated column, a one-pixel scroll, or a view/setting change
    const imgKey = `${hm.version}|${IW}|${IH}|${Math.floor((t0 / span) * plotW)}|${span}|${piTop}|${V.ppt}|${cut}|${gamma}|${palette}|${depthLast}`;
    if (cache.key !== imgKey) {
      cache.key = imgKey;
      if (!cache.buf || cache.buf.length !== IW * IH) cache.buf = new Float32Array(IW * IH);
      const buf = cache.buf;
      buf.fill(0);
      for (let i = i0; i < i1 && i < hm.length; i++) {
        const c = hm.col(i);
        const nextTs = i + 1 < hm.length ? hm.col(i + 1).ts : now;
        let xa = Math.floor(X(c.ts) * dpr),
          xb = Math.ceil(X(nextTs) * dpr);
        if (xb <= 0 || xa >= IW) continue;
        xa = Math.max(0, xa);
        xb = Math.min(IW, Math.max(xb, xa + 1));
        if (depthLast) for (let y = 0; y < IH; y++) buf.fill(0, y * IW + xa, y * IW + xb); // later samples replace earlier ones in this pixel column
        for (let j = 0; j < c.rows.length; j++) {
          const v = c.bid[j] + c.ask[j];
          if (v <= 0) continue;
          const r = c.rows[j];
          let ya = Math.floor(Y((r + 1) * bt) * dpr),
            yb = Math.ceil(Y(r * bt) * dpr);
          if (yb <= 0 || ya >= IH) continue;
          ya = Math.max(0, ya);
          yb = Math.min(IH, Math.max(yb, ya + 1));
          const per = v; // liquidity per row bucket
          for (let y = ya; y < yb; y++) {
            const o = y * IW;
            for (let x = xa; x < xb; x++) if (depthLast || buf[o + x] < per) buf[o + x] = per;
          }
        }
      }
      // adaptive upper cut-off from the visible distribution
      const sample: number[] = [];
      const stride = Math.max(1, Math.floor(buf.length / 40000));
      for (let k = 0; k < buf.length; k += stride) if (buf[k] > 0) sample.push(buf[k]);
      sample.sort((a, b) => a - b);
      const cap = sample.length ? sample[Math.min(sample.length - 1, Math.floor(cut * sample.length))] : 1;
      const out = new Uint32Array(im.data.buffer);
      const bg = lut[0];
      // gamma curve as a 1024-step table instead of Math.pow per pixel
      const gkey = `${gamma}|${palette}`;
      if (!cache.glut || cache.gkey !== gkey) {
        cache.glut = new Uint32Array(1024);
        for (let g = 0; g < 1024; g++) cache.glut[g] = lut[Math.min(255, Math.floor(Math.pow(g / 1023, gamma) * 255))];
        cache.gkey = gkey;
      }
      const glut = cache.glut;
      const kc = 1023 / cap;
      for (let k = 0; k < buf.length; k++) {
        const v = buf[k];
        out[k] = v > 0 ? glut[v >= cap ? 1023 : (v * kc) | 0] : bg;
      }
    }
    ctx.putImageData(im, 0, 0);

    // region with no recorded order book (honest gap)
    const xNo = Math.min(plotW, X(firstTs));
    if (xNo > 0) {
      ctx.save();
      ctx.fillStyle = '#0a0d12';
      ctx.fillRect(0, 0, xNo, plotH);
      ctx.strokeStyle = '#151b24';
      for (let k = -plotH; k < xNo; k += 10) {
        ctx.beginPath();
        ctx.moveTo(k, plotH);
        ctx.lineTo(k + plotH, 0);
        ctx.stroke();
      }
      if (xNo > 120) {
        ctx.fillStyle = C.tx3;
        ctx.font = `10.5px ${SANS}`;
        ctx.textAlign = 'center';
        ctx.fillText('NO ORDER-BOOK HISTORY', xNo / 2, plotH / 2 - 7);
        ctx.fillText('(not recorded — exchanges provide none)', xNo / 2, plotH / 2 + 8);
      }
      ctx.restore();
    }

    // grid
    const pt = ticks(PI(plotH) * tick, PI(0) * tick, plotH / 60);
    for (const v of pt.ticks) hline(ctx, Y(v / tick), 0, plotW, 'rgba(255,255,255,0.035)');
    const tt = timeTicks(t0, t1, plotW / 110);
    for (const t of tt.ticks) vline(ctx, X(t), 0, plotH, 'rgba(255,255,255,0.035)');

    // BBO lines from sampled columns
    ctx.lineWidth = 1.2;
    for (const side of [1, -1]) {
      ctx.strokeStyle = side > 0 ? C.buy : C.sell;
      ctx.beginPath();
      let pen = false;
      for (let i = i0; i < i1 && i < hm.length; i++) {
        const c = hm.col(i);
        const pi = side > 0 ? c.bestBid : c.bestAsk;
        if (!isFinite(pi)) continue;
        const x = X(c.ts),
          y = Y(pi + (side > 0 ? 0.5 : -0.5) * 0) + (side > 0 ? 0 : 0);
        if (!pen) {
          ctx.moveTo(x, y);
          pen = true;
        } else ctx.lineTo(x, y);
      }
      if (pen && s.book.ready) ctx.lineTo(X(now), Y(side > 0 ? s.book.bestBid : s.book.bestAsk));
      ctx.stroke();
    }
    ctx.lineWidth = 1;

    // ── trades: volume bubbles (Bookmap volume dots) + bottom volume bars ──
    const st0 = s.store;
    const k0 = st0.lowerBound(t0);
    const colPx = 3; // time aggregation per bubble column (pixel slice)
    const volBuy = new Float64Array(Math.ceil(plotW / colPx) + 1),
      volSell = new Float64Array(volBuy.length);
    type Bub = { x: number; pi: number; buy: number; sell: number; pv: number; v: number };
    const bubs = new Map<number, Bub>();
    let totV = 0,
      nT = 0;
    for (let k = k0; k < st0.length; k++) {
      const i = st0.idx(k);
      const ts = st0.ts[i];
      if (ts > t1) break;
      const sz = st0.size[i];
      const xb = Math.floor(X(ts) / colPx);
      if (st0.side[i] > 0) volBuy[xb] += sz;
      else volSell[xb] += sz;
      if (!showTrades || sz < minTrade || cluster === 'big') continue;
      const pi = st0.price[i] / tick;
      // numeric keys (pixel slice × row): string keys per trade per frame were a large part of the draw cost
      const pr = cluster === 'none' ? k : xb * 4_194_304 + ((cluster === 'price' ? Math.round(pi) : Math.round((pi * V.ppt) / 4)) & 4_194_303);
      let b = bubs.get(pr);
      if (!b) bubs.set(pr, (b = { x: xb * colPx + colPx / 2, pi: 0, buy: 0, sell: 0, pv: 0, v: 0 }));
      if (st0.side[i] > 0) b.buy += sz;
      else b.sell += sz;
      b.pv += pi * sz;
      b.v += sz;
      totV += sz;
      nT++;
    }
    if (showTrades && bubs.size) {
      const avg = totV / Math.max(1, bubs.size);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, plotW, plotH);
      ctx.clip();
      const arr = [...bubs.values()].sort((a, b) => a.v - b.v);
      for (const b of arr) {
        const r = Math.min(40, Math.max(1.5, Math.sqrt(b.v / avg) * 3.2 * bubble));
        const y = Y(b.pv / b.v);
        const fb = b.buy / b.v;
        // gradient colour by aggressor mix
        const rr = Math.round(255 * (1 - fb) + 47 * fb),
          gg = Math.round(84 * (1 - fb) + 214 * fb),
          bb = Math.round(112 * (1 - fb) + 160 * fb);
        ctx.fillStyle = `rgba(${rr},${gg},${bb},0.55)`;
        ctx.strokeStyle = `rgba(${rr},${gg},${bb},0.95)`;
        ctx.beginPath();
        ctx.arc(b.x, y, r, 0, Math.PI * 2);
        ctx.fill();
        if (r > 3) ctx.stroke();
        if (r > 13) {
          ctx.fillStyle = '#000';
          ctx.font = `bold 9.5px ${MONO}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(fmtSize(b.v, 1), b.x, y);
        }
      }
      ctx.restore();
    }
    if (absOn || swOn) {
      // thresholds: manual, or automatic from the last 5 minutes (recomputed at most once a second)
      const tc = thrCache.current;
      const key = `${abWin}|${sdMult}|${s.id}`;
      if (now - tc.at > 1000 || tc.key !== key) {
        thrCache.current = { at: now, key, abs: autoThreshold(st0, now, 300_000, abWin, sdMult, true), sw: autoThreshold(st0, now, 300_000, abWin, sdMult, false) };
      }
      const thrA = abMin > 0 ? abMin : thrCache.current.abs;
      const thrS = swMin > 0 ? swMin : thrCache.current.sw;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, plotW, plotH);
      ctx.clip();
      ctx.font = `bold 9px ${MONO}`;
      ctx.textAlign = 'center';
      if (absOn && isFinite(thrA))
        for (const m of absorptionMarks(st0, t0, t1, abWin, thrA)) {
          // passive side colours (Bookmap): sell aggressors absorbed → passive BUYERS (green); buy aggressors absorbed → passive sellers (magenta)
          const col = m.side < 0 ? C.buy : '#ff4fd8';
          const x = X(m.t),
            y = Y(m.price / tick),
            off = m.side < 0 ? 14 : -14;
          ctx.strokeStyle = col;
          ctx.setLineDash([2, 2]);
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x, y + off);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = col;
          ctx.fillRect(x - 4, y + off - 4, 8, 8);
          ctx.fillStyle = C.tx;
          ctx.fillText(`A ${fmtSize(m.vol, 1)}`, x, y + off + (off > 0 ? 13 : -7));
        }
      if (swOn && isFinite(thrS))
        for (const m of sweepMarks(st0, t0, t1, abWin, thrS, swLevels)) {
          const col = m.side > 0 ? C.buy : C.sell;
          const x = X(m.t);
          ctx.strokeStyle = col;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(x, Y(m.lo / tick));
          ctx.lineTo(x, Y(m.hi / tick));
          ctx.stroke();
          ctx.lineWidth = 1;
          const ye = m.side > 0 ? Y(m.hi / tick) - 6 : Y(m.lo / tick) + 6;
          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.moveTo(x, ye + (m.side > 0 ? -5 : 5));
          ctx.lineTo(x - 5, ye);
          ctx.lineTo(x + 5, ye);
          ctx.fill();
          ctx.fillStyle = C.tx;
          ctx.fillText(`S ${fmtSize(m.vol, 1)}/${m.levels}`, x, ye + (m.side > 0 ? -9 : 15));
        }
      ctx.restore();
      ctx.fillStyle = C.tx3;
      ctx.font = `9px ${MONO}`;
      ctx.textAlign = 'left';
      ctx.fillText(`${absOn ? `absorption ≥ ${isFinite(thrA) ? fmtSize(thrA, 2) : '…'}${abMin > 0 ? '' : ' (auto)'} ` : ''}${swOn ? `sweeps ≥ ${isFinite(thrS) ? fmtSize(thrS, 2) : '…'}${swMin > 0 ? '' : ' (auto)'} on ≥${swLevels} levels ` : ''}in ${abWin} ms`, 6, plotH - 6);
    }
    // ── Bookmap Liquidity Marker: size changes within 5 s (cached ≤ 1 s) ──
    if (lmOn) {
      const loRow = Math.floor(PI(plotH) / bt),
        hiRow = Math.ceil(PI(0) / bt);
      const key = `${Math.round(t0 / 1000)}|${Math.round(t1 / 1000)}|${loRow}|${hiRow}|${lmTop}|${lmMin}|${lmBbo}|${s.id}`;
      if (now - lmCache.current.at > 1000 || lmCache.current.key !== key) lmCache.current = { at: now, key, data: liquidityChanges(hm, t0, t1, { windowMs: 5000, topN: lmTop, minChange: lmMin, bboLevels: lmBbo, loRow, hiRow }) };
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, plotW, plotH);
      ctx.clip();
      ctx.font = `bold 9px ${MONO}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      for (const m of lmCache.current.data) {
        const x = X(m.t),
          y = Y(m.row * bt + bt / 2);
        const col = m.change > 0 ? '#3fe0ff' : '#ffb03a';
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.moveTo(x, y - 5);
        ctx.lineTo(x + 5, y);
        ctx.lineTo(x, y + 5);
        ctx.lineTo(x - 5, y);
        ctx.fill();
        ctx.fillStyle = C.tx;
        ctx.fillText(`${m.change > 0 ? '+' : '−'}${fmtSize(Math.abs(m.change), 1)}`, x + 7, y);
      }
      ctx.restore();
    }
    // ── Bookmap Max Liquidity Levels: the N largest resting levels now ──
    if (maxLiqN > 0 && s.book.ready) {
      const top = maxLiquidityLevels([...s.book.bids, ...s.book.asks], maxLiqN);
      ctx.font = `bold 9px ${MONO}`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (const [pi, q] of top) {
        const y = Y(pi);
        if (y < 0 || y > plotH) continue;
        const isBid = pi <= s.book.bestBid;
        ctx.fillStyle = isBid ? C.buyA(0.85) : C.sellA(0.85);
        ctx.fillRect(plotW - 46, y - 5, 44, 10);
        ctx.fillStyle = '#000';
        ctx.fillText(fmtSize(q, 1), plotW - 4, y);
      }
    }
    // ── Bookmap Outside Liquidity: depth beyond the visible range at the left and right edges ──
    if (outOn && hm.length) {
      const loPi = PI(plotH),
        hiPi = PI(0);
      const iL = Math.min(hm.length - 1, Math.max(0, hm.lowerBound(t0))),
        iR = Math.max(0, Math.min(hm.length - 1, hm.lowerBound(t1) - 1));
      ctx.font = `bold 10px ${MONO}`;
      ctx.textBaseline = 'middle';
      for (const [i, left] of [
        [iL, true],
        [iR, false],
      ] as const) {
        const x = left ? 6 : plotW - 6;
        // no recorded book at the left edge (recording started later) → say so instead of showing a later column
        const missing = left && hm.col(i).ts > t0 + span * 0.02;
        const o = missing ? { ask: NaN, bid: NaN, diff: NaN } : outsideLiquidity(hm.col(i), bt, loPi, hiPi);
        ctx.textAlign = left ? 'left' : 'right';
        const box = (y: number, txt: string, col: string) => {
          const tw = ctx.measureText(txt).width;
          ctx.fillStyle = 'rgba(7,9,13,0.8)';
          ctx.fillRect(left ? x - 3 : x - tw - 3, y - 8, tw + 6, 16);
          ctx.fillStyle = col;
          ctx.fillText(txt, x, y);
        };
        if (missing) {
          box(12, '▲ ask — (no book recorded)', C.tx3);
          box(plotH - 12, '▼ bid — (no book recorded)', C.tx3);
          continue;
        }
        box(12, `▲ ask ${fmtSize(o.ask, 1)}`, C.sell);
        box(plotH - 30, `▼ bid ${fmtSize(o.bid, 1)}`, C.buy);
        box(plotH - 12, `Δ ${o.diff >= 0 ? '+' : '−'}${fmtSize(Math.abs(o.diff), 1)}`, o.diff >= 0 ? C.buy : C.sell);
      }
    }
    // ── Bookmap Trade Impact: one icon per large aggressive order, classed by the resting orders it hit ──
    if (tiOn && s.tapes.length) {
      let thr = tiMin;
      if (!(thr > 0)) {
        const recent = s.tapes.filter((t) => t.t1 >= now - 3_600_000).map((t) => t.volume).sort((a, b) => a - b);
        thr = recent.length ? recent[Math.min(recent.length - 1, Math.floor((recent.length * tiPct) / 100))] : Infinity;
      }
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, plotW, plotH);
      ctx.clip();
      ctx.font = `bold 9px ${MONO}`;
      ctx.textBaseline = 'middle';
      for (const tp of s.tapes) {
        if (tp.t1 < t0 || tp.t0 > t1 || tp.volume < thr) continue;
        const x = X(tp.t1),
          y = Y(tp.vwap / tick);
        const buy = tp.side > 0;
        const col = buy ? '#a78bfa' : '#ff9f43';
        const iy = y + (buy ? -26 : 26);
        ctx.strokeStyle = col;
        ctx.setLineDash([2, 2]);
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, iy);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(7,9,13,0.9)';
        ctx.fillRect(x - 7, iy - 7, 14, 14);
        ctx.strokeRect(x - 6.5, iy - 6.5, 13, 13);
        ctx.fillStyle = col;
        if (tp.cls === 'fragmented') for (const [dx, dy] of [[-3, -3], [3, -3], [0, 0], [-3, 3], [3, 3]]) ctx.fillRect(x + dx - 1, iy + dy - 1, 2, 2);
        else if (tp.cls === 'concentrated') (ctx.fillRect(x - 3, iy - 3, 2, 7), ctx.fillRect(x + 1, iy - 3, 2, 7));
        else if (tp.cls === 'large-survived' && tp.large) {
          const f = tp.large.size > 0 ? tp.large.remaining / tp.large.size : 0; // fuller square = more of the large order left
          ctx.fillRect(x - 5, iy + 5 - 10 * f, 10, 10 * f);
        } else {
          ctx.beginPath();
          ctx.moveTo(x - 5, iy + 5);
          ctx.lineTo(x + 5, iy - 5);
          ctx.stroke();
        }
        ctx.textAlign = 'left';
        ctx.fillText(`${fmtSize(tp.volume, 1)}${tp.large ? '/' + fmtSize(tp.large.remaining, 1) : ''}`, x + 9, iy);
      }
      ctx.restore();
      ctx.fillStyle = C.tx3;
      ctx.font = `9px ${MONO}`;
      ctx.textAlign = 'left';
      ctx.fillText(`trade impact ≥ ${isFinite(thr) ? fmtSize(thr, 2) : '…'}${tiMin > 0 ? '' : ` (p${tiPct} of the last hour's tapes)`} · ⁙ fragmented · ‖ concentrated · ▣ large order left · ⟋ large order consumed`, 6, plotH - 18);
    }
    if (showTrades && cluster === 'big') {
      // MotiveWave Big Trades: merged same-price/same-aggressor prints, circles sized by tier, larger on top
      const tiers = bigTiers.split(/[,\s]+/).map(Number).filter((x) => x > 0);
      const bt = bigTrades(st0, t0, t1, bigAgg, tiers);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, plotW, plotH);
      ctx.clip();
      const nT = Math.max(1, tiers.length);
      const drawn = bt.sort((a, b) => a.tier - b.tier || a.size - b.size).slice(-500); // MotiveWave draws at most 500
      for (const b of drawn) {
        const r = (4 + (b.tier / Math.max(1, nT - 1)) * 16) * bubble;
        const x = X(b.t),
          y = Y(b.price / tick);
        ctx.fillStyle = b.side > 0 ? C.buyA(0.35 + 0.1 * b.tier) : C.sellA(0.35 + 0.1 * b.tier);
        ctx.strokeStyle = b.side > 0 ? C.buy : C.sell;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        if (r >= 10) {
          ctx.fillStyle = '#fff';
          ctx.font = `bold 9px ${MONO}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(fmtSize(b.size, 1), x, y);
        }
      }
      ctx.restore();
    }
    // bottom volume strip
    const vy = plotH + 2;
    ctx.fillStyle = C.bg2;
    ctx.fillRect(0, vy, plotW, VOL_H - 4);
    let vmax = 0;
    for (let k = 0; k < volBuy.length; k++) vmax = Math.max(vmax, volBuy[k] + volSell[k]);
    if (vmax > 0)
      for (let k = 0; k < volBuy.length; k++) {
        const tot = volBuy[k] + volSell[k];
        if (!tot) continue;
        const hh = (tot / vmax) * (VOL_H - 6);
        const hb = (volBuy[k] / tot) * hh;
        ctx.fillStyle = C.buyA(0.8);
        ctx.fillRect(k * colPx, vy + VOL_H - 4 - hb, colPx - 0.5, hb);
        ctx.fillStyle = C.sellA(0.8);
        ctx.fillRect(k * colPx, vy + VOL_H - 4 - hh, colPx - 0.5, hh - hb);
      }

    // flow events (observed + heuristic) markers
    if (showEvents) {
      ctx.font = `9px ${MONO}`;
      for (const e of s.flow.events) {
        if (e.ts < t0 || e.ts > t1) continue;
        const x = X(e.ts),
          y = Y(e.price / tick);
        if (y < 0 || y > plotH) continue;
        if (e.kind === 'iceberg') {
          ctx.strokeStyle = C.acc2;
          ctx.beginPath();
          ctx.moveTo(x, y - 6);
          ctx.lineTo(x + 5, y);
          ctx.lineTo(x, y + 6);
          ctx.lineTo(x - 5, y);
          ctx.closePath();
          ctx.stroke();
        } else if (e.kind === 'liquidity-pulled') {
          ctx.strokeStyle = '#ffffff';
          ctx.beginPath();
          ctx.moveTo(x - 4, y - 4);
          ctx.lineTo(x + 4, y + 4);
          ctx.moveTo(x + 4, y - 4);
          ctx.lineTo(x - 4, y + 4);
          ctx.stroke();
        } else if (e.kind === 'sweep') {
          ctx.fillStyle = e.side === 'buy' ? C.buy : C.sell;
          ctx.beginPath();
          const d = e.side === 'buy' ? -1 : 1;
          ctx.moveTo(x - 5, y - 4 * d);
          ctx.lineTo(x + 5, y - 4 * d);
          ctx.lineTo(x, y + 5 * d);
          ctx.fill();
        } else if (e.kind === 'large-order-fill') {
          // observed fill against a known large resting order (Coinbase MBO)
          ctx.fillStyle = C.acc2;
          ctx.beginPath();
          ctx.moveTo(x, y - 5);
          ctx.lineTo(x + 5, y);
          ctx.lineTo(x, y + 5);
          ctx.lineTo(x - 5, y);
          ctx.closePath();
          ctx.fill();
        } else if (e.kind === 'stop-run') {
          // heuristic: sweep + continuation — double chevron in the run direction
          ctx.strokeStyle = C.vio;
          ctx.lineWidth = 2;
          const d = e.side === 'buy' ? -1 : 1;
          for (const o of [0, 5]) {
            ctx.beginPath();
            ctx.moveTo(x - 5, y - (2 - o) * d);
            ctx.lineTo(x, y + (3 + o) * d);
            ctx.lineTo(x + 5, y - (2 - o) * d);
            ctx.stroke();
          }
          ctx.lineWidth = 1;
        }
      }
    }

    // last price
    const lastPx = st0.length ? st0.price[st0.idx(st0.length - 1)] : NaN;

    // ── COB column (current order book) ──
    const cobX = plotW;
    if (showCob && s.book.ready) {
      ctx.fillStyle = C.bg2;
      ctx.fillRect(cobX, 0, COB_W, plotH);
      const rowsPx = new Map<number, [number, number]>();
      const lo = Math.floor(PI(plotH)),
        hi = Math.ceil(PI(0));
      for (const [pi, q] of s.book.bids) if (pi >= lo && pi <= hi) {
        const y = Math.floor(Y(pi));
        const a = rowsPx.get(y) ?? [0, 0];
        a[0] += q;
        rowsPx.set(y, a);
      }
      for (const [pi, q] of s.book.asks) if (pi >= lo && pi <= hi) {
        const y = Math.floor(Y(pi));
        const a = rowsPx.get(y) ?? [0, 0];
        a[1] += q;
        rowsPx.set(y, a);
      }
      if (cobCum) {
        // cumulative depth: running total from the touch outward, drawn as a step area per side
        const bids = [...s.book.bids].filter(([pi]) => pi >= lo).sort((a, b) => b[0] - a[0]);
        const asks = [...s.book.asks].filter(([pi]) => pi <= hi).sort((a, b) => a[0] - b[0]);
        const cum = (lv: [number, number][]) => {
          let t = 0;
          return lv.map(([pi, q]) => [pi, (t += q)] as [number, number]);
        };
        const cb = cum(bids),
          ca = cum(asks);
        const mxc = Math.max(cb.length ? cb[cb.length - 1][1] : 0, ca.length ? ca[ca.length - 1][1] : 0) || 1;
        const rhc = Math.max(1, V.ppt);
        for (const [side, arr] of [
          [1, cb],
          [-1, ca],
        ] as const) {
          ctx.fillStyle = side > 0 ? C.buyA(0.55) : C.sellA(0.55);
          for (const [pi, c] of arr) {
            const y = Y(pi);
            if (y < -rhc || y > plotH + rhc) continue;
            ctx.fillRect(cobX, y - rhc / 2, (c / mxc) * (COB_W - 4), rhc);
          }
        }
        // totals in view + bid share
        const tb = cb.length ? cb[cb.length - 1][1] : 0,
          ta = ca.length ? ca[ca.length - 1][1] : 0;
        ctx.font = `9px ${MONO}`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillStyle = C.sell;
        ctx.fillText(`Σ ${fmtSizeShort(ta)}`, cobX + 2, 2);
        ctx.fillStyle = C.buy;
        ctx.textBaseline = 'bottom';
        ctx.fillText(`Σ ${fmtSizeShort(tb)}`, cobX + 2, plotH - 2);
        ctx.fillStyle = C.tx3;
        ctx.textBaseline = 'middle';
        ctx.fillText(`bid ${tb + ta ? Math.round((tb / (tb + ta)) * 100) : 50}%`, cobX + 2, plotH / 2 + 12);
      }
      // aggregate into 2px rows to keep bars readable
      let mx = 0;
      for (const [, [b, a]] of rowsPx) mx = Math.max(mx, b, a);
      const rh = Math.max(1, V.ppt - 0.5);
      for (const [y, [b, a]] of cobCum ? [] : rowsPx) {
        if (b > 0) {
          ctx.fillStyle = C.buyA(0.75);
          ctx.fillRect(cobX, y - rh / 2, (b / mx) * (COB_W - 4), Math.max(1, rh));
        }
        if (a > 0) {
          ctx.fillStyle = C.sellA(0.75);
          ctx.fillRect(cobX, y - rh / 2, (a / mx) * (COB_W - 4), Math.max(1, rh));
        }
      }
    }
    // ── price axis ──
    const ax = w - AXIS_W;
    ctx.fillStyle = C.axisBg;
    ctx.fillRect(ax, 0, AXIS_W, h);
    vline(ctx, ax, 0, h, C.line);
    ctx.font = `10px ${MONO}`;
    ctx.fillStyle = C.tx3;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (const v of pt.ticks) ctx.fillText(fmtPrice(v, pt.step < tick ? tick : Math.min(tick * 10, pt.step) || tick), ax + 5, Y(v / tick));
    if (isFinite(lastPx)) axisLabel(ctx, ax + 1, Y(lastPx / tick), fmtPrice(lastPx, tick), C.acc, '#000', AXIS_W - 2);
    if (s.book.ready) {
      axisLabel(ctx, ax + 1, Y(s.book.bestBid) + 15, fmtPrice(s.book.toPrice(s.book.bestBid), tick), C.buyA(0.3), C.buy, AXIS_W - 2);
      axisLabel(ctx, ax + 1, Y(s.book.bestAsk) - 15, fmtPrice(s.book.toPrice(s.book.bestAsk), tick), C.sellA(0.3), C.sell, AXIS_W - 2);
    }
    // ── time axis ──
    const ty = plotH + VOL_H;
    ctx.fillStyle = C.axisBg;
    ctx.fillRect(0, ty, ax, TIME_H);
    ctx.fillStyle = C.tx3;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const t of tt.ticks) ctx.fillText(fmtTimeTick(t, tt.step), X(t), ty + 3);
    if (X(now) < plotW) vline(ctx, X(now), 0, plotH, 'rgba(51,225,194,0.25)', [2, 3]);

    // ── crosshair & tooltip ──
    const m = mouse.current;
    if (m && m.x < plotW && m.y < plotH) {
      vline(ctx, m.x, 0, plotH + VOL_H, 'rgba(255,255,255,0.35)', [3, 3]);
      hline(ctx, m.y, 0, ax, 'rgba(255,255,255,0.35)', [3, 3]);
      const pi = Math.round(PI(m.y));
      const t = t0 + (m.x / plotW) * span;
      axisLabel(ctx, ax + 1, m.y, fmtPrice(pi * tick, tick), '#3a4556', '#fff', AXIS_W - 2);
      // liquidity at cursor from the nearest column
      const ci2 = Math.min(hm.length - 1, Math.max(0, hm.lowerBound(t) - 1));
      let liq = 0,
        side = '';
      if (hm.length && hm.col(ci2).ts <= t + hm.opts.intervalMs) {
        const c = hm.col(ci2);
        const r = Math.floor(pi / bt);
        for (let j = 0; j < c.rows.length; j++)
          if (c.rows[j] === r) {
            liq = c.bid[j] + c.ask[j];
            side = c.bid[j] > 0 ? 'bid' : 'ask';
          }
      }
      const txt = `${fmtTime(t, true)}  ${fmtPrice(pi * tick, tick)}  ${liq > 0 ? `resting ${fmtSize(liq)} (${side}${bt > 1 ? `, ${bt}-tick bucket` : ''})` : t < firstTs ? 'no book recorded' : ''}`;
      if (txt !== hover) setHover(txt);
      if (linkG) setCross(linkG, { t, price: pi * tick, src: p.id });
    }
    // sync crosshair from linked panels
    const xc = linkG ? useWS.getState().crosshair[linkG] : null;
    if (xc && xc.src !== p.id && (!m || m.x > plotW)) {
      const x = X(xc.t);
      if (x >= 0 && x <= plotW) vline(ctx, x, 0, plotH, 'rgba(245,181,68,0.5)', [2, 3]);
    }
  }

  const onWheel = (e: React.WheelEvent) => {
    const V = view.current;
    const ci = canvas.get();
    if (!ci || !s) return;
    const plotW = ci.w - AXIS_W - (showCob ? COB_W : 0);
    const priceAxis = e.nativeEvent.offsetX > plotW || e.shiftKey;
    const f = e.deltaY > 0 ? 1.15 : 1 / 1.15;
    if (priceAxis) V.ppt = Math.min(60, Math.max(0.002, V.ppt / f));
    else setSpan(Math.min(4 * 3600_000, Math.max(10_000, span * f)));
    poke();
  };
  const onDown = (e: React.MouseEvent) => {
    const V = view.current;
    const ci = canvas.get();
    if (!ci) return;
    const plotW = ci.w - AXIS_W - (showCob ? COB_W : 0);
    V.drag = { x: e.clientX, y: e.clientY, end: V.end, center: V.center, mode: e.nativeEvent.offsetX > plotW ? 'price' : 'pan' };
  };
  const onMove = (e: React.MouseEvent) => {
    mouse.current = { x: e.nativeEvent.offsetX, y: e.nativeEvent.offsetY };
    const V = view.current;
    const ci = canvas.get();
    if (V.drag && ci) {
      const dx = e.clientX - V.drag.x,
        dy = e.clientY - V.drag.y;
      if (V.drag.mode === 'price') {
        V.ppt = Math.min(60, Math.max(0.002, V.ppt * Math.exp(-dy / 150)));
      } else {
        if (Math.abs(dx) > 2) V.follow = false;
        const plotW = ci.w - AXIS_W - (showCob ? COB_W : 0);
        V.end = V.drag.end - (dx / plotW) * span;
        V.center = V.drag.center + dy / V.ppt;
      }
    }
    poke();
  };
  const onUp = () => {
    view.current.drag = null;
  };

  const kind = s?.kind === 'replay' ? 'replay' : 'live';
  return (
    <>
      <div className="ptools">
        <SymbolPicker value={symbol} onChange={(id) => setPanelSymbol(p, id)} />
        <Badge kind={kind} />
        <span className="dim mono" title="Book history columns recorded since connect">
          {s ? `${s.heat.length} cols · ${s.heat.opts.bucketTicks}×tick` : ''}
        </span>
        <span className="sep" />
        <select value={palette} onChange={(e) => setPalette(e.target.value as PaletteName)} title="Colour map">
          <option value="veltrix">Veltrix</option>
          <option value="thermal">Thermal</option>
          <option value="ocean">Ocean</option>
          <option value="greyscale">Greyscale</option>
        </select>
        <label title="Upper cut-off percentile (sizes above saturate)">
          cut <Num value={cut} step={0.01} min={0.5} max={1} w={52} onChange={setCut} />
        </label>
        <label title="Contrast curve (gamma)">
          γ <Num value={gamma} step={0.05} min={0.1} max={2} w={48} onChange={setGamma} />
        </label>
        <span className="sep" />
        <Check v={showTrades} set={setShowTrades} label="trades" />
        <label title="Minimum trade size for bubbles">
          ≥ <Num value={minTrade} step={0.01} min={0} w={56} onChange={setMinTrade} />
        </label>
        {cluster === 'big' && (
          <>
            <label title="Merge prints at the same price with the same aggressor within this window (ms)">
              agg <Num value={bigAgg} step={50} min={0} max={10000} w={50} onChange={setBigAgg} />ms
            </label>
            <label title="Size tiers (ascending, base units): trades below the first tier are hidden; circle size grows by tier">
              tiers <input value={bigTiers} onChange={(e) => setBigTiers(e.target.value)} style={{ width: 96 }} />
            </label>
          </>
        )}
        <select value={cluster} onChange={(e) => setCluster(e.target.value as any)} title="Volume-dot clustering">
          <option value="smart">smart</option>
          <option value="price">by price</option>
          <option value="none">none</option>
          <option value="big">Big Trades (tiers)</option>
        </select>
        <label title="Bubble scale">
          size <Num value={bubble} step={0.1} min={0.2} max={4} w={44} onChange={setBubble} />
        </label>
        <Check v={showCob} set={setShowCob} label="COB" title="Current order book column" />
        <Check v={showTable} set={setShowTable} label="table" title="Show the recorded order book over time as an accessible data table (one row per 10 s, last 5 minutes)" />
 <Check v={absOn} set={setAbsOn} label="absorb" title="Bookmap Absorption: volume at ONE price and side within the window ≥ size (A markers, passive-side colours)" />
        <Check v={swOn} set={setSwOn} label="sweeps" title="Bookmap Sweeps: volume across ALL prices of one side within the window ≥ size on ≥ N levels (S markers)" />
        {(absOn || swOn) && (
          <>
            <label title="time window (ms)">
              win <Num value={abWin} step={100} min={50} max={60000} w={52} onChange={setAbWin} />
            </label>
            {absOn && (
              <label title="absorption size (0 = automatic)">
                A≥ <Num value={abMin} step={0.5} min={0} w={46} onChange={setAbMin} />
              </label>
            )}
            {swOn && (
              <>
                <label title="sweep size (0 = automatic)">
                  S≥ <Num value={swMin} step={0.5} min={0} w={46} onChange={setSwMin} />
                </label>
                <label title="minimum distinct price levels for a sweep">
                  lv <Num value={swLevels} min={1} max={50} w={36} onChange={setSwLevels} />
                </label>
              </>
            )}
            {(abMin === 0 || swMin === 0) && (
              <label title="automatic mode: threshold = this × σ of window volumes over the last 5 minutes (higher = fewer marks)">
                σ× <Num value={sdMult} step={0.5} min={0.5} max={20} w={40} onChange={setSdMult} />
              </label>
            )}
          </>
        )}
 <Check v={tiOn} set={setTiOn} label="impact" title="Bookmap Trade Impact (order-level data: Coinbase): large aggressive orders classed by the resting orders they hit — OBSERVED from maker/taker order ids; large-order sizes need the level-3 snapshot (DOM › MBO on)" />
        {tiOn && (
          <>
            <label title="tape volume threshold (0 = automatic percentile)">
              ≥ <Num value={tiMin} step={0.1} min={0} w={46} onChange={setTiMin} />
            </label>
            {tiMin === 0 && (
              <label title="automatic: percentile of the last hour's tape volumes">
                p <Num value={tiPct} min={50} max={99.9} step={0.5} w={44} onChange={setTiPct} />
              </label>
            )}
          </>
        )}
 <Check v={lmOn} set={setLmOn} label="liq marks" title="Bookmap Liquidity Marker: resting size changed by ≥ threshold within 5 s (cyan = added, amber = removed); top N, not within N levels of the BBO" />
        {lmOn && (
          <>
            <label title="show only the N largest changes">
              top <Num value={lmTop} min={1} max={500} w={40} onChange={setLmTop} />
            </label>
            <label title="minimum change (0 = auto: just the top N)">
              ≥ <Num value={lmMin} step={0.5} min={0} w={44} onChange={setLmMin} />
            </label>
            <label title="hide markers within N buckets of the best bid/ask">
              BBO± <Num value={lmBbo} min={0} max={100} w={36} onChange={setLmBbo} />
            </label>
          </>
        )}
        <label title="Bookmap Max Liquidity Levels: highlight the N largest resting levels at the right edge (0 = off)">
          max liq <Num value={maxLiqN} min={0} max={50} w={36} onChange={setMaxLiqN} />
        </label>
        <Check v={outOn} set={setOutOn} label="outside" title="Bookmap Outside Liquidity: resting ask size above and bid size below the visible price range, at the left and right edges of the view (within the recorded ±3% band)" />
 <Check v={depthLast} set={setDepthLast} label="last" title="Show the last sampled size per pixel column instead of the maximum (Sierra Market Depth Historical Graph 'use last quantity')" />
        {showCob && <Check v={cobCum} set={setCobCum} label="cum" title="Cumulative depth: running total of resting size from the best bid/ask outward, with in-view totals and bid share" />}
        <Check v={showEvents} set={setShowEvents} label="events" title="Sweeps ▲▼, iceberg ◇ (heuristic), pulled liquidity ✕, large known order hit ◆ (Coinbase MBO), stop run » (heuristic)" />
        <span className="grow" />
        <button
          className={view.current.follow ? 'on' : ''}
          onClick={() => {
            view.current.follow = true;
            view.current.center = NaN;
            poke();
          }}
          title="Follow live / recenter (double-click chart)"
        >
          ⟳ follow
        </button>
      </div>
      <div className="canvas-host" onWheel={onWheel} onMouseDown={onDown} onMouseMove={onMove} onMouseUp={onUp} onMouseLeave={() => ((mouse.current = null), onUp(), poke())} onDoubleClick={() => ((view.current.follow = true), (view.current.center = NaN), poke())}>
        <canvas ref={canvas.ref} style={{ cursor: 'crosshair' }} role="img" aria-label={`Liquidity heatmap of ${symbol}${showTable ? ' — data table below' : " — enable 'table' for a text version"}`} />
        {hover && <div className="legend">{hover}</div>}
        {err && <div className="overlay-msg err">{err}</div>}
        {!s && !err && <div className="overlay-msg">Connecting…</div>}
      </div>
      {showTable && s && s.heat.length > 0 && (() => {
        // one row per 10 s over the last 5 minutes: best bid/ask and resting depth within ±0.25 %
        const tick = s.inst.tickSize;
        const dp = domPower(s.heat, 0.0025, s.heat.length);
        const rows: (string | number)[][] = [];
        let lastT = Infinity;
        for (let k = dp.t.length - 1; k >= 0 && rows.length < 30; k--) {
          if (lastT - dp.t[k] < 10_000) continue;
          lastT = dp.t[k];
          const i = s.heat.lowerBound(dp.t[k]);
          const c = s.heat.col(Math.min(s.heat.length - 1, i));
          const tot = dp.bid[k] + dp.ask[k];
          rows.push([new Date(dp.t[k]).toLocaleTimeString(), fmtPrice(c.bestBid * tick, tick), fmtPrice(c.bestAsk * tick, tick), fmtSize(dp.bid[k], 2), fmtSize(dp.ask[k], 2), tot ? `${Math.round((dp.bid[k] / tot) * 100)}%` : '']);
        }
        return <DataTable caption={`Recorded order book of ${s.id}, newest first: resting size within ±0.25% of mid (every 10 s, ${rows.length} rows)`} columns={['Time', 'Best bid', 'Best ask', 'Bid depth', 'Ask depth', 'Bid share']} rows={rows} />;
      })()}
    </>
  );
}

function fmtSizeShort(v: number) {
  return v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : v >= 1e3 ? (v / 1e3).toFixed(1) + 'K' : v >= 10 ? v.toFixed(0) : v.toFixed(2);
}
