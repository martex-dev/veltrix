/**
 * Spreadsheet engine (Bloomberg's Excel link and Sierra Chart's spreadsheet study — functional equivalent).
 * Cells hold text, numbers or =formulas; market functions (BDP, BDH, …) read from a data source the panel
 * supplies, which answers at once with a value, or says the value is still on its way. Pure: no network here.
 */

export class SheetError {
  constructor(public code: string) {}
  toString() {
    return this.code;
  }
}
const err = (code: string) => new SheetError(code);
export const LOADING = err('…');
export type Scalar = number | string | boolean | null | SheetError;
export type Matrix = Scalar[][];
export type Value = Scalar | Matrix;
/** market data: a value, LOADING, or an error; undefined when the function is not known */
export type Source = (fn: string, args: Scalar[]) => Value | undefined;
export type Cells = Record<string, string>;

// ───────── addresses ─────────
export function colName(c: number): string {
  let s = '';
  for (c++; c > 0; c = Math.floor((c - 1) / 26)) s = String.fromCharCode(65 + ((c - 1) % 26)) + s;
  return s;
}
export const addr = (c: number, r: number) => colName(c) + (r + 1);
export function parseAddr(a: string): { c: number; r: number } | null {
  const m = /^([A-Z]{1,2})([1-9]\d{0,4})$/.exec(a);
  if (!m) return null;
  let c = 0;
  for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64;
  return { c: c - 1, r: +m[2] - 1 };
}

// ───────── parser ─────────
type Node =
  | { k: 'lit'; v: Scalar }
  | { k: 'ref'; a: string }
  | { k: 'range'; c0: number; r0: number; c1: number; r1: number }
  | { k: 'call'; fn: string; args: Node[] }
  | { k: 'un'; op: string; x: Node }
  | { k: 'bin'; op: string; a: Node; b: Node };

const TOKEN = /\s*(?:((?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)|"((?:[^"]|"")*)"|(\$?[A-Za-z]{1,2}\$?[1-9]\d{0,4}(?![A-Za-z0-9_(.]))|([A-Za-z_][A-Za-z0-9_.]*)|(<=|>=|<>|[-+*/^&=<>(),;:%]))/y;
type Tok = { t: 'num' | 'str' | 'ref' | 'id' | 'op'; s: string };

function lex(src: string): Tok[] {
  const out: Tok[] = [];
  TOKEN.lastIndex = 0;
  let pos = 0;
  while (pos < src.length) {
    if (/^\s*$/.test(src.slice(pos))) break;
    TOKEN.lastIndex = pos;
    const m = TOKEN.exec(src);
    if (!m) throw new Error(`cannot read "${src.slice(pos).trim()[0]}"`);
    pos = TOKEN.lastIndex;
    if (m[1] !== undefined) out.push({ t: 'num', s: m[1] });
    else if (m[2] !== undefined) out.push({ t: 'str', s: m[2].replace(/""/g, '"') });
    else if (m[3] !== undefined) out.push({ t: 'ref', s: m[3].replace(/\$/g, '').toUpperCase() });
    else if (m[4] !== undefined) out.push({ t: 'id', s: m[4].toUpperCase() });
    else out.push({ t: 'op', s: m[5] });
  }
  return out;
}

const PREC: Record<string, number> = { '=': 1, '<>': 1, '<': 1, '>': 1, '<=': 1, '>=': 1, '&': 2, '+': 3, '-': 3, '*': 4, '/': 4, '^': 6 };
const MAX_RANGE = 20_000;

