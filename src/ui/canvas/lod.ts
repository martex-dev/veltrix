/**
 * Semantic zoom of the footprint: what a bar shows depends on how many pixels it has.
 *
 *  macro      candle bodies, volume profile, imbalance marks and big-trade bubbles
 *  structure  horizontal histograms inside each bar (bid left, ask right), no text
 *  micro      bid × ask numbers, with imbalances and the POC in medium weight
 *
 * Neighbouring levels cross-fade, so zooming never makes the picture jump.
 */
export type LodName = 'macro' | 'structure' | 'micro';

export interface Lod {
  name: LodName;
  /** opacity 0…1 of each layer */
  candle: number;
  hist: number;
  text: number;
  bubbles: number;
}

export function smoothstep(a: number, b: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** `textW`: bar width at which the numbers fit (about nine characters for bid × ask) */
export function lod(barW: number, rowH: number, textW = 72): Lod {
  const text = smoothstep(textW - 16, textW, barW) * smoothstep(8.5, 11, rowH);
  const cells = smoothstep(14, 24, barW) * smoothstep(1.2, 2.5, rowH);
  return {
    name: text >= 0.5 ? 'micro' : cells >= 0.5 ? 'structure' : 'macro',
    candle: 1 - cells,
    hist: cells * (1 - 0.65 * text),
    text,
    bubbles: 1 - text,
  };
}

/** bar width and row height the zoom buttons jump to */
export const LOD_VIEW: Record<LodName, { barW: number; rowH: number }> = {
  macro: { barW: 9, rowH: 2.4 },
  structure: { barW: 46, rowH: 7 },
  micro: { barW: 96, rowH: 15 },
};

export interface Magnet {
  y: number;
  label: string;
}

/** price magnet: the level within `px` pixels that is nearest to the pointer, if any */
export function magnet(y: number, levels: Magnet[], px = 6): Magnet | null {
  let best: Magnet | null = null;
  for (const l of levels) if (Math.abs(l.y - y) <= px && (!best || Math.abs(l.y - y) < Math.abs(best.y - y))) best = l;
  return best;
}

const NICE = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000];
/** finest readable row in ticks: about 0.004 % of price. The 1× 2× 4× 10× buttons multiply it. */
export function baseRow(price: number, tick: number): number {
  if (!(price > 0)) return 1;
  const want = Math.max(1, (price * 0.00004) / tick);
  let best = 1;
  for (const n of NICE) if (Math.abs(Math.log(n / want)) < Math.abs(Math.log(best / want))) best = n;
  return best;
}
export const ROW_STEPS = [1, 2, 5, 10];

/** keep only labels at least `gap` pixels apart; earlier (more important) entries win */
export function spread<T extends { y: number }>(items: T[], gap: number): T[] {
  const out: T[] = [];
  for (const it of items) if (out.every((o) => Math.abs(o.y - it.y) >= gap)) out.push(it);
  return out;
}
