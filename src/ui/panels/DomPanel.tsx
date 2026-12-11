import { isAggregate } from '../../data/instruments';
import { useEffect, useRef, useState } from 'react';
import { RangeProfile } from '../../engines/dom';
import { fitColumns, ladderOrder, ordersInRow } from '../../engines/ladder';
import type { PanelProps } from './registry';
import { useCanvas, useLinkedCrosshair, useRaf, useSession, useSetting, useVersion } from '../hooks';
import { C, MONO, SANS, clear } from '../canvas/draw';
import { fmtPrice } from '../../core/format';
import { Badge, Check, Num, Seg, SymbolPicker, DataTable, Tools } from '../components/common';
import { setPanelSymbol, useSymbol, useWS } from '../../workspace/store';
import { paper } from '../../paper/instance';
import { LadderTrade } from '../trade';
import { bookBalance } from '../../engines/ladder';
import { orderBookImbalance } from '../../engines/orderflow';

/** DOM column catalogue (Sierra Chart Trading DOM / Jigsaw Depth & Sales / MotiveWave DOM) */
export const DOM_COLUMNS: Record<string, { label: string; title: string; w: number }> = {
  orders: { label: 'Ord', title: 'Your working SIMULATED orders at price (click bid/ask to place)', w: 34 },
  psBid: { label: 'P/S', title: 'Bid pulling(−)/stacking(+) over the window, net of executions', w: 46 },
  volBid: { label: 'Sold', title: 'Session volume traded at bid (sell aggressors)', w: 50 },
  curBid: { label: 'CurB', title: 'Current traded at bid since price last arrived', w: 44 },
  recBid: { label: 'RecB', title: 'Recent traded at bid (timeout window)', w: 44 },
  bid: { label: 'Bid', title: 'Resting bid size (L2)', w: 64 },
  price: { label: 'Price', title: 'Price', w: 74 },
  ask: { label: 'Ask', title: 'Resting ask size (L2)', w: 64 },
  recAsk: { label: 'RecA', title: 'Recent traded at ask (timeout window)', w: 44 },
  curAsk: { label: 'CurA', title: 'Current traded at ask since price last arrived', w: 44 },
  volAsk: { label: 'Bought', title: 'Session volume traded at ask (buy aggressors)', w: 50 },
  psAsk: { label: 'P/S', title: 'Ask pulling(−)/stacking(+) over the window, net of executions', w: 46 },
  delta: { label: 'Δ', title: 'Session ask − bid volume at price', w: 46 },
  snapBid: { label: 'SnapB', title: 'Snapshot (Jigsaw) / Quotes Delta (Bookmap): bid size change since the inside last moved; + stacked, − pulled', w: 46 },
  snapAsk: { label: 'SnapA', title: 'Snapshot: ask size change since the inside last moved; + stacked, − pulled', w: 46 },
  ltq: { label: 'LTQ', title: 'Last traded quantity at the price (green = buy aggressor, red = sell)', w: 44 },
  nTr: { label: '#Tr', title: 'Number of trades at the price this session (Bookmap STC)', w: 38 },
  nOrd: { label: '#Ord', title: 'Number of resting orders at the level (OKX publishes it live; Coinbase via MBO snapshot)', w: 40 },
  maxOrd: { label: 'MaxOrd', title: 'Largest single resting order at the level (Coinbase market-by-order snapshot)', w: 54 },
  profile: { label: 'VP', title: 'Session volume profile', w: 60 },
  vps: { label: 'VPS', title: 'DOM Pro split profile: volume SOLD at price since the last range reset (see "range" setting)', w: 50 },
  vpb: { label: 'VPB', title: 'DOM Pro split profile: volume BOUGHT at price since the last range reset', w: 50 },
  vpd: { label: 'VPD', title: 'DOM Pro split profile delta (VPB − VPS) since the last range reset', w: 50 },
  piq: { label: 'PIQ', title: 'Position in queue of your simulated limit orders: displayed size still ahead of them (MBP queue model)', w: 50 },
};
const DEFAULT_COLS = ['orders', 'psBid', 'curBid', 'bid', 'price', 'ask', 'curAsk', 'psAsk', 'profile'];

function fq(v: number) {
  const a = Math.abs(v);
  if (a < 1e-9) return '';
  if (a >= 10000) return (v / 1000).toFixed(0) + 'K';
  if (a >= 1000) return (v / 1000).toFixed(1) + 'K';
  if (a >= 100) return v.toFixed(0);
  if (a >= 10) return v.toFixed(1);
  if (a >= 1) return v.toFixed(2);
  return v.toFixed(3);
}

