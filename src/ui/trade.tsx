/** Trading on the SIMULATED account from charts: button bar, right-click menu, position and order lines. */
import { isAggregate } from '../data/instruments';
import type { MarketSession } from '../data/session';
import { paper } from '../paper/instance';
import { isLive, type OrderSpec, type PaperOrder } from '../paper/engine';
import { useAlerts } from '../alerts/alerts';
import { C, MONO, hline } from './canvas/draw';
import { fmtPrice, fmtPx } from '../core/format';
import { Badge, Num, useToasts } from './components/common';
import { LADDER_BRACKET, ladderBracket } from '../paper/exits';
import { useVersion } from './hooks';

const toast = (text: string, bad = false) => useToasts.getState().push(text, bad ? 'var(--sell)' : 'var(--acc)');
export const roundPx = (s: MarketSession, p: number) => +(Math.round(p / s.inst.tickSize) * s.inst.tickSize).toFixed(10);
export const liveOrders = (symbol: string) => paper.orders.filter((o) => o.symbol === symbol && isLive(o));
const spec = (s: MarketSession, qty: number, o: Partial<OrderSpec>): OrderSpec => ({ symbol: s.id, side: 'buy', type: 'market', qty, reduceOnly: false, postOnly: false, tif: 'GTC', ...o });

function tradable(s: MarketSession | null): s is MarketSession {
  if (!s) return false;
  if (isAggregate(s.id)) toast('Multibook is an aggregate of several venues: pick a single venue to trade.', true);
  else if (!s.book.ready && !(s.kind === 'replay' && isFinite(paper.last(s.id)))) toast('No order book yet: the order was not placed.', true);
  else return true;
  return false;
}
function report(o: PaperOrder) {
  if (o.status === 'rejected' || o.status === 'cancelled') toast(`SIM ${o.status} #${o.id}: ${o.reason}`, true);
}
export function enter(s: MarketSession | null, qty: number, o: Partial<OrderSpec>) {
  if (tradable(s)) report(paper.enter(spec(s, qty, o), s.book, s.now(), s.inst.lotSize));
}
export function enterPair(s: MarketSession | null, qty: number, a: Partial<OrderSpec>, b: Partial<OrderSpec>) {
  if (tradable(s)) paper.enterPair(spec(s, qty, a), spec(s, qty, b), s.book, s.now(), s.inst.lotSize).forEach(report);
}

/** move the position's stops to its average price; a stop the market has already passed would close it at once, so it stays */
export function breakEven(s: MarketSession) {
  const p = paper.positions.get(s.id);
  const last = paper.last(s.id);
  if (!p?.qty) return toast('No position', true);
  const stops = liveOrders(s.id).filter((o) => o.reduceOnly && o.status === 'pending-trigger' && o.type === 'stop' && o.side === (p.qty > 0 ? 'sell' : 'buy'));
  if (!stops.length) return toast('The position has no stop to move', true);
  if (p.qty > 0 ? last <= p.avgPx : last >= p.avgPx) return toast('Price is not beyond the entry: the stop was not moved', true);
  // rounded towards profit, so that breakeven is never a small loss
  const t = s.inst.tickSize;
  const px = +((p.qty > 0 ? Math.ceil(p.avgPx / t - 1e-9) : Math.floor(p.avgPx / t + 1e-9)) * t).toFixed(10);
  for (const o of stops) paper.modify(o.id, { stopPx: px }, s.book, s.now());
}

