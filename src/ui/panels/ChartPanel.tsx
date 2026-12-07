import { useEffect, useMemo, useRef, useState } from 'react';
import type { PanelProps } from './registry';
import { useCanvas, useLinkedCrosshair, useRaf, useSetting, useVersion } from '../hooks';
import { C, MONO, SANS, SERIES_COLORS, axisLabel, clear, fmtTimeTick, hline, timeTicks, vline } from '../canvas/draw';
import { padRange, panRange, priceScale, priceTicks, zoomRange } from '../canvas/priceScale';
import { barAt, indexOfTime, mergeBars, timeOfIndex } from '../../engines/timeIndex';
import { STUDIES, heikinAshi } from '../../engines/indicators';
import { pointFigure, kagi, lineBreak, type PFColumn, type KagiLine } from '../../engines/altCharts';
import { bigTrades } from '../../engines/tape';
import { useSession } from '../hooks';
import { vwapSeries } from '../../engines/profile';
import { compile, validate } from '../../engines/formula';
import { INTERVALS, INTERVAL_MS, klinesHistory, parseId, PERP_MARKET_WS } from '../../data/binance';
import { klineSymbol } from '../../data/instruments';
import { ReconnectingWS } from '../../data/ws';
import { provenance } from '../../data/provenance';
import type { Candle } from '../../core/types';
import { fmtPrice, fmtPx, fmtSize, fmtDateTime } from '../../core/format';
import { askText } from '../components/askText';
import { Badge, Check, DataTable, SymbolPicker } from '../components/common';
import { setPanelSymbol, useSymbol, useWS } from '../../workspace/store';
import { useAlerts } from '../../alerts/alerts';
import type { AlertLine } from '../../alerts/rules';
import { isGuestWindow } from '../../core/shared';

interface StudyInst {
  id: string;
  sid: string; // study id or 'vfl'
  params: Record<string, number>;
  formula?: string;
  pane?: 'overlay' | 'sub';
  name?: string;
}
type Drawing = { /** instrument it was drawn on (older drawings: any) */ sym?: string; kind: 'hline' | 'trend' | 'rect' | 'fib' | 'fibext' | 'channel' | 'gann' | 'note' | 'avwap'; t1: number; p1: number; t2?: number; p2?: number; color?: string; text?: string; /** ids of line-cross alerts attached to this drawing (comma-separated: channels have two) */ alertId?: string; /** channel: edge offsets (price) frozen when its alert was created */ edge?: { up: number; dn: number } };
type ChartType = 'candles' | 'ohlc' | 'line' | 'area' | 'heikin' | 'renko' | 'pnf' | 'kagi' | 'linebreak';
const PRICE_ONLY: ChartType[] = ['renko', 'pnf', 'kagi', 'linebreak'];

const AXIS_W = 70;

