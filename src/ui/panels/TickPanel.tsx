/** TICK — every trade against the best bid and best ask lines, on a time axis or one step per trade. */
import { useEffect, useRef } from 'react';
import type { PanelProps } from './registry';
import { useCanvas, useLinkedCrosshair, useRaf, useSession, useSetting } from '../hooks';
import { C, MONO, SANS, axisLabel, clear, fmtTimeTick, hline, ticks, timeTicks, vline } from '../canvas/draw';
import { fmtPrice, fmtSize, fmtTime } from '../../core/format';
import { AT_LABEL, printAt, type At } from '../../engines/quotes';
import { drawTradeLines } from '../trade';
import { paper } from '../../paper/instance';
import { Badge, Check, Num, Seg, SymbolPicker, Tools } from '../components/common';
import { setPanelSymbol, useSymbol, useWS } from '../../workspace/store';

const AXIS_W = 70,
  TIME_H = 18;
const SPANS: Record<string, number> = { '15s': 15_000, '30s': 30_000, '1m': 60_000, '2m': 120_000, '5m': 300_000, '15m': 900_000 };
const atColor = (at: At, side: number) => (at === 'above' ? C.hot.buy : at === 'below' ? C.hot.sell : side > 0 ? C.buy : C.sell);

interface Dot {
  x: number;
  ts: number;
  price: number;
  size: number;
  side: 1 | -1;
  bid: number;
  ask: number;
  at: At;
}

