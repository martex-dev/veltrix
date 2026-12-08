/**
 * Exit strategies for the simulated account (MotiveWave exit strategies, Sierra attached orders,
 * Jigsaw auto-strategies): when an entry fills, its stops and targets are placed at set distances,
 * split over several steps, each step a stop/target pair that cancels the other.
 */
export interface ExitStep {
  /** share of the filled quantity, % */
  pct: number;
  /** distance from the entry price, in the strategy's unit; 0 = none */
  stop: number;
  stopType: 'stop' | 'trail' | 'step';
  /** step trailing stop: the stop moves in jumps of this size */
  step?: number;
  /** trailing starts only after price has moved this far in favour (0 = at once) */
  trailAfter?: number;
  target: number;
  targetType: 'limit' | 'mit';
}

export interface ExitStrategy {
  name: string;
  unit: 'ticks' | 'percent';
  steps: ExitStep[];
  /** stops go to the entry price + plus once price has moved this far in favour (0 = never) */
  breakeven: number;
  breakevenPlus: number;
  /** the other steps' stops go to the entry price + plus when a target fills */
  breakevenOnTarget: boolean;
  /** size of the entry from what may be lost at the stops; 'none' = the typed quantity */
  risk: { kind: 'none' | 'percent' | 'amount'; value: number };
}

export interface ExitLeg {
  /** share of the filled quantity, 0..1 */
  share: number;
  stop?: number;
  target?: number;
  mit?: boolean;
  trail?: { by: number; step?: number; from?: number };
}

const step = (pct: number, stop: number, target: number): ExitStep => ({ pct, stop, stopType: 'stop', target, targetType: 'limit' });
const none = { kind: 'none' as const, value: 1 };
export const DEFAULT_EXITS: ExitStrategy[] = [
  { name: 'Bracket 1', unit: 'percent', steps: [step(100, 0.5, 1)], breakeven: 0, breakevenPlus: 0, breakevenOnTarget: false, risk: none },
  { name: 'Bracket 2', unit: 'percent', steps: [step(50, 0.5, 0.5), step(50, 0.5, 1)], breakeven: 0, breakevenPlus: 0, breakevenOnTarget: true, risk: none },
  { name: 'Bracket 3', unit: 'percent', steps: [step(34, 0.5, 0.5), step(33, 0.5, 1), step(33, 0.5, 2)], breakeven: 0, breakevenPlus: 0, breakevenOnTarget: true, risk: none },
];

/** the bracket set on the DOM ladder: one stop and one target, each cancels the other */
export const LADDER_BRACKET = 'Ladder bracket';
export function ladderBracket(list: ExitStrategy[], stop: number, target: number): ExitStrategy[] {
  const x: ExitStrategy = { name: LADDER_BRACKET, unit: 'ticks', steps: [step(100, Math.max(0, Math.round(stop)), Math.max(0, Math.round(target)))], breakeven: 0, breakevenPlus: 0, breakevenOnTarget: false, risk: none };
  return list.some((s) => s.name === LADDER_BRACKET) ? list.map((s) => (s.name === LADDER_BRACKET ? x : s)) : [...list, x];
}

/** a distance in price units, rounded to whole ticks (at least one) */
export function distance(unit: ExitStrategy['unit'], v: number, base: number, tick: number): number {
  if (!(v > 0)) return 0;
  const raw = unit === 'ticks' ? v * tick : (base * v) / 100;
  return tick > 0 ? Math.max(1, Math.round(raw / tick)) * tick : raw;
}

const px = (v: number, tick: number) => +(tick > 0 ? Math.round(v / tick) * tick : v).toFixed(10);

/** the stop and target prices of each step for an entry at `base` */
export function exitLegs(x: ExitStrategy, side: 'buy' | 'sell', base: number, tick: number): ExitLeg[] {
  const dir = side === 'buy' ? 1 : -1;
  const steps = x.steps.filter((s) => s.pct > 0 && (s.stop > 0 || s.target > 0));
  const sum = x.steps.reduce((a, s) => a + Math.max(0, s.pct), 0);
  const scale = sum > 100 ? 100 / sum : 1;
  const d = (v: number) => distance(x.unit, v, base, tick);
  return steps.map((s) => ({
    share: (s.pct * scale) / 100,
    ...(s.stop > 0 ? { stop: px(base - dir * d(s.stop), tick) } : {}),
    ...(s.target > 0 ? { target: px(base + dir * d(s.target), tick), mit: s.targetType === 'mit' } : {}),
    ...(s.stop > 0 && s.stopType !== 'stop' ? { trail: { by: d(s.stop), ...(s.stopType === 'step' ? { step: d(s.step || s.stop) } : {}), ...(s.trailAfter ? { from: px(base + dir * d(s.trailAfter), tick) } : {}) } } : {}),
  }));
}

/**
 * Quantity whose loss at the stops equals the allowed risk, rounded down to whole lots. NaN when the
 * strategy sizes nothing or leaves part of the position without a stop (the loss is then unlimited).
 */
export function riskQty(x: ExitStrategy, equity: number, side: 'buy' | 'sell', base: number, tick: number, lot: number): number {
  if (x.risk.kind === 'none') return NaN;
  const legs = exitLegs(x, side, base, tick);
  const covered = legs.reduce((a, l) => a + (l.stop !== undefined ? l.share : 0), 0);
  if (covered < 0.9999) return NaN;
  const perUnit = legs.reduce((a, l) => a + l.share * Math.abs(base - l.stop!), 0);
  const money = x.risk.kind === 'percent' ? (equity * x.risk.value) / 100 : x.risk.value;
  if (!(perUnit > 0) || !(money > 0)) return 0;
  const q = money / perUnit;
  return lot > 0 ? +(Math.floor(q / lot + 1e-9) * lot).toFixed(10) : q;
}
