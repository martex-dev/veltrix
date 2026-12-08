import { useEffect, useRef, useState } from 'react';
import type { PanelProps } from './registry';
import { useCanvas, useRaf, useSession, useSetting, useVersion } from '../hooks';
import { C, MONO, axisLabel, clear, hline, vline, fmtTimeTick } from '../canvas/draw';
import { cellFill, barColorCtx, COLOR_METHODS, type ColorBy } from '../canvas/fpColors';
import { bigTrades } from '../../engines/tape';
import { dynamicPoc, divergences, stopSpotter, imbalanceRejections, developingValueArea, DEFAULT_STOP_RULES } from '../../engines/deepIndicators';
import { deltaPocRow, isRenko, zoneTrigger, uaRevisit, FootprintEngine, diagonalImbalances, horizontalImbalances, stackedImbalances, unfinishedAuction, pocRow, valueArea, nakedPocs, flowSignals, type BarType, type FPBar } from '../../engines/footprint';
import { FP_STAT, FP_STATS, FP_STATS_DEFAULT, FpStatCache, auctionGaps, twoSided, volumeSwings } from '../../engines/fpStats';
import { fmtDuration, fmtPrice } from '../../core/format';
import { Badge, Check, Num, SymbolPicker, DataTable } from '../components/common';
import { setPanelSymbol, useSymbol } from '../../workspace/store';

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
const AXIS_W = 66;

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
  const [statIds, setStatIds] = useSetting<string[]>(st, update, 'statRows', FP_STATS_DEFAULT);
  const statCache = useRef(new FpStatCache());
  const [menu, setMenu] = useState(false);
  const [flexT, setFlexT] = useSetting(st, update, 'flexT', 0);
  const [flexR, setFlexR] = useSetting(st, update, 'flexR', 0);
  const [gapRun, setGapRun] = useSetting(st, update, 'gapRun', 0); // auction gaps: rows, 0 = off
  const [gapMax, setGapMax] = useSetting(st, update, 'gapMax', 0);
  const [dPct, setDPct] = useSetting(st, update, 'dPctMark', 0); // %, 0 = off
  const [twoThr, setTwoThr] = useSetting(st, update, 'twoThr', 0);
  const [swingRows, setSwingRows] = useSetting(st, update, 'swingRows', 0); // zig-zag reversal in rows, 0 = off
  const [showPB, setShowPB] = useSetting(st, update, 'pullback', true);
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
  const [showDpoc, setShowDpoc] = useSetting(st, update, 'dpoc', true);
  const [clusterMin, setClusterMin] = useSetting(st, update, 'cluster', 0);
  const [uaLines, setUaLines] = useSetting(st, update, 'uaLines', true);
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
  const eng = useRef<FootprintEngine | null>(null);
  const [effGroup, setEffGroup] = useState(1);
  const view = useRef({ barW: 92, rowH: 15, offset: 0, center: NaN, follow: true, drag: null as null | { x: number; y: number; off: number; center: number; mode: string } });
  const mouse = useRef<{ x: number; y: number } | null>(null);

  // re-render when the first price becomes known and when the backfill completes (auto grouping + rebuild)
  useVersion(() => (s ? (s.store.length > 0 ? 1 : 0) + (s.backfill.state === 'done' ? 2 : 0) : -1), 400);
  const priceKnown = !!s && s.store.length > 0;
  // (re)build engine on parameter change
  useEffect(() => {
    if (s && !s.store.length) return;
    if (!s) return;
    const tick = s.inst.tickSize;
    let g = group;
    if (!g) {
      // auto grouping: ≈ 0.01% of price per row
      const last = s.store.length ? s.store.price[s.store.idx(s.store.length - 1)] : s.book.ready ? s.book.mid() : 0;
      g = last ? Math.max(1, Math.round((last * 0.0001) / tick)) : 1;
      const nice = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000];
      g = nice.find((n) => n >= g) ?? g;
    }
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
  }, [s, barType, barVal, flexT, flexR, group, minSize, priceKnown, s?.backfill.state === 'done']);

  const canvas = useCanvas(() => poke());
  let lastV = -1;
  const poke = useRaf(
    () => draw(),
    () => {
      const v = eng.current?.version ?? 0;
      if (v !== lastV) {
        lastV = v;
        return true;
      }
      return false;
    },
    20,
  );

  function draw() {
    const ci = canvas.get();
    if (!ci) return;
    const { ctx, w, h } = ci;
    clear(ctx, w, h);
    const e = eng.current;
    if (!s || !e || !e.bars.length) {
      ctx.fillStyle = C.tx3;
      ctx.font = `12px Inter`;
      ctx.fillText(s?.backfill.state === 'running' ? `Backfilling trades… ${s.backfill.count.toLocaleString()}` : 'Waiting for trades…', 20, 30);
      return;
    }
    const V = view.current;
    const tick = s.inst.tickSize;
    const g = effGroup;
    const stats = statIds.map((id) => FP_STAT.get(id)).filter((x): x is NonNullable<typeof x> => !!x);
    const statsH = showStats && stats.length ? Math.min(stats.length * 13 + 6, h * 0.6) : 0;
    const timeH = 16;
    const plotW = w - AXIS_W;
    const plotH = h - statsH - timeH;
    const bars = e.bars;
    // Sierra pullback column sits after the developing bar (only when the chart follows the last bar)
    const pbW = showPB && Math.round(V.offset) === 0 && bars[bars.length - 1].pb ? Math.round(V.barW * 0.9) : 0;
    const nVis = Math.ceil((plotW - pbW) / V.barW) + 1;
    const lastIdx = bars.length - 1 - Math.round(V.offset);
    const firstIdx = Math.max(0, lastIdx - nVis + 1);
    const last = bars[bars.length - 1];
    if (V.follow) {
      V.offset = 0;
      if (!isFinite(V.center) || Math.abs(last.c - V.center) / g * V.rowH > plotH * 0.35) V.center = last.c;
    } else if (!isFinite(V.center)) V.center = last.c;
    const rowTop = V.center + ((plotH / 2) / V.rowH) * g;
    const Y = (pi: number) => ((rowTop - pi) / g) * V.rowH; // top edge of the row containing pi when pi is a row key
    const xOf = (i: number) => plotW - pbW - (lastIdx - i + 1) * V.barW;
    const rowH = V.rowH;
    const fs = Math.max(7, Math.min(12, rowH - 3));
    const showText = rowH >= 9;
    const imbOpts = { ratio: imbRatio, minVol: imbMin, zerosAsOnes: false, step: g };

    // global max for intensity scaling across visible bars
    let maxLv = 0,
      maxD = 0,
      maxT = 0,
      maxSide = 0;
    for (let i = firstIdx; i <= lastIdx && i < bars.length; i++)
      for (const l of bars[i].levels.values()) {
        maxLv = Math.max(maxLv, l.bid + l.ask);
        maxD = Math.max(maxD, Math.abs(l.ask - l.bid));
        maxT = Math.max(maxT, l.at + l.bt);
        maxSide = Math.max(maxSide, l.ask, l.bid);
      }
    const colorCx = { maxLv, maxD, maxT, maxSide, thr: colorThr };
    const needBar = colorBy === 'diagdiffrange' || colorBy === 'diffmaxdom';

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, plotW, plotH);
    ctx.clip();
    // horizontal grid on rows
    if (rowH >= 6) {
      const r0 = Math.floor(rowTop / g) * g;
      for (let r = r0, y = Y(r); y < plotH; r -= g, y += rowH) hline(ctx, y + rowH, 0, plotW, C.grid);
    }
    const zones: { x: number; side: 'buy' | 'sell'; from: number; to: number; bi: number }[] = [];
    for (let i = firstIdx; i <= lastIdx && i < bars.length; i++) {
      const b = bars[i];
      const x = xOf(i);
      const cw = 5; // candle width
      const tx = x + cw + 3;
      const tw = V.barW - cw - 6;
      vline(ctx, x + V.barW - 0.5, 0, plotH, C.grid2);
      // candle (wick + body)
      const up = b.c >= b.o;
      ctx.fillStyle = up ? C.buy : C.sell;
      const yh = Y(Math.floor(b.h / g) * g),
        yl = Y(Math.floor(b.l / g) * g) + rowH;
      ctx.fillRect(x + 2, yh, 1, yl - yh);
      const yo = Y(Math.floor(b.o / g) * g) + rowH / 2,
        yc = Y(Math.floor(b.c / g) * g) + rowH / 2;
      ctx.fillRect(x, Math.min(yo, yc) - 1, cw, Math.max(2, Math.abs(yc - yo) + 2));
      // value area band per bar
      const vols = new Map<number, number>();
      for (const [r, l] of b.levels) vols.set(r, l.bid + l.ask);
      const va = showVA ? valueArea(vols, 0.7, g) : null;
      const poc = pocRow(b.levels);
      const imbs = (diag ? diagonalImbalances : horizontalImbalances)(b, imbOpts);
      const imbSet = new Map(imbs.map((m) => [`${m.row}|${m.side}`, m]));
      const ua = unfinishedAuction(b, g);
      const dpoc = deltaPocRow(b);
      const barCx = needBar ? barColorCtx(b, g) : null;
      for (const [r, l] of b.levels) {
        const y = Y(r);
        if (y + rowH < 0 || y > plotH) continue;
        const tot = l.bid + l.ask;
        const d = l.ask - l.bid;
        // background
        if (mode === 'delta') {
          const a = maxD ? Math.min(1, Math.abs(d) / maxD) : 0;
          ctx.fillStyle = d >= 0 ? C.buyA(0.08 + a * 0.55) : C.sellA(0.08 + a * 0.55);
          ctx.fillRect(tx, y + 0.5, tw, rowH - 1);
        } else if (mode !== 'profile' && mode !== 'split') {
          const fill = cellFill(colorBy, l, r, b, g, colorCx, barCx);
          if (typeof fill === 'string') {
            ctx.fillStyle = fill;
            ctx.fillRect(tx, y + 0.5, tw, rowH - 1);
          } else if (fill) {
            // Sierra "Separate" methods: bid half (left) and ask half (right) coloured independently
            if (fill.bid) {
              ctx.fillStyle = fill.bid;
              ctx.fillRect(tx, y + 0.5, tw / 2, rowH - 1);
            }
            if (fill.ask) {
              ctx.fillStyle = fill.ask;
              ctx.fillRect(tx + tw / 2, y + 0.5, tw / 2, rowH - 1);
            }
          }
        } else if (mode === 'profile') {
          const a = maxLv ? tot / maxLv : 0;
          ctx.fillStyle = r === poc ? 'rgba(245,181,68,0.55)' : va && r <= va.vah && r >= va.val ? 'rgba(90,169,255,0.45)' : 'rgba(90,169,255,0.22)';
          ctx.fillRect(tx, y + 1, a * tw, rowH - 2);
        } else if (mode === 'split') {
          const half = tw / 2;
          ctx.fillStyle = C.sellA(0.6);
          const wb = maxLv ? (l.bid / maxLv) * half : 0;
          ctx.fillRect(tx + half - wb, y + 1, wb, rowH - 2);
          ctx.fillStyle = C.buyA(0.6);
          ctx.fillRect(tx + half, y + 1, maxLv ? (l.ask / maxLv) * half : 0, rowH - 2);
        }
        // POC outline
        // volume cluster (DeepCharts Vol Cluster): rows whose total volume reaches the threshold
        if (clusterMin > 0 && tot >= clusterMin) {
          ctx.fillStyle = 'rgba(143,123,255,0.85)';
          ctx.fillRect(tx - 3, y + 1, 2, rowH - 2);
        }
        if (showDpoc && r === dpoc && r !== poc) {
          ctx.strokeStyle = d >= 0 ? C.buy : C.sell;
          ctx.setLineDash([2, 2]);
          ctx.strokeRect(tx + 1.5, y + 1.5, tw - 3, rowH - 3);
          ctx.setLineDash([]);
        }
        if (r === poc) {
          ctx.strokeStyle = C.acc2;
          ctx.strokeRect(tx + 0.5, y + 0.5, tw - 1, rowH - 1);
        }
        if (!showText) continue;
        ctx.font = `${fs}px ${MONO}`;
        ctx.textBaseline = 'middle';
        const cy = y + rowH / 2;
        const bi = imbSet.get(`${r}|sell`),
          ai = imbSet.get(`${r}|buy`);
        if (mode === 'bidask') {
          ctx.textAlign = 'right';
          ctx.fillStyle = bi ? C.sell : C.tx2;
          if (bi) ctx.font = `bold ${fs}px ${MONO}`;
          ctx.fillText(fq(l.bid) || '0', tx + tw / 2 - 4, cy);
          ctx.font = `${fs}px ${MONO}`;
          ctx.fillStyle = '#3a4352';
          ctx.textAlign = 'center';
          ctx.fillText('×', tx + tw / 2, cy);
          ctx.textAlign = 'left';
          ctx.fillStyle = ai ? C.buy : C.tx2;
          if (ai) ctx.font = `bold ${fs}px ${MONO}`;
          ctx.fillText(fq(l.ask) || '0', tx + tw / 2 + 4, cy);
        } else if (mode === 'delta') {
          ctx.textAlign = 'center';
          ctx.fillStyle = d >= 0 ? '#c8ffe9' : '#ffd0d8';
          ctx.fillText((d > 0 ? '+' : '') + fq(d), tx + tw / 2, cy);
        } else if (mode === 'volume') {
          ctx.textAlign = 'center';
          ctx.fillStyle = C.tx;
          ctx.fillText(fq(tot), tx + tw / 2, cy);
        } else if (mode === 'trades') {
          ctx.textAlign = 'center';
          ctx.fillStyle = C.tx;
          ctx.fillText(`${l.bt} × ${l.at}`, tx + tw / 2, cy);
        } else if (mode === 'dompct') {
          const v = tot > 0 ? (l.ask >= l.bid ? l.ask : -l.bid) / tot : 0;
          ctx.textAlign = 'center';
          ctx.fillStyle = v >= 0 ? C.buy : C.sell;
          ctx.fillText((v * 100).toFixed(0) + '%', tx + tw / 2, cy);
        } else if (mode === 'diag') {
          // left: ask one row up − bid here; right: ask here − bid one row down (nothing to compare with = 0)
          const upL = b.levels.get(r + g),
            dnL = b.levels.get(r - g);
          const lv = upL ? upL.ask - l.bid : 0,
            rv = dnL ? l.ask - dnL.bid : 0;
          ctx.textAlign = 'right';
          ctx.fillStyle = lv >= 0 ? C.buy : C.sell;
          ctx.fillText(fq(lv) || '0', tx + tw / 2 - 4, cy);
          ctx.textAlign = 'left';
          ctx.fillStyle = rv >= 0 ? C.buy : C.sell;
          ctx.fillText(fq(rv) || '0', tx + tw / 2 + 4, cy);
        } else if (mode === 'split') {
          ctx.textAlign = 'right';
          ctx.fillStyle = bi ? '#fff' : C.tx2;
          ctx.fillText(fq(l.bid), tx + tw / 2 - 3, cy);
          ctx.textAlign = 'left';
          ctx.fillStyle = ai ? '#fff' : C.tx2;
          ctx.fillText(fq(l.ask), tx + tw / 2 + 3, cy);
        }
      }
      // imbalance markers (left/right edge ticks)
      for (const m of imbs) {
        const y = Y(m.row);
        ctx.fillStyle = m.side === 'buy' ? C.buy : C.sell;
        ctx.fillRect(m.side === 'buy' ? tx + tw - 2 : tx, y + 1, 2, rowH - 2);
      }
      // stacked imbalances → zones extended to the right
      for (const z of stackedImbalances(imbs, stackN, g)) zones.push({ x: tx, side: z.side, from: z.from, to: z.to + g - 1, bi: i });
      // DeepCharts auction gaps: one-sided runs of rows, extended until price comes back through them
      if (gapRun > 0)
        for (const z of auctionGaps(b, g, { minRun: gapRun, maxOpp: gapMax, minVol: 0 })) {
          const y0 = Y(z.to),
            y1 = Y(z.from) + rowH;
          const hit = zoneTrigger(bars, i, z.side, z.from, z.to + g - 1, true);
          const xe = hit < 0 ? plotW : xOf(hit) + V.barW / 2;
          ctx.fillStyle = z.side === 'buy' ? C.buyA(hit < 0 ? 0.13 : 0.04) : C.sellA(hit < 0 ? 0.13 : 0.04);
          ctx.fillRect(tx + tw, y0, Math.max(0, xe - tx - tw), y1 - y0);
          ctx.strokeStyle = z.side === 'buy' ? C.buy : C.sell;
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
          ctx.font = `bold 9px ${MONO}`;
          ctx.textAlign = 'center';
          ctx.fillStyle = ratio >= 0 ? C.buy : C.sell;
          ctx.fillText(marks.join(' '), tx + tw / 2, Y(Math.floor(b.h / g) * g) - 16);
        }
      }
      // unfinished auctions
      if (ua.high || ua.low) {
        ctx.fillStyle = C.acc2;
        ctx.font = `bold 9px ${MONO}`;
        ctx.textAlign = 'center';
        if (ua.high) ctx.fillText('UA', tx + tw / 2, Y(Math.floor(b.h / g) * g) - 5);
        if (ua.low) ctx.fillText('UA', tx + tw / 2, Y(Math.floor(b.l / g) * g) + rowH + 6);
        // extension lines until price trades beyond the unfinished extreme (DeepCharts)
        if (uaLines)
          for (const which of ['high', 'low'] as const) {
            if (!(which === 'high' ? ua.high : ua.low)) continue;
            const rv = uaRevisit(bars, i, which);
            const xe = rv < 0 ? plotW : xOf(rv);
            const yy = Y(Math.floor((which === 'high' ? b.h : b.l) / g) * g) + (which === 'high' ? 0 : rowH);
            hline(ctx, yy, tx + tw, xe, 'rgba(245,181,68,0.55)', [1, 2]);
          }
      }
      // heuristic signals
      if (showSignals && b.closed) {
        for (const sg of flowSignals(b, { group: g, absorbMult: 3, exhaustMax: 0, closeFrac: 0.3 })) {
          const y = Y(sg.row) + rowH / 2;
          ctx.font = `bold 9px ${MONO}`;
          ctx.textAlign = 'right';
          ctx.fillStyle = sg.kind === 'absorption' ? C.acc : sg.kind === 'exhaustion' ? C.acc2 : C.vio;
          ctx.fillText(sg.kind === 'absorption' ? 'ABS' : sg.kind === 'exhaustion' ? 'EXH' : 'ΔDIV', x + V.barW - 3, sg.kind === 'delta-divergence' ? 9 : y);
        }
      }
    }
    // zones
    // Imbalance-tracker zones: FRESH (solid) until a later bar trades through them, then TRIGGERED (dashed, stops there)
    for (const z of zones) {
      const y0 = Y(Math.floor(z.to / g) * g),
        y1 = Y(z.from) + rowH;
      const trig = zoneTrigger(bars, z.bi, z.side, z.from, z.to);
      const xe = trig < 0 ? plotW : xOf(trig) + V.barW;
      ctx.fillStyle = z.side === 'buy' ? C.buyA(trig < 0 ? 0.09 : 0.03) : C.sellA(trig < 0 ? 0.09 : 0.03);
      ctx.fillRect(z.x, y0, xe - z.x, y1 - y0);
      ctx.strokeStyle = z.side === 'buy' ? C.buyA(trig < 0 ? 0.6 : 0.3) : C.sellA(trig < 0 ? 0.6 : 0.3);
      ctx.setLineDash(trig < 0 ? [] : [3, 3]);
      ctx.strokeRect(z.x + 0.5, y0 + 0.5, xe - z.x, y1 - y0 - 1);
      ctx.setLineDash([]);
    }
    // naked POCs
    if (showNaked) {
      for (const n of nakedPocs(bars)) {
        if (n.barIndex > lastIdx) continue;
        const x = Math.max(0, xOf(n.barIndex) + V.barW / 2);
        const y = Y(n.row) + rowH / 2;
        if (y < 0 || y > plotH) continue;
        hline(ctx, y, x, plotW, 'rgba(245,181,68,0.65)', [3, 3]);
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
        ['poc', 'rgba(245,181,68,0.95)', []],
        ['vah', 'rgba(90,169,255,0.8)', [4, 2]],
        ['val', 'rgba(90,169,255,0.8)', [4, 2]],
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
      ctx.font = `bold 9px ${MONO}`;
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
      ctx.font = `bold 9px ${MONO}`;
      ctx.textAlign = 'center';
      for (const d of divergences(bars, Math.max(1, zzRows) * g, 'any')) {
        if (d.i < firstIdx || d.i > lastIdx) continue;
        const b = bars[d.i];
        const up = d.side === 'bearish';
        const y1 = up ? Y(Math.floor(b.h / g) * g) : Y(Math.floor(b.l / g) * g) + rowH;
        const y0 = up ? Y(Math.floor(d.ref.pi / g) * g) : Y(Math.floor(d.ref.pi / g) * g) + rowH;
        ctx.strokeStyle = 'rgba(143,123,255,0.9)';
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
    if (fpBig && s.store.length) {
      const tiers = fpBigTiers.split(/[,\s]+/).map(Number).filter((x) => x > 0);
      const fb = bars[firstIdx],
        lb = bars[Math.min(lastIdx, bars.length - 1)];
      if (fb && lb) {
        let bi = firstIdx;
        for (const b of bigTrades(s.store, fb.t0, lb.t1 + 1, 250, tiers)) {
          while (bi < lastIdx && bi + 1 < bars.length && bars[bi + 1].t0 <= b.t) bi++;
          const bar = bars[bi];
          const fx = bar.t1 > bar.t0 ? Math.min(1, Math.max(0, (b.t - bar.t0) / (bar.t1 - bar.t0))) : 0.5;
          const x = xOf(bi) + 8 + fx * (V.barW - 12);
          const y = Y(Math.floor(Math.round(b.price / tick) / g) * g) + rowH / 2;
          const r = 3 + (b.tier / Math.max(1, tiers.length - 1)) * 8;
          ctx.fillStyle = b.side > 0 ? C.buyA(0.35) : C.sellA(0.35);
          ctx.strokeStyle = b.side > 0 ? C.buy : C.sell;
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }
    }
    // pullback column (Sierra Chart): bid x ask since the developing bar's latest new high / low
    if (pbW && last.pb) {
      const x0 = plotW - pbW;
      ctx.fillStyle = 'rgba(255,255,255,0.025)';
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

    // stats rows (Sierra "Numbers Bars Calculated Values")
    if (showStats) {
      const sy = plotH + timeH;
      ctx.fillStyle = C.bg2;
      ctx.fillRect(0, sy, plotW, statsH);
      ctx.font = `9.5px ${MONO}`;
      ctx.textBaseline = 'middle';
      const shown: number[] = [];
      for (let i = firstIdx; i <= lastIdx && i < bars.length; i++) shown.push(i);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, sy, w, statsH);
      ctx.clip();
      ctx.fillStyle = C.axisBg;
      ctx.fillRect(plotW, sy, AXIS_W, statsH);
      stats.forEach((d, k) => {
        const y = sy + 4 + k * 13 + 6;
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
            const a = Math.abs(v) / top;
            ctx.fillStyle = !d.signed ? `rgba(90,169,255,${0.1 + a * 0.4})` : v >= 0 ? C.buyA(0.1 + a * 0.5) : C.sellA(0.1 + a * 0.5);
            ctx.fillRect(x + 1, y - 6, V.barW - 2, 12);
          }
          ctx.fillStyle = d.signed ? (v >= 0 ? C.buy : C.sell) : C.tx2;
          ctx.fillText(d.fmt === 'pct' ? (v * 100).toFixed(1) + '%' : d.fmt === 'int' ? String(v) : d.fmt === 'price' ? fmtPrice(v * tick, tick) : d.fmt === 'ms' ? fmtDuration(v) : fq(v) || '0', x + V.barW / 2, y);
        });
        ctx.fillStyle = C.tx3;
        ctx.textAlign = 'left';
        ctx.fillText(d.label, plotW + 5, y);
      });
      ctx.restore();
    }
    // time labels
    ctx.fillStyle = C.axisBg;
    ctx.fillRect(0, plotH, plotW, timeH);
    ctx.font = `9.5px ${MONO}`;
    ctx.fillStyle = C.tx3;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const every = Math.max(1, Math.ceil(80 / V.barW));
    for (let i = firstIdx; i <= lastIdx && i < bars.length; i++) if ((bars.length - 1 - i) % every === 0) ctx.fillText(fmtTimeTick(bars[i].t0, barType === 'time' && barVal >= 86400e3 ? 86400e3 : 1e3), xOf(i) + V.barW / 2, plotH + timeH / 2);
    // price axis
    ctx.fillStyle = C.axisBg;
    ctx.fillRect(plotW, 0, AXIS_W, plotH + timeH);
    vline(ctx, plotW, 0, h, C.line);
    ctx.font = `10px ${MONO}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const labelEvery = Math.max(1, Math.ceil(16 / rowH));
    for (let r = Math.floor(rowTop / g) * g, k = 0, y = Y(r); y < plotH; r -= g, y += rowH, k++) {
      if (Math.round(r / g) % labelEvery !== 0) continue;
      ctx.fillStyle = C.tx3;
      ctx.fillText(fmtPrice(r * tick, tick), plotW + 5, y + rowH / 2);
    }
    axisLabel(ctx, plotW + 1, Y(Math.floor(last.c / g) * g) + rowH / 2, fmtPrice(last.c * tick, tick), C.acc, '#000', AXIS_W - 2);
    // crosshair
    const m = mouse.current;
    if (m && m.x < plotW && m.y < plotH) {
      hline(ctx, m.y, 0, plotW, 'rgba(255,255,255,0.3)', [3, 3]);
      const r = Math.floor((rowTop - (m.y / rowH) * g) / g) * g + g;
      axisLabel(ctx, plotW + 1, m.y, fmtPrice(r * tick, tick), '#3a4556', '#fff', AXIS_W - 2);
    }
  }

  const onWheel = (e: React.WheelEvent) => {
    const V = view.current;
    if (e.ctrlKey || e.shiftKey || e.nativeEvent.offsetX > (canvas.get()?.w ?? 0) - AXIS_W) V.rowH = Math.max(3, Math.min(30, V.rowH * (e.deltaY > 0 ? 0.9 : 1.1)));
    else V.barW = Math.max(14, Math.min(260, V.barW * (e.deltaY > 0 ? 0.9 : 1.1)));
    poke();
  };
  const onDown = (e: React.MouseEvent) => {
    const V = view.current;
    V.drag = { x: e.clientX, y: e.clientY, off: V.offset, center: V.center, mode: e.nativeEvent.offsetX > (canvas.get()?.w ?? 0) - AXIS_W ? 'price' : 'pan' };
  };
  const onMove = (e: React.MouseEvent) => {
    mouse.current = { x: e.nativeEvent.offsetX, y: e.nativeEvent.offsetY };
    const V = view.current;
    if (V.drag) {
      const dx = e.clientX - V.drag.x,
        dy = e.clientY - V.drag.y;
      if (V.drag.mode === 'price') V.rowH = Math.max(3, Math.min(30, V.rowH * Math.exp(-dy / 200)));
      else {
        if (Math.abs(dx) + Math.abs(dy) > 3) V.follow = false;
        V.offset = Math.max(0, V.drag.off + dx / V.barW);
        V.center = V.drag.center + (dy / V.rowH) * effGroup;
      }
    }
    poke();
  };

  const presets: Record<BarType, number[]> = { time: [15e3, 60e3, 300e3, 900e3, 3600e3], tick: [100, 250, 500, 1000, 2500], volume: [10, 50, 100, 500, 1000], range: [10, 25, 50, 100, 250], rangemet: [10, 25, 50, 100, 250], renko: [10, 25, 50, 100], flexrenko: [10, 25, 50, 100], alignedrenko: [10, 25, 50, 100], pricechange: [50, 100, 250, 500, 1000], delta: [10, 25, 50, 100, 250], reversal: [10, 25, 50, 100] };
  const valLabel = (v: number) => (barType === 'time' ? (v >= 3600e3 ? v / 3600e3 + 'h' : v >= 60e3 ? v / 60e3 + 'm' : v / 1e3 + 's') : String(v));
  return (
    <>
      <div className="ptools">
        <SymbolPicker value={symbol} onChange={(id) => setPanelSymbol(p, id)} />
        <Badge kind={s?.kind === 'replay' ? 'replay' : 'live'} />
        {s?.backfill.state === 'done' && <Badge kind="historical" title={`${s.backfill.count.toLocaleString()} trades backfilled via REST`} />}
        <span className="sep" />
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
        <select value={barVal} onChange={(e) => setBarVal(+e.target.value)}>
          {[...new Set([...presets[barType], barVal])].sort((a, b) => a - b).map((v) => (
            <option key={v} value={v}>
              {valLabel(v)}
            </option>
          ))}
        </select>
        <Num value={barVal} min={1} w={64} title={barType === 'time' ? 'Bar length in milliseconds' : 'Bar size'} onChange={(v) => setBarVal(Math.max(barType === 'time' ? 1000 : 1e-6, v))} />
        {barType === 'flexrenko' && (
          <label title="Trend offset and reversal offset in ticks, below the bar size: how far a new brick opens inside the previous one. 0 and 0 is classic Renko.">
            offsets <Num value={flexT} min={0} w={44} onChange={setFlexT} /> <Num value={flexR} min={0} w={44} onChange={setFlexR} />
          </label>
        )}
        <label title="Ticks per row (0 = auto)">
          rows×tick <Num value={group} min={0} w={52} onChange={setGroup} />
        </label>
        <span className="dim mono">{effGroup}t={fmtPrice(effGroup * (s?.inst.tickSize ?? 0), s?.inst.tickSize ?? 1)}</span>
        <span className="sep" />
        <select value={mode} onChange={(e) => setMode(e.target.value as Mode)} title="Display mode">
          <option value="bidask">Bid × Ask</option>
          <option value="delta">Delta</option>
          <option value="volume">Volume</option>
          <option value="trades">Trades (bid × ask)</option>
          <option value="diag">Diagonal difference</option>
          <option value="dompct">Dominant side %</option>
          <option value="split">Split profile</option>
          <option value="profile">Profile</option>
        </select>
        {mode !== 'delta' && mode !== 'profile' && mode !== 'split' && (
          <select value={colorBy} onChange={(e) => setColorBy(e.target.value as ColorBy)} title="Cell background colouring method (Sierra Chart Numbers Bars names; formulas are Veltrix interpretations)">
            {COLOR_METHODS.map((m) => (
              <option key={m.id} value={m.id}>
                bg: {m.label}
              </option>
            ))}
          </select>
        )}
        {mode !== 'delta' && mode !== 'profile' && mode !== 'split' && COLOR_METHODS.find((m) => m.id === colorBy)?.actual && (
          <label title="Threshold for the 'actual' colouring methods: full colour at this value (0 = auto: largest visible value)">
            thr <Num value={colorThr} step={0.5} min={0} w={48} onChange={setColorThr} />
          </label>
        )}
        <label title="Imbalance ratio">
          imb <Num value={imbRatio} step={0.5} min={1} w={44} onChange={setImbRatio} />×
        </label>
        <label title="Minimum dominant volume for an imbalance">
          min <Num value={imbMin} step={0.1} min={0} w={50} onChange={setImbMin} />
        </label>
        <Check v={diag} set={setDiag} label="diag" title="Diagonal (ask[p] vs bid[p−1]) vs horizontal comparison" />
        <label title="Stacked imbalance count">
          stack <Num value={stackN} min={2} max={10} w={40} onChange={setStackN} />
        </label>
        <label title="Trade-size filter (min)">
          size≥ <Num value={minSize} step={0.01} min={0} w={50} onChange={setMinSize} />
        </label>
        <Check v={showVA} set={setShowVA} label="VA" />
        <Check v={showNaked} set={setShowNaked} label="nPOC" title="Naked POC lines" />
        <Check v={showSignals} set={setShowSignals} label="signals" title="ABS absorption / EXH exhaustion / ΔDIV delta divergence — HEURISTICS" />
        <Check v={showStats} set={setShowStats} label="stats" />
        <button className={menu ? 'on' : 'ghost'} aria-expanded={menu} onClick={() => setMenu(!menu)} title="Choose the statistics rows and extra markers">
          rows &amp; markers…
        </button>
        <Check v={showPB} set={setShowPB} label="pullback" />
        <Check v={showTable} set={setShowTable} label="table" title="Show the latest bar as an accessible data table (bid × ask per price)" />
        <Check v={fpBig} set={setFpBig} label="big" title="MotiveWave Big Trades inside the bars (merged within 250 ms, circles by size tier)" />
        {fpBig && <input value={fpBigTiers} onChange={(e) => setFpBigTiers(e.target.value)} style={{ width: 90 }} title="size tiers (base units, ascending)" />}
        <Check v={showDpoc} set={setShowDpoc} label="ΔPOC" title="Delta POC: row with the largest |ask − bid| (dashed)" />
        <Check v={uaLines} set={setUaLines} label="UA lines" title="Extend unfinished-auction highs/lows until price trades beyond them" />
        <Check v={devVA} set={setDevVA} label="devVA" title="Developing POC (amber) and value area (blue) since the UTC day start, as of each bar (Sierra VbP 'Calculate Developing POC and Value Area')" />
        <label title="Dynamic POC: POC of the last N bars with ±0.10/0.25/0.50% envelopes (0 = off)">
          dPOC <Num value={dynN} min={0} max={500} w={42} onChange={setDynN} />
        </label>
        <Check v={showStops} set={setShowStops} label="stops" title="Stop Spotter (HEURISTIC): every enabled rule must pass and the bar body must agree with delta; 0 disables a rule" />
        {showStops && (
          <span className="row" style={{ gap: 3 }} title="Stop Spotter rules — 0 = rule off">
            <label title="|delta| ÷ volume ≥ (%)">
              Δ% <Num value={Math.round((stopRules.deltaPct ?? 0) * 100)} min={0} max={100} w={36} onChange={(v) => setRule('deltaPct', v / 100)} />
            </label>
            <label title="bar volume ≥">
              vol <Num value={stopRules.minVolume ?? 0} step={1} min={0} w={44} onChange={(v) => setRule('minVolume', v)} />
            </label>
            <label title="volume ≥ × previous bar">
              ×prev <Num value={stopRules.volIncrease ?? 0} step={0.5} min={0} w={36} onChange={(v) => setRule('volIncrease', v)} />
            </label>
            <label title="|close − open| ≥ ticks">
              body <Num value={stopRules.bodyTicks ?? 0} min={0} w={36} onChange={(v) => setRule('bodyTicks', v)} />
            </label>
            <label title="≥ consecutive diagonal imbalances on the delta side (uses the imb ratio)">
              imbs <Num value={stopRules.consecImb ?? 0} min={0} w={32} onChange={(v) => setRule('consecImb', v)} />
            </label>
          </span>
        )}
        <Check v={showRej} set={setShowRej} label="rejector" title="Imbalance Rejector (HEURISTIC): diagonal imbalance against the move within 1 row of a 10-bar extreme" />
        <Check v={showDiv} set={setShowDiv} label="div" title="Divergence Detector (HEURISTIC): price breaks the previous zig-zag swing while volume (V) and/or delta (Δ) of the breaking bar is weaker than the swing bar's" />
        {showDiv && (
          <label title="zig-zag reversal, in footprint rows">
            zz <Num value={zzRows} min={1} max={200} w={38} onChange={setZzRows} />r
          </label>
        )}
        <label title="Volume cluster: mark rows with total volume ≥ (0 = off)">
          cluster≥ <Num value={clusterMin} step={0.5} min={0} w={50} onChange={setClusterMin} />
        </label>
        <span className="grow" />
        <button className={view.current.follow ? 'on' : ''} onClick={() => ((view.current.follow = true), (view.current.center = NaN), poke())}>
          ⟳ follow
        </button>
      </div>
      {menu && (
        <div className="ptools" style={{ maxHeight: '45%', overflow: 'auto', alignItems: 'flex-start' }}>
          <label title="DeepCharts Auction Gap Tracker: at least this many adjacent rows of a bar traded on one side only (0 = off)">
            auction gap ≥ <Num value={gapRun} min={0} max={50} w={40} onChange={setGapRun} /> rows
          </label>
          {gapRun > 0 && (
            <label title="Volume still allowed on the empty side">
              other side ≤ <Num value={gapMax} min={0} step={0.01} w={50} onChange={setGapMax} />
            </label>
          )}
          <label title="DeepCharts Delta % highlight: mark bars whose |delta| ÷ volume reaches this percentage (0 = off)">
            mark delta ≥ <Num value={dPct} min={0} max={100} w={40} onChange={setDPct} /> %
          </label>
          <label title="DeepCharts Deep Delta marker: mark bars whose highest AND lowest delta both reached this size (0 = off)">
            two-sided delta ≥ <Num value={twoThr} min={0} w={50} onChange={setTwoThr} />
          </label>
          <label title="DeepCharts Volume Swing: zig-zag with the volume, delta, volume per tick and length of each swing; reversal in rows (0 = off). NOE: further on under 0.7× the volume of the last swing that way; NOR: over 1.3× the volume, no further (Veltrix's thresholds).">
            volume swings, reversal <Num value={swingRows} min={0} max={500} w={46} onChange={setSwingRows} /> rows
          </label>
          <span className="sep" />
          <button className="ghost" onClick={() => setStatIds(FP_STATS_DEFAULT)}>
            default rows
          </button>
          {FP_STATS.map((d) => (
            <Check key={d.id} v={statIds.includes(d.id)} set={(on) => setStatIds(on ? FP_STATS.filter((x) => x.id === d.id || statIds.includes(x.id)).map((x) => x.id) : statIds.filter((x) => x !== d.id))} label={d.label} title={d.title} />
          ))}
        </div>
      )}
      <div className="canvas-host" onWheel={onWheel} onMouseDown={onDown} onMouseMove={onMove} onMouseUp={() => (view.current.drag = null)} onMouseLeave={() => ((mouse.current = null), (view.current.drag = null), poke())} onDoubleClick={() => ((view.current.follow = true), (view.current.center = NaN), poke())}>
        <canvas ref={canvas.ref} style={{ cursor: 'crosshair' }} role="img" aria-label="Footprint chart — enable 'table' for a text version of the latest bar" />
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

