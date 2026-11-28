import { useEffect, useState } from 'react';
import type { PanelProps } from './registry';
import { useCanvas, useRaf, useSetting } from '../hooks';
import { C, clear, xyChart } from '../canvas/draw';
import { listSessions, loadEvents, type RecEvent, type RecSession } from '../../data/recorder';
import { historicalTrades } from '../../data/replay';
import { getInstrument } from '../../data/instruments';
import { runTickBacktest, TICK_STRATEGIES, DEFAULT_TICK_BT, type TickBTResult } from '../../quant/tickBacktest';
import type { BarType } from '../../engines/footprint';
import type { Instrument } from '../../core/types';
import { fmtDateTime, fmtNum, fmtPct, fmtTime, fmtUsd } from '../../core/format';
import { Badge, Num, Seg, SymbolPicker } from '../components/common';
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
  const [recs, setRecs] = useState<RecSession[]>([]);
  const [busy, setBusy] = useState('');
  const [res, setRes] = useState<TickBTResult | null>(null);
  const [tab, setTab] = useState<'equity' | 'trades'>('equity');
  useEffect(() => {
    listSessions().then(setRecs).catch(() => {});
  }, []);
  const def = TICK_STRATEGIES[strat]();
  const P = { ...def.params, ...params };

  const run = async () => {
    setRes(null);
    try {
      let inst: Instrument, events: RecEvent[];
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
      if (def.needsBook && !events.some((e) => e.k === 's')) setBusy('note: this strategy needs a recorded order book — running without book signals');
      const r = await runTickBacktest(inst, events, def, { spec: { type: barType, value: barVal }, qty, latencyMs: lat, takerBps: fee, slipTicks: slip, maxHoldBars: hold }, P, (f) => setBusy(`replaying… ${(f * 100).toFixed(0)}%`));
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
        <button className="on" onClick={run} disabled={busy.startsWith('downloading') || busy.startsWith('replaying')}>
          ▶ Run
        </button>
        {busy && <span className={busy.startsWith('error') ? 'err' : 'warn-t'}>{busy}</span>}
        <span className="grow" />
        <Seg value={tab} options={['equity', 'trades']} onChange={setTab} />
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
      {tab === 'trades' && res ? (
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
