import { describe, expect, it } from 'vitest';
import { PaperEngine, isLive, type OrderSpec } from '../src/paper/engine';
import { DEFAULT_EXITS, distance, exitLegs, riskQty, type ExitStrategy } from '../src/paper/exits';
import { OrderBook } from '../src/engines/orderbook';

const book = (bid = 99, ask = 100) => {
  const b = new OrderBook(1);
  b.loadSnapshot({ ts: 0, bids: [[bid, 1000]], asks: [[ask, 1000]] });
  return b;
};
const pe0 = () => new PaperEngine({ takerBps: 0, makerBps: 0, limits: { maxOrderQty: 1e6, maxPositionNotional: 1e9, maxDailyLoss: 1e9 }, leverage: 100 });
const spec = (o: Partial<OrderSpec>): OrderSpec => ({ symbol: 'X', side: 'buy', type: 'market', qty: 1, reduceOnly: false, postOnly: false, tif: 'GTC', ...o });
const strat = (o: Partial<ExitStrategy>): ExitStrategy => ({ name: 'T', unit: 'ticks', steps: [{ pct: 100, stop: 5, stopType: 'stop', target: 10, targetType: 'limit' }], breakeven: 0, breakevenPlus: 0, breakevenOnTarget: false, risk: { kind: 'none', value: 0 }, ...o });

describe('exit strategy arithmetic', () => {
  it('turns distances into prices on the right side', () => {
    expect(exitLegs(strat({}), 'buy', 100, 1)).toEqual([{ share: 1, stop: 95, target: 110, mit: false }]);
    expect(exitLegs(strat({}), 'sell', 100, 1)).toEqual([{ share: 1, stop: 105, target: 90, mit: false }]);
    expect(exitLegs(DEFAULT_EXITS[0], 'buy', 50_000, 0.1)[0]).toMatchObject({ stop: 49_750, target: 50_500 });
  });
  it('rounds percent distances to ticks, at least one', () => {
    expect(distance('percent', 1, 123.4, 0.5)).toBe(1);
    expect(distance('percent', 0.0001, 100, 1)).toBe(1);
    expect(distance('ticks', 0, 100, 1)).toBe(0);
  });
  it('shares above 100 % are scaled down, a smaller sum leaves the rest without exits', () => {
    const s = (a: number, b: number) => exitLegs(strat({ steps: [a, b].map((pct) => ({ pct, stop: 5, stopType: 'stop' as const, target: 0, targetType: 'limit' as const })) }), 'buy', 100, 1).map((l) => l.share);
    expect(s(100, 100)).toEqual([0.5, 0.5]);
    expect(s(50, 25)).toEqual([0.5, 0.25]);
  });
  it('sizes the entry so that the stops lose the allowed amount, rounded down to lots', () => {
    const x = strat({ risk: { kind: 'amount', value: 33 } });
    expect(riskQty(x, 1e5, 'buy', 100, 1, 1)).toBe(6);
    expect(riskQty({ ...x, risk: { kind: 'percent', value: 1 } }, 10_000, 'buy', 100, 1, 0.1)).toBe(20);
    expect(riskQty(strat({}), 1e5, 'buy', 100, 1, 1)).toBeNaN();
    const open = strat({ risk: { kind: 'amount', value: 33 }, steps: [{ pct: 50, stop: 5, stopType: 'stop', target: 0, targetType: 'limit' }] });
    expect(riskQty(open, 1e5, 'buy', 100, 1, 1)).toBeNaN(); // half has no stop
  });
});

