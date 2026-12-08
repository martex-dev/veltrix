import { useEffect, useRef } from 'react';
import type { PanelProps } from './registry';
import { useCanvas, useRaf, useSession, useSetting, useVersion } from '../hooks';
import { C, MONO, clear, hline, axisLabel } from '../canvas/draw';
import { profileFromTrades, tpoFromTrades, TPO_LETTERS, splitSegments, poorExtremes, ibExtensions, profileMeanSd, peaksValleys, volumeSegments, swingStart } from '../../engines/profile';
import { fmtPrice, fmtSize } from '../../core/format';
import { Badge, Check, Num, Seg, SymbolPicker, DataTable, Tools } from '../components/common';
import { setPanelSymbol, useSymbol, useWS } from '../../workspace/store';

export default function ProfilePanel({ p, update }: PanelProps) {
  const symbol = useSymbol(p);
  const { s, err } = useSession(symbol);
  const st = p.settings;
  // Sierra VbP "volume bar calculation": total / bid (sell aggressor) / ask (buy aggressor) / delta; or TPO
  const [kind, setKind] = useSetting<'volume' | 'bid' | 'ask' | 'delta' | 'tpo'>(st, update, 'kind', 'volume');
  const [sdBands, setSdBands] = useSetting(st, update, 'sdBands', false);
  const [tpoExtras, setTpoExtras] = useSetting(st, update, 'tpoExtras', true);
  const [period, setPeriod] = useSetting<'session' | 'hours' | 'anchor' | 'split' | 'swing'>(st, update, 'period', 'hours');
  const [swingPct, setSwingPct] = useSetting(st, update, 'swingPct', 0.3); // zig-zag reversal % for swing profiles
  const [splitBy, setSplitBy] = useSetting<'time' | 'volume'>(st, update, 'splitBy', 'time');
  const [splitVol, setSplitVol] = useSetting(st, update, 'splitVol', 500); // base units per profile (Sierra "Specified Volume")
  const [pvSens, setPvSens] = useSetting(st, update, 'pvSens', 0); // 0 = smoothed HVN/LVN, N = Sierra peaks & valleys ±N rows
  // split profiles: one profile per `splitMin` period; `merges` = [firstPeriodStart, lastPeriodStart] ranges drawn as one composite
  const [splitMin, setSplitMin] = useSetting(st, update, 'splitMin', 30);
  const [merges, setMerges] = useSetting<[number, number][]>(st, update, 'merges', []);
  const segHit = useRef<{ x0: number; x1: number; from: number; to: number; periods: number[] }[]>([]);
  const anchorP = useRef<number | null>(null);
  const [anchor, setAnchor] = useSetting(st, update, 'anchor', new Date(Date.now() - 2 * 3600_000).toISOString().slice(0, 16));
  const [hours, setHours] = useSetting(st, update, 'hours', 1);
  const [rows, setRows] = useSetting(st, update, 'rows', 80);
  const [va, setVa] = useSetting(st, update, 'va', 70);
  const [tpoMin, setTpoMin] = useSetting(st, update, 'tpoMin', 5);
  const [showTable, setShowTable] = useSetting(st, update, 'table', false);
  const lastVp = useRef<{ vp: ReturnType<typeof profileFromTrades>; tick: number } | null>(null);
  // refresh the toolbar's trade count about once a second
  useVersion(() => Math.floor((s?.store.length ?? 0) / 500), 1000);
  const canvas = useCanvas(() => poke());
  let last = 0;
  const poke = useRaf(
    () => draw(),
    () => {
      if (Date.now() - last > 1000) {
        last = Date.now();
        return true;
      }
      return false;
    },
    2,
  );

  // the price under the pointer here or in a linked panel: a line over the canvas, so the profile need not be redrawn
  const geo = useRef<{ top: number; hiR: number; step: number; rh: number; nR: number; tick: number } | null>(null);
  const cross = useRef<HTMLDivElement>(null);
  const showCross = (price: number, own: boolean) => {
    const g = geo.current,
      el = cross.current;
    if (!el) return;
    const i = g && price > 0 ? Math.round((g.hiR - Math.floor(price / g.tick / g.step) * g.step) / g.step) : -1;
    if (!g || i < 0 || i >= g.nR) return void (el.style.display = 'none');
    const row = lastVp.current?.vp.rows.get(g.hiR - i * g.step);
    el.style.cssText = `display:block;top:${g.top + i * g.rh}px;height:${Math.max(2, g.rh)}px`;
    el.className = own ? 'rowcross own' : 'rowcross';
    el.firstElementChild!.textContent = `${fmtPrice(price, g.tick)}${row ? `  volume ${fmtSize(row.vol)}  delta ${fmtSize(row.buy - row.sell)}` : ''}`;
  };
  useEffect(() => {
    if (!p.link) return;
    return useWS.subscribe((x, o) => {
      const c = x.crosshair[p.link];
      if (c !== o.crosshair[p.link] && c?.src !== p.id) showCross(c?.price ?? 0, false);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.link, p.id]);
  const onHover = (y: number | null) => {
    const g = geo.current;
    const i = g && y !== null ? Math.floor((y - g.top) / g.rh) : -1;
    const price = g && i >= 0 && i < g.nR ? (g.hiR - i * g.step + (g.step - 1) / 2) * g.tick : 0;
    showCross(price, true);
    if (p.link) useWS.getState().setCrosshair(p.link, price ? { t: 0, price, src: p.id } : null);
  };

  function draw() {
    const ci = canvas.get();
    if (!ci) return;
    const { ctx, w, h } = ci;
    clear(ctx, w, h);
    if (!s || !s.store.length) {
      ctx.fillStyle = C.tx3;
      ctx.font = `12px Inter`;
      ctx.fillText(s?.backfill.state === 'running' ? `Loading trade history… ${s.backfill.count.toLocaleString()}` : 'Waiting for trades…', 16, 26);
      return;
    }
    const tick = s.inst.tickSize;
    const now = s.now();
    const sw = period === 'swing' ? swingStart(s.store, s.store.firstTs(), swingPct / 100) : null;
    const t0 = period === 'session' ? Math.floor(now / 86400000) * 86400000 : period === 'anchor' ? new Date(anchor).getTime() : period === 'swing' ? (sw ? sw.t : s.store.firstTs()) : now - hours * 3600_000;
    // honesty: the profile only covers trades loaded in this session
    const loadedFrom = s.store.firstTs();
    const partial = t0 < loadedFrom;
    // price range → step so that the profile has ~`rows` rows
    let lo = Infinity,
      hi = -Infinity;
    for (let k = s.store.lowerBound(t0); k < s.store.length; k++) {
      const pr = s.store.price[s.store.idx(k)];
      lo = Math.min(lo, pr);
      hi = Math.max(hi, pr);
    }
    if (!isFinite(lo)) return;
    const step = Math.max(1, Math.round((hi - lo) / tick / rows));
    const axW = 66;
    const plotW = w - axW;
    const loR = Math.floor(lo / tick / step) * step,
      hiR = Math.floor(hi / tick / step) * step;
    const nR = (hiR - loR) / step + 1;
    const rh = Math.max(2, Math.min(18, (h - 30) / nR));
    const top = (h - nR * rh) / 2;
    const Y = (r: number) => top + ((hiR - r) / step) * rh;
    geo.current = { top, hiR, step, rh, nR, tick };
    ctx.font = `10px ${MONO}`;
    if (period === 'split') {
      geo.current = null; // several profiles with rows of their own
      drawSplit(ctx, w, h, tick);
      return;
    }
    if (kind === 'tpo') {
      const t = tpoFromTrades(s.store, t0, now, tick, step, tpoMin * 60_000, 2, va / 100);
      const cw = Math.max(5, Math.min(11, plotW / Math.max(1, Math.max(...[...t.rows.values()].map((a) => a.length)) + 2)));
      for (const [r, arr] of t.rows) {
        const y = Y(r);
        const inVa = r <= t.vah && r >= t.val;
        arr.forEach((per, k) => {
          ctx.fillStyle = r === t.poc ? C.acc2 : inVa ? `hsl(${170 + (per / Math.max(1, t.periods)) * 90},60%,${inVa ? 55 : 35}%)` : '#3c4757';
          if (rh >= 9) {
            ctx.textBaseline = 'middle';
            ctx.textAlign = 'left';
            ctx.fillText(TPO_LETTERS[per % TPO_LETTERS.length], 6 + k * cw, y + rh / 2);
          } else ctx.fillRect(6 + k * cw, y + 0.5, cw - 1, rh - 1);
        });
        if (t.singlePrints.includes(r)) {
          ctx.fillStyle = C.vio;
          ctx.fillRect(1, y, 3, rh - 1);
        }
      }
      // IB
      if (isFinite(t.ibHigh)) {
        ctx.fillStyle = C.info;
        ctx.fillRect(plotW - 4, Y(t.ibHigh), 3, Y(t.ibLow) - Y(t.ibHigh) + rh);
      }
      for (const [lab, r, col] of [['POC', t.poc, C.acc2], ['VAH', t.vah, C.info], ['VAL', t.val, C.info]] as const) {
        hline(ctx, Y(r) + rh / 2, 0, plotW, col, [4, 3]);
        axisLabel(ctx, plotW + 1, Y(r) + rh / 2, `${lab} ${fmtPrice(r * tick, tick)}`, col, '#000', axW - 2);
      }
      if (tpoExtras) {
        // Sierra TPO: poor high / poor low (no single-print excess at the extreme) and IB extension levels
        const pe = poorExtremes(t);
        ctx.font = `9px ${MONO}`;
        for (const [r, lab] of [
          [pe.poorHigh, 'poor high'],
          [pe.poorLow, 'poor low'],
        ] as const) {
          if (r == null) continue;
          hline(ctx, Y(r) + rh / 2, 0, plotW, C.acc2, [6, 2]);
          ctx.fillStyle = C.acc2;
          ctx.textAlign = 'right';
          ctx.fillText(lab, plotW - 8, Y(r) + rh / 2 - 3);
        }
        for (const x of ibExtensions(t)) {
          for (const [lv, sgn] of [
            [x.up, '+'],
            [x.dn, '−'],
          ] as const) {
            const y = Y(lv - step / 2) + rh / 2; // level is a price index; Y() expects a row bottom
            if (y < 0 || y > h) continue;
            hline(ctx, y, plotW * 0.6, plotW - 6, 'rgba(122,167,217,0.45)', [2, 3]);
            ctx.fillStyle = C.info;
            ctx.textAlign = 'right';
            ctx.fillText(`IB ${sgn}${x.pct}%`, plotW * 0.6 - 2, y + 3);
          }
        }
        ctx.font = `10px ${MONO}`;
      }
      ctx.fillStyle = C.tx3;
      ctx.textAlign = 'left';
      ctx.fillText(`${t.periods} periods × ${tpoMin}m · IB=${TPO_LETTERS[0]}${TPO_LETTERS[1]} · single prints ${t.singlePrints.length}`, 6, h - 8);
      return;
    }
    const vp = profileFromTrades(s.store, t0, now, tick, step, va / 100);
    lastVp.current = { vp, tick };
    let maxD = 0,
      sideMax = 0;
    for (const r of vp.rows.values()) {
      maxD = Math.max(maxD, Math.abs(r.buy - r.sell));
      sideMax = Math.max(sideMax, kind === 'bid' ? r.sell : r.buy);
    }
    for (const [r, row] of vp.rows) {
      const y = Y(r);
      const inVa = r <= vp.vah && r >= vp.val;
      if (kind !== 'delta') {
        const val = kind === 'bid' ? row.sell : kind === 'ask' ? row.buy : row.vol;
        const wv = (val / (kind === 'volume' ? vp.maxVol : sideMax || 1)) * (plotW - 8);
        ctx.fillStyle = kind === 'bid' ? C.sellA(inVa ? 0.6 : 0.3) : kind === 'ask' ? C.buyA(inVa ? 0.6 : 0.3) : r === vp.poc ? 'rgba(217,171,88,0.85)' : inVa ? 'rgba(122,167,217,0.55)' : 'rgba(122,167,217,0.25)';
        ctx.fillRect(4, y + 0.5, wv, rh - 1);
        if (kind === 'volume') {
          ctx.fillStyle = C.buyA(0.6);
          ctx.fillRect(4, y + rh - 2.5, wv * (row.buy / row.vol), 2);
        }
        if (rh >= 11) {
          ctx.fillStyle = C.tx2;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(fmtSize(val), 8 + wv, y + rh / 2);
        }
      } else {
        const d = row.buy - row.sell;
        const mid = plotW / 2;
        const wv = maxD ? (Math.abs(d) / maxD) * (mid - 6) : 0;
        ctx.fillStyle = d >= 0 ? C.buyA(0.7) : C.sellA(0.7);
        ctx.fillRect(d >= 0 ? mid : mid - wv, y + 0.5, wv, rh - 1);
      }
    }
    if (sdBands) {
      // Sierra VbP mean price and standard-deviation bands (volume weighted)
      const ms = profileMeanSd(vp);
      if (isFinite(ms.mean))
        for (const [k, col] of [
          [0, 'rgba(255,214,102,0.9)'],
          [1, 'rgba(255,214,102,0.55)'],
          [-1, 'rgba(255,214,102,0.55)'],
          [2, 'rgba(255,214,102,0.3)'],
          [-2, 'rgba(255,214,102,0.3)'],
        ] as const) {
          const lv = ms.mean + k * ms.sd; // price-index units
          const y = top + ((hiR + step - lv) / step) * rh;
          if (y < 0 || y > h) continue;
          hline(ctx, y, 0, plotW, col, k ? [3, 3] : []);
          ctx.fillStyle = col;
          ctx.textAlign = 'left';
          ctx.font = `9px ${MONO}`;
          ctx.fillText(k ? `${k > 0 ? '+' : '−'}${Math.abs(k)}σ` : 'mean', 4, y - 2);
          ctx.font = `10px ${MONO}`;
        }
    }
    const pv = pvSens > 0 ? peaksValleys(vp, pvSens) : { peaks: vp.hvn, valleys: vp.lvn };
    for (const r of pv.peaks) hline(ctx, Y(r) + rh / 2, 0, plotW, 'rgba(157,143,224,0.5)', [2, 2]);
    for (const r of pv.valleys) hline(ctx, Y(r) + rh / 2, 0, plotW, 'rgba(255,111,168,0.4)', [1, 3]);
    for (const [lab, r, col] of [['POC', vp.poc, C.acc2], ['VAH', vp.vah, C.info], ['VAL', vp.val, C.info]] as const) {
      hline(ctx, Y(r) + rh / 2, 0, plotW, col, [4, 3]);
      axisLabel(ctx, plotW + 1, Y(r) + rh / 2, fmtPrice(r * tick, tick), col, '#000', axW - 2);
    }
    const lastPx = s.store.price[s.store.idx(s.store.length - 1)];
    axisLabel(ctx, plotW + 1, Y(Math.floor(lastPx / tick / step) * step) + rh / 2, fmtPrice(lastPx, tick), C.acc, '#000', axW - 2);
    ctx.fillStyle = C.tx3;
    ctx.textAlign = 'left';
    ctx.fillText(`vol ${fmtSize(vp.total)} · ${step}t rows · ${pvSens > 0 ? `peaks ${pv.peaks.length} / valleys ${pv.valleys.length} (±${pvSens} rows)` : `HVN ${pv.peaks.length} (violet) · LVN ${pv.valleys.length} (pink)`}`, 6, h - 8);
    if (period === 'swing') {
      ctx.fillStyle = C.vio;
      ctx.fillText(sw ? `swing profile since ${new Date(sw.t).toLocaleTimeString()} (${sw.dir > 0 ? 'up-leg from low' : 'down-leg from high'} ${fmtPrice(sw.price, tick)}, ${swingPct}% zig-zag)` : `no ${swingPct}% swing confirmed in the loaded trades — profile of everything loaded`, 6, h - 20);
    }
    if (partial) {
      ctx.fillStyle = C.acc2;
      ctx.fillText(`⚠ anchor precedes loaded trades — profile starts ${new Date(loadedFrom).toLocaleTimeString()}`, 6, 14);
    }
  }

  /** split mode: one profile per period (Sierra/MotiveWave split profiles); merged ranges form composites */
  function drawSplit(ctx: CanvasRenderingContext2D, w: number, h: number, tick: number) {
    if (!s) return;
    const len = Math.max(1, splitMin) * 60_000;
    const now = s.now();
    const first = s.store.firstTs();
    const segs = splitBy === 'volume' ? volumeSegments(s.store, first, splitVol, 24) : splitSegments(first, now, len, merges, 24);
    if (!segs.length) return;
    let lo = Infinity,
      hi = -Infinity;
    for (let k = s.store.lowerBound(segs[0].from); k < s.store.length; k++) {
      const pr = s.store.price[s.store.idx(k)];
      if (pr < lo) lo = pr;
      if (pr > hi) hi = pr;
    }
    if (!isFinite(lo)) return;
    const step = Math.max(1, Math.round((hi - lo) / tick / rows));
    const axW = 66,
      headH = 16;
    const plotW = w - axW;
    const loR = Math.floor(lo / tick / step) * step,
      hiR = Math.floor(hi / tick / step) * step;
    const nR = (hiR - loR) / step + 1;
    const rh = Math.max(1, Math.min(14, (h - headH - 22) / nR));
    const top = headH + 4;
    const Y = (r: number) => top + ((hiR - r) / step) * rh;
    const nP = segs.reduce((a, g) => a + g.periods.length, 0);
    const pw = plotW / nP;
    let x = 0;
    segHit.current = [];
    ctx.font = `9px ${MONO}`;
    for (const sg of segs) {
      const cw = pw * sg.periods.length;
      const vp = profileFromTrades(s.store, sg.from, Math.min(sg.to, now + 1), tick, step, va / 100);
      const merged = sg.periods.length > 1;
      if (merged) {
        ctx.fillStyle = 'rgba(157,143,224,0.06)';
        ctx.fillRect(x, 0, cw, h);
      }
      for (const [r, row] of vp.rows) {
        const y = Y(r);
        const inVa = r <= vp.vah && r >= vp.val;
        const wv = vp.maxVol ? (row.vol / vp.maxVol) * (cw - 6) : 0;
        ctx.fillStyle = r === vp.poc ? 'rgba(217,171,88,0.85)' : inVa ? 'rgba(122,167,217,0.55)' : 'rgba(122,167,217,0.25)';
        ctx.fillRect(x + 2, y, wv, Math.max(1, rh - (rh > 3 ? 1 : 0)));
      }
      if (isFinite(vp.poc)) hline(ctx, Y(vp.poc) + rh / 2, x, x + cw, C.acc2, [2, 2]);
      ctx.strokeStyle = C.grid2;
      ctx.beginPath();
      ctx.moveTo(x + cw - 0.5, 0);
      ctx.lineTo(x + cw - 0.5, h);
      ctx.stroke();
      ctx.fillStyle = merged ? C.vio : C.tx3;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const t0 = new Date(sg.from);
      ctx.fillText(`${merged ? '⊕ ' : ''}${t0.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`, x + 3, 8);
      segHit.current.push({ x0: x, x1: x + cw, from: sg.from, to: sg.to, periods: sg.periods });
      x += cw;
    }
    const lastPx = s.store.price[s.store.idx(s.store.length - 1)];
    axisLabel(ctx, plotW + 1, Y(Math.floor(lastPx / tick / step) * step) + rh / 2, fmtPrice(lastPx, tick), C.acc, '#000', axW - 2);
    for (const r of [hiR, loR]) axisLabel(ctx, plotW + 1, Y(r) + rh / 2, fmtPrice(r * tick, tick), C.tx3, '#000', axW - 2);
    ctx.fillStyle = C.tx3;
    ctx.textAlign = 'left';
    ctx.fillText(splitBy === 'volume' ? `one profile per ${fmtSize(splitVol)} ${s.inst.base} traded (Sierra "specified volume") · last one still filling` : `${splitMin}m split profiles · each scaled to its own max · click a period then shift-click another to merge · click a merged (⊕) profile to split it`, 6, h - 7);
    if (splitBy === 'time' && segs[0].from < first) {
      ctx.fillStyle = C.acc2;
      ctx.fillText(`⚠ first period starts before loaded trades (${new Date(first).toLocaleTimeString()})`, 6, h - 18);
    }
  }

  const onSplitClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (period !== 'split' || splitBy !== 'time') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const hit = segHit.current.find((h) => x >= h.x0 && x < h.x1);
    if (!hit) return;
    if (hit.periods.length > 1 && !e.shiftKey) {
      // unmerge
      setMerges(merges.filter(([a]) => a !== hit.periods[0]));
      anchorP.current = null;
    } else if (e.shiftKey && anchorP.current != null) {
      const a = Math.min(anchorP.current, hit.periods[0]),
        b = Math.max(anchorP.current, hit.periods[hit.periods.length - 1]);
      // a new merge absorbs any overlapping one
      setMerges([...merges.filter(([x0, x1]) => x1 < a || x0 > b), [a, b]]);
      anchorP.current = null;
    } else anchorP.current = hit.periods[0];
    poke();
  };

  return (
    <>
      <Tools>
        <SymbolPicker value={symbol} onChange={(id) => setPanelSymbol(p, id)} />
        <Badge kind="calculated" />
        <Seg value={kind} options={['volume', 'bid', 'ask', 'delta', 'tpo']} onChange={(v) => (setKind(v), poke())} labels={{ volume: 'Volume', bid: 'Bid', ask: 'Ask', delta: 'Delta', tpo: 'TPO' }} />
        {kind !== 'tpo' && kind !== 'delta' && period !== 'split' && <Check v={sdBands} set={setSdBands} label="σ" title="Volume-weighted mean price with ±1σ / ±2σ bands (Sierra VbP)" />}
        {kind === 'tpo' && period !== 'split' && <Check v={tpoExtras} set={setTpoExtras} label="poor/IB ext" title="Poor high/low (≥ 2 TPOs at the extreme) and initial-balance extensions at 50/100/150/200%" />}
        <Seg value={period} options={['hours', 'session', 'anchor', 'swing', 'split']} onChange={setPeriod} labels={{ hours: 'Last N h', session: 'UTC day', anchor: 'Anchored', swing: 'Swing', split: 'Split' }} />
        {period === 'swing' && (
          <label title="Zig-zag reversal: the profile starts at the last confirmed swing high/low (Sierra VbP 'Based on Zig Zag', DeepCharts Deep Swing Profile)">
            zz <Num value={swingPct} step={0.05} min={0.05} max={10} w={44} onChange={setSwingPct} />%
          </label>
        )}
        {period === 'split' && (
          <>
            <Seg value={splitBy} options={['time', 'volume']} onChange={setSplitBy} labels={{ time: 'by time', volume: 'by volume' }} />
            {splitBy === 'time' ? (
              <label title="period length of each split profile">
                <Num value={splitMin} min={1} max={1440} w={44} onChange={(v) => (setSplitMin(v), setMerges([]))} />m
              </label>
            ) : (
              <label title="traded volume per profile (base units)">
                <Num value={splitVol} min={0.001} step={50} w={60} onChange={setSplitVol} />
              </label>
            )}
            {splitBy === 'time' && merges.length > 0 && <button onClick={() => setMerges([])}>unmerge all</button>}
          </>
        )}
        {period !== 'split' && kind !== 'tpo' && kind !== 'delta' && (
          <label title="Peaks & valleys sensitivity in rows (Sierra VbP); 0 = smoothed HVN/LVN">
            P/V± <Num value={pvSens} min={0} max={20} w={36} onChange={setPvSens} />
          </label>
        )}
        {period === 'hours' && <Num value={hours} step={0.25} min={0.25} max={24} w={50} onChange={setHours} />}
        {period === 'anchor' && <input type="datetime-local" value={anchor} onChange={(e) => (setAnchor(e.target.value), poke())} title="Anchor: profile from this time to now" />}
        <label>
          rows <Num value={rows} min={10} max={400} w={50} onChange={setRows} />
        </label>
        <label>
          VA <Num value={va} min={10} max={99} w={42} onChange={setVa} />%
        </label>
        {kind === 'tpo' && (
          <label>
            period <Num value={tpoMin} min={1} max={60} w={42} onChange={setTpoMin} />m
          </label>
        )}
        <Check v={showTable} set={setShowTable} label="table" title="Show the profile as an accessible data table" />
        <span className="dim" title="Profiles are computed from trades loaded in this session (live + backfill)">
          {s ? `${s.store.length.toLocaleString()} trades` : ''}
        </span>
      </Tools>
      <div className="canvas-host" onClick={onSplitClick} onMouseMove={(e) => onHover(e.nativeEvent.offsetY)} onMouseLeave={() => onHover(null)}>
        <canvas ref={canvas.ref} role="img" aria-label={`${kind} profile chart${showTable ? ' — data table below' : ' — enable "table" for a text version'}`} />
        <div ref={cross} className="rowcross" style={{ display: 'none' }}>
          <span />
        </div>
        {err && <div className="overlay-msg err">{err}</div>}
      </div>
      {showTable && lastVp.current && (() => {
        const { vp, tick } = lastVp.current;
        const rows = [...vp.rows.entries()].sort((a, b) => b[0] - a[0]).map(([r, x]) => [fmtPrice(r * tick, tick), fmtSize(x.vol), fmtSize(x.buy), fmtSize(x.sell), fmtSize(x.buy - x.sell)]);
        return <DataTable caption={`Volume profile, ${vp.rows.size} rows — POC ${fmtPrice(vp.poc * tick, tick)}, value area ${fmtPrice(vp.val * tick, tick)}–${fmtPrice(vp.vah * tick, tick)}`} columns={['Price', 'Volume', 'Bought', 'Sold', 'Delta']} rows={rows} mark={(r) => (r[0] === fmtPrice(vp.poc * tick, tick) ? 'point of control' : undefined)} />;
      })()}
    </>
  );
}