export function parseFormula(src: string): Node {
  const tk = lex(src);
  let i = 0;
  const op = (s: string) => tk[i]?.t === 'op' && tk[i].s === s;
  const need = (s: string) => {
    if (!op(s)) throw new Error(`expected ${s}`);
    i++;
  };
  const expr = (min: number): Node => {
    let a = unary();
    for (;;) {
      const t = tk[i];
      if (!t || t.t !== 'op') return a;
      if (t.s === '%') {
        i++;
        a = { k: 'bin', op: '/', a, b: { k: 'lit', v: 100 } };
        continue;
      }
      const p = PREC[t.s];
      if (p === undefined || p < min) return a;
      i++;
      a = { k: 'bin', op: t.s, a, b: expr(p + 1) };
    }
  };
  const unary = (): Node => {
    if (op('-') || op('+')) {
      const o = tk[i++].s;
      // as in other spreadsheets the sign binds tighter than ^: -2^2 is 4
      return { k: 'un', op: o, x: unary() };
    }
    return primary();
  };
  const primary = (): Node => {
    const t = tk[i++];
    if (!t) throw new Error('incomplete formula');
    if (t.t === 'num') return { k: 'lit', v: +t.s };
    if (t.t === 'str') return { k: 'lit', v: t.s };
    if (t.t === 'ref') {
      if (!op(':')) return { k: 'ref', a: t.s };
      i++;
      const e = tk[i++];
      if (e?.t !== 'ref') throw new Error('incomplete range');
      const p = parseAddr(t.s)!,
        q = parseAddr(e.s)!;
      const n: Node = { k: 'range', c0: Math.min(p.c, q.c), r0: Math.min(p.r, q.r), c1: Math.max(p.c, q.c), r1: Math.max(p.r, q.r) };
      if ((n.c1 - n.c0 + 1) * (n.r1 - n.r0 + 1) > MAX_RANGE) throw new Error('range too large');
      return n;
    }
    if (t.t === 'id') {
      if (t.s === 'TRUE' || t.s === 'FALSE') if (!op('(')) return { k: 'lit', v: t.s === 'TRUE' };
      if (!op('(')) throw new Error(`unknown name ${t.s}`);
      i++;
      const args: Node[] = [];
      if (!op(')'))
        for (;;) {
          args.push(op(',') || op(';') || op(')') ? { k: 'lit', v: null } : expr(1));
          if (op(',') || op(';')) i++;
          else break;
        }
      need(')');
      return { k: 'call', fn: t.s, args };
    }
    if (t.s === '(') {
      const x = expr(1);
      need(')');
      return x;
    }
    throw new Error(`unexpected ${t.s}`);
  };
  const n = expr(1);
  if (i < tk.length) throw new Error(`unexpected ${tk[i].s}`);
  return n;
}

// ───────── functions ─────────
const isMat = (v: Value): v is Matrix => Array.isArray(v);
const isErr = (v: unknown): v is SheetError => v instanceof SheetError;
const first = (v: Value): Scalar => (isMat(v) ? (v[0]?.[0] ?? null) : v);

function num(v: Scalar): number | SheetError {
  if (isErr(v)) return v;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (v === null || v === '') return 0;
  const n = Number(v);
  return Number.isFinite(n) ? n : err('#VALUE!');
}
/** numbers of the arguments; text and blanks inside ranges are skipped, the first error wins */
function nums(args: Value[]): number[] | SheetError {
  const out: number[] = [];
  for (const a of args) {
    if (isMat(a)) {
      for (const row of a)
        for (const x of row) {
          if (isErr(x)) return x;
          if (typeof x === 'number') out.push(x);
        }
    } else {
      const n = num(a);
      if (isErr(n)) return n;
      if (a !== null) out.push(n);
    }
  }
  return out;
}
const flat = (v: Value): Scalar[] => (isMat(v) ? v.flat() : [v]);
const finite = (n: number): Scalar => (Number.isFinite(n) ? n : err('#NUM!'));

const agg =
  (f: (x: number[]) => Scalar, min = 1) =>
  (a: Value[]): Scalar => {
    const x = nums(a);
    return isErr(x) ? x : x.length < min ? err('#DIV/0!') : f(x);
  };
const math =
  (f: (...x: number[]) => number) =>
  (a: Value[]): Scalar => {
    const x: number[] = [];
    for (const v of a) {
      const n = num(first(v));
      if (isErr(n)) return n;
      x.push(n);
    }
    return finite(f(...x));
  };
/** the pairs of numbers two ranges share, row by row */
const pairs =
  (f: (x: number[], y: number[]) => number) =>
  (a: Value[]): Scalar => {
    const p = flat(a[0] ?? null),
      q = flat(a[1] ?? null);
    if (p.length !== q.length) return err('#N/A');
    const x: number[] = [],
      y: number[] = [];
    for (let i = 0; i < p.length; i++) {
      const u = p[i],
        v = q[i];
      if (isErr(u)) return u;
      if (isErr(v)) return v;
      if (typeof u === 'number' && typeof v === 'number') x.push(u), y.push(v);
    }
    return x.length < 2 ? err('#DIV/0!') : finite(f(x, y));
  };
