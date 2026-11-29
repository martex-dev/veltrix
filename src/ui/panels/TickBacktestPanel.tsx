import { useEffect, useRef, useState } from 'react';
import type { PanelProps } from './registry';
import { useCanvas, useRaf, useSetting } from '../hooks';
import { C, clear, xyChart } from '../canvas/draw';
import { listSessions, loadEvents, type RecEvent, type RecSession } from '../../data/recorder';
import { historicalTrades } from '../../data/replay';
import { getInstrument } from '../../data/instruments';
import { runTickBacktest, tickSweep, sweepAxis, tickWalkForward, tickBatch, TICK_STRATEGIES, DEFAULT_TICK_BT, type TickBTResult, type SweepCell, type WFResult, type BatchRow } from '../../quant/tickBacktest';
import type { BarType } from '../../engines/footprint';
import type { Instrument } from '../../core/types';
import { fmtDateTime, fmtNum, fmtPct, fmtTime, fmtUsd } from '../../core/format';
import { Badge, Check, Num, Seg, SymbolPicker } from '../components/common';
import { setPanelSymbol, useSymbol } from '../../workspace/store';

export default function TickBacktestPanel({ p, update }: PanelProps) {
  const symbol = useSymbol(p);
  const st = p.settings;
  const [source, setSource] = useSetting<'recording' | 'history'>(st, update, 'source', 'history');
  const [recId, setRecId] = useSetting(st, update, 'recId', '');
  const [histStart, setHistStart] = useSetting(st, update, 'histStart', new Date(Date.now() - 6 * 3600_000).toISOString().slice(0, 16));
  const [histMin, setHistMin] = useSetting(st, update, 'histMin', 60);
  const [strat, setStrat] = useSetting(st, update, 'strat', 'stacked-imbalance');
  const [params, setParams] = useSetting<Record<string, number>>(st, update, 'params', {});
  const [barType, setBarType] = useSetting<BarType>(st, update, 'barType', 'time');
  const [barVal, setBarVal] = useSetting(st, update, 'barVal', 60_000);
  const [qty, setQty] = useSetting(st, update, 'qty', 0.1);
  const [lat, setLat] = useSetting(st, update, 'lat', DEFAULT_TICK_BT.latencyMs);
  const [fee, setFee] = useSetting(st, update, 'fee', DEFAULT_TICK_BT.takerBps);
  const [slip, setSlip] = useSetting(st, update, 'slip', DEFAULT_TICK_BT.slipTicks);
  const [hold, setHold] = useSetting(st, update, 'hold', DEFAULT_TICK_BT.maxHoldBars);
  const [entry, setEntry] = useSetting<'market' | 'limit'>(st, update, 'entry', 'market');
  const [offset, setOffset] = useSetting(st, update, 'offset', 0);
  const [timeoutS, setTimeoutS] = useSetting(st, update, 'timeoutS', 30);
  const [recs, setRecs] = useState<RecSession[]>([]);
  const [busy, setBusy] = useState('');
  const [res, setRes] = useState<TickBTResult | null>(null);
  const [tab, setTab] = useState<'equity' | 'trades' | 'sweep' | 'wf' | 'batch'>('equity');
  const [wf, setWf] = useState<WFResult | null>(null);
  const [batch, setBatch] = useState<{ rows: BatchRow[]; total: { ret: number; trades: number; winners: number } } | null>(null);
  const [wfFolds, setWfFolds] = useSetting(st, update, 'wfFolds', 4);
  const [wfAnchored, setWfAnchored] = useSetting(st, update, 'wfAnchored', false);
  const [sweep, setSweep] = useState<{ cells: SweepCell[]; keys: string[] } | null>(null);
  const loaded = useRef<{ key: string; inst: Instrument; events: RecEvent[] } | null>(null);
  useEffect(() => {
    listSessions().then(setRecs).catch(() => {});
  }, []);
  const def = TICK_STRATEGIES[strat]();
  const P = { ...def.params, ...params };

  const srcKey = source === 'recording' ? `rec:${recId}` : `hist:${symbol}:${histStart}:${histMin}`;
  const load = async (): Promise<{ key: string; inst: Instrument; events: RecEvent[] }> => {
    if (loaded.current?.key === srcKey) return loaded.current;
    let inst: Instrument, events: RecEvent[];
    {
      if (source === 'recording') {
        const meta = recs.find((r) => r.id === recId);
        if (!meta) throw new Error('choose a recording');
        setBusy('loading recording…');
        inst = await getInstrument(meta.instrument);
        events = await loadEvents(meta.id);
      } else {
        inst = await getInstrument(symbol);
        const t0 = new Date(histStart).getTime();
        events = (await historicalTrades(symbol, t0, t0 + histMin * 60_000, 2_000_000, (n) => setBusy(`downloading trades… ${n.toLocaleString()}`))).map((d) => ({ k: 't' as const, d }));
      }
    }
    loaded.current = { key: srcKey, inst, events };
    return loaded.current;
  };
  const cfgNow = () => ({ spec: { type: barType, value: barVal }, qty, latencyMs: lat, takerBps: fee, slipTicks: slip, maxHoldBars: hold, entry, limitOffsetTicks: offset, limitTimeoutMs: timeoutS * 1000 });
  const runSweep = async () => {
    try {
      const { inst, events } = await load();
      const keys = Object.keys(P).slice(0, 2);
      const cells = await tickSweep(inst, events, () => TICK_STRATEGIES[strat](), cfgNow(), P, keys.map((k) => sweepAxis(k, P[k])), (d, t) => setBusy(`sweeping ${d}/${t}…`));
      setSweep({ cells, keys });
      setTab('sweep');
      setBusy('');
    } catch (e: any) {
      setBusy('error: ' + (e?.message ?? e));
    }
  };
  const runWf = async () => {
    try {
      const { inst, events } = await load();
      const keys = Object.keys(P).slice(0, 2);
      const r = await tickWalkForward(inst, events, () => TICK_STRATEGIES[strat](), cfgNow(), P, keys.map((k) => sweepAxis(k, P[k])), { folds: wfFolds, anchored: wfAnchored, objective: 'ret', minTrades: 2 }, (d, t) => setBusy(`walk-forward ${d}/${t}…`));
      setWf(r);
      setTab('wf');
      setBusy('');
    } catch (e: any) {
      setBusy('error: ' + (e?.message ?? e));
    }
  };
  const runBatch = async () => {
    try {
      const meta = recs.find((r) => r.id === recId);
      const instId = source === 'recording' && meta ? meta.instrument : symbol;
      const same = recs.filter((r) => r.instrument === instId);
      if (!same.length) throw new Error(`no recordings of ${instId}`);
      const inst = await getInstrument(instId);
      const r = await tickBatch(
        same.map((m) => ({ label: `${new Date(m.start).toLocaleString()} · ${m.events.toLocaleString()} ev`, inst, events: () => loadEvents(m.id) })),
        () => TICK_STRATEGIES[strat](),
        cfgNow(),
        P,
        (d, t) => setBusy(`batch ${d}/${t}…`),
      );
      setBatch(r);
      setTab('batch');
      setBusy('');
    } catch (e: any) {
      setBusy('error: ' + (e?.message ?? e));
    }
  };
  const run = async () => {
    setRes(null);
    try {
      const { inst, events } = await load();
      {
      if (def.needsBook && !events.some((e) => e.k === 's')) setBusy('note: this strategy needs a recorded order book — running without book signals');
      }
      const r = await runTickBacktest(inst, events, def, cfgNow(), P, (f) => setBusy(`replaying… ${(f * 100).toFixed(0)}%`));
      setRes(r);
      setBusy('');
    } catch (e: any) {
      setBusy('error: ' + (e?.message ?? e));
    }
  };

  const canvas = useCanvas(() => poke());
  const poke = useRaf(
    () => {
      const ci = canvas.get();
      if (!ci || !res) return;
      clear(ci.ctx, ci.w, ci.h);
      xyChart(ci.ctx, { x: 0, y: 0, w: ci.w, h: ci.h }, [{ xs: res.equity.map((x) => x.t), ys: res.equity.map((x) => x.eq), color: C.acc, fill: true }], { xFmt: (t) => fmtTime(t).slice(0, 5), yFmt: (v) => fmtUsd(v, 1), title: `Equity — ${def.name}` });
    },
    () => false,
    2,
  );
  useEffect(() => poke(), [res, tab, poke]);
  const m = res?.metrics,
    ts = res?.tradeStats;
  return (
    <>
      <div className="ptools">
        <Seg value={source} options={['history', 'recording']} onChange={setSource} labels={{ history: 'Historical trades', recording: 'Recording (trades + book)' }} />
        {source === 'history' ? (
          <>
            <SymbolPicker value={symbol} onChange={(id) => setPanelSymbol(p, id)} />
            <input type="datetime-local" value={histStart} onChange={(e) => setHistStart(e.target.value)} />
            <label>
              <Num value={histMin} min={5} max={720} w={52} onChange={setHistMin} />
              min
            </label>
          </>
        ) : (
          <select value={recId} onChange={(e) => setRecId(e.target.value)}>
            <option value="">— choose recording —</option>
            {recs.map((r) => (
              <option key={r.id} value={r.id}>
                {r.instrument} {fmtDateTime(r.start)} ({r.events.toLocaleString()} ev{r.hasBook ? ', L2' : ''})
              </option>
            ))}
          </select>
        )}
        <Badge kind={source === 'recording' ? 'replay' : 'historical'} />
      </div>
      <div className="ptools">
        <select value={strat} onChange={(e) => (setStrat(e.target.value), setParams({}))} title={def.desc}>
          {Object.entries(TICK_STRATEGIES).map(([k, f]) => (
            <option key={k} value={k}>
              {f().name}
              {f().needsBook ? ' (needs book)' : ''}
            </option>
          ))}
        </select>
        {Object.entries(P).map(([k, v]) => (
          <label key={k}>
            {k} <Num value={v} step={v < 1 ? 0.05 : 1} w={48} onChange={(x) => setParams({ ...params, [k]: x })} />
          </label>
        ))}
        <span className="sep" />
        <select value={barType} onChange={(e) => setBarType(e.target.value as BarType)}>
          {['time', 'tick', 'volume', 'range', 'delta'].map((b) => (
            <option key={b}>{b}</option>
          ))}
        </select>
        <Num value={barVal} min={1} w={70} onChange={setBarVal} title="bar value (ms for time bars)" />
        <label>
          qty <Num value={qty} step={0.01} min={0} w={56} onChange={setQty} />
        </label>
        <label title="decision → execution latency (event time)">
          lat <Num value={lat} min={0} w={50} onChange={setLat} />
          ms
        </label>
        <label>
          fee <Num value={fee} step={0.5} min={0} w={44} onChange={setFee} />
          bps
        </label>
        <label title="trades-only data: fill at last ± N ticks">
          slip <Num value={slip} min={0} w={40} onChange={setSlip} />t
        </label>
        <label>
          hold <Num value={hold} min={1} w={40} onChange={setHold} />
          bars
        </label>
        <select value={entry} onChange={(e) => setEntry(e.target.value as any)} title="Entry order type">
          <option value="market">market entry</option>
          <option value="limit">passive limit entry</option>
        </select>
        {entry === 'limit' && (
          <>
            <label title="ticks away from the touch">
              off <Num value={offset} min={0} w={40} onChange={setOffset} />t
            </label>
            <label title="cancel unfilled entries after">
              ttl <Num value={timeoutS} min={1} w={44} onChange={setTimeoutS} />s
            </label>
          </>
        )}
        <button className="on" onClick={run} disabled={busy.startsWith('downloading') || busy.startsWith('replaying')}>
          ▶ Run
        </button>
        <button onClick={runSweep} disabled={busy.startsWith('downloading') || busy.startsWith('replaying') || busy.startsWith('sweeping')} title="Grid of the first two strategy parameters (five values each), same events">
          Sweep
        </button>
        <button onClick={runWf} disabled={!!busy && !busy.startsWith('error') && !busy.startsWith('note')} title="Walk-forward: optimise the first two parameters in sample, test the winner on the next segment (out of sample)">
          Walk-fwd
        </button>
        <label title="walk-forward folds (segments = folds + 1)">
          <Num value={wfFolds} min={2} max={12} w={36} onChange={setWfFolds} />f
        </label>
        <Check v={wfAnchored} set={setWfAnchored} label="anch" title="Anchored in-sample windows (grow from the start) instead of rolling" />
        <button onClick={runBatch} disabled={!!busy && !busy.startsWith('error') && !busy.startsWith('note')} title="Run this configuration on every recording of the same instrument">
          Batch
        </button>
        {busy && <span className={busy.startsWith('error') ? 'err' : 'warn-t'}>{busy}</span>}
        <span className="grow" />
        <Seg value={tab} options={['equity', 'trades', 'sweep', 'wf', 'batch']} onChange={setTab} labels={{ equity: 'equity', trades: 'trades', sweep: 'sweep', wf: 'walk-fwd', batch: 'batch' }} />
      </div>
      <div className="note" style={{ margin: 4 }}>
        {def.desc}
      </div>
      {m && ts && res && (
        <div className="grid-cards" style={{ padding: 4, gridTemplateColumns: 'repeat(auto-fill, minmax(100px, 1fr))', gap: 4 }}>
          {[
            ['Return', fmtPct(m.totalReturn, 3), m.totalReturn >= 0],
            ['Max DD', fmtPct(-m.maxDD, 3), false],
            ['Trades', String(ts.count), true],
            ['Win rate', fmtPct(ts.winRate, 1, false), ts.winRate >= 0.5],
            ['Profit factor', isFinite(ts.profitFactor) ? ts.profitFactor.toFixed(2) : '∞', ts.profitFactor >= 1],
            ['Expectancy', fmtUsd(ts.expectancy), ts.expectancy >= 0],
            ['Fees', fmtUsd(res.fees), false],
            ['Signals', String(res.stats.decisions), true],
            ['Expired entries', String(res.stats.expired), true],
            ['Events', res.events.toLocaleString(), true],
            ['Bars', String(res.bars), true],
          ].map(([k, v, good]) => (
            <div key={k as string} className="card" style={{ padding: '4px 7px' }}>
              <div className="gauge-label">{k}</div>
              <div className="mono" style={{ color: good ? 'var(--buy)' : 'var(--sell)' }}>
                {v}
              </div>
            </div>
          ))}
        </div>
      )}
      {tab === 'wf' && wf ? (
        <WfTable wf={wf} />
      ) : tab === 'batch' && batch ? (
        <BatchTable b={batch} />
      ) : tab === 'sweep' && sweep ? (
        <SweepTable sweep={sweep} />
      ) : tab === 'trades' && res ? (
        <div className="grow scroll">
          <table className="t">
            <thead>
              <tr>
                <th>Entry</th>
                <th>Exit</th>
                <th>Side</th>
                <th>Qty</th>
                <th>Entry px</th>
                <th>Exit px</th>
                <th>P&L</th>
                <th>Fees</th>
              </tr>
            </thead>
            <tbody>
              {res.trades.map((t, i) => (
                <tr key={i}>
                  <td>{fmtTime(t.entryT, true)}</td>
                  <td>{fmtTime(t.exitT, true)}</td>
                  <td className={t.side > 0 ? 'buy-t' : 'sell-t'}>{t.side > 0 ? 'LONG' : 'SHORT'}</td>
                  <td>{t.qty}</td>
                  <td>{fmtNum(t.entry, 2)}</td>
                  <td>{fmtNum(t.exit, 2)}</td>
                  <td className={t.pnl >= 0 ? 'buy-t' : 'sell-t'}>{fmtNum(t.pnl, 2)}</td>
                  <td className="dim">{t.fees.toFixed(3)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="canvas-host">
          <canvas ref={canvas.ref} />
          {!res && <div className="overlay-msg">Event-driven backtest on the exact replay stream: footprint bar closes, flow events and trades drive the strategy; orders execute through the paper engine after a latency.</div>}
        </div>
      )}
      {res && (
        <details style={{ padding: '2px 8px 6px' }}>
          <summary className="dim" style={{ cursor: 'pointer' }}>
            Assumptions ({res.assumptions.length})
          </summary>
          <ul style={{ margin: '4px 0', paddingLeft: 18, color: 'var(--tx2)', fontSize: 11 }}>
            {res.assumptions.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}

const pct = (v: number) => (isFinite(v) ? `${(v * 100).toFixed(2)}%` : '—');
const tm = (t: number) => new Date(t).toLocaleTimeString();

function WfTable({ wf }: { wf: WFResult }) {
  return (
    <div className="grow scroll" style={{ padding: 4 }}>
      <div className="row mono" style={{ gap: 14, fontSize: 11, padding: '2px 4px 6px' }}>
        <span>
          OOS return <b className={wf.oosRet >= 0 ? 'pos' : 'neg'}>{pct(wf.oosRet)}</b>
        </span>
        <span>OOS trades {wf.oosTrades}</span>
        <span title="mean OOS return ÷ mean IS return per segment; ≈1 = in-sample performance carried over, ≤0 = it did not">WF efficiency {isFinite(wf.efficiency) ? wf.efficiency.toFixed(2) : '— (IS ≤ 0)'}</span>
      </div>
      <table className="t">
        <thead>
          <tr>
            <th>#</th>
            <th>In-sample</th>
            <th>Best params</th>
            <th>IS ret</th>
            <th>IS trades</th>
            <th>Out-of-sample</th>
            <th>OOS ret</th>
            <th>OOS trades</th>
            <th>OOS PF</th>
          </tr>
        </thead>
        <tbody>
          {wf.folds.map((f) => (
            <tr key={f.k}>
              <td>{f.k}</td>
              <td>
                {tm(f.isFrom)}–{tm(f.isTo)}
              </td>
              <td className="mono">{Object.entries(f.best).map(([k, v]) => `${k}=${v}`).join(' ')}</td>
              <td className={f.isRet >= 0 ? 'pos' : 'neg'}>{pct(f.isRet)}</td>
              <td>{f.isTrades}</td>
              <td>
                {tm(f.oosFrom)}–{tm(f.oosTo)}
              </td>
              <td className={f.oosRet >= 0 ? 'pos' : 'neg'}>{pct(f.oosRet)}</td>
              <td>{f.oosTrades}</td>
              <td>{isFinite(f.oosPf) ? f.oosPf.toFixed(2) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="note">
        {wf.assumptions.map((a) => (
          <li key={a}>{a}</li>
        ))}
      </ul>
    </div>
  );
}

function BatchTable({ b }: { b: { rows: BatchRow[]; total: { ret: number; trades: number; winners: number } } }) {
  return (
    <div className="grow scroll" style={{ padding: 4 }}>
      <div className="row mono" style={{ gap: 14, fontSize: 11, padding: '2px 4px 6px' }}>
        <span>
          compounded <b className={b.total.ret >= 0 ? 'pos' : 'neg'}>{pct(b.total.ret)}</b>
        </span>
        <span>trades {b.total.trades}</span>
        <span>
          profitable recordings {b.total.winners}/{b.rows.filter((r) => !r.error).length}
        </span>
      </div>
      <table className="t">
        <thead>
          <tr>
            <th>Recording</th>
            <th>Events</th>
            <th>Return</th>
            <th>Trades</th>
            <th>PF</th>
            <th>Max DD</th>
          </tr>
        </thead>
        <tbody>
          {b.rows.map((r) => (
            <tr key={r.label}>
              <td>{r.label}</td>
              {r.error ? (
                <td colSpan={5} className="err">
                  {r.error}
                </td>
              ) : (
                <>
                  <td>{r.events.toLocaleString()}</td>
                  <td className={r.ret >= 0 ? 'pos' : 'neg'}>{pct(r.ret)}</td>
                  <td>{r.trades}</td>
                  <td>{isFinite(r.pf) ? r.pf.toFixed(2) : '—'}</td>
                  <td>{pct(r.maxDD)}</td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SweepTable({ sweep }: { sweep: { cells: SweepCell[]; keys: string[] } }) {
  const [ka, kb] = sweep.keys;
  const xs = [...new Set(sweep.cells.map((c) => c.params[ka]))].sort((a, b) => a - b);
  const ys = kb ? [...new Set(sweep.cells.map((c) => c.params[kb]))].sort((a, b) => a - b) : [NaN];
  const rets = sweep.cells.map((c) => c.ret).filter(isFinite);
  const lo = Math.min(...rets, 0),
    hi = Math.max(...rets, 0);
  const cell = (x: number, y: number) => sweep.cells.find((c) => c.params[ka] === x && (!kb || c.params[kb] === y));
  return (
    <div className="grow scroll pad">
      <div className="dim" style={{ marginBottom: 6 }}>
        Total return by {ka} (columns){kb ? ` × ${kb} (rows)` : ''}, trade count in brackets. Prefer broad positive regions over a single best cell.
      </div>
      <table className="t" style={{ width: 'auto' }}>
        <thead>
          <tr>
            <th>{kb ?? ''}</th>
            {xs.map((x) => (
              <th key={x}>{x}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {ys.map((y) => (
            <tr key={String(y)}>
              <td className="dim">{isFinite(y) ? y : ''}</td>
              {xs.map((x) => {
                const c = cell(x, y);
                const v = c?.ret ?? NaN;
                const a = v >= 0 ? (hi ? v / hi : 0) : lo ? v / lo : 0;
                return (
                  <td key={x} style={{ background: v >= 0 ? `rgba(47,214,160,${0.08 + a * 0.5})` : `rgba(255,84,112,${0.08 + a * 0.5})`, textAlign: 'center' }}>
                    {isFinite(v) ? fmtPct(v, 3) : '—'} <span className="dim">({c?.trades ?? 0})</span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