describe('exit strategies on the simulated account', () => {
  const on = (pe: PaperEngine, x: ExitStrategy) => ((pe.strategies = [x]), (pe.exitOn = x.name));
  const two = strat({
    breakevenPlus: 1,
    breakevenOnTarget: true,
    steps: [
      { pct: 50, stop: 5, stopType: 'stop', target: 5, targetType: 'limit' },
      { pct: 50, stop: 5, stopType: 'stop', target: 20, targetType: 'mit' },
    ],
  });
  it('places each step as a pair, and a filled target moves the other stop to breakeven', () => {
    const pe = pe0();
    const b = book();
    on(pe, two);
    pe.enter(spec({ qty: 4 }), b, 0); // long 4 at 100
    const kids = pe.orders.filter((o) => o.parentId);
    expect(kids.map((o) => [o.type, o.qty, o.price ?? o.stopPx])).toEqual([['limit', 2, 105], ['stop', 2, 95], ['mit', 2, 120], ['stop', 2, 95]]);
    pe.onTrade('X', 1, 106, 1, 'buy', b); // through the first target
    expect(pe.pos('X').qty).toBe(2);
    expect(kids[1].status).toBe('cancelled');
    expect(kids[3].stopPx).toBe(101);
    b.loadSnapshot({ ts: 2, bids: [[119, 1000]], asks: [[120, 1000]] });
    pe.onTrade('X', 2, 120, 1, 'buy', b); // touch: market sell at the bid
    expect(pe.pos('X').qty).toBe(0);
    expect(kids[2].avgPx).toBe(119);
    expect(kids[3].status).toBe('cancelled');
  });
  it('does not attach to an order that only reduces the position', () => {
    const pe = pe0();
    const b = book();
    on(pe, strat({}));
    pe.place(spec({ qty: 2 }), b, 0);
    pe.enter(spec({ qty: 1, side: 'sell' }), b, 1);
    expect(pe.orders.filter((o) => o.parentId)).toEqual([]);
    pe.enter(spec({ qty: 5, side: 'sell' }), b, 1); // flips: protected
    expect(pe.orders.filter((o) => o.parentId).length).toBe(2);
  });
  it('a later partial fill gets new exits when the first ones are already done', () => {
    const pe = pe0();
    const b = book();
    const o = pe.place(spec({ type: 'limit', price: 99, qty: 3, exits: strat({}), tick: 1 }), b, 0);
    pe.onTrade('X', 1, 99, 1001, 'sell', b); // one lot
    pe.onTrade('X', 2, 110, 1, 'buy', b); // target at 109 filled
    expect(pe.pos('X').qty).toBe(0);
    pe.onTrade('X', 3, 98, 5, 'sell', b); // the rest fills
    expect(o.status).toBe('filled');
    expect(pe.pos('X').qty).toBe(2);
    expect(pe.orders.filter((k) => k.parentId === o.id && isLive(k)).map((k) => k.qty)).toEqual([2, 2]);
  });
  it('a partly filled target takes its fill off the stop of the pair', () => {
    const pe = pe0();
    const b = book();
    pe.place(spec({ qty: 4, bracket: { tp: 110, sl: 90 } }), b, 0);
    pe.onTrade('X', 1, 110, 1.5, 'buy', b);
    expect(pe.orders.find((o) => o.type === 'stop')!.qty).toBe(2.5);
    pe.onTrade('X', 2, 90, 1, 'sell', b);
    expect(pe.pos('X').qty).toBe(0);
  });
  it('breakeven after a distance, once and in favour only', () => {
    const pe = pe0();
    const b = book();
    on(pe, strat({ breakeven: 3, breakevenPlus: 1 }));
    pe.enter(spec({ side: 'sell' }), b, 0); // short at 99
    const sl = pe.orders.find((o) => o.type === 'stop')!;
    pe.onTrade('X', 1, 97, 1, 'sell', b);
    expect(sl.stopPx).toBe(104);
    pe.onTrade('X', 2, 96, 1, 'sell', b);
    expect(sl.stopPx).toBe(98);
  });
  it('attaches to a position already held', () => {
    const pe = pe0();
    const b = book();
    pe.place(spec({ qty: 2 }), b, 0);
    pe.onTrade('X', 1, 103, 1, 'buy', b);
    expect(pe.attach('X', two, 'last', 1, 2)).toBe(4);
    expect(pe.orders.filter((o) => o.role === 'stop').map((o) => o.stopPx)).toEqual([98, 98]);
    expect(pe.attach('Y', two, 'last', 1, 2)).toBe(0);
  });
  it('saves strategies with the account', () => {
    const pe = pe0();
    on(pe, two);
    const q = pe0();
    q.load(JSON.parse(JSON.stringify(pe.toJSON())));
    expect(q.activeExit()).toEqual(two);
  });
});