const sum = (x: number[]) => x.reduce((a, b) => a + b, 0);
const mean = (x: number[]) => sum(x) / x.length;
const variance = (x: number[], ddof: number) => {
  const m = mean(x);
  return sum(x.map((v) => (v - m) ** 2)) / (x.length - ddof);
};
const cov = (x: number[], y: number[]) => {
  const mx = mean(x),
    my = mean(y);
  return sum(x.map((v, i) => (v - mx) * (y[i] - my)));
};
const quantile = (x: number[], q: number): Scalar => {
  if (!(q >= 0 && q <= 1)) return err('#NUM!');
  const s = [...x].sort((a, b) => a - b),
    k = (s.length - 1) * q,
    l = Math.floor(k);
  return s[l] + (s[Math.min(l + 1, s.length - 1)] - s[l]) * (k - l);
};
const round = (x: number, d = 0) => {
  const f = 10 ** Math.trunc(d);
  return (Math.sign(x) * Math.round(Math.abs(x) * f + 1e-9)) / f;
};
const text = (v: Scalar): string => (v === null ? '' : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : String(v));

function matcher(crit: Scalar): (v: Scalar) => boolean {
  const m = /^(<=|>=|<>|<|>|=)?(.*)$/s.exec(text(crit))!;
  const op = m[1] ?? '=',
    n = Number(m[2]),
    isNum = m[2].trim() !== '' && Number.isFinite(n);
  return (v) => {
    if (isErr(v)) return false;
    if (op === '=' || op === '<>') {
      const eq = isNum ? typeof v === 'number' && v === n : text(v).toLowerCase() === m[2].toLowerCase();
      return (op === '=') === eq;
    }
    if (!isNum || typeof v !== 'number') return false;
    return op === '<' ? v < n : op === '>' ? v > n : op === '<=' ? v <= n : v >= n;
  };
}

