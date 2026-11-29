/**
 * Execution Pro-style automation on the paper account (session 13): breakeven stop,
 * trailing stop, cancel-all-on-flat. Stops only move in the position's favour.
 */
import { describe, it, expect } from 'vitest';
import { PaperEngine } from '../src/paper/engine';
import { OrderBook } from '../src/engines/orderbook';

const book = () => {
  const b = new OrderBook(1);
  b.loadSnapshot({ ts: 0, bids: [[99, 100]], asks: [[100, 100]] });
  return b;
};
const longWithStop = (pe: PaperEngine, b: OrderBook, sl = 90, tp?: number) => {
  pe.place({ symbol: 'X', side: 'buy', type: 'market', qty: 1, reduceOnly: false, postOnly: false, tif: 'IOC', bracket: { sl, tp } }, b, 0);
  return pe.orders.find((o) => o.type === 'stop' && o.reduceOnly)!;
};

describe('Execution Pro automation (paper)', () => {
  it('moves the protective stop to entry + offset once price has moved N ticks in favour', () => {
    const pe = new PaperEngine({ takerBps: 0, makerBps: 0 });
    const b = book();
    Object.assign(pe.automation, { breakevenTicks: 5, breakevenPlus: 1 });
    const sl = longWithStop(pe, b); // long 1 @ 100
    pe.onTrade('X', 1, 104, 1, 'buy', b);
    expect(sl.stopPx).toBe(90); // 4 ticks: not yet
    pe.onTrade('X', 2, 105, 1, 'buy', b);
    expect(sl.stopPx).toBe(101);
    pe.onTrade('X', 3, 102, 1, 'sell', b); // pull-back does not move it back
    expect(sl.stopPx).toBe(101);
  });

  it('trails N ticks behind the best price after the trigger, never loosening', () => {
    const pe = new PaperEngine({ takerBps: 0, makerBps: 0 });
    const b = book();
    Object.assign(pe.automation, { trailTrigger: 3, trailTicks: 2 });
    const sl = longWithStop(pe, b);
    pe.onTrade('X', 1, 103, 1, 'buy', b);
    expect(sl.stopPx).toBe(101);
    pe.onTrade('X', 2, 108, 1, 'buy', b);
    expect(sl.stopPx).toBe(106);
    pe.onTrade('X', 3, 107, 1, 'sell', b);
    expect(sl.stopPx).toBe(106);
    expect(pe.log.filter((l) => l.msg.startsWith(`STOP #${sl.id}`)).map((l) => l.msg)).toEqual([`STOP #${sl.id} 90 → 106 (trail)`]); // moves merged
    pe.onTrade('X', 4, 106, 1, 'sell', b); // stop triggers → flat
    expect(pe.positions.get('X')!.qty).toBe(0);
  });

  it('works for shorts: stops move down only', () => {
    const pe = new PaperEngine({ takerBps: 0, makerBps: 0 });
    const b = book();
    Object.assign(pe.automation, { breakevenTicks: 2, breakevenPlus: 0, trailTrigger: 6, trailTicks: 3 });
    pe.place({ symbol: 'X', side: 'sell', type: 'market', qty: 1, reduceOnly: false, postOnly: false, tif: 'IOC', bracket: { sl: 110 } }, b, 0); // short @ 99
    const sl = pe.orders.find((o) => o.type === 'stop')!;
    pe.onTrade('X', 1, 97, 1, 'sell', b);
    expect(sl.stopPx).toBe(99); // breakeven
    pe.onTrade('X', 2, 92, 1, 'sell', b);
    expect(sl.stopPx).toBe(95); // trail 92 + 3, tighter than breakeven
  });

  it('without automation nothing moves; cancel-all-on-flat clears the remaining orders', () => {
    const pe = new PaperEngine({ takerBps: 0, makerBps: 0 });
    const b = book();
    const sl = longWithStop(pe, b, 90, 120);
    pe.place({ symbol: 'X', side: 'buy', type: 'limit', price: 80, qty: 1, reduceOnly: false, postOnly: false, tif: 'GTC' }, b, 0);
    pe.onTrade('X', 1, 115, 1, 'buy', b);
    expect(sl.stopPx).toBe(90);
    pe.automation.cancelAllOnFlat = true;
    pe.place({ symbol: 'X', side: 'sell', type: 'market', qty: 1, reduceOnly: true, postOnly: false, tif: 'IOC' }, b, 2); // flatten by hand
    pe.onTrade('X', 3, 99, 1, 'sell', b);
    const live = pe.orders.filter((o) => ['working', 'partial', 'pending-trigger'].includes(o.status));
    expect(live).toEqual([]);
  });

  it('automation settings persist with the account', () => {
    const pe = new PaperEngine();
    const v = pe.version;
    pe.automation.trailTrigger = 7;
    pe.configChanged(); // what the Paper panel calls on every settings edit — the saver writes on version changes
    expect(pe.version).toBeGreaterThan(v);
    const pe2 = new PaperEngine();
    pe2.load(JSON.parse(JSON.stringify(pe.toJSON())));
    expect(pe2.automation.trailTrigger).toBe(7);
  });
});

