/** Canvas drawing primitives shared by chart, footprint, heatmap, DOM and analytics panels. */
/**
 * Colour rules: surfaces are low-glare charcoal, ordinary numbers muted grey, ordinary buying and
 * selling calm green and red. The `hot` colours are saturated and reserved for anomalies (stacked
 * imbalances, absorption, icebergs, outsized trades), so that those stand out. An anomaly is never
 * shown by colour alone: it also gets an outline, a weight or a size.
 */
export const C = {
  bg: '#121417',
  bg2: '#16191e',
  grid: '#1d2127',
  grid2: '#22262e',
  axis: '#8a93a2',
  axisBg: '#121417',
  tx: '#dde1e8',
  tx2: '#aab2bf',
  tx3: '#8a93a2',
  /** ordinary footprint numbers */
  num: '#8a93a2',
  acc: '#62b8ab',
  acc2: '#d9ab58',
  buy: '#45b583',
  sell: '#e0626c',
  buyA: (a: number) => `rgba(69,181,131,${a})`,
  sellA: (a: number) => `rgba(224,98,108,${a})`,
  accA: (a: number) => `rgba(98,184,171,${a})`,
  info: '#7aa7d9',
  vio: '#9d8fe0',
  line: '#22262e',
  hot: {
    buy: '#5ee0a8',
    sell: '#f45a6e',
    /** absorption */
    cyan: '#62cbe0',
    /** icebergs, point of control */
    yellow: '#e8bf58',
    buyA: (a: number) => `rgba(94,224,168,${a})`,
    sellA: (a: number) => `rgba(244,90,110,${a})`,
  },
};

export const MONO = '"JetBrains Mono", Consolas, monospace';
export const SANS = '"IBM Plex Sans", "Segoe UI", sans-serif';

/** study and comparison lines: amber leads, the teal accent comes last so a study never reads as a selection */
export const SERIES_COLORS = ['#d9ab58', '#8fb0d6', '#a99be3', '#d58aae', '#a8c46a', '#d9925c', '#c9ced6', '#62b8ab'];

/** "nice" tick step for a numeric range */
export function niceStep(range: number, target: number) {
  const raw = range / Math.max(1, target);
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / p;
  const m = n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10;
  return m * p;
}

export function ticks(lo: number, hi: number, target: number) {
  const st = niceStep(hi - lo, target);
  const out: number[] = [];
  for (let v = Math.ceil(lo / st) * st; v <= hi + 1e-9; v += st) out.push(+v.toFixed(10));
  return { ticks: out, step: st };
}

const TIME_STEPS = [1e3, 5e3, 15e3, 30e3, 60e3, 120e3, 300e3, 900e3, 1800e3, 3600e3, 7200e3, 14400e3, 21600e3, 43200e3, 86400e3, 172800e3, 604800e3, 2592000e3];
export function timeTicks(t0: number, t1: number, target: number) {
  const raw = (t1 - t0) / Math.max(1, target);
  const st = TIME_STEPS.find((s) => s >= raw) ?? TIME_STEPS[TIME_STEPS.length - 1];
  const tz = new Date().getTimezoneOffset() * 60_000;
  const out: number[] = [];
  for (let v = Math.ceil((t0 - tz) / st) * st + tz; v <= t1; v += st) out.push(v);
  return { ticks: out, step: st };
}