type Fn = { f: (a: Value[], raw?: undefined) => Value; n: [number, number]; help: string };
const F = (n: [number, number], help: string, f: Fn['f']): Fn => ({ f, n, help });
const ANY: [number, number] = [1, 255];
export const FUNCTIONS: Record<string, Fn> = {
  SUM: F(ANY, 'SUM(A1:A9)', agg((x) => sum(x), 0)),
  PRODUCT: F(ANY, 'PRODUCT(A1:A9)', agg((x) => x.reduce((a, b) => a * b, 1), 0)),
  AVERAGE: F(ANY, 'AVERAGE(A1:A9)', agg(mean)),
  MEDIAN: F(ANY, 'MEDIAN(A1:A9)', agg((x) => quantile(x, 0.5))),
  MIN: F(ANY, 'MIN(A1:A9)', agg((x) => x.reduce((a, b) => Math.min(a, b)))),
  MAX: F(ANY, 'MAX(A1:A9)', agg((x) => x.reduce((a, b) => Math.max(a, b)))),
  COUNT: F(ANY, 'COUNT(A1:A9): how many numbers', (a) => a.flatMap(flat).filter((x) => typeof x === 'number').length),
  COUNTA: F(ANY, 'COUNTA(A1:A9): how many filled cells', (a) => a.flatMap(flat).filter((x) => x !== null && x !== '').length),
  STDEV: F(ANY, 'STDEV(A1:A9): sample standard deviation', agg((x) => Math.sqrt(variance(x, 1)), 2)),
  VAR: F(ANY, 'VAR(A1:A9): sample variance', agg((x) => variance(x, 1), 2)),
  PERCENTILE: F([2, 2], 'PERCENTILE(A1:A9, 0.95)', (a) => {
    const x = nums([a[0]]),
      q = num(first(a[1]));
    return isErr(x) ? x : isErr(q) ? q : x.length ? quantile(x, q) : err('#DIV/0!');
  }),
  RANK: F([2, 2], 'RANK(A1, A1:A9): 1 is the largest', (a) => {
    const v = num(first(a[0])),
      x = nums([a[1]]);
    return isErr(v) ? v : isErr(x) ? x : x.includes(v) ? x.filter((y) => y > v).length + 1 : err('#N/A');
  }),
  CORREL: F([2, 2], 'CORREL(A1:A9, B1:B9)', pairs((x, y) => cov(x, y) / Math.sqrt(cov(x, x) * cov(y, y)))),
  SLOPE: F([2, 2], 'SLOPE(y range, x range): beta of y on x', pairs((y, x) => cov(x, y) / cov(x, x))),
  INTERCEPT: F([2, 2], 'INTERCEPT(y range, x range)', pairs((y, x) => mean(y) - (cov(x, y) / cov(x, x)) * mean(x))),
  RSQ: F([2, 2], 'RSQ(A1:A9, B1:B9)', pairs((x, y) => cov(x, y) ** 2 / (cov(x, x) * cov(y, y)))),
  SUMPRODUCT: F([2, 2], 'SUMPRODUCT(A1:A9, B1:B9)', pairs((x, y) => sum(x.map((v, i) => v * y[i])))),
  SUMIF: F([2, 3], 'SUMIF(A1:A9, ">0", B1:B9)', (a) => {
    const m = matcher(first(a[1])),
      k = flat(a[0]),
      v = a[2] === undefined ? k : flat(a[2]);
    return sum(k.map((x, i) => (m(x) && typeof v[i] === 'number' ? (v[i] as number) : 0)));
  }),
  COUNTIF: F([2, 2], 'COUNTIF(A1:A9, ">0")', (a) => flat(a[0]).filter(matcher(first(a[1]))).length),
  VLOOKUP: F([3, 4], 'VLOOKUP("BTC", A1:C9, 3): exact match', (a) => {
    const key = first(a[0]),
      c = num(first(a[2]));
    if (isErr(key)) return key;
    if (isErr(c)) return c;
    if (!isMat(a[1]) || c < 1 || c > (a[1][0]?.length ?? 0)) return err('#REF!');
    const row = a[1].find((r) => (typeof r[0] === 'string' && typeof key === 'string' ? r[0].toLowerCase() === key.toLowerCase() : r[0] === key));
    return row ? row[Math.trunc(c) - 1] : err('#N/A');
  }),
  INDEX: F([2, 3], 'INDEX(A1:C9, row, column)', (a) => {
    const r = num(first(a[1])),
      c = a[2] === undefined ? 1 : num(first(a[2]));
    if (isErr(r)) return r;
    if (isErr(c)) return c;
    const m: Matrix = isMat(a[0]) ? a[0] : [[a[0]]];
    const v = a[2] === undefined && m.length === 1 ? m[0][Math.trunc(r) - 1] : m[Math.trunc(r) - 1]?.[Math.trunc(c) - 1];
    return v === undefined ? err('#REF!') : v;
  }),
  MATCH: F([2, 3], 'MATCH("BTC", A1:A9): exact position', (a) => {
    const k = first(a[0]);
    const i = flat(a[1]).findIndex((x) => (typeof x === 'string' && typeof k === 'string' ? x.toLowerCase() === k.toLowerCase() : x === k));
    return i < 0 ? err('#N/A') : i + 1;
  }),
  ABS: F([1, 1], 'ABS(x)', math(Math.abs)),
  SIGN: F([1, 1], 'SIGN(x)', math(Math.sign)),
  SQRT: F([1, 1], 'SQRT(x)', math(Math.sqrt)),
  EXP: F([1, 1], 'EXP(x)', math(Math.exp)),
  LN: F([1, 1], 'LN(x)', math(Math.log)),
  LOG: F([1, 2], 'LOG(x, base)', math((x, b = 10) => Math.log(x) / Math.log(b))),
  POWER: F([2, 2], 'POWER(x, y)', math((x, y) => x ** y)),
  MOD: F([2, 2], 'MOD(x, y)', math((x, y) => x - y * Math.floor(x / y))),
  INT: F([1, 1], 'INT(x)', math(Math.floor)),
  ROUND: F([1, 2], 'ROUND(x, digits)', math(round)),
  NORMSDIST: F([1, 1], 'NORMSDIST(z): cumulative normal', math(normCdf)),
  PI: F([0, 0], 'PI()', () => Math.PI),
  NOW: F([0, 0], 'NOW(): milliseconds since 1970', () => Date.now()),
  AND: F(ANY, 'AND(A1>0, B1>0)', (a) => logic(a, (x) => x.every(Boolean))),
  OR: F(ANY, 'OR(A1>0, B1>0)', (a) => logic(a, (x) => x.some(Boolean))),
  NOT: F([1, 1], 'NOT(A1>0)', (a) => logic(a, (x) => !x[0])),
  ISNUMBER: F([1, 1], 'ISNUMBER(A1)', (a) => typeof first(a[0]) === 'number'),
  ISERROR: F([1, 1], 'ISERROR(A1)', (a) => isErr(first(a[0])) && first(a[0]) !== LOADING),
  CONCAT: F(ANY, 'CONCAT(A1, " ", B1)', (a) => {
    const x = a.flatMap(flat);
    return x.find(isErr) ?? x.map(text).join('');
  }),
  UPPER: F([1, 1], 'UPPER(text)', (a) => str(a[0], (s) => s.toUpperCase())),
  LOWER: F([1, 1], 'LOWER(text)', (a) => str(a[0], (s) => s.toLowerCase())),
  LEN: F([1, 1], 'LEN(text)', (a) => str(a[0], (s) => s.length)),
  LEFT: F([1, 2], 'LEFT(text, n)', (a) => str(a[0], (s) => s.slice(0, Number(first(a[1] ?? 1))))),
  RIGHT: F([1, 2], 'RIGHT(text, n)', (a) => str(a[0], (s) => s.slice(Math.max(0, s.length - Number(first(a[1] ?? 1)))))),
  DATE: F([1, 1], 'DATE(milliseconds): date as text', (a) => {
    const n = num(first(a[0]));
    return isErr(n) ? n : Math.abs(n) > 8e15 ? err('#NUM!') : new Date(n).toISOString().slice(0, 10);
  }),
  TRANSPOSE: F([1, 1], 'TRANSPOSE(A1:C2): fills the cells around it', (a) => (isMat(a[0]) ? a[0][0].map((_, c) => (a[0] as Matrix).map((r) => r[c])) : a[0])),
  RETURNS: F([1, 1], 'RETURNS(A1:A30): log return of each cell against the one above, oldest first', (a) => {
    const x = flat(a[0]);
    return x.length < 2
      ? err('#N/A')
      : x.slice(1).map((v, i) => {
          const u = x[i];
          return [isErr(v) ? v : isErr(u) ? u : typeof v === 'number' && typeof u === 'number' && v > 0 && u > 0 ? Math.log(v / u) : null];
        });
  }),
};
function str(v: Value, f: (s: string) => Scalar): Scalar {
  const x = first(v);
  return isErr(x) ? x : f(text(x));
}
function logic(a: Value[], f: (x: boolean[]) => boolean): Scalar {
  const x = a.flatMap(flat).filter((v) => v !== null);
  const e = x.find(isErr);
  if (e) return e;
  return f(x.map((v) => (typeof v === 'string' ? v !== '' : !!v)));
}
function normCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const p = 0.3989422804014327 * Math.exp((-z * z) / 2) * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z >= 0 ? 1 - p : p;
}

