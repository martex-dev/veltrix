/**
 * Veltrix Formula Language (VFL) — a small, safe, vectorised expression language
 * for custom studies, alerts and strategy rules. No eval / Function: a
 * hand-written tokenizer + Pratt parser builds an AST that is evaluated over
 * whole series. Every value is a series (number[]); scalars broadcast.
 *
 *   ema(close, 9) - ema(close, 21)
 *   crossover(ema(close,9), ema(close,21)) and rsi(close,14) < 70
 *   close > highest(high, 20)[1]          // [n] = value n bars ago
 *   if(delta > 0, volume, -volume)
 *
 * Variables: open high low close volume buyvol sellvol delta time hl2 hlc3 ohlc4 bar
 * Booleans are represented as 1 / 0.
 */
import * as I from './indicators';
import { STUDIES, STUDY_BY_ID } from './studies';

type S = number[];
type Node =
  | { t: 'num'; v: number }
  | { t: 'var'; name: string }
  | { t: 'un'; op: string; a: Node }
  | { t: 'bin'; op: string; a: Node; b: Node }
  | { t: 'call'; name: string; args: Node[] }
  | { t: 'idx'; a: Node; n: Node };

interface Tok {
  k: 'num' | 'id' | 'op' | 'eof';
  v: string;
  pos: number;
}

export class FormulaError extends Error {
  constructor(msg: string, public pos: number) {
    super(msg);
  }
}

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  const ops = ['>=', '<=', '==', '!=', '&&', '||', '+', '-', '*', '/', '^', '%', '(', ')', ',', '<', '>', '[', ']', '!', '?', ':'];
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      const m = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(src.slice(i));
      if (!m) throw new FormulaError('bad number', i);
      out.push({ k: 'num', v: m[0], pos: i });
      i += m[0].length;
      continue;
    }
    if (/[a-z_]/i.test(ch)) {
      const m = /^[a-z_][a-z0-9_]*/i.exec(src.slice(i))!;
      out.push({ k: 'id', v: m[0].toLowerCase(), pos: i });
      i += m[0].length;
      continue;
    }
    const op = ops.find((o) => src.startsWith(o, i));
    if (!op) throw new FormulaError(`unexpected '${ch}'`, i);
    out.push({ k: 'op', v: op, pos: i });
    i += op.length;
  }
  out.push({ k: 'eof', v: '', pos: src.length });
  return out;
}

const BIN_PREC: Record<string, number> = { or: 1, '||': 1, and: 2, '&&': 2, '==': 3, '!=': 3, '<': 4, '>': 4, '<=': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6, '%': 6, '^': 7 };

export function parse(src: string): Node {
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const next = () => toks[p++];
  const expect = (v: string) => {
    const t = next();
    if (t.v !== v) throw new FormulaError(`expected '${v}' got '${t.v || 'end'}'`, t.pos);
  };
  const primary = (): Node => {
    const t = next();
    if (t.k === 'num') return { t: 'num', v: parseFloat(t.v) };
    if (t.k === 'id') {
      if (t.v === 'not') return { t: 'un', op: '!', a: unary() };
      if (t.v === 'true') return { t: 'num', v: 1 };
      if (t.v === 'false') return { t: 'num', v: 0 };
      if (peek().v === '(') {
        next();
        const args: Node[] = [];
        if (peek().v !== ')') {
          do args.push(expr(0));
          while (peek().v === ',' && next());
        }
        expect(')');
        return { t: 'call', name: t.v, args };
      }
      return { t: 'var', name: t.v };
    }
    if (t.v === '(') {
      const e = expr(0);
      expect(')');
      return e;
    }
    throw new FormulaError(`unexpected '${t.v || 'end of input'}'`, t.pos);
  };
  const postfix = (): Node => {
    let n = primary();
    while (peek().v === '[') {
      next();
      const k = expr(0);
      expect(']');
      n = { t: 'idx', a: n, n: k };
    }
    return n;
  };
  const unary = (): Node => {
    const t = peek();
    if (t.v === '-' || t.v === '!' || t.v === '+') {
      next();
      return { t: 'un', op: t.v, a: unary() };
    }
    return postfix();
  };
  const expr = (minPrec: number): Node => {
    let left = unary();
    for (;;) {
      const t = peek();
      const op = t.k === 'id' && (t.v === 'and' || t.v === 'or') ? t.v : t.k === 'op' ? t.v : '';
      if (op === '?' && minPrec === 0) {
        next();
        const a = expr(0);
        expect(':');
        const b = expr(0);
        left = { t: 'call', name: 'if', args: [left, a, b] };
        continue;
      }
      const pr = BIN_PREC[op];
      if (pr === undefined || pr < minPrec) break;
      next();
      const right = expr(op === '^' ? pr : pr + 1);
      left = { t: 'bin', op, a: left, b: right };
    }
    return left;
  };
  const root = expr(0);
  if (peek().k !== 'eof') throw new FormulaError(`unexpected '${peek().v}'`, peek().pos);
  return root;
}