export default function TickPanel({ p, update }: PanelProps) {
  const symbol = useSymbol(p);
  const { s, err } = useSession(symbol);
  const st = p.settings;
  const [axis, setAxis] = useSetting<'time' | 'trades'>(st, update, 'axis', 'time');
  const [span, setSpan] = useSetting(st, update, 'span', '1m');
  const [count, setCount] = useSetting(st, update, 'count', 300);
  const [line, setLine] = useSetting(st, update, 'line', true);
  const [dots, setDots] = useSetting(st, update, 'dots', true);
  const [fill, setFill] = useSetting(st, update, 'fill', true);
  const [min, setMin] = useSetting(st, update, 'min', 0);
  /** 0 = follow; otherwise the time (or the number of trades back) the right edge is held at */
  const hold = useRef(0);
  const mouse = useRef<{ x: number; y: number } | null>(null);
  const drag = useRef<{ x: number; from: number } | null>(null);
  const geo = useRef({ t0: 0, span: 1, plotW: 1, Yi: (_: number): number => 0, step: 1 });
  const linkG = p.link;
  const canvas = useCanvas(() => poke());
  const seen = useRef('');
  const poke = useRaf(
    () => draw(),
    () => {
      const v = s ? `${s.version}|${s.quotes.version}|${paper.version}|${axis === 'time' && !hold.current ? Math.floor(performance.now() / 33) : 0}` : '';
      if (v === seen.current) return false;
      seen.current = v;
      return true;
    },
    60,
  );
  useLinkedCrosshair(linkG, p.id, poke);
  useEffect(() => void (hold.current = 0), [symbol, axis]);
  useEffect(() => poke(), [st, s, poke]);

  function draw() {
    const ci = canvas.get();
    if (!ci) return;
    const { ctx, w, h } = ci;
    clear(ctx, w, h);
    const note = (t: string) => {
      ctx.fillStyle = C.tx3;
      ctx.font = `12px ${SANS}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(t, 16, 26);
    };
    if (!s) return;
    const store = s.store;
    if (!store.length) return note('Waiting for trades…');
    const tick = s.inst.tickSize,
      plotW = Math.max(20, w - AXIS_W),
      plotH = Math.max(20, h - TIME_H),
      q = s.quotes;
    const ms = SPANS[span] ?? 60_000;
    const now = Math.max(s.now(), store.lastTs);
    const t1 = axis === 'time' && hold.current ? hold.current : now + ms * 0.04,
      t0 = t1 - ms;

    // the trades in view (only one before them, for the line)
    let k0: number, k1: number;
    if (axis === 'time') {
      k0 = Math.max(0, store.lowerBound(t0) - 1);
      k1 = store.lowerBound(t1 + 1);
    } else {
      k1 = Math.max(1, store.length - Math.round(hold.current));
      k0 = Math.max(0, k1 - Math.max(10, count));
    }
    const X = (ts: number) => ((ts - t0) / ms) * plotW;
    const step = plotW / Math.max(1, Math.max(10, count) + 4);
    const list: Dot[] = [];
    let lo = Infinity,
      hi = -Infinity;
    for (let k = k0; k < k1; k++) {
      const i = store.idx(k);
      const price = store.price[i],
        side = store.side[i] as 1 | -1,
        ts = store.ts[i];
      const b = q.before(ts);
      list.push({ x: axis === 'time' ? X(ts) : (k - k0 + 0.5) * step, ts, price, size: store.size[i], side, bid: b?.bid ?? NaN, ask: b?.ask ?? NaN, at: printAt(b, side, price, price, tick) });
      if (price < lo) lo = price;
      if (price > hi) hi = price;
    }
    // the bid and ask in view
    const ql: { x: number; bid: number; ask: number }[] = [];
    if (axis === 'time') {
      for (let k = Math.max(0, q.lowerBound(t0) - 1); k < q.length; k++) {
        const ts = q.tsAt(k);
        if (ts > t1) break;
        ql.push({ x: X(Math.max(ts, t0)), bid: q.bidAt(k), ask: q.askAt(k) });
      }
      if (ql.length) ql.push({ ...ql[ql.length - 1], x: Math.min(plotW, X(now)) });
    } else for (const d of list) ql.push({ x: d.x - step / 2, bid: d.bid, ask: d.ask });
    for (const e of ql) {
      if (e.bid < lo) lo = e.bid;
      if (e.ask > hi) hi = e.ask;
    }
    if (!isFinite(lo)) return note('No trades in this window');
    const pad = Math.max((hi - lo) * 0.08, tick * 4);
    lo -= pad;
    hi += pad;
    const Y = (v: number) => ((hi - v) / (hi - lo)) * plotH;
    geo.current = { t0, span: ms, plotW, Yi: (y) => hi - (y / plotH) * (hi - lo), step };

    // grid
    ctx.font = `10px ${MONO}`;
    for (const v of ticks(lo, hi, plotH / 46).ticks) {
      hline(ctx, Y(v), 0, plotW, C.grid);
      ctx.fillStyle = C.axis;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(fmtPrice(v, tick), plotW + 5, Y(v));
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    if (axis === 'time') {
      const tt = timeTicks(t0, t1, plotW / 90);
      for (const t of tt.ticks) {
        vline(ctx, X(t), 0, plotH, C.grid);
        ctx.fillText(fmtTimeTick(t, tt.step), X(t), plotH + 4);
      }
    } else {
      const every = Math.max(1, Math.round(90 / step));
      for (let i = list.length - 1; i >= 0; i -= every) {
        vline(ctx, list[i].x, 0, plotH, C.grid);
        ctx.fillStyle = C.axis;
        ctx.fillText(fmtTime(list[i].ts), list[i].x, plotH + 4);
      }
    }

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, plotW, plotH);
    ctx.clip();
    // bid and ask as steps, the spread between them filled
    const path = (key: 'bid' | 'ask', back = false) => {
      const n = ql.length;
      if (!back) {
        for (let i = 0; i < n; i++) {
          const y = Y(ql[i][key]);
          if (i) ctx.lineTo(ql[i].x, Y(ql[i - 1][key]));
          if (i) ctx.lineTo(ql[i].x, y);
          else ctx.moveTo(ql[i].x, y);
        }
      } else
        for (let i = n - 1; i >= 0; i--) {
          ctx.lineTo(ql[i].x, Y(ql[i][key]));
          if (i) ctx.lineTo(ql[i].x, Y(ql[i - 1][key]));
        }
    };
    // trades first, the quote lines over them
    if (line && list.length > 1) {
      ctx.strokeStyle = 'rgba(214,219,227,0.42)';
      ctx.beginPath();
      list.forEach((d, i) => (i ? ctx.lineTo(d.x, Y(d.price)) : ctx.moveTo(d.x, Y(d.price))));
      ctx.stroke();
    }
    let above = 0,
      below = 0;
    const shown = min > 0 ? list.filter((d) => d.size >= min) : list;
    for (const d of shown) {
      if (d.at === 'above') above += d.size;
      else if (d.at === 'below') below += d.size;
    }
    if (dots) {
      // dot area follows size against the sizes in view
      const sizes = shown.map((d) => d.size).sort((a, b) => a - b);
      const ref = sizes[Math.floor(sizes.length * 0.98)] || 1;
      for (const d of shown) {
        const r = Math.max(1, Math.min(10, 3 * Math.sqrt(d.size / ref)));
        const out = d.at === 'above' || d.at === 'below';
        ctx.fillStyle = out ? atColor(d.at, d.side) : d.side > 0 ? C.buyA(0.5) : C.sellA(0.5);
        ctx.beginPath();
        ctx.arc(d.x, Y(d.price), out ? Math.max(1.6, r) : r, 0, 7);
        ctx.fill();
        if (out && r >= 4) {
          ctx.strokeStyle = 'rgba(221,225,232,0.8)';
          ctx.stroke();
        }
      }
    }
    const known = ql.filter((e) => isFinite(e.bid));
    if (known.length > 1) {
      ql.splice(0, ql.length, ...known);
      if (fill) {
        ctx.beginPath();
        path('ask');
        path('bid', true);
        ctx.closePath();
        ctx.fillStyle = 'rgba(122,167,217,0.10)';
        ctx.fill();
      }
      ctx.lineWidth = 1.4;
      ctx.strokeStyle = C.sellA(0.85);
      ctx.beginPath();
      path('ask');
      ctx.stroke();
      ctx.strokeStyle = C.buyA(0.85);
      ctx.beginPath();
      path('bid');
      ctx.stroke();
      ctx.lineWidth = 1;
    }
    drawTradeLines(ctx, { symbol: s.id, Y, x: 0, w: plotW, top: 0, bottom: plotH, tick, last: paper.last(s.id) });
    ctx.restore();

    // last bid, ask and trade on the axis
    const L = list[list.length - 1],
      Q = ql[ql.length - 1];
    if (Q && isFinite(Q.bid)) {
      const ya = Y(Q.ask),
        yb = Y(Q.bid);
      const mid = (ya + yb) / 2,
        gap = Math.max(8, (yb - ya) / 2);
      axisLabel(ctx, plotW + 1, mid - gap, fmtPrice(Q.ask, tick), C.sell, '#121417', AXIS_W - 2);
      axisLabel(ctx, plotW + 1, mid + gap, fmtPrice(Q.bid, tick), C.buy, '#121417', AXIS_W - 2);
    } else if (L) axisLabel(ctx, plotW + 1, Y(L.price), fmtPrice(L.price, tick), C.tx2, '#121417', AXIS_W - 2);

    // what is in view
    ctx.font = `10.5px ${SANS}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = C.tx3;
    let x = 8;
    const say = (t: string, col: string) => {
      ctx.fillStyle = col;
      ctx.fillText(t, x, 6);
      x += ctx.measureText(t).width + 12;
    };
    say(`${shown.length.toLocaleString()} trades`, C.tx3);
    if (known.length) {
      say(`above ask ${fmtSize(above, 2)}`, C.hot.buy);
      say(`below bid ${fmtSize(below, 2)}`, C.hot.sell);
    } else say('bid and ask recorded from connect', C.tx3);

    // crosshair
    const c = linkG ? useWS.getState().crosshair[linkG] : null;
    const m = mouse.current;
    if (m && m.x < plotW && m.y < plotH) {
      vline(ctx, m.x, 0, plotH, 'rgba(214,219,227,0.3)', [3, 3]);
      hline(ctx, m.y, 0, plotW, 'rgba(214,219,227,0.3)', [3, 3]);
      axisLabel(ctx, plotW + 1, m.y, fmtPrice(hi - (m.y / plotH) * (hi - lo), tick), C.bg2, C.tx, AXIS_W - 2);
      let best: Dot | null = null,
        bd = 20 * 20;
      for (const d of shown) {
        const dd = (d.x - m.x) ** 2 + (Y(d.price) - m.y) ** 2;
        if (dd < bd) (bd = dd), (best = d);
      }
      if (best) {
        const rows = [fmtTime(best.ts, true), `${best.side > 0 ? 'Buy' : 'Sell'} ${fmtSize(best.size, 4)} @ ${fmtPrice(best.price, tick)}`, AT_LABEL[best.at], isFinite(best.bid) ? `bid ${fmtPrice(best.bid, tick)}  ask ${fmtPrice(best.ask, tick)}` : 'no quote recorded'];
        ctx.font = `10.5px ${MONO}`;
        const bw = Math.max(...rows.map((r) => ctx.measureText(r).width)) + 16,
          bh = rows.length * 15 + 10;
        const bx = m.x + 14 + bw > plotW ? m.x - 14 - bw : m.x + 14,
          by = Math.max(4, Math.min(plotH - bh - 4, m.y + 12));
        ctx.fillStyle = 'rgba(22,25,30,0.95)';
        ctx.fillRect(bx, by, bw, bh);
        ctx.strokeStyle = C.line;
        ctx.strokeRect(bx + 0.5, by + 0.5, bw - 1, bh - 1);
        rows.forEach((r, i) => {
          ctx.fillStyle = i === 2 ? atColor(best!.at, best!.side) : i === 0 ? C.tx3 : C.tx;
          ctx.fillText(r, bx + 8, by + 6 + i * 15);
        });
      }
    } else if (c && c.src !== p.id && isFinite(c.price) && c.price >= lo && c.price <= hi) {
      hline(ctx, Y(c.price), 0, plotW, 'rgba(98,184,171,0.5)', [3, 3]);
      if (axis === 'time' && c.t >= t0 && c.t <= t1) vline(ctx, X(c.t), 0, plotH, 'rgba(98,184,171,0.5)', [3, 3]);
    }
    vline(ctx, plotW, 0, plotH, C.line);
  }

  const onMove = (e: React.PointerEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - r.left,
      y = e.clientY - r.top;
    mouse.current = { x, y };
    const g = geo.current;
    if (drag.current && s) {
      const dx = x - drag.current.x;
      if (axis === 'time') {
        const end = drag.current.from - (dx / g.plotW) * g.span;
        hold.current = end >= s.now() + g.span * 0.04 ? 0 : Math.max(s.store.firstTs() + g.span * 0.2, end);
      } else hold.current = Math.max(0, Math.min(s.store.length - 10, drag.current.from + dx / g.step));
    }
    if (linkG) useWS.getState().setCrosshair(linkG, { t: axis === 'time' ? g.t0 + (x / g.plotW) * g.span : NaN, price: g.Yi(y), src: p.id });
    poke();
  };
  const onWheel = (e: React.WheelEvent) => {
    const out = e.deltaY > 0;
    if (axis === 'time') {
      const keys = Object.keys(SPANS),
        i = keys.indexOf(span);
      setSpan(keys[Math.max(0, Math.min(keys.length - 1, i + (out ? 1 : -1)))]);
    } else setCount(Math.round(Math.max(20, Math.min(10_000, count * (out ? 1.2 : 1 / 1.2)))));
    poke();
  };

  return (
    <>
      <Tools>
        <SymbolPicker value={symbol} onChange={(id) => setPanelSymbol(p, id)} />
        <Badge kind={s?.kind === 'replay' ? 'replay' : 'live'} title={s?.quotes.source === 'ticker' ? 'Trades and every change of the best bid and ask, as pushed by the exchange' : 'Trades as pushed by the exchange; best bid and ask from the order book after each update'} />
        <Seg value={axis} options={['time', 'trades']} labels={{ time: 'Time', trades: 'Every trade' }} onChange={setAxis} label="Axis" />
        {axis === 'time' ? (
          <Seg value={span} options={Object.keys(SPANS)} onChange={setSpan} label="Window" />
        ) : (
          <label>
            last <Num value={count} min={20} max={10000} step={50} w={62} onChange={setCount} /> trades
          </label>
        )}
        <Check v={dots} set={setDots} label="Trades" title="A dot per trade, sized by volume. Bright, the large ones with a white ring: above the ask or below the bid." />
        <Check v={line} set={setLine} label="Line" title="Join the trades" />
        <Check v={fill} set={setFill} label="Spread" title="Shade the spread" />
        <label title="Hide the dots of smaller trades">
          size≥ <Num value={min} min={0} step={0.1} w={54} onChange={setMin} />
        </label>
        <button className="ghost" title="Back to the newest trade (or double-click the chart)" onClick={() => ((hold.current = 0), poke())}>
          ⇥ now
        </button>
      </Tools>
      {err && <div className="pad err">{err}</div>}
      <div className="grow" style={{ position: 'relative', minHeight: 0 }}>
        <canvas
          ref={canvas.ref}
          role="img"
          aria-label={`Trades of ${symbol} against the best bid and ask`}
          onPointerMove={onMove}
          onPointerLeave={() => ((mouse.current = null), linkG && useWS.getState().setCrosshair(linkG, null), poke())}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            const g = geo.current;
            drag.current = { x: e.clientX - e.currentTarget.getBoundingClientRect().left, from: axis === 'time' ? g.t0 + g.span : hold.current };
          }}
          onPointerUp={() => (drag.current = null)}
          onDoubleClick={() => ((hold.current = 0), poke())}
          onWheel={onWheel}
          style={{ cursor: 'crosshair', touchAction: 'none' }}
        />
      </div>
    </>
  );
}