// ───────── evaluation ─────────
export interface Computed {
  /** value shown in each filled (or spilled-into) cell */
  values: Map<string, Scalar>;
  /** cells filled by a neighbour's formula → that neighbour */
  spill: Map<string, string>;
}

const astCache = new Map<string, Node | string>();
function ast(src: string): Node | string {
  let n = astCache.get(src);
  if (n === undefined) {
    try {
      n = parseFormula(src);
    } catch (e: any) {
      n = String(e?.message ?? e);
    }
    if (astCache.size > 5000) astCache.clear();
    astCache.set(src, n);
  }
  return n;
}
/** why a formula cannot be read; '' when it can */
export function formulaError(raw: string): string {
  if (!raw.startsWith('=')) return '';
  const n = ast(raw.slice(1));
  return typeof n === 'string' ? n : '';
}

/** what was typed into a cell that is not a formula */
export function literal(raw: string): Scalar {
  const t = raw.trim();
  if (t === '') return null;
  if (raw.startsWith("'")) return raw.slice(1);
  const pct = /^([-+]?(?:\d+\.?\d*|\.\d+))%$/.exec(t);
  if (pct) return +pct[1] / 100;
  if (/^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(t)) return +t;
  if (/^(true|false)$/i.test(t)) return /^t/i.test(t);
  return raw;
}