export interface SeriesData {
  o: S;
  h: S;
  l: S;
  c: S;
  v: S;
  vb?: S;
  t: S;
}

const b2n = (b: boolean[]) => b.map((x) => (x ? 1 : 0));

type Fn = (args: S[], n: number, raw: Node[]) => S;
const scalar = (s: S) => {
  const v = s[s.length - 1];
  if (!isFinite(v)) throw new Error('length parameter must be a finite constant');
  return Math.max(1, Math.round(v));
};

const FUNCS: Record<string, { arity: [number, number]; fn: Fn; doc: string }> = {
  sma: { arity: [2, 2], fn: ([x, n]) => I.sma(x, scalar(n)), doc: 'sma(x, n) simple moving average' },
  ema: { arity: [2, 2], fn: ([x, n]) => I.ema(x, scalar(n)), doc: 'ema(x, n) exponential MA' },
  wma: { arity: [2, 2], fn: ([x, n]) => I.wma(x, scalar(n)), doc: 'wma(x, n) weighted MA' },
  rma: { arity: [2, 2], fn: ([x, n]) => I.rma(x, scalar(n)), doc: "rma(x, n) Wilder's MA" },
  hma: { arity: [2, 2], fn: ([x, n]) => I.hma(x, scalar(n)), doc: 'hma(x, n) Hull MA' },
  stdev: { arity: [2, 2], fn: ([x, n]) => I.stdev(x, scalar(n)), doc: 'stdev(x, n)' },
  zscore: { arity: [2, 2], fn: ([x, n]) => I.zscore(x, scalar(n)), doc: 'zscore(x, n)' },
  highest: { arity: [2, 2], fn: ([x, n]) => I.highest(x, scalar(n)), doc: 'highest(x, n)' },
  lowest: { arity: [2, 2], fn: ([x, n]) => I.lowest(x, scalar(n)), doc: 'lowest(x, n)' },
  rsi: { arity: [2, 2], fn: ([x, n]) => I.rsi(x, scalar(n)), doc: 'rsi(x, n)' },
  roc: { arity: [2, 2], fn: ([x, n]) => I.roc(x, scalar(n)), doc: 'roc(x, n) percent change over n' },
  slope: { arity: [2, 2], fn: ([x, n]) => I.linregSlope(x, scalar(n)), doc: 'slope(x, n) linear regression slope' },
  sum: {
    arity: [2, 2],
    fn: ([x, n]) => {
      const k = scalar(n);
      return I.sma(x, k).map((v) => v * k);
    },
    doc: 'sum(x, n) rolling sum',
  },
  change: { arity: [1, 2], fn: ([x, n]) => { const k = n ? scalar(n) : 1; return x.map((v, i) => (i >= k ? v - x[i - k] : NaN)); }, doc: 'change(x, n=1)' },
  cum: { arity: [1, 1], fn: ([x]) => { let s = 0; return x.map((v) => (s += isNaN(v) ? 0 : v)); }, doc: 'cum(x) cumulative sum' },
  crossover: { arity: [2, 2], fn: ([a, b]) => b2n(I.crossover(a, b)), doc: 'crossover(a, b)' },
  crossunder: { arity: [2, 2], fn: ([a, b]) => b2n(I.crossunder(a, b)), doc: 'crossunder(a, b)' },
  abs: { arity: [1, 1], fn: ([x]) => x.map(Math.abs), doc: 'abs(x)' },
  log: { arity: [1, 1], fn: ([x]) => x.map(Math.log), doc: 'log(x) natural log' },
  exp: { arity: [1, 1], fn: ([x]) => x.map(Math.exp), doc: 'exp(x)' },
  sqrt: { arity: [1, 1], fn: ([x]) => x.map(Math.sqrt), doc: 'sqrt(x)' },
  sign: { arity: [1, 1], fn: ([x]) => x.map(Math.sign), doc: 'sign(x)' },
  min: { arity: [2, 2], fn: ([a, b]) => a.map((v, i) => Math.min(v, b[i])), doc: 'min(a, b)' },
  max: { arity: [2, 2], fn: ([a, b]) => a.map((v, i) => Math.max(v, b[i])), doc: 'max(a, b)' },
  if: { arity: [3, 3], fn: ([c, a, b]) => c.map((v, i) => (v ? a[i] : b[i])), doc: 'if(cond, a, b)' },
  nz: { arity: [1, 2], fn: ([x, d]) => x.map((v, i) => (isNaN(v) ? (d ? d[i] : 0) : v)), doc: 'nz(x, default=0)' },
  atr: { arity: [1, 1], fn: ([n], _l, _r) => { throw new Error('internal'); }, doc: 'atr(n)' },
  macd: { arity: [1, 3], fn: () => { throw new Error('internal'); }, doc: 'macd(x, fast=12, slow=26) line' },
};