/** qty, exit strategy and one-click buttons */
export function TradeBar({ s, qty, setQty, after }: { s: MarketSession | null; qty: number; setQty: (q: number) => void; after?: () => void }) {
  useVersion(() => paper.version, 400);
  const go = (f: (s: MarketSession) => void) => () => {
    if (s) f(s);
    after?.();
  };
  const best = (side: 1 | -1) => (s ? s.book.toPrice(side > 0 ? s.book.bestBid : s.book.bestAsk) : NaN);
  return (
    <div className="ptools" role="group" aria-label="Simulated trading">
      <Badge kind="simulated" title="Orders go to the simulated account only" />
      <label>
        qty <Num value={qty} min={0} step={0.001} w={62} onChange={setQty} />
      </label>
      <label title="Stops and targets added to new entries (edit them in Paper Trading › Exits)">
        exits{' '}
        <select value={paper.exitOn} onChange={(e) => ((paper.exitOn = e.target.value), paper.configChanged(), after?.())}>
          <option value="">none</option>
          {paper.strategies.map((x) => (
            <option key={x.name}>{x.name}</option>
          ))}
        </select>
      </label>
      <button title="Add the chosen exits to the position held now, measured from its average price" disabled={!paper.exitOn} onClick={go((x) => { const st = paper.activeExit(); if (!st || !paper.attach(x.id, st, 'entry', x.inst.tickSize, x.now())) toast('No position', true); })}>
        attach
      </button>
      <span className="sep" />
      <button className="buy" onClick={go((x) => enter(x, qty, { side: 'buy', tif: 'IOC' }))}>Buy market</button>
      <button className="sell" onClick={go((x) => enter(x, qty, { side: 'sell', tif: 'IOC' }))}>Sell market</button>
      <button title="Limit at the best bid" onClick={go((x) => enter(x, qty, { side: 'buy', type: 'limit', price: best(1) }))}>Buy bid</button>
      <button title="Limit at the best ask" onClick={go((x) => enter(x, qty, { side: 'sell', type: 'limit', price: best(-1) }))}>Sell ask</button>
      <span className="sep" />
      <button onClick={go((x) => paper.flatten(x.id, x.book, x.now()))}>Flatten</button>
      <button title="Close the position and open the same size the other way" onClick={go((x) => paper.reverse(x.id, x.book, x.now()))}>Reverse</button>
      <button title="Move the position's stops to its average price" onClick={go(breakEven)}>Breakeven</button>
      <button onClick={go((x) => paper.cancelAll(x.now(), x.id))}>Cancel all</button>
    </div>
  );
}

/** what trading from the ladder needs, small enough for a narrow DOM: market orders, position buttons and an OCO bracket in ticks */
export function LadderTrade({ s, qty, setQty, after }: { s: MarketSession | null; qty: number; setQty: (q: number) => void; after?: () => void }) {
  useVersion(() => paper.version, 400);
  const go = (f: (s: MarketSession) => void) => () => {
    if (s) f(s);
    after?.();
  };
  const own = paper.strategies.find((x) => x.name === LADDER_BRACKET)?.steps[0];
  // first time: 0.1 % of price for the stop, twice that for the target
  const px = s && (s.book.ready ? s.book.mid() : paper.last(s.id));
  const auto = s && px && isFinite(px) ? Math.max(5, Math.round((px * 0.001) / s.inst.tickSize)) : 50;
  const stop = own?.stop ?? auto,
    target = own?.target ?? auto * 2;
  const on = paper.exitOn === LADDER_BRACKET;
  const set = (st: number, tg: number, name = LADDER_BRACKET) => {
    paper.strategies = ladderBracket(paper.strategies, st, tg);
    paper.exitOn = name;
    paper.configChanged();
    after?.();
  };
  const pos = s ? (paper.positions.get(s.id)?.qty ?? 0) : 0;
  const money = (ticks: number) => (s ? fmtPrice(ticks * s.inst.tickSize, s.inst.tickSize) : '');
  return (
    <div className="ladder-trade" role="group" aria-label="Simulated trading">
      <button className="buy" onClick={go((x) => enter(x, qty, { side: 'buy', tif: 'IOC' }))}>Buy mkt</button>
      <button className="sell" onClick={go((x) => enter(x, qty, { side: 'sell', tif: 'IOC' }))}>Sell mkt</button>
      <button title="Move the position's stops to its average price" disabled={!pos} onClick={go(breakEven)}>Breakeven</button>
      <button title="Close the position at the market and cancel every order of this market" disabled={!pos && !(s && liveOrders(s.id).length)} onClick={go((x) => paper.flatten(x.id, x.book, x.now()))}>Flatten</button>
      <button title="Close the position and open the same size the other way" disabled={!pos} onClick={go((x) => paper.reverse(x.id, x.book, x.now()))}>Reverse</button>
      <button title="Cancel every order of this market" onClick={go((x) => paper.cancelAll(x.now(), x.id))}>Cancel</button>
      <label>
        qty <Num value={qty} min={0} step={0.001} w={58} onChange={setQty} title="Quantity of each order" />
      </label>
      <label title="Added to every new entry: a stop and a target, each cancels the other (OCO)">
        OCO{' '}
        <select value={paper.exitOn} onChange={(e) => (e.target.value === LADDER_BRACKET ? set(stop, target) : ((paper.exitOn = e.target.value), paper.configChanged(), after?.()))}>
          <option value="">none</option>
          <option value={LADDER_BRACKET}>bracket, ticks</option>
          {paper.strategies.filter((x) => x.name !== LADDER_BRACKET).map((x) => (
            <option key={x.name}>{x.name}</option>
          ))}
        </select>
      </label>
      {on && (
        <>
          <label title={`Stop ${stop} ticks from the entry (${money(stop)})`}>
            stop <Num value={stop} min={0} w={52} onChange={(v) => set(v, target)} />
          </label>
          <label title={`Target ${target} ticks from the entry (${money(target)})`}>
            target <Num value={target} min={0} w={52} onChange={(v) => set(stop, v)} />
          </label>
        </>
      )}
      {pos !== 0 && paper.exitOn && (
        <button title="Add the chosen stop and target to the position held now" onClick={go((x) => { const st = paper.activeExit(); if (st) paper.attach(x.id, st, 'entry', x.inst.tickSize, x.now()); })}>Attach</button>
      )}
      <Badge kind="simulated" title="Orders go to the simulated account only" />
    </div>
  );
}

