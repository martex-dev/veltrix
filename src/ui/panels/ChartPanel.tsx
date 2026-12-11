import { useEffect, useMemo, useRef, useState } from 'react';
import { Bell, Trash, X as XIcon, Plus, RotateCw } from 'lucide-react';
import type { PanelProps } from './registry';
import { useCandles, useCanvas, useFrameSync, useLinkedCrosshair, useRaf, useSetting, useVersion } from '../hooks';
import { C, MONO, SANS, SERIES_COLORS, axisLabel, clear, fmtTimeTick, hline, timeTicks, vline } from '../canvas/draw';
import { padRange, panRange, priceScale, priceTicks, zoomRange } from '../canvas/priceScale';
import { barAt, indexOfTime, mergeBars, timeOfIndex } from '../../engines/timeIndex';
import { heikinAshi } from '../../engines/indicators';
import { STUDIES, STUDY_BY_ID } from '../../engines/studies';
import { pointFigure, kagi, lineBreak, type PFColumn, type KagiLine } from '../../engines/altCharts';
import { bigTrades } from '../../engines/tape';
import { elliott, fairValueGaps, harmonics, swings, waveName, CANDLE_LABEL, type ElliottCount, type Fvg, type Harmonic } from '../../engines/patterns';
import { confluence, initialBalance, priceGaps, priorLevels, swingLevels, type Level, type LevelKind, type Period, type PriceGap, type Zone } from '../../engines/levels';
import { useSession } from '../hooks';
import { cvdDivergences, divText, type CvdDivergence } from '../../engines/cvdDiv';
import { SCOPE_LABEL, sessionProfiles, sessionSpans, type Scope, type SessionProfile } from '../../engines/sessionProfiles';
import { useChartEvents, type ChartEvent } from '../chartEvents';
import { drawSessionProfile, drawSideProfile } from '../canvas/profileDraw';
import { vwapSeries } from '../../engines/profile';
import { compile, validate } from '../../engines/formula';
import { INTERVALS, INTERVAL_MS, klines, klinesHistory, parseId, PERP_MARKET_WS } from '../../data/binance';
import { klineSymbol } from '../../data/instruments';
import { ReconnectingWS } from '../../data/ws';
import { provenance } from '../../data/provenance';
import type { Candle } from '../../core/types';
import { fmtPrice, fmtPx, fmtSize, fmtDateTime } from '../../core/format';
import { askText } from '../components/askText';
import { drawScripts } from '../scriptHost';
import { Badge, Check, DataTable, Num, SymbolPicker, Tools } from '../components/common';
import { setPanelSymbol, useSymbol, useWS } from '../../workspace/store';
import { useAlerts } from '../../alerts/alerts';
import type { AlertLine } from '../../alerts/rules';
import { isGuestWindow } from '../../core/shared';
import { TradeBar, TradeMenuItems, drawTradeLines, dropOrder, hitTradeLine, type TradeLine } from '../trade';
import { enter } from '../trade';
import { TOOLS, TOOL_BY_KIND, finishPts, renderTool, type Seg } from '../canvas/drawTools';
import { magnet, riskReward, segDist, snapAngle } from '../../engines/drawMath';
import { paper } from '../../paper/instance';

interface StudyInst {
  id: string;
  sid: string; // study id or 'vfl'
  params: Record<string, number>;
  formula?: string;
  pane?: 'overlay' | 'sub';
  name?: string;
}
type Drawing = { /** instrument it was drawn on (older drawings: any) */ sym?: string; kind: 'hline' | 'trend' | 'rect' | 'fib' | 'fibext' | 'channel' | 'gann' | 'note' | 'avwap' | (string & {}); t1: number; p1: number; t2?: number; p2?: number; /** tools placed point by point (canvas/drawTools.ts) */ pts?: { t: number; p: number }[]; color?: string; w?: number; dash?: boolean; hidden?: boolean; locked?: boolean; text?: string; /** ids of line-cross alerts attached to this drawing (comma-separated: channels have two) */ alertId?: string; /** channel: edge offsets (price) frozen when its alert was created */ edge?: { up: number; dn: number } };
type ChartType = 'candles' | 'ohlc' | 'line' | 'area' | 'heikin' | 'renko' | 'pnf' | 'kagi' | 'linebreak';
const PRICE_ONLY: ChartType[] = ['renko', 'pnf', 'kagi', 'linebreak'];

const OLD_TOOLS: Record<string, string> = { hline: 'Horizontal line', trend: 'Trend line', rect: 'Rectangle', channel: 'Channel', fib: 'Fib retracement', fibext: 'Fib extension', gann: 'Gann fan', note: 'Note', avwap: 'Anchored VWAP' };
const AXIS_W = 70;
const MAX_BARS = 20_000;
/** height of each study pane: together at most 55 % of the panel, so price stays visible */
const subPaneH = (h: number, n: number) => (n ? Math.min(110, (h - 18) * 0.18, ((h - 18) * 0.55) / n) : 0);