/** functions that need OHLC context */
function ctxCall(name: string, args: S[], d: SeriesData, n: number): S | null {
  switch (name) {
    case 'atr':
      return I.atr(d.h, d.l, d.c, scalar(args[0]));
    case 'macd':
      return I.macd(args[0], args[1] ? scalar(args[1]) : 12, args[2] ? scalar(args[2]) : 26).line;
    case 'cci':
      return I.cci(d.h, d.l, d.c, scalar(args[0]));
    case 'stoch':
      return I.stochastic(d.h, d.l, d.c, scalar(args[0])).k;
    case 'adx':
      return I.adx(d.h, d.l, d.c, scalar(args[0])).adx;
    case 'mfi':
      return I.mfi(d.h, d.l, d.c, d.v, scalar(args[0]));
    case 'bbupper': {
      return I.bollinger(args[0], scalar(args[1]), args[2] ? args[2][n - 1] : 2).upper;
    }
    case 'bblower':
      return I.bollinger(args[0], scalar(args[1]), args[2] ? args[2][n - 1] : 2).lower;
    case 'vwap': {
      const r = I.STUDIES.find((s) => s.id === 'vwap')!.calc({ ...d, vb: d.vb ?? d.v.map(() => NaN) }, { k: 0 });
      return r.vwap;
    }
  }
  return studyCall(name, args, d);
}

/**
 * Any chart study by id: tsi(25,13), pivot_r1(0,0). Arguments fill the study's parameters in order;
 * `_output` picks one of several outputs (default: the first). FUNCS wins when names collide.
 */
function studyCall(name: string, args: S[], d: SeriesData): S | null {
  if (FUNCS[name]) return null;
  let def = STUDY_BY_ID.get(name),
    out = '';
  if (!def) {
    const k = name.lastIndexOf('_');
    if (k > 0) [def, out] = [STUDY_BY_ID.get(name.slice(0, k)), name.slice(k + 1)];
    if (!def) return null;
  }
  if (args.length > def.params.length) throw new Error(`${def.id} takes at most ${def.params.length} arguments`);
  const p = Object.fromEntries(def.params.map((q, i) => [q.key, args[i] ? args[i][args[i].length - 1] : q.def]));
  for (const [k, v] of Object.entries(p)) if (!isFinite(v)) throw new Error(`${def.id}: ${k} must be a finite constant`);
  const r = def.calc({ ...d, vb: d.vb ?? d.v.map(() => NaN) }, p);
  const key = out ? Object.keys(r).find((x) => x.toLowerCase() === out) : Object.keys(r)[0];
  if (!key) throw new Error(`${def.id} has no output '${out}' (it has ${Object.keys(r).join(', ')})`);
  return r[key];
}

export const FORMULA_DOCS: { name: string; doc: string }[] = [
  ...Object.entries(FUNCS).map(([name, f]) => ({ name, doc: f.doc })),
  { name: 'cci', doc: 'cci(n)' },
  { name: 'stoch', doc: 'stoch(n) %K' },
  { name: 'adx', doc: 'adx(n)' },
  { name: 'mfi', doc: 'mfi(n)' },
  { name: 'bbupper', doc: 'bbupper(x, n, k=2)' },
  { name: 'bblower', doc: 'bblower(x, n, k=2)' },
  { name: 'vwap', doc: 'vwap() daily VWAP' },
  ...STUDIES.filter((s) => !FUNCS[s.id] && !['cci', 'stoch', 'adx', 'mfi', 'vwap', 'macd', 'atr'].includes(s.id)).map((s) => ({ name: s.id, doc: `${s.id}(${s.params.map((q) => `${q.key}=${q.def}`).join(', ')}) ${s.name}` })),
];