describe('order types', () => {
  it('market if touched waits for the pullback, limit if touched then rests', () => {
    const pe = pe0();
    const b = book();
    const mit = pe.place(spec({ type: 'mit', stopPx: 97 }), b, 0);
    const lit = pe.place(spec({ type: 'lit', stopPx: 97, price: 96 }), b, 0);
    pe.onTrade('X', 1, 98, 1, 'sell', b);
    expect([mit.status, lit.status]).toEqual(['pending-trigger', 'pending-trigger']);
    pe.onTrade('X', 2, 97, 1, 'sell', b);
    expect([mit.status, mit.avgPx]).toEqual(['filled', 100]);
    expect([lit.status, lit.type]).toEqual(['working', 'limit']);
    pe.onTrade('X', 3, 95, 1, 'sell', b);
    expect(lit.avgPx).toBe(96);
  });
  it("a step trailing stop reproduces Sierra's example", () => {
    const pe = pe0();
    const b = book();
    pe.place(spec({}), b, 0);
    const o = pe.place(spec({ side: 'sell', type: 'stop', stopPx: 95, reduceOnly: true, trail: { by: 5, step: 2 } }), b, 0);
    const at = (p: number) => (pe.onTrade('X', 1, p, 1, 'buy', b), o.stopPx);
    expect([100, 101, 102, 103, 104, 101].map(at)).toEqual([95, 95, 97, 97, 99, 99]);
  });
  it('a triggered trailing stop starts at its trigger', () => {
    const pe = pe0();
    const b = book();
    pe.place(spec({}), b, 0);
    const o = pe.place(spec({ side: 'sell', type: 'stop', stopPx: 90, reduceOnly: true, trail: { by: 3, from: 106 } }), b, 0);
    const at = (p: number) => (pe.onTrade('X', 1, p, 1, 'buy', b), o.stopPx);
    expect([105, 106, 109, 108].map(at)).toEqual([90, 103, 106, 106]);
  });
  it('a chasing limit follows price away from it, up to its maximum', () => {
    const pe = pe0();
    const b = book(90, 120);
    const o = pe.place(spec({ type: 'limit', price: 98, chase: { max: 3 } }), b, 0);
    const at = (p: number) => (pe.onTrade('X', 1, p, 0.001, 'buy', b), o.price);
    expect([100, 101, 100, 102, 110].map(at)).toEqual([98, 99, 99, 100, 101]);
  });
  it('a touch-chasing limit waits until price has reached it', () => {
    const pe = pe0();
    const b = book(90, 120);
    const o = pe.place(spec({ side: 'sell', type: 'limit', price: 105, chase: { max: 10, touch: true } }), b, 0);
    o.queueAhead = 1000;
    const at = (p: number) => (pe.onTrade('X', 1, p, 0.001, 'buy', b), o.price);
    expect([100, 98, 105, 104, 103].map(at)).toEqual([105, 105, 105, 104, 103]);
  });
  it('one of a pair filling cancels the other', () => {
    const pe = pe0();
    const b = book();
    const [up, dn] = pe.enterPair(spec({ type: 'stop', stopPx: 105 }), spec({ side: 'sell', type: 'stop', stopPx: 94 }), b, 0);
    pe.onTrade('X', 1, 105, 1, 'buy', b);
    expect([up.status, dn.status]).toEqual(['filled', 'cancelled']);
    // a first order that fills at once leaves nothing to pair
    expect(pe.enterPair(spec({}), spec({ side: 'sell', type: 'limit', price: 120 }), b, 2).length).toBe(1);
  });
  it('orders end at their expiry time', () => {
    const pe = pe0();
    const o = pe.place(spec({ type: 'limit', price: 90, expires: 1000 }), book(), 0);
    pe.expire(999);
    expect(o.status).toBe('working');
    pe.expire(1000);
    expect([o.status, o.reason]).toEqual(['cancelled', 'expired']);
  });
  it('moving an order: the limit requeues, a trailing stop keeps its new distance', () => {
    const pe = pe0();
    const b = book();
    const l = pe.place(spec({ type: 'limit', price: 98 }), b, 0);
    pe.modify(l.id, { price: 99 }, b, 1);
    expect([l.price, l.queueAhead]).toEqual([99, 1000]);
    pe.modify(l.id, { price: 100 }, b, 1); // crosses the spread: fills
    expect(l.status).toBe('filled');
    const st = pe.place(spec({ side: 'sell', type: 'stop', stopPx: 95, reduceOnly: true, trail: { by: 5 } }), b, 2);
    pe.onTrade('X', 3, 100, 1, 'buy', b);
    pe.modify(st.id, { stopPx: 92 }, b, 4);
    pe.onTrade('X', 5, 101, 1, 'buy', b);
    expect(st.stopPx).toBe(93);
  });
  it('reverse turns the position around', () => {
    const pe = pe0();
    const b = book();
    pe.place(spec({ qty: 3 }), b, 0);
    pe.reverse('X', b, 1);
    expect(pe.pos('X').qty).toBe(-3);
  });
});

describe('CSV numbers', () => {
  it('are written the way spreadsheets read them', async () => {
    const { plainNumber, csvField } = await import('../src/ui/grab');
    expect(['10,215', '−28.4', '+1,234.5', '-12.5%', '45.3%', 'a, b', '1,2', ''].map(plainNumber)).toEqual(['10215', '-28.4', '1234.5', '-12.5%', '45.3%', 'a, b', '1,2', '']);
    expect(csvField('10,215')).toBe('10215');
  });
});