export default function ChartPanel({ p, update }: PanelProps) {
  const chosen = useSymbol(p);
  const ks = klineSymbol(chosen);
  const symbol = ks.id;
  const st = p.settings;
  const [interval, setIntervalV] = useSetting(st, update, 'interval', '5m');
  const [ctype, setCtype] = useSetting<ChartType>(st, update, 'ctype', 'candles');
  const [studies, setStudies] = useSetting<StudyInst[]>(st, update, 'studies', [
    { id: 'a', sid: 'ema', params: { n: 21 } },
    { id: 'b', sid: 'vwap', params: {} },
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
  const [bigTiers, setBigTiers] = useSetting(st, update, 'bigTiers', 'auto');
  const bigCache = useRef<{ at: number; key: string; tiers: number[] }>({ at: 0, key: '', tiers: [] });
  // the bar length shared with the other panels of the link group
  const [syncTf, setSyncTf] = useSetting(st, update, 'syncTf', false);
  useFrameSync(p.link, syncTf, interval, (f) => (INTERVALS as readonly string[]).includes(f) && setIntervalV(f));
  // volume profiles: of what is in view, of sessions, or of the last days together
  const [vpScope, setVpScope] = useSetting<'off' | 'visible' | 'comp' | Scope>(st, update, 'vpScope', 'off');
  const [vpDays, setVpDays] = useSetting(st, update, 'vpDays', 5);
  const [vpNaked, setVpNaked] = useSetting(st, update, 'vpNaked', true);
  const [vpNodes, setVpNodes] = useSetting(st, update, 'vpNodes', true);
  const vpLen = vpScope === 'week' || (vpScope === 'comp' && vpDays > 14) ? '15m' : '5m';
  const vpCount = vpScope === 'off' || (vpScope === 'visible' && (INTERVAL_MS[interval] ?? 0) <= 300_000) ? 0 : vpScope === 'week' ? 63 * 96 : vpScope === 'comp' ? Math.ceil(vpDays + 1) * (vpLen === '15m' ? 96 : 288) : 15 * 288;
  const vpC = useCandles(vpCount ? symbol : null, vpLen, vpCount, () => poke());
  const vpCache = useRef<{ key: string; list: SessionProfile[]; naked: SessionProfile[] }>({ key: '', list: [], naked: [] });
  // scheduled releases and headlines along the time axis
  const [evOn, setEvOn] = useSetting(st, update, 'events', false);
  const evs = useChartEvents(evOn, chosen, () => poke());
  const evHit = useRef<{ x: number; list: ChartEvent[] }[]>([]);
  const [evMenu, setEvMenu] = useState<null | { x: number; y: number; list: ChartEvent[] }>(null);
  const [divN, setDivN] = useSetting(st, update, 'divN', 5);
  // simulated trading on the chart: order lines can be dragged, right-click places orders
  const [tradeOn, setTradeOn] = useSetting(st, update, 'trade', false);
  const [tQty, setTQty] = useSetting(st, update, 'tQty', 0.01);
  const lines = useRef<TradeLine[]>([]);
  const lineDrag = useRef<{ id: number; y: number; y0: number } | null>(null);
  const [menu, setMenu] = useState<null | { x: number; y: number; price: number }>(null);
  const { s: tradeSes } = useSession(bigOn || tradeOn ? chosen : null);
  const [lbN, setLbN] = useSetting(st, update, 'lbN', 3);
  const [tool, setTool] = useState<'none' | Drawing['kind']>('none');
  // drawing editing: selected index; geometry of the last frame for hit-testing
  const [sel, setSel] = useState<number | null>(null);
  const [magnetOn, setMagnetOn] = useSetting(st, update, 'magnet', true);
  const [objOpen, setObjOpen] = useState(false);
  const [rrPct, setRrPct] = useSetting(st, update, 'rrPct', 1);
  const toolSegs = useRef(new Map<number, Seg[]>());
  const geo = useRef<{ X: (i: number) => number; Y: (p: number) => number; idxOfT: (t: number) => number; plotW: number; mainH: number } | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [find, setFind] = useState('');
  const [editId, setEditId] = useState<string | null>(null);
  // patterns drawn on the chart (heuristics; see engines/patterns.ts)
  const [pats, setPats] = useSetting<string[]>(st, update, 'pats', []);
  const [zzPct, setZzPct] = useSetting(st, update, 'zzPct', 2);
  // another instrument drawn over the price, rescaled to start at the same point on the left edge
  const [cmp, setCmp] = useSetting<string>(st, update, 'cmp', '');
  const cmpData = useRef<{ id: string; m: Map<number, number>; v: number }>({ id: '', m: new Map(), v: 0 });
  const patCache = useRef<{ key: string; gaps: Fvg[]; harm: Harmonic[]; pgaps: PriceGap[]; divs: CvdDivergence[]; ew?: ElliottCount }>({ key: '', gaps: [], harm: [], pgaps: [], divs: [] });
  const [gapPct, setGapPct] = useSetting(st, update, 'gapPct', 0.05);
  // important levels (prior periods, initial balance, swings) and their confluence
  const [lv, setLv] = useSetting<string[]>(st, update, 'lv', []);
  const [lvKinds, setLvKinds] = useSetting<LevelKind[]>(st, update, 'lvKinds', ['hl', 'oc', 'va']);
  const [ibMin, setIbMin] = useSetting(st, update, 'ibMin', 60);
  const [confPct, setConfPct] = useSetting(st, update, 'confPct', 0.1);
  const [confMin, setConfMin] = useSetting(st, update, 'confMin', 3);
  const lvData = useRef<{ c: Candle[]; v: number }>({ c: [], v: 0 });
  const lvCache = useRef<{ key: string; levels: Level[]; zones: Zone[] }>({ key: '', levels: [], zones: [] });
  const lvDays = lv.includes('month') ? 63 : lv.includes('week') ? 15 : lv.includes('day') || lv.includes('ib') ? 3 : 0;
  const older = useRef<{ busy: boolean; done: boolean }>({ busy: false, done: false });
  const [vfl, setVfl] = useState('ema(close, 9) - ema(close, 21)');
  const [vflErr, setVflErr] = useState<string | null>(null);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [err, setErr] = useState('');
  const data = useRef<Candle[]>([]);
  const ver = useRef(0);
  const view = useRef({ barW: 7, offset: 0, follow: true, yAuto: true, yLo: 0, yHi: 1, drag: null as any, pending: null as Drawing | null, move: null as null | { idx: number; t: number; p: number; orig: Drawing; draft: Drawing; part: 'all' | 'p1' | 'p2' | number }, /** where the first point of a tool was pressed, and whether it is drawn freehand */ press: null as { x: number; y: number; free: boolean } | null });
  const mouse = useRef<{ x: number; y: number } | null>(null);
  const linkG = p.link;
  const setCross = useWS((x) => x.setCrosshair);

  // 15-minute candles for the levels of completed days, weeks and months
  useEffect(() => {
    lvData.current = { c: [], v: lvData.current.v + 1 };
    if (!lvDays) return;
    let alive = true;
    const load = async () => {
      try {
        const have = lvData.current.c;
        const fresh = have.length ? await klines(symbol, '15m', Math.min(1000, Math.ceil((Date.now() - have[have.length - 1].t) / 900_000) + 1)) : await klinesHistory(symbol, '15m', lvDays * 96);
        if (!alive || !fresh.length) return;
        lvData.current = { c: [...have.filter((x) => x.t < fresh[0].t), ...fresh], v: lvData.current.v + 1 };
        poke();
      } catch {
        /* tried again on the next tick */
      }
    };
    void load();
    const tm = setInterval(() => void load(), 60_000);
    return () => {
      alive = false;
      clearInterval(tm);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, lvDays]);

  // load history + live kline stream
  useEffect(() => {
    let alive = true;
    setErr('');
    older.current = { busy: false, done: false };
    data.current = [];
    ver.current++; // the previous instrument's candles must not stay on screen
    setCandles([]);
    setSel(null);
    const { v, symbol: sym } = parseId(symbol);
    const key = `${symbol}:kline:${interval}`;
    provenance.register({ key, source: 'REST klines + WS kline stream', exchange: v === 'spot' ? 'Binance Spot' : 'Binance USD-M', instrument: sym, dataType: `OHLCV ${interval} (+ taker-buy volume)`, kind: 'live', tsPrecision: 'ms', updateFrequency: 'live (≈250 ms)', coverage: `history via REST (2000–3000 bars, older ones on scrolling back, up to ${MAX_BARS})`, limitations: ['bar delta/CVD uses exchange-reported taker-buy volume per bar'] });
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

  // compared instrument: closes on the same bars
  useEffect(() => {
    cmpData.current = { id: cmp, m: new Map(), v: 0 };
    ver.current++;
    if (!cmp) return;
    let alive = true;
    const id = klineSymbol(cmp).id;
    const load = (n: number) =>
      (n > 10 ? klinesHistory(id, interval, n) : klines(id, interval, n))
        .then((c) => {
          if (!alive) return;
          for (const x of c) cmpData.current.m.set(x.t, x.c);
          ver.current++;
        })
        .catch(() => {}); // shown as "no data" in the legend
    void load(Math.max(2000, data.current.length));
    const tm = setInterval(() => void load(cmpData.current.m.size ? 5 : 2000), 10_000);
    return () => {
      alive = false;
      clearInterval(tm);
    };
  }, [cmp, interval]);

  /** older candles, fetched when the view reaches the left end of the data */
  function loadOlder() {
    const O = older.current,
      arr = data.current;
    if (O.busy || O.done || !arr.length || arr.length >= MAX_BARS || PRICE_ONLY.includes(ctype)) return;
    O.busy = true;
    const t0 = arr[0].t;
    klines(symbol, interval, 1000, t0 - 1)
      .then((c) => {
        if (older.current !== O) return; // another instrument or interval by now
        const add = c.filter((x) => x.t < data.current[0].t);
        if (!add.length) O.done = true;
        else {
          data.current = [...add, ...data.current];
          const K = cmpData.current; // the comparison reaches back as far as the chart
          if (K.id)
            klines(klineSymbol(K.id).id, interval, 1000, t0 - 1)
              .then((o) => {
                if (cmpData.current !== K) return;
                for (const x of o) K.m.set(x.t, x.c);
                ver.current++;
              })
              .catch(() => {});
        }
        ver.current++;
      })
      .catch(() => new Promise((r) => setTimeout(r, 5000)))
      .finally(() => (O.busy = false));
  }

  // derived series (chart type transform + studies) — recomputed when data version changes
  const derived = useRef<{ v: number; bars: Candle[]; out: { inst: StudyInst; pane: 'overlay' | 'sub'; series: Record<string, number[]>; marks?: Record<string, number[]>; def?: (typeof STUDIES)[number]; name: string }[] }>({ v: -1, bars: [], out: [] });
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
      const def = STUDY_BY_ID.get(inst.sid);
      if (!def) return { inst, pane: 'sub' as const, series: {}, name: inst.sid };
      const params = { ...Object.fromEntries(def.params.map((q) => [q.key, q.def])), ...inst.params };
      const all = def.calc(d, params);
      const series = def.markers ? {} : def.hide ? Object.fromEntries(Object.entries(all).filter(([k]) => !def.hide!.includes(k))) : all;
      return { inst, def, pane: def.pane, series, marks: def.markers ? all : undefined, name: `${def.name}${def.params.length ? ' (' + def.params.map((q) => params[q.key]).join(',') + ')' : ''}` };
    });
    derived.current = { v: ver.current, bars, out };
    return derived.current;
  }

  const canvas = useCanvas(() => poke());
  let lastV = -1;
  const poke = useRaf(
    () => draw(),
    () => {
      const v = ver.current + paper.version;
      if (v !== lastV) {
        lastV = v;
        return true;
      }
      return false;
    },
    20,
  );
  useLinkedCrosshair(linkG, p.id, poke);
  useEffect(() => poke(), [studiesKey, log, showVol, drawings, candles, poke, sel, pats, zzPct, cmp, lv, lvKinds, ibMin, confPct, confMin, gapPct, vpScope, vpDays, vpNaked, vpNodes, evOn, divN, bigOn, bigTiers]);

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
    const subH = subPaneH(h, subs.length);
    const mainH = h - timeH - subs.length * subH;
    const plotW = w - AXIS_W;
    const n = bars.length;
    if (plotW < 10 || mainH < 10) return; // squeezed to a sliver: nothing fits
    const nVis = Math.max(1, Math.floor(plotW / V.barW));
    if (V.follow) V.offset = -3;
    // another interval or chart type may have far fewer bars than the one that was panned
    V.offset = Math.max(-50, Math.min(n - 2, V.offset));
    const lastIdx = Math.max(0, Math.min(n - 1, Math.round(n - 1 - V.offset)));
    const firstIdx = Math.max(0, lastIdx - nVis + 1);
    const X = (i: number) => plotW - (n - 1 - V.offset - i + 0.5) * V.barW;
    if (firstIdx < 50 && !V.follow) loadOlder();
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
          // bands do not stretch the price axis
          for (const [k, s] of Object.entries(o.series))
            for (let i = isBand(o.inst.sid, k) ? Infinity : firstIdx; i <= lastIdx; i++)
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
    drawProfiles();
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
        const band = isBand(o.inst.sid, k);
        const vw = isBand(o.inst.sid, 'up') && o.series.up ? o.series : null;
        const col = SERIES_COLORS[(band ? ci2 - 1 : ci2++) % SERIES_COLORS.length];
        ctx.globalAlpha = !band ? 1 : /1/.test(k) ? 0.65 : /2/.test(k) ? 0.5 : 0.35;
        ctx.strokeStyle = col;
        ctx.lineWidth = k === 'mid' || k === 'vwap' || Object.keys(o.series).length === 1 ? 1.3 : 0.9;
        ctx.setLineDash(band || k === 'up' || k === 'dn' || k === 'upper' || k === 'lower' ? [4, 3] : []);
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
          if (pen && o.def?.step && s[i - 1] !== v) pen = false;
          // a VWAP that starts again (no spread yet) does not continue the old one
          if (pen && vw && vw.up[i] - vw.vwap[i] < vw.vwap[i] * 1e-9) pen = false;
          if (!pen) {
            ctx.moveTo(X(i), Y(v));
            pen = true;
          } else ctx.lineTo(X(i), Y(v));
        }
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
      }
    }
    ctx.lineWidth = 1;
    /** volume profiles from candles: estimates, and said so */
    function drawProfiles() {
      if (vpScope === 'off' || PRICE_ONLY.includes(ctype)) return;
      const src = vpC.current.c,
        ivl = INTERVAL_MS[interval] ?? 60_000,
        now = Date.now();
      const xt = (t: number) => X(indexOfTime(bars, t, ivl));
      if (vpScope === 'visible' || vpScope === 'comp') {
        const to = bars[lastIdx].t + ivl;
        const from = vpScope === 'visible' ? bars[firstIdx].t : Math.floor(now / 86_400_000 - Math.max(1, vpDays) + 1) * 86_400_000;
        const fine = src.length > 0 && src[0].t <= from;
        // heikin-ashi bars are averages: the profile wants real highs and lows
        const real = ctype === 'heikin' ? data.current : bars;
        const key = `${vpScope}|${symbol}|${from}|${to}|${vpC.current.v}|${fine || ver.current}|${vpDays}`;
        if (vpCache.current.key !== key) vpCache.current = { key, list: sessionProfiles(vpScope === 'comp' || fine ? src : real, [{ from, to: vpScope === 'comp' ? Infinity : to }], now, 90), naked: [] };
        const q = vpCache.current.list[0];
        if (q) drawSideProfile(ctx, q, { Y, plotW, mainH, w: plotW * 0.2, nodes: vpNodes, title: vpScope === 'comp' ? `of ${vpDays} days` : 'in view', x0: vpScope === 'comp' ? Math.max(0, xt(from)) : 0 });
        return;
      }
      if (!src.length) return;
      const key = `${vpScope}|${symbol}|${vpC.current.v}`;
      if (vpCache.current.key !== key) {
        const list = sessionProfiles(src, sessionSpans(src[0].t, now, vpScope), now);
        vpCache.current = { key, list, naked: list.filter((q) => q.done) };
      }
      for (const q of vpCache.current.list) {
        const x0 = xt(q.from),
          x1 = xt(Math.min(q.to, now));
        if (x1 > 0 && x0 < plotW && x1 - x0 > 6) drawSessionProfile(ctx, q, { x0, x1, Y, nodes: vpNodes });
      }
      if (!vpNaked) return;
      ctx.font = `9px ${SANS}`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'alphabetic';
      for (const q of vpCache.current.naked) {
        const y = Y(q.poc);
        if (y < 0 || y > mainH) continue;
        const naked = q.touched === Infinity,
          x0 = Math.max(0, xt(q.to)),
          x1 = naked ? plotW : xt(q.touched);
        if (x1 <= x0 || x0 > plotW) continue;
        hline(ctx, y, x0, Math.min(plotW, x1), naked ? 'rgba(217,171,88,0.8)' : 'rgba(217,171,88,0.22)', [5, 3]);
        if (!naked) continue;
        ctx.fillStyle = C.acc2;
        ctx.fillText(`naked POC ${new Date(q.from).toLocaleDateString([], { day: 'numeric', month: 'short', timeZone: 'UTC' })}`, plotW - 4, y - 3);
      }
      ctx.textAlign = 'left';
    }
    function drawMarks() {
      ctx.font = `9px ${SANS}`;
      ctx.textAlign = 'center';
      for (const o of out)
        if (o.marks)
          for (let i = firstIdx; i <= lastIdx; i++) {
            const hit = Object.entries(o.marks).filter(([, s]) => s[i]);
            if (!hit.length) continue;
            const dir = hit.reduce((a, [k, s]) => a + (k === 'doji' ? 0 : s[i]), 0);
            ctx.fillStyle = dir > 0 ? C.buy : dir < 0 ? C.sell : C.tx3;
            const y = dir >= 0 ? Y(bars[i].l) + 11 : Y(bars[i].h) - 5;
            // names only when zoomed in far enough to read them
            ctx.fillText(V.barW >= 26 ? hit.map(([k]) => CANDLE_LABEL[k] ?? k).join(', ') : dir > 0 ? '▲' : dir < 0 ? '▼' : '+', X(i), y);
          }
      ctx.textAlign = 'left';
    }
    function drawPatterns() {
      if (!pats.length || PRICE_ONLY.includes(ctype)) return;
      // recomputed when the bars change, not on every mouse move
      const key = `${ver.current}|${studiesKey}|${zzPct}|${gapPct}|${divN}|${pats.join()}`;
      if (patCache.current.key !== key) {
        const hs = bars.map((b) => b.h),
          ls = bars.map((b) => b.l);
        const pv = pats.includes('harm') || pats.includes('ew') ? swings(hs, ls, Math.max(0.05, zzPct) / 100) : [];
        patCache.current = {
          key,
          gaps: pats.includes('fvg') ? fairValueGaps({ o: bars.map((b) => b.o), h: hs, l: ls, c: bars.map((b) => b.c) }) : [],
          pgaps: pats.includes('gap') ? priceGaps({ o: bars.map((b) => b.o), h: hs, l: ls, c: bars.map((b) => b.c) }, Math.max(0.001, gapPct) / 100) : [],
          harm: pats.includes('harm') ? harmonics(pv, { recent: 40, last: bars[n - 1].c }).sort((a, b) => b.score - a.score) : [],
          // the last bar is still forming
          divs: pats.includes('div') ? cvdDivergences(bars.slice(0, -1).map((b) => ({ h: b.h, l: b.l, delta: b.vb === undefined ? 0 : 2 * b.vb - b.v })), { n: divN, maxGap: 60 }) : [],
          ew: pats.includes('ew') ? elliott(pv).sort((a, b) => b.score - a.score)[0] : undefined,
        };
      }
      const pc = patCache.current;
      if (pats.includes('fvg'))
        for (const g of pc.gaps) {
          const end = g.end < 0 ? n - 1 : g.end;
          if (end < firstIdx || g.i > lastIdx) continue;
          ctx.fillStyle = g.end >= 0 ? 'rgba(140,150,165,0.10)' : g.dir > 0 ? C.buyA(0.16) : C.sellA(0.16);
          const x0 = X(g.i - 1),
            x1 = g.end < 0 ? plotW : X(end);
          ctx.fillRect(x0, Y(g.hi), x1 - x0, Math.max(1, Y(g.lo) - Y(g.hi)));
        }
      if (pats.includes('gap'))
        for (const g of pc.pgaps) {
          const end = g.end < 0 ? n - 1 : g.end;
          if (end < firstIdx || g.i > lastIdx) continue;
          ctx.strokeStyle = g.end >= 0 ? 'rgba(140,150,165,0.5)' : g.dir > 0 ? C.buy : C.sell;
          ctx.setLineDash([3, 2]);
          const x0 = X(g.i - 1),
            x1 = g.end < 0 ? plotW : X(end);
          ctx.strokeRect(x0, Y(g.hi), Math.max(2, x1 - x0), Math.max(1, Y(g.lo) - Y(g.hi)));
          ctx.setLineDash([]);
        }
      for (const d of pc.divs) {
        if (d.i < firstIdx || d.j > lastIdx) continue;
        const col = d.side === 'bearish' ? C.sell : C.buy,
          dy = d.side === 'bearish' ? -6 : 6;
        ctx.strokeStyle = col;
        ctx.lineWidth = 1.4;
        ctx.setLineDash([4, 2]);
        ctx.beginPath();
        ctx.moveTo(X(d.j), Y(d.p0) + dy);
        ctx.lineTo(X(d.i), Y(d.p1) + dy);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.lineWidth = 1;
        ctx.fillStyle = col;
        ctx.font = `9px ${SANS}`;
        ctx.textAlign = 'center';
        ctx.fillText('CVD div', X(d.i), Y(d.p1) + (d.side === 'bearish' ? -12 : 20));
        ctx.textAlign = 'left';
      }
      if (!pats.includes('harm') && !pats.includes('ew')) return;
      const path = (q: { i: number; p: number }[], col: string, w: number, dash: number[] = []) => {
        ctx.strokeStyle = col;
        ctx.lineWidth = w;
        ctx.setLineDash(dash);
        ctx.beginPath();
        q.forEach((z, k) => (k ? ctx.lineTo(X(z.i), Y(z.p)) : ctx.moveTo(X(z.i), Y(z.p))));
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.lineWidth = 1;
      };
      const tag = (t: string, i: number, p: number, dir: number, col: string) => {
        ctx.font = `500 11px ${SANS}`;
        ctx.textAlign = 'center';
        ctx.fillStyle = col;
        ctx.fillText(t, X(i), Y(p) + (dir > 0 ? -7 : 15));
        ctx.textAlign = 'left';
      };
      if (pats.includes('harm')) {
        // the best-scoring pattern at each end point, newest first
        const seen = new Set<number>();
        for (const z of pc.harm) {
          const D = z.points[4];
          const key = z.state === 'forming' ? -1 : D.i;
          if (seen.has(key) || D.i < firstIdx || z.points[0].i > lastIdx) continue;
          seen.add(key);
          const col = z.dir > 0 ? C.buy : C.sell;
          const pts = z.state === 'forming' ? z.points.slice(0, 4) : z.points;
          ctx.globalAlpha = 0.12;
          ctx.fillStyle = col;
          const [x, a, b, c] = z.points;
          for (const tri of [[x, a, b], ...(z.state === 'complete' ? [[b, c, D]] : [])]) {
            ctx.beginPath();
            tri.forEach((q, k) => (k ? ctx.lineTo(X(q.i), Y(q.p)) : ctx.moveTo(X(q.i), Y(q.p))));
            ctx.fill();
          }
          ctx.globalAlpha = 1;
          path(pts, col, 1.4, z.state === 'forming' ? [5, 4] : []);
          pts.forEach((q, k) => tag('XABCD'[k], q.i, q.p, q.dir, col));
          if (z.state === 'forming') {
            ctx.fillStyle = z.dir > 0 ? C.buyA(0.18) : C.sellA(0.18);
            ctx.fillRect(X(c.i), Y(z.prz[1]), plotW - X(c.i), Math.max(2, Y(z.prz[0]) - Y(z.prz[1])));
          }
          ctx.font = `10px ${SANS}`;
          ctx.fillStyle = col;
          ctx.fillText(`${z.name} · ${z.state} · ${z.rating}`, X(pts[pts.length - 1].i) + 8, Y(z.state === 'forming' ? (z.prz[0] + z.prz[1]) / 2 : D.p) + (z.dir > 0 ? 26 : -18));
        }
      }
      if (pats.includes('ew')) {
        const e = pc.ew;
        if (e) {
          path(e.points, C.info, 1.6);
          e.points.forEach((q, k) => k && tag(`(${waveName(k)})`, q.i, q.p, q.dir, C.info));
          hline(ctx, Y(e.invalidation), X(e.points[0].i), plotW, C.info, [2, 4]);
          ctx.font = `10px ${SANS}`;
          ctx.fillStyle = C.info;
          ctx.fillText(`Elliott count (heuristic) · ${e.rating} · invalid beyond ${fmtPx(e.invalidation)}`, Math.max(6, X(e.points[0].i)), Y(e.invalidation) - 4);
        }
      }
    }
    function drawCompare() {
      const m = cmpData.current.m;
      if (!cmp || !m.size || PRICE_ONLY.includes(ctype)) return;
      let f = firstIdx;
      while (f <= lastIdx && !m.has(bars[f].t)) f++;
      const base = m.get(bars[f]?.t);
      if (!base) return;
      const k = bars[f].c / base;
      ctx.strokeStyle = '#dde1e8';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      let pen = false;
      for (let i = f; i <= lastIdx; i++) {
        const v = m.get(bars[i].t);
        if (v === undefined) continue;
        pen ? ctx.lineTo(X(i), Y(v * k)) : ctx.moveTo(X(i), Y(v * k));
        pen = true;
      }
      ctx.stroke();
      ctx.lineWidth = 1;
    }
    function drawLevels() {
      if (!lv.length) return;
      const now = Date.now();
      const key = `${lvData.current.v}|${ver.current}|${studiesKey}|${zzPct}|${lv.join()}|${lvKinds.join()}|${ibMin}|${confPct}|${confMin}|${Math.floor(now / 60_000)}`;
      if (lvCache.current.key !== key) {
        const c = lvData.current.c;
        const levels: Level[] = [];
        for (const q of ['day', 'week', 'month'] as Period[]) if (lv.includes(q) && c.length) levels.push(...priorLevels(c, q, now, lvKinds));
        if (lv.includes('ib') && c.length) levels.push(...initialBalance(c, now, ibMin));
        if (lv.includes('swing')) levels.push(...swingLevels(swings(bars.map((b) => b.h), bars.map((b) => b.l), Math.max(0.05, zzPct) / 100)));
        lvCache.current = { key, levels, zones: lv.includes('conf') ? confluence(levels, (bars[n - 1].c * confPct) / 100, confMin) : [] };
      }
      const { levels, zones } = lvCache.current;
      const COL: Record<string, string> = { day: '#7aa7d9', week: '#d9ab58', month: '#d58aae', ib: '#a8c46a', swing: '#9d8fe0' };
      ctx.font = `9px ${SANS}`;
      ctx.textBaseline = 'middle';
      for (const z of zones) {
        const a = Y(z.hi),
          b = Y(z.lo);
        if (b < 0 || a > mainH) continue;
        ctx.fillStyle = `rgba(221,225,232,${Math.min(0.22, 0.04 * z.levels.length)})`;
        ctx.fillRect(0, a - 2, plotW, Math.max(4, b - a + 4));
      }
      for (const l of levels) {
        const y = Y(l.price);
        if (y >= 0 && y <= mainH) hline(ctx, y, 0, plotW, COL[l.group], l.kind === 'hl' || l.kind === 'ib' || l.kind === 'open' ? [] : [4, 4]);
      }
      const label = (t: string, x: number, y: number, col: string) => {
        const tw = ctx.measureText(t).width;
        ctx.fillStyle = C.bg;
        ctx.fillRect(ctx.textAlign === 'right' ? x - tw - 3 : x - 3, y - 6, tw + 6, 12);
        ctx.fillStyle = col;
        ctx.fillText(t, x, y);
      };
      ctx.textAlign = 'left';
      for (const z of zones) {
        const y = Y((z.lo + z.hi) / 2);
        if (y >= 0 && y <= mainH) label(`${z.levels.length}× ${z.levels.map((l) => l.label).join(', ')}`, 60, y, C.tx);
      }
      ctx.textAlign = 'right';
      // names of levels close together are put side by side
      const used: { y: number; x: number }[] = [];
      for (const l of [...levels].sort((a, b) => b.price - a.price)) {
        const y = Y(l.price);
        if (y < 0 || y > mainH) continue;
        const w0 = ctx.measureText(l.label).width + 8;
        let x = plotW - 4;
        for (const u of used) if (Math.abs(u.y - y) < 10) x = Math.min(x, u.x);
        used.push({ y, x: x - w0 });
        label(l.label, x, y, COL[l.group]);
      }
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
    }
    drawLevels();
    drawMarks();
    drawPatterns();
    drawCompare();
    // drawings
    const idxOfT = (t: number) => indexOfTime(bars, t, INTERVAL_MS[interval] ?? 60000);
    geo.current = { X, Y, idxOfT, plotW, mainH };
    const placed = V.move ? drawings.map((d, i) => (i === V.move!.idx ? V.move!.draft : d)) : drawings;
    const all = [...placed, ...(V.pending ? [V.pending] : [])];
    // selection handles
    const shown = (d: Drawing) => !d.hidden && (!d.sym || d.sym === chosen);
    toolSegs.current.clear();
    if (sel !== null && placed[sel] && shown(placed[sel])) {
      const d = placed[sel];
      ctx.fillStyle = '#dde1e8';
      for (const [t, pp] of [[d.t1, d.p1], ...(d.pts ? d.pts.slice(d.kind === 'brush' ? d.pts.length : 1).map((q) => [q.t, q.p]) : d.t2 !== undefined && d.p2 !== undefined ? [[d.t2, d.p2]] : [])] as [number, number][]) ctx.fillRect(X(idxOfT(t)) - 3, Y(pp) - 3, 6, 6);
      if (d.alertId) {
        ctx.font = `11px ${SANS}`;
        ctx.fillText('alert', X(idxOfT(d.t1)) + 6, Y(d.p1) + 14);
      }
    }
    const riskMoney = (Math.max(0, paper.equity()) * rrPct) / 100;
    for (const [di, d] of all.entries()) {
      if (!shown(d)) continue;
      if (d.pts) {
        toolSegs.current.set(di, renderTool(ctx, { kind: d.kind, pts: d.pts, color: d.color, w: d.w, dash: d.dash }, { X, Y, idx: idxOfT, plotW, mainH, bars, ivl: INTERVAL_MS[interval] ?? 60000, risk: riskMoney, lot: tradeSes?.inst.lotSize ?? 0 }));
        continue;
      }
      const x1 = X(idxOfT(d.t1)),
        y1 = Y(d.p1);
      ctx.strokeStyle = d.color ?? C.acc2;
      if (d.kind === 'hline') {
        ctx.lineWidth = d.w ?? 1;
        hline(ctx, y1, 0, plotW, d.color ?? C.acc2, d.dash ? [6, 4] : []);
        ctx.lineWidth = 1;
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
        // anchored VWAP from the bar containing t1 (typical-price weighting), bands at ±1σ, ±2σ and ±3σ
        const ai = Math.max(0, Math.min(n - 1, Math.round(idxOfT(d.t1)))); // the bar under the click
        const r = vwapSeries(bars.map((b) => b.t), bars.map((b) => b.h), bars.map((b) => b.l), bars.map((b) => b.c), bars.map((b) => b.v), { anchor: bars[ai].t });
        for (const [k, col, w] of [[0, '#d58aae', 1.6], [1, 'rgba(213,138,174,0.55)', 1], [-1, 'rgba(213,138,174,0.55)', 1], [2, 'rgba(213,138,174,0.3)', 1], [-2, 'rgba(213,138,174,0.3)', 1], [3, 'rgba(213,138,174,0.2)', 1], [-3, 'rgba(213,138,174,0.2)', 1]] as const) {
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
          ctx.fillStyle = '#d58aae';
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
        ctx.lineWidth = d.w ?? 1;
        ctx.setLineDash(d.dash ? [6, 4] : []);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        ctx.lineWidth = 1;
        ctx.setLineDash([]);
      } else if (d.kind === 'rect') {
        ctx.fillStyle = 'rgba(217,171,88,0.08)';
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
          hline(ctx, Y(pv), Math.max(x1, x2), plotW, lv === 1.618 ? C.acc2 : 'rgba(157,143,224,0.6)', [3, 3]);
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
        ctx.fillStyle = 'rgba(217,171,88,0.05)';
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
          ctx.strokeStyle = r === 1 ? C.acc2 : 'rgba(122,167,217,0.55)';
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
          hline(ctx, Y(pv), Math.min(x1, x2), plotW, lv === 0.5 || lv === 0.618 ? C.acc2 : 'rgba(217,171,88,0.5)', [3, 3]);
          ctx.fillStyle = C.acc2;
          ctx.font = `9.5px ${MONO}`;
          ctx.textAlign = 'left';
          ctx.fillText(`${lv} ${fmtPx(pv)}`, Math.min(x1, x2) + 2, Y(pv) - 3);
        }
      }
    }
    if (bigOn && tradeSes && tradeSes.store.length && !PRICE_ONLY.includes(ctype)) {
      let tiers = bigTiers.split(/[,\s]+/).map(Number).filter((x) => x > 0);
      if (!tiers.length) {
        // automatic: the largest 0.5 % of the trades loaded, then 0.2, 0.05 and 0.01 %
        const bc = bigCache.current,
          now = Date.now();
        if (bc.key !== chosen || now - bc.at > 5000) bigCache.current = { at: now, key: chosen, tiers: autoTiers(bigTrades(tradeSes.store, 0, Infinity, 250, [1e-12]).map((b) => b.size)) };
        tiers = bigCache.current.tiers;
      }
      const ivl = INTERVAL_MS[interval] ?? 60000;
      const bt = bigTrades(tradeSes.store, bars[firstIdx].t, bars[lastIdx].t + ivl, 250, tiers).sort((a, b) => a.size - b.size).slice(-500);
      for (const b of bt) {
        const r = Math.min(26, 3.5 * Math.sqrt(b.size / tiers[0])); // area in step with the size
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
      for (const lv of o.def?.guides ?? (['rsi', 'stoch', 'mfi', 'stochrsi'].includes(o.inst.sid) ? [30, 70] : []))
        if (lv > lo && lv < hi) hline(ctx, SY(lv), 0, plotW, C.grid2, [2, 3]);
      let ck = 0;
      for (const [key, s] of Object.entries(o.series)) {
        const col = SERIES_COLORS[(k + ck++) % SERIES_COLORS.length];
        const isHist = key === 'hist' || key === 'delta' || key === 'vol' || !!o.def?.hist?.includes(key);
        if (isHist) {
          for (let i = firstIdx; i <= lastIdx; i++) {
            const v = s[i];
            if (!isFinite(v)) continue;
            ctx.fillStyle = key === 'vol' ? 'rgba(122,167,217,0.4)' : v >= 0 ? C.buyA(0.7) : C.sellA(0.7);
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
    drawScripts(ctx, chosen, { X: (t) => X(idxOfT(t)), Y, t0: bars[0].t, t1: Infinity, w: plotW, h: mainH });
    lines.current = drawTradeLines(ctx, { symbol: chosen, Y, x: 0, w: plotW, top: 0, bottom: mainH, tick: tradeSes?.inst.tickSize ?? 0.01, last: bars[bars.length - 1].c, drag: lineDrag.current });
    // scheduled releases (diamonds) and headlines (dots) along the bottom of the price pane
    evHit.current = [];
    if (evOn && !PRICE_ONLY.includes(ctype)) {
      const ivl = INTERVAL_MS[interval] ?? 60_000;
      for (const e of evs.current) {
        if (e.t < bars[0].t) continue;
        const x = X(idxOfT(Math.floor(e.t / ivl) * ivl));
        if (x < 0 || x > plotW) continue;
        const near = evHit.current.find((q) => Math.abs(q.x - x) < 9);
        if (near) near.list.push(e);
        else evHit.current.push({ x, list: [e] });
      }
      const y = mainH - 9;
      for (const q of evHit.current) {
        const eco = q.list.some((e) => e.kind === 'eco'),
          strong = q.list.some((e) => e.strong);
        ctx.fillStyle = eco ? (strong ? C.acc2 : 'rgba(217,171,88,0.45)') : strong ? C.info : 'rgba(122,167,217,0.45)';
        ctx.beginPath();
        if (eco) {
          ctx.moveTo(q.x, y - 5);
          ctx.lineTo(q.x + 5, y);
          ctx.lineTo(q.x, y + 5);
          ctx.lineTo(q.x - 5, y);
        } else ctx.arc(q.x, y, 4, 0, Math.PI * 2);
        ctx.fill();
      }
      const at = mouse.current && evAt(mouse.current.x, mouse.current.y);
      if (at) {
        vline(ctx, at.x, 0, mainH, 'rgba(217,171,88,0.5)', [2, 3]);
        const txt = at.list.slice(0, 5).map((e) => `${new Date(e.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}  ${e.title.slice(0, 80)}`);
        ctx.font = `11px ${SANS}`;
        const bw = Math.max(...txt.map((t) => ctx.measureText(t).width)) + 12,
          bx = Math.max(2, Math.min(plotW - bw - 2, at.x - bw / 2)),
          by = mainH - 24 - txt.length * 15;
        ctx.fillStyle = 'rgba(16,19,24,0.95)';
        ctx.fillRect(bx, by, bw, txt.length * 15 + 6);
        ctx.fillStyle = C.tx;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        txt.forEach((t, k) => ctx.fillText(t, bx + 6, by + 10 + k * 15));
      }
    }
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
    axisLabel(ctx, plotW + 1, Y(lb.c), fmtPrice(lb.c, tick < 1 ? tick : 1), lb.c >= lb.o ? C.buy : C.sell, '#121417', AXIS_W - 2);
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
      vline(ctx, X(li), 0, h - timeH, 'rgba(221,225,232,0.3)', [3, 3]);
      if (m.y < mainH) {
        hline(ctx, m.y, 0, plotW, 'rgba(221,225,232,0.3)', [3, 3]);
        axisLabel(ctx, plotW + 1, m.y, fmtV(PY(m.y)), '#343b46', '#dde1e8', AXIS_W - 2);
      }
      if (linkG) setCross(linkG, { t: bars[li].t, price: m.y < mainH ? PY(m.y) : 0, src: p.id });
    } else {
      const xc = linkG ? useWS.getState().crosshair[linkG] : null;
      if (xc && xc.src !== p.id) {
        const i = barAt(bars, xc.t); // the bar that contains that moment
        if (xc.t >= bars[0].t && i >= firstIdx && i <= lastIdx) vline(ctx, X(i), 0, h - timeH, 'rgba(217,171,88,0.5)', [2, 3]);
        const cy = xc.price > 0 ? Y(xc.price) : NaN;
        if (cy > 0 && cy < mainH) {
          hline(ctx, cy, 0, plotW, 'rgba(217,171,88,0.55)', [3, 3]);
          axisLabel(ctx, plotW + 1, cy, fmtV(xc.price), '#5c4c2e', '#dde1e8', AXIS_W - 2);
        }
      }
    }
    const b = bars[li];
    ctx.font = `11px ${MONO}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const chg = (b.c / b.o - 1) * 100;
    const delta = b.vb !== undefined ? 2 * b.vb - b.v : NaN;
    // legend rows sit on a quiet plate so they read over candles; labels muted, values in text colour, only the change and delta carry buy/sell colour
    const legRow = (y: number, parts: [string, string][]) => {
      const wsum = parts.reduce((t, [x]) => t + ctx.measureText(x).width, 0);
      ctx.fillStyle = 'rgba(18,20,23,0.86)';
      ctx.fillRect(4, y - 8, wsum + 12, 16);
      let x = 10;
      for (const [t, col] of parts) {
        ctx.fillStyle = col;
        ctx.fillText(t, x, y);
        x += ctx.measureText(t).width;
      }
    };
    const dir = chg >= 0 ? C.buy : C.sell;
    legRow(13, [
      [fmtDateTime(b.t) + '   ', C.tx3],
      ['O ', C.tx3], [fmtV(b.o) + '  ', C.tx],
      ['H ', C.tx3], [fmtV(b.h) + '  ', C.tx],
      ['L ', C.tx3], [fmtV(b.l) + '  ', C.tx],
      ['C ', C.tx3], [fmtV(b.c) + '  ', C.tx],
      [`${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%  `, dir],
      ['V ', C.tx3], [fmtSize(b.v) + '  ', C.tx],
      ['Δ ', C.tx3], [isFinite(delta) ? fmtSize(delta) : '—', isFinite(delta) ? (delta >= 0 ? C.buy : C.sell) : C.tx3],
    ]);
    let ly = 31;
    if (cmp) {
      const m = cmpData.current.m;
      const f = bars.slice(firstIdx, lastIdx + 1).find((z) => m.has(z.t));
      const v = m.get(b.t);
      const pc = (x: number) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(2)}%`;
      legRow(ly, [[f && v !== undefined ? `vs ${cmp.split(':').pop()}  ${fmtV(v)}  ${pc(v / m.get(f.t)! - 1)}   (this ${pc(b.c / f.c - 1)}, from the left edge)` : `vs ${cmp.split(':').pop()}  no data`, C.tx2]]);
      ly += 17;
    }
    ci2 = 0;
    for (const o of out)
      if (o.pane === 'overlay') {
        if (o.marks) continue;
        const col = SERIES_COLORS[ci2 % SERIES_COLORS.length];
        const main = Object.entries(o.series).filter(([k]) => !isBand(o.inst.sid, k));
        ci2 += main.length;
        legRow(ly, [['— ', col], [o.name + '  ', C.tx2], [main.map(([, s]) => fmtV(s[li])).join(' / '), C.tx]]);
        ly += 17;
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
    const mainH = ci.h - 18 - subs * subPaneH(ci.h, subs);
    return { t: timeOfIndex(bars, fi, INTERVAL_MS[interval] ?? 60000), p: priceScale({ lo: V.yLo, hi: V.yHi }, mainH, log).P(y) };
  };
  const barTime = (t: number) => derived.current.bars[barAt(derived.current.bars, t)]?.t ?? t;
  const priceAt = (t: number) => derived.current.bars[Math.max(0, barAt(derived.current.bars, t))]?.c ?? 0;
  /** the event flag under the pointer */
  const evAt = (x: number, y: number) => (Math.abs(y - ((geo.current?.mainH ?? -99) - 9)) <= 8 ? evHit.current.find((q) => Math.abs(q.x - x) <= 7) : undefined);
  /** where an anchored VWAP starts: at an event flag, else at the swing high or low near the pointer (Alt: exactly there) */
  const anchorAt = (e: React.MouseEvent, d: { t: number; p: number }) => {
    const ev = evOn ? evAt(e.nativeEvent.offsetX, e.nativeEvent.offsetY) : undefined;
    if (ev) return { t: barTime(ev.list[0].t), p: d.p };
    const g = geo.current,
      bars = derived.current.bars;
    const i = g ? Math.round(g.idxOfT(d.t)) : -1,
      b = bars[i];
    if (!b || !g || !magnetOn || e.altKey) return d;
    const up = e.nativeEvent.offsetY < g.Y((b.h + b.l) / 2);
    let k = i;
    for (let j = Math.max(0, i - 4); j <= Math.min(bars.length - 1, i + 4); j++) if (up ? bars[j].h > bars[k].h : bars[j].l < bars[k].l) k = j;
    return { t: bars[k].t, p: up ? bars[k].h : bars[k].l };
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
      if (d.hidden || (d.sym && d.sym !== chosen)) continue;
      if (d.pts) {
        if (toolSegs.current.get(i)?.some((q) => segDist({ x, y }, q) <= 6)) return i;
        continue;
      }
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
    if ((d.kind === 'ray' || d.kind === 'xline') && d.pts) return [{ line: { kind: 'ray', t1: d.pts[0].t, p1: d.pts[0].p, t2: d.pts[1].t, p2: d.pts[1].p }, note: 'trend line' }];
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
  /** the point under the pointer: Shift keeps to 45° steps, otherwise it snaps to a bar's open, high, low or close (Alt: free) */
  const pointAt = (e: React.MouseEvent) => {
    let x = e.nativeEvent.offsetX,
      y = e.nativeEvent.offsetY;
    const g = geo.current;
    const pd = view.current.pending;
    const prev = pd?.pts ? pd.pts[pd.pts.length - 2] : pd ? { t: pd.t1, p: pd.p1 } : undefined;
    if (e.shiftKey && prev && g) ({ x, y } = snapAngle({ x: g.X(g.idxOfT(prev.t)), y: g.Y(prev.p) }, { x, y }));
    const d = toData(x, y);
    if (d && g && magnetOn && !e.altKey && !e.shiftKey) {
      const b = derived.current.bars[Math.round(g.idxOfT(d.t))];
      const q = b && magnet([b.o, b.h, b.l, b.c], g.Y, y);
      if (q !== null && q !== undefined) return { t: b.t, p: q };
    }
    return d;
  };
  const placed = useRef(0); // the second click of a tool is not a double click
  const commitTool = (kind: string, pts: { t: number; p: number }[]) => {
    view.current.pending = null;
    view.current.press = null;
    placed.current = performance.now();
    setDrawings([...drawings, { sym: chosen, kind, t1: pts[0].t, p1: pts[0].p, pts: finishPts(kind, pts) }]);
    setSel(drawings.length);
    setTool('none');
  };
  const cancelTool = () => {
    view.current.pending = null;
    view.current.press = null;
    setTool('none');
    poke();
  };
  /** place a trade plan on the simulated account */
  const placePlan = (d: Drawing) => {
    if (!d.pts || !tradeSes) return;
    const [en, tg, sl] = d.pts;
    const r = riskReward(en.p, tg.p, sl.p, (Math.max(0, paper.equity()) * rrPct) / 100, tradeSes.inst.lotSize);
    const last = paper.last(tradeSes.id);
    const rnd = (v: number) => +(Math.round(v / tradeSes.inst.tickSize) * tradeSes.inst.tickSize).toFixed(10);
    if (!r.valid) return;
    const limit = r.side === 'buy' ? en.p < last : en.p > last;
    enter(tradeSes, r.qty, { side: r.side, ...(limit ? { type: 'limit', price: rnd(en.p) } : { type: 'stop', stopPx: rnd(en.p) }), bracket: { tp: rnd(tg.p), sl: rnd(sl.p) } });
  };
  const onDown = (e: React.MouseEvent) => {
    const V = view.current;
    const x = e.nativeEvent.offsetX,
      y = e.nativeEvent.offsetY;
    if (e.button !== 0) return;
    if (tool === 'none') {
      const hit = tradeOn ? hitTradeLine(lines.current, x, y) : null;
      if (hit) {
        if (hit.what === 'cancel') paper.cancel(hit.id, Date.now());
        else lineDrag.current = { id: hit.id, y, y0: y };
        poke();
        return;
      }
      // endpoint handles of the selected drawing take priority (reshape instead of move)
      const g = geo.current;
      const sd = sel !== null ? drawings[sel] : undefined;
      if (g && sd?.pts && !sd.locked && sd.kind !== 'brush') {
        const k = sd.pts.findIndex((q) => Math.hypot(g.X(g.idxOfT(q.t)) - x, g.Y(q.p) - y) <= 7);
        const d = toData(x, y);
        if (k >= 0 && d) {
          V.move = { idx: sel!, t: d.t, p: d.p, orig: sd, draft: sd, part: k };
          return;
        }
      }
      if (g && sd && !sd.locked && sd.t2 !== undefined && sd.p2 !== undefined) {
        const near = (t: number, pp: number) => Math.hypot(g.X(g.idxOfT(t)) - x, g.Y(pp) - y) <= 7;
        const part = near(sd.t1, sd.p1) ? 'p1' : near(sd.t2, sd.p2) ? 'p2' : null;
        const d = toData(x, y);
        if (part && d) {
          V.move = { idx: sel!, t: d.t, p: d.p, orig: sd, draft: sd, part };
          return;
        }
      }
      const ev = evOn ? evAt(x, y) : undefined;
      if (ev) return setEvMenu({ x: e.clientX, y: e.clientY, list: ev.list });
      const hi = hitTest(x, y);
      if (hi !== null) {
        const d = toData(x, y);
        setSel(hi);
        if (d && !drawings[hi].locked) V.move = { idx: hi, t: d.t, p: d.p, orig: drawings[hi], draft: drawings[hi], part: 'all' };
        poke();
        return;
      }
      if (sel !== null) setSel(null);
    }
    if (tool !== 'none') {
      const d = pointAt(e);
      if (!d || y > (geo.current?.mainH ?? Infinity)) return; // drawings live in the price pane
      const def = TOOL_BY_KIND.get(tool);
      if (def) {
        const pts = V.pending?.pts ? [...V.pending.pts.slice(0, -1), d] : [d];
        if (def.n > 0 && pts.length >= def.n) return commitTool(tool, pts);
        V.pending = { sym: chosen, kind: tool, t1: pts[0].t, p1: pts[0].p, pts: [...pts, d] };
        V.press = { x, y, free: def.n === 0 };
        return poke();
      }
      if (tool === 'hline' || tool === 'avwap') {
        const q = tool === 'avwap' ? anchorAt(e, d) : d;
        setDrawings([...drawings, { sym: chosen, kind: tool, t1: q.t, p1: q.p }]);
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
    if (lineDrag.current) {
      lineDrag.current.y = e.nativeEvent.offsetY;
      poke();
      return;
    }
    if (V.move) {
      const d = toData(e.nativeEvent.offsetX, e.nativeEvent.offsetY);
      if (d) {
        const dt = d.t - V.move.t,
          dp = d.p - V.move.p;
        const o = V.move.orig;
        V.move.draft =
          typeof V.move.part === 'number'
            ? { ...o, pts: o.pts!.map((q, k) => (k === V.move!.part ? pointAt(e) ?? q : q)), ...(V.move.part === 0 ? { t1: d.t, p1: d.p } : {}) }
            : V.move.part === 'p1'
            ? { ...o, t1: d.t, p1: d.p, edge: undefined }
            : V.move.part === 'p2'
              ? { ...o, t2: d.t, p2: d.p, edge: undefined }
              : { ...o, t1: o.t1 + dt, p1: o.p1 + dp, ...(o.pts ? { pts: o.pts.map((q) => ({ t: q.t + dt, p: q.p + dp })) } : {}), ...(o.t2 !== undefined && o.p2 !== undefined ? { t2: o.t2 + dt, p2: o.p2 + dp } : {}) };
      }
      poke();
      return;
    }
    if (V.pending?.pts) {
      const d = pointAt(e);
      const pts = V.pending.pts;
      if (d && V.press?.free) {
        if (Math.hypot(e.nativeEvent.offsetX - V.press.x, e.nativeEvent.offsetY - V.press.y) >= 4 && pts.length < 2000) {
          V.press = { x: e.nativeEvent.offsetX, y: e.nativeEvent.offsetY, free: true };
          pts.push(toData(e.nativeEvent.offsetX, e.nativeEvent.offsetY) ?? d);
        }
      } else if (d) pts[pts.length - 1] = d;
    } else if (V.pending) {
      const d = pointAt(e);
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
  /** `drop` false: the pointer left the chart, an order being dragged stays where it was */
  const onUp = (drop = true) => {
    const V = view.current;
    const ld = lineDrag.current;
    if (ld) {
      lineDrag.current = null;
      const d = toData(0, ld.y);
      if (drop && d && Math.abs(ld.y - ld.y0) > 2) dropOrder(tradeSes, ld.id, d.p);
      poke();
    }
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
    if (V.pending?.pts) {
      const pts = V.pending.pts;
      const m = mouse.current;
      if (V.press?.free) {
        if (pts.length > 2) commitTool(V.pending.kind, pts);
        else cancelTool();
      } else if (drop && V.press && m && TOOL_BY_KIND.get(V.pending.kind)?.n === 2 && Math.hypot(m.x - V.press.x, m.y - V.press.y) > 5) commitTool(V.pending.kind, pts); // pressed and dragged
      V.press = null;
    } else if (V.pending) {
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
      <Tools>
        <SymbolPicker value={chosen} onChange={(id) => setPanelSymbol(p, id)} />
        <Badge kind="live" />
        {ks.substituted && <span className="warn-t" title="Candles with taker-buy volume come from Binance">candles: {symbol}</span>}
        <select value={interval} onChange={(e) => setIntervalV(e.target.value)}>
          {INTERVALS.map((i) => (
            <option key={i}>{i}</option>
          ))}
        </select>
        {p.link > 0 && (
          <button className={syncTf ? 'on' : 'ghost'} aria-pressed={syncTf} title="Bar size in step with the other panels of this link group that have this button on, in every window" onClick={() => setSyncTf(!syncTf)}>
            Sync
          </button>
        )}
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
        <Check v={log} set={setLog} label="Log" />
        <select aria-label="Volume profile" className={vpScope === 'off' ? '' : 'on'} value={vpScope} onChange={(e) => setVpScope(e.target.value as typeof vpScope)} title="Volume profile with point of control, value area (70 %) and volume nodes, estimated from candles. A fixed range: more tools… → Volume profile of a range.">
          <option value="off">No profile</option>
          <option value="visible">Profile: visible range</option>
          {(Object.keys(SCOPE_LABEL) as Scope[]).map((k) => (
            <option key={k} value={k}>
              Profile: {k === 'day' ? 'each UTC day' : k === 'week' ? 'each week' : k === 'rth' ? 'US cash hours (RTH)' : 'overnight (ETH)'}
            </option>
          ))}
          <option value="comp">Profile: several days together</option>
        </select>
        {vpScope === 'comp' && (
          <label title="Days in the composite, today included (UTC)">
            <Num value={vpDays} min={1} max={45} w={40} onChange={setVpDays} /> d
          </label>
        )}
        <Check v={evOn} set={setEvOn} label="Events" title="This week's US economic releases (diamonds) and headlines about this market (dots) along the time axis. Click one to anchor a VWAP there." />
        <Check v={showTable} set={setShowTable} label="Table" title="Show the last 30 bars and the study values as an accessible data table" />
        <Check v={bigOn} set={setBigOn} label="Big trades" title="Trades at one price and side within 250 ms count as one order; those at or above the threshold are drawn as circles scaled by size. From the trades loaded in this session (about 20 minutes)." />
        {bigOn && (
          <label title="Smallest size shown, or several tiers; 'auto' takes the largest 0.5 % of the trades">
            <input value={bigTiers} onChange={(e) => setBigTiers(e.target.value)} style={{ width: 96 }} />
          </label>
        )}
        <Check v={showVol} set={setShowVol} label="Vol" />
        <Check v={tradeOn} set={setTradeOn} label="Trade" title="Simulated trading on the chart: buttons, right-click for orders at a price, drag order lines to move them" />
        <span className="sep" />
        {(['hline', 'trend', 'rect', 'channel', 'fib', 'fibext', 'gann', 'note', 'avwap'] as const).map((t) => (
          <button
            key={t}
            className={tool === t ? 'on' : 'ghost'}
            aria-pressed={tool === t}
            aria-label={{ hline: 'Horizontal line', trend: 'Trend line', rect: 'Rectangle', channel: 'Parallel channel', fib: 'Fibonacci retracement', fibext: 'Fibonacci extension', gann: 'Gann fan', note: 'Text note', avwap: 'Anchored VWAP' }[t]}
            onClick={() => ((view.current.pending = null), setTool(tool === t ? 'none' : t))}
            title={{ hline: 'Horizontal line', trend: 'Trend line', rect: 'Rectangle', channel: 'Parallel channel: drag the axis; width fits the highs/lows between the points', fib: 'Fibonacci retracement', fibext: 'Fibonacci extension: drag A→B, levels projected beyond B', gann: 'Gann fan: drag sets the 1×1 angle', note: 'Text note', avwap: 'Anchored VWAP' }[t]}
          >
            {{ hline: '—', trend: '╱', rect: '▭', channel: '⫽', fib: 'Fib', fibext: 'FibX', gann: 'Gann', note: '✎', avwap: 'AVWAP' }[t]}
          </button>
        ))}
        <select aria-label="More drawing tools" title="More drawing tools: click each point (two-point tools can also be dragged). Shift: 45° steps. Alt: no snapping. Escape: cancel." className={TOOL_BY_KIND.has(tool) ? 'on' : ''} value={TOOL_BY_KIND.has(tool) ? tool : ''} onChange={(e) => (cancelTool(), e.target.value && setTool(e.target.value), e.target.blur())}>
          <option value="">More tools…</option>
          {[...new Set(TOOLS.map((t) => t.group))].map((g) => (
            <optgroup key={g} label={g}>
              {TOOLS.filter((t) => t.group === g).map((t) => (
                <option key={t.kind} value={t.kind} title={t.hint}>
                  {t.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <Check v={magnetOn} set={setMagnetOn} label="Snap" title="Points snap to a bar's open, high, low or close (hold Alt to place freely)" />
        {tool !== 'none' && TOOL_BY_KIND.has(tool) && <span className="dim">{TOOL_BY_KIND.get(tool)!.n === 0 ? 'hold the mouse button and draw' : `click ${TOOL_BY_KIND.get(tool)!.n} point${TOOL_BY_KIND.get(tool)!.n > 1 ? 's' : ''}`}{TOOL_BY_KIND.get(tool)!.hint ? `: ${TOOL_BY_KIND.get(tool)!.hint}` : ''}</span>}
        {sel !== null && drawings[sel] && (
          <>
            {drawings[sel].kind === 'rr' && (
              <label title="Share of the simulated equity that the plan may lose at its stop">
                risk % <Num value={rrPct} min={0.01} max={100} step={0.25} w={50} onChange={setRrPct} />
              </label>
            )}
            {drawings[sel].kind === 'rr' && (tradeOn ? <button onClick={() => placePlan(drawings[sel])} disabled={!tradeSes}>place (SIM)</button> : <button onClick={() => setTradeOn(true)} title="Switch simulated trading on to place this plan">trade it…</button>)}
            <select aria-label="Line width" value={drawings[sel].w ?? 1} onChange={(e) => setDrawings(drawings.map((d, k) => (k === sel ? { ...d, w: +e.target.value } : d)))}>
              {[1, 2, 3, 4].map((w) => (
                <option key={w} value={w}>{w} px</option>
              ))}
            </select>
            <Check v={!!drawings[sel].dash} set={(b) => setDrawings(drawings.map((d, k) => (k === sel ? { ...d, dash: b } : d)))} label="Dashed" />
            <button className={drawings[sel].locked ? 'on' : 'ghost'} onClick={() => setDrawings(drawings.map((d, k) => (k === sel ? { ...d, locked: !d.locked } : d)))}>
              {drawings[sel].locked ? 'locked' : 'lock'}
            </button>
            {['#d9ab58', '#7aa7d9', '#45b583', '#e0626c', '#9d8fe0', '#dde1e8'].map((col) => (
              <button
                key={col}
                className="ghost"
                aria-label={`Colour ${col}`}
                title="Drawing colour"
                style={{ width: 16, height: 16, padding: 0, background: col, border: drawings[sel].color === col ? '2px solid #dde1e8' : '1px solid #0006' }}
                onClick={() => setDrawings(drawings.map((d, k) => (k === sel ? { ...d, color: col } : d)))}
              />
            ))}
            {(drawings[sel].kind === 'hline' || drawings[sel].kind === 'trend' || drawings[sel].kind === 'ray' || drawings[sel].kind === 'xline' || drawings[sel].kind === 'channel') && !drawings[sel].alertId && !isGuestWindow() && (
              <button className="ghost" onClick={() => alertOnDrawing(sel)} title="Alert when price crosses this line (trend lines are extended to the right)">
                <Bell /> Alert
              </button>
            )}
            <button className="ghost" onClick={() => removeDrawing(sel)} title="Delete the selected drawing (Delete key)">
              <Trash /> Delete
            </button>
          </>
        )}
        {drawings.some((d) => !d.sym || d.sym === chosen) && (
          <button className={objOpen ? 'on' : 'ghost'} onClick={() => setObjOpen(!objOpen)} title="List of the drawings on this instrument">
            Objects
          </button>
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
            <XIcon /> Clear
          </button>
        )}
        <span className="sep" />
        <button onClick={() => setAddOpen(!addOpen)} className={addOpen ? 'on' : ''}>
          <Plus /> Study
        </button>
        {studies.map((s) => (
          <span key={s.id} className="chip">
            <span role="button" tabIndex={0} aria-expanded={editId === s.id} style={{ cursor: 'pointer' }} title="Change this study's settings" onKeyDown={(e) => e.key === 'Enter' && setEditId(editId === s.id ? null : s.id)} onClick={() => setEditId(editId === s.id ? null : s.id)}>
              {s.sid === 'vfl' ? s.name ?? 'VFL' : STUDY_BY_ID.get(s.sid)?.name ?? s.sid}
            </span>
            <span role="button" tabIndex={0} aria-label="Remove study" style={{ cursor: 'pointer' }} title="Remove" onKeyDown={(e) => e.key === 'Enter' && setStudies(studies.filter((x) => x.id !== s.id))} onClick={() => setStudies(studies.filter((x) => x.id !== s.id))}>
              <XIcon />
            </span>
          </span>
        ))}
        <span className="grow" />
        <button className={view.current.yAuto ? 'on' : 'ghost'} onClick={() => ((view.current.yAuto = true), poke())} title="Auto-scale price">
          A
        </button>
        <button className={view.current.follow ? 'on' : 'ghost'} onClick={() => ((view.current.follow = true), poke())} title="Follow the latest bar" aria-label="Follow the latest bar">
          <RotateCw />
        </button>
      </Tools>
      {objOpen && (
        <div className="ptools" style={{ maxHeight: 130, overflow: 'auto' }}>
          {drawings.map((d, i) =>
            d.sym && d.sym !== chosen ? null : (
              <span key={i} className={'chip' + (sel === i ? ' on' : '')} style={{ opacity: d.hidden ? 0.5 : 1 }}>
                <span role="button" tabIndex={0} style={{ cursor: 'pointer', color: d.color }} onClick={() => setSel(i)} onKeyDown={(e) => e.key === 'Enter' && setSel(i)}>
                  {(TOOL_BY_KIND.get(d.kind)?.name ?? OLD_TOOLS[d.kind] ?? d.kind) + (d.text ? `: ${d.text.slice(0, 20)}` : '')} {fmtPx(d.p1)}
                </span>
                <button className="ghost" onClick={() => setDrawings(drawings.map((x, k) => (k === i ? { ...x, hidden: !x.hidden } : x)))}>{d.hidden ? 'show' : 'hide'}</button>
                <button className="ghost" onClick={() => setDrawings(drawings.map((x, k) => (k === i ? { ...x, locked: !x.locked } : x)))}>{d.locked ? 'unlock' : 'lock'}</button>
                <button className="ghost" title="Copy" onClick={() => setDrawings([...drawings, { ...structuredClone(d), alertId: undefined, locked: false }])}>copy</button>
                <button className="ghost" aria-label="Delete drawing" onClick={() => removeDrawing(i)}><XIcon /></button>
              </span>
            ),
          )}
        </div>
      )}
      {tradeOn && <TradeBar s={tradeSes} qty={tQty} setQty={setTQty} after={poke} />}
      {(() => {
        const s = studies.find((x) => x.id === editId);
        if (!s) return null;
        const def = STUDY_BY_ID.get(s.sid);
        const set = (patch: Partial<StudyInst>) => setStudies(studies.map((x) => (x.id === s.id ? { ...x, ...patch } : x)));
        return (
          <div className="ptools">
            <b>{def?.name ?? s.name ?? 'VFL'}</b>
            {def?.params.map((q) => (
              <label key={q.key}>
                {q.label ?? q.key} <Num value={s.params[q.key] ?? q.def} step={Number.isInteger(q.def) ? 1 : 0.1} onChange={(v) => set({ params: { ...s.params, [q.key]: v } })} w={58} />
              </label>
            ))}
            {def && !def.params.length && <span className="dim">no settings</span>}
            {s.sid === 'vfl' && <VflEdit value={s.formula ?? ''} onSave={(formula) => set({ formula, name: formula.slice(0, 28) })} />}
            {def && def.params.length > 0 && <button className="ghost" onClick={() => set({ params: {} })}>defaults</button>}
            <button className="ghost" onClick={() => setEditId(null)}>close</button>
          </div>
        );
      })()}
      {addOpen && (
        <div className="ptools" style={{ alignItems: 'flex-start', maxHeight: '45%', overflow: 'auto' }}>
          <div className="col" style={{ gap: 2 }}>
            <span className="dim" style={{ fontSize: 10 }}>Find a study ({STUDIES.length})</span>
            <input autoFocus placeholder="e.g. squeeze" value={find} onChange={(e) => setFind(e.target.value)} style={{ width: 130 }} />
            <span className="dim" style={{ fontSize: 10 }}>Patterns (heuristic)</span>
            {([['harm', 'Harmonic XABCD'], ['ew', 'Elliott count'], ['fvg', 'Fair value gaps'], ['gap', 'Price gaps'], ['div', 'CVD divergence']] as const).map(([k, lab]) => (
              <Check key={k} v={pats.includes(k)} set={(on) => setPats(on ? [...pats, k] : pats.filter((x) => x !== k))} label={lab} />
            ))}
            <label title="Swing size for harmonic and Elliott patterns">
              swing % <Num value={zzPct} step={0.25} min={0.05} onChange={setZzPct} w={56} />
            </label>
            {pats.includes('gap') && (
              <label title="Smallest gap between one bar's close and the next bar's open">
                gap ≥ <Num value={gapPct} step={0.01} min={0.001} onChange={setGapPct} w={56} /> %
              </label>
            )}
            {pats.includes('div') && (
              <label title={`Bars on either side of a swing: ${divText({ side: 'bearish' } as CvdDivergence)}, or the reverse at lows. Known that many bars later. For an alert: ALERTS, kind "CVD divergence".`}>
                swing bars <Num value={divN} min={2} max={30} onChange={setDivN} w={44} />
              </label>
            )}
            {vpScope !== 'off' && (
              <>
                <span className="dim" style={{ fontSize: 10 }}>Volume profile (est.)</span>
                <Check v={vpNodes} set={setVpNodes} label="HVN, LVN" title="Strongest high- and low-volume nodes" />
                <Check v={vpNaked} set={setVpNaked} label="Naked POCs" title="Points of control of finished sessions, extended until price trades there again" />
              </>
            )}
            <span className="dim" style={{ fontSize: 10 }}>Compare with</span>
            <div className="row" style={{ gap: 4 }}>
              <SymbolPicker value={cmp} onChange={setCmp} />
              {cmp && <button className="ghost" aria-label="Remove comparison" onClick={() => setCmp('')}><XIcon /></button>}
            </div>
          </div>
          <div className="col" style={{ gap: 2 }}>
            <span className="dim" style={{ fontSize: 10 }} title="Days, weeks and months in UTC; volume levels are estimated from 15-minute candles">Important levels</span>
            {([['day', 'Prior day'], ['week', 'Prior week'], ['month', 'Prior month'], ['ib', 'Initial balance'], ['swing', 'Swings + retracements'], ['conf', 'Confluence']] as const).map(([k, lab]) => (
              <Check key={k} v={lv.includes(k)} set={(on) => setLv(on ? [...lv, k] : lv.filter((x) => x !== k))} label={lab} />
            ))}
            {lv.includes('ib') && (
              <label>
                minutes <Num value={ibMin} step={15} min={15} max={720} onChange={setIbMin} w={50} />
              </label>
            )}
            {lv.includes('conf') && (
              <>
                <label title="Levels within this distance of each other count as one place">
                  within % <Num value={confPct} step={0.02} min={0.01} onChange={setConfPct} w={50} />
                </label>
                <label title="Fewest levels that make a zone">
                  at least <Num value={confMin} min={2} max={20} onChange={setConfMin} w={40} />
                </label>
              </>
            )}
          </div>
          {lv.some((k) => k === 'day' || k === 'week' || k === 'month') && (
            <div className="col" style={{ gap: 2 }}>
              <span className="dim" style={{ fontSize: 10 }}>Which levels</span>
              {([['hl', 'High, low'], ['oc', 'Open, close'], ['avg', 'Middle'], ['va', 'POC, value area (est.)'], ['vwap', 'VWAP (est.)'], ['peaks', 'Volume peaks, valleys (est.)'], ['delta', 'Largest delta row (est.)']] as const).map(([k, lab]) => (
                <Check key={k} v={lvKinds.includes(k)} set={(on) => setLvKinds(on ? [...lvKinds, k] : lvKinds.filter((x) => x !== k))} label={lab} />
              ))}
            </div>
          )}
          {Object.entries(studyOptions).filter(([, list]) => !find || list.some((d) => (d.name + ' ' + d.id).toLowerCase().includes(find.toLowerCase()))).map(([cat, list]) => (
            <div key={cat} className="col" style={{ gap: 2 }}>
              <span className="dim" style={{ fontSize: 10 }}>
                {cat}
              </span>
              <div className="row wrap" style={{ gap: 2, maxWidth: 300 }}>
                {list.filter((d) => !find || (d.name + ' ' + d.id).toLowerCase().includes(find.toLowerCase())).map((d) => (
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
            {vflErr && <span className="err" style={{ fontSize: 11 }}>{vflErr}</span>}
          </div>
        </div>
      )}
      <div
        className="canvas-host"
        tabIndex={0}
        aria-label="Price chart. Click a drawing to select it, drag to move it, Delete to remove it, Escape to deselect."
        onKeyDown={(e) => {
          if (e.key === 'Escape' && (tool !== 'none' || view.current.pending)) return cancelTool();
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
        onMouseUp={() => onUp()}
        onContextMenu={(e) => {
          const d = toData(e.nativeEvent.offsetX, e.nativeEvent.offsetY);
          if (!tradeOn || !tradeSes || !d || e.nativeEvent.offsetY > (geo.current?.mainH ?? 0)) return;
          e.preventDefault();
          setMenu({ x: e.clientX, y: e.clientY, price: d.p });
        }}
        onMouseLeave={() => ((mouse.current = null), onUp(false), linkG && setCross(linkG, null), poke())}
        onDoubleClick={() => performance.now() - placed.current > 600 && ((view.current.follow = true), (view.current.yAuto = true), poke())}
      >
        <canvas ref={canvas.ref} style={{ cursor: tool !== 'none' ? 'copy' : 'crosshair' }} role="img" aria-label={`${ctype} chart of ${symbol} ${interval}${showTable ? ' — data table below' : " — enable 'table' for a text version"}`} />
        {err && <div className="overlay-msg err">{err}</div>}
        {!candles.length && !err && <div className="overlay-msg">Loading history…</div>}
      </div>
      {evMenu && (
        <>
          <div style={{ position: 'fixed', inset: 0, zIndex: 110 }} onClick={() => setEvMenu(null)} onContextMenu={(e) => (e.preventDefault(), setEvMenu(null))} />
          <div className="menu" style={{ left: Math.min(evMenu.x, window.innerWidth - 380), top: Math.max(0, Math.min(evMenu.y - 20, window.innerHeight - 60 - Math.min(6, evMenu.list.length) * 70)), maxWidth: 370 }} onClick={() => setEvMenu(null)}>
            {evMenu.list.slice(0, 6).map((e) => (
              <div key={e.id} style={{ padding: '4px 8px' }}>
                <div style={{ fontSize: 11 }}>
                  <span className="dim">{new Date(e.t).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })} · {e.from}</span>
                  <br />
                  {e.link ? <a href={e.link} target="_blank" rel="noreferrer">{e.title}</a> : e.title}
                  {e.note && <span className="dim"> {e.note}</span>}
                </div>
                <button className="ghost" onClick={() => setDrawings([...drawings, { sym: chosen, kind: 'avwap', t1: barTime(e.t), p1: priceAt(e.t) }])}>Anchor VWAP here</button>
              </div>
            ))}
          </div>
        </>
      )}
      {menu && tradeSes && (
        <>
          <div style={{ position: 'fixed', inset: 0, zIndex: 110 }} onClick={() => setMenu(null)} onContextMenu={(e) => (e.preventDefault(), setMenu(null))} />
          <div className="menu" style={{ left: Math.min(menu.x, window.innerWidth - 260), top: Math.max(0, Math.min(menu.y, window.innerHeight - 300)) }} onClick={() => (setMenu(null), poke())}>
            <TradeMenuItems s={tradeSes} price={menu.price} qty={tQty} />
          </div>
        </>
      )}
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

function VflEdit({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  const err = validate(v);
  return (
    <>
      <input aria-label="Formula" value={v} onChange={(e) => setV(e.target.value)} style={{ width: 300, fontFamily: 'var(--mono)' }} />
      <button disabled={!!err || v === value} onClick={() => onSave(v)}>apply</button>
      {err && <span className="err" style={{ fontSize: 11 }}>{err}</span>}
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

/** VWAP deviation bands: drawn like their VWAP, only fainter */
const isBand = (sid: string, key: string) => (sid === 'vwap' || sid === 'wvwap') && key !== 'vwap';

/** size tiers at the largest 0.5, 0.2, 0.05 and 0.01 % of `sizes` */
function autoTiers(sizes: number[]): number[] {
  if (sizes.length < 200) return [];
  const s = sizes.sort((a, b) => a - b);
  return [...new Set([0.995, 0.998, 0.9995, 0.9999].map((q) => s[Math.min(s.length - 1, Math.floor(q * s.length))]))];
}

/** round a box size to 1, 2, 2.5 or 5 × 10ⁿ so P&F levels are readable prices */
function niceBox(x: number): number {
  if (!(x > 0)) return 1;
  const e = Math.pow(10, Math.floor(Math.log10(x)));
  const m = x / e;
  return (m < 1.5 ? 1 : m < 2.25 ? 2 : m < 3.75 ? 2.5 : m < 7.5 ? 5 : 10) * e;
}