export default function DomPanel({ p, update }: PanelProps) {
  const symbol = useSymbol(p);
  const { s, err } = useSession(symbol);
  const st = p.settings;
  const [cols, setCols] = useSetting<string[]>(st, update, 'cols', DEFAULT_COLS);
  const [group, setGroup] = useSetting(st, update, 'group', 1);
  const [rowH, setRowH] = useSetting(st, update, 'rowH', 16);
  const [psWin, setPsWin] = useSetting(st, update, 'psWin', 30);
  const [recentS, setRecentS] = useSetting(st, update, 'recent', 5);
  const [comp, setComp] = useSetting(st, update, 'comp', true);
  const [qty, setQty] = useSetting(st, update, 'qty', 0.01);
  const [hl, setHl] = useSetting(st, update, 'hl', 0); // highlight depth ≥
  const [hlPct, setHlPct] = useSetting(st, update, 'hlPct', 0); // DOM Pro: highlight depth ≥ % of the average visible depth (0 = off)
  const [rangeTicks, setRangeTicks] = useSetting(st, update, 'rangeTicks', 0); // DOM Pro split profile range reset (0 = session)
  const [showTable, setShowTable] = useSetting(st, update, 'table', false);
  // DOM Pro execution helpers (simulated): limit orders N ticks further from the market than the click; one order per side/type
  const [bar, setBar] = useSetting(st, update, 'bar', true);
  const [balN, setBalN] = useSetting(st, update, 'balN', 10); // levels per side in the balance bar, 0 = off
  const balH = balN > 0 ? 20 : 0;
  const footH = (meters: boolean) => (meters ? 66 : 30) + balH;
  const [clickOff, setClickOff] = useSetting(st, update, 'clickOff', 0);
  const [oneClickMove, setOneClickMove] = useSetting(st, update, 'oneClickMove', false);
  useVersion(() => (showTable ? Math.floor(Date.now() / 1000) : 0), 1000);
  const rp = useRef<RangeProfile | null>(null);
  useEffect(() => {
    if (!s) return;
    // rebuild from the session's trades, then follow live
    const r = new RangeProfile(rangeTicks);
    s.store.forEach((ts, p, sz, sd) => r.add(ts, Math.round(p / s.inst.tickSize), sz, sd > 0 ? 1 : -1));
    rp.current = r;
    const off = s.on('trade', (t) => rp.current === r && r.add(t.ts, Math.round(t.price / s.inst.tickSize), t.size, t.side === 'buy' ? 1 : -1));
    return () => off();
  }, [s, rangeTicks]);
  const [snapMode, setSnapMode] = useSetting<'delta' | 'raw'>(st, update, 'snapMode', 'delta');
  const [snapMin, setSnapMin] = useSetting(st, update, 'snapMin', 0);
  const [clearMs, setClearMs] = useSetting(st, update, 'clearMs', 2500);
  const [meters, setMeters] = useSetting(st, update, 'meters', true);
  const [meterLv, setMeterLv] = useSetting(st, update, 'meterLv', 5);
  const [showCfg, setShowCfg] = useState(false);
  const [mboOn, setMboOn] = useState(false);
  const view = useRef({ center: NaN, scroll: 0 });
  const mouse = useRef<{ x: number; y: number } | null>(null);
  const layout = useRef<{ key: string; x: number; w: number }[]>([]);

  if (s) {
    s.dom.opts.pullStackWindowMs = psWin * 1000;
    s.dom.opts.recentTimeoutMs = recentS * 1000;
    s.dom.opts.compensateTrades = comp;
    s.dom.opts.snapshotMode = snapMode;
    s.dom.opts.clearTradesMs = clearMs;
  }

  const canvas = useCanvas(() => poke());
  let lastV = -1;
  const poke = useRaf(
    () => draw(),
    () => {
      const v = (s?.version ?? 0) + paper.version;
      if (v !== lastV) {
        lastV = v;
        return true;
      }
      return false;
    },
    24,
  );
  useLinkedCrosshair(p.link, p.id, poke);

  function rowOf(pi: number) {
    return Math.floor(pi / group) * group;
  }

  function draw() {
    const ci = canvas.get();
    if (!ci) return;
    const { ctx, w, h } = ci;
    clear(ctx, w, h);
    if (!s || !s.book.ready) {
      ctx.fillStyle = C.tx3;
      ctx.font = `12px ${SANS}`;
      ctx.fillText(s && !s.book.ready && s.kind === 'replay' ? 'This replay has no order-book data (trades only).' : 'Waiting for order book…', 14, 30);
      return;
    }
    const tick = s.inst.tickSize;
    const headH = 18,
      footAll = footH(meters);
    const bodyH = h - headH - footAll;
    const nRows = Math.floor(bodyH / rowH);
    const b = s.book,
      d = s.dom;
    const mid = rowOf(Math.round(b.midPi()));
    const V = view.current;
    if (!isFinite(V.center) || Math.abs(mid - V.center) / group > nRows * 0.35) V.center = mid;
    const topRow = V.center + Math.floor(nRows / 2) * group + V.scroll * group;
    // column layout scaled to width
    // a narrow panel leaves out the least important columns rather than printing numbers over each other
    const shown = fitColumns(cols, (k) => DOM_COLUMNS[k]?.w ?? 40, w / (st.cols ? 0.6 : 0.85));
    const want = shown.reduce((a, k) => a + (DOM_COLUMNS[k]?.w ?? 40), 0);
    const sc = w / want;
    let x = 0;
    layout.current = shown.map((k) => {
      const cw = (DOM_COLUMNS[k]?.w ?? 40) * sc;
      const o = { key: k, x, w: cw };
      x += cw;
      return o;
    });
    // aggregate per row
    const agg = (m: Map<number, number>, lo: number, hi: number) => {
      const out = new Map<number, number>();
      for (const [pi, v] of m) if (pi >= lo && pi <= hi + group) {
        const r = rowOf(pi);
        out.set(r, (out.get(r) ?? 0) + v);
      }
      return out;
    };
    const lo = topRow - nRows * group,
      hi = topRow;
    const bid = agg(b.bids, lo, hi),
      ask = agg(b.asks, lo, hi);
    const volB = agg(d.volBid, lo, hi),
      volA = agg(d.volAsk, lo, hi);
    const curB = agg(d.curBid, lo, hi),
      curA = agg(d.curAsk, lo, hi);
    const recB = agg(d.recentBid, lo, hi),
      recA = agg(d.recentAsk, lo, hi);
    const psB = new Map<number, number>(),
      psA = new Map<number, number>();
    for (const [k, v] of d.pullStack) {
      const side = k & 1 ? 1 : -1;
      const pi = side > 0 ? (k - 1) / 2 : k / 2;
      if (pi < lo || pi > hi + group) continue;
      const r = rowOf(pi);
      const m = side > 0 ? psB : psA;
      m.set(r, (m.get(r) ?? 0) + v);
    }
    let maxDepth = 0,
      maxVol = 0,
      maxPs = 0;
    let sumDepth = 0,
      nDepth = 0;
    for (const v of bid.values()) (maxDepth = Math.max(maxDepth, v)), (sumDepth += v), nDepth++;
    for (const v of ask.values()) (maxDepth = Math.max(maxDepth, v)), (sumDepth += v), nDepth++;
    const avgDepth = nDepth ? sumDepth / nDepth : 0;
    const hot = (v: number) => (hl > 0 && v >= hl) || (hlPct > 0 && avgDepth > 0 && v >= (avgDepth * hlPct) / 100);
    // DOM Pro split profile rows (grouped like the ladder)
    const vpS = new Map<number, number>(),
      vpB = new Map<number, number>();
    if (rp.current) {
      for (const [pi, v] of rp.current.sell) if (pi >= lo && pi <= hi + group) vpS.set(rowOf(pi), (vpS.get(rowOf(pi)) ?? 0) + v);
      for (const [pi, v] of rp.current.buy) if (pi >= lo && pi <= hi + group) vpB.set(rowOf(pi), (vpB.get(rowOf(pi)) ?? 0) + v);
    }
    let maxVp = 0;
    for (const v of vpS.values()) maxVp = Math.max(maxVp, v);
    for (const v of vpB.values()) maxVp = Math.max(maxVp, v);
    const sesVol = new Map<number, number>();
    for (const [r, v] of volB) sesVol.set(r, v + (sesVol.get(r) ?? 0));
    for (const [r, v] of volA) sesVol.set(r, v + (sesVol.get(r) ?? 0));
    for (const v of sesVol.values()) maxVol = Math.max(maxVol, v);
    for (const v of psB.values()) maxPs = Math.max(maxPs, Math.abs(v));
    for (const v of psA.values()) maxPs = Math.max(maxPs, Math.abs(v));
    const counts = new Map<number, number>();
    if (b.hasCounts) {
      for (const [pi, n] of b.bidsN) if (pi >= lo && pi <= hi + group) counts.set(rowOf(pi), (counts.get(rowOf(pi)) ?? 0) + n);
      for (const [pi, n] of b.asksN) if (pi >= lo && pi <= hi + group) counts.set(rowOf(pi), (counts.get(rowOf(pi)) ?? 0) + n);
    }
    const mboMax = new Map<number, number>();
    if (s.mbo)
      for (const [pi, l] of s.mbo.levels)
        if (pi >= lo && pi <= hi + group) {
          const r = rowOf(pi);
          mboMax.set(r, Math.max(mboMax.get(r) ?? 0, l.max));
          if (!b.hasCounts) counts.set(r, (counts.get(r) ?? 0) + l.count);
        }
    const orders = paper.orders.filter((o) => o.symbol === s.id && ['working', 'partial', 'pending-trigger'].includes(o.status));
    const pos = paper.positions.get(s.id);
    const bestBidR = rowOf(b.bestBid),
      bestAskR = rowOf(b.bestAsk);
    const lastR = isFinite(d.lastPi) ? rowOf(d.lastPi) : NaN;
    const hiR = rowOf(d.sessionHigh),
      loR = rowOf(d.sessionLow);

    // header
    ctx.fillStyle = C.bg2;
    ctx.fillRect(0, 0, w, headH);
    ctx.font = `10px ${SANS}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    for (const c of layout.current) {
      ctx.fillStyle = C.tx3;
      ctx.fillText(DOM_COLUMNS[c.key]?.label ?? c.key, c.x + c.w / 2, headH / 2);
    }
    ctx.font = `${Math.max(9, Math.min(12, rowH - 4))}px ${MONO}`;
    for (let i = 0; i < nRows; i++) {
      const r = topRow - i * group;
      const y = headH + i * rowH;
      const isBid = r <= bestBidR,
        isAsk = r >= bestAskR;
      if (r === bestBidR || r === bestAskR) {
        ctx.fillStyle = r === bestBidR ? 'rgba(69,181,131,0.07)' : 'rgba(224,98,108,0.07)';
        ctx.fillRect(0, y, w, rowH);
      }
      ctx.strokeStyle = '#16191e';
      ctx.beginPath();
      ctx.moveTo(0, y + rowH - 0.5);
      ctx.lineTo(w, y + rowH - 0.5);
      ctx.stroke();
      const cy = y + rowH / 2 + 0.5;
      for (const c of layout.current) {
        const cx = c.x,
          cw = c.w;
        const txt = (t: string, color: string, align: CanvasTextAlign = 'center') => {
          if (!t) return;
          ctx.fillStyle = color;
          ctx.textAlign = align;
          ctx.fillText(t, align === 'center' ? cx + cw / 2 : align === 'right' ? cx + cw - 4 : cx + 4, cy);
        };
        switch (c.key) {
          case 'price': {
            ctx.fillStyle = r === lastR ? 'rgba(217,171,88,0.18)' : C.bg2;
            ctx.fillRect(cx, y, cw, rowH - 1);
            const col = r === lastR ? C.acc2 : r === hiR ? C.buy : r === loR ? C.sell : isBid ? '#bfeedd' : isAsk ? '#f6c9d1' : C.tx2;
            txt(fmtPrice(r * tick, tick), col);
            if (r === hiR || r === loR) {
              ctx.fillStyle = r === hiR ? C.buy : C.sell;
              ctx.fillRect(cx, y + 2, 2, rowH - 5);
            }
            break;
          }
          case 'bid':
          case 'ask': {
            const m = c.key === 'bid' ? bid : ask;
            const v = m.get(r) ?? 0;
            if (v > 0) {
              const fr = v / maxDepth;
              ctx.fillStyle = c.key === 'bid' ? C.buyA(0.18 + (hot(v) ? 0.35 : 0)) : C.sellA(0.18 + (hot(v) ? 0.35 : 0));
              if (c.key === 'bid') ctx.fillRect(cx + cw - fr * cw, y + 1, fr * cw, rowH - 2);
              else ctx.fillRect(cx, y + 1, fr * cw, rowH - 2);
              txt(fq(v), c.key === 'bid' ? C.buy : C.sell, c.key === 'bid' ? 'right' : 'left');
            }
            break;
          }
          case 'curBid':
          case 'curAsk':
          case 'recBid':
          case 'recAsk':
          case 'volBid':
          case 'volAsk': {
            const m = { curBid: curB, curAsk: curA, recBid: recB, recAsk: recA, volBid: volB, volAsk: volA }[c.key]!;
            const v = m.get(r) ?? 0;
            const isB = c.key.endsWith('Bid');
            if (v > 0) {
              if (c.key.startsWith('vol')) {
                ctx.fillStyle = isB ? C.sellA(0.12) : C.buyA(0.12);
                ctx.fillRect(cx, y + 1, cw, rowH - 2);
              }
              txt(fq(v), isB ? '#ff8da0' : '#7deac4');
            }
            break;
          }
          case 'psBid':
          case 'psAsk': {
            const v = (c.key === 'psBid' ? psB : psA).get(r) ?? 0;
            if (Math.abs(v) > 1e-9) {
              const fr = maxPs ? Math.abs(v) / maxPs : 0;
              ctx.fillStyle = v > 0 ? 'rgba(122,167,217,0.25)' : 'rgba(217,171,88,0.25)';
              ctx.fillRect(cx + 1, y + 1, fr * (cw - 2), rowH - 2);
              txt((v > 0 ? '+' : '') + fq(v), v > 0 ? C.info : C.acc2);
            }
            break;
          }
          case 'delta': {
            const v = (volA.get(r) ?? 0) - (volB.get(r) ?? 0);
            if (Math.abs(v) > 1e-9) txt((v > 0 ? '+' : '') + fq(v), v > 0 ? C.buy : C.sell);
            break;
          }
          case 'snapBid':
          case 'snapAsk': {
            const sd: 1 | -1 = c.key === 'snapBid' ? 1 : -1;
            let v = 0;
            for (let k = 0; k < group; k++) v += d.snapshotAt(r + k, sd);
            if (Math.abs(v) > 1e-9 && Math.abs(v) >= snapMin) {
              ctx.fillStyle = v > 0 ? 'rgba(122,167,217,0.18)' : 'rgba(217,171,88,0.18)';
              ctx.fillRect(cx + 1, y + 1, cw - 2, rowH - 2);
              txt((v > 0 ? '+' : '') + fq(v), v > 0 ? C.info : C.acc2);
            }
            break;
          }
          case 'ltq': {
            // a compressed row shows its most recent trade
            let q = 0,
              sdx = 0,
              at = -Infinity;
            for (let k = 0; k < group; k++) {
              const l = d.ltq.get(r + k);
              const ts = d.lastAt.get(r + k) ?? -Infinity;
              if (l && ts >= at) {
                at = ts;
                q = l.qty;
                sdx = l.side;
              }
            }
            if (q > 0) {
              const isLast = r === lastR;
              ctx.fillStyle = isLast ? (sdx > 0 ? C.buyA(0.45) : C.sellA(0.45)) : 'rgba(221,225,232,0.03)';
              ctx.fillRect(cx + 1, y + 1, cw - 2, rowH - 2);
              txt(fq(q), sdx > 0 ? '#7deac4' : '#ff8da0');
            }
            break;
          }
          case 'nTr': {
            let n = 0;
            for (let k = 0; k < group; k++) n += d.tradeCount.get(r + k) ?? 0;
            if (n) txt(String(n), C.tx3);
            break;
          }
          case 'nOrd': {
            const n = counts.get(r);
            if (n) txt(String(n), C.tx2);
            break;
          }
          case 'maxOrd': {
            const v = mboMax.get(r);
            if (v) {
              const tot = (bid.get(r) ?? 0) + (ask.get(r) ?? 0);
              const share = tot > 0 ? v / tot : 0;
              ctx.fillStyle = share > 0.5 ? 'rgba(217,171,88,0.3)' : 'rgba(217,171,88,0.1)';
              ctx.fillRect(cx + 1, y + 1, (cw - 2) * Math.min(1, share), rowH - 2);
              txt(fq(v), share > 0.5 ? C.acc2 : C.tx2);
            }
            break;
          }
          case 'profile': {
            const v = sesVol.get(r) ?? 0;
            if (v > 0) {
              const ab = volA.get(r) ?? 0;
              const wv = (v / maxVol) * (cw - 4);
              ctx.fillStyle = C.sellA(0.45);
              ctx.fillRect(cx + 2, y + 2, wv, rowH - 4);
              ctx.fillStyle = C.buyA(0.55);
              ctx.fillRect(cx + 2, y + 2, wv * (ab / v), rowH - 4);
            }
            break;
          }
          case 'vps':
          case 'vpb': {
            const v = (c.key === 'vps' ? vpS : vpB).get(r) ?? 0;
            if (v > 0) {
              const fr = maxVp ? v / maxVp : 0;
              ctx.fillStyle = c.key === 'vps' ? C.sellA(0.3) : C.buyA(0.3);
              if (c.key === 'vps') ctx.fillRect(cx + cw - fr * cw, y + 1, fr * cw, rowH - 2);
              else ctx.fillRect(cx, y + 1, fr * cw, rowH - 2);
              txt(fq(v), c.key === 'vps' ? C.sell : C.buy);
            }
            break;
          }
          case 'vpd': {
            const v = (vpB.get(r) ?? 0) - (vpS.get(r) ?? 0);
            if (v) txt(fq(v), v > 0 ? C.buy : C.sell);
            break;
          }
          case 'piq': {
            // queue position of simulated limit orders at this row (paper engine queue model)
            const at = orders.filter((o) => o.type === 'limit' && rowOf(Math.round((o.price ?? 0) / tick)) === r);
            if (at.length) txt(fq(Math.max(...at.map((o) => o.queueAhead ?? 0))) || '0', C.acc2);
            break;
          }
          case 'orders': {
            const at = orders.filter((o) => rowOf(Math.round((o.price ?? o.stopPx ?? 0) / tick)) === r);
            if (at.length) {
              const q = at.reduce((a, o) => a + (o.qty - o.filled) * (o.side === 'buy' ? 1 : -1), 0);
              ctx.fillStyle = q > 0 ? C.buyA(0.35) : C.sellA(0.35);
              ctx.fillRect(cx + 1, y + 1, cw - 2, rowH - 2);
              txt(`${at.some((o) => o.type.startsWith('stop') || o.status === 'pending-trigger') ? 'S' : ''}${fq(Math.abs(q))}`, '#dde1e8');
            }
            if (pos && pos.qty !== 0 && rowOf(Math.round(pos.avgPx / tick)) === r) {
              ctx.strokeStyle = C.acc;
              ctx.strokeRect(cx + 1.5, y + 1.5, cw - 3, rowH - 3);
            }
            break;
          }
        }
      }
    }
    // hover
    const m = mouse.current;
    if (m && m.y > headH && m.y < headH + nRows * rowH) {
      const i = Math.floor((m.y - headH) / rowH);
      ctx.strokeStyle = 'rgba(221,225,232,0.35)';
      ctx.strokeRect(0.5, headH + i * rowH + 0.5, w - 1, rowH - 1);
      if (p.link) useWS.getState().setCrosshair(p.link, { t: 0, price: (topRow - i * group + (group - 1) / 2) * tick, src: p.id });
    } else {
      const xc = p.link ? useWS.getState().crosshair[p.link] : null;
      if (xc && xc.src !== p.id && xc.price > 0) {
        const i = Math.round((topRow - rowOf(Math.round(xc.price / tick))) / group);
        if (i >= 0 && i < nRows) {
          ctx.fillStyle = 'rgba(217,171,88,0.14)';
          ctx.fillRect(0, headH + i * rowH, w, rowH);
          ctx.strokeStyle = 'rgba(217,171,88,0.7)';
          ctx.strokeRect(0.5, headH + i * rowH + 0.5, w - 1, rowH - 1);
        }
      }
    }
    // footer stats
    const fy = h - footAll + balH;
    ctx.fillStyle = C.bg2;
    ctx.fillRect(0, h - footAll, w, footAll);
    if (balH) {
      // all that rests on the first N price levels: bids from the left, asks from the right
      const q = bookBalance(b.top(1, balN), b.top(-1, balN));
      const y = h - footAll + 2,
        x1 = q.share * w;
      ctx.fillStyle = C.buyA(0.5);
      ctx.fillRect(0, y, x1, balH - 4);
      ctx.fillStyle = C.sellA(0.5);
      ctx.fillRect(x1, y, w - x1, balH - 4);
      ctx.fillStyle = '#d6dbe3';
      ctx.fillRect(w / 2, y, 1, balH - 4);
      ctx.font = `500 10px ${MONO}`;
      ctx.textBaseline = 'middle';
      const ty = y + (balH - 4) / 2 + 0.5,
        tell = w > 190;
      ctx.fillStyle = '#dde1e8';
      ctx.textAlign = 'left';
      ctx.fillText(`${tell ? 'Bid ' : ''}${fq(q.bid)}  ${Math.round(q.share * 100)}%`, 6, ty);
      ctx.textAlign = 'right';
      ctx.fillText(`${Math.round((1 - q.share) * 100)}%  ${fq(q.ask)}${tell ? ' Ask' : ''}`, w - 6, ty);
      if (w > 300) {
        ctx.textAlign = 'center';
        ctx.fillText(`top ${balN}`, w / 2, ty);
      }
    }
    const bd = b.depthWithin(1, 20 * group),
      ad = b.depthWithin(-1, 20 * group);
    const obi = orderBookImbalance(b, 25, 10);
    const ps = d.netPullStack(b.bestBid, b.bestAsk, 20 * group);
    ctx.font = `10px ${MONO}`;
    ctx.textAlign = 'left';
    ctx.fillStyle = C.tx3;
    ctx.fillText(`depth±20: `, 6, fy + 9);
    ctx.fillStyle = C.buy;
    ctx.fillText(fq(bd), 70, fy + 9);
    ctx.fillStyle = C.sell;
    ctx.fillText(fq(ad), 120, fy + 9);
    ctx.fillStyle = obi >= 0 ? C.buy : C.sell;
    ctx.fillText(`OBI ${(obi * 100).toFixed(0)}%`, 170, fy + 9);
    ctx.fillStyle = C.tx3;
    ctx.fillText(`spread ${b.spreadTicks()}t`, 240, fy + 9);
    ctx.fillText(`P/S ${psWin}s:`, 6, fy + 22);
    ctx.fillStyle = ps.bid >= 0 ? C.info : C.acc2;
    ctx.fillText(`bid ${ps.bid >= 0 ? '+' : ''}${fq(ps.bid)}`, 70, fy + 22);
    ctx.fillStyle = ps.ask >= 0 ? C.info : C.acc2;
    ctx.fillText(`ask ${ps.ask >= 0 ? '+' : ''}${fq(ps.ask)}`, 140, fy + 22);
    if (meters) {
      // Jigsaw power meters: Trades, Depth, Snapshot — bullish share drawn from the left in blue
      const pm = d.powerMeters(b, meterLv);
      const rowsM: [string, number, number][] = [
        ['Trades', pm.tradesBuy, pm.tradesSell],
        ['Depth', pm.depthBid, pm.depthAsk],
        ['Snapshot', pm.snapBull, pm.snapBear],
      ];
      rowsM.forEach(([lab, bull, bear], k) => {
        const yy = fy + 30 + k * 12;
        const tot = bull + bear;
        const bw = w - 150;
        ctx.fillStyle = C.tx3;
        ctx.textAlign = 'left';
        ctx.fillText(lab, 6, yy + 5);
        ctx.fillStyle = 'rgba(224,98,108,0.55)';
        ctx.fillRect(62, yy, bw, 9);
        ctx.fillStyle = 'rgba(122,167,217,0.75)';
        ctx.fillRect(62, yy, tot > 0 ? (bull / tot) * bw : bw / 2, 9);
        ctx.fillStyle = C.tx2;
        ctx.fillText(`${fq(bull)} / ${fq(bear)}`, 68 + bw, yy + 5);
      });
    }
    if (pos && pos.qty) {
      const last = d.lastPi * tick;
      const u = pos.qty * (last - pos.avgPx);
      ctx.fillStyle = u >= 0 ? C.buy : C.sell;
      const theo = paper.theoPrice(s.id);
      ctx.fillText(`SIM pos ${pos.qty.toFixed(3)} @ ${fmtPrice(pos.avgPx, tick)} uPnL ${u.toFixed(2)}${isFinite(theo) ? ` · theo ${fmtPrice(theo, tick)}` : ''}`, 220, fy + 22);
      // DOM Pro theo price: breakeven incl. fees, funding and the exit fee — dashed line on its row
      if (isFinite(theo)) {
        const rr = rowOf(Math.round(theo / tick));
        const i = (topRow - rr) / group;
        if (i >= 0 && i < nRows) {
          const y = headH + i * rowH + rowH / 2;
          ctx.strokeStyle = C.acc2;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(w, y);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
    }
  }

  const rowAt = (y: number) => {
    const ci = canvas.get();
    if (!ci || !s) return null;
    const headH = 18;
    const nRows = Math.floor((ci.h - headH - footH(meters)) / rowH);
    const i = Math.floor((y - headH) / rowH);
    if (i < 0 || i >= nRows) return null;
    const topRow = view.current.center + Math.floor(nRows / 2) * group + view.current.scroll * group;
    return topRow - i * group;
  };
  const colAt = (x: number) => layout.current.find((c) => x >= c.x && x < c.x + c.w)?.key;

  const onClick = (e: React.MouseEvent) => {
    if (!s) return;
    if (isAggregate(s.id)) return; // Multibook is an analytical composite, not a tradable venue
    const r = rowAt(e.nativeEvent.offsetY);
    const c = colAt(e.nativeEvent.offsetX);
    if (r === null || !c) return;
    const now = s.now();
    const best = s.book;
    const base = { symbol: s.id, qty, reduceOnly: false, postOnly: false, tif: 'GTC' as const };
    const px = (pi: number) => +(pi * s.inst.tickSize).toFixed(10);
    /** single-click move: an existing working order of the same side and type is replaced (cancel + new; queue position is lost, as on an exchange) */
    const replaceSame = (side: 'buy' | 'sell', kind: 'limit' | 'stop') => {
      if (!oneClickMove) return;
      for (const o of paper.orders)
        if (o.symbol === s.id && o.side === side && (kind === 'limit' ? o.type === 'limit' : o.type === 'stop' || o.type === 'stop-limit') && ['working', 'partial', 'pending-trigger'].includes(o.status) && !o.parentId) paper.cancel(o.id, now, 'single-click move');
    };
    const side = ['bid', 'curBid', 'psBid', 'recBid', 'volBid'].includes(c) ? 'buy' : ['ask', 'curAsk', 'psAsk', 'recAsk', 'volAsk'].includes(c) ? 'sell' : null;
    if (side) {
      const o = best.ready ? ladderOrder(side, r, group, best.bestBid, best.bestAsk, Math.max(0, Math.round(clickOff))) : null;
      if (!o) return;
      replaceSame(side, o.type);
      paper.enter({ ...base, side, type: o.type, ...(o.type === 'limit' ? { price: px(o.pi) } : { stopPx: px(o.pi) }) }, best, now, s.inst.lotSize);
    } else if (c === 'orders' || c === 'price') {
      const live = paper.orders.filter((o) => o.symbol === s.id && ['working', 'partial', 'pending-trigger'].includes(o.status));
      for (const o of ordersInRow(live, s.inst.tickSize, r, group)) paper.cancel(o.id, now, 'ladder click');
    }
    poke();
  };

  return (
    <>
      <Tools>
        <SymbolPicker value={symbol} onChange={(id) => setPanelSymbol(p, id)} />
        <Badge kind={s?.kind === 'replay' ? 'replay' : 'live'} />
        <Seg value={group} options={[1, 2, 5, 10]} labels={{ 1: '1×', 2: '2×', 5: '5×', 10: '10×' }} onChange={(v) => ((view.current.center = NaN), setGroup(v))} label="Ticks per row" />
        <label title="Ladder compression: ticks per row">
          ticks <Num value={group} min={1} w={46} onChange={(v) => setGroup(Math.max(1, Math.round(v)))} />
        </label>
        <label title="Pulling/stacking window (s)">
          P/S <Num value={psWin} min={1} w={44} onChange={setPsWin} />s
        </label>
        <label title="Recent traded timeout (s)">
          rec <Num value={recentS} min={1} w={40} onChange={setRecentS} />s
        </label>
        <Check v={comp} set={setComp} label="Net of fills" title="Subtract executed volume from size decreases so fills are not counted as pulling" />
        <label title="Highlight depth ≥">
          hl≥ <Num value={hl} min={0} step={0.1} w={50} onChange={setHl} />
        </label>
        <label title="DOM Pro: also highlight levels whose size is ≥ this % of the average visible depth (0 = off)">
          hl% <Num value={hlPct} min={0} max={5000} step={50} w={50} onChange={setHlPct} />
        </label>
        <label title="DOM Pro range size: the VPS/VPB/VPD split profile resets when price leaves a range of this many ticks (0 = whole session)">
          range <Num value={rangeTicks} min={0} max={100000} step={10} w={56} onChange={setRangeTicks} />t
        </label>
        <Check v={showTable} set={setShowTable} label="Table" title="Show the ladder as an accessible data table (20 levels each side, updated every second)" />
        <label title="DOM Pro click offset: limit orders are placed this many ticks further from the market than the clicked price (stops unaffected)">
          off <Num value={clickOff} min={0} max={1000} w={40} onChange={setClickOff} />t
        </label>
        <Check v={oneClickMove} set={setOneClickMove} label="1-click move" title="DOM Pro single-click move: at most one working order per side and type — a new click moves it (cancel + replace)" />
        <span className="sep" />
        <Check v={bar} set={setBar} label="Trade buttons" title="Market orders, breakeven, flatten, quantity and OCO bracket above the ladder. Clicking the bids or asks of the ladder places an order there. All simulated." />
        {s?.feed?.setMbo && (
          <button className={mboOn ? 'on' : ''} onClick={() => (s.feed!.setMbo!(!mboOn), setMboOn(!mboOn))} title="Poll the Coinbase market-by-order book (every resting order) every 20 s for the #Ord and MaxOrd columns. About 6 MB per poll for BTC-USD.">
            MBO {mboOn ? 'on' : 'off'}
          </button>
        )}
        {s?.mbo && <span className="dim mono" title="market-by-order snapshot age">{s.mbo.orders.toLocaleString()} orders · {Math.round((Date.now() - s.mbo.ts) / 1000)}s ago</span>}
        {isAggregate(s?.id ?? '') && <span className="warn-t" title="The Multibook aggregates several venues; place simulated orders on a single venue">not tradable</span>}
        <span className="grow" />
        <button onClick={() => setShowCfg(!showCfg)} className={showCfg ? 'on' : ''}>
          columns
        </button>
        <button className="ghost" title="Clear current trades (all) — Jigsaw F4" onClick={() => s && (s.dom.clearCurrent('all', s.book.bestBid, s.book.bestAsk), poke())}>
          ⌫
        </button>
        <button className="ghost" title="Clear current trades above the ask — Jigsaw F5" onClick={() => s && (s.dom.clearCurrent('above', s.book.bestBid, s.book.bestAsk), poke())}>
          ⌫↑
        </button>
        <button className="ghost" title="Clear current trades below the bid — Jigsaw F6" onClick={() => s && (s.dom.clearCurrent('below', s.book.bestBid, s.book.bestAsk), poke())}>
          ⌫↓
        </button>
        <button className="ghost" title="Reset the trades power meter" onClick={() => s && (s.dom.resetMeters(), poke())}>
          R
        </button>
        <button onClick={() => ((view.current.center = NaN), (view.current.scroll = 0), poke())} title="Recenter (space)">
          ⊙
        </button>
      </Tools>
      {bar && !isAggregate(symbol) && <LadderTrade s={s} qty={qty} setQty={setQty} after={poke} />}
      {showCfg && (
        <div className="ptools">
          {Object.entries(DOM_COLUMNS).map(([k, c]) => (
            <Check
              key={k}
              v={cols.includes(k)}
              label={c.label + (k.endsWith('Bid') ? '·b' : k.endsWith('Ask') ? '·a' : '')}
              title={c.title}
              set={(on) => setCols(on ? Object.keys(DOM_COLUMNS).filter((x) => x === k || cols.includes(x)) : cols.filter((x) => x !== k))}
            />
          ))}
          <label>
            row px <Num value={rowH} min={10} max={28} w={44} onChange={setRowH} />
          </label>
          <label title="Snapshot: delta = net of executions (Jigsaw Delta), raw = displayed size change">
            snapshot{' '}
            <select value={snapMode} onChange={(e) => setSnapMode(e.target.value as any)}>
              <option value="delta">delta</option>
              <option value="raw">raw</option>
            </select>
          </label>
          <label title="Snapshot filter: hide changes smaller than this">
            snap≥ <Num value={snapMin} min={0} step={0.1} w={50} onChange={setSnapMin} />
          </label>
          <label title="Jigsaw Clear Trades Timer: a price that returns within this time keeps its current trades">
            clear <Num value={clearMs} min={0} step={500} w={58} onChange={setClearMs} />
            ms
          </label>
          <label title="Bar under the ladder: resting size on this many price levels of each side (0 = off)">
            balance, top <Num value={balN} min={0} max={500} w={46} onChange={(v) => setBalN(Math.max(0, Math.round(v)))} />
          </label>
          <Check v={meters} set={setMeters} label="Power meters" />
          <label title="Levels used by the depth and snapshot meters">
            meter lvls <Num value={meterLv} min={1} max={50} w={42} onChange={setMeterLv} />
          </label>
        </div>
      )}
      <div
        className="canvas-host"
        tabIndex={0}
        onKeyDown={(e) => e.key === ' ' && ((view.current.center = NaN), (view.current.scroll = 0), poke())}
        onWheel={(e) => ((view.current.scroll += e.deltaY > 0 ? -3 : 3), poke())}
        onMouseMove={(e) => ((mouse.current = { x: e.nativeEvent.offsetX, y: e.nativeEvent.offsetY }), poke())}
        onMouseLeave={() => ((mouse.current = null), p.link && useWS.getState().setCrosshair(p.link, null), poke())}
        onClick={onClick}
      >
        <canvas ref={canvas.ref} role="img" aria-label="Depth-of-market ladder — enable 'table' for a text version" style={{ cursor: 'pointer' }} />
        {err && <div className="overlay-msg err">{err}</div>}
      </div>
      {showTable && s && s.book.ready && (() => {
        const tick = s.inst.tickSize;
        const bb = s.book.bestBid,
          ba = s.book.bestAsk;
        const rows: (string | number)[][] = [];
        for (let pi = ba + 19; pi >= bb - 19; pi--) {
          const b = s.book.size(1, pi),
            a = s.book.size(-1, pi);
          const sold = s.dom.volBid.get(pi) ?? 0,
            bought = s.dom.volAsk.get(pi) ?? 0;
          if (!b && !a && !sold && !bought && pi !== bb && pi !== ba) continue;
          rows.push([fmtPrice(pi * tick, tick), b ? fq(b) : '', a ? fq(a) : '', sold ? fq(sold) : '', bought ? fq(bought) : '']);
        }
        return <DataTable caption={`Order book ${s.id}: best bid ${fmtPrice(bb * tick, tick)}, best ask ${fmtPrice(ba * tick, tick)} (non-empty levels within 20 ticks)`} columns={['Price', 'Bid size', 'Ask size', 'Sold (session)', 'Bought (session)']} rows={rows} mark={(r) => (r[0] === fmtPrice(bb * tick, tick) ? 'best bid' : r[0] === fmtPrice(ba * tick, tick) ? 'best ask' : undefined)} />;
      })()}
    </>
  );
}
