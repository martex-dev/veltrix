/**
 * Footprint cell background colouring — the 20 Sierra Chart Numbers Bars
 * colouring methods (names from doc/NumbersBars.php, session 5) plus Veltrix's delta method.
 *
 * Sierra publishes the method NAMES, not their exact gradient/threshold maths, so each is a
 * transparent interpretation of its name:
 *   "… Percentage"  → intensity = a ratio in 0..1 (relative to the visible maximum or the cell itself)
 *   "… Actual"      → intensity = value ÷ threshold (user setting; 0 = auto = visible maximum)
 *   "Separate …"    → the bid half and the ask half of the cell are coloured independently
 *   "Diagonal …"    → compares ask[r] with bid[r−1 row] and bid[r] with ask[r+1 row]
 * Green = buyers (ask side) dominate, red = sellers (bid side), blue/violet = side-neutral.
 */
import { C } from './draw';
import type { FPBar, FPLevel } from '../../engines/footprint';

export type ColorBy =
  | 'none'
  | 'volume' // Volume Percentage
  | 'trades' // Trades Percentage
  | 'askbidpct' // AskVol/BidVol Percentage
  | 'domvap' // Dominant AskVol BidVol To Volume at Price Percentage
  | 'lastrel' // Above/At or Below Last
  | 'dominant' // Dominant Side AskVol BidVol Percentage
  | 'diagonal' // Diagonal Dominant Side AskVol BidVol Percentage
  | 'diagdomvap' // Diagonal Dominant AskVol BidVol to Volume at Price Percentage
  | 'diagdiffact' // Diagonal Dominant AskVol BidVol Difference - Actual
  | 'diagdiffrange' // AskVol BidVol Diagonal Difference Percentage of Bar Range
  | 'volact' // Volume - Actual
  | 'tradesact' // Trades - Actual
  | 'domact' // Dominant AskVol BidVol - Actual
  | 'diffact' // AskVol BidVol Difference - Actual
  | 'sepact' // Separate Ask Volume Bid Volume - Actual
  | 'sepdiagpct' // Separate Diagonal AskVol BidVol Percentage
  | 'seppct' // Separate AskVol BidVol Percentage
  | 'domtotact' // Dominant Total Volume - Actual
  | 'diffmaxdom' // AskVol BidVol Difference Percentage of Max Dominant Side
  | 'diagdomact' // Diagonal Dominant AskVol BidVol - Actual
  | 'delta'; // Veltrix: |ask − bid| relative to the visible maximum

export const COLOR_METHODS: { id: ColorBy; label: string; sierra: boolean; actual?: boolean }[] = [
  { id: 'volume', label: 'Volume %', sierra: true },
  { id: 'trades', label: 'Trades %', sierra: true },
  { id: 'askbidpct', label: 'AskVol/BidVol %', sierra: true },
  { id: 'domvap', label: 'Dominant to VAP %', sierra: true },
  { id: 'lastrel', label: 'Above / at-or-below last', sierra: true },
  { id: 'dominant', label: 'Dominant side %', sierra: true },
  { id: 'diagonal', label: 'Diagonal dominant side %', sierra: true },
  { id: 'diagdomvap', label: 'Diagonal dominant to VAP %', sierra: true },
  { id: 'diagdiffact', label: 'Diagonal difference – actual', sierra: true, actual: true },
  { id: 'diagdiffrange', label: 'Diagonal difference % of bar', sierra: true },
  { id: 'volact', label: 'Volume – actual', sierra: true, actual: true },
  { id: 'tradesact', label: 'Trades – actual', sierra: true, actual: true },
  { id: 'domact', label: 'Dominant – actual', sierra: true, actual: true },
  { id: 'diffact', label: 'Ask−bid difference – actual', sierra: true, actual: true },
  { id: 'sepact', label: 'Separate ask/bid – actual', sierra: true, actual: true },
  { id: 'sepdiagpct', label: 'Separate diagonal %', sierra: true },
  { id: 'seppct', label: 'Separate ask/bid %', sierra: true },
  { id: 'domtotact', label: 'Dominant total volume – actual', sierra: true, actual: true },
  { id: 'diffmaxdom', label: 'Difference % of max dominant', sierra: true },
  { id: 'diagdomact', label: 'Diagonal dominant – actual', sierra: true, actual: true },
  { id: 'delta', label: 'Delta (Veltrix)', sierra: false },
  { id: 'none', label: 'None', sierra: false },
];

/** visible-range maxima used by the relative methods */
export interface ColorCtx {
  maxLv: number; // max ask+bid of a cell
  maxD: number; // max |ask−bid| of a cell
  maxT: number; // max trades of a cell
  maxSide: number; // max single-side volume of a cell
  /** threshold for "Actual" methods (0 = auto: the matching visible maximum) */
  thr: number;
}

/** per-bar maxima for the "… of bar" methods */
export interface BarCtx {
  maxDiag: number; // max |diagonal difference| in the bar
  maxDom: number; // max(ask) or max(bid) — the larger — in the bar
}

export function barColorCtx(b: FPBar, g: number): BarCtx {
  let maxDiag = 0,
    maxA = 0,
    maxB = 0;
  for (const [r, l] of b.levels) {
    maxDiag = Math.max(maxDiag, Math.abs(diagDiff(b, r, l, g)));
    maxA = Math.max(maxA, l.ask);
    maxB = Math.max(maxB, l.bid);
  }
  return { maxDiag, maxDom: Math.max(maxA, maxB) };
}