export const FORMULA_VARS = ['open', 'high', 'low', 'close', 'volume', 'buyvol', 'sellvol', 'delta', 'time', 'hl2', 'hlc3', 'ohlc4', 'bar'];

export function evaluate(node: Node, d: SeriesData): S {
  const n = d.c.length;
  const bc = (v: number) => new Array(n).fill(v);
  const ev = (x: Node): S => {
    switch (x.t) {
      case 'num':
        return bc(x.v);
      case 'var': {
        const vb = d.vb ?? d.v.map(() => NaN);
        switch (x.name) {
          case 'open':
          case 'o':
            return d.o;
          case 'high':
          case 'h':
            return d.h;
          case 'low':
          case 'l':
            return d.l;
          case 'close':
          case 'c':
            return d.c;
          case 'volume':
          case 'v':
            return d.v;
          case 'buyvol':
            return vb;
          case 'sellvol':
            return vb.map((b, i) => d.v[i] - b);
          case 'delta':
            return vb.map((b, i) => 2 * b - d.v[i]);
          case 'time':
            return d.t;
          case 'hl2':
            return d.h.map((h, i) => (h + d.l[i]) / 2);
          case 'hlc3':
            return d.h.map((h, i) => (h + d.l[i] + d.c[i]) / 3);
          case 'ohlc4':
            return d.h.map((h, i) => (d.o[i] + h + d.l[i] + d.c[i]) / 4);
          case 'bar':
            return d.c.map((_, i) => i);
        }
        throw new Error(`unknown variable '${x.name}'`);
      }
      case 'un': {
        const a = ev(x.a);
        if (x.op === '-') return a.map((v) => -v);
        if (x.op === '!') return a.map((v) => (v ? 0 : 1));
        return a;
      }
      case 'idx': {
        const a = ev(x.a);
        const k = scalar(ev(x.n));
        return a.map((_, i) => (i >= k ? a[i - k] : NaN));
      }
      case 'bin': {
        const a = ev(x.a),
          b = ev(x.b);
        const f = (g: (p: number, q: number) => number) => a.map((v, i) => g(v, b[i]));
        switch (x.op) {
          case '+':
            return f((p, q) => p + q);
          case '-':
            return f((p, q) => p - q);
          case '*':
            return f((p, q) => p * q);
          case '/':
            return f((p, q) => p / q);
          case '%':
            return f((p, q) => p % q);
          case '^':
            return f((p, q) => Math.pow(p, q));
          case '>':
            return f((p, q) => +(p > q));
          case '<':
            return f((p, q) => +(p < q));
          case '>=':
            return f((p, q) => +(p >= q));
          case '<=':
            return f((p, q) => +(p <= q));
          case '==':
            return f((p, q) => +(p === q));
          case '!=':
            return f((p, q) => +(p !== q));
          case 'and':
          case '&&':
            return f((p, q) => +(!!p && !!q));
          case 'or':
          case '||':
            return f((p, q) => +(!!p || !!q));
        }
        throw new Error(`bad operator ${x.op}`);
      }
      case 'call': {
        const args = x.args.map(ev);
        const c = ctxCall(x.name, args, d, n);
        if (c) return c;
        const f = FUNCS[x.name];
        if (!f) throw new Error(`unknown function '${x.name}'`);
        if (args.length < f.arity[0] || args.length > f.arity[1]) throw new Error(`${x.name} expects ${f.arity[0]}–${f.arity[1]} args`);
        return f.fn(args, n, x.args);
      }
    }
  };
  return ev(node);
}

/** compile once, evaluate many times */
export function compile(src: string): (d: SeriesData) => S {
  const ast = parse(src);
  return (d) => evaluate(ast, d);
}

export function validate(src: string): string | null {
  try {
    parse(src);
    const n = 30;
    const dummy = Array.from({ length: n }, (_, i) => 100 + Math.sin(i));
    evaluate(parse(src), { o: dummy, h: dummy.map((x) => x + 1), l: dummy.map((x) => x - 1), c: dummy, v: dummy, vb: dummy.map((x) => x / 2), t: dummy.map((_, i) => i * 60000) });
    return null;
  } catch (e: any) {
    return e.message + (e.pos !== undefined ? ` (at ${e.pos})` : '');
  }
}
