import { useMemo, useRef, useState } from 'react';
import type { PanelProps } from './registry';
import { useCanvas, useLinkedCrosshair, useRaf, useSession, useSetting, useVersion } from '../hooks';
import { C, MONO, SANS, axisLabel, clear, fmtTimeTick, hline, timeTicks, ticks, vline } from '../canvas/draw';
import { buildPalette, easeLimit, toneTable, type PaletteName } from '../../engines/heatmap';
import { WallTracker } from '../../engines/walls';
import { drawHud, type HudLine } from '../canvas/flowDraw';
import { spread } from '../canvas/lod';
import { TradeBubbles } from '../../engines/tradeBubbles';
import { HeatRaster } from '../../engines/heatRaster';
import { AnchoredVwap, autoSpan, changeCorrelation, declutter, midSeries, pocOf, regionEvents, type RegionEvent } from '../../engines/heatTools';
import { useAlerts } from '../../alerts/alerts';
import { askText } from '../components/askText';
import { drawScripts } from '../scriptHost';
import { TradeCandles, candleLen } from '../../engines/tradeCandles';
import { bigTrades } from '../../engines/tape';
import { absorptionMarks, sweepMarks, autoThreshold, liquidityChanges, maxLiquidityLevels, outsideLiquidity, type LiquidityChange } from '../../engines/bookmapAddons';
import { fmtDuration, fmtPrice, fmtSize, fmtTime } from '../../core/format';
import { Badge, Check, DataTable, Num, SetGroup, SettingsSheet, SymbolPicker, Tools } from '../components/common';
import { domPower } from '../../engines/heatmap';
import { setPanelSymbol, useSymbol, useWS } from '../../workspace/store';
import { TradeBar, TradeMenuItems, drawTradeLines, dropOrder, hitTradeLine, type TradeLine } from '../trade';
import { paper } from '../../paper/instance';

/** bubble fill and outline by share of buyers (0…32), calm and (for outsized trades) saturated: building colour strings per bubble per frame was most of the draw */
const mix = (sell: number[], buy: number[], a: number, b: number) =>
  Array.from({ length: 33 }, (_, i) => {
    const f = i / 32,
      c = sell.map((v, k) => Math.round(v * (1 - f) + buy[k] * f)).join(',');
    return [`rgba(${c},${a})`, `rgba(${c},${b})`] as const;
  });
const MIX = mix([224,98,108], [69,181,131], 0.3, 0.75);
const MIX_HOT = mix([244,90,110], [94,224,168], 0.28, 1);
const AXIS_W = 66;
const COB_W = 84;
const VOL_H = 46;
const TIME_H = 18;
const AVW_COLORS = ['#d9ab58', '#9d8fe0', '#7aa7d9', '#d58aae', '#a8c46a', '#dcbc6c'];
/** a price level or note placed on the heatmap */
interface Level {
  id: string;
  sym: string;
  price: number;
  text: string;
  alertId?: string;
}
/** an anchored VWAP line: at a fixed time, or at the start of each UTC day */
interface Anchor {
  id: string;
  sym: string;
  t: number | 'day';
  name: string;
}
const rid = () => Math.random().toString(36).slice(2, 8);
const dayStart = (t: number) => Math.floor(t / 86_400_000) * 86_400_000;