function binary(op: string, a: Scalar, b: Scalar): Scalar {
  if (isErr(a)) return a;
  if (isErr(b)) return b;
  if (op === '&') return text(a) + text(b);
  if (PREC[op] === 1) {
    let x: number | string, y: number | string;
    if (typeof a === 'string' || typeof b === 'string') (x = text(a).toLowerCase()), (y = text(b).toLowerCase());
    else (x = num(a) as number), (y = num(b) as number);
    // a number is never equal to text, and sorts before it
    if ((typeof a === 'string') !== (typeof b === 'string') && a !== null && b !== null) (x = typeof a === 'string' ? 1 : 0), (y = typeof b === 'string' ? 1 : 0);
    return op === '=' ? x === y : op === '<>' ? x !== y : op === '<' ? x < y : op === '>' ? x > y : op === '<=' ? x <= y : x >= y;
  }
  const x = num(a),
    y = num(b);
  if (isErr(x)) return x;
  if (isErr(y)) return y;
  if (op === '/') return y === 0 ? err('#DIV/0!') : x / y;
  return finite(op === '+' ? x + y : op === '-' ? x - y : op === '*' ? x * y : x ** y);
}

export function compute(cells: Cells, source: Source = () => undefined, maxRows = 500, maxCols = 52): Computed {
  let spillVals = new Map<string, Scalar>(),
    spill = new Map<string, string>();
  for (let pass = 0; ; pass++) {
    const vals = new Map<string, Value>();
    const busy = new Set<string>();
    const cell = (a: string): Value => {
      const done = vals.get(a);
      if (done !== undefined) return done;
      const raw = cells[a];
      if (raw === undefined || raw === '') return spillVals.get(a) ?? null;
      if (!raw.startsWith('=') || raw === '=') {
        const v = literal(raw);
        vals.set(a, v);
        return v;
      }
      if (busy.has(a)) return err('#CYCLE!');
      busy.add(a);
      const n = ast(raw.slice(1));
      let v: Value;
      try {
        v = typeof n === 'string' ? err('#ERROR!') : ev(n);
      } catch {
        v = err('#CYCLE!'); // too deep to follow
      }
      busy.delete(a);
      vals.set(a, v);
      return v;
    };
    const ev = (n: Node): Value => {
      switch (n.k) {
        case 'lit':
          return n.v;
        case 'ref':
          return first(cell(n.a));
        case 'range': {
          const m: Matrix = [];
          for (let r = n.r0; r <= n.r1; r++) {
            const row: Scalar[] = [];
            for (let c = n.c0; c <= n.c1; c++) row.push(first(cell(addr(c, r))));
            m.push(row);
          }
          return m;
        }
        case 'un': {
          const x = num(first(ev(n.x)));
          return isErr(x) ? x : n.op === '-' ? -x : x;
        }
        case 'bin': {
          const a = ev(n.a),
            b = ev(n.b);
          if (!isMat(a) && !isMat(b)) return binary(n.op, a, b);
          // a range against a value (or a range of the same shape) works cell by cell
          const rows = Math.max(isMat(a) ? a.length : 1, isMat(b) ? b.length : 1),
            cols = Math.max(isMat(a) ? a[0].length : 1, isMat(b) ? b[0].length : 1);
          const at = (m: Value, r: number, c: number): Scalar => (isMat(m) ? (m[m.length === 1 ? 0 : r]?.[m[0].length === 1 ? 0 : c] ?? err('#N/A')) : m);
          return Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => binary(n.op, at(a, r, c), at(b, r, c))));
        }
        case 'call': {
          const { fn, args } = n;
          if (fn === 'IF') {
            if (args.length < 2 || args.length > 3) return err('#ARGS!');
            const c = first(ev(args[0]));
            if (isErr(c)) return c;
            return (typeof c === 'string' ? c !== '' : c) ? ev(args[1]) : args[2] ? ev(args[2]) : false;
          }
          if (fn === 'IFERROR') {
            if (args.length !== 2) return err('#ARGS!');
            const v = ev(args[0]);
            const f = first(v);
            return isErr(f) && f !== LOADING ? ev(args[1]) : v;
          }
          const F = FUNCTIONS[fn];
          if (F) {
            if (args.length < F.n[0] || args.length > F.n[1]) return err('#ARGS!');
            return F.f(args.map(ev));
          }
          const a = args.map((x) => first(ev(x)));
          const bad = a.find(isErr);
          if (bad) return bad;
          const v = source(fn, a);
          return v === undefined ? err('#NAME?') : v;
        }
      }
    };
    const nextVals = new Map<string, Scalar>(),
      nextSpill = new Map<string, string>(),
      out = new Map<string, Scalar>();
    for (const a of Object.keys(cells)) {
      if (cells[a] === '') continue;
      const v = cell(a);
      if (!isMat(v)) {
        out.set(a, v);
        continue;
      }
      const p = parseAddr(a);
      if (!p) continue;
      let clash = false;
      const put: [string, Scalar][] = [];
      for (let r = 0; r < v.length; r++)
        for (let c = 0; c < v[r].length; c++) {
          if ((!r && !c) || p.r + r >= maxRows || p.c + c >= maxCols) continue;
          const t = addr(p.c + c, p.r + r);
          if ((cells[t] ?? '') !== '' || nextVals.has(t)) clash = true;
          put.push([t, v[r][c]]);
        }
      if (clash) out.set(a, err('#SPILL!'));
      else {
        out.set(a, v[0]?.[0] ?? null);
        for (const [t, x] of put) nextVals.set(t, x), nextSpill.set(t, a);
      }
    }
    const same = nextVals.size === spillVals.size && [...nextVals].every(([k, x]) => Object.is(spillVals.get(k), x));
    spillVals = nextVals;
    spill = nextSpill;
    // formulas that read spilled cells need another pass; a chain of them settles in a few
    if (same || pass >= 6) {
      for (const [k, x] of spillVals) out.set(k, x);
      return { values: out, spill };
    }
  }
}