/** right-click menu at a price: what can be placed there depends on which side of the market it is */
export function TradeMenuItems({ s, price, qty }: { s: MarketSession; price: number; qty: number }) {
  const last = paper.last(s.id);
  const ref = isFinite(last) ? last : s.book.ready ? s.book.mid() : NaN;
  const px = roundPx(s, price);
  const t = s.inst.tickSize;
  const at = fmtPrice(px, t);
  const below = px < ref;
  const d = Math.abs(roundPx(s, ref) - px);
  const held = paper.positions.get(s.id)?.qty ?? 0;
  const orders = liveOrders(s.id);
  const stops = orders.filter((o) => o.reduceOnly && o.stopPx !== undefined && o.type === 'stop');
  const targets = orders.filter((o) => o.role === 'target');
  const lo = roundPx(s, ref - d),
    hi = roundPx(s, ref + d);
  const Item = ({ text, run }: { text: string; run: () => void }) => (
    <div className="mi" onClick={run}>
      {text}
    </div>
  );
  const move = (list: PaperOrder[]) => list.forEach((o) => paper.modify(o.id, o.type === 'limit' ? { price: px } : { stopPx: px }, s.book, s.now()));
  // a stop on the wrong side of the market would fire at once
  const stopSide = held > 0 ? px < ref : px > ref;
  return (
    <>
      <div className="mh">Simulated, {qty} at {at}</div>
      {below ? (
        <>
          <Item text="Buy limit" run={() => enter(s, qty, { side: 'buy', type: 'limit', price: px })} />
          <Item text="Buy limit, chasing (up to 0.2 %)" run={() => enter(s, qty, { side: 'buy', type: 'limit', price: px, chase: { max: Math.max(t, roundPx(s, ref * 0.002)) } })} />
          <Item text="Buy market if touched" run={() => enter(s, qty, { side: 'buy', type: 'mit', stopPx: px })} />
          <Item text="Sell stop" run={() => enter(s, qty, { side: 'sell', type: 'stop', stopPx: px })} />
        </>
      ) : (
        <>
          <Item text="Sell limit" run={() => enter(s, qty, { side: 'sell', type: 'limit', price: px })} />
          <Item text="Sell limit, chasing (up to 0.2 %)" run={() => enter(s, qty, { side: 'sell', type: 'limit', price: px, chase: { max: Math.max(t, roundPx(s, ref * 0.002)) } })} />
          <Item text="Sell market if touched" run={() => enter(s, qty, { side: 'sell', type: 'mit', stopPx: px })} />
          <Item text="Buy stop" run={() => enter(s, qty, { side: 'buy', type: 'stop', stopPx: px })} />
        </>
      )}
      {d > 0 && (
        <>
          <Item text={`Breakout: buy stop ${fmtPrice(hi, t)}, sell stop ${fmtPrice(lo, t)}`} run={() => enterPair(s, qty, { side: 'buy', type: 'stop', stopPx: hi }, { side: 'sell', type: 'stop', stopPx: lo })} />
          <Item text={`Fade: sell limit ${fmtPrice(hi, t)}, buy limit ${fmtPrice(lo, t)}`} run={() => enterPair(s, qty, { side: 'sell', type: 'limit', price: hi }, { side: 'buy', type: 'limit', price: lo })} />
        </>
      )}
      {held !== 0 && stopSide && (
        <>
          <Item text="Stop for the position" run={() => report(paper.place(spec(s, Math.abs(held), { side: held > 0 ? 'sell' : 'buy', type: 'stop', stopPx: px, reduceOnly: true }), s.book, s.now()))} />
          <Item text="Trailing stop for the position" run={() => report(paper.place(spec(s, Math.abs(held), { side: held > 0 ? 'sell' : 'buy', type: 'stop', stopPx: px, reduceOnly: true, trail: { by: d } }), s.book, s.now()))} />
        </>
      )}
      {held !== 0 && !stopSide && <Item text="Target for the position" run={() => report(paper.place(spec(s, Math.abs(held), { side: held > 0 ? 'sell' : 'buy', type: 'limit', price: px, reduceOnly: true }), s.book, s.now()))} />}
      {held !== 0 && stopSide && stops.length > 0 && <Item text="Move all stops here" run={() => move(stops)} />}
      {held !== 0 && !stopSide && targets.length > 0 && <Item text="Move all targets here" run={() => move(targets)} />}
      <Item text="Alert when price crosses" run={() => useAlerts.getState().add({ symbol: s.id, kind: 'line-cross', value: px, line: { kind: 'hline', t1: 0, p1: px }, note: `line at ${fmtPx(px)}`, repeat: false, sound: true })} />
    </>
  );
}

