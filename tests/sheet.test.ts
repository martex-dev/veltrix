import { describe, expect, it } from 'vitest';
import { LOADING, SheetError, addr, colName, compute, formulaError, literal, parseAddr, parseTsv, shiftFormula, show, type Source } from '../src/quant/sheet';

const val = (f: string, cells: Record<string, string> = {}, src?: Source) => compute({ ...cells, Z9: f }, src).values.get('Z9');
const code = (v: unknown) => (v instanceof SheetError ? v.code : v);

describe('spreadsheet', () => {
  it('names columns and reads addresses', () => {
    expect([colName(0), colName(25), colName(26), colName(701)]).toEqual(['A', 'Z', 'AA', 'ZZ']);
    expect(parseAddr('AB12')).toEqual({ c: 27, r: 11 });
    expect(parseAddr('A0')).toBeNull();
    expect(addr(27, 11)).toBe('AB12');
  });
  it('follows the usual order of operations', () => {
    expect(val('=1+2*3')).toBe(7);
    expect(val('=(1+2)*3')).toBe(9);
    expect(val('=2^3^2')).toBe(64);
    expect(val('=-2^2')).toBe(4);
    expect(val('=10-4-3')).toBe(3);
    expect(val('=50%*4')).toBe(2);
    expect(val('="a"&1+1')).toBe('a2');
    expect(val('=1+1=2')).toBe(true);
    expect(val('=3<>3')).toBe(false);
  });
  it('reads cells and ranges', () => {
    const c = { A1: '1', A2: '2', A3: 'text', A4: '3', B1: '=A1+A2' };
    expect(val('=B1*2', c)).toBe(6);
    expect(val('=SUM(A1:A4)', c)).toBe(6);
    expect(val('=SUM(a4:$A$1)', c)).toBe(6);
    expect(val('=COUNT(A1:A4)', c)).toBe(3);
    expect(val('=COUNTA(A1:A9)', c)).toBe(4);
    expect(val('=AVERAGE(A1:A4)', c)).toBe(2);
    expect(val('=C7+1', c)).toBe(1);
  });
  it('reports errors and passes them on', () => {
    expect(code(val('=1/0'))).toBe('#DIV/0!');
    expect(code(val('=A1+1', { A1: '=1/0' }))).toBe('#DIV/0!');
    expect(code(val('=SUM(A1:A2)', { A1: '=1/0' }))).toBe('#DIV/0!');
    expect(code(val('="x"*2'))).toBe('#VALUE!');
    expect(code(val('=NOPE(1)'))).toBe('#NAME?');
    expect(code(val('=ABS()'))).toBe('#ARGS!');
    expect(code(val('=1+'))).toBe('#ERROR!');
    expect(code(val('=SQRT(-1)'))).toBe('#NUM!');
    expect(code(val('=AVERAGE(A1:A3)'))).toBe('#DIV/0!');
    expect(formulaError('=SUM(1')).toBe('expected )');
    expect(formulaError('=1+1')).toBe('');
    expect(val('=IFERROR(1/0, 5)')).toBe(5);
    expect(val('=IFERROR(2, 5)')).toBe(2);
  });
  it('finds cycles without hanging', () => {
    expect(code(val('=Z9'))).toBe('#CYCLE!');
    expect(code(val('=A1', { A1: '=B1', B1: '=A1+1' }))).toBe('#CYCLE!');
    expect(code(val('=SUM(Z1:Z20)'))).toBe('#CYCLE!');
    // only the branch taken is followed
    expect(val('=IF(1>2, Z9, 7)')).toBe(7);
  });
  it('follows long chains', () => {
    const c: Record<string, string> = { A1: '1' };
    for (let i = 2; i <= 200; i++) c[`A${i}`] = `=A${i - 1}+1`;
    expect(val('=A200', c)).toBe(200);
  });
  it('has the statistics', () => {
    const c = { A1: '1', A2: '2', A3: '3', A4: '4', B1: '3', B2: '5', B3: '7', B4: '9' };
    expect(val('=STDEV(A1:A4)', c)).toBeCloseTo(1.2909944, 6);
    expect(val('=MEDIAN(A1:A4)', c)).toBe(2.5);
    expect(val('=PERCENTILE(A1:A4, 0.25)', c)).toBe(1.75);
    expect(val('=CORREL(A1:A4, B1:B4)', c)).toBeCloseTo(1, 12);
    expect(val('=SLOPE(B1:B4, A1:A4)', c)).toBeCloseTo(2, 12);
    expect(val('=INTERCEPT(B1:B4, A1:A4)', c)).toBeCloseTo(1, 12);
    expect(val('=SUMPRODUCT(A1:A4, B1:B4)', c)).toBe(70);
    expect(val('=RANK(A3, A1:A4)', c)).toBe(2);
    expect(val('=NORMSDIST(1.96)')).toBeCloseTo(0.975, 3);
    expect(val('=NORMSDIST(0)')).toBeCloseTo(0.5, 6);
    expect(code(val('=CORREL(A1:A4, B1:B3)', c))).toBe('#N/A');
  });
  it('rounds halves away from zero', () => {
    expect(val('=ROUND(2.5)')).toBe(3);
    expect(val('=ROUND(-2.5)')).toBe(-3);
    expect(val('=ROUND(1.005, 2)')).toBe(1.01);
    expect(val('=ROUND(1234, -2)')).toBe(1200);
    expect(val('=MOD(-1, 3)')).toBe(2);
  });
  it('has conditions and look-ups', () => {
    const c = { A1: 'BTC', B1: '10', A2: 'eth', B2: '-20', A3: 'SOL', B3: '30' };
    expect(val('=IF(B1>5, "high", "low")', c)).toBe('high');
    expect(val('=AND(B1>5, B2<0)', c)).toBe(true);
    expect(val('=OR(B1<5, NOT(B2<0))', c)).toBe(false);
    expect(val('=VLOOKUP("ETH", A1:B3, 2)', c)).toBe(-20);
    expect(code(val('=VLOOKUP("XRP", A1:B3, 2)', c))).toBe('#N/A');
    expect(code(val('=VLOOKUP("ETH", A1:B3, 3)', c))).toBe('#REF!');
    expect(val('=SUMIF(B1:B3, ">0")', c)).toBe(40);
    expect(val('=SUMIF(A1:A3, "sol", B1:B3)', c)).toBe(30);
    expect(val('=COUNTIF(B1:B3, "<>10")', c)).toBe(2);
    expect(val('=INDEX(A1:B3, 3, 1)', c)).toBe('SOL');
    expect(val('=MATCH("sol", A1:A3)', c)).toBe(3);
    expect(val('=CONCAT(A1, "-", B1)', c)).toBe('BTC-10');
    expect(val('=A1="btc"', c)).toBe(true);
    expect(val('=A1=0', c)).toBe(false);
  });
  it('reads typed values', () => {
    expect(literal('12.5')).toBe(12.5);
    expect(literal('-1e3')).toBe(-1000);
    expect(literal('5%')).toBe(0.05);
    expect(literal("'0012")).toBe('0012');
    expect(literal('true')).toBe(true);
    expect(literal('1.2.3')).toBe('1.2.3');
    expect(literal(' ')).toBeNull();
  });
  it('asks the market source, and waits for it', () => {
    const asked: unknown[] = [];
    const src: Source = (fn, a) => {
      asked.push([fn, ...a]);
      return fn !== 'BDP' ? undefined : a[0] === 'BTC' ? 100 : LOADING;
    };
    expect(val('=BDP(A1, "last")*2', { A1: 'BTC' }, src)).toBe(200);
    expect(asked).toContainEqual(['BDP', 'BTC', 'last']);
    expect(val('=BDP("ETH", "last")*2', {}, src)).toBe(LOADING);
    expect(val('=IFERROR(BDP("ETH", "last"), 0)', {}, src)).toBe(LOADING);
    expect(val('=ISERROR(BDP("ETH", "last"))', {}, src)).toBe(false);
  });
  it('spills a block of values into empty cells', () => {
    const src: Source = (fn) => (fn === 'BDH' ? [[1, 10], [2, 20], [3, 30]] : undefined);
    const r = compute({ A1: '=BDH()', D1: '=SUM(B1:B3)', E1: '=RETURNS(B1:B3)', F1: '=SUM(E1:E2)' }, src);
    expect(r.values.get('B3')).toBe(30);
    expect(r.spill.get('B3')).toBe('A1');
    expect(r.values.get('D1')).toBe(60);
    expect(r.values.get('E2')).toBeCloseTo(Math.log(1.5), 12);
    expect(r.values.get('F1')).toBeCloseTo(Math.log(3), 12);
    const blocked = compute({ A1: '=BDH()', A2: 'mine' }, src);
    expect(code(blocked.values.get('A1'))).toBe('#SPILL!');
    expect(blocked.values.get('A2')).toBe('mine');
    expect(blocked.values.has('B1')).toBe(false);
  });
  it('works cell by cell on ranges', () => {
    const r = compute({ A1: '1', A2: '2', C1: '=A1:A2*10' });
    expect([r.values.get('C1'), r.values.get('C2')]).toEqual([10, 20]);
    const t = compute({ A1: '1', A2: '2', C1: '=TRANSPOSE(A1:A2)' });
    expect(t.values.get('D1')).toBe(2);
  });
  it('moves references when a formula is copied', () => {
    expect(shiftFormula('=A1+$A1+A$1+$A$1', 1, 2)).toBe('=B3+$A3+B$1+$A$1');
    expect(shiftFormula('=SUM(A1:A9)&"A1"', 1, 0)).toBe('=SUM(B1:B9)&"A1"');
    expect(shiftFormula('=LOG10A(A1)+LN(A1)', 0, 1)).toBe('=LOG10A(A2)+LN(A2)');
    expect(shiftFormula('=A1', 0, -1)).toBe('=#REF!');
    expect(shiftFormula('A1', 1, 1)).toBe('A1');
  });
  it('shows values', () => {
    expect(show(0.1 + 0.2)).toBe('0.3');
    expect(show(0.1234, '%')).toBe('12.34%');
    expect(show(1234.5, '2')).toBe('1,234.50');
    expect(show(2.5e9, 'k')).toBe('2.50B');
    expect(show(0, 'date')).toBe('1970-01-01 00:00');
    expect(show(null)).toBe('');
    expect(parseTsv('1\t2\r\n3\t4\r\n')).toEqual([['1', '2'], ['3', '4']]);
  });
});
