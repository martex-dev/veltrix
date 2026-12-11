import { useEffect, useRef, useState } from 'react';
import type { PanelProps } from './registry';
import { useCanvas, useFrameSync, useLinkedCrosshair, useRaf, useSession, useSetting, useVersion } from '../hooks';
import { INTERVAL_MS } from '../../data/binance';
import { cvdDivergences, divText, type CvdDivergence } from '../../engines/cvdDiv';
import { useAlerts } from '../../alerts/alerts';
import { LOD_VIEW, ROW_STEPS, baseRow, lod, magnet, type LodName } from '../canvas/lod';
import { FlowHeat, RecentVolume, bookRows, domLayout, drawContext, drawCvd, drawDom, drawHud, hudPrice, vwapLevels, type DomGeo, type FlowGeo, type HudLine } from '../canvas/flowDraw';
import { historyBars, useFlowContext, type FlowContext } from '../flowContext';
import { ladderOrder } from '../../engines/ladder';
import { isAggregate } from '../../data/instruments';
import { paper } from '../../paper/instance';
import { TradeBar, drawTradeLines, dropOrder, enter, hitTradeLine, type TradeLine } from '../trade';
import { C, MONO, axisLabel, clear, hline, vline, fmtTimeTick } from '../canvas/draw';
import { cellFill, barColorCtx, COLOR_METHODS, type ColorBy } from '../canvas/fpColors';
import { bigTrades } from '../../engines/tape';
import { dynamicPoc, divergences, stopSpotter, imbalanceRejections, developingValueArea, DEFAULT_STOP_RULES } from '../../engines/deepIndicators';
import { deltaPocRow, isRenko, zoneTrigger, uaRevisit, FootprintEngine, diagonalImbalances, horizontalImbalances, stackedImbalances, unfinishedAuction, unfinishedTick, pocRow, valueArea, nakedPocs, flowSignals, type BarType, type FPBar, type Imbalance, type StackedZone } from '../../engines/footprint';
import { FP_STAT, FP_STATS, FP_STATS_DEFAULT, FpStatCache, auctionGaps, twoSided, volumeSwings } from '../../engines/fpStats';
import { fmtDuration, fmtPrice } from '../../core/format';
import { Badge, Check, Num, Seg, SetGroup, SettingsSheet, SymbolPicker, DataTable, Tools } from '../components/common';
import { setPanelSymbol, useSymbol, useWS } from '../../workspace/store';

type Mode = 'bidask' | 'delta' | 'volume' | 'trades' | 'diag' | 'dompct' | 'profile' | 'split';
/**
 * Cell background colouring methods (subset of Sierra Chart Numbers Bars methods):
 *  volume    — total volume vs max visible row ("Based on Volume - Actual", relative)
 *  delta     — |ask−bid| vs max visible, coloured by sign ("AskVol BidVol Difference")
 *  dominant  — dominant side % of the row: max(ask,bid)/(ask+bid) ("Dominant Side AskVol BidVol Percentage")
 *  diagonal  — diagonal dominant ratio ask[p]/bid[p−1] or bid[p]/ask[p+1] ("Diagonal Dominant Side Percentage")
 *  trades    — number of trades at the row vs max visible ("Based on Trades - Actual")
 *  lastrel   — rows above / at-or-below the bar close ("Based on Above/At or Below Last")
 *  none      — transparent
 */
const AXIS_W = 74;
/** pinned under the bars unless the user chooses more; everything else is in the hover read-out */
const FP_PINNED = ['vol', 'delta'];
const FP_DELTA_TABLE = ['vol', 'delta', 'deltaPct', 'maxDelta', 'minDelta', 'trades'];
/** bar size in milliseconds as a chart interval, if there is one */
const frameOf = (ms: number) => Object.entries(INTERVAL_MS).find(([, v]) => v === ms)?.[0] ?? null;

interface BarStudy {
  key: string;
  va: { poc: number; vah: number; val: number };
  poc: number;
  dpoc: number;
  imbs: Imbalance[];
  zones: StackedZone[];
  /** row|side → part of a stack */
  imbSet: Map<string, boolean>;
  ua: { high: boolean; low: boolean };
  mLv: number;
  mD: number;
  mT: number;
  mS: number;
}

function fq(v: number) {
  const a = Math.abs(v);
  if (a === 0) return '';
  if (a >= 10000) return (v / 1000).toFixed(0) + 'K';
  if (a >= 1000) return (v / 1000).toFixed(1) + 'K';
  if (a >= 100) return v.toFixed(0);
  if (a >= 10) return v.toFixed(1);
  if (a >= 1) return v.toFixed(2);
  return v.toFixed(3).replace(/^(-?)0\./, '$1.');
}