export interface TradeLine {
  id: number;
  y: number;
  /** right edge of the cancel cross */
  x0: number;
  x1: number;
}

const name = (o: PaperOrder) => `${o.role ?? (o.chase ? 'chase' : o.type === 'mit' ? 'touch' : o.type)}${o.trail ? ' trail' : ''}`;

/** position and working orders as price lines; returns where each order line is, for dragging and cancelling */
export function drawTradeLines(ctx: CanvasRenderingContext2D, o: { symbol: string; Y: (p: number) => number; x: number; w: number; top: number; bottom: number; tick: number; last: number; drag?: { id: number; y: number } | null }): TradeLine[] {
  const out: TradeLine[] = [];
  const tag = (x: number, y: number, text: string, col: string) => {
    ctx.font = `10px ${MONO}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const tw = ctx.measureText(text).width + 10;
    ctx.fillStyle = 'rgba(18,20,23,0.92)';
    ctx.fillRect(x, y - 8, tw, 16);
    ctx.strokeStyle = col;
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y - 7.5, tw - 1, 15);
    ctx.fillStyle = col;
    ctx.fillText(text, x + 5, y + 0.5);
    return tw;
  };
  const p = paper.positions.get(o.symbol);
  if (p?.qty) {
    const y = o.Y(p.avgPx);
    if (y >= o.top && y <= o.bottom) {
      const u = isFinite(o.last) ? p.qty * (o.last - p.avgPx) : 0;
      const col = u >= 0 ? C.buy : C.sell;
      hline(ctx, y, o.x, o.x + o.w, col, []);
      tag(o.x + 6, y, `SIM ${p.qty > 0 ? 'long' : 'short'} ${+Math.abs(p.qty).toFixed(6)} @ ${fmtPrice(p.avgPx, o.tick)}  ${u >= 0 ? '+' : ''}${u.toFixed(2)}`, col);
    }
  }
  const used: number[] = [];
  const labels: (() => void)[] = []; // after every line, so that none is struck through
  for (const k of liveOrders(o.symbol)) {
    const pr = k.type === 'limit' ? k.price : k.stopPx;
    if (pr === undefined) continue;
    const y = o.drag?.id === k.id ? o.drag.y : o.Y(pr);
    if (y < o.top || y > o.bottom) continue;
    const col = k.side === 'buy' ? C.buy : C.sell;
    hline(ctx, y, o.x, o.x + o.w, col, k.type === 'limit' ? [6, 4] : [2, 3]);
    // orders at one price: labels side by side
    const n = used.filter((q) => Math.abs(q - y) < 15).length;
    used.push(y);
    const x = o.x + o.w - 210 - n * 180;
    labels.push(() => out.push({ id: k.id, y, x0: x, x1: x + tag(x, y, `${k.side} ${+(k.qty - k.filled).toFixed(6)} ${name(k)}  ✕`, col) }));
  }
  labels.forEach((f) => f());
  return out;
}

/** what a click on the order lines means: the cross cancels, anywhere else on the line or label starts a drag */
export function hitTradeLine(lines: TradeLine[], x: number, y: number): { id: number; what: 'cancel' | 'move' } | null {
  const on = (l: TradeLine) => Math.abs(l.y - y) <= 8 && x >= l.x0 && x <= l.x1;
  const label = lines.find(on);
  if (label) return { id: label.id, what: x >= label.x1 - 16 ? 'cancel' : 'move' };
  const line = lines.find((l) => Math.abs(l.y - y) <= 4);
  return line ? { id: line.id, what: 'move' } : null;
}

/** drop a dragged order line at a price */
export function dropOrder(s: MarketSession | null, id: number, price: number) {
  const o = paper.orders.find((x) => x.id === id);
  if (!s || !o) return;
  const px = roundPx(s, price);
  const last = paper.last(s.id);
  const touch = o.type === 'mit' || o.type === 'lit';
  // a stop dragged across the market would fire at once: refuse, as most platforms do
  if (o.type !== 'limit' && isFinite(last) && ((o.side === 'buy') !== touch ? px <= last : px >= last)) return toast('That side of the market would trigger the order at once', true);
  paper.modify(id, o.type === 'limit' ? { price: px } : { stopPx: px }, s.book, s.now());
}