describe('reduce-only at fill time, brackets on partial fills, scale-out and partial-fill rules', () => {
  const limitBuy = (pe: PaperEngine, b: OrderBook, price: number, qty: number, bracket?: { tp?: number; sl?: number }) =>
    pe.place({ symbol: 'X', side: 'buy', type: 'limit', price, qty, reduceOnly: false, postOnly: false, tif: 'GTC', bracket }, b, 0);

  it('a reduce-only stop larger than the position closes it and never flips it', () => {
    const pe = new PaperEngine({ takerBps: 0, makerBps: 0 });
    const b = book();
    const sl = longWithStop(pe, b, 95, 120); // long 1 with a 1-lot stop and target
    pe.place({ symbol: 'X', side: 'sell', type: 'market', qty: 0.6, reduceOnly: false, postOnly: false, tif: 'IOC' }, b, 1); // scale out by hand
    pe.onTrade('X', 2, 95, 1, 'sell', b); // stop triggers for 1 lot, only 0.4 is left
    expect(pe.positions.get('X')!.qty).toBeCloseTo(0, 12);
    expect(sl.filled).toBeCloseTo(0.4, 12);
    expect(sl.status).toBe('cancelled'); // remainder cancelled
    expect(pe.orders.find((o) => o.type === 'limit' && o.reduceOnly)!.status).toBe('cancelled'); // OCO target too
  });

  it('a reduce-only order with nothing left to reduce is cancelled when it would fill', () => {
    const pe = new PaperEngine({ takerBps: 0, makerBps: 0 });
    const b = book();
    const sl = longWithStop(pe, b, 95);
    pe.place({ symbol: 'X', side: 'sell', type: 'market', qty: 1, reduceOnly: false, postOnly: false, tif: 'IOC' }, b, 1);
    pe.onTrade('X', 2, 95, 1, 'sell', b);
    expect(pe.positions.get('X')!.qty).toBe(0);
    expect([sl.filled, sl.status]).toEqual([0, 'cancelled']);
  });

  it('bracket orders appear on the first partial fill and grow with the filled size', () => {
    const pe = new PaperEngine({ takerBps: 0, makerBps: 0 });
    const b = book();
    const o = limitBuy(pe, b, 99, 3, { tp: 110, sl: 90 }); // 100 ahead in the queue
    pe.onTrade('X', 1, 99, 101, 'sell', b); // 100 queue + 1 for us
    const kids = () => pe.orders.filter((k) => k.parentId === o.id);
    expect(o.status).toBe('partial');
    expect(kids().map((k) => k.qty)).toEqual([1, 1]);
    pe.onTrade('X', 2, 98, 1, 'sell', b); // trades through: rest fills
    expect(o.status).toBe('filled');
    expect(kids().map((k) => k.qty)).toEqual([3, 3]);
  });

  it('cancel rest after a partial fill leaves brackets sized to what filled', () => {
    const pe = new PaperEngine({ takerBps: 0, makerBps: 0 });
    const b = book();
    pe.automation.cancelRestOnPartial = true;
    const o = limitBuy(pe, b, 99, 3, { sl: 90 });
    pe.onTrade('X', 1, 99, 101.5, 'sell', b);
    expect([o.filled, o.status]).toEqual([1.5, 'cancelled']);
    expect(pe.orders.find((k) => k.parentId === o.id)!.qty).toBe(1.5);
  });

  it('resize on scale-out shrinks exit orders to the open position', () => {
    const pe = new PaperEngine({ takerBps: 0, makerBps: 0 });
    const b = book();
    pe.automation.resizeOnScaleOut = true;
    const sl = longWithStop(pe, b, 90, 120);
    const tp = pe.orders.find((k) => k.type === 'limit' && k.reduceOnly)!;
    pe.place({ symbol: 'X', side: 'sell', type: 'market', qty: 0.25, reduceOnly: true, postOnly: false, tif: 'IOC' }, b, 1);
    expect([sl.qty, tp.qty]).toEqual([0.75, 0.75]);
    expect(pe.log.some((l) => l.msg.startsWith(`RESIZE #${sl.id} 1 → 0.75`))).toBe(true);
  });
});

describe('restored accounts', () => {
  it('a new bracket after reload never shares an OCO group with a restored working bracket', () => {
    const b = book();
    const pe = new PaperEngine({ takerBps: 0, makerBps: 0 });
    longWithStop(pe, b, 90, 120);
    const saved = JSON.parse(JSON.stringify(pe.toJSON()));
    const bump = 1; // the restored group equals the next group this page would hand out (as after a reload)
    saved.orders.forEach((o: any) => o.ocoGroup && (o.ocoGroup += bump));
    const pe2 = new PaperEngine({ takerBps: 0, makerBps: 0 });
    pe2.load(saved);
    pe2.place({ symbol: 'Y', side: 'buy', type: 'market', qty: 1, reduceOnly: false, postOnly: false, tif: 'IOC', bracket: { sl: 90 } }, b, 1);
    const groups = pe2.orders.filter((o) => o.ocoGroup).map((o) => o.ocoGroup);
    const newG = pe2.orders.find((o) => o.symbol === 'Y' && o.ocoGroup)!.ocoGroup!;
    expect(groups.filter((g) => g === newG).length).toBe(1);
  });
});