export default function FootprintPanel({ p, update }: PanelProps) {
  const symbol = useSymbol(p);
  const { s, err } = useSession(symbol);
  const st = p.settings;
  const [barType, setBarType] = useSetting<BarType>(st, update, 'barType', 'time');
  const [barVal, setBarVal] = useSetting(st, update, 'barVal', 60_000);
  const [group, setGroup] = useSetting(st, update, 'group', 0); // 0 = auto
  const [mode, setMode] = useSetting<Mode>(st, update, 'mode', 'bidask');
  const [imbRatio, setImbRatio] = useSetting(st, update, 'imbRatio', 3);
  const [imbMin, setImbMin] = useSetting(st, update, 'imbMin', 0);
  const [diag, setDiag] = useSetting(st, update, 'diag', true);
  const [stackN, setStackN] = useSetting(st, update, 'stackN', 3);
  const [showStats, setShowStats] = useSetting(st, update, 'stats', true);
  const [statIds, setStatIds] = useSetting<string[]>(st, update, 'statRows', FP_PINNED);
  const statCache = useRef(new FpStatCache());
  const [menu, setMenu] = useState(false);
  const [flexT, setFlexT] = useSetting(st, update, 'flexT', 0);
  const [flexR, setFlexR] = useSetting(st, update, 'flexR', 0);
  const [gapRun, setGapRun] = useSetting(st, update, 'gapRun', 0); // auction gaps: rows, 0 = off
  const [gapMax, setGapMax] = useSetting(st, update, 'gapMax', 0);
  const [dPct, setDPct] = useSetting(st, update, 'dPctMark', 0); // %, 0 = off
  const [twoThr, setTwoThr] = useSetting(st, update, 'twoThr', 0);
  const [swingRows, setSwingRows] = useSetting(st, update, 'swingRows', 0); // zig-zag reversal in rows, 0 = off
  const [showPB, setShowPB] = useSetting(st, update, 'pullback', false);
  // DeepCharts-style overlays (heuristics)
  const [dynN, setDynN] = useSetting(st, update, 'dynPocN', 0); // bars, 0 = off
  const [devVA, setDevVA] = useSetting(st, update, 'devVA', false); // Sierra developing POC / VA (UTC day)
  const devCache = useRef<{ len: number; at: number; g: number; data: { poc: number; vah: number; val: number }[] }>({ len: -1, at: 0, g: 0, data: [] });
  const [showStops, setShowStops] = useSetting(st, update, 'stopSpot', false);
  const [stopRules, setStopRules] = useSetting(st, update, 'stopRules', DEFAULT_STOP_RULES);
  const setRule = (k: keyof typeof DEFAULT_STOP_RULES, v: number) => setStopRules({ ...DEFAULT_STOP_RULES, ...stopRules, [k]: v });
  const [showRej, setShowRej] = useSetting(st, update, 'rejector', false);
  const [showDiv, setShowDiv] = useSetting(st, update, 'divergence', false);
  const [zzRows, setZzRows] = useSetting(st, update, 'zzRows', 8); // zig-zag reversal in footprint rows
  const [showDpoc, setShowDpoc] = useSetting(st, update, 'dpoc', false);
  const [clusterMin, setClusterMin] = useSetting(st, update, 'cluster', 0);
  const [uaLines, setUaLines] = useSetting(st, update, 'uaLines', true);
  const [uaExact, setUaExact] = useSetting(st, update, 'uaExact', true);
  const [imbZero, setImbZero] = useSetting(st, update, 'imbZero', false);
  const [zoneEnd, setZoneEnd] = useSetting<'through' | 'touch'>(st, update, 'zoneEnd', 'through');
  const [absMult, setAbsMult] = useSetting(st, update, 'absMult', 3);
  const [exhPct, setExhPct] = useSetting(st, update, 'exhPct', 20);
  const [cvdStyle, setCvdStyle] = useSetting<'candles' | 'line'>(st, update, 'cvdStyle', 'candles');
  const [cvdDiv, setCvdDiv] = useSetting(st, update, 'cvdDiv', true);
  const [cvdDivN, setCvdDivN] = useSetting(st, update, 'cvdDivN', 3);
  const [syncTf, setSyncTf] = useSetting(st, update, 'syncTf', false);
  useFrameSync(p.link, syncTf, barType === 'time' ? frameOf(barVal) : null, (f) => INTERVAL_MS[f] && update({ barType: 'time', barVal: INTERVAL_MS[f] }));
  const divCache = useRef<{ key: string; v: CvdDivergence[] }>({ key: '', v: [] });
  const zoneCache = useRef<{ key: string; v: { side: 'buy' | 'sell'; from: number; to: number; bar: FPBar; end: FPBar | null }[] }>({ key: '', v: [] });
  const [colorBy, setColorBy] = useSetting<ColorBy>(st, update, 'colorBy', 'volume');
  const [colorThr, setColorThr] = useSetting(st, update, 'colorThr', 0); // "actual" methods: 0 = auto (visible max)
  const [showNaked, setShowNaked] = useSetting(st, update, 'naked', true);
  const [showSignals, setShowSignals] = useSetting(st, update, 'signals', true);
  const [fpBig, setFpBig] = useSetting(st, update, 'fpBig', false);
  const [showTable, setShowTable] = useSetting(st, update, 'table', false);
  useVersion(() => (showTable ? Math.floor(Date.now() / 1000) : 0), 1000);
  const [fpBigTiers, setFpBigTiers] = useSetting(st, update, 'fpBigTiers', '5, 10, 25, 50, 100');
  const [showVA, setShowVA] = useSetting(st, update, 'va', true);
  const [minSize, setMinSize] = useSetting(st, update, 'minSize', 0);
  // layers around the bars
  const [rowMult, setRowMult] = useSetting(st, update, 'rowMult', 2);
  const [showProf, setShowProf] = useSetting(st, update, 'ctxProfile', true);
  const [showVwap, setShowVwap] = useSetting(st, update, 'ctxVwap', true);
  const [showLevels, setShowLevels] = useSetting(st, update, 'ctxLevels', true);
  const [showHeat, setShowHeat] = useSetting(st, update, 'heat', true);
  const [showCvd, setShowCvd] = useSetting(st, update, 'cvdPane', true);
  const [showDom, setShowDom] = useSetting(st, update, 'axisDom', true);
  const [recS, setRecS] = useSetting(st, update, 'recS', 60);
  const [showBub, setShowBub] = useSetting(st, update, 'bubbles', true);
  const [hud, setHud] = useSetting(st, update, 'hud', true);
  const [tradeOn, setTradeOn] = useSetting(st, update, 'trade', false);
  const [tQty, setTQty] = useSetting(st, update, 'tQty', 0.01);
  const lines = useRef<TradeLine[]>([]);
  const lineDrag = useRef<{ id: number; y: number; y0: number } | null>(null);
  const flowHeat = useRef(new FlowHeat());
  const recent = useRef(new RecentVolume());
  const studyCache = useRef(new WeakMap<FPBar, BarStudy>());
  const histCache = useRef<{ fc: FlowContext | null; key: string; v: ReturnType<typeof historyBars> }>({ fc: null, key: '', v: [] });
  const historyOf = (fc: FlowContext, ms: number, until: number) => {
    const key = `${ms}|${until}`;
    if (histCache.current.fc !== fc || histCache.current.key !== key) histCache.current = { fc, key, v: historyBars(fc.candles, ms, until) };
    return histCache.current.v;
  };
  const geo = useRef<{ plotW: number; plotH: number; rowTop: number; rowH: number; g: number; tick: number; D: DomGeo } | null>(null);
  const bigCache = useRef({ at: 0, key: '', tiers: [] as number[] });
  const [lodName, setLodName] = useState<LodName>('micro');
  const lodRef = useRef<LodName>('micro');
  const setCross = useWS((x) => x.setCrosshair);
  const eng = useRef<FootprintEngine | null>(null);
  const [effGroup, setEffGroup] = useState(1);
  const view = useRef({ barW: 92, rowH: 15, offset: 0, center: NaN, follow: true, fit: false, drag: null as null | { x: number; y: number; off: number; center: number; rowH: number; mode: string } });
  const mouse = useRef<{ x: number; y: number } | null>(null);

  // re-render when the first price becomes known and when the backfill completes (auto grouping + rebuild)
  useVersion(() => (s ? (s.store.length > 0 ? 1 : 0) + (s.backfill.state === 'done' ? 2 : 0) : -1), 400);
  const priceKnown = !!s && s.store.length > 0;
  // (re)build engine on parameter change
  useEffect(() => {
    if (s && !s.store.length) return;
    if (!s) return;
    const tick = s.inst.tickSize;
    const lastPx = s.store.length ? s.store.price[s.store.idx(s.store.length - 1)] : s.book.ready ? s.book.toPrice(s.book.bestBid) : 0;
    const g = (group || baseRow(lastPx, tick)) * rowMult;
    setEffGroup(g);
    const e = new FootprintEngine({ spec: { type: barType, value: barVal, trendOff: flexT, revOff: flexR }, tick, group: g, maxBars: 1500, minSize, cvdResetMs: 86400_000 });
    e.rebuild(s.store);
    statCache.current = new FpStatCache();
    eng.current = e;
    const off1 = s.on('trade', (t) => e.onTrade(t.ts, t.price, t.size, t.side === 'buy' ? 1 : -1));
    const off2 = s.on('reset', () => e.rebuild(s.store));
    poke();
    return () => {
      off1();
      off2();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s, barType, barVal, flexT, flexR, group, rowMult, minSize, priceKnown, s?.backfill.state === 'done']);

  const fc = useFlowContext(showProf || showVwap || showLevels || barType === 'time' ? symbol : '', effGroup * (s?.inst.tickSize ?? 0));
  const canvas = useCanvas(() => poke());
  let lastV = -1;
  const poke = useRaf(
    () => draw(),
    () => {
      const v = (eng.current?.version ?? 0) + (showDom ? (s?.bookVersion ?? 0) : 0) + (showHeat ? (s?.heat.version ?? 0) : 0) + paper.version;
      if (v !== lastV) {
        lastV = v;
        return true;
      }
      return false;
    },
    20,
  );
  useLinkedCrosshair(p.link, p.id, poke);
  useEffect(() => poke(), [fc, poke]);

  function draw() {
    const ci = canvas.get();
    if (!ci) return;
    const { ctx, w, h } = ci;
    clear(ctx, w, h);
    const e = eng.current;
    if (!s || !e || !e.bars.length) {
      ctx.fillStyle = C.tx3;
      ctx.font = `12px "IBM Plex Sans"`;
      ctx.fillText(s?.backfill.state === 'running' ? `Backfilling trades… ${s.backfill.count.toLocaleString()}` : 'Waiting for trades…', 20, 30);
      return;
    }
    const V = view.current;
    const tick = s.inst.tickSize;
    const g = effGroup;
    const now = s.now();
    const stats = statIds.map((id) => FP_STAT.get(id)).filter((x): x is NonNullable<typeof x> => !!x);
    const statsH = showStats && stats.length ? Math.min(stats.length * 14 + 4, h * 0.5) : 0;
    const timeH = 16;
    const cvdH = showCvd && h > 300 ? Math.round(Math.min(96, h * 0.14)) : 0;
    const D = domLayout(w, AXIS_W, showDom && s.book.ready);
    const plotW = w - D.width;
    const plotH = h - statsH - timeH - cvdH;
    // the row-size buttons sit on the price axis
    ci.ctx.canvas.parentElement?.style.setProperty('--axis-x', `${D.priceX}px`);
    const bars = e.bars;
    // Sierra pullback column sits after the developing bar (only when the chart follows the last bar)
    const pbW = showPB && Math.round(V.offset) === 0 && bars[bars.length - 1].pb ? Math.round(V.barW * 0.9) : 0;
    const nVis = Math.ceil((plotW - pbW) / V.barW) + 1;
    const lastIdx = bars.length - 1 - Math.round(V.offset);
    const firstIdx = Math.max(0, lastIdx - nVis + 1);
    const last = bars[bars.length - 1];
    const L = lod(V.barW, V.rowH, mode === 'bidask' || mode === 'trades' || mode === 'diag' ? 78 : 56);
    if (lodRef.current !== L.name) {
      lodRef.current = L.name;
      setLodName(L.name);
    }
    if (V.follow) {
      V.offset = 0;
      if (!isFinite(V.center) || (Math.abs(last.c - V.center) / g) * V.rowH > plotH * 0.28) V.center = last.c;
    } else if (!isFinite(V.center)) V.center = last.c;
    // plain candles from before the first loaded trade: bar −1 is the newest of them
    const hist = barType === 'time' && fc ? historyOf(fc, barVal, bars[0].t0) : [];
    const firstAll = Math.max(-hist.length, lastIdx - nVis + 1);
    if (V.fit) {
      // the macro button: all bars in view fill the height
      V.fit = false;
      let lo = Infinity,
        hi = -Infinity;
      for (let i = firstAll; i <= lastIdx && i < bars.length; i++) {
        lo = Math.min(lo, i < 0 ? hist[hist.length + i].l / tick : bars[i].l);
        hi = Math.max(hi, i < 0 ? hist[hist.length + i].h / tick : bars[i].h);
      }
      V.rowH = Math.max(0.2, Math.min(8, (plotH * 0.9) / Math.max(1, (hi - lo) / g + 1)));
      V.center = (hi + lo) / 2;
    }
    const rowTop = V.center + (plotH / 2 / V.rowH) * g;
    const Y = (pi: number) => ((rowTop - pi) / g) * V.rowH; // top edge of the row containing pi when pi is a row key
    const xOf = (i: number) => plotW - pbW - (lastIdx - i + 1) * V.barW;
    const rowH = V.rowH;
    const rowKey = (pi: number) => Math.floor(pi / g) * g;
    const G: FlowGeo = { plotW, plotH, rowH, g, tick, Y, YP: (px) => Y(px / tick) + rowH };
    const fs = Math.max(7, Math.min(12, rowH - 3));
    const showText = L.text > 0.03;
    const imbOpts = { ratio: imbRatio, minVol: imbMin, zerosAsOnes: false, zeroCounts: imbZero, step: g };
    const akey = `${imbRatio}|${imbMin}|${imbZero}|${diag}|${stackN}|${g}|${uaExact}`;
    /** what a bar contains; finished bars are worked out once */
    const study = (b: FPBar): BarStudy => {
      const c = studyCache.current.get(b);
      if (c && b.closed && c.key === akey) return c;
      const vols = new Map<number, number>();
      let mLv = 0,
        mD = 0,
        mT = 0,
        mS = 0;
      for (const [r, l] of b.levels) {
        vols.set(r, l.bid + l.ask);
        mLv = Math.max(mLv, l.bid + l.ask);
        mD = Math.max(mD, Math.abs(l.ask - l.bid));
        mT = Math.max(mT, l.at + l.bt);
        mS = Math.max(mS, l.ask, l.bid);
      }
      const imbs = (diag ? diagonalImbalances : horizontalImbalances)(b, imbOpts);
      const zones = stackedImbalances(imbs, stackN, g);
      const v: BarStudy = { key: akey, va: valueArea(vols, 0.7, g), poc: pocRow(b.levels), dpoc: deltaPocRow(b), imbs, zones, imbSet: new Map(imbs.map((m) => [`${m.row}|${m.side}`, zones.some((z) => z.side === m.side && m.row >= z.from && m.row <= z.to)])), ua: uaExact ? unfinishedTick(b) : unfinishedAuction(b, g), mLv, mD, mT, mS };
      studyCache.current.set(b, v);
      return v;
    };

    // global max for intensity scaling across visible bars
    let maxLv = 0,
      maxD = 0,
      maxT = 0,
      maxSide = 0;
    for (let i = firstIdx; i <= lastIdx && i < bars.length; i++) {
      const q = study(bars[i]);
      maxLv = Math.max(maxLv, q.mLv);
      maxD = Math.max(maxD, q.mD);
      maxT = Math.max(maxT, q.mT);
      maxSide = Math.max(maxSide, q.mS);
    }
    const colorCx = { maxLv, maxD, maxT, maxSide, thr: colorThr };
    const needBar = colorBy === 'diagdiffrange' || colorBy === 'diffmaxdom';

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, plotW, plotH);
    ctx.clip();
    // horizontal grid, one line per labelled price
    const labelEvery = Math.max(1, Math.ceil(18 / rowH));
    for (let r = rowKey(rowTop) + g, y = Y(r); y < plotH; r -= g, y += rowH) if (Math.round(r / g) % labelEvery === 0) hline(ctx, y + rowH, 0, plotW, C.grid);
    // ── location (muted): liquidity, session profile, VWAP, key levels ──
    const spanEnd = (i: number) => (i + 1 < bars.length ? bars[i + 1].t0 : Math.max(now, bars[i].t1));
    if (showHeat) {
      const hb: { t0: number; t1: number; x: number; w: number; live: boolean }[] = [];
      for (let i = firstIdx; i <= lastIdx && i < bars.length; i++) hb.push({ t0: bars[i].t0, t1: spanEnd(i), x: xOf(i), w: V.barW, live: i === bars.length - 1 });
      flowHeat.current.draw(ctx, G, s.heat, hb, 0.8 - 0.62 * L.text, now);
    }
    if (fc) {
      const xs: { x: number; t: number }[] = [];
      for (let i = firstAll; i <= lastIdx && i < bars.length; i++) xs.push({ x: xOf(i) + V.barW / 2, t: i < 0 ? hist[hist.length + i].t0 + barVal - 1 : spanEnd(i) });
      drawContext(ctx, G, fc, xs, { profile: showProf, vwap: showVwap, levels: showLevels });
    }
    // ── candles from before the first trade ──
    for (let i = firstAll; i < 0 && i <= lastIdx; i++) {
      const b = hist[hist.length + i];
      const x = xOf(i) + V.barW / 2,
        bw = Math.max(1, Math.min(26, V.barW * 0.62));
      ctx.fillStyle = b.c >= b.o ? C.buyA(0.4) : C.sellA(0.4);
      ctx.fillRect(Math.round(x), G.YP(b.h), 1, Math.max(1, G.YP(b.l) - G.YP(b.h)));
      ctx.fillRect(x - bw / 2, Math.min(G.YP(b.o), G.YP(b.c)), bw, Math.max(1, Math.abs(G.YP(b.o) - G.YP(b.c))));
    }
    if (firstAll < 0 && lastIdx >= 0) {
      const x = xOf(0);
      if (x > 120 && x < plotW) {
        vline(ctx, x, 0, plotH, C.grid2, [2, 3]);
        ctx.font = '10px "IBM Plex Sans"';
        ctx.fillStyle = C.tx3;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'top';
        ctx.fillText('candles only, trades from here →', x - 6, 6);
      }
    }
    for (let i = firstIdx; i <= lastIdx && i < bars.length; i++) {
      const b = bars[i];
      const x = xOf(i);
      const cw = 5; // candle width beside the cells
      const tx = x + cw + 3;
      const tw = V.barW - cw - 6;
      const q = study(b);
      const { poc, dpoc, imbs, ua, va } = q;
      if (V.barW > 34) vline(ctx, x + V.barW - 0.5, 0, plotH, C.grid);
      // candle: a full body when zoomed out, narrowing to a sliver beside the cells as they appear
      const up = b.c >= b.o;
      const yh = Y(rowKey(b.h)),
        yl = Y(rowKey(b.l)) + rowH;
      const bodyW = cw + (Math.max(1, Math.min(26, V.barW * 0.66)) - cw) * L.candle,
        cx = x + 2.5 + (V.barW / 2 - 2.5) * L.candle;
      ctx.fillStyle = up ? C.buyA(0.75) : C.sellA(0.75);
      ctx.fillRect(Math.round(cx - 0.5), yh, 1, yl - yh);
      const yo = Y(rowKey(b.o)) + rowH / 2,
        yc = Y(rowKey(b.c)) + rowH / 2;
      ctx.fillRect(cx - bodyW / 2, Math.min(yo, yc) - 1, bodyW, Math.max(2, Math.abs(yc - yo) + 2));
      const barCx = needBar ? barColorCtx(b, g) : null;
      const half = tw / 2;
      // value area of the bar: a soft band behind the cells with a bracket on its left edge
      if (showVA && L.candle < 0.97 && b.levels.size > 2 && isFinite(va.vah)) {
        const y0 = Y(va.vah),
          y1 = Y(va.val) + rowH;
        ctx.globalAlpha = 1 - L.candle;
        ctx.fillStyle = 'rgba(122,167,217,0.09)';
        ctx.fillRect(tx, y0, tw, y1 - y0);
        ctx.fillStyle = 'rgba(122,167,217,0.55)';
        ctx.fillRect(tx - 2, y0, 1, y1 - y0);
        ctx.fillRect(tx - 2, y0, 4, 1);
        ctx.fillRect(tx - 2, y1 - 1, 4, 1);
        ctx.globalAlpha = 1;
      }
      if (L.candle < 0.97)
        for (const [r, l] of b.levels) {
          const y = Y(r);
          if (y + rowH < 0 || y > plotH) continue;
          const tot = l.bid + l.ask;
          const d = l.ask - l.bid;
          const gap = rowH > 4 ? 1 : 0;
          const bi = q.imbSet.get(`${r}|sell`),
            ai = q.imbSet.get(`${r}|buy`);
          // ── cell background ──
          if (mode === 'delta') {
            ctx.globalAlpha = 1 - L.candle;
            const a = maxD ? Math.min(1, Math.abs(d) / maxD) : 0;
            ctx.fillStyle = d >= 0 ? C.buyA(0.06 + a * 0.45) : C.sellA(0.06 + a * 0.45);
            ctx.fillRect(tx, y + gap / 2, tw, rowH - gap);
          } else if (mode === 'profile') {
            ctx.globalAlpha = 1 - L.candle;
            ctx.fillStyle = r === poc ? 'rgba(217,171,88,0.5)' : showVA && r <= va.vah && r >= va.val ? 'rgba(122,167,217,0.4)' : 'rgba(122,167,217,0.2)';
            ctx.fillRect(tx, y + gap, (maxLv ? tot / maxLv : 0) * tw, rowH - gap);
          } else {
            // histogram: bid volume to the left of the middle, ask volume to the right; denser rows are also more opaque
            const k = maxLv ? tot / maxLv : 0;
            ctx.globalAlpha = mode === 'split' ? 1 - L.candle : L.hist;
            ctx.fillStyle = C.sellA(0.18 + 0.62 * k);
            // length compares the rows of one bar, opacity compares all bars in view
            const wb = q.mS ? (l.bid / q.mS) * half : 0,
              wa = q.mS ? (l.ask / q.mS) * half : 0;
            ctx.fillRect(tx + half - wb, y + gap / 2, wb, Math.max(1, rowH - gap));
            ctx.fillStyle = C.buyA(0.18 + 0.62 * k);
            ctx.fillRect(tx + half, y + gap / 2, wa, Math.max(1, rowH - gap));
            if (showText && mode !== 'split') {
              ctx.globalAlpha = L.text * 0.7;
              const fill = cellFill(colorBy, l, r, b, g, colorCx, barCx);
              if (typeof fill === 'string') {
                ctx.fillStyle = fill;
                ctx.fillRect(tx, y + 0.5, tw, rowH - 1);
              } else if (fill) {
                // Sierra "Separate" methods: bid half (left) and ask half (right) coloured independently
                if (fill.bid) ((ctx.fillStyle = fill.bid), ctx.fillRect(tx, y + 0.5, half, rowH - 1));
                if (fill.ask) ((ctx.fillStyle = fill.ask), ctx.fillRect(tx + half, y + 0.5, half, rowH - 1));
              }
            }
          }
          ctx.globalAlpha = 1;
          // volume cluster (DeepCharts Vol Cluster): rows whose total volume reaches the threshold
          if (clusterMin > 0 && tot >= clusterMin) {
            ctx.fillStyle = 'rgba(157,143,224,0.85)';
            ctx.fillRect(tx - 3, y + 1, 2, rowH - 2);
          }
          if (rowH >= 5) {
            if (showDpoc && r === dpoc && r !== poc) {
              ctx.strokeStyle = d >= 0 ? C.buy : C.sell;
              ctx.setLineDash([2, 2]);
              ctx.strokeRect(tx + 1.5, y + 1.5, tw - 3, rowH - 3);
              ctx.setLineDash([]);
            }
            if (r === poc) {
              ctx.strokeStyle = 'rgba(232,191,88,0.7)';
              ctx.strokeRect(tx + 0.5, y + 0.5, tw - 1, rowH - 1);
            }
          }
          // imbalances: stacked ones in saturated colour with a filled cell, single ones calmer
          for (const [st, side] of [
            [bi, 'sell'],
            [ai, 'buy'],
          ] as const) {
            if (st === undefined) continue;
            const H = side === 'buy' ? (st ? C.hot.buyA : C.buyA) : st ? C.hot.sellA : C.sellA;
            const hx = side === 'buy' ? tx + half : tx;
            if (st) ((ctx.fillStyle = H(0.16)), ctx.fillRect(hx, y + gap / 2, half, rowH - gap));
            ctx.fillStyle = H(st ? 1 : 0.8);
            ctx.fillRect(side === 'buy' ? tx + tw - 2 : tx, y + gap, st ? 3 : 2, Math.max(1, rowH - 2 * gap));
          }
          if (!showText) continue;
          ctx.globalAlpha = L.text;
          const onPoc = r === poc;
          ctx.font = `${onPoc ? '500 ' : ''}${fs}px ${MONO}`;
          ctx.textBaseline = 'middle';
          const cy = y + rowH / 2;
          const num = onPoc ? C.tx : C.num;
          const bidCol = bi === undefined ? num : bi ? C.hot.sell : C.sell,
            askCol = ai === undefined ? num : ai ? C.hot.buy : C.buy;
          const pair = (a: string, z: string) => {
            ctx.font = `${onPoc || bi !== undefined ? '500 ' : ''}${fs}px ${MONO}`;
            ctx.textAlign = 'right';
            ctx.fillStyle = bidCol;
            ctx.fillText(a, tx + half - 5, cy);
            ctx.font = `${onPoc || ai !== undefined ? '500 ' : ''}${fs}px ${MONO}`;
            ctx.textAlign = 'left';
            ctx.fillStyle = askCol;
            ctx.fillText(z, tx + half + 5, cy);
          };
          if (mode === 'bidask' || mode === 'split') {
            pair(fq(l.bid) || '0', fq(l.ask) || '0');
            ctx.font = `${fs}px ${MONO}`;
            ctx.fillStyle = '#4a515c';
            ctx.textAlign = 'center';
            ctx.fillText('×', tx + half, cy);
          } else if (mode === 'delta') {
            ctx.textAlign = 'center';
            ctx.fillStyle = onPoc || ai !== undefined || bi !== undefined ? C.tx : C.num;
            ctx.fillText((d > 0 ? '+' : '') + fq(d), tx + half, cy);
          } else if (mode === 'volume') {
            ctx.textAlign = 'center';
            ctx.fillStyle = num;
            ctx.fillText(fq(tot), tx + half, cy);
          } else if (mode === 'trades') pair(String(l.bt), String(l.at));
          else if (mode === 'dompct') {
            const v = tot > 0 ? (l.ask >= l.bid ? l.ask : -l.bid) / tot : 0;
            ctx.textAlign = 'center';
            ctx.fillStyle = v >= 0 ? C.buy : C.sell;
            ctx.fillText((v * 100).toFixed(0) + '%', tx + half, cy);
          } else if (mode === 'diag') {
            // left: ask one row up − bid here; right: ask here − bid one row down (nothing to compare with = 0)
            const upL = b.levels.get(r + g),
              dnL = b.levels.get(r - g);
            const lv = upL ? upL.ask - l.bid : 0,
              rv = dnL ? l.ask - dnL.bid : 0;
            ctx.textAlign = 'right';
            ctx.fillStyle = lv >= 0 ? C.buy : C.sell;
            ctx.fillText(fq(lv) || '0', tx + half - 4, cy);
            ctx.textAlign = 'left';
            ctx.fillStyle = rv >= 0 ? C.buy : C.sell;
            ctx.fillText(fq(rv) || '0', tx + half + 4, cy);
          }
          ctx.globalAlpha = 1;
        }
      // zoomed out: only imbalances are worth a mark (stacked ones wider and brighter)
      if (L.candle > 0.03) {
        ctx.globalAlpha = L.candle;
        for (const m of imbs) {
          const st = q.imbSet.get(`${m.row}|${m.side}`);
          if (!st && V.barW < 7) continue;
          ctx.fillStyle = m.side === 'buy' ? (st ? C.hot.buy : C.buyA(0.7)) : st ? C.hot.sell : C.sellA(0.7);
          const mw = st ? 4 : 2;
          ctx.fillRect(m.side === 'buy' ? cx + bodyW / 2 + 1 : cx - bodyW / 2 - 1 - mw, Y(m.row), mw, Math.max(2, rowH));
        }
        ctx.globalAlpha = 1;
      }
      // DeepCharts auction gaps: one-sided runs of rows, extended until price comes back through them
      if (gapRun > 0)
        for (const z of auctionGaps(b, g, { minRun: gapRun, maxOpp: gapMax, minVol: 0 })) {
          const y0 = Y(z.to),
            y1 = Y(z.from) + rowH;
          const hit = zoneTrigger(bars, i, z.side, z.from, z.to + g - 1, true);
          const xe = hit < 0 ? plotW : xOf(hit) + V.barW / 2;
          ctx.fillStyle = z.side === 'buy' ? C.buyA(hit < 0 ? 0.09 : 0.03) : C.sellA(hit < 0 ? 0.09 : 0.03);
          ctx.fillRect(tx + tw, y0, Math.max(0, xe - tx - tw), y1 - y0);
          ctx.strokeStyle = z.side === 'buy' ? C.buyA(0.7) : C.sellA(0.7);
          ctx.strokeRect(tx - 1.5, y0 + 0.5, tw + 3, y1 - y0 - 1);
        }
      // nominal renko brick
      if (isRenko(barType) && isFinite(b.bo)) {
        ctx.strokeStyle = b.dir > 0 ? C.buyA(0.8) : C.sellA(0.8);
        const yb0 = Y(Math.max(b.bo, b.bc) - g),
          yb1 = Y(Math.min(b.bo, b.bc) - g);
        ctx.strokeRect(x - 0.5, yb0, cw + 1, yb1 - yb0);
      }
      // markers above the bar: delta % and two-sided delta
      {
        const ratio = b.vol ? b.delta / b.vol : 0;
        const marks = [dPct > 0 && Math.abs(ratio) * 100 >= dPct ? `Δ${(ratio * 100).toFixed(0)}%` : '', twoSided(b, twoThr) ? '⇅Δ' : ''].filter(Boolean);
        if (marks.length) {
          ctx.font = `500 9px ${MONO}`;
          ctx.textAlign = 'center';
          ctx.fillStyle = ratio >= 0 ? C.buy : C.sell;
          ctx.fillText(marks.join(' '), tx + tw / 2, Y(Math.floor(b.h / g) * g) - 16);
        }
      }
      // unfinished auctions
      if (uaLines && L.candle < 0.5 && (ua.high || ua.low)) {
        ctx.fillStyle = C.acc2;
        ctx.font = `500 9px ${MONO}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        if (ua.high) ctx.fillText('UA', tx + tw / 2, Y(Math.floor(b.h / g) * g) - 5);
        if (ua.low) ctx.fillText('UA', tx + tw / 2, Y(Math.floor(b.l / g) * g) + rowH + 6);
        // extension lines until price trades beyond the unfinished extreme (DeepCharts)
          for (const which of ['high', 'low'] as const) {
            if (!(which === 'high' ? ua.high : ua.low)) continue;
            const rv = uaRevisit(bars, i, which);
            const xe = rv < 0 ? plotW : xOf(rv);
            const yy = Y(Math.floor((which === 'high' ? b.h : b.l) / g) * g) + (which === 'high' ? 0 : rowH);
            hline(ctx, yy, tx + tw, xe, 'rgba(217,171,88,0.55)', [1, 2]);
          }
      }
      // heuristic signals
      if (showSignals && b.closed && V.barW > 40) {
        for (const sg of flowSignals(b, { group: g, absorbMult: absMult, exhaustMax: 0, exhaustFrac: exhPct / 100, closeFrac: 0.3 })) {
          const y = Y(sg.row) + rowH / 2;
          // price went on past that extreme in the next bar: the mark did not hold
          const next = bars[i + 1];
          const failed = sg.kind !== 'delta-divergence' && !!next && (sg.side === 'buy' ? next.h > b.h : next.l < b.l);
          ctx.globalAlpha = failed ? 0.35 : 1;
          ctx.font = `500 9px ${MONO}`;
          ctx.textAlign = 'right';
          ctx.fillStyle = sg.kind === 'absorption' ? C.hot.cyan : sg.kind === 'exhaustion' ? C.acc2 : C.vio;
          ctx.fillText(sg.kind === 'absorption' ? 'abs' : sg.kind === 'exhaustion' ? 'exh' : 'Δdiv', x + V.barW - 3, sg.kind === 'delta-divergence' ? 9 : y);
        }
        ctx.globalAlpha = 1;
      }
    }
    // zones
    // Imbalance-tracker zones: FRESH (solid) until a later bar trades through them, then TRIGGERED (dashed, stops there)
    // (zones of every loaded bar, so that one from far back still reaches into view)
    const zk = `${akey}|${zoneEnd}|${bars[0].t0}|${last.t0}|${bars.length}`;
    if (zoneCache.current.key !== zk) {
      const v: typeof zoneCache.current.v = [];
      bars.forEach((b, i) => {
        if (b.closed)
          for (const z of study(b).zones) {
            const t = zoneTrigger(bars, i, z.side, z.from, z.to + g - 1, zoneEnd === 'touch');
            v.push({ side: z.side, from: z.from, to: z.to + g - 1, bar: b, end: t < 0 ? null : bars[t] });
          }
      });
      zoneCache.current = { key: zk, v };
    }
    const at = new Map<FPBar, number>();
    for (let i = firstIdx; i <= lastIdx && i < bars.length; i++) at.set(bars[i], i);
    const forming = last.closed ? [] : study(last).zones.map((z) => ({ side: z.side, from: z.from, to: z.to + g - 1, bar: last, end: null }));
    for (const z of [...zoneCache.current.v, ...forming]) {
      const bi = at.get(z.bar);
      if (bi === undefined && z.bar.t0 > bars[Math.max(0, Math.min(lastIdx, bars.length - 1))].t0) continue; // right of the view
      // the forming bar may be the one that ends it
      const gone = z.end ?? (z.bar !== last && (z.side === 'buy' ? (zoneEnd === 'touch' ? last.l <= z.to : last.l < z.from) : zoneEnd === 'touch' ? last.h >= z.from : last.h > z.to) ? last : null);
      if (gone && at.get(gone) === undefined && gone.t0 < bars[firstIdx].t0) continue; // left of the view
      const zx = bi === undefined ? 0 : xOf(bi) + 8;
      const y0 = Y(Math.floor(z.to / g) * g),
        y1 = Y(z.from) + rowH;
      if (y1 < 0 || y0 > plotH) continue;
      const trig = gone ? 1 : -1;
      const ge = gone ? at.get(gone) : undefined;
      const xe = ge === undefined ? plotW : xOf(ge) + V.barW;
      // a soft band with hairline edges and a solid left edge where it started (no full box: boxes stacked over many bars read as a grid)
      const zA = z.side === 'buy' ? C.buyA : C.sellA;
      ctx.fillStyle = zA(trig < 0 ? 0.07 : 0.025);
      ctx.fillRect(zx, y0, xe - zx, y1 - y0);
      hline(ctx, y0, zx, xe, zA(trig < 0 ? 0.38 : 0.18), trig < 0 ? [] : [3, 3]);
      hline(ctx, y1 - 1, zx, xe, zA(trig < 0 ? 0.38 : 0.18), trig < 0 ? [] : [3, 3]);
      ctx.fillStyle = zA(trig < 0 ? 0.8 : 0.35);
      ctx.fillRect(zx, y0, 2, y1 - y0);
    }
    // ── price against CVD: higher high with a lower CVD high, lower low with a higher CVD low ──
    const done = last.closed ? bars.length : bars.length - 1;
    const dk = `${cvdDivN}|${bars[0].t0}|${last.t0}|${bars.length}`;
    if (cvdDiv && divCache.current.key !== dk) divCache.current = { key: dk, v: cvdDivergences(bars.slice(0, done), { n: cvdDivN, maxGap: 80 }) };
    const divs = cvdDiv ? divCache.current.v.filter((d) => d.i >= firstIdx && d.j <= lastIdx) : [];
    ctx.font = `500 9px ${MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const d of divs) {
      const top = d.side === 'bearish';
      const yAt = (pi: number) => Y(rowKey(pi)) + (top ? -3 : rowH + 3);
      const x1 = xOf(d.i) + V.barW / 2;
      ctx.strokeStyle = C.vio;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(xOf(d.j) + V.barW / 2, yAt(d.p0));
      ctx.lineTo(x1, yAt(d.p1));
      ctx.stroke();
      ctx.lineWidth = 1;
      ctx.fillStyle = C.vio;
      ctx.fillText(top ? 'CVD ▼' : 'CVD ▲', x1, yAt(d.p1) + (top ? -16 : 16));
    }
    // naked POCs
    if (showNaked) {
      for (const n of nakedPocs(bars)) {
        if (n.barIndex > lastIdx) continue;
        const x = Math.max(0, xOf(n.barIndex) + V.barW / 2);
        const y = Y(n.row) + rowH / 2;
        if (y < 0 || y > plotH) continue;
        hline(ctx, y, x, plotW, 'rgba(217,171,88,0.3)', [3, 3]);
      }
    }
    // ── Sierra developing POC / value area since the UTC day start (recomputed ≤ every 2 s or on a new bar) ──
    if (devVA) {
      const dc = devCache.current;
      if (dc.len !== bars.length || dc.g !== g || Date.now() - dc.at > 2000) {
        devCache.current = { len: bars.length, at: Date.now(), g, data: developingValueArea(bars, 86_400_000, 0.7, g) };
      }
      const dv = devCache.current.data;
      for (const [key, col, dash] of [
        ['poc', 'rgba(217,171,88,0.95)', []],
        ['vah', 'rgba(122,167,217,0.8)', [4, 2]],
        ['val', 'rgba(122,167,217,0.8)', [4, 2]],
      ] as const) {
        ctx.strokeStyle = col;
        ctx.setLineDash([...dash]);
        ctx.lineWidth = key === 'poc' ? 1.5 : 1;
        ctx.beginPath();
        let pen = false;
        for (let i = firstIdx; i <= lastIdx && i < dv.length; i++) {
          const v = dv[i][key];
          if (!isFinite(v)) {
            pen = false;
            continue;
          }
          const y = Y(v) + rowH / 2;
          const x0 = xOf(i),
            x1 = x0 + V.barW;
          if (!pen) ctx.moveTo(x0, y);
          else ctx.lineTo(x0, y);
          ctx.lineTo(x1, y);
          pen = true;
        }
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.lineWidth = 1;
    }
    // ── DeepCharts-style overlays (heuristics) ──
    if (dynN > 0) {
      // Dynamic POC: POC of the last N bars, ±0.10 / 0.25 / 0.50 % envelopes
      const pts = dynamicPoc(bars, dynN, firstIdx, Math.min(lastIdx, bars.length - 1));
      const envs = [0.001, 0.0025, 0.005];
      const lines: [number, string, number[]][] = [[0, 'rgba(255,214,102,0.95)', []], ...envs.flatMap((e, k) => [[e, `rgba(255,214,102,${0.45 - k * 0.1})`, [2, 3]], [-e, `rgba(255,214,102,${0.45 - k * 0.1})`, [2, 3]]] as [number, string, number[]][])];
      for (const [e, col, dash] of lines) {
        ctx.strokeStyle = col;
        ctx.lineWidth = e === 0 ? 1.5 : 1;
        ctx.setLineDash(dash);
        ctx.beginPath();
        pts.forEach((pt, k) => {
          // row centre, shifted by the envelope (row × pct = offset in ticks)
          const yy = Y(pt.row) + rowH / 2 - ((pt.row * e) / g) * rowH;
          const x = xOf(pt.i) + V.barW / 2;
          if (k === 0) ctx.moveTo(x, yy);
          else ctx.lineTo(x, yy);
        });
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.lineWidth = 1;
    }
    if (showStops || showRej) {
      ctx.font = `500 9px ${MONO}`;
      ctx.textAlign = 'center';
      for (let i = firstIdx; i <= lastIdx && i < bars.length; i++) {
        const b = bars[i];
        if (!b.closed) continue;
        const x = xOf(i) + V.barW / 2;
        if (showStops) {
          const sd = stopSpotter(bars, i, { ...DEFAULT_STOP_RULES, ...stopRules, imbRatio }, g);
          if (sd) {
            const y = sd === 'buy' ? Y(Math.floor(b.h / g) * g) - 12 : Y(Math.floor(b.l / g) * g) + rowH + 12;
            ctx.fillStyle = sd === 'buy' ? C.buy : C.sell;
            ctx.fillText(sd === 'buy' ? '▲STOP' : '▼STOP', x, y);
          }
        }
      }
      if (showRej)
        for (const r of imbalanceRejections(bars, firstIdx, Math.min(lastIdx, bars.length - 2), { lookback: 10, nearRows: 1, ratio: imbRatio, group: g })) {
          const x = xOf(r.i) + V.barW - 8;
          const y = Y(r.row) + rowH / 2;
          ctx.fillStyle = r.side === 'bearish' ? C.sell : C.buy;
          ctx.fillText('◀R', x, y + 3);
        }
    }
    if (swingRows > 0) {
      ctx.textAlign = 'center';
      for (const z of volumeSwings(bars, swingRows * g)) {
        if (z.to < firstIdx || z.from > lastIdx) continue;
        const yAt = (p: number) => Y(Math.floor(p / g) * g) + rowH / 2;
        const x0 = xOf(z.from) + V.barW / 2,
          x1 = xOf(z.to) + V.barW / 2;
        ctx.strokeStyle = z.dir > 0 ? C.buyA(0.75) : C.sellA(0.75);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(x0, yAt(z.p0));
        ctx.lineTo(x1, yAt(z.p1));
        ctx.stroke();
        ctx.lineWidth = 1;
        ctx.font = `9.5px ${MONO}`;
        ctx.fillStyle = z.dir > 0 ? C.buy : C.sell;
        const ly = yAt(z.p1) + (z.dir > 0 ? -rowH - 26 : rowH + 12);
        [`V ${fq(z.vol)}  Δ ${fq(z.delta) || '0'}`, `${fq(z.volPerTick)}/t  ${Math.abs(z.p1 - z.p0)}t ${z.mark}`].forEach((q, k) => ctx.fillText(q, x1, ly + k * 11));
      }
    }
    if (showDiv) {
      ctx.font = `500 9px ${MONO}`;
      ctx.textAlign = 'center';
      for (const d of divergences(bars, Math.max(1, zzRows) * g, 'any')) {
        if (d.i < firstIdx || d.i > lastIdx) continue;
        const b = bars[d.i];
        const up = d.side === 'bearish';
        const y1 = up ? Y(Math.floor(b.h / g) * g) : Y(Math.floor(b.l / g) * g) + rowH;
        const y0 = up ? Y(Math.floor(d.ref.pi / g) * g) : Y(Math.floor(d.ref.pi / g) * g) + rowH;
        ctx.strokeStyle = 'rgba(157,143,224,0.9)';
        ctx.setLineDash([3, 2]);
        ctx.beginPath();
        ctx.moveTo(xOf(d.ref.i) + V.barW / 2, y0);
        ctx.lineTo(xOf(d.i) + V.barW / 2, y1);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = C.vio;
        ctx.fillText(`DIV ${d.on.map((o) => (o === 'delta' ? 'Δ' : 'V')).join('')}`, xOf(d.i) + V.barW / 2, up ? y1 - 4 : y1 + 11);
      }
    }
    // MotiveWave Big Trades inside the bar columns (x = time position within the bar)
    const bubA = fpBig ? 1 : showBub ? L.bubbles * (0.55 + 0.45 * L.candle) : 0;
    if (bubA > 0.05 && s.store.length) {
      let tiers = fpBigTiers.split(/[,\s]+/).map(Number).filter((x) => x > 0);
      if (!fpBig) {
        // automatic: the largest 0.1 % of the trades of the last hour, then 2×, 4× and 8× that
        if (now - bigCache.current.at > 5000 || bigCache.current.key !== s.id) {
          const all = bigTrades(s.store, now - 3_600_000, now, 250, [1e-9]).map((b) => b.size).sort((a, b) => a - b);
          const q = all.length > 1000 ? all[Math.floor(all.length * 0.999)] : 0;
          bigCache.current = { at: now, key: s.id, tiers: q > 0 ? [q, q * 2, q * 4, q * 8] : [] };
        }
        tiers = bigCache.current.tiers;
      }
      ctx.globalAlpha = bubA;
      const fb = bars[firstIdx],
        lb = bars[Math.min(lastIdx, bars.length - 1)];
      if (fb && lb) {
        let bi = firstIdx;
        for (const b of bigTrades(s.store, fb.t0, lb.t1 + 1, 250, tiers)) {
          while (bi < lastIdx && bi + 1 < bars.length && bars[bi + 1].t0 <= b.t) bi++;
          const bar = bars[bi];
          const fx = bar.t1 > bar.t0 ? Math.min(1, Math.max(0, (b.t - bar.t0) / (bar.t1 - bar.t0))) : 0.5;
          const x = V.barW > 30 ? xOf(bi) + 8 + fx * (V.barW - 12) : xOf(bi) + fx * V.barW;
          const y = Y(Math.floor(Math.round(b.price / tick) / g) * g) + rowH / 2;
          const r = 4 + (b.tier / Math.max(1, tiers.length - 1)) * 10;
          ctx.fillStyle = b.side > 0 ? C.hot.buyA(0.18) : C.hot.sellA(0.18);
          ctx.strokeStyle = b.side > 0 ? C.hot.buyA(0.5 + 0.15 * b.tier) : C.hot.sellA(0.5 + 0.15 * b.tier);
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
    }
    // pullback column (Sierra Chart): bid x ask since the developing bar's latest new high / low
    if (pbW && last.pb) {
      const x0 = plotW - pbW;
      ctx.fillStyle = 'rgba(221,225,232,0.025)';
      ctx.fillRect(x0, 0, pbW, plotH);
      vline(ctx, x0 + 0.5, 0, plotH, C.grid2);
      let pbMax = 0;
      for (const l of last.pb.values()) pbMax = Math.max(pbMax, l.bid + l.ask);
      ctx.font = `${fs}px ${MONO}`;
      ctx.textBaseline = 'middle';
      for (const [r, l] of last.pb) {
        const y = Y(r);
        if (y + rowH < 0 || y > plotH) continue;
        const d = l.ask - l.bid;
        const a = pbMax ? (l.bid + l.ask) / pbMax : 0;
        ctx.fillStyle = d >= 0 ? C.buyA(0.08 + a * 0.4) : C.sellA(0.08 + a * 0.4);
        ctx.fillRect(x0 + 3, y + 0.5, pbW - 6, rowH - 1);
        if (!showText) continue;
        ctx.fillStyle = C.tx;
        ctx.textAlign = 'right';
        ctx.fillText(fq(l.bid) || '0', x0 + pbW / 2 - 3, y + rowH / 2);
        ctx.textAlign = 'left';
        ctx.fillText(fq(l.ask) || '0', x0 + pbW / 2 + 3, y + rowH / 2);
      }
      ctx.fillStyle = C.tx3;
      ctx.font = `9px ${MONO}`;
      ctx.textAlign = 'center';
      ctx.fillText(last.pbFrom === 'high' ? 'PB ▼ hi' : last.pbFrom === 'low' ? 'PB ▲ lo' : 'PB', x0 + pbW / 2, 8);
    }
    ctx.restore();

    // ── order book on the price axis ──
    const bookOn = showDom && s.book.ready && D.bidW > 0;
    const rowsB = s.book.ready ? bookRows(s.book, g, rowTop - (plotH / rowH + 1) * g, rowTop + g) : { bid: new Map<number, number>(), ask: new Map<number, number>() };
    if (bookOn) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(plotW, 0, w - plotW, plotH);
      ctx.clip();
      drawDom(ctx, G, D, rowsB, recent.current.get(s.store, now, recS * 1000, tick, g), { bid: s.book.bestBid, ask: s.book.bestAsk }, recS);
      ctx.restore();
    }

    const m = mouse.current;
    // the bar under the pointer (negative: one of the older candles)
    const inX = !!m && m.x < plotW && m.y < h - timeH;
    const hoverI = inX ? lastIdx - Math.floor((plotW - pbW - m!.x) / V.barW) : NaN;
    const hb = hoverI >= 0 && hoverI < bars.length ? bars[hoverI] : null;

    // ── CVD ──
    if (cvdH) {
      const cb: { x: number; w: number; cvd: number; hi: number; lo: number; delta: number }[] = [];
      let hv = -1;
      for (let i = firstIdx; i <= lastIdx && i < bars.length; i++) {
        const b = bars[i];
        if (i === hoverI) hv = cb.length;
        cb.push({ x: xOf(i), w: V.barW, cvd: b.cvd, hi: isFinite(b.cvdH) ? b.cvdH : b.cvd, lo: isFinite(b.cvdL) ? b.cvdL : b.cvd, delta: b.delta });
      }
      ctx.fillStyle = C.axisBg;
      ctx.fillRect(plotW, plotH, w - plotW, cvdH);
      const cvdAt = (i: number, top: boolean) => (top ? bars[i].cvdH : bars[i].cvdL);
      drawCvd(ctx, { x: 0, y: plotH, w: plotW, h: cvdH, axis: D.priceX }, cb, hv, cvdStyle, divs.map((d) => ({ x0: xOf(d.j) + V.barW / 2, x1: xOf(d.i) + V.barW / 2, v0: cvdAt(d.j, d.side === 'bearish'), v1: cvdAt(d.i, d.side === 'bearish'), col: C.vio })));
    }

    // ── pinned statistics (volume and delta unless more are chosen) ──
    if (statsH) {
      const sy = plotH + cvdH;
      ctx.fillStyle = C.bg2;
      ctx.fillRect(0, sy, plotW, statsH);
      hline(ctx, sy, 0, plotW, C.grid2);
      ctx.font = `9.5px ${MONO}`;
      ctx.textBaseline = 'middle';
      const shown: number[] = [];
      for (let i = firstIdx; i <= lastIdx && i < bars.length; i++) shown.push(i);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, sy, w, statsH);
      ctx.clip();
      ctx.fillStyle = C.axisBg;
      ctx.fillRect(plotW, sy, w - plotW, statsH);
      stats.forEach((d, k) => {
        const y = sy + 2 + k * 14 + 7;
        if (y > sy + statsH) return;
        const vals = shown.map((i) => statCache.current.get(d.id, bars, i, g));
        const top = Math.max(1e-12, ...vals.filter((v) => isFinite(v)).map(Math.abs));
        const heat = d.id === 'vol' || d.id === 'delta';
        ctx.textAlign = 'center';
        shown.forEach((i, j) => {
          const v = vals[j];
          if (!isFinite(v)) return;
          const x = xOf(i);
          if (heat) {
            // strength reads as the length of the bar as well as its opacity
            const a = Math.abs(v) / top;
            ctx.fillStyle = !d.signed ? `rgba(138,147,162,${0.12 + a * 0.3})` : v >= 0 ? C.buyA(0.15 + a * 0.4) : C.sellA(0.15 + a * 0.4);
            ctx.fillRect(x + 1, y - 6, Math.max(1, a * (V.barW - 2)), 12);
          }
          if (V.barW < 40) return;
          ctx.fillStyle = d.signed ? (v >= 0 ? C.buy : C.sell) : C.tx2;
          ctx.fillText(d.fmt === 'pct' ? (v * 100).toFixed(1) + '%' : d.fmt === 'int' ? String(v) : d.fmt === 'price' ? fmtPrice(v * tick, tick) : d.fmt === 'ms' ? fmtDuration(v) : (d.signed && v > 0 ? '+' : '') + (fq(v) || '0'), x + V.barW / 2, y);
        });
        ctx.fillStyle = C.tx3;
        ctx.textAlign = 'left';
        ctx.fillText(d.label, D.priceX + 5, y);
      });
      ctx.restore();
    }
    // ── time labels ──
    const ty = h - timeH;
    ctx.fillStyle = C.axisBg;
    ctx.fillRect(0, ty, w, timeH);
    ctx.font = `9.5px ${MONO}`;
    ctx.fillStyle = C.tx3;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const every = Math.max(1, Math.ceil(80 / V.barW));
    for (let i = firstAll; i <= lastIdx && i < bars.length; i++)
      if ((bars.length - 1 - i) % every === 0) {
        const t = i < 0 ? hist[hist.length + i].t0 : bars[i].t0;
        ctx.fillText(fmtTimeTick(t, barType === 'time' && barVal >= 86400e3 ? 86400e3 : barType === 'time' && barVal >= 60e3 ? 60e3 : 1e3), xOf(i) + V.barW / 2, ty + timeH / 2);
      }
    // ── price axis ──
    ctx.fillStyle = C.axisBg;
    ctx.fillRect(D.priceX, 0, D.priceW, plotH);
    vline(ctx, plotW, 0, h, C.line);
    ctx.font = `10px ${MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const pcx = D.priceX + D.priceW / 2;
    for (let r = rowKey(rowTop) + g, y = Y(r); y < plotH; r -= g, y += rowH) {
      if (Math.round(r / g) % labelEvery !== 0 || y < 34) continue;
      ctx.fillStyle = C.tx3;
      ctx.fillText(fmtPrice(r * tick, tick), pcx, y + rowH / 2);
    }
    axisLabel(ctx, D.priceX + 1, Y(rowKey(last.c)) + rowH / 2, fmtPrice(last.c * tick, tick), last.c >= last.o ? C.buy : C.sell, '#0f1114', D.priceW - 2);
    if (tradeOn) lines.current = drawTradeLines(ctx, { symbol: s.id, Y: G.YP, x: 0, w: plotW, top: 0, bottom: plotH, tick, last: paper.last(s.id), drag: lineDrag.current });
    else lines.current = [];

    // ── crosshair: one price row and one bar, shown in every pane and in every linked panel ──
    const rowLine = (r: number, label: string, own: boolean) => {
      const y = Y(r);
      if (y + rowH < 0 || y > plotH) return;
      ctx.fillStyle = own ? 'rgba(214,219,227,0.07)' : 'rgba(217,171,88,0.09)';
      ctx.fillRect(0, y, w, Math.max(1, rowH));
      hline(ctx, y + rowH / 2, 0, plotW, own ? 'rgba(214,219,227,0.35)' : 'rgba(217,171,88,0.55)', [3, 3]);
      axisLabel(ctx, D.priceX + 1, y + rowH / 2, label, own ? '#343b46' : '#5c4c2e', '#dde1e8', D.priceW - 2);
    };
    geo.current = { plotW, plotH, rowTop, rowH, g, tick, D };
    if (m && m.x < w && m.y < plotH) {
      // price magnet: key levels pull the pointer in
      const mags = [...(fc && showLevels ? fc.levels : []), ...(showVwap ? vwapLevels(fc) : [])].map((l) => ({ y: G.YP(l.price), label: l.label }));
      if (hb) {
        const poc = study(hb).poc;
        if (isFinite(poc)) mags.push({ y: Y(poc) + rowH / 2, label: 'bar POC' });
      }
      const mag = m.x < plotW ? magnet(m.y, mags, Math.max(5, rowH / 2)) : null;
      const r = Math.ceil((rowTop - ((mag?.y ?? m.y) / rowH) * g) / g) * g;
      rowLine(r, hudPrice(r, tick), true);
      if (mag) {
        ctx.font = '600 10px "IBM Plex Sans"';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'bottom';
        ctx.fillStyle = C.hot.yellow;
        ctx.fillText(mag.label, plotW - 6, Y(r) - 2);
      }
      if (inX) vline(ctx, m.x, 0, ty, 'rgba(214,219,227,0.3)', [3, 3]);
      if (p.link) {
        const t = hb ? hb.t0 + (((m.x - xOf(hoverI)) / V.barW) * (spanEnd(hoverI) - hb.t0)) : hoverI < 0 && hist[hist.length + hoverI] ? hist[hist.length + hoverI].t0 : 0;
        setCross(p.link, { t: inX ? t : 0, price: (r + (g - 1) / 2) * tick, src: p.id });
      }
      if (inX && !V.drag && hud) {
        const sgn = (v: number) => `${v > 0 ? '+' : ''}${fq(v) || '0'}`;
        const out: HudLine[] = [];
        let title = '';
        if (hb) {
          const q = study(hb);
          title = `${fmtTimeTick(hb.t0, 1e3)}   ${hudPrice(r, tick)}`;
          const l = hb.levels.get(r);
          if (l) {
            const st = q.imbSet.get(`${r}|buy`) ?? q.imbSet.get(`${r}|sell`);
            out.push({ k: 'Bid × ask', v: `${fq(l.bid) || '0'} × ${fq(l.ask) || '0'}` });
            out.push({ k: 'Row delta', v: sgn(l.ask - l.bid), col: l.ask >= l.bid ? C.buy : C.sell });
            if (st !== undefined) out.push({ k: 'Imbalance', v: st ? `stacked ≥ ${imbRatio}×` : `≥ ${imbRatio}×`, col: st ? C.hot.yellow : C.tx });
          }
          const rest = (rowsB.bid.get(r) ?? 0) + (rowsB.ask.get(r) ?? 0);
          if (rest > 0) out.push({ k: 'Resting now', v: fq(rest) });
          const sv = fc?.profile.rows.get(Math.round(r / g));
          if (sv) out.push({ k: 'Session here', v: '≈ ' + fq(sv.vol) });
          if (out.length) out.push(null);
          out.push({ k: 'Volume', v: fq(hb.vol) }, { k: 'Delta', v: `${sgn(hb.delta)}  ${hb.vol ? ((hb.delta / hb.vol) * 100).toFixed(0) : 0}%`, col: hb.delta >= 0 ? C.buy : C.sell }, { k: 'Max / min Δ', v: `${sgn(hb.maxDelta)} / ${sgn(hb.minDelta)}` }, { k: 'CVD', v: sgn(hb.cvd) }, { k: 'Trades', v: hb.trades.toLocaleString() });
          if (isFinite(q.poc)) out.push({ k: 'POC', v: hudPrice(q.poc, tick) });
          if (q.ua.high || q.ua.low) out.push({ k: 'Unfinished', v: [q.ua.high && 'high', q.ua.low && 'low'].filter(Boolean).join(', '), col: C.acc2 });
          const dv = divs.find((x) => x.i === hoverI);
          if (dv) out.push({ k: 'CVD divergence', v: divText(dv), col: C.vio });
        } else {
          const c = hist[hist.length + hoverI];
          if (c) {
            title = fmtTimeTick(c.t0, 60e3) + '   candle only';
            out.push({ k: 'Open', v: fmtPrice(c.o, tick) }, { k: 'High', v: fmtPrice(c.h, tick) }, { k: 'Low', v: fmtPrice(c.l, tick) }, { k: 'Close', v: fmtPrice(c.c, tick) }, { k: 'Volume', v: fq(c.v) }, { k: 'Delta', v: sgn(c.delta), col: c.delta >= 0 ? C.buy : C.sell });
          }
        }
        if (title) drawHud(ctx, m.x, m.y, title, out, { w: plotW, h: plotH + cvdH });
      }
    } else {
      if (inX) vline(ctx, m!.x, 0, ty, 'rgba(214,219,227,0.3)', [3, 3]);
      const xc = p.link ? useWS.getState().crosshair[p.link] : null;
      if (xc && xc.src !== p.id) {
        if (xc.price > 0) rowLine(rowKey(Math.round(xc.price / tick)), fmtPrice(xc.price, tick), false);
        if (xc.t > 0)
          for (let i = lastIdx; i >= firstIdx; i--)
            if (bars[i] && bars[i].t0 <= xc.t) {
              if (i < bars.length - 1 || xc.t <= now) vline(ctx, xOf(i) + Math.min(1, (xc.t - bars[i].t0) / Math.max(1, spanEnd(i) - bars[i].t0)) * V.barW, 0, ty, 'rgba(217,171,88,0.5)', [2, 3]);
              break;
            }
      }
    }
  }

  /** zoom by factors; the bar and the price under the pointer stay put unless the chart follows the market */
  const zoom = (fx: number, fy: number, mx = NaN, my = NaN) => {
    const V = view.current,
      q = geo.current;
    const bw = Math.max(3, Math.min(260, V.barW * fx)),
      rh = Math.max(0.2, Math.min(30, V.rowH * fy));
    if (q && !V.follow && isFinite(mx)) {
      const k = (q.plotW - mx) / V.barW + V.offset;
      V.offset = Math.max(0, k - (q.plotW - mx) / bw);
      const dy = my - q.plotH / 2;
      V.center += (dy / rh - dy / V.rowH) * q.g;
    }
    V.barW = bw;
    V.rowH = rh;
    poke();
  };
  const jump = (n: LodName) => {
    const V = view.current;
    Object.assign(V, LOD_VIEW[n]);
    V.follow = true;
    V.center = NaN;
    V.fit = n === 'macro';
    poke();
  };
  const onAxis = (x: number) => !!geo.current && x >= geo.current.D.priceX && x < geo.current.D.priceX + geo.current.D.priceW;
  // a native listener: the wheel over the chart must not scroll what is around it
  const onWheel = (e: React.WheelEvent) => {
    const f = e.deltaY > 0 ? 1 / 1.12 : 1.12;
    const x = e.nativeEvent.offsetX,
      y = e.nativeEvent.offsetY;
    if (e.ctrlKey || onAxis(x)) zoom(1, f, x, y);
    else if (e.shiftKey) zoom(f, 1, x, y);
    else zoom(f, Math.sqrt(f), x, y);
  };
  const onDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    const V = view.current;
    const x = e.nativeEvent.offsetX,
      y = e.nativeEvent.offsetY;
    const q = geo.current;
    if (tradeOn && q && s && y < q.plotH) {
      const hit = x < q.plotW ? hitTradeLine(lines.current, x, y) : null;
      if (hit) {
        if (hit.what === 'cancel') paper.cancel(hit.id, Date.now());
        else lineDrag.current = { id: hit.id, y, y0: y };
        return poke();
      }
      // click in the book: a simulated order at that price (limit, or stop on the far side of the market)
      const side = x >= q.D.bidX && x < q.D.bidX + q.D.bidW ? 'buy' : x >= q.D.askX && x < q.D.askX + q.D.askW ? 'sell' : null;
      if (side && s.book.ready && !isAggregate(s.id)) {
        const r = Math.ceil((q.rowTop - (y / q.rowH) * q.g) / q.g) * q.g;
        const o = ladderOrder(side, r, q.g, s.book.bestBid, s.book.bestAsk, 0);
        if (o) enter(s, tQty, { side, type: o.type, ...(o.type === 'limit' ? { price: s.book.toPrice(o.pi) } : { stopPx: s.book.toPrice(o.pi) }) });
        return poke();
      }
    }
    V.drag = { x: e.clientX, y: e.clientY, off: V.offset, center: V.center, rowH: V.rowH, mode: onAxis(x) ? 'price' : 'pan' };
  };
  const onMove = (e: React.MouseEvent) => {
    mouse.current = { x: e.nativeEvent.offsetX, y: e.nativeEvent.offsetY };
    const V = view.current;
    if (lineDrag.current) lineDrag.current.y = e.nativeEvent.offsetY;
    else if (V.drag) {
      const dx = e.clientX - V.drag.x,
        dy = e.clientY - V.drag.y;
      if (V.drag.mode === 'price') V.rowH = Math.max(0.2, Math.min(30, V.drag.rowH * Math.exp(-dy / 200)));
      else {
        if (Math.abs(dx) + Math.abs(dy) > 3) V.follow = false;
        if (!V.follow) {
          V.offset = Math.max(0, V.drag.off + dx / V.barW);
          V.center = V.drag.center + (dy / V.rowH) * effGroup;
        }
      }
    }
    poke();
  };
  const onUp = (drop: boolean) => {
    view.current.drag = null;
    const ld = lineDrag.current,
      q = geo.current;
    if (!ld) return;
    lineDrag.current = null;
    if (drop && q && s && Math.abs(ld.y - ld.y0) > 2) dropOrder(s, ld.id, (q.rowTop - ((ld.y - q.rowH) / q.rowH) * q.g) * q.tick);
    poke();
  };
  const follow = () => {
    view.current.follow = true;
    view.current.center = NaN;
    poke();
  };

  const presets: Record<BarType, number[]> = { time: [15e3, 60e3, 300e3, 900e3, 3600e3], tick: [100, 250, 500, 1000, 2500], volume: [10, 50, 100, 500, 1000], range: [10, 25, 50, 100, 250], rangemet: [10, 25, 50, 100, 250], renko: [10, 25, 50, 100], flexrenko: [10, 25, 50, 100], alignedrenko: [10, 25, 50, 100], pricechange: [50, 100, 250, 500, 1000], delta: [10, 25, 50, 100, 250], reversal: [10, 25, 50, 100] };
  const valLabel = (v: number) => (barType === 'time' ? (v >= 3600e3 ? v / 3600e3 + 'h' : v >= 60e3 ? v / 60e3 + 'm' : v / 1e3 + 's') : String(v));
  return (
    <>
      <Tools
        label="Footprint"
        end={
          <>
            <Seg value={lodName} options={['macro', 'structure', 'micro'] as LodName[]} labels={{ macro: 'Macro', structure: 'Structure', micro: 'Micro' }} label="Zoom level" onChange={jump} />
            <button data-sheet className={menu ? 'on' : 'ghost'} aria-expanded={menu} onClick={() => setMenu(!menu)}>
              Settings
            </button>
            <button className={view.current.follow ? 'on' : ''} onClick={follow} title="Follow the market and re-centre (double-click the chart)">
              Follow
            </button>
          </>
        }
      >
        <SymbolPicker value={symbol} onChange={(id) => setPanelSymbol(p, id)} />
        <Badge kind={s?.kind === 'replay' ? 'replay' : 'live'} />
        <select value={barType} onChange={(e) => (setBarType(e.target.value as BarType), setBarVal(presets[e.target.value as BarType][1]))} title="Bar type">
          <option value="time">Time</option>
          <option value="tick">Tick (trades)</option>
          <option value="volume">Volume</option>
          <option value="range">Range (ticks)</option>
          <option value="rangemet">Range met (ticks)</option>
          <option value="renko">Renko (ticks)</option>
          <option value="flexrenko">Flex Renko (ticks)</option>
          <option value="alignedrenko">Aligned Renko (ticks)</option>
          <option value="pricechange">Price changes</option>
          <option value="delta">Delta</option>
          <option value="reversal">Reversal (ticks)</option>
        </select>
        <select value={barVal} onChange={(e) => setBarVal(+e.target.value)} title="Bar size">
          {[...new Set([...presets[barType], barVal])].sort((a, b) => a - b).map((v) => (
            <option key={v} value={v}>
              {valLabel(v)}
            </option>
          ))}
        </select>
        {p.link > 0 && (
          <button className={syncTf ? 'on' : 'ghost'} aria-pressed={syncTf} title="Bar size in step with the other panels of this link group that have this button on, in every window" onClick={() => setSyncTf(!syncTf)}>
            Sync
          </button>
        )}
        <select value={mode} onChange={(e) => setMode(e.target.value as Mode)} title="Numbers inside the bars">
          <option value="bidask">Bid × Ask</option>
          <option value="delta">Delta</option>
          <option value="volume">Volume</option>
          <option value="trades">Trades (bid × ask)</option>
          <option value="diag">Diagonal difference</option>
          <option value="dompct">Dominant side %</option>
          <option value="split">Split profile</option>
          <option value="profile">Volume profile</option>
        </select>
        <Check v={showProf} set={setShowProf} label="Profile" title="Session volume profile since 00:00 UTC, behind the bars on the left (from one-minute candles: approximate)" />
        <Check v={showVwap} set={setShowVwap} label="VWAP" title="Session VWAP with one and two standard deviations (from one-minute candles)" />
        <Check v={showHeat} set={setShowHeat} label="Heatmap" title="Resting liquidity behind the bars, since Veltrix connected" />
        <Check v={showCvd} set={setShowCvd} label="CVD" title="Cumulative volume delta below the bars" />
        {showCvd && <Seg value={cvdStyle} options={['candles', 'line']} labels={{ candles: 'Candles', line: 'Line' }} onChange={setCvdStyle} label="CVD style" />}
        <Check v={showDom} set={setShowDom} label="DOM" title="Order book and recent trades on the price axis" />
        <Check v={tradeOn} set={setTradeOn} label="Trade" title="Simulated trading: click the bids or asks to place an order there, drag order lines to move them" />
      </Tools>
      {tradeOn && <TradeBar s={s} qty={tQty} setQty={setTQty} after={poke} />}
      {menu && (
        <SettingsSheet label="Footprint settings" onClose={() => setMenu(false)}>
          <SetGroup title="Bars and rows">
            <label>
              Bar size <Num value={barVal} min={1} w={74} title={barType === 'time' ? 'Bar length in milliseconds' : 'Bar size'} onChange={(v) => setBarVal(Math.max(barType === 'time' ? 1000 : 1e-6, v))} />
            </label>
            {barType === 'flexrenko' && (
              <label title="Trend offset and reversal offset in ticks, below the bar size: how far a new brick opens inside the previous one. 0 and 0 is classic Renko.">
                Offsets <Num value={flexT} min={0} w={44} onChange={setFlexT} /> <Num value={flexR} min={0} w={44} onChange={setFlexR} />
              </label>
            )}
            <label title="Ticks per row at 1× (0 = automatic, about 0.004 % of price)">
              Ticks per row at 1× <Num value={group} min={0} w={56} onChange={setGroup} />
            </label>
            <label title="Ignore trades smaller than this">
              Trades ≥ <Num value={minSize} step={0.01} min={0} w={56} onChange={setMinSize} />
            </label>
            {mode !== 'delta' && mode !== 'profile' && mode !== 'split' && (
              <select value={colorBy} onChange={(e) => setColorBy(e.target.value as ColorBy)} title="Cell background (Sierra Chart Numbers Bars names; formulas are Veltrix interpretations)">
                {COLOR_METHODS.map((m) => (
                  <option key={m.id} value={m.id}>
                    Cells: {m.label}
                  </option>
                ))}
              </select>
            )}
            {mode !== 'delta' && mode !== 'profile' && mode !== 'split' && COLOR_METHODS.find((m) => m.id === colorBy)?.actual && (
              <label title="Threshold for the 'actual' colouring methods: full colour at this value (0 = auto: largest visible value)">
                Full colour at <Num value={colorThr} step={0.5} min={0} w={52} onChange={setColorThr} />
              </label>
            )}
          </SetGroup>
          <SetGroup title="Imbalances">
            <label title="3 means 300 %">
              Ratio <Num value={imbRatio} step={0.5} min={1} w={48} onChange={setImbRatio} />×
            </label>
            <label title="Minimum dominant volume for an imbalance">
              Volume ≥ <Num value={imbMin} step={0.1} min={0} w={52} onChange={setImbMin} />
            </label>
            <label title="This many in a row count as stacked: saturated colour and a zone to the right">
              Stacked from <Num value={stackN} min={2} max={10} w={42} onChange={setStackN} />
            </label>
            <Check v={diag} set={setDiag} label="Diagonal" title="Diagonal (ask[p] vs bid[p−1]) instead of horizontal comparison" />
            <Check v={imbZero} set={setImbZero} label="Count empty sides" title="Nothing traded on the opposite side also counts (set a minimum volume with it)" />
            <label title="When a zone of stacked imbalances ends">
              Zones end{' '}
              <select value={zoneEnd} onChange={(e) => setZoneEnd(e.target.value as typeof zoneEnd)}>
                <option value="through">when price trades through</option>
                <option value="touch">at the first touch</option>
              </select>
            </label>
          </SetGroup>
          <SetGroup title="Location">
            <Check v={showLevels} set={setShowLevels} label="Key levels" title="Session POC, value area and open; yesterday's high and low" />
            <Check v={showNaked} set={setShowNaked} label="Naked POCs" />
            <Check v={devVA} set={setDevVA} label="Developing POC and value area" title="Since the start of the loaded trades, as of each bar (Sierra)" />
            <label title="Dynamic POC: POC of the last N bars with ±0.10/0.25/0.50% envelopes (0 = off)">
              Dynamic POC, bars <Num value={dynN} min={0} max={500} w={46} onChange={setDynN} />
            </label>
            <Check v={showVA} set={setShowVA} label="Value area of each bar" title="The rows around the POC that hold 70 % of the bar's volume" />
            <label title="Seconds of trades in the column next to the asks">
              Recent trades <Num value={recS} min={1} max={3600} w={50} onChange={setRecS} /> s
            </label>
          </SetGroup>
          <SetGroup title="Signals">
            <Check v={showBub} set={setShowBub} label="Big-trade bubbles" title="Zoomed out: the largest 0.1 % of trades of the last hour, radius by size" />
            <Check v={fpBig} set={setFpBig} label="Bubbles at fixed sizes" title="MotiveWave Big Trades at every zoom (merged within 250 ms, circles by size tier)" />
            {fpBig && <input value={fpBigTiers} onChange={(e) => setFpBigTiers(e.target.value)} style={{ width: 110 }} title="size tiers (base units, ascending)" />}
            <Check v={showSignals} set={setShowSignals} label="Absorption and exhaustion" title="ABS: heavy selling at the low (or buying at the high) and the bar closes away from it. EXH: buying at the high (or selling at the low) dries up over the last three rows. ΔDIV: the bar's direction against its delta. Faded: the next bar went past that extreme anyway. Heuristics." />
            {showSignals && (
              <>
                <label title="Absorption: volume at the extreme, as a multiple of an average row">
                  Absorption ≥ <Num value={absMult} min={1} step={0.5} w={46} onChange={setAbsMult} />×
                </label>
                <label title="Exhaustion: volume at the extreme, as a share of an average row (0 = off)">
                  Exhaustion ≤ <Num value={exhPct} min={0} max={100} w={46} onChange={setExhPct} /> %
                </label>
              </>
            )}
            <Check v={uaLines} set={setUaLines} label="Unfinished auctions" title="Both bid and ask volume at a bar's high or low: marked, and extended until price trades beyond" />
            {uaLines && <Check v={uaExact} set={setUaExact} label="At the exact tick" title="Off: anywhere in the highest or lowest row" />}
            <Check v={cvdDiv} set={setCvdDiv} label="CVD divergences" title="Price makes a higher swing high with a lower CVD high, or a lower swing low with a higher CVD low" />
            {cvdDiv && (
              <>
                <label title="A swing: higher (lower) than this many bars on either side. The mark appears that many bars later.">
                  Swing <Num value={cvdDivN} min={1} max={20} w={42} onChange={setCvdDivN} /> bars
                </label>
                {barType === 'time' && frameOf(barVal) && !symbol.startsWith('REPLAY:') && (
                  <button className="ghost" title="An alert whenever a CVD divergence appears on these bars" onClick={() => useAlerts.getState().add({ symbol, kind: 'cvd-div', value: cvdDivN, interval: frameOf(barVal)!, repeat: true, sound: true })}>
                    Alert me
                  </button>
                )}
              </>
            )}
            <Check v={showDpoc} set={setShowDpoc} label="Delta POC" title="Row with the largest |ask − bid| (dashed)" />
            <Check v={showStops} set={setShowStops} label="Stop runs" title="Stop Spotter (heuristic): every enabled rule must pass and the bar body must agree with delta; 0 disables a rule" />
            <Check v={showRej} set={setShowRej} label="Imbalance rejections" title="Heuristic: diagonal imbalance against the move within 1 row of a 10-bar extreme" />
            <Check v={showDiv} set={setShowDiv} label="Divergences" title="Heuristic: price breaks the previous zig-zag swing while volume (V) and/or delta (Δ) of the breaking bar is weaker" />
            {showDiv && (
              <label title="Zig-zag reversal, in footprint rows">
                Reversal <Num value={zzRows} min={1} max={200} w={42} onChange={setZzRows} /> rows
              </label>
            )}
            {showStops && (
              <>
                <label title="|delta| ÷ volume ≥ (%)">
                  Δ% <Num value={Math.round((stopRules.deltaPct ?? 0) * 100)} min={0} max={100} w={40} onChange={(v) => setRule('deltaPct', v / 100)} />
                </label>
                <label title="bar volume ≥">
                  Volume <Num value={stopRules.minVolume ?? 0} step={1} min={0} w={48} onChange={(v) => setRule('minVolume', v)} />
                </label>
                <label title="volume ≥ × previous bar">
                  × previous <Num value={stopRules.volIncrease ?? 0} step={0.5} min={0} w={40} onChange={(v) => setRule('volIncrease', v)} />
                </label>
                <label title="|close − open| ≥ ticks">
                  Body <Num value={stopRules.bodyTicks ?? 0} min={0} w={40} onChange={(v) => setRule('bodyTicks', v)} />
                </label>
                <label title="≥ consecutive diagonal imbalances on the delta side (uses the imbalance ratio)">
                  Imbalances <Num value={stopRules.consecImb ?? 0} min={0} w={36} onChange={(v) => setRule('consecImb', v)} />
                </label>
              </>
            )}
            <label title="Mark rows with total volume ≥ (0 = off)">
              Volume cluster ≥ <Num value={clusterMin} step={0.5} min={0} w={52} onChange={setClusterMin} />
            </label>
            <label title="DeepCharts Auction Gap Tracker: at least this many adjacent rows of a bar traded on one side only (0 = off)">
              Auction gap ≥ <Num value={gapRun} min={0} max={50} w={42} onChange={setGapRun} /> rows
            </label>
            {gapRun > 0 && (
              <label title="Volume still allowed on the empty side">
                other side ≤ <Num value={gapMax} min={0} step={0.01} w={50} onChange={setGapMax} />
              </label>
            )}
            <label title="Mark bars whose |delta| ÷ volume reaches this percentage (0 = off)">
              Mark delta ≥ <Num value={dPct} min={0} max={100} w={42} onChange={setDPct} /> %
            </label>
            <label title="Mark bars whose highest AND lowest delta both reached this size (0 = off)">
              Two-sided delta ≥ <Num value={twoThr} min={0} w={50} onChange={setTwoThr} />
            </label>
            <label title="DeepCharts Volume Swing: zig-zag with the volume, delta, volume per tick and length of each swing; reversal in rows (0 = off). NOE: further on under 0.7× the volume of the last swing that way; NOR: over 1.3× the volume, no further (Veltrix's thresholds).">
              Volume swings, reversal <Num value={swingRows} min={0} max={500} w={46} onChange={setSwingRows} /> rows
            </label>
            <Check v={showPB} set={setShowPB} label="Pullback column" />
          </SetGroup>
          <SetGroup title="Rows pinned under the bars">
            <Check v={showStats} set={setShowStats} label="Show" />
            <Check v={hud} set={setHud} label="Details on hover" title="Floating read-out of the bar and price under the pointer" />
            <Check v={showTable} set={setShowTable} label="Text table" title="Show the latest bar as an accessible data table (bid × ask per price)" />
            <button className="ghost" onClick={() => setStatIds(FP_PINNED)}>
              Only volume and delta
            </button>
            <button className="ghost" title="Delta, max and min delta, delta %, volume, trades" onClick={() => setStatIds(FP_DELTA_TABLE)}>
              Delta table
            </button>
            <button className="ghost" onClick={() => setStatIds(FP_STATS_DEFAULT)}>
              Full set
            </button>
          </SetGroup>
          <div className="g" style={{ marginTop: 8 }}>
            {FP_STATS.map((d) => (
              <Check key={d.id} v={statIds.includes(d.id)} set={(on) => setStatIds(on ? FP_STATS.filter((x) => x.id === d.id || statIds.includes(x.id)).map((x) => x.id) : statIds.filter((x) => x !== d.id))} label={d.label} title={d.title} />
            ))}
          </div>
        </SettingsSheet>
      )}
      <div className="canvas-host" onWheel={onWheel} onMouseDown={onDown} onMouseMove={onMove} onMouseUp={() => onUp(true)} onMouseLeave={() => ((mouse.current = null), onUp(false), p.link && setCross(p.link, null), poke())} onDoubleClick={follow}>
        <canvas ref={canvas.ref} style={{ cursor: 'crosshair' }} role="img" aria-label="Footprint chart. Turn on the text table in the settings for a text version of the latest bar." />
        <div className="fp-rows" role="radiogroup" aria-label="Price rows joined together" onMouseMove={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
          {ROW_STEPS.map((n) => (
            <button key={n} role="radio" aria-checked={n === rowMult} className={n === rowMult ? 'on' : ''} title={`Rows of ${fmtPrice((effGroup / rowMult) * n * (s?.inst.tickSize ?? 0), s?.inst.tickSize ?? 1)} (${(effGroup / rowMult) * n} ticks)`} onClick={() => setRowMult(n)}>
              {n}×
            </button>
          ))}
        </div>
        {err && <div className="overlay-msg err">{err}</div>}
      </div>
      {showTable && s && eng.current && eng.current.bars.length > 0 && (() => {
        const b = eng.current.bars[eng.current.bars.length - 1];
        const tick = s.inst.tickSize;
        const rows = [...b.levels.entries()].sort((x, y) => y[0] - x[0]).map(([r, l]) => [fmtPrice(r * tick, tick), fq(l.bid) || '0', fq(l.ask) || '0', fq(l.ask - l.bid) || '0', String(l.bt + l.at)]);
        return (
          <DataTable
            caption={`Latest footprint bar from ${new Date(b.t0).toLocaleTimeString()}: open ${fmtPrice(b.o * tick, tick)}, high ${fmtPrice(b.h * tick, tick)}, low ${fmtPrice(b.l * tick, tick)}, close ${fmtPrice(b.c * tick, tick)}, volume ${fq(b.vol)}, delta ${fq(b.delta)}`}
            columns={['Price', 'Sold at bid', 'Bought at ask', 'Delta', 'Trades']}
            rows={rows}
          />
        );
      })()}
    </>
  );
}

export type { FPBar };