export default function ChartPanel({ p, update }: PanelProps) {
  const chosen = useSymbol(p);
  const ks = klineSymbol(chosen);
  const symbol = ks.id;
  const st = p.settings;
  const [interval, setIntervalV] = useSetting(st, update, 'interval', '5m');
  const [ctype, setCtype] = useSetting<ChartType>(st, update, 'ctype', 'candles');
  const [studies, setStudies] = useSetting<StudyInst[]>(st, update, 'studies', [
    { id: 'a', sid: 'ema', params: { n: 21 } },
    { id: 'b', sid: 'vwap', params: { k: 2 } },
    { id: 'c', sid: 'cvd', params: {} },
  ]);
  const [drawings, setDrawings] = useSetting<Drawing[]>(st, update, 'drawings', []);
  const [log, setLog] = useSetting(st, update, 'log', false);
  const [showVol, setShowVol] = useSetting(st, update, 'vol', true);
  const [renkoPct, setRenkoPct] = useSetting(st, update, 'renkoPct', 0.25);
  const [pfRev, setPfRev] = useSetting(st, update, 'pfRev', 3);
  const [showTable, setShowTable] = useSetting(st, update, 'table', false);
  useVersion(() => (showTable ? Math.floor(Date.now() / 2000) : 0), 2000);
  // MotiveWave Big Trades on the candle chart (from the instrument's live + backfilled trades)
  const [bigOn, setBigOn] = useSetting(st, update, 'bigOn', false);
  const [bigTiers, setBigTiers] = useSetting(st, update, 'bigTiers', '5, 10, 25, 50, 100');
  const { s: tradeSes } = useSession(bigOn ? chosen : null);
  const [lbN, setLbN] = useSetting(st, update, 'lbN', 3);
  const [tool, setTool] = useState<'none' | Drawing['kind']>('none');
  // drawing editing: selected index; geometry of the last frame for hit-testing
  const [sel, setSel] = useState<number | null>(null);
  const geo = useRef<{ X: (i: number) => number; Y: (p: number) => number; idxOfT: (t: number) => number; plotW: number; mainH: number } | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [vfl, setVfl] = useState('ema(close, 9) - ema(close, 21)');
  const [vflErr, setVflErr] = useState<string | null>(null);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [err, setErr] = useState('');
  const data = useRef<Candle[]>([]);
  const ver = useRef(0);
  const view = useRef({ barW: 7, offset: 0, follow: true, yAuto: true, yLo: 0, yHi: 1, drag: null as any, pending: null as Drawing | null, move: null as null | { idx: number; t: number; p: number; orig: Drawing; draft: Drawing; part: 'all' | 'p1' | 'p2' } });
  const mouse = useRef<{ x: number; y: number } | null>(null);
  const linkG = p.link;
  const setCross = useWS((x) => x.setCrosshair);

  // load history + live kline stream
  useEffect(() => {
    let alive = true;
    setErr('');
    data.current = [];
    ver.current++; // the previous instrument's candles must not stay on screen
    setCandles([]);
    setSel(null);
    const { v, symbol: sym } = parseId(symbol);
    const key = `${symbol}:kline:${interval}`;
    provenance.register({ key, source: 'REST klines + WS kline stream', exchange: v === 'spot' ? 'Binance Spot' : 'Binance USD-M', instrument: sym, dataType: `OHLCV ${interval} (+ taker-buy volume)`, kind: 'live', tsPrecision: 'ms', updateFrequency: 'live (≈250 ms)', coverage: 'history via REST (up to 3000 bars here)', limitations: ['bar delta/CVD uses exchange-reported taker-buy volume per bar'] });
    const ivl = INTERVAL_MS[interval] ?? 60_000;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const loadAll = () =>
      klinesHistory(symbol, interval, interval === '1m' ? 3000 : 2000)
        .then((c) => {
          if (!alive) return;
          data.current = c;
          ver.current++;
          setErr('');
          setCandles(c);
        })
        .catch((e) => {
          if (!alive) return;
          setErr(`${e.message ?? e} (retrying)`);
          retry = setTimeout(loadAll, 15_000);
        });
    loadAll();
    // after a lost connection or a sleeping computer, fetch the bars that were missed
    let filling = false;
    const fillGap = () => {
      const arr = data.current;
      if (!arr.length || filling) return;
      filling = true;
      const missing = Math.ceil((Date.now() - arr[arr.length - 1].t) / ivl) + 2;
      klinesHistory(symbol, interval, Math.min(3000, missing))
        .then((c) => {
          if (!alive) return;
          const before = data.current.length;
          data.current = mergeBars(data.current, c);
          if (!view.current.follow) view.current.offset += data.current.length - before;
          ver.current++;
        })
        .catch(() => {}) // tried again with the next gap or reconnect
        .finally(() => (filling = false));
    };
    let opened = false;
    const base = v === 'spot' ? 'wss://stream.binance.com:9443/ws/' : `${PERP_MARKET_WS}/ws/`;
    const ws = new ReconnectingWS({
      urls: [`${base}${sym.toLowerCase()}@kline_${interval}`],
      onOpen: () => {
        if (opened) fillGap();
        opened = true;
      },
      onMessage: (m, recv) => {
        const k = m.k;
        if (!k) return;
        provenance.tick(key, recv);
        const c: Candle = { t: k.t, o: +k.o, h: +k.h, l: +k.l, c: +k.c, v: +k.v, vb: +k.V, trades: k.n, tc: k.T };
        const arr = data.current;
        if (!arr.length) return;
        const last = arr[arr.length - 1];
        if (last.t === c.t) arr[arr.length - 1] = c;
        else if (c.t > last.t + ivl * 1.5) return fillGap();
        else if (c.t > last.t) {
          arr.push(c);
          if (!view.current.follow) view.current.offset++; // a chart panned into the past stays where it is
        }
        ver.current++;
      },
    });
    ws.connect();
    return () => {
      alive = false;
      clearTimeout(retry);
      ws.close();
    };
  }, [symbol, interval]);

  // derived series (chart type transform + studies) — recomputed when data version changes
  const derived = useRef<{ v: number; bars: Candle[]; out: { inst: StudyInst; pane: 'overlay' | 'sub'; series: Record<string, number[]>; name: string }[] }>({ v: -1, bars: [], out: [] });
  const studiesKey = JSON.stringify(studies) + ctype + renkoPct + pfRev + lbN;
  const lastKey = useRef('');
  function compute() {
    if (derived.current.v === ver.current && lastKey.current === studiesKey) return derived.current;
    lastKey.current = studiesKey;
    let bars = data.current;
    if (ctype === 'heikin' && bars.length) {
      const ha = heikinAshi(bars.map((b) => b.o), bars.map((b) => b.h), bars.map((b) => b.l), bars.map((b) => b.c));
      bars = bars.map((b, i) => ({ ...b, o: ha.o[i], h: ha.h[i], l: ha.l[i], c: ha.c[i] }));
    } else if (ctype === 'renko' && bars.length) bars = renko(bars, renkoPct / 100);
    else if (ctype === 'pnf' && bars.length) bars = pointFigure(bars, niceBox(bars[0].c * (renkoPct / 100)), pfRev);
    else if (ctype === 'kagi' && bars.length) bars = kagi(bars, bars[0].c * (renkoPct / 100));
    else if (ctype === 'linebreak' && bars.length) bars = lineBreak(bars, Math.max(1, lbN));
    const d = { o: bars.map((b) => b.o), h: bars.map((b) => b.h), l: bars.map((b) => b.l), c: bars.map((b) => b.c), v: bars.map((b) => b.v), vb: bars.map((b) => b.vb ?? NaN), t: bars.map((b) => b.t) };
    const out = studies.map((inst) => {
      if (inst.sid === 'vfl') {
        try {
          return { inst, pane: inst.pane ?? 'sub', series: { [inst.name ?? 'vfl']: compile(inst.formula!)(d) }, name: inst.name ?? inst.formula! };
        } catch (e: any) {
          return { inst, pane: 'sub' as const, series: {}, name: 'error: ' + e.message };
        }
      }
      const def = STUDIES.find((s) => s.id === inst.sid);
      if (!def) return { inst, pane: 'sub' as const, series: {}, name: inst.sid };
      const params = { ...Object.fromEntries(def.params.map((q) => [q.key, q.def])), ...inst.params };
      return { inst, pane: def.pane, series: def.calc(d, params), name: `${def.name}${def.params.length ? ' (' + def.params.map((q) => params[q.key]).join(',') + ')' : ''}` };
    });
    derived.current = { v: ver.current, bars, out };
    return derived.current;
  }

  const canvas = useCanvas(() => poke());
  let lastV = -1;
  const poke = useRaf(
    () => draw(),
    () => {
      if (ver.current !== lastV) {
        lastV = ver.current;
        return true;
      }
      return false;
    },
    20,
  );
  useLinkedCrosshair(linkG, p.id, poke);
  useEffect(() => poke(), [studiesKey, log, showVol, drawings, candles, poke, sel]);

  function draw() {
    const ci = canvas.get();
    if (!ci) return;
    const { ctx, w, h } = ci;
    clear(ctx, w, h);
    const { bars, out } = compute();
    if (!bars.length) return;
    const V = view.current;
    const subs = out.filter((o) => o.pane === 'sub');
    const timeH = 18;
    const subH = subs.length ? Math.min(110, (h - timeH) * 0.18) : 0;
    const mainH = h - timeH - subs.length * subH;
    const plotW = w - AXIS_W;
    const n = bars.length;
    const nVis = Math.floor(plotW / V.barW);
    if (V.follow) V.offset = -3;
    // another interval or chart type may have far fewer bars than the one that was panned
    V.offset = Math.max(-50, Math.min(n - 2, V.offset));
    const lastIdx = Math.max(0, Math.min(n - 1, Math.round(n - 1 - V.offset)));
    const firstIdx = Math.max(0, lastIdx - nVis + 1);
    const X = (i: number) => plotW - (n - 1 - V.offset - i + 0.5) * V.barW;
    // y range
    if (V.yAuto) {
      let lo = Infinity,
        hi = -Infinity;
      for (let i = firstIdx; i <= lastIdx; i++) {
        lo = Math.min(lo, bars[i].l);
        hi = Math.max(hi, bars[i].h);
      }
      for (const o of out)
        if (o.pane === 'overlay')
          for (const s of Object.values(o.series))
            for (let i = firstIdx; i <= lastIdx; i++)
              if (isFinite(s[i]) && s[i] > lo * 0.8 && s[i] < hi * 1.2) {
                lo = Math.min(lo, s[i]);
                hi = Math.max(hi, s[i]);
              }
      const r = padRange({ lo, hi }, log);
      V.yLo = r.lo;
      V.yHi = r.hi;
    }
    const { Y, P: PY } = priceScale({ lo: V.yLo, hi: V.yHi }, mainH, log);
    const { tick } = { tick: Math.pow(10, Math.floor(Math.log10(Math.max(1e-9, (V.yHi - V.yLo) / 1000)))) };
    // grid
    const yt = priceTicks({ lo: V.yLo, hi: V.yHi }, mainH / 50, log);
    for (const t of yt.ticks) hline(ctx, Y(t), 0, plotW, C.grid);
    const tt = timeTicks(bars[firstIdx].t, bars[lastIdx].t, plotW / 110);
    const tIndex = (t: number) => {
      let lo = 0,
        hi = n - 1;
      while (lo < hi) {
        const m = (lo + hi) >> 1;
        if (bars[m].t < t) lo = m + 1;
        else hi = m;
      }
      return lo;
    };
    for (const t of tt.ticks) vline(ctx, X(tIndex(t)), 0, h - timeH, C.grid);
    // volume
    if (showVol) {
      let mv = 0;
      for (let i = firstIdx; i <= lastIdx; i++) mv = Math.max(mv, bars[i].v);
      for (let i = firstIdx; i <= lastIdx; i++) {
        const b = bars[i];
        const vh = (b.v / mv) * mainH * 0.16;
        ctx.fillStyle = b.c >= b.o ? C.buyA(0.18) : C.sellA(0.18);
        ctx.fillRect(X(i) - V.barW * 0.4, mainH - vh, Math.max(1, V.barW * 0.8), vh);
      }
    }
    // price
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, plotW, mainH);
    ctx.clip();
    if (ctype === 'pnf') {
      // X / O marks, one per box
      for (let i = firstIdx; i <= lastIdx; i++) {
        const b = bars[i] as PFColumn;
        if (!b.box) continue;
        const x = X(i);
        const half = Math.max(1.5, Math.min(V.barW * 0.38, 9));
        ctx.strokeStyle = b.dir > 0 ? C.buy : C.sell;
        ctx.lineWidth = 1.2;
        for (let lv = b.l; lv <= b.h + b.box * 1e-6; lv += b.box) {
          const yTop = Y(lv + b.box / 2),
            yBot = Y(lv - b.box / 2);
          const hh = Math.max(1, (yBot - yTop) / 2 - 0.5);
          const yc = (yTop + yBot) / 2;
          ctx.beginPath();
          if (b.dir > 0) {
            ctx.moveTo(x - half, yc - hh);
            ctx.lineTo(x + half, yc + hh);
            ctx.moveTo(x + half, yc - hh);
            ctx.lineTo(x - half, yc + hh);
          } else ctx.ellipse(x, yc, half, hh, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      ctx.lineWidth = 1;
    } else if (ctype === 'kagi') {
      // vertical line per Kagi line, horizontal connectors at shoulders/waists; yang thick green, yin thin red
      const seg = (x: number, a: number, b: number, yang: boolean) => {
        ctx.strokeStyle = yang ? C.buy : C.sell;
        ctx.lineWidth = yang ? 3 : 1;
        ctx.beginPath();
        ctx.moveTo(x, Y(a));
        ctx.lineTo(x, Y(b));
        ctx.stroke();
      };
      for (let i = firstIdx; i <= lastIdx; i++) {
        const b = bars[i] as KagiLine;
        const x = X(i);
        if (i > 0) {
          ctx.strokeStyle = (bars[i - 1] as KagiLine).yangEnd ? C.buy : C.sell;
          ctx.lineWidth = (bars[i - 1] as KagiLine).yangEnd ? 3 : 1;
          ctx.beginPath();
          ctx.moveTo(X(i - 1), Y(b.o));
          ctx.lineTo(x, Y(b.o));
          ctx.stroke();
        }
        if (isFinite(b.flipAt)) {
          seg(x, b.o, b.flipAt, b.yangStart);
          seg(x, b.flipAt, b.c, b.yangEnd);
        } else seg(x, b.o, b.c, b.yangEnd);
      }
      ctx.lineWidth = 1;
    } else if (ctype === 'line' || ctype === 'area') {
      ctx.strokeStyle = C.acc;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      for (let i = firstIdx; i <= lastIdx; i++) (i === firstIdx ? ctx.moveTo : ctx.lineTo).call(ctx, X(i), Y(bars[i].c));
      ctx.stroke();
      if (ctype === 'area') {
        ctx.lineTo(X(lastIdx), mainH);
        ctx.lineTo(X(firstIdx), mainH);
        ctx.fillStyle = C.accA(0.08);
        ctx.fill();
      }
      ctx.lineWidth = 1;
    } else
      for (let i = firstIdx; i <= lastIdx; i++) {
        const b = bars[i];
        const up = b.c >= b.o;
        const x = X(i);
        const bw = Math.max(1, V.barW * 0.7);
        ctx.fillStyle = ctx.strokeStyle = up ? C.buy : C.sell;
        if (ctype === 'ohlc') {
          vline(ctx, x, Y(b.h), Y(b.l), up ? C.buy : C.sell);
          hline(ctx, Y(b.o), x - bw / 2, x, up ? C.buy : C.sell);
          hline(ctx, Y(b.c), x, x + bw / 2, up ? C.buy : C.sell);
        } else {
          ctx.fillRect(Math.round(x) - 0.5, Y(b.h), 1, Math.max(1, Y(b.l) - Y(b.h)));
          const y0 = Y(Math.max(b.o, b.c)),
            y1 = Y(Math.min(b.o, b.c));
          if (up && V.barW > 4 && !PRICE_ONLY.includes(ctype)) {
            ctx.fillStyle = C.bg;
            ctx.fillRect(x - bw / 2, y0, bw, Math.max(1, y1 - y0));
            ctx.strokeRect(x - bw / 2 + 0.5, y0 + 0.5, bw - 1, Math.max(1, y1 - y0) - 1);
          } else ctx.fillRect(x - bw / 2, y0, bw, Math.max(1, y1 - y0));
        }
      }
    // overlays
    let ci2 = 0;
    for (const o of out) {
      if (o.pane !== 'overlay') continue;
      for (const [k, s] of Object.entries(o.series)) {
        const col = SERIES_COLORS[ci2++ % SERIES_COLORS.length];
        ctx.strokeStyle = col;
        ctx.lineWidth = k === 'mid' || k === 'vwap' || Object.keys(o.series).length === 1 ? 1.3 : 0.9;
        ctx.setLineDash(k === 'up' || k === 'dn' || k === 'upper' || k === 'lower' ? [4, 3] : []);
        ctx.beginPath();
        let pen = false;
        for (let i = firstIdx; i <= lastIdx; i++) {
          const v = s[i];
          if (!isFinite(v)) {
            pen = false;
            continue;
          }
          if (o.inst.sid === 'psar') {
            ctx.fillStyle = col;
            ctx.fillRect(X(i) - 1, Y(v) - 1, 2, 2);
            continue;
          }
          if (!pen) {
            ctx.moveTo(X(i), Y(v));
            pen = true;
          } else ctx.lineTo(X(i), Y(v));
        }
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    ctx.lineWidth = 1;
    // drawings
    const idxOfT = (t: number) => indexOfTime(bars, t, INTERVAL_MS[interval] ?? 60000);
    geo.current = { X, Y, idxOfT, plotW, mainH };
    const placed = V.move ? drawings.map((d, i) => (i === V.move!.idx ? V.move!.draft : d)) : drawings;
    const all = [...placed, ...(V.pending ? [V.pending] : [])];
    // selection handles
    const shown = (d: Drawing) => !d.sym || d.sym === chosen;
    if (sel !== null && placed[sel] && shown(placed[sel])) {
      const d = placed[sel];
      ctx.fillStyle = '#fff';
      for (const [t, pp] of [[d.t1, d.p1], ...(d.t2 !== undefined && d.p2 !== undefined ? [[d.t2, d.p2]] : [])] as [number, number][]) ctx.fillRect(X(idxOfT(t)) - 3, Y(pp) - 3, 6, 6);
      if (d.alertId) {
        ctx.font = `11px ${SANS}`;
        ctx.fillText('🔔', X(idxOfT(d.t1)) + 6, Y(d.p1) + 14);
      }
    }
    for (const d of all) {
      if (!shown(d)) continue;
      const x1 = X(idxOfT(d.t1)),
        y1 = Y(d.p1);
      ctx.strokeStyle = d.color ?? C.acc2;
      if (d.kind === 'hline') {
        hline(ctx, y1, 0, plotW, d.color ?? C.acc2);
        continue;
      }
      if (d.kind === 'note') {
        // text note anchored at a time/price
        ctx.font = `11px ${SANS}`;
        const tw = ctx.measureText(d.text ?? '').width;
        ctx.fillStyle = 'rgba(20,24,32,0.9)';
        ctx.fillRect(x1 + 6, y1 - 16, tw + 10, 18);
        ctx.strokeStyle = C.acc2;
        ctx.strokeRect(x1 + 6.5, y1 - 15.5, tw + 9, 17);
        ctx.fillStyle = C.acc2;
        ctx.beginPath();
        ctx.arc(x1, y1, 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = C.tx;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(d.text ?? '', x1 + 11, y1 - 7);
        ctx.textBaseline = 'alphabetic';
        continue;
      }
      if (d.kind === 'avwap') {
        // anchored VWAP from the bar containing t1 (typical-price weighting), ±1σ / ±2σ bands
        const ai = Math.max(0, Math.min(n - 1, Math.round(idxOfT(d.t1)))); // the bar under the click
        const r = vwapSeries(bars.map((b) => b.t), bars.map((b) => b.h), bars.map((b) => b.l), bars.map((b) => b.c), bars.map((b) => b.v), { anchor: bars[ai].t });
        for (const [k, col, w] of [[0, '#ff6fa8', 1.6], [1, 'rgba(255,111,168,0.55)', 1], [-1, 'rgba(255,111,168,0.55)', 1], [2, 'rgba(255,111,168,0.3)', 1], [-2, 'rgba(255,111,168,0.3)', 1]] as const) {
          ctx.strokeStyle = col;
          ctx.lineWidth = w;
          ctx.setLineDash(k === 0 ? [] : [3, 3]);
          ctx.beginPath();
          let pen = false;
          for (let i = Math.max(ai, firstIdx); i <= lastIdx; i++) {
            const v = r.vwap[i] + k * r.sd[i];
            if (!isFinite(v)) continue;
            if (!pen) {
              ctx.moveTo(X(i), Y(v));
              pen = true;
            } else ctx.lineTo(X(i), Y(v));
          }
          ctx.stroke();
        }
        ctx.setLineDash([]);
        ctx.lineWidth = 1;
        if (ai >= firstIdx) {
          ctx.fillStyle = '#ff6fa8';
          ctx.font = `9.5px ${MONO}`;
          ctx.textAlign = 'left';
          ctx.fillText('AVWAP', X(ai) + 3, Y(r.vwap[ai]) - 4);
        }
        continue;
      }
      if (d.t2 === undefined || d.p2 === undefined) continue;
      const x2 = X(idxOfT(d.t2)),
        y2 = Y(d.p2);
      if (d.kind === 'trend') {
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      } else if (d.kind === 'rect') {
        ctx.fillStyle = 'rgba(245,181,68,0.08)';
        ctx.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
        ctx.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
      } else if (d.kind === 'fibext') {
        // Fibonacci extension of the A→B move, projected from A in the direction of the move
        ctx.beginPath();
        ctx.setLineDash([2, 3]);
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        ctx.setLineDash([]);
        for (const lv of [1, 1.272, 1.414, 1.618, 2, 2.618]) {
          const pv = d.p1 + (d.p2 - d.p1) * lv;
          hline(ctx, Y(pv), Math.max(x1, x2), plotW, lv === 1.618 ? C.acc2 : 'rgba(143,123,255,0.6)', [3, 3]);
          ctx.fillStyle = C.vio;
          ctx.font = `9.5px ${MONO}`;
          ctx.textAlign = 'left';
          ctx.fillText(`ext ${lv} ${fmtPx(pv)}`, Math.max(x1, x2) + 2, Y(pv) - 3);
        }
      } else if (d.kind === 'channel') {
        // parallel channel: the drawn line is the axis; width = largest high above / low below it between the points
        const slope = d.t2 !== d.t1 ? (d.p2 - d.p1) / (d.t2 - d.t1) : 0;
        const at = (t: number) => d.p1 + slope * (t - d.t1);
        const { up, dn } = d.edge ?? channelEdges(d); // width frozen by an attached alert, or fitted
        const tEnd = toData(plotW - 1, 0)?.t ?? d.t2;
        const xEnd = X(idxOfT(tEnd));
        const edgeCol = d.color ?? C.acc2;
        for (const [off, col, dash] of [
          [0, edgeCol, [4, 4]],
          [up, edgeCol, []],
          [-dn, edgeCol, []],
        ] as const) {
          ctx.strokeStyle = col;
          ctx.setLineDash([...dash]);
          ctx.beginPath();
          ctx.moveTo(x1, Y(d.p1 + off));
          ctx.lineTo(xEnd, Y(at(tEnd) + off));
          ctx.stroke();
        }
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(245,181,68,0.05)';
        ctx.beginPath();
        ctx.moveTo(x1, Y(d.p1 + up));
        ctx.lineTo(xEnd, Y(at(tEnd) + up));
        ctx.lineTo(xEnd, Y(at(tEnd) - dn));
        ctx.lineTo(x1, Y(d.p1 - dn));
        ctx.fill();
      } else if (d.kind === 'gann') {
        // Gann fan from point 1; the drag defines the 1×1 angle (price per unit of time)
        const slope = d.t2 !== d.t1 ? (d.p2 - d.p1) / (d.t2 - d.t1) : 0;
        const tEnd = toData(plotW - 1, 0)?.t ?? d.t2;
        const xEnd = X(idxOfT(tEnd));
        for (const [lab, r] of [['8×1', 8], ['4×1', 4], ['3×1', 3], ['2×1', 2], ['1×1', 1], ['1×2', 1 / 2], ['1×3', 1 / 3], ['1×4', 1 / 4], ['1×8', 1 / 8]] as const) {
          const pe = d.p1 + slope * r * (tEnd - d.t1);
          ctx.strokeStyle = r === 1 ? C.acc2 : 'rgba(90,169,255,0.55)';
          ctx.lineWidth = r === 1 ? 1.4 : 1;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(xEnd, Y(pe));
          ctx.stroke();
          ctx.fillStyle = r === 1 ? C.acc2 : C.info;
          ctx.font = `9px ${MONO}`;
          ctx.textAlign = 'right';
          ctx.fillText(lab, xEnd - 2, Y(pe) - 2);
        }
        ctx.lineWidth = 1;
      } else if (d.kind === 'fib') {
        for (const lv of [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618]) {
          const pv = d.p2 + (d.p1 - d.p2) * lv;
          hline(ctx, Y(pv), Math.min(x1, x2), plotW, lv === 0.5 || lv === 0.618 ? C.acc2 : 'rgba(245,181,68,0.5)', [3, 3]);
          ctx.fillStyle = C.acc2;
          ctx.font = `9.5px ${MONO}`;
          ctx.textAlign = 'left';
          ctx.fillText(`${lv} ${fmtPx(pv)}`, Math.min(x1, x2) + 2, Y(pv) - 3);
        }
      }
    }
    if (bigOn && tradeSes && tradeSes.store.length && !PRICE_ONLY.includes(ctype)) {
      const tiers = bigTiers.split(/[,\s]+/).map(Number).filter((x) => x > 0);
      const ivl = INTERVAL_MS[interval] ?? 60000;
      const bt = bigTrades(tradeSes.store, bars[firstIdx].t, bars[lastIdx].t + ivl, 250, tiers).sort((a, b) => a.tier - b.tier).slice(-500);
      for (const b of bt) {
        const r = 3 + (b.tier / Math.max(1, tiers.length - 1)) * 10;
        const x = X(idxOfT(b.t)),
          y = Y(b.price);
        ctx.fillStyle = b.side > 0 ? C.buyA(0.4) : C.sellA(0.4);
        ctx.strokeStyle = b.side > 0 ? C.buy : C.sell;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.restore();
    // sub panes
    subs.forEach((o, k) => {
      const y0 = mainH + k * subH;
      hline(ctx, y0, 0, w, C.line);
      let lo = Infinity,
        hi = -Infinity;
      for (const s of Object.values(o.series))
        for (let i = firstIdx; i <= lastIdx; i++)
          if (isFinite(s[i])) {
            lo = Math.min(lo, s[i]);
            hi = Math.max(hi, s[i]);
          }
      if (!isFinite(lo)) return;
      if (hi === lo) hi = lo + 1;
      const pad = (hi - lo) * 0.08;
      lo -= pad;
      hi += pad;
      const SY = (v: number) => y0 + subH - ((v - lo) / (hi - lo)) * subH;
      if (lo < 0 && hi > 0) hline(ctx, SY(0), 0, plotW, C.grid2);
      if (o.inst.sid === 'rsi' || o.inst.sid === 'stoch' || o.inst.sid === 'mfi' || o.inst.sid === 'stochrsi') for (const lv of [30, 70]) hline(ctx, SY(lv), 0, plotW, C.grid2, [2, 3]);
      let ck = 0;
      for (const [key, s] of Object.entries(o.series)) {
        const col = SERIES_COLORS[(k + ck++) % SERIES_COLORS.length];
        const isHist = key === 'hist' || key === 'delta' || key === 'vol';
        if (isHist) {
          for (let i = firstIdx; i <= lastIdx; i++) {
            const v = s[i];
            if (!isFinite(v)) continue;
            ctx.fillStyle = key === 'vol' ? 'rgba(90,169,255,0.4)' : v >= 0 ? C.buyA(0.7) : C.sellA(0.7);
            const a = SY(key === 'vol' ? lo : 0),
              b = SY(v);
            ctx.fillRect(X(i) - V.barW * 0.35, Math.min(a, b), Math.max(1, V.barW * 0.7), Math.abs(b - a));
          }
          continue;
        }
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        let pen = false;
        for (let i = firstIdx; i <= lastIdx; i++) {
          const v = s[i];
          if (!isFinite(v)) {
            pen = false;
            continue;
          }
          if (!pen) {
            ctx.moveTo(X(i), SY(v));
            pen = true;
          } else ctx.lineTo(X(i), SY(v));
        }
        ctx.stroke();
      }
      ctx.lineWidth = 1;
      ctx.fillStyle = C.tx3;
      ctx.font = `10px ${SANS}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      const lastVals = Object.entries(o.series)
        .map(([kk, s]) => `${kk} ${fmtV(s[lastIdx])}`)
        .join('  ');
      ctx.fillText(`${o.name}   ${lastVals}`, 6, y0 + 3);
      ctx.fillStyle = C.axisBg;
      ctx.fillRect(plotW, y0, AXIS_W, subH);
      ctx.fillStyle = C.tx3;
      ctx.font = `9.5px ${MONO}`;
      ctx.textBaseline = 'middle';
      ctx.fillText(fmtV(hi - pad), plotW + 4, y0 + 8);
      ctx.fillText(fmtV(lo + pad), plotW + 4, y0 + subH - 8);
    });
    // axes
    ctx.fillStyle = C.axisBg;
    ctx.fillRect(plotW, 0, AXIS_W, mainH);
    vline(ctx, plotW, 0, h, C.line);
    ctx.font = `10px ${MONO}`;
    ctx.fillStyle = C.tx3;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    for (const t of yt.ticks) ctx.fillText(fmtPrice(t, Math.min(yt.step, 1) < 1 ? Math.min(yt.step / 10, 0.01) : 1), plotW + 5, Y(t));
    const lb = bars[n - 1];
    axisLabel(ctx, plotW + 1, Y(lb.c), fmtPrice(lb.c, tick < 1 ? tick : 1), lb.c >= lb.o ? C.buy : C.sell, '#000', AXIS_W - 2);
    ctx.fillStyle = C.axisBg;
    ctx.fillRect(0, h - timeH, w, timeH);
    ctx.fillStyle = C.tx3;
    ctx.textAlign = 'center';
    for (const t of tt.ticks) ctx.fillText(fmtTimeTick(t, Math.max(tt.step, INTERVAL_MS[interval] ?? 0)), X(tIndex(t)), h - timeH / 2);
    // legend & crosshair
    const m = mouse.current;
    let li = lastIdx;
    if (m && m.x < plotW) {
      li = Math.max(firstIdx, Math.min(lastIdx, Math.round(n - 1 - V.offset - (plotW - m.x) / V.barW + 0.5)));
      vline(ctx, X(li), 0, h - timeH, 'rgba(255,255,255,0.3)', [3, 3]);
      if (m.y < mainH) {
        hline(ctx, m.y, 0, plotW, 'rgba(255,255,255,0.3)', [3, 3]);
        axisLabel(ctx, plotW + 1, m.y, fmtV(PY(m.y)), '#3a4556', '#fff', AXIS_W - 2);
      }
      if (linkG) setCross(linkG, { t: bars[li].t, price: PY(m.y), src: p.id });
    } else {
      const xc = linkG ? useWS.getState().crosshair[linkG] : null;
      if (xc && xc.src !== p.id) {
        const i = barAt(bars, xc.t); // the bar that contains that moment
        if (xc.t >= bars[0].t && i >= firstIdx && i <= lastIdx) vline(ctx, X(i), 0, h - timeH, 'rgba(245,181,68,0.5)', [2, 3]);
      }
    }
    const b = bars[li];
    ctx.font = `10.5px ${MONO}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const chg = (b.c / b.o - 1) * 100;
    const delta = b.vb !== undefined ? 2 * b.vb - b.v : NaN;
    const leg = `${fmtDateTime(b.t)}  O ${fmtV(b.o)}  H ${fmtV(b.h)}  L ${fmtV(b.l)}  C ${fmtV(b.c)}  ${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%  V ${fmtSize(b.v)}  Δ ${isFinite(delta) ? fmtSize(delta) : '—'}`;
    ctx.fillStyle = 'rgba(12,16,22,0.8)';
    ctx.fillRect(4, 4, ctx.measureText(leg).width + 8, 15);
    ctx.fillStyle = chg >= 0 ? C.buy : C.sell;
    ctx.fillText(leg, 8, 6);
    let ly = 22;
    ci2 = 0;
    for (const o of out)
      if (o.pane === 'overlay') {
        const col = SERIES_COLORS[ci2 % SERIES_COLORS.length];
        ci2 += Object.keys(o.series).length;
        ctx.fillStyle = col;
        ctx.fillText(`${o.name}  ${Object.values(o.series).map((s) => fmtV(s[li])).join(' / ')}`, 8, ly);
        ly += 13;
      }
  }

  // mouse
  const toData = (x: number, y: number) => {
    const ci = canvas.get();
    const { bars } = derived.current;
    if (!ci || !bars.length) return null;
    const V = view.current;
    const n = bars.length;
    const plotW = ci.w - AXIS_W;
    const fi = n - 1 - V.offset - (plotW - x) / V.barW + 0.5;
    const subs = derived.current.out.filter((o) => o.pane === 'sub').length;
    const mainH = ci.h - 18 - subs * (subs ? Math.min(110, (ci.h - 18) * 0.18) : 0);
    return { t: timeOfIndex(bars, fi, INTERVAL_MS[interval] ?? 60000), p: priceScale({ lo: V.yLo, hi: V.yHi }, mainH, log).P(y) };
  };
  /** index of the drawing under (x, y) in canvas pixels, using the last frame's geometry */
  const hitTest = (x: number, y: number): number | null => {
    const g = geo.current;
    if (!g) return null;
    const segD = (ax: number, ay: number, bx: number, by: number) => {
      const dx = bx - ax,
        dy = by - ay;
      const t = dx || dy ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy))) : 0;
      return Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
    };
    for (let i = drawings.length - 1; i >= 0; i--) {
      const d = drawings[i];
      if (d.sym && d.sym !== chosen) continue;
      const x1 = g.X(g.idxOfT(d.t1)),
        y1 = g.Y(d.p1);
      if (d.kind === 'hline' && Math.abs(y - y1) <= 6) return i;
      if (d.kind === 'avwap' && Math.abs(x - x1) <= 6) return i;
      if (d.kind === 'note' && x >= x1 - 4 && x <= x1 + 160 && y >= y1 - 18 && y <= y1 + 4) return i;
      if (d.t2 === undefined || d.p2 === undefined) continue;
      const x2 = g.X(g.idxOfT(d.t2)),
        y2 = g.Y(d.p2);
      if (d.kind === 'rect') {
        const inX = x >= Math.min(x1, x2) - 6 && x <= Math.max(x1, x2) + 6,
          inY = y >= Math.min(y1, y2) - 6 && y <= Math.max(y1, y2) + 6;
        if (inX && inY) return i;
      } else if (segD(x1, y1, x2, y2) <= 6) return i;
    }
    return null;
  };
  /** the alert lines a drawing defines: a horizontal line, a trend ray, or a channel's two edges */
  const alertLinesOf = (d: Drawing): { line: AlertLine; note: string }[] => {
    if (d.kind === 'hline') return [{ line: { kind: 'hline', t1: d.t1, p1: d.p1 }, note: `line at ${fmtPx(d.p1)}` }];
    if (d.kind === 'trend') return [{ line: { kind: 'ray', t1: d.t1, p1: d.p1, t2: d.t2, p2: d.p2 }, note: 'trend line' }];
    if (d.kind === 'channel' && d.t2 !== undefined && d.p2 !== undefined) {
      const e = d.edge ?? channelEdges(d);
      return [
        { line: { kind: 'ray', t1: d.t1, p1: d.p1 + e.up, t2: d.t2, p2: d.p2 + e.up }, note: 'channel top' },
        { line: { kind: 'ray', t1: d.t1, p1: d.p1 - e.dn, t2: d.t2, p2: d.p2 - e.dn }, note: 'channel bottom' },
      ];
    }
    return [];
  };
  /** channel width: largest high above / low below the axis between the two points */
  const channelEdges = (d: Drawing) => {
    const bars = derived.current.bars;
    if (!bars.length || d.t2 === undefined || d.p2 === undefined) return { up: 0, dn: 0 };
    const slope = d.t2 !== d.t1 ? (d.p2 - d.p1) / (d.t2 - d.t1) : 0;
    const a = Math.min(d.t1, d.t2),
      b = Math.max(d.t1, d.t2);
    let up = 0,
      dn = 0;
    for (const k of bars) {
      if (k.t < a || k.t > b) continue;
      const v = d.p1 + slope * (k.t - d.t1);
      up = Math.max(up, k.h - v);
      dn = Math.max(dn, v - k.l);
    }
    return { up, dn };
  };
  const alertIds = (d?: Drawing) => (d?.alertId ? d.alertId.split(',') : []);
  const removeDrawing = (i: number) => {
    const d = drawings[i];
    for (const id of alertIds(d)) useAlerts.getState().remove(id);
    setDrawings(drawings.filter((_, k) => k !== i));
    setSel(null);
  };
  /** attach a "price crosses this line" alert (horizontal line or trend ray) on the panel's instrument */
  const alertOnDrawing = (i: number) => {
    const d0 = drawings[i];
    if (!d0) return;
    const d = d0.kind === 'channel' ? { ...d0, edge: channelEdges(d0) } : d0; // freeze the channel width the alert watches
    const st = useAlerts.getState();
    const before = new Set(st.rules.map((r) => r.id));
    for (const { line, note } of alertLinesOf(d)) st.add({ symbol: chosen, kind: 'line-cross', value: line.p1, line, note, repeat: true, sound: true });
    const ids = useAlerts.getState().rules.filter((r) => !before.has(r.id)).map((r) => r.id);
    if (ids.length) setDrawings(drawings.map((x, k) => (k === i ? { ...d, alertId: ids.join(',') } : x)));
  };
  const onDown = (e: React.MouseEvent) => {
    const V = view.current;
    const x = e.nativeEvent.offsetX,
      y = e.nativeEvent.offsetY;
    if (tool === 'none') {
      // endpoint handles of the selected drawing take priority (reshape instead of move)
      const g = geo.current;
      const sd = sel !== null ? drawings[sel] : undefined;
      if (g && sd && sd.t2 !== undefined && sd.p2 !== undefined) {
        const near = (t: number, pp: number) => Math.hypot(g.X(g.idxOfT(t)) - x, g.Y(pp) - y) <= 7;
        const part = near(sd.t1, sd.p1) ? 'p1' : near(sd.t2, sd.p2) ? 'p2' : null;
        const d = toData(x, y);
        if (part && d) {
          V.move = { idx: sel!, t: d.t, p: d.p, orig: sd, draft: sd, part };
          return;
        }
      }
      const hi = hitTest(x, y);
      if (hi !== null) {
        const d = toData(x, y);
        setSel(hi);
        if (d) V.move = { idx: hi, t: d.t, p: d.p, orig: drawings[hi], draft: drawings[hi], part: 'all' };
        poke();
        return;
      }
      if (sel !== null) setSel(null);
    }
    if (tool !== 'none') {
      const d = toData(x, y);
      if (!d || y > (geo.current?.mainH ?? Infinity)) return; // drawings live in the price pane
      if (tool === 'hline' || tool === 'avwap') {
        setDrawings([...drawings, { sym: chosen, kind: tool, t1: d.t, p1: d.p }]);
        setTool('none');
      } else if (tool === 'note') {
        e.preventDefault(); // the canvas must not take the focus back from the dialog
        void askText('Note').then((text) => {
          if (text) setDrawings([...drawings, { sym: chosen, kind: 'note', t1: d.t, p1: d.p, text }]);
          setTool('none');
        });
      } else V.pending = { sym: chosen, kind: tool, t1: d.t, p1: d.p, t2: d.t, p2: d.p };
      return;
    }
    V.drag = { x: e.clientX, y: e.clientY, off: V.offset, lo: V.yLo, hi: V.yHi, axis: x > (canvas.get()?.w ?? 0) - AXIS_W };
  };
  const onMove = (e: React.MouseEvent) => {
    mouse.current = { x: e.nativeEvent.offsetX, y: e.nativeEvent.offsetY };
    const V = view.current;
    if (V.move) {
      const d = toData(e.nativeEvent.offsetX, e.nativeEvent.offsetY);
      if (d) {
        const dt = d.t - V.move.t,
          dp = d.p - V.move.p;
        const o = V.move.orig;
        V.move.draft =
          V.move.part === 'p1'
            ? { ...o, t1: d.t, p1: d.p, edge: undefined }
            : V.move.part === 'p2'
              ? { ...o, t2: d.t, p2: d.p, edge: undefined }
              : { ...o, t1: o.t1 + dt, p1: o.p1 + dp, ...(o.t2 !== undefined && o.p2 !== undefined ? { t2: o.t2 + dt, p2: o.p2 + dp } : {}) };
      }
      poke();
      return;
    }
    if (V.pending) {
      const d = toData(e.nativeEvent.offsetX, e.nativeEvent.offsetY);
      if (d) {
        V.pending.t2 = d.t;
        V.pending.p2 = d.p;
      }
    } else if (V.drag) {
      const dx = e.clientX - V.drag.x,
        dy = e.clientY - V.drag.y;
      if (V.drag.axis) {
        V.yAuto = false;
        const r = zoomRange({ lo: V.drag.lo, hi: V.drag.hi }, Math.exp(dy / 150), log);
        V.yLo = r.lo;
        V.yHi = r.hi;
      } else {
        V.follow = false;
        V.offset = Math.max(-50, V.drag.off + dx / V.barW);
        if (!V.yAuto) {
          const ci = canvas.get();
          const r = panRange({ lo: V.drag.lo, hi: V.drag.hi }, dy / ((ci?.h ?? 400) * 0.8), log);
          V.yLo = r.lo;
          V.yHi = r.hi;
        }
      }
    }
    poke();
  };
  const onUp = () => {
    const V = view.current;
    if (V.move) {
      const { idx, orig, draft } = V.move;
      V.move = null;
      if (draft !== orig) {
        setDrawings(drawings.map((d, k) => (k === idx ? draft : d)));
        // keep an attached alert on the moved line
        if (draft.alertId) {
          // a moved channel keeps its frozen width; a reshaped one is refitted
          const fixed = draft.kind === 'channel' ? { ...draft, edge: draft.edge ?? channelEdges(draft) } : draft;
          const lines = alertLinesOf(fixed);
          const ids = alertIds(draft);
          useAlerts.setState((st) => ({ rules: st.rules.map((r) => { const k = ids.indexOf(r.id); return k >= 0 && lines[k] ? { ...r, line: lines[k].line, value: lines[k].line.p1 } : r; }) }));
          if (fixed !== draft) setDrawings(drawings.map((d, k) => (k === idx ? fixed : d)));
        }
      }
    }
    if (V.pending) {
      // a click without a drag draws nothing: keep the tool selected
      if (V.pending.t2 !== V.pending.t1 || V.pending.p2 !== V.pending.p1) {
        setDrawings([...drawings, V.pending]);
        setTool('none');
      }
      V.pending = null;
    }
    V.drag = null;
  };

  const studyOptions = useMemo(() => {
    const g: Record<string, typeof STUDIES> = {};
    for (const s of STUDIES) (g[s.category] ??= []).push(s);
    return g;
  }, []);

  return (
    <>
      <div className="ptools">
        <SymbolPicker value={chosen} onChange={(id) => setPanelSymbol(p, id)} />
        <Badge kind="live" />
        {ks.substituted && <span className="warn-t" title="Candles with taker-buy volume come from Binance">candles: {symbol}</span>}
        <select value={interval} onChange={(e) => setIntervalV(e.target.value)}>
          {INTERVALS.map((i) => (
            <option key={i}>{i}</option>
          ))}
        </select>
        <select value={ctype} onChange={(e) => setCtype(e.target.value as ChartType)} title="Chart type">
          <option value="candles">Candles</option>
          <option value="ohlc">OHLC bars</option>
          <option value="line">Line</option>
          <option value="area">Area</option>
          <option value="heikin">Heikin-Ashi</option>
          <option value="renko">Renko (close)</option>
          <option value="pnf">Point &amp; Figure (H/L)</option>
          <option value="kagi">Kagi (close)</option>
          <option value="linebreak">Line break (close)</option>
        </select>
        {(ctype === 'renko' || ctype === 'pnf' || ctype === 'kagi') && (
          <label title={ctype === 'kagi' ? 'Kagi reversal amount, % of the first price' : 'Box size, % of the first price (P&F boxes are rounded to a 1/2/2.5/5 × 10ⁿ step)'}>
            {ctype === 'kagi' ? 'rev%' : 'box%'} <input type="number" step={0.05} value={renkoPct} onChange={(e) => setRenkoPct(+e.target.value || 0.25)} style={{ width: 52 }} />
          </label>
        )}
        {ctype === 'pnf' && (
          <label title="Point & Figure reversal in boxes">
            rev <input type="number" min={1} step={1} value={pfRev} onChange={(e) => setPfRev(Math.max(1, Math.round(+e.target.value || 3)))} style={{ width: 40 }} />
          </label>
        )}
        {ctype === 'linebreak' && (
          <label title="Lines whose extreme must be broken to reverse">
            lines <input type="number" min={1} step={1} value={lbN} onChange={(e) => setLbN(Math.max(1, Math.round(+e.target.value || 3)))} style={{ width: 40 }} />
          </label>
        )}
        <Check v={log} set={setLog} label="log" />
        <Check v={showTable} set={setShowTable} label="table" title="Show the last 30 bars and the study values as an accessible data table" />
        <Check v={bigOn} set={setBigOn} label="big trades" title="MotiveWave Big Trades: merged same-price/same-side prints (250 ms) ≥ the first tier, circles by tier — from the trades loaded in this session" />
        {bigOn && (
          <label title="size tiers (base units, ascending)">
            <input value={bigTiers} onChange={(e) => setBigTiers(e.target.value)} style={{ width: 96 }} />
          </label>
        )}
        <Check v={showVol} set={setShowVol} label="vol" />
        <span className="sep" />
        {(['hline', 'trend', 'rect', 'channel', 'fib', 'fibext', 'gann', 'note', 'avwap'] as const).map((t) => (
          <button
            key={t}
            className={tool === t ? 'on' : 'ghost'}
            aria-pressed={tool === t}
            aria-label={{ hline: 'Horizontal line', trend: 'Trend line', rect: 'Rectangle', channel: 'Parallel channel', fib: 'Fibonacci retracement', fibext: 'Fibonacci extension', gann: 'Gann fan', note: 'Text note', avwap: 'Anchored VWAP' }[t]}
            onClick={() => setTool(tool === t ? 'none' : t)}
            title={{ hline: 'Horizontal line', trend: 'Trend line', rect: 'Rectangle', channel: 'Parallel channel: drag the axis; width fits the highs/lows between the points', fib: 'Fibonacci retracement', fibext: 'Fibonacci extension: drag A→B, levels projected beyond B', gann: 'Gann fan: drag sets the 1×1 angle', note: 'Text note', avwap: 'Anchored VWAP' }[t]}
          >
            {{ hline: '—', trend: '╱', rect: '▭', channel: '⫽', fib: 'Fib', fibext: 'FibX', gann: 'Gann', note: '✎', avwap: 'AVWAP' }[t]}
          </button>
        ))}
        {sel !== null && drawings[sel] && (
          <>
            {['#f5b544', '#5aa9ff', '#2fd6a0', '#ff5470', '#c792ea', '#e6edf3'].map((col) => (
              <button
                key={col}
                className="ghost"
                aria-label={`Colour ${col}`}
                title="Drawing colour"
                style={{ width: 16, height: 16, padding: 0, background: col, border: drawings[sel].color === col ? '2px solid #fff' : '1px solid #0006' }}
                onClick={() => setDrawings(drawings.map((d, k) => (k === sel ? { ...d, color: col } : d)))}
              />
            ))}
            {(drawings[sel].kind === 'hline' || drawings[sel].kind === 'trend' || drawings[sel].kind === 'channel') && !drawings[sel].alertId && !isGuestWindow() && (
              <button className="ghost" onClick={() => alertOnDrawing(sel)} title="Alert when price crosses this line (trend lines are extended to the right)">
                🔔 alert
              </button>
            )}
            <button className="ghost" onClick={() => removeDrawing(sel)} title="Delete the selected drawing (Delete key)">
              🗑 delete
            </button>
          </>
        )}
        {drawings.some((d) => !d.sym || d.sym === chosen) && (
          <button
            className="ghost"
            onClick={() => {
              const gone = drawings.filter((d) => !d.sym || d.sym === chosen);
              for (const d of gone) for (const id of alertIds(d)) useAlerts.getState().remove(id);
              setDrawings(drawings.filter((d) => !gone.includes(d)));
              setSel(null);
            }}
            title="Clear all drawings on this instrument (and their alerts)"
          >
            ✕ draw
          </button>
        )}
        <span className="sep" />
        <button onClick={() => setAddOpen(!addOpen)} className={addOpen ? 'on' : ''}>
          + study
        </button>
        {studies.map((s) => (
          <span key={s.id} className="badge calculated" style={{ cursor: 'pointer' }} title="click to remove" onClick={() => setStudies(studies.filter((x) => x.id !== s.id))}>
            {s.sid === 'vfl' ? s.name ?? 'VFL' : STUDIES.find((d) => d.id === s.sid)?.name ?? s.sid} ✕
          </span>
        ))}
        <span className="grow" />
        <button className={view.current.yAuto ? 'on' : 'ghost'} onClick={() => ((view.current.yAuto = true), poke())} title="Auto-scale price">
          A
        </button>
        <button className={view.current.follow ? 'on' : 'ghost'} onClick={() => ((view.current.follow = true), poke())}>
          ⟳
        </button>
      </div>
      {addOpen && (
        <div className="ptools" style={{ alignItems: 'flex-start' }}>
          {Object.entries(studyOptions).map(([cat, list]) => (
            <div key={cat} className="col" style={{ gap: 2 }}>
              <span className="dim" style={{ fontSize: 10 }}>
                {cat}
              </span>
              <div className="row wrap" style={{ gap: 2, maxWidth: 300 }}>
                {list.map((d) => (
                  <button key={d.id} className="ghost" onClick={() => setStudies([...studies, { id: Math.random().toString(36).slice(2, 7), sid: d.id, params: {} }])}>
                    {d.name}
                  </button>
                ))}
              </div>
            </div>
          ))}
          <div className="col" style={{ gap: 2 }}>
            <span className="dim" style={{ fontSize: 10 }}>
              Custom (VFL formula)
            </span>
            <div className="row">
              <input value={vfl} onChange={(e) => (setVfl(e.target.value), setVflErr(validate(e.target.value)))} style={{ width: 260, fontFamily: 'var(--mono)' }} />
              <button disabled={!!vflErr} onClick={() => setStudies([...studies, { id: Math.random().toString(36).slice(2, 7), sid: 'vfl', params: {}, formula: vfl, name: vfl.slice(0, 28), pane: 'sub' }])}>
                add pane
              </button>
              <button disabled={!!vflErr} onClick={() => setStudies([...studies, { id: Math.random().toString(36).slice(2, 7), sid: 'vfl', params: {}, formula: vfl, name: vfl.slice(0, 28), pane: 'overlay' }])}>
                overlay
              </button>
            </div>
            {vflErr && <span className="err" style={{ fontSize: 10.5 }}>{vflErr}</span>}
          </div>
        </div>
      )}
      <div
        className="canvas-host"
        tabIndex={0}
        aria-label="Price chart. Click a drawing to select it, drag to move it, Delete to remove it, Escape to deselect."
        onKeyDown={(e) => {
          if (sel === null) return;
          if (e.key === 'Delete' || e.key === 'Backspace') {
            e.preventDefault();
            removeDrawing(sel);
          } else if (e.key === 'Escape') setSel(null);
        }}
        onWheel={(e) => {
          const V = view.current;
          V.barW = Math.max(1.5, Math.min(40, V.barW * (e.deltaY > 0 ? 0.88 : 1.13)));
          poke();
        }}
        onMouseDown={onDown}
        onMouseMove={onMove}
        onMouseUp={onUp}
        onMouseLeave={() => ((mouse.current = null), onUp(), linkG && setCross(linkG, null), poke())}
        onDoubleClick={() => ((view.current.follow = true), (view.current.yAuto = true), poke())}
      >
        <canvas ref={canvas.ref} style={{ cursor: tool !== 'none' ? 'copy' : 'crosshair' }} role="img" aria-label={`${ctype} chart of ${symbol} ${interval}${showTable ? ' — data table below' : " — enable 'table' for a text version"}`} />
        {err && <div className="overlay-msg err">{err}</div>}
        {!candles.length && !err && <div className="overlay-msg">Loading history…</div>}
      </div>
      {showTable && derived.current.bars.length > 0 && (() => {
        const { bars, out } = derived.current;
        const series = out.flatMap((o) => Object.entries(o.series).map(([k, v]) => ({ name: Object.keys(o.series).length > 1 ? `${o.name} ${k}` : o.name, v })));
        const n = bars.length;
        const rows = [];
        for (let i = n - 1; i >= Math.max(0, n - 30); i--) {
          const b = bars[i];
          rows.push([fmtDateTime(b.t), fmtPx(b.o), fmtPx(b.h), fmtPx(b.l), fmtPx(b.c), fmtSize(b.v), ...series.map((x) => (isFinite(x.v[i]) ? +x.v[i].toPrecision(6) : ''))]);
        }
        return <DataTable caption={`${symbol} ${interval} ${ctype}: last ${rows.length} of ${n} bars, newest first`} columns={['Time', 'Open', 'High', 'Low', 'Close', 'Volume', ...series.map((x) => x.name)]} rows={rows} />;
      })()}
    </>
  );
}

function fmtV(v: number) {
  if (!isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a >= 1e6) return fmtSize(v);
  if (a >= 1e4) return v.toFixed(0);
  if (a >= 100) return v.toFixed(2);
  if (a >= 1) return v.toFixed(3);
  return fmtPx(v);
}

/** close-based renko with box = pct of first close; one brick per box move, reversal = 2 boxes */
function renko(c: Candle[], pct: number): Candle[] {
  if (!c.length) return [];
  const box = c[0].c * pct;
  const out: Candle[] = [];
  let last = Math.round(c[0].c / box) * box,
    dir = 0;
  for (const k of c) {
    for (;;) {
      if (k.c >= last + box && dir >= 0) {
        out.push({ t: k.t, o: last, c: last + box, h: last + box, l: last, v: k.v });
        last += box;
        dir = 1;
      } else if (k.c <= last - box && dir <= 0) {
        out.push({ t: k.t, o: last, c: last - box, h: last, l: last - box, v: k.v });
        last -= box;
        dir = -1;
      } else if (dir > 0 && k.c <= last - 2 * box) {
        out.push({ t: k.t, o: last - box, c: last - 2 * box, h: last - box, l: last - 2 * box, v: k.v });
        last -= 2 * box;
        dir = -1;
      } else if (dir < 0 && k.c >= last + 2 * box) {
        out.push({ t: k.t, o: last + box, c: last + 2 * box, h: last + 2 * box, l: last + box, v: k.v });
        last += 2 * box;
        dir = 1;
      } else break;
    }
  }
  return out;
}

/** round a box size to 1, 2, 2.5 or 5 × 10ⁿ so P&F levels are readable prices */
function niceBox(x: number): number {
  if (!(x > 0)) return 1;
  const e = Math.pow(10, Math.floor(Math.log10(x)));
  const m = x / e;
  return (m < 1.5 ? 1 : m < 2.25 ? 2 : m < 3.75 ? 2.5 : m < 7.5 ? 5 : 10) * e;
}