export default function HeatmapPanel({ p, update }: PanelProps) {
  const symbol = useSymbol(p);
  const { s, err } = useSession(symbol);
  const st = p.settings;
  const [palette, setPalette] = useSetting<PaletteName>(st, update, 'palette', 'ember');
  const [cut, setCut] = useSetting(st, update, 'cutoff', 0.992);
  const [gamma, setGamma] = useSetting(st, update, 'tone', 1);
  const [showTrades, setShowTrades] = useSetting(st, update, 'trades', true);
  const [candlesOn, setCandlesOn] = useSetting(st, update, 'candles', false);
  const tradeCandles = useRef(new TradeCandles());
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
  // Bookmap colour and depth settings: absolute / lower cut-off, vertical smoothing, depth levels, aggregated depth
  const [cutAbs, setCutAbs] = useSetting(st, update, 'cutAbs', 0);
  const [cutLow, setCutLow] = useSetting(st, update, 'cutLow', 0.4);
  const [smooth, setSmooth] = useSetting(st, update, 'smooth', -1);
  const [levelsN, setLevelsN] = useSetting(st, update, 'levelsN', 0);
  const [aggDepth, setAggDepth] = useSetting(st, update, 'aggDepth', false);
  const [more, setMore] = useState(false);
  // anchored VWAP lines, POC of the visible range, levels/notes, second instrument
  const [anchors, setAnchors] = useSetting<Anchor[]>(st, update, 'anchors', []);
  const [avwSd, setAvwSd] = useSetting(st, update, 'avwSd', 1);
  const [pocOn, setPocOn] = useSetting(st, update, 'pocOn', false);
  const [marks, setMarks] = useSetting<Level[]>(st, update, 'marks', []);
  const [over, setOver] = useSetting(st, update, 'over', '');
  const [overMode, setOverMode] = useSetting<'fit' | 'pct'>(st, update, 'overMode', 'fit');
  const { s: so, err: overErr } = useSession(over || null);
  const avw = useRef(new Map<string, AnchoredVwap>());
  const pocCache = useRef({ at: 0, key: '', v: NaN });
  const corr = useRef({ at: 0, key: '', r: NaN, n: 0 });
  const geo = useRef<{ t0: number; plotW: number; plotH: number; piTop: number; ppt: number } | null>(null);
  // Bookmap events list: drag a box, list what happened inside it
  const [inspect, setInspect] = useState(false);
  const [tradeOn, setTradeOn] = useSetting(st, update, 'trade', false);
  const [tQty, setTQty] = useSetting(st, update, 'tQty', 0.01);
  const lines = useRef<TradeLine[]>([]);
  const lineDrag = useRef<{ id: number; y: number; y0: number } | null>(null);
  const box = useRef<null | { x0: number; y0: number; x1: number; y1: number }>(null);
  const [evs, setEvs] = useState<{ events: RegionEvent[]; truncated: boolean; title: string } | null>(null);
  const [menu, setMenu] = useState<null | { x: number; y: number; t: number; price: number; near?: Level }>(null);
  const [showEvents, setShowEvents] = useSetting(st, update, 'events', true);
  // 0 = automatic: as much as has been recorded, up to five minutes
  const [spanSet, setSpan] = useSetting(st, update, 'span', 0);
  const [spanAuto, setSpanAuto] = useState(60_000);
  const span = spanSet || spanAuto;
  const [wallsN, setWallsN] = useSetting(st, update, 'walls', 6);
  const walls = useRef<{ hm: unknown; t: WallTracker }>({ hm: null, t: new WallTracker() });
  const limits = useRef({ cap: 0, lo: 0, tc: 0, tl: 0, full: 0 });
  const [cluster, setCluster] = useSetting<'smart' | 'price' | 'none' | 'big'>(st, update, 'cluster', 'smart');
  // MotiveWave Big Trades: aggregation window and up to five size tiers (base units)
  const [bigAgg, setBigAgg] = useSetting(st, update, 'bigAgg', 250);
  const [bigTiers, setBigTiers] = useSetting(st, update, 'bigTiers', '1, 5, 10, 25, 50');
  const lut = useMemo(() => buildPalette(palette), [palette]);
  useVersion(() => Math.floor((s?.heat.length ?? 0) / 20), 1000);
  const view = useRef({ follow: true, end: 0, center: NaN, ppt: NaN as number, auto: true, hold: false, drag: null as null | { x: number; y: number; end: number; center: number; ppt: number; mode: 'pan' | 'price' } });
  const mouse = useRef<{ x: number; y: number } | null>(null);
  /** heatmap picture: repainted incrementally, coloured into an offscreen canvas only when it changed */
  const pic = useRef<{ raster: HeatRaster; cv: HTMLCanvasElement | null; im: ImageData | null; key: string; glut: Uint32Array | null; gkey: string; seen: number }>({ raster: new HeatRaster(), cv: null, im: null, key: '', glut: null, gkey: '', seen: -1 });
  /** trades grouped into bubbles, kept up to date trade by trade */
  const tradeAgg = useRef(new TradeBubbles());
  const linkG = p.link;
  const setCross = useWS((x) => x.setCrosshair);

  const canvas = useCanvas(() => poke());
  let lastV = -1;
  const poke = useRaf(
    () => draw(),
    () => {
      const v = (s?.version ?? 0) + (s?.heat.version ?? 0) + (over ? (so?.heat.version ?? 0) : 0) + paper.version;
      if (v !== lastV) {
        lastV = v;
        return true;
      }
      return false;
    },
    30,
  );

  useLinkedCrosshair(linkG, p.id, poke);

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
    if (V.auto || !isFinite(V.ppt)) {
      // until zoomed by hand: ±0.25 % around the price, or enough to show all the movement in view
      let lo = midPi,
        hi = midPi;
      for (let i = s.heat.lowerBound(t0); i < s.heat.length; i += 5) {
        const c = s.heat.meta(i);
        if (c.bestBid > 0) lo = Math.min(lo, c.bestBid);
        if (c.bestAsk > 0) hi = Math.max(hi, c.bestAsk);
      }
      const want = plotH / Math.max(midPi * 0.005, (hi - lo) * 2, 20);
      // steps of 20 %: every change repaints the whole picture
      if (!isFinite(V.ppt) || want / V.ppt > 1.2 || V.ppt / want > 1.2) V.ppt = want;
    }
    if ((V.follow && !V.hold) || !isFinite(V.center)) {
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
    const dpr = ci.dpr;
    const IW = Math.ceil(plotW * dpr),
      IH = Math.ceil(plotH * dpr);
    const firstTs = hm.length ? hm.tsAt(0) : Infinity;
    const i0 = Math.max(0, hm.lowerBound(t0) - 1),
      i1 = hm.lowerBound(t1);
    const P = pic.current;
    P.raster.update({ hm, W: IW, H: IH, k: (plotW * dpr) / span, t0, piTop, ppt: V.ppt * dpr, depthLast, now, levels: levelsN, cumulative: aggDepth });
    geo.current = { t0, plotW, plotH, piTop, ppt: V.ppt };
    // colour only when the raster or a colour setting changed
    // smoothing 'auto' (−1): rows thinner than a few pixels are averaged over more neighbours
    const rowPx = bt * V.ppt * dpr;
    const smoothPx = smooth < 0 ? (rowPx < 1.5 ? 3 : rowPx < 3 ? 2 : rowPx < 6 ? 1 : 0) : smooth;
    const M = limits.current;
    if (M.tc === 0 || P.raster.version !== pic.current.seen) {
      pic.current.seen = P.raster.version;
      const wantCap = cutAbs > 0 ? cutAbs : P.raster.cutoff(cut),
        wantLo = P.raster.cutoff(cutLow);
      // after a zoom or pan the limits move quickly, while prices scroll by slowly: no flicker
      const step = P.raster.fullRepaints !== M.full ? 0.4 : 0.06;
      M.full = P.raster.fullRepaints;
      M.cap = cutAbs > 0 ? cutAbs : easeLimit(M.cap, wantCap, step);
      M.lo = Math.min(M.cap * 0.8, easeLimit(M.lo, wantLo, step));
      // the colour table is rebuilt only for a visible change
      if (!(Math.abs(M.cap / M.tc - 1) < 0.01 && Math.abs(M.lo / M.tl - 1) < 0.02)) ((M.tc = M.cap), (M.tl = M.lo));
    }
    const picKey = `${P.raster.version}|${M.tc}|${M.tl}|${gamma}|${palette}|${smoothPx}`;
    if (!P.cv) P.cv = document.createElement('canvas');
    const octx = P.cv.getContext('2d', { alpha: false })!;
    if (!P.im || P.cv.width !== IW || P.cv.height !== IH) {
      P.cv.width = IW;
      P.cv.height = IH;
      P.im = octx.createImageData(IW, IH);
      P.key = '';
    }
    if (P.key !== picKey) {
      P.key = picKey;
      const gkey = `${gamma}|${palette}|${M.tc}|${M.tl}`;
      if (!P.glut || P.gkey !== gkey) {
        P.glut = toneTable(lut, M.tl, M.tc, gamma);
        P.gkey = gkey;
      }
      P.raster.colour(new Uint32Array(P.im.data.buffer), M.tc, P.glut, lut[0], 0, smoothPx);
      octx.putImageData(P.im, 0, 0);
    }
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(P.cv, 0, 0, IW / dpr, IH / dpr);

    // region with no recorded order book: left plain, and said so
    const xNo = Math.min(plotW, X(firstTs));
    if (!spanSet && hm.length) {
      const want = autoSpan(now - firstTs);
      if (want !== spanAuto) setSpanAuto(want);
    }
    if (xNo > 0) {
      ctx.fillStyle = C.bg2;
      ctx.fillRect(0, 0, xNo, plotH);
      vline(ctx, xNo, 0, plotH, C.line);
      if (xNo > 150) {
        ctx.fillStyle = C.tx3;
        ctx.font = `10.5px ${SANS}`;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'top';
        ctx.fillText('order book recorded from here →', xNo - 8, 8);
      }
    }

    // grid
    const pt = ticks(PI(plotH) * tick, PI(0) * tick, plotH / 60);
    for (const v of pt.ticks) hline(ctx, Y(v / tick), 0, plotW, 'rgba(221,225,232,0.035)');
    const tt = timeTicks(t0, t1, plotW / 110);
    for (const t of tt.ticks) vline(ctx, X(t), 0, plotH, 'rgba(221,225,232,0.035)');

    // BBO lines from sampled columns
    ctx.lineWidth = 1.1;
    for (const side of [1, -1]) {
      ctx.strokeStyle = side > 0 ? C.buyA(0.9) : C.sellA(0.9);
      ctx.beginPath();
      let pen = false;
      for (let i = i0; i < i1 && i < hm.length; i++) {
        const c = hm.meta(i);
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

    if (candlesOn) {
      // candles from the trades, over the resting orders; the bar length follows the zoom
      const ms = candleLen(span);
      const bw = Math.max(2, (ms / span) * plotW * 0.62);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, plotW, plotH);
      ctx.clip();
      for (const b of tradeCandles.current.update(s.store, ms)) {
        if (b.t + ms < t0 || b.t > t1) continue;
        const x = X(b.t + ms / 2),
          up = b.c >= b.o,
          y0 = Y(Math.max(b.o, b.c) / tick),
          y1 = Y(Math.min(b.o, b.c) / tick);
        ctx.fillStyle = up ? C.buyA(0.9) : C.sellA(0.9);
        ctx.fillRect(Math.round(x) - 0.5, Y(b.h / tick), 1.4, Math.max(1, Y(b.l / tick) - Y(b.h / tick)));
        // hollow when up, so that the side is also told by shape
        ctx.fillStyle = up ? 'rgba(18,20,23,0.75)' : C.sellA(0.85);
        ctx.fillRect(x - bw / 2, y0, bw, Math.max(1, y1 - y0));
        ctx.strokeStyle = up ? C.buy : C.sell;
        ctx.strokeRect(x - bw / 2, y0, bw, Math.max(1, y1 - y0));
      }
      ctx.restore();
    }

    // ── trades: volume bubbles (Bookmap volume dots) + bottom volume bars ──
    const st0 = s.store;
    const colPx = 3; // time aggregation per bubble column (pixel slice)
    const sliceMs = (colPx / plotW) * span;
    const rowPi = !showTrades || cluster === 'big' ? null : cluster === 'none' ? 0 : cluster === 'price' ? 1 : 4 / V.ppt;
    const tb = tradeAgg.current;
    tb.update({ store: st0, t0, t1, sliceMs, tick, rowPi, minSize: minTrade });
    const sl0 = Math.floor(t0 / sliceMs),
      nSl = Math.floor(t1 / sliceMs) - sl0 + 1;
    const xSl = (k: number) => X((sl0 + k) * sliceMs);
    type Bub = { x: number; buy: number; sell: number; pv: number; v: number };
    const bubs: Bub[] = [];
    let totV = 0;
    for (let k = 0; k < nSl; k++) {
      const sl = tb.slices.get(sl0 + k);
      if (!sl) continue;
      const x = xSl(k) + colPx / 2;
      for (const q of sl.bubbles.values()) {
        bubs.push({ x, buy: q.buy, sell: q.sell, pv: q.pv, v: q.v });
        totV += q.v;
      }
    }
    if (showTrades && bubs.length) {
      const avg = totV / bubs.length;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, plotW, plotH);
      ctx.clip();
      const arr = bubs.sort((a, b) => a.v - b.v);
      for (const b of arr) {
        const rel = b.v / avg;
        const r = Math.min(26, Math.max(1.2, Math.sqrt(rel) * 2.4 * bubble));
        const y = Y(b.pv / b.v);
        // gradient colour by aggressor mix
        const [fill, stroke] = (rel > 25 ? MIX_HOT : MIX)[Math.round((b.buy / b.v) * 32)];
        ctx.fillStyle = fill;
        ctx.strokeStyle = stroke;
        ctx.beginPath();
        ctx.arc(b.x, y, r, 0, Math.PI * 2);
        ctx.fill();
        if (r > 3) ctx.stroke();
        if (r > 14) {
          ctx.fillStyle = '#dde1e8';
          ctx.font = `500 9.5px ${MONO}`;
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
      ctx.font = `500 9px ${MONO}`;
      ctx.textAlign = 'center';
      if (absOn && isFinite(thrA))
        for (const m of absorptionMarks(st0, t0, t1, abWin, thrA)) {
          // passive side colours (Bookmap): sell aggressors absorbed → passive BUYERS (green); buy aggressors absorbed → passive sellers (magenta)
          const col = m.side < 0 ? C.buy : '#c48ad0';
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
      ctx.font = `500 9px ${MONO}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      for (const m of lmCache.current.data) {
        const x = X(m.t),
          y = Y(m.row * bt + bt / 2);
        const col = m.change > 0 ? '#62cbe0' : '#d9a050';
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
      ctx.font = `500 9px ${MONO}`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (const [pi, q] of top) {
        const y = Y(pi);
        if (y < 0 || y > plotH) continue;
        const isBid = pi <= s.book.bestBid;
        ctx.fillStyle = isBid ? C.buyA(0.85) : C.sellA(0.85);
        ctx.fillRect(plotW - 46, y - 5, 44, 10);
        ctx.fillStyle = '#121417';
        ctx.fillText(fmtSize(q, 1), plotW - 4, y);
      }
    }
    // ── Bookmap Outside Liquidity: depth beyond the visible range at the left and right edges ──
    if (outOn && hm.length) {
      const loPi = PI(plotH),
        hiPi = PI(0);
      const iL = Math.min(hm.length - 1, Math.max(0, hm.lowerBound(t0))),
        iR = Math.max(0, Math.min(hm.length - 1, hm.lowerBound(t1) - 1));
      ctx.font = `500 10px ${MONO}`;
      ctx.textBaseline = 'middle';
      for (const [i, left] of [
        [iL, true],
        [iR, false],
      ] as const) {
        const x = left ? 6 : plotW - 6;
        // no recorded book at the left edge (recording started later) → say so instead of showing a later column
        const missing = left && hm.tsAt(i) > t0 + span * 0.02;
        const o = missing ? { ask: NaN, bid: NaN, diff: NaN } : outsideLiquidity(hm.col(i), bt, loPi, hiPi);
        ctx.textAlign = left ? 'left' : 'right';
        const box = (y: number, txt: string, col: string) => {
          const tw = ctx.measureText(txt).width;
          ctx.fillStyle = 'rgba(18,20,23,0.8)';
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
      ctx.font = `500 9px ${MONO}`;
      ctx.textBaseline = 'middle';
      for (const tp of s.tapes) {
        if (tp.t1 < t0 || tp.t0 > t1 || tp.volume < thr) continue;
        const x = X(tp.t1),
          y = Y(tp.vwap / tick);
        const buy = tp.side > 0;
        const col = buy ? '#9d8fe0' : '#d9925c';
        const iy = y + (buy ? -26 : 26);
        ctx.strokeStyle = col;
        ctx.setLineDash([2, 2]);
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, iy);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(18,20,23,0.9)';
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
          ctx.fillStyle = '#dde1e8';
          ctx.font = `500 9px ${MONO}`;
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
    for (let k = 0; k < nSl; k++) {
      const sl = tb.slices.get(sl0 + k);
      if (sl) vmax = Math.max(vmax, sl.buy + sl.sell);
    }
    if (vmax > 0)
      for (let k = 0; k < nSl; k++) {
        const sl = tb.slices.get(sl0 + k);
        const tot = sl ? sl.buy + sl.sell : 0;
        if (!tot) continue;
        const hh = (tot / vmax) * (VOL_H - 6);
        const hb = (sl!.buy / tot) * hh;
        ctx.fillStyle = C.buyA(0.8);
        ctx.fillRect(xSl(k), vy + VOL_H - 4 - hb, colPx - 0.5, hb);
        ctx.fillStyle = C.sellA(0.8);
        ctx.fillRect(xSl(k), vy + VOL_H - 4 - hh, colPx - 0.5, hh - hb);
      }

    drawTools(ctx, { t0, t1, plotW, plotH, tick, now, X, Y, PI });
    drawScripts(ctx, s.id, { X, Y: (px) => Y(px / tick), t0, t1, w: plotW, h: plotH });
    lines.current = drawTradeLines(ctx, { symbol: s.id, Y: (px) => Y(px / tick), x: 0, w: plotW, top: 0, bottom: plotH, tick, last: paper.last(s.id), drag: lineDrag.current });

    // flow events (observed + heuristic) markers
    if (showEvents) {
      ctx.font = `9px ${MONO}`;
      ctx.textBaseline = 'middle';
      const raw = s.flow.events.filter((e) => e.ts >= t0 && e.ts <= t1).map((e) => ({ x: X(e.ts), y: Y(e.price / tick), kind: e.kind, side: e.side ?? '', size: e.size ?? 0 })).filter((e) => e.y > 0 && e.y < plotH);
      // overlapping marks of a kind become one; only the largest cancellations are worth a mark
      for (const e of declutter(raw, 40, 18, { 'liquidity-pulled': 8, sweep: 15, iceberg: 10 })) {
        const { x, y } = e;
        if (e.n > 1 && (e.kind === 'iceberg' || e.kind === 'sweep')) {
          ctx.fillStyle = C.tx2;
          ctx.textAlign = 'left';
          ctx.fillText(`×${e.n}`, x + 8, y);
        }
        if (e.kind === 'iceberg') {
          ctx.strokeStyle = C.hot.yellow;
          ctx.beginPath();
          ctx.moveTo(x, y - 6);
          ctx.lineTo(x + 5, y);
          ctx.lineTo(x, y + 6);
          ctx.lineTo(x - 5, y);
          ctx.closePath();
          ctx.stroke();
        } else if (e.kind === 'liquidity-pulled') {
          ctx.strokeStyle = 'rgba(214,219,227,0.65)';
          ctx.beginPath();
          ctx.moveTo(x - 3, y - 3);
          ctx.lineTo(x + 3, y + 3);
          ctx.moveTo(x + 3, y - 3);
          ctx.lineTo(x - 3, y + 3);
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

    // ── walls: the largest resting orders in view, since when, and how large ──
    if (wallsN > 0 && hm.length) {
      const W = walls.current;
      if (W.hm !== hm || W.t.lastTs > now + 1000) walls.current = { hm, t: new WallTracker() };
      const tr = walls.current.t;
      // one sample a second is enough to tell an order's age
      for (let i = Math.max(0, hm.lowerBound(Math.max(tr.lastTs + 1, now - 3_600_000))), at = tr.lastTs; i < hm.length; i++) {
        const m = hm.meta(i);
        if (m.ts - at < 1000 || !isFinite(m.bestBid + m.bestAsk)) continue;
        at = m.ts;
        tr.add(hm.col(i), (m.bestBid + m.bestAsk) / 2 / bt);
      }
      const vis = tr.top(60).map((q) => ({ ...q, y: Y((q.row + 0.5) * bt) })).filter((q) => q.y > 8 && q.y < plotH - 8);
      ctx.font = `500 10px ${MONO}`;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'right';
      const xr = Math.min(plotW, X(now));
      for (const q of spread(vis, 15).slice(0, wallsN)) {
        const age = now - q.since;
        const txt = `${fmtSize(q.size, 1)} · ${age < 60_000 ? Math.max(1, Math.round(age / 1000)) + 's' : age < 3_600_000 ? Math.round(age / 60_000) + 'm' : '1h+'}`;
        const tw = ctx.measureText(txt).width;
        const x0 = Math.max(0, X(q.since));
        ctx.strokeStyle = q.side > 0 ? C.buyA(0.7) : C.sellA(0.7);
        ctx.beginPath();
        ctx.moveTo(x0, Math.round(q.y) + 0.5);
        ctx.lineTo(xr, Math.round(q.y) + 0.5);
        ctx.stroke();
        ctx.fillStyle = 'rgba(18,20,23,0.88)';
        ctx.fillRect(plotW - tw - 14, q.y - 8, tw + 12, 16);
        ctx.fillStyle = q.side > 0 ? C.buy : C.sell;
        ctx.fillRect(plotW - tw - 14, q.y - 8, 2, 16);
        ctx.fillStyle = C.tx;
        ctx.fillText(txt, plotW - 5, q.y);
      }
    }
    // ── colour scale: which colour is which size ──
    if (P.glut && plotW > 260 && plotH > 160) {
      const sw = 110,
        sx = 10,
        sy = plotH - 16;
      ctx.fillStyle = 'rgba(18,20,23,0.82)';
      ctx.fillRect(sx - 5, sy - 18, sw + 10, 30);
      for (let k = 0; k < sw; k++) {
        // the bar is logarithmic, like the colours
        const v = M.tl * Math.pow(M.tc / M.tl, k / (sw - 1));
        const c = P.glut[Math.min(P.glut.length - 1, Math.floor((v / M.tc) * (P.glut.length - 1)))];
        ctx.fillStyle = `rgb(${c & 255},${(c >>> 8) & 255},${(c >>> 16) & 255})`;
        ctx.fillRect(sx + k, sy, 1, 7);
      }
      ctx.font = `9px ${MONO}`;
      ctx.fillStyle = C.tx2;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillText(fmtSizeShort(M.tl), sx, sy - 8);
      ctx.textAlign = 'center';
      ctx.fillText(fmtSizeShort(Math.sqrt(M.tl * M.tc)), sx + sw / 2, sy - 8);
      ctx.textAlign = 'right';
      ctx.fillText(`${fmtSizeShort(M.tc)}+`, sx + sw, sy - 8);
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
      // at least 4 px per row, so that bars and numbers can be read
      const bin = Math.max(4, Math.round(V.ppt * bt));
      const add = (m: Map<number, number>, k: 0 | 1) => {
        for (const [pi, q] of m)
          if (pi >= lo && pi <= hi) {
            const y = Math.floor(Y(pi) / bin);
            const a = rowsPx.get(y) ?? [0, 0];
            a[k] += q;
            rowsPx.set(y, a);
          }
      };
      add(s.book.bids, 0);
      add(s.book.asks, 1);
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
      if (!cobCum) {
        const all = [...rowsPx.values()].map(([b, a]) => Math.max(b, a)).sort((a, b) => a - b);
        const mx = all.length ? all[Math.floor((all.length - 1) * 0.97)] || 1 : 1;
        const med = all.length ? all[all.length >> 1] : 0;
        const big: { y: number; q: number; wall: boolean }[] = [];
        for (const [k, [b, a]] of rowsPx)
          for (const [q, buy] of [
            [b, true],
            [a, false],
          ] as const) {
            if (!(q > 0)) continue;
            const wall = q >= med * 4 && q >= mx * 0.9;
            const bw = Math.min(1, q / mx) * (COB_W - 4);
            ctx.fillStyle = buy ? C.buyA(wall ? 0.75 : 0.32) : C.sellA(wall ? 0.75 : 0.32);
            ctx.fillRect(cobX + 1, k * bin, bw, bin - 0.5);
            big.push({ y: k * bin + bin / 2, q, wall });
          }
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'right';
        for (const l of spread(big.sort((x, y) => y.q - x.q).slice(0, 12), 13)) {
          ctx.font = `${l.wall ? '500 ' : ''}9.5px ${MONO}`;
          ctx.fillStyle = l.wall ? C.tx : C.num;
          ctx.fillText(fmtSizeShort(l.q), cobX + COB_W - 4, l.y);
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
    if (isFinite(lastPx)) axisLabel(ctx, ax + 1, Y(lastPx / tick), fmtPrice(lastPx, tick), C.acc, '#121417', AXIS_W - 2);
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
    if (X(now) < plotW) vline(ctx, X(now), 0, plotH, 'rgba(98,184,171,0.25)', [2, 3]);

    // ── crosshair & tooltip ──
    const m = mouse.current;
    if (m && m.x < plotW && m.y < plotH) {
      vline(ctx, m.x, 0, plotH + VOL_H, 'rgba(221,225,232,0.35)', [3, 3]);
      hline(ctx, m.y, 0, ax, 'rgba(221,225,232,0.35)', [3, 3]);
      const pi = Math.round(PI(m.y));
      const t = t0 + (m.x / plotW) * span;
      axisLabel(ctx, ax + 1, m.y, fmtPrice(pi * tick, tick), '#343b46', '#dde1e8', AXIS_W - 2);
      // liquidity at cursor from the nearest column
      const ci2 = Math.min(hm.length - 1, Math.max(0, hm.lowerBound(t) - 1));
      let liq = 0,
        side = '';
      const recorded = hm.length > 0 && t >= firstTs && t <= now; // not left of the recording, not in the future
      if (recorded) {
        const c = hm.col(ci2);
        const r = Math.floor(pi / bt);
        for (let j = 0; j < c.rows.length; j++)
          if (c.rows[j] === r) {
            liq = c.bid[j] + c.ask[j];
            side = c.bid[j] > 0 ? 'bid' : 'ask';
          }
      }
      const out: HudLine[] = [];
      if (liq > 0) out.push({ k: `Resting ${side}`, v: fmtSize(liq), col: side === 'bid' ? C.buy : C.sell });
      else out.push({ k: 'Resting', v: t > now ? '—' : t < firstTs ? 'not recorded' : 'none' });
      const wl = wallsN > 0 ? walls.current.t.top(60).find((q) => q.row === Math.floor(pi / bt)) : undefined;
      if (wl) out.push({ k: 'Wall for', v: fmtDuration(now - wl.since) });
      const sl = tb.slices.get(Math.floor(t / sliceMs));
      if (sl && sl.buy + sl.sell > 0) out.push({ k: 'Bought', v: fmtSize(sl.buy), col: C.buy }, { k: 'Sold', v: fmtSize(sl.sell), col: C.sell });
      if (isFinite(lastPx)) out.push({ k: 'From last', v: `${pi * tick >= lastPx ? '+' : '−'}${Math.abs((pi * tick) / lastPx - 1) < 0.1 ? (Math.abs((pi * tick) / lastPx - 1) * 100).toFixed(3) : '…'}%` });
      if (!V.drag && !box.current) drawHud(ctx, m.x, m.y, `${fmtTime(t, true)}   ${fmtPrice(pi * tick, tick)}`, out, { w: plotW, h: plotH });
      if (linkG) setCross(linkG, { t, price: pi * tick, src: p.id });
    }
    // sync crosshair from linked panels
    const xc = linkG ? useWS.getState().crosshair[linkG] : null;
    if (xc && xc.src !== p.id && (!m || m.x > plotW)) {
      const x = X(xc.t);
      if (x >= 0 && x <= plotW) vline(ctx, x, 0, plotH, 'rgba(217,171,88,0.5)', [2, 3]);
      const y = xc.price > 0 ? Y(xc.price / tick) : NaN;
      if (y >= 0 && y <= plotH) {
        hline(ctx, y, 0, ax, 'rgba(217,171,88,0.55)', [3, 3]);
        axisLabel(ctx, ax + 1, y, fmtPrice(xc.price, tick), '#5c4c2e', '#dde1e8', AXIS_W - 2);
      }
    }
  }

  /** anchored VWAPs, POC, levels, the second instrument and the selection box */
  function drawTools(ctx: CanvasRenderingContext2D, g: { t0: number; t1: number; plotW: number; plotH: number; tick: number; now: number; X: (t: number) => number; Y: (pi: number) => number; PI: (y: number) => number }) {
    if (!s) return;
    const { t0, t1, plotW, plotH, tick, now, X, Y } = g;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, plotW, plotH);
    ctx.clip();
    ctx.font = `9px ${MONO}`;
    ctx.textBaseline = 'bottom';
    // anchored VWAPs
    anchors.filter((a) => a.sym === symbol).forEach((a, n) => {
      const key = a.id;
      let eng = avw.current.get(key);
      if (!eng) avw.current.set(key, (eng = new AnchoredVwap()));
      const at = a.t === 'day' ? dayStart(now) : a.t;
      const pts = eng.update(s.store, at);
      if (!pts.length) return;
      // first point in view (points are in time order)
      let i0 = 0,
        hi = pts.length;
      while (i0 < hi) {
        const m = (i0 + hi) >> 1;
        if (pts[m].t < t0) i0 = m + 1;
        else hi = m;
      }
      i0 = Math.max(0, i0 - 1);
      const step = Math.max(1, Math.floor((pts.length - i0) / (plotW * 1.5)));
      const col = AVW_COLORS[n % AVW_COLORS.length];
      // every whole σ up to the one chosen
      const sds = [0];
      for (let q = 1; q < avwSd; q++) sds.push(q, -q);
      if (avwSd > 0) sds.push(avwSd, -avwSd);
      for (const k of sds) {
        ctx.strokeStyle = col;
        ctx.globalAlpha = k ? Math.max(0.25, 0.65 - 0.15 * Math.abs(k)) : 1;
        ctx.setLineDash(k ? [3, 3] : []);
        ctx.lineWidth = k ? 1 : 1.5;
        ctx.beginPath();
        let x = 0;
        for (let i = i0; i < pts.length; i += step) {
          const q = pts[i];
          if (q.t > t1) break;
          x = X(q.t);
          const y = Y((q.vwap + k * q.sd) / tick);
          if (i === i0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        const q = pts[pts.length - 1];
        if (q.t <= t1) {
          const y = Y((q.vwap + k * q.sd) / tick);
          ctx.lineTo(Math.min(plotW, X(now)), y);
        }
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      ctx.setLineDash([]);
      ctx.lineWidth = 1;
      const q = pts[pts.length - 1];
      ctx.fillStyle = col;
      ctx.textAlign = 'right';
      const late = eng.from - at > 60_000;
      ctx.fillText(`${a.name} ${fmtPrice(q.vwap, tick)}${late ? ` (trades from ${fmtTime(eng.from)})` : ''}`, plotW - 4, Y(q.vwap / tick) - 2);
    });
    // point of control of the visible range
    if (pocOn) {
      const pc = pocCache.current;
      const key = `${s.id}|${Math.round(t0 / 2000)}|${Math.round(t1 / 2000)}`;
      if (pc.key !== key || now - pc.at > 2000) pocCache.current = { at: now, key, v: pocOf(s.store, t0, t1, tick * Math.max(1, Math.round(4 / geo.current!.ppt))) };
      const v = pocCache.current.v;
      if (isFinite(v)) {
        hline(ctx, Y(v / tick), 0, plotW, 'rgba(221,225,232,0.75)', [6, 4]);
        ctx.fillStyle = '#dde1e8';
        ctx.textAlign = 'left';
        ctx.fillText(`POC (view) ${fmtPrice(v, tick)}`, 6, Y(v / tick) - 2);
      }
    }
    // levels and notes
    for (const m of marks) {
      if (m.sym !== symbol) continue;
      const y = Y(m.price / tick);
      if (y < -10 || y > plotH + 10) continue;
      hline(ctx, y, 0, plotW, '#bfa6e6', [1, 0]);
      ctx.fillStyle = '#bfa6e6';
      ctx.textAlign = 'left';
      ctx.fillText(`${m.alertId ? 'alert · ' : ''}${m.text || fmtPrice(m.price, tick)}`, 6, y - 2);
    }
    // second instrument
    if (over && so && so.id === over) {
      const stepMs = Math.max(1000, ((t1 - t0) / plotW) * 2);
      const b = midSeries(so.heat, so.inst.tickSize, t0, t1, stepMs);
      if (b.t.length > 1) {
        const a = midSeries(s.heat, tick, t0, t1, stepMs);
        let y: (p: number) => number;
        if (overMode === 'pct' && a.t.length) {
          // same percentage scale, both starting at the first moment they share
          const st = Math.max(a.t[0], b.t[0]);
          const ra = a.p[a.t.findIndex((t) => t >= st)],
            rb = b.p[b.t.findIndex((t) => t >= st)];
          y = (p) => Y(((p / rb) * ra) / tick);
        } else {
          const lo = Math.min(...b.p),
            hi = Math.max(...b.p);
          y = (p) => plotH * 0.9 - ((p - lo) / (hi - lo || 1)) * plotH * 0.8;
        }
        ctx.strokeStyle = '#c48ad0';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        b.t.forEach((t, i) => (i ? ctx.lineTo(X(t), y(b.p[i])) : ctx.moveTo(X(t), y(b.p[i]))));
        ctx.stroke();
        ctx.lineWidth = 1;
        const cc = corr.current;
        const key = `${s.id}|${so.id}|${t1 - t0}`;
        if (cc.key !== key || now - cc.at > 2000) corr.current = { at: now, key, ...changeCorrelation(midSeries(s.heat, tick, t0, t1, 1000), midSeries(so.heat, so.inst.tickSize, t0, t1, 1000), 1000) };
        ctx.fillStyle = '#c48ad0';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(`${over} ${fmtPrice(b.p[b.p.length - 1], so.inst.tickSize)} · correlation of 1 s changes in view ${isFinite(corr.current.r) ? corr.current.r.toFixed(2) : '—'} (n ${corr.current.n})`, 6, 30);
      }
    }
    const bx = box.current;
    if (bx) {
      ctx.strokeStyle = '#dde1e8';
      ctx.fillStyle = 'rgba(221,225,232,0.08)';
      ctx.fillRect(bx.x0, bx.y0, bx.x1 - bx.x0, bx.y1 - bx.y0);
      ctx.strokeRect(bx.x0, bx.y0, bx.x1 - bx.x0, bx.y1 - bx.y0);
    }
    ctx.restore();
  }

  const at = (x: number, y: number) => {
    const g = geo.current;
    if (!g || !s || x > g.plotW || y > g.plotH) return null;
    return { t: g.t0 + (x / g.plotW) * span, pi: g.piTop - y / g.ppt };
  };
  const listEvents = () => {
    const b = box.current;
    box.current = null;
    if (!b || !s || Math.abs(b.x1 - b.x0) < 3 || Math.abs(b.y1 - b.y0) < 3) return;
    const g = geo.current!;
    const a = at(Math.max(0, Math.min(b.x0, b.x1)), Math.max(0, Math.min(b.y0, b.y1))),
      c = at(Math.min(g.plotW, Math.max(b.x0, b.x1)), Math.min(g.plotH, Math.max(b.y0, b.y1)));
    if (!a || !c) return;
    const tick = s.inst.tickSize;
    const r = regionEvents(s.store, s.heat, tick, a.t, c.t, Math.floor(c.pi), Math.ceil(a.pi));
    setEvs({ ...r, title: `${fmtTime(a.t, true)} – ${fmtTime(c.t, true)} · ${fmtPrice(c.pi * tick, tick)} – ${fmtPrice(a.pi * tick, tick)}` });
  };
  const addLevel = async (m: { price: number }, ask: boolean) => {
    const text = ask ? await askText('Note at this price') : '';
    if (ask && !text) return;
    setMarks([...marks, { id: rid(), sym: symbol, price: m.price, text: text ?? '' }]);
  };
  const addAlert = (m: { price: number }) => {
    const before = new Set(useAlerts.getState().rules.map((r) => r.id));
    useAlerts.getState().add({ symbol, kind: 'line-cross', value: m.price, line: { kind: 'hline', t1: Date.now(), p1: m.price }, note: 'heatmap level', repeat: true, sound: true });
    const id = useAlerts.getState().rules.find((r) => !before.has(r.id))?.id;
    setMarks([...marks, { id: rid(), sym: symbol, price: m.price, text: '', alertId: id }]);
  };
  const dropLevel = (m: Level) => {
    if (m.alertId) useAlerts.getState().remove(m.alertId);
    setMarks(marks.filter((x) => x.id !== m.id));
  };
  const addAnchor = (t: number | 'day', name: string) => setAnchors([...anchors, { id: rid(), sym: symbol, t, name }]);
  const onMenu = (e: React.MouseEvent) => {
    const a = at(e.nativeEvent.offsetX, e.nativeEvent.offsetY);
    e.preventDefault();
    if (!a || !s) return;
    const tick = s.inst.tickSize,
      price = Math.round(a.pi) * tick;
    const near = marks.filter((m) => m.sym === symbol).map((m) => [Math.abs(m.price / tick - a.pi) * geo.current!.ppt, m] as const).filter(([d]) => d < 8).sort((x, y) => x[0] - y[0])[0]?.[1];
    setMenu({ x: e.clientX, y: e.clientY, t: a.t, price, near });
  };

  const onWheel = (e: React.WheelEvent) => {
    const V = view.current;
    const ci = canvas.get();
    if (!ci || !s) return;
    const plotW = ci.w - AXIS_W - (showCob ? COB_W : 0);
    const { offsetX: mx, offsetY: my } = e.nativeEvent;
    // Shift and Ctrl turn the wheel sideways on some systems
    const f = (e.deltaY || e.deltaX) > 0 ? 1.15 : 1 / 1.15;
    if (mx > plotW || e.shiftKey || e.ctrlKey) {
      // the price under the pointer stays where it is
      const g = geo.current;
      const off = g && mx <= plotW ? g.plotH / 2 - my : 0;
      const n = Math.min(60, Math.max(0.002, V.ppt / f));
      V.center += off / V.ppt - off / n;
      if (off) V.hold = true;
      V.ppt = n;
      V.auto = false;
    } else {
      const n = Math.min(4 * 3600_000, Math.max(10_000, span * f));
      if (!V.follow) V.end += (1 - mx / plotW) * (n - span); // the moment under the pointer stays
      setSpan(n);
    }
    poke();
  };
  const onDown = (e: React.MouseEvent) => {
    const V = view.current;
    const ci = canvas.get();
    if (!ci) return;
    if (e.button !== 0) return;
    const plotW = ci.w - AXIS_W - (showCob ? COB_W : 0);
    const hit = tradeOn ? hitTradeLine(lines.current, e.nativeEvent.offsetX, e.nativeEvent.offsetY) : null;
    if (hit) {
      if (hit.what === 'cancel') paper.cancel(hit.id, Date.now());
      else lineDrag.current = { id: hit.id, y: e.nativeEvent.offsetY, y0: e.nativeEvent.offsetY };
      return poke();
    }
    if (inspect && at(e.nativeEvent.offsetX, e.nativeEvent.offsetY)) {
      box.current = { x0: e.nativeEvent.offsetX, y0: e.nativeEvent.offsetY, x1: e.nativeEvent.offsetX, y1: e.nativeEvent.offsetY };
      return;
    }
    V.drag = { x: e.clientX, y: e.clientY, end: V.end, center: V.center, ppt: V.ppt, mode: e.nativeEvent.offsetX > plotW ? 'price' : 'pan' };
  };
  const onMove = (e: React.MouseEvent) => {
    mouse.current = { x: e.nativeEvent.offsetX, y: e.nativeEvent.offsetY };
    const V = view.current;
    const ci = canvas.get();
    if (lineDrag.current) {
      lineDrag.current.y = e.nativeEvent.offsetY;
      return poke();
    }
    if (box.current) {
      box.current.x1 = e.nativeEvent.offsetX;
      box.current.y1 = e.nativeEvent.offsetY;
    }
    if (V.drag && ci) {
      const dx = e.clientX - V.drag.x,
        dy = e.clientY - V.drag.y;
      if (V.drag.mode === 'price') {
        V.auto = false;
        V.ppt = Math.min(60, Math.max(0.002, V.drag.ppt * Math.exp(-dy / 150)));
      } else {
        if (Math.abs(dx) > 2) V.follow = false;
        const plotW = ci.w - AXIS_W - (showCob ? COB_W : 0);
        V.end = V.drag.end - (dx / plotW) * span;
        if (Math.abs(dy) > 8) V.hold = true;
        V.center = V.drag.center + dy / V.ppt;
      }
    }
    poke();
  };
  /** `drop` false: the pointer left the chart, an order being dragged stays where it was */
  const onUp = (drop = true) => {
    view.current.drag = null;
    const ld = lineDrag.current;
    if (ld) {
      lineDrag.current = null;
      const a = at(1, ld.y);
      if (drop && a && s && Math.abs(ld.y - ld.y0) > 2) dropOrder(s, ld.id, a.pi * s.inst.tickSize);
      poke();
    }
    if (box.current) {
      listEvents();
      poke();
    }
  };

  const kind = s?.kind === 'replay' ? 'replay' : 'live';
  return (
    <>
      <Tools
        label="Heatmap"
        end={
          <>
            <button data-sheet className={more ? 'on' : 'ghost'} aria-expanded={more} onClick={() => setMore(!more)}>
              Settings
            </button>
            <button
              className={view.current.follow ? 'on' : ''}
              onClick={() => {
                view.current.follow = view.current.auto = true;
                view.current.hold = false;
                view.current.center = NaN;
                poke();
              }}
              title="Follow the market and re-centre (double-click the chart)"
            >
              Follow
            </button>
          </>
        }
      >
        <SymbolPicker value={symbol} onChange={(id) => setPanelSymbol(p, id)} />
        <Badge kind={kind} />
        <label title="How sharply large resting orders stand out from ordinary ones">
          Contrast <input type="range" min={0.4} max={2.4} step={0.1} value={gamma} onChange={(e) => setGamma(+e.target.value)} style={{ width: 84 }} />
        </label>
        <Check v={candlesOn} set={setCandlesOn} label="Candles" title="Candles over the resting orders, built from the trades; their length follows the zoom" />
        <Check v={showTrades} set={setShowTrades} label="Trades" title="Executed volume as bubbles: size = volume, colour = who was aggressive" />
        <Check v={wallsN > 0} set={(on) => setWallsN(on ? 6 : 0)} label="Walls" title="The largest resting orders in view, with their size and how long they have been there" />
        <Check v={showEvents} set={setShowEvents} label="Events" title="Sweeps ▲▼, iceberg ◇ (heuristic), pulled liquidity ✕, large known order hit ◆ (Coinbase), stop run » (heuristic)" />
        <Check v={showCob} set={setShowCob} label="Book" title="Current order book column" />
        <Check v={pocOn} set={setPocOn} label="POC" title="Price with the most traded volume in the visible time range" />
        <Check v={tradeOn} set={setTradeOn} label="Trade" title="Simulated trading on the heatmap: buttons, right-click for orders at a price, drag order lines to move them" />
        <Check v={inspect} set={setInspect} label="Inspect" title="Drag a box on the heatmap to list every trade and resting-size change inside it" />
      </Tools>
      {more && (
        <SettingsSheet label="Heatmap settings" onClose={() => setMore(false)}>
          <SetGroup title="Colours">
            <select value={palette} onChange={(e) => setPalette(e.target.value as PaletteName)} title="Colour map">
              <option value="ember">Ember (quiet, large orders glow)</option>
              <option value="veltrix">Veltrix</option>
              <option value="thermal">Thermal</option>
              <option value="ocean">Ocean</option>
              <option value="greyscale">Greyscale</option>
            </select>
            <label title="Sizes above this percentile of what is on screen get the brightest colour">
              Brightest from <Num value={cut} step={0.005} min={0.5} max={1} w={58} onChange={setCut} />
            </label>
            <label title="Sizes at or above this many units get the brightest colour (0 = use the percentile)">
              or at size <Num value={cutAbs} step={1} min={0} w={56} onChange={setCutAbs} />
            </label>
            <label title="Sizes below this percentile stay dark">
              Dark below <Num value={cutLow} step={0.05} min={0} max={0.99} w={54} onChange={setCutLow} />
            </label>
            <label title="Vertical smoothing of the picture only; read-outs keep the exact sizes">
              Smoothing{' '}
              <select value={smooth} onChange={(e) => setSmooth(+e.target.value)}>
                <option value={-1}>auto</option>
                <option value={0}>none</option>
                {[1, 2, 3, 5, 8].map((n) => (
                  <option key={n} value={n}>
                    ±{n} px
                  </option>
                ))}
              </select>
            </label>
          </SetGroup>
          <SetGroup title="Depth">
            <label title="Number of large resting orders to label (0 = off)">
              Walls <Num value={wallsN} min={0} max={30} w={44} onChange={setWallsN} />
            </label>
            <label title="Show only this many price rows on each side of the touch (0 = all)">
              Rows per side <Num value={levelsN} min={0} max={5000} w={54} onChange={setLevelsN} />
            </label>
            <Check v={aggDepth} set={setAggDepth} label="Added-up depth" title="Bookmap aggregated market depth: each row shows the total resting size from the best price out to it" />
            <Check v={depthLast} set={setDepthLast} label="Last size, not largest" title="Show the last sampled size per pixel column instead of the maximum (Sierra)" />
            {showCob && <Check v={cobCum} set={setCobCum} label="Cumulative book" title="Running total of resting size from the best bid/ask outward, with in-view totals and bid share" />}
            <label title="Bookmap Max Liquidity Levels: highlight the N largest resting levels at the right edge (0 = off)">
              Largest levels now <Num value={maxLiqN} min={0} max={50} w={42} onChange={setMaxLiqN} />
            </label>
            <Check v={outOn} set={setOutOn} label="Outside the view" title="Resting ask size above and bid size below the visible price range, at both edges (within the recorded ±3% band)" />
            <Check v={lmOn} set={setLmOn} label="Size changes" title="Bookmap Liquidity Marker: resting size changed within 5 s (cyan = added, amber = removed)" />
            {lmOn && (
              <>
                <label title="show only the N largest changes">
                  largest <Num value={lmTop} min={1} max={500} w={44} onChange={setLmTop} />
                </label>
                <label title="minimum change (0 = auto: just the largest)">
                  ≥ <Num value={lmMin} step={0.5} min={0} w={48} onChange={setLmMin} />
                </label>
                <label title="hide markers within N buckets of the best bid/ask">
                  not within <Num value={lmBbo} min={0} max={100} w={40} onChange={setLmBbo} /> rows
                </label>
              </>
            )}
          </SetGroup>
          <SetGroup title="Trades">
            <select value={cluster} onChange={(e) => setCluster(e.target.value as any)} title="How trades are grouped into bubbles">
              <option value="smart">Group nearby</option>
              <option value="price">Group by price</option>
              <option value="none">One per moment</option>
              <option value="big">Big trades (tiers)</option>
            </select>
            <label>
              Bubble size <Num value={bubble} step={0.1} min={0.2} max={4} w={48} onChange={setBubble} />
            </label>
            <label title="Minimum trade size for bubbles">
              Trades ≥ <Num value={minTrade} step={0.01} min={0} w={56} onChange={setMinTrade} />
            </label>
            {cluster === 'big' && (
              <>
                <label title="Merge prints at the same price with the same aggressor within this window (ms)">
                  within <Num value={bigAgg} step={50} min={0} max={10000} w={54} onChange={setBigAgg} /> ms
                </label>
                <label title="Size tiers (ascending, base units): trades below the first tier are hidden; circle size grows by tier">
                  tiers <input value={bigTiers} onChange={(e) => setBigTiers(e.target.value)} style={{ width: 110 }} />
                </label>
              </>
            )}
            <Check v={absOn} set={setAbsOn} label="Absorption" title="Bookmap Absorption: volume at ONE price and side within the window ≥ size (A markers, passive-side colours)" />
            <Check v={swOn} set={setSwOn} label="Sweeps" title="Bookmap Sweeps: volume across ALL prices of one side within the window ≥ size on ≥ N levels (S markers)" />
            {(absOn || swOn) && (
              <>
                <label title="time window (ms)">
                  window <Num value={abWin} step={100} min={50} max={60000} w={56} onChange={setAbWin} />
                </label>
                {absOn && (
                  <label title="absorption size (0 = automatic)">
                    absorbed ≥ <Num value={abMin} step={0.5} min={0} w={50} onChange={setAbMin} />
                  </label>
                )}
                {swOn && (
                  <>
                    <label title="sweep size (0 = automatic)">
                      swept ≥ <Num value={swMin} step={0.5} min={0} w={50} onChange={setSwMin} />
                    </label>
                    <label title="minimum distinct price levels for a sweep">
                      levels ≥ <Num value={swLevels} min={1} max={50} w={40} onChange={setSwLevels} />
                    </label>
                  </>
                )}
                {(abMin === 0 || swMin === 0) && (
                  <label title="automatic mode: threshold = this × σ of window volumes over the last 5 minutes (higher = fewer marks)">
                    σ× <Num value={sdMult} step={0.5} min={0.5} max={20} w={44} onChange={setSdMult} />
                  </label>
                )}
              </>
            )}
            <Check v={tiOn} set={setTiOn} label="Trade impact" title="Order-level data (Coinbase): large aggressive orders classed by the resting orders they hit; large-order sizes need the level-3 snapshot (DOM › MBO on)" />
            {tiOn && (
              <>
                <label title="tape volume threshold (0 = automatic percentile)">
                  ≥ <Num value={tiMin} step={0.1} min={0} w={48} onChange={setTiMin} />
                </label>
                {tiMin === 0 && (
                  <label title="automatic: percentile of the last hour's tape volumes">
                    percentile <Num value={tiPct} min={50} max={99.9} step={0.5} w={50} onChange={setTiPct} />
                  </label>
                )}
              </>
            )}
          </SetGroup>
          <SetGroup title="Lines">
            <button onClick={() => addAnchor('day', 'VWAP day')}>Add day VWAP</button>
            <button onClick={() => addAnchor(Date.now(), `VWAP ${fmtTime(Date.now())}`)}>Add VWAP from now</button>
            <label title="Bands around each anchored VWAP at every whole standard deviation up to this one (0 = none, 3 = ±1, ±2 and ±3 σ)">
              ±σ <Num value={avwSd} step={0.5} min={0} max={5} w={44} onChange={setAvwSd} />
            </label>
          {anchors.filter((a) => a.sym === symbol).map((a, n) => (
            <span key={a.id} className="mono" style={{ color: AVW_COLORS[n % AVW_COLORS.length] }}>
              <span
                style={{ cursor: 'pointer' }}
                title="Click to rename"
                onClick={async () => {
                  const name = await askText('Name of this line', a.name);
                  if (name) setAnchors(anchors.map((x) => (x.id === a.id ? { ...x, name } : x)));
                }}
              >
                {a.name}
              </span>
              {a.t !== 'day' && (
                <input
                  type="datetime-local"
                  step={1}
                  title="Anchor time"
                  value={localInput(a.t)}
                  onChange={(e) => isFinite(+new Date(e.target.value)) && setAnchors(anchors.map((x) => (x.id === a.id ? { ...x, t: +new Date(e.target.value) } : x)))}
                />
              )}
              <button className="ghost" aria-label={`Remove ${a.name}`} onClick={() => (avw.current.delete(a.id), setAnchors(anchors.filter((x) => x.id !== a.id)))}>
                ×
              </button>
            </span>
          ))}
          <label title="Bookmap Correlation Tracker: the mid price of a second instrument over this one (recorded while this is on)">
            overlay <SymbolPicker value={over} onChange={setOver} />
          </label>
          {over && (
            <>
              <select value={overMode} onChange={(e) => setOverMode(e.target.value as 'fit' | 'pct')}>
                <option value="fit">fit to height</option>
                <option value="pct">same % scale</option>
              </select>
              <button className="ghost" aria-label="Remove overlay" onClick={() => setOver('')}>
                ×
              </button>
              {overErr && <span className="warn-t">{overErr}</span>}
            </>
          )}
            <Check v={showTable} set={setShowTable} label="Text table" title="The recorded order book over time as an accessible data table (one row per 10 s, last 5 minutes)" />
            <span className="dim mono" title="Order-book samples recorded since Veltrix connected, and the price row they are stored in">{s ? `${s.heat.length.toLocaleString()} samples, ${s.heat.opts.bucketTicks}-tick rows` : ''}</span>
          </SetGroup>
        </SettingsSheet>
      )}
      {tradeOn && <TradeBar s={s} qty={tQty} setQty={setTQty} after={poke} />}
      <div className="canvas-host" onContextMenu={onMenu} onWheel={onWheel} onMouseDown={onDown} onMouseMove={onMove} onMouseUp={() => onUp()} onMouseLeave={() => ((mouse.current = null), onUp(false), linkG && setCross(linkG, null), poke())} onDoubleClick={() => ((view.current.follow = view.current.auto = true), (view.current.hold = false), (view.current.center = NaN), poke())}>
        <canvas ref={canvas.ref} style={{ cursor: 'crosshair' }} role="img" aria-label={`Liquidity heatmap of ${symbol}${showTable ? ' — data table below' : " — enable 'table' for a text version"}`} />
        {err && <div className="overlay-msg err">{err}</div>}
        {!s && !err && <div className="overlay-msg">Connecting…</div>}
      </div>
      {evs && (
        <div style={{ maxHeight: 180, overflow: 'auto', flex: 'none' }}>
          <div className="ptools">
            <b>{evs.events.length} events</b> <span className="dim mono">{evs.title}</span>
            {evs.truncated && <span className="warn-t">list cut off — draw a smaller box</span>}
            <span className="dim">trades exact; resting-size changes between book samples ({s?.heat.opts.intervalMs} ms)</span>
            <span className="grow" />
            <button className="ghost" aria-label="Close the events list" onClick={() => setEvs(null)}>
              ×
            </button>
          </div>
          <table className="t">
            <thead>
              <tr>
                {['Time', 'Event', 'Side', 'Price', 'Size', 'Change'].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {evs.events.slice(0, 500).map((e, i) => (
                <tr key={i}>
                  <td>{fmtTime(e.t, true)}</td>
                  <td>{e.kind === 'trade' ? 'trade' : 'resting'}</td>
                  <td className={e.side === 'buy' || e.side === 'bid' ? 'buy-t' : 'sell-t'}>{e.side}</td>
                  <td>{fmtPrice(e.price, s?.inst.tickSize ?? 0.01)}</td>
                  <td>{fmtSize(e.size)}</td>
                  <td>{e.change === undefined ? '' : `${e.change >= 0 ? '+' : '−'}${fmtSize(Math.abs(e.change))}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {evs.events.length > 500 && <div className="pad dim">first 500 of {evs.events.length} shown</div>}
        </div>
      )}
      {menu && (
        <>
          <div style={{ position: 'fixed', inset: 0, zIndex: 110 }} onClick={() => setMenu(null)} onContextMenu={(e) => (e.preventDefault(), setMenu(null))} />
          <div className="menu" style={{ left: Math.min(menu.x, window.innerWidth - 230), top: Math.max(0, Math.min(menu.y, window.innerHeight - (tradeOn ? 420 : 200))) }} onClick={() => (setMenu(null), poke())}>
            {tradeOn && s && (
              <>
                <TradeMenuItems s={s} price={menu.price} qty={tQty} />
                <div className="mh">Chart</div>
              </>
            )}
            <div className="mi" onClick={() => addLevel(menu, false)}>Level at {fmtPrice(menu.price, s?.inst.tickSize ?? 0.01)}</div>
            <div className="mi" onClick={() => addLevel(menu, true)}>Note at this price…</div>
            <div className="mi" onClick={() => addAlert(menu)}>Alert when price crosses</div>
            <div className="mi" onClick={() => addAnchor(menu.t, `VWAP ${fmtTime(menu.t)}`)}>VWAP from {fmtTime(menu.t)}</div>
            {menu.near && <div className="mi" onClick={() => dropLevel(menu.near!)}>Remove {menu.near.text || 'this level'}</div>}
          </div>
        </>
      )}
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
          const c = s.heat.meta(Math.min(s.heat.length - 1, i));
          const tot = dp.bid[k] + dp.ask[k];
          rows.push([new Date(dp.t[k]).toLocaleTimeString(), fmtPrice(c.bestBid * tick, tick), fmtPrice(c.bestAsk * tick, tick), fmtSize(dp.bid[k], 2), fmtSize(dp.ask[k], 2), tot ? `${Math.round((dp.bid[k] / tot) * 100)}%` : '']);
        }
        return <DataTable caption={`Recorded order book of ${s.id}, newest first: resting size within ±0.25% of mid (every 10 s, ${rows.length} rows)`} columns={['Time', 'Best bid', 'Best ask', 'Bid depth', 'Ask depth', 'Bid share']} rows={rows} />;
      })()}
    </>
  );
}

/** value for a datetime-local input, local time */
function localInput(t: number) {
  const d = new Date(t);
  return new Date(t - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 19);
}

function fmtSizeShort(v: number) {
  return v >= 1e9 ? (v / 1e9).toFixed(1) + 'B' : v >= 1e6 ? (v / 1e6).toFixed(1) + 'M' : v >= 1e3 ? (v / 1e3).toFixed(1) + 'K' : v >= 10 ? v.toFixed(0) : v.toFixed(2);
}