/** signed diagonal difference with the larger magnitude: +(ask[r] − bid[r−g]) or −(bid[r] − ask[r+g]) */
export function diagDiff(b: FPBar, r: number, l: FPLevel, g: number) {
  const up = l.ask - (b.levels.get(r - g)?.bid ?? 0);
  const dn = l.bid - (b.levels.get(r + g)?.ask ?? 0);
  return up >= dn ? up : -dn;
}

const clamp = (x: number) => (x > 1 ? 1 : x < 0 ? 0 : x || 0);
const side = (buy: boolean, a: number, k = 0.55) => (buy ? C.buyA(0.04 + clamp(a) * k) : C.sellA(0.04 + clamp(a) * k));
const neutral = (a: number) => `rgba(122,167,217,${0.04 + clamp(a) * 0.32})`;
const actual = (v: number, thr: number, auto: number) => (thr > 0 ? v / thr : auto > 0 ? v / auto : 0);

export type CellFill = string | null | { bid: string | null; ask: string | null };

export function cellFill(by: ColorBy, l: FPLevel, r: number, b: FPBar, g: number, cx: ColorCtx, bx: BarCtx | null): CellFill {
  const tot = l.bid + l.ask;
  const d = l.ask - l.bid;
  const below = () => b.levels.get(r - g)?.bid ?? 0;
  const above = () => b.levels.get(r + g)?.ask ?? 0;
  switch (by) {
    case 'none':
      return null;
    case 'volume':
      return neutral(cx.maxLv ? tot / cx.maxLv : 0);
    case 'trades':
      return `rgba(157,143,224,${0.04 + (cx.maxT ? (l.at + l.bt) / cx.maxT : 0) * 0.4})`;
    case 'delta':
      return side(d >= 0, cx.maxD ? Math.abs(d) / cx.maxD : 0, 0.45);
    case 'askbidpct': {
      // ask share of the cell: 50% → neutral, 100% → full green, 0% → full red
      const p = tot > 0 ? l.ask / tot : 0.5;
      return side(p >= 0.5, Math.abs(p - 0.5) * 2, 0.5);
    }
    case 'dominant': {
      const dom = tot > 0 ? Math.max(l.ask, l.bid) / tot : 0.5;
      return side(l.ask >= l.bid, (dom - 0.5) * 2, 0.5);
    }
    case 'domvap':
      // dominant side volume relative to the largest volume-at-price
      return side(l.ask >= l.bid, cx.maxLv ? Math.max(l.ask, l.bid) / cx.maxLv : 0, 0.55);
    case 'diagonal': {
      const bl = below(),
        ab = above();
      const rb = bl > 0 ? l.ask / bl : l.ask > 0 ? 4 : 0;
      const rs = ab > 0 ? l.bid / ab : l.bid > 0 ? 4 : 0;
      const k = Math.max(rb, rs);
      return side(rb >= rs, (k - 1) / 4, 0.5);
    }
    case 'diagdomvap': {
      // the side that wins the diagonal comparison, its volume relative to the largest VAP
      const upSide = l.ask - below() >= l.bid - above();
      return side(upSide, cx.maxLv ? (upSide ? l.ask : l.bid) / cx.maxLv : 0, 0.55);
    }
    case 'diagdiffact': {
      const x = diagDiff(b, r, l, g);
      return side(x >= 0, actual(Math.abs(x), cx.thr, cx.maxD), 0.55);
    }
    case 'diagdiffrange': {
      const x = diagDiff(b, r, l, g);
      return side(x >= 0, bx && bx.maxDiag ? Math.abs(x) / bx.maxDiag : 0, 0.55);
    }
    case 'volact':
      return neutral(actual(tot, cx.thr, cx.maxLv));
    case 'tradesact':
      return `rgba(157,143,224,${0.04 + clamp(actual(l.at + l.bt, cx.thr, cx.maxT)) * 0.4})`;
    case 'domact':
      return side(l.ask >= l.bid, actual(Math.max(l.ask, l.bid), cx.thr, cx.maxSide), 0.55);
    case 'diffact':
      return side(d >= 0, actual(Math.abs(d), cx.thr, cx.maxD), 0.55);
    case 'domtotact':
      // total volume intensity, coloured by the dominant side
      return side(l.ask >= l.bid, actual(tot, cx.thr, cx.maxLv), 0.5);
    case 'diffmaxdom':
      return side(d >= 0, bx && bx.maxDom ? Math.abs(d) / bx.maxDom : 0, 0.55);
    case 'diagdomact': {
      const upSide = l.ask - below() >= l.bid - above();
      return side(upSide, actual(upSide ? l.ask : l.bid, cx.thr, cx.maxSide), 0.55);
    }
    case 'sepact':
      return { bid: C.sellA(0.04 + clamp(actual(l.bid, cx.thr, cx.maxSide)) * 0.55), ask: C.buyA(0.04 + clamp(actual(l.ask, cx.thr, cx.maxSide)) * 0.55) };
    case 'seppct':
      return { bid: C.sellA(0.04 + (tot ? l.bid / tot : 0) * 0.55), ask: C.buyA(0.04 + (tot ? l.ask / tot : 0) * 0.55) };
    case 'sepdiagpct': {
      // ask half: ask[r] share of (ask[r] + bid[r−1]); bid half: bid[r] share of (bid[r] + ask[r+1])
      const bl = below(),
        ab = above();
      return { bid: C.sellA(0.04 + (l.bid + ab ? l.bid / (l.bid + ab) : 0) * 0.55), ask: C.buyA(0.04 + (l.ask + bl ? l.ask / (l.ask + bl) : 0) * 0.55) };
    }
    case 'lastrel': {
      const cr = Math.floor(b.c / g) * g;
      return r > cr ? C.sellA(0.12) : C.buyA(0.12);
    }
  }
}