// ───────── editing ─────────
/** move a formula's relative references by (dc, dr), as copying it would; $A$1 stays */
export function shiftFormula(raw: string, dc: number, dr: number): string {
  if (!raw.startsWith('=')) return raw;
  return raw.replace(/"(?:[^"]|"")*"|(\$?)([A-Za-z]{1,2})(\$?)([1-9]\d{0,4})(?![A-Za-z0-9_(.])/g, (m, d1, col, d2, row, off: number, all: string) => {
    if (col === undefined || /[A-Za-z0-9_.]/.test(all[off - 1] ?? '')) return m;
    const p = parseAddr(col.toUpperCase() + row)!;
    const c = d1 ? p.c : p.c + dc,
      r = d2 ? p.r : p.r + dr;
    if (c < 0 || r < 0 || c > 701) return '#REF!';
    return `${d1}${colName(c)}${d2}${r + 1}`;
  });
}

export const GRID = { rows: 200, cols: 26 };

/** what a formula shows on screen */
export function show(v: Scalar, fmt = ''): string {
  if (v === null) return '';
  if (isErr(v)) return v.code;
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'string') return v;
  if (fmt === '%4') return `${(v * 100).toFixed(4)}%`;
  if (fmt === '%') return `${(v * 100).toFixed(2)}%`;
  if (fmt === 'date') return Math.abs(v) < 8e15 ? new Date(v).toISOString().slice(0, 16).replace('T', ' ') : '#NUM!';
  if (/^\d$/.test(fmt)) return v.toLocaleString('en-US', { minimumFractionDigits: +fmt, maximumFractionDigits: +fmt });
  if (fmt === 'k') {
    const a = Math.abs(v);
    return a >= 1e9 ? `${(v / 1e9).toFixed(2)}B` : a >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : a >= 1e3 ? `${(v / 1e3).toFixed(2)}k` : v.toFixed(2);
  }
  return Number.isInteger(v) ? String(v) : String(+v.toPrecision(8));
}

/** read text copied from another spreadsheet, or a tab-separated file */
export const parseTsv = (t: string): string[][] =>
  t
    .replace(/\r/g, '')
    .replace(/\n$/, '')
    .split('\n')
    .map((l) => l.split('\t'));