const p2 = (n: number) => String(n).padStart(2, '0');
export function fmtTimeTick(t: number, step: number) {
  const d = new Date(t);
  if (step >= 86400e3) return `${d.getMonth() + 1}/${d.getDate()}`;
  if (step >= 60e3) return d.getHours() === 0 && d.getMinutes() === 0 ? `${d.getMonth() + 1}/${d.getDate()}` : `${p2(d.getHours())}:${p2(d.getMinutes())}`;
  return `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
}

export function clear(ctx: CanvasRenderingContext2D, w: number, h: number, color = C.bg) {
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, w, h);
}

export function hline(ctx: CanvasRenderingContext2D, y: number, x0: number, x1: number, color: string, dash: number[] = []) {
  ctx.strokeStyle = color;
  ctx.setLineDash(dash);
  ctx.beginPath();
  ctx.moveTo(x0, Math.round(y) + 0.5);
  ctx.lineTo(x1, Math.round(y) + 0.5);
  ctx.stroke();
  ctx.setLineDash([]);
}

export function vline(ctx: CanvasRenderingContext2D, x: number, y0: number, y1: number, color: string, dash: number[] = []) {
  ctx.strokeStyle = color;
  ctx.setLineDash(dash);
  ctx.beginPath();
  ctx.moveTo(Math.round(x) + 0.5, y0);
  ctx.lineTo(Math.round(x) + 0.5, y1);
  ctx.stroke();
  ctx.setLineDash([]);
}

/** price label box on the right axis */
export function axisLabel(ctx: CanvasRenderingContext2D, x: number, y: number, text: string, bg: string, fg = '#121417', w = 0) {
  ctx.font = `10.5px ${MONO}`;
  const tw = w || ctx.measureText(text).width + 10;
  ctx.fillStyle = bg;
  ctx.fillRect(x, y - 8, tw, 16);
  ctx.fillStyle = fg;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(text, x + 5, y);
}

export function lineSeries(ctx: CanvasRenderingContext2D, xs: (i: number) => number, ys: number[], yMap: (v: number) => number, from: number, to: number, color: string, width = 1.2) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  let pen = false;
  for (let i = from; i <= to; i++) {
    const v = ys[i];
    if (!isFinite(v)) {
      pen = false;
      continue;
    }
    const x = xs(i),
      y = yMap(v);
    if (!pen) {
      ctx.moveTo(x, y);
      pen = true;
    } else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.lineWidth = 1;
}

/** simple XY line chart into a rect (for analytics panels) */
export function xyChart(
  ctx: CanvasRenderingContext2D,
  rect: { x: number; y: number; w: number; h: number },
  series: { xs: number[]; ys: number[]; color: string; width?: number; fill?: boolean; dash?: number[]; bars?: boolean }[],
  opts: { xFmt?: (v: number) => string; yFmt?: (v: number) => string; zeroLine?: boolean; xMarks?: { x: number; color: string; label?: string }[]; yMarks?: { y: number; color: string; label?: string }[]; xRange?: [number, number]; yRange?: [number, number]; title?: string } = {},
) {
  const { x, y, w, h } = rect;
  const pr = 58,
    pb = 18;
  const pw = w - pr,
    ph = h - pb;
  let xlo = Infinity,
    xhi = -Infinity,
    ylo = Infinity,
    yhi = -Infinity;
  for (const s of series)
    s.xs.forEach((xv, i) => {
      const yv = s.ys[i];
      if (!isFinite(xv) || !isFinite(yv)) return;
      xlo = Math.min(xlo, xv);
      xhi = Math.max(xhi, xv);
      ylo = Math.min(ylo, yv);
      yhi = Math.max(yhi, yv);
    });
  if (opts.xRange) [xlo, xhi] = opts.xRange;
  if (opts.yRange) [ylo, yhi] = opts.yRange;
  if (opts.zeroLine || series.some((s) => s.bars)) {
    ylo = Math.min(ylo, 0);
    yhi = Math.max(yhi, 0);
  }
  if (!isFinite(xlo) || !isFinite(ylo)) {
    ctx.fillStyle = C.tx3;
    ctx.font = `11px ${SANS}`;
    ctx.fillText('no data', x + 10, y + 20);
    return null;
  }
  if (yhi === ylo) {
    yhi += 1;
    ylo -= 1;
  }
  if (xhi === xlo) xhi += 1;
  const pad = (yhi - ylo) * 0.06;
  ylo -= pad;
  yhi += pad;
  const X = (v: number) => x + ((v - xlo) / (xhi - xlo)) * pw;
  const Y = (v: number) => y + ph - ((v - ylo) / (yhi - ylo)) * ph;
  ctx.font = `10px ${MONO}`;
  const yt = ticks(ylo, yhi, Math.max(2, ph / 40));
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  for (const t of yt.ticks) {
    hline(ctx, Y(t), x, x + pw, C.grid);
    ctx.fillStyle = C.tx3;
    ctx.fillText(opts.yFmt ? opts.yFmt(t) : t.toFixed(Math.max(0, -Math.floor(Math.log10(yt.step)))), x + pw + 4, Y(t));
  }
  const xt = ticks(xlo, xhi, Math.max(2, pw / 90));
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (const t of xt.ticks) {
    vline(ctx, X(t), y, y + ph, C.grid);
    ctx.fillStyle = C.tx3;
    ctx.fillText(opts.xFmt ? opts.xFmt(t) : String(t), X(t), y + ph + 3);
  }
  if (opts.zeroLine) hline(ctx, Y(0), x, x + pw, C.line);
  for (const m of opts.yMarks ?? []) {
    hline(ctx, Y(m.y), x, x + pw, m.color, [4, 3]);
    if (m.label) {
      ctx.fillStyle = m.color;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(m.label, x + 4, Y(m.y) - 1);
    }
  }
  for (const m of opts.xMarks ?? []) {
    vline(ctx, X(m.x), y, y + ph, m.color, [4, 3]);
    if (m.label) {
      ctx.fillStyle = m.color;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(m.label, X(m.x) + 3, y + 2);
    }
  }
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, pw, ph);
  ctx.clip();
  for (const s of series) {
    if (s.bars) {
      const bw = Math.max(1, (pw / Math.max(1, s.xs.length)) * 0.8);
      s.xs.forEach((xv, i) => {
        const v = s.ys[i];
        if (!isFinite(v)) return;
        ctx.fillStyle = v >= 0 ? s.color : C.sell;
        const y0 = Y(0),
          y1 = Y(v);
        ctx.fillRect(X(xv) - bw / 2, Math.min(y0, y1), bw, Math.max(1, Math.abs(y1 - y0)));
      });
      continue;
    }
    ctx.strokeStyle = s.color;
    ctx.lineWidth = s.width ?? 1.3;
    ctx.setLineDash(s.dash ?? []);
    ctx.beginPath();
    let pen = false;
    s.xs.forEach((xv, i) => {
      const v = s.ys[i];
      if (!isFinite(v) || !isFinite(xv)) {
        pen = false;
        return;
      }
      if (!pen) {
        ctx.moveTo(X(xv), Y(v));
        pen = true;
      } else ctx.lineTo(X(xv), Y(v));
    });
    ctx.stroke();
    if (s.fill) {
      ctx.lineTo(X(s.xs[s.xs.length - 1]), Y(Math.max(ylo, 0)));
      ctx.lineTo(X(s.xs[0]), Y(Math.max(ylo, 0)));
      ctx.closePath();
      ctx.fillStyle = s.color + '22';
      ctx.fill();
    }
    ctx.setLineDash([]);
  }
  ctx.restore();
  ctx.lineWidth = 1;
  if (opts.title) {
    ctx.fillStyle = C.tx2;
    ctx.font = `10.5px ${SANS}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(opts.title, x + 6, y + 4);
  }
  return { X, Y, xlo, xhi, ylo, yhi, pw, ph };
}
