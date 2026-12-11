import { isAggregate } from '../../data/instruments';
import { X, SkipBack, StepForward, Play, Pause } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { PanelProps } from './registry';
import { useCanvas, useRaf, useSession, useSetting, useVersion, useAsync } from '../hooks';
import { C, clear, xyChart } from '../canvas/draw';
import { paper, markOf } from '../../paper/instance';
import type { OrderType, OrdSide } from '../../paper/engine';
import { ExitEditor } from './ExitEditor';
import { roundPx } from '../trade';
import { DEFAULT_TEMPLATE, fmtHours, parseHours } from '../../alerts/rules';
import { useAlerts, type AlertKind } from '../../alerts/alerts';
import { listSessions, deleteSession, type RecSession } from '../../data/recorder';
import { replayFromRecording, replayFromHistory, type ReplayController } from '../../data/replay';
import { provenance } from '../../data/provenance';
import { sessions } from '../../data/session';
import { fmtDateTime, fmtDuration, fmtNum, fmtPct, fmtPx, fmtTime, fmtUsd } from '../../core/format';
import { Badge, Check, Num, Seg, SymbolPicker, useToasts, Tools } from '../components/common';
import { setPanelSymbol, useSymbol, useWS } from '../../workspace/store';
import { FEATURES, STATUS_ORDER, type FeatureStatus } from '../../registry/features';
import { COMMANDS } from '../../workspace/commands';
import { RenderMeter } from '../renderStats';

// ─────────────────────────────── PAPER ───────────────────────────────
export function PaperPanel({ p, update }: PanelProps) {
  const symbol = useSymbol(p);
  const { s } = useSession(symbol);
  useVersion(() => paper.version + (s ? Math.floor(s.version / 20) : 0), 300);
  const [side, setSide] = useState<OrdSide>('buy');
  const force = () => paper.configChanged();
  const au = paper.automation;
  const [type, setType] = useSetting<OrderType>(p.settings, update, 'type', 'limit');
  const [qty, setQty] = useSetting(p.settings, update, 'qty', 0.01);
  const [px, setPx] = useState(0);
  const [stopPx, setStopPx] = useState(0);
  const [tp, setTp] = useState(0);
  const [sl, setSl] = useState(0);
  const [tif, setTif] = useState<'GTC' | 'IOC' | 'FOK' | 'DAY' | 'HOUR'>('GTC');
  const [trail, setTrail] = useState(0);
  const [trailStep, setTrailStep] = useState(0);
  const [trailFrom, setTrailFrom] = useState(0);
  const [chase, setChase] = useState(0);
  const [chaseTouch, setChaseTouch] = useState(false);
  const [post, setPost] = useState(false);
  const [ro, setRo] = useState(false);
  const [tab, setTab] = useSetting<'pos' | 'orders' | 'exits' | 'fills' | 'log' | 'perf' | 'cfg'>(p.settings, update, 'tab', 'pos');
  const last = s && s.store.length ? s.store.price[s.store.idx(s.store.length - 1)] : NaN;
  // prices typed for one instrument must never be sent for another
  useEffect(() => {
    setPx(0);
    setStopPx(0);
    setTp(0);
    setSl(0);
    setTrail(0);
    setTrailStep(0);
    setTrailFrom(0);
    setChase(0);
  }, [symbol]);
  useEffect(() => {
    if (isFinite(last) && !px && s?.id === symbol) setPx(+last.toFixed(10));
  }, [last, px, s, symbol]);
  const marks = useMemo(() => {
    const m: Record<string, number> = {};
    for (const pos of paper.positions.values()) m[pos.symbol] = markOf(pos.symbol);
    return m;
  }, [paper.version, s?.version]);
  const eq = paper.equity(marks);
  const hasPx = type === 'limit' || type === 'stop-limit' || type === 'lit';
  const hasStop = type !== 'market' && type !== 'limit';
  const submit = () => {
    if (!s) return;
    if (isAggregate(s.id)) {
      useToasts.getState().push('Multibook is an aggregate of several venues and is not tradable — pick a single venue.', 'var(--sell)');
      return;
    }
    // a trailing stop without a price starts its distance away from the market
    const stopAt = stopPx || (type === 'stop' && trail > 0 && isFinite(last) ? roundPx(s, last + (side === 'buy' ? trail : -trail)) : 0);
    if ((hasStop && !(stopAt > 0)) || (hasPx && !(px > 0))) return useToasts.getState().push('Enter a price first', 'var(--sell)');
    const now = s.now();
    const ms = tif === 'DAY' ? 86_400_000 : 3_600_000;
    const o = paper.enter(
      {
        symbol: s.id,
        side,
        type,
        qty,
        price: hasPx ? px : undefined,
        stopPx: hasStop ? stopAt : undefined,
        reduceOnly: ro,
        postOnly: post,
        tif: tif === 'DAY' || tif === 'HOUR' ? 'GTC' : tif,
        ...(tif === 'DAY' || tif === 'HOUR' ? { expires: (Math.floor(now / ms) + 1) * ms } : {}),
        ...(tp || sl ? { bracket: { tp: tp || undefined, sl: sl || undefined } } : {}),
        ...(type === 'stop' && trail > 0 ? { trail: { by: trail, ...(trailStep > 0 ? { step: trailStep } : {}), ...(trailFrom > 0 ? { from: trailFrom } : {}) } } : {}),
        ...(type === 'limit' && chase > 0 ? { chase: { max: chase, touch: chaseTouch } } : {}),
      },
      s.book,
      now,
      s.inst.lotSize,
    );
    useToasts.getState().push(`SIM ${o.status.toUpperCase()} #${o.id} ${side} ${o.qty} ${s.inst.symbol}${o.reason ? ' — ' + o.reason : ''}`, o.status === 'rejected' ? 'var(--sell)' : 'var(--acc)');
  };
  const canvas = useCanvas(() => poke());
  const poke = useRaf(
    () => {
      const ci = canvas.get();
      if (!ci) return;
      clear(ci.ctx, ci.w, ci.h);
      const c = paper.equityCurve;
      xyChart(ci.ctx, { x: 0, y: 0, w: ci.w, h: ci.h }, [{ xs: c.map((x) => x.ts), ys: c.map((x) => x.eq), color: C.acc, fill: true }], { xFmt: (t) => fmtTime(t).slice(0, 5), yFmt: (v) => fmtUsd(v, 1), title: 'Simulated equity' });
    },
    () => tab === 'perf',
    1,
  );
  const open = paper.orders.filter((o) => ['working', 'partial', 'pending-trigger'].includes(o.status));
  const realized = [...paper.positions.values()].reduce((a, x) => a + x.realized, 0);
  const fees = [...paper.positions.values()].reduce((a, x) => a + x.fees, 0);
  const fundingPaid = [...paper.positions.values()].reduce((a, x) => a + x.funding, 0);
  return (
    <>
      <Tools>
        <SymbolPicker value={symbol} onChange={(id) => setPanelSymbol(p, id)} />
        <Badge kind="simulated" title="Paper trading — no order ever reaches an exchange" />
        <span className="mono">
          equity <b style={{ color: 'var(--tx)' }}>{fmtUsd(eq)}</b>
        </span>
        <span className="mono dim">bal {fmtUsd(paper.balance)}</span>
        <span className={'mono ' + (eq - paper.cfg.startBalance >= 0 ? 'buy-t' : 'sell-t')}>P&L {fmtUsd(eq - paper.cfg.startBalance)}</span>
        <span className="grow" />
        <button onClick={() => s && paper.flatten(s.id, s.book, s.now())}>Flatten</button>
        <button title="Close the position and open the same size the other way" onClick={() => s && paper.reverse(s.id, s.book, s.now())}>Reverse</button>
        <button onClick={() => paper.cancelAll(Date.now())}>Cancel all</button>
      </Tools>
      <div className="ptools">
        <Seg value={side} options={['buy', 'sell']} onChange={setSide} labels={{ buy: 'BUY', sell: 'SELL' }} />
        <select value={type} onChange={(e) => setType(e.target.value as OrderType)}>
          <option value="market">Market</option>
          <option value="limit">Limit</option>
          <option value="stop">Stop market</option>
          <option value="stop-limit">Stop limit</option>
          <option value="mit">Market if touched</option>
          <option value="lit">Limit if touched</option>
        </select>
        <label>
          qty <Num value={qty} step={0.001} min={0} w={70} onChange={setQty} />
        </label>
        {hasPx && (
          <label>
            px <Num value={px} step={s?.inst.tickSize ?? 0.1} w={86} onChange={setPx} />
          </label>
        )}
        {hasStop && (
          <label>
            {type === 'mit' || type === 'lit' ? 'touch' : 'stop'} <Num value={stopPx} step={s?.inst.tickSize ?? 0.1} w={86} onChange={setStopPx} />
          </label>
        )}
        {type === 'stop' && (
          <>
            <label title="Trailing stop: stays at most this far behind the best price (0 = fixed)">
              trail <Num value={trail} min={0} step={s?.inst.tickSize ?? 0.1} w={64} onChange={setTrail} />
            </label>
            {trail > 0 && (
              <>
                <label title="The stop moves in jumps of this size (0 = with every tick)">
                  step <Num value={trailStep} min={0} step={s?.inst.tickSize ?? 0.1} w={56} onChange={setTrailStep} />
                </label>
                <label title="Trailing starts when price reaches this (0 = at once)">
                  from <Num value={trailFrom} min={0} step={s?.inst.tickSize ?? 0.1} w={80} onChange={setTrailFrom} />
                </label>
              </>
            )}
          </>
        )}
        {type === 'limit' && (
          <>
            <label title="Chasing limit: follows price when it moves away, at most this far (0 = stays)">
              chase <Num value={chase} min={0} step={s?.inst.tickSize ?? 0.1} w={60} onChange={setChase} />
            </label>
            {chase > 0 && <Check v={chaseTouch} set={setChaseTouch} label="After touch" title="Start chasing only once price has reached the limit" />}
          </>
        )}
        <label title="Bracket take-profit (OCO)">
          TP <Num value={tp} step={s?.inst.tickSize ?? 0.1} w={80} onChange={setTp} />
        </label>
        <label title="Bracket stop-loss (OCO)">
          SL <Num value={sl} step={s?.inst.tickSize ?? 0.1} w={80} onChange={setSl} />
        </label>
        <select value={tif} onChange={(e) => setTif(e.target.value as any)}>
          <option>GTC</option>
          <option>IOC</option>
          <option>FOK</option>
          <option value="DAY">Day (UTC)</option>
          <option value="HOUR">This hour</option>
        </select>
        <Check v={post} set={setPost} label="Post" />
        <Check v={ro} set={setRo} label="Reduce" />
        <button className={side} onClick={submit} disabled={!s}>
          {side === 'buy' ? 'BUY' : 'SELL'} {qty} {s?.inst.base}
        </button>
        {s?.book.ready && (
          <span className="mono dim" title="Estimated market impact from the live book">
            est. mkt fill {fmtPx(s.book.simulateMarket(side, qty).vwap)}
          </span>
        )}
      </div>
      <div className="ptools">
        <Seg value={tab} options={['pos', 'orders', 'exits', 'fills', 'log', 'perf', 'cfg']} onChange={setTab} labels={{ pos: 'Positions', orders: `Orders (${open.length})`, exits: `Exits${paper.exitOn ? ' (on)' : ''}`, fills: 'Fills', log: 'Execution log', perf: 'Performance', cfg: 'Account' }} />
      </div>
      <div className="grow scroll">
        {tab === 'pos' && (
          <table className="t">
            <thead>
              <tr>
                <th>Symbol</th>
                <th>Qty</th>
                <th>Avg</th>
                <th>Mark</th>
                <th>uPnL</th>
                <th>Realized</th>
                <th>Fees</th>
                <th>Funding</th>
                <th>Liq. est.</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {[...paper.positions.values()].filter((x) => x.qty !== 0 || x.realized !== 0).map((x) => {
                const m = marks[x.symbol];
                const u = x.qty * (m - x.avgPx);
                return (
                  <tr key={x.symbol}>
                    <td>{x.symbol}</td>
                    <td className={x.qty > 0 ? 'buy-t' : x.qty < 0 ? 'sell-t' : ''}>{x.qty.toFixed(4)}</td>
                    <td>{x.qty ? fmtPx(x.avgPx) : '—'}</td>
                    <td>{fmtPx(m)}</td>
                    <td className={u >= 0 ? 'buy-t' : 'sell-t'}>{x.qty && isFinite(u) ? fmtNum(u, 2) : ''}</td>
                    <td className={x.realized >= 0 ? 'buy-t' : 'sell-t'}>{fmtNum(x.realized, 2)}</td>
                    <td className="dim">{fmtNum(x.fees, 2)}</td>
                    <td className="dim">{fmtNum(x.funding, 2)}</td>
                    <td className="dim">{x.qty ? fmtPx(paper.liquidationPx(x.symbol)) : ''}</td>
                    <td>{x.qty !== 0 && <button className="ghost" onClick={() => paper.flatten(x.symbol, sessions.get(x.symbol)?.book ?? null, Date.now())}>close</button>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {tab === 'orders' && (
          <table className="t">
            <thead>
              <tr>
                <th>#</th>
                <th>Time</th>
                <th>Symbol</th>
                <th>Side</th>
                <th>Type</th>
                <th>Qty</th>
                <th>Filled</th>
                <th>Price</th>
                <th>Stop</th>
                <th>Queue ahead</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {[...paper.orders].reverse().slice(0, 300).map((o) => (
                <tr key={o.id} style={{ opacity: ['working', 'partial', 'pending-trigger'].includes(o.status) ? 1 : 0.55 }}>
                  <td>{o.id}</td>
                  <td className="dim">{fmtTime(o.ts)}</td>
                  <td>{o.symbol.split(':')[1]}</td>
                  <td className={o.side === 'buy' ? 'buy-t' : 'sell-t'}>{o.side}</td>
                  <td>
                    {o.type}
                    {o.trail ? ' trail' : ''}
                    {o.chase ? ' chase' : ''}
                    {o.parentId ? ` (${o.role ?? 'exit'}${o.step ? ` ${o.step + 1}` : ''} of #${o.parentId})` : o.exits ? ` + ${o.exits.name}` : ''}
                  </td>
                  <td>{o.qty}</td>
                  <td>{o.filled ? `${o.filled.toFixed(4)} @ ${fmtPx(o.avgPx)}` : ''}</td>
                  <td>{o.price ?? ''}</td>
                  <td>{o.stopPx ?? ''}</td>
                  <td className="dim">{o.queueAhead !== undefined && o.type === 'limit' ? o.queueAhead.toFixed(3) : ''}</td>
                  <td title={o.reason}>{o.status}</td>
                  <td>{['working', 'partial', 'pending-trigger'].includes(o.status) && <button className="ghost" aria-label="Cancel order" title="Cancel order" onClick={() => paper.cancel(o.id, Date.now())}><X /></button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {tab === 'exits' && <ExitEditor s={s} />}
        {tab === 'fills' && (
          <table className="t">
            <thead>
              <tr>
                <th>Time</th>
                <th>Order</th>
                <th>Symbol</th>
                <th>Side</th>
                <th>Qty</th>
                <th>Price</th>
                <th>Liq.</th>
                <th>Fee</th>
                <th>Realized</th>
              </tr>
            </thead>
            <tbody>
              {[...paper.fills].reverse().slice(0, 500).map((f) => (
                <tr key={f.id}>
                  <td className="dim">{fmtDateTime(f.ts)}</td>
                  <td>#{f.orderId}</td>
                  <td>{f.symbol.split(':')[1]}</td>
                  <td className={f.side === 'buy' ? 'buy-t' : 'sell-t'}>{f.side}</td>
                  <td>{f.qty.toFixed(4)}</td>
                  <td>{fmtPx(f.price)}</td>
                  <td className="dim">{f.liquidity}</td>
                  <td className="dim">{f.fee.toFixed(4)}</td>
                  <td className={f.realized >= 0 ? 'buy-t' : 'sell-t'}>{f.realized ? fmtNum(f.realized, 2) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {tab === 'log' && (
          <div className="mono pad" style={{ fontSize: 11 }}>
            {[...paper.log].reverse().map((l, i) => (
              <div key={i} className={l.level === 'warn' ? 'warn-t' : l.level === 'error' ? 'err' : 'dim2'}>
                {fmtTime(l.ts, true)} {l.msg}
              </div>
            ))}
          </div>
        )}
        {tab === 'perf' && (
          <div className="col" style={{ height: '100%' }}>
            <div className="kv card" style={{ margin: 6 }}>
              <span>Realized P&L</span>
              <span>{fmtUsd(realized)}</span>
              <span>Fees paid</span>
              <span>{fmtUsd(fees)}</span>
              <span>Funding paid (+)/received (−)</span>
              <span>{fmtUsd(fundingPaid)}</span>
              <span>Fills</span>
              <span>{paper.fills.length}</span>
              <span>Return on start balance</span>
              <span>{fmtPct(eq / paper.cfg.startBalance - 1)}</span>
            </div>
            <div className="canvas-host" style={{ minHeight: 160 }}>
              <canvas ref={canvas.ref} />
            </div>
          </div>
        )}
        {tab === 'cfg' && (
          <div className="pad col" style={{ maxWidth: 420 }}>
            <div className="kv card">
              <span>Start balance</span>
              <span>
                <Num value={paper.cfg.startBalance} step={1000} w={90} onChange={(v) => ((paper.cfg.startBalance = v), paper.configChanged())} />
              </span>
              <span>Leverage (margin calc)</span>
              <span>
                <Num value={paper.cfg.leverage} step={1} w={60} onChange={(v) => ((paper.cfg.leverage = v), paper.configChanged())} />
              </span>
              <span>Maker fee bps</span>
              <span>
                <Num value={paper.cfg.makerBps} step={0.5} w={60} onChange={(v) => ((paper.cfg.makerBps = v), paper.configChanged())} />
              </span>
              <span>Taker fee bps</span>
              <span>
                <Num value={paper.cfg.takerBps} step={0.5} w={60} onChange={(v) => ((paper.cfg.takerBps = v), paper.configChanged())} />
              </span>
              <span>Max order qty</span>
              <span>
                <Num value={paper.cfg.limits.maxOrderQty} w={70} onChange={(v) => ((paper.cfg.limits.maxOrderQty = v), paper.configChanged())} />
              </span>
              <span>Max position notional $</span>
              <span>
                <Num value={paper.cfg.limits.maxPositionNotional} step={10000} w={100} onChange={(v) => ((paper.cfg.limits.maxPositionNotional = v), paper.configChanged())} />
              </span>
              <span>Max daily loss $</span>
              <span>
                <Num value={paper.cfg.limits.maxDailyLoss} step={500} w={90} onChange={(v) => ((paper.cfg.limits.maxDailyLoss = v), paper.configChanged())} />
              </span>
            </div>
            <div className="kv card" role="group" aria-label="Order automation">
              <span title="Bookmap Execution Pro-style automation, evaluated on every trade. Protective stops (bracket SL or reduce-only stops) only ever move in the position's favour.">
                <b>Order automation</b>
              </span>
              <span className="dim">ticks · 0 = off</span>
              <span>Breakeven after N ticks in favour</span>
              <span>
                <Num value={au.breakevenTicks} min={0} w={60} title="Breakeven trigger (ticks)" onChange={(v) => ((au.breakevenTicks = v), force())} />
              </span>
              <span>… stop to entry + N ticks</span>
              <span>
                <Num value={au.breakevenPlus} min={-1000} w={60} title="Breakeven offset (ticks)" onChange={(v) => ((au.breakevenPlus = v), force())} />
              </span>
              <span>Trail after N ticks in favour</span>
              <span>
                <Num value={au.trailTrigger} min={0} w={60} title="Trailing trigger (ticks)" onChange={(v) => ((au.trailTrigger = v), force())} />
              </span>
              <span>… N ticks behind the best price</span>
              <span>
                <Num value={au.trailTicks} min={0} w={60} title="Trailing distance (ticks)" onChange={(v) => ((au.trailTicks = v), force())} />
              </span>
              <span>When flat</span>
              <span>
                <Check v={au.cancelAllOnFlat} set={(b) => ((au.cancelAllOnFlat = b), force())} label="Cancel all orders on the symbol" />
              </span>
              <span>When scaling out</span>
              <span>
                <Check v={au.resizeOnScaleOut} set={(b) => ((au.resizeOnScaleOut = b), force())} label="Shrink exit orders to the position" />
              </span>
              <span>After a partial fill</span>
              <span>
                <Check v={au.cancelRestOnPartial} set={(b) => ((au.cancelRestOnPartial = b), force())} label="Cancel the rest of a resting entry" />
              </span>
            </div>
            <button onClick={() => confirm('Reset the simulated account? All simulated orders, fills and positions are cleared.') && paper.reset()}>Reset simulated account</button>
            <div className="note">Fill model: market orders walk the live L2 book; limit orders queue behind displayed size and fill on prints at/through price; stops trigger on last trade. Funding is applied at the exchange's funding timestamps using the live rate.</div>
          </div>
        )}
      </div>
    </>
  );
}

// ─────────────────────────────── ALRT ───────────────────────────────
export function AlertsPanel({ p }: PanelProps) {
  const { rules, hits, add, remove, toggle, clearHits } = useAlerts();
  const [symbol, setSymbol] = useState(useWS.getState().links[1] ?? 'BINANCEF:BTCUSDT');
  const [kind, setKind] = useState<AlertKind>('price-above');
  const [value, setValue] = useState(0);
  const [formula, setFormula] = useState('crossover(ema(close,9), ema(close,21))');
  const [interval, setInterval_] = useState('5m');
  const [flowKind, setFlowKind] = useState<any>('large-trade');
  const [minSize, setMinSize] = useState(0);
  const [repeat, setRepeat] = useState(false);
  const [burstKind, setBurstKind] = useState<'absorption' | 'sweep' | 'iceberg' | 'stop'>('absorption');
  const [windowMs, setWindowMs] = useState(1000);
  const [levels, setLevels] = useState(3);
  const [template, setTemplate] = useState(DEFAULT_TEMPLATE);
  const [unit, setUnit] = useState<'tape' | 'trade'>('tape');
  const [say, setSay] = useState(false);
  const [more, setMore] = useState(false);
  const [tradeSide, setTradeSide] = useState<'' | 'buy' | 'sell' | 'flat'>('');
  const [tradeQty, setTradeQty] = useState(0.01);
  const [hours, setHours] = useState('');
  const [until, setUntil] = useState('');
  const window_ = parseHours(hours);
  void p;
  return (
    <>
      <Tools>
        <SymbolPicker value={symbol} onChange={setSymbol} />
        <select value={kind} onChange={(e) => setKind(e.target.value as AlertKind)}>
          <option value="price-above">Price crosses above</option>
          <option value="price-below">Price crosses below</option>
          <option value="formula">Formula (VFL) on bar close</option>
          <option value="flow">Order-flow event</option>
          <option value="funding-above">Funding ≥ %</option>
          <option value="funding-below">Funding ≤ %</option>
          <option value="burst">Burst (Bookmap): absorption / sweep / iceberg / stop</option>
          <option value="large">Large trades (Bookmap): tape or trade ≥ size</option>
          <option value="cvd-div">CVD divergence</option>
        </select>
        {kind === 'large' && (
          <>
            <label title="size threshold (base units)">
              size≥ <Num value={value} step={0.1} min={0} w={60} onChange={setValue} />
            </label>
            <Seg value={unit} options={['tape', 'trade']} onChange={setUnit} labels={{ tape: 'Whole tapes', trade: 'Individual trades' }} label="Alert on" />
            <span className="dim" title="A tape is all fills of one aggressive order: by taker order id on Coinbase (observed), elsewhere fills with the same side and matching timestamp (reconstructed).">
              {unit === 'tape' ? (symbol.startsWith('COINBASE:') ? 'tapes by order id' : 'tapes reconstructed') : ''}
            </span>
          </>
        )}
        {kind === 'burst' && (
          <>
            <select value={burstKind} onChange={(e) => setBurstKind(e.target.value as any)} title="absorption = one price & side; sweep = all prices of one side on ≥ N levels; iceberg/stop = Veltrix heuristics">
              <option value="absorption">absorption</option>
              <option value="sweep">sweep</option>
              <option value="iceberg">iceberg (heuristic)</option>
              <option value="stop">stop (heuristic)</option>
            </select>
            <label title="volume threshold V">
              V≥ <Num value={value} step={0.5} min={0} w={60} onChange={setValue} />
            </label>
            <label title="window T (ms)">
              T <Num value={windowMs} step={100} min={50} max={600000} w={60} onChange={setWindowMs} />
              ms
            </label>
            {burstKind === 'sweep' && (
              <label title="minimum distinct price levels">
                lv <Num value={levels} min={1} max={50} w={36} onChange={setLevels} />
              </label>
            )}
            <input
              value={template}
              onChange={(e) => setTemplate(e.target.value)}
              style={{ width: 260, fontFamily: 'var(--mono)' }}
              title="Message template (Bookmap syntax): ${type} ${symbol} ${exchange} ${sym} ${side} ${size} ${price} ${time} ${N}; text after ${multi} is used for aggregated alerts"
            />
          </>
        )}
        {(kind === 'price-above' || kind === 'price-below' || kind.startsWith('funding')) && <Num value={value} step={kind.startsWith('funding') ? 0.001 : 1} w={90} onChange={setValue} />}
        {kind === 'cvd-div' && (
          <>
            <select value={interval} onChange={(e) => setInterval_(e.target.value)} title="Bars">
              {['1m', '5m', '15m', '1h', '4h', '1d'].map((i) => (
                <option key={i}>{i}</option>
              ))}
            </select>
            <label title="A swing is higher (lower) than this many bars on either side; the alert comes that many bars later">
              swing <Num value={value || 3} min={1} max={20} w={42} onChange={setValue} /> bars
            </label>
          </>
        )}
        {kind === 'formula' && (
          <>
            <input value={formula} onChange={(e) => setFormula(e.target.value)} style={{ width: 230, fontFamily: 'var(--mono)' }} />
            <select value={interval} onChange={(e) => setInterval_(e.target.value)}>
              {['1m', '5m', '15m', '1h', '4h', '1d'].map((i) => (
                <option key={i}>{i}</option>
              ))}
            </select>
          </>
        )}
        {kind === 'flow' && (
          <>
            <select value={flowKind} onChange={(e) => setFlowKind(e.target.value)}>
              {['large-trade', 'sweep', 'stop-run', 'iceberg', 'large-order-fill', 'liquidity-pulled', 'liquidity-added'].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
            <label>
              size≥ <Num value={minSize} step={0.1} w={60} onChange={setMinSize} />
            </label>
          </>
        )}
        <Check v={repeat} set={setRepeat} label="Repeat" />
        <Check v={say} set={setSay} label="Voice" title="Read the alert aloud" />
        <button className={more ? 'on' : 'ghost'} onClick={() => setMore(!more)} title="Order to place, active hours, end time">more</button>
        {more && (
          <>
            <label title="Place an order on the SIMULATED account when the alert fires (with the exits switched on in Paper Trading)">
              then{' '}
              <select value={tradeSide} onChange={(e) => setTradeSide(e.target.value as typeof tradeSide)}>
                <option value="">no order</option>
                <option value="buy">buy (SIM)</option>
                <option value="sell">sell (SIM)</option>
                <option value="flat">close position (SIM)</option>
              </select>
            </label>
            {(tradeSide === 'buy' || tradeSide === 'sell') && <Num value={tradeQty} min={0} step={0.001} w={60} onChange={setTradeQty} />}
            <label title="Only between these times (your local time), for example 08:00-17:30. Empty: always.">
              hours <input value={hours} placeholder="08:00-17:30" style={{ width: 90 }} className={hours && !window_ ? 'err' : ''} onChange={(e) => setHours(e.target.value)} />
            </label>
            <label title="The alert switches itself off at this time">
              until <input type="datetime-local" value={until} onChange={(e) => setUntil(e.target.value)} />
            </label>
          </>
        )}
        <button className="on" disabled={!!hours && !window_} onClick={() => add({ ...(say ? { voice: true } : {}), ...(tradeSide ? { trade: { side: tradeSide, qty: tradeQty } } : {}), ...(window_ ? { hours: window_ } : {}), ...(until ? { until: new Date(until).getTime() } : {}), symbol, kind, value, formula, interval, flowKind, minSize, repeat: kind === 'burst' ? true : repeat, sound: true, ...(kind === 'burst' ? { burstKind, windowMs, levels, template } : {}), ...(kind === 'large' ? { unit, repeat: true } : {}), ...(kind === 'cvd-div' ? { repeat: true, value: value > 0 && value <= 20 ? Math.round(value) : 3 } : {}) })}>
          + Add alert
        </button>
        <span className="grow" />
        {typeof Notification !== 'undefined' && Notification.permission === 'default' && <button onClick={() => Notification.requestPermission()}>enable desktop notifications</button>}
      </Tools>
      <div className="row grow" style={{ minHeight: 0, alignItems: 'stretch' }}>
        <div className="grow scroll">
          <table className="t">
            <thead>
              <tr>
                <th>On</th>
                <th>Symbol</th>
                <th>Condition</th>
                <th>Last fired</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rules.map((r) => (
                <tr key={r.id}>
                  <td>
                    <input type="checkbox" checked={r.enabled} onChange={() => toggle(r.id)} />
                  </td>
                  <td>{r.symbol.split(':')[1]}</td>
                  <td>
                    {r.kind === 'formula' ? `${r.formula} [${r.interval}]` : r.kind === 'flow' ? `${r.flowKind}${r.minSize ? ' ≥ ' + r.minSize : ''}` : r.kind === 'burst' ? `${r.burstKind} ≥ ${r.value} in ${r.windowMs} ms${r.burstKind === 'sweep' ? ` on ≥${r.levels} lv` : ''}` : r.kind === 'cvd-div' ? `CVD divergence [${r.interval ?? '1m'}], swing ${r.value} bars` : r.kind === 'large' ? `large ${r.unit ?? 'tape'} ≥ ${r.value}` : r.kind === 'line-cross' ? `crosses ${r.note ?? 'drawn line'}` : `${r.kind} ${r.value}`}
                    {r.repeat ? <span className="dim"> repeats</span> : ''}
                    {r.trade && <span className="warn-t"> → SIM {r.trade.side === 'flat' ? 'close' : `${r.trade.side} ${r.trade.qty}`}</span>}
                    {r.hours && <span className="dim"> {fmtHours(r.hours)}</span>}
                    {r.until && <span className="dim"> until {fmtDateTime(r.until)}</span>}
                    {r.voice && <span className="dim"> voice</span>}
                  </td>
                  <td className="dim">{r.lastFired ? fmtTime(r.lastFired) : '—'}</td>
                  <td>
                    <button className="ghost" onClick={() => remove(r.id)}>
                      <X />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rules.length && <div className="pad dim">No alerts. An alert keeps its symbol connected, also when no panel shows it.</div>}
        </div>
        <div className="scroll" style={{ width: '45%', borderLeft: '1px solid var(--line)' }}>
          <div className="row pad">
            <b>Alert log</b>
            <span className="grow" />
            <button className="ghost" onClick={clearHits}>
              clear
            </button>
          </div>
          {[...hits].reverse().map((h) => (
            <div key={h.id} style={{ padding: '3px 8px', borderBottom: '1px solid var(--line)', fontSize: 11 }}>
              <span className="mono dim">{fmtDateTime(h.ts)}</span> <span className="acc-t">{h.symbol.split(':')[1]}</span> {h.text}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

// ─────────────────────────────── REPLAY ───────────────────────────────
let activeReplay: ReplayController | null = null;
export function ReplayPanel({ p }: PanelProps) {
  const symbol = useWS((s) => s.links[1] ?? 'BINANCEF:BTCUSDT');
  const [recs, setRecs] = useState<RecSession[]>([]);
  const [busy, setBusy] = useState('');
  const [ctl, setCtl] = useState<ReplayController | null>(activeReplay);
  const [histStart, setHistStart] = useState(() => new Date(Date.now() - 3 * 3600_000 - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16)); // the input is in local time
  const [histMin, setHistMin] = useState(30);
  const live = sessions.get(symbol);
  useVersion(() => (ctl?.version ?? 0) + (live?.recorder?.meta.events ?? 0), 200);
  const refresh = () => listSessions().then(setRecs).catch((e) => setBusy(String(e)));
  useEffect(() => {
    refresh();
  }, []);
  const load = async (fn: () => Promise<ReplayController>) => {
    setBusy('loading…');
    try {
      activeReplay?.dispose();
      const c = await fn();
      activeReplay = c;
      setCtl(c);
      // point link group 4 at the replay so the workspace can watch it
      useWS.getState().setLink(4, c.session.id);
      setBusy('');
      useToasts.getState().push(`Replay loaded: ${c.meta.label}. Panels on link group 4 (pink) now show ${c.session.id}.`, '#ff6fa8');
    } catch (e: any) {
      setBusy('error: ' + e.message);
    }
  };
  void p;
  return (
    <>
      <Tools>
        <span className="dim">Record live:</span>
        <span className="mono">{symbol.split(':')[1]}</span>
        {live?.recorder?.error ? (
          <>
            <span className="err">recording stopped: {live.recorder.error} ({live.recorder.meta.events.toLocaleString()} events received)</span>
            <button onClick={async () => (await live.stopRecording(), refresh())}>ok</button>
          </>
        ) : live?.recorder ? (
          <>
            <Badge kind="live" />
            <span className="mono warn-t">● REC {live.recorder.meta.events.toLocaleString()} ev · {fmtDuration(Date.now() - live.recorder.meta.start)}</span>
            <button onClick={async () => (await live.stopRecording(), refresh())}>■ stop</button>
          </>
        ) : (
          <button disabled={!live} onClick={() => live?.startRecording()} title={live ? 'Record trades + full order book to IndexedDB' : 'Open a panel showing this symbol first'}>
            ● record
          </button>
        )}
        <span className="sep" />
        <span className="dim">Historical trades:</span>
        <input type="datetime-local" value={histStart} onChange={(e) => setHistStart(e.target.value)} />
        <label>
          <Num value={histMin} min={5} max={360} w={50} onChange={setHistMin} />
          min
        </label>
        <button onClick={() => load(() => replayFromHistory(symbol, new Date(histStart).getTime(), new Date(histStart).getTime() + histMin * 60_000, (n) => setBusy(`downloading ${n.toLocaleString()} trades…`)))}>load</button>
        {busy && <span className="warn-t">{busy}</span>}
        <span className="grow" />
        {!useWS.getState().workspaces.some((w) => w.name === 'Replay') && (
          <button onClick={() => useWS.getState().addWorkspace('Replay', 'Replay')} title="Create a workspace whose panels follow the replay (link group 4)">
            open replay views
          </button>
        )}
      </Tools>
      {ctl && (
        <div className="ptools">
          <Badge kind="replay" />
          <span className="mono">{ctl.meta.label}</span>
          {!ctl.hasBook && <span className="warn-t">trades only — no order-book history</span>}
          <span className="sep" />
          <button onClick={() => ctl.seek(ctl.t0)} title="Rewind" aria-label="Rewind">
            <SkipBack />
          </button>
          <button onClick={() => ctl.step('trade')} title="Step one trade" aria-label="Step one trade">
            <StepForward />
          </button>
          <button onClick={() => ctl.step(60_000)} title="Step one minute">+1m</button>
          <button onClick={() => ctl.step({ trades: 100 })} title="Jump forward 100 trades (Sierra 'jump by number of trades')">+100tr</button>
          {ctl.playing ? (
            <button onClick={() => ctl.pause()} aria-label="Pause" title="Pause">
              <Pause />
            </button>
          ) : (
            <button className="primary" onClick={() => ctl.play()} aria-label="Play" title="Play">
              <Play />
            </button>
          )}
          <Seg value={ctl.speed} options={[0.25, 1, 2, 5, 10, 20, 64, 256, 1024, 4096]} onChange={(v) => ctl.setSpeed(v)} label="Speed" labels={{ '0.25': '¼×', '1': '1×', '2': '2×', '5': '5×', '10': '10×', '20': '20×', '64': '64×', '256': '256×', '1024': '1k×', '4096': '4k×' }} />
          <Check v={ctl.skipGaps} set={(v) => ctl.setSkipGaps(v)} label="Skip gaps" title="Skip empty periods of 65 s or more while playing (Sierra Chart Replay)" />
          <input type="range" min={0} max={1000} value={Math.round(ctl.progress * 1000)} onChange={(e) => ctl.seek(ctl.t0 + (+e.target.value / 1000) * (ctl.t1 - ctl.t0))} style={{ width: 200 }} />
          <span className="mono">{fmtDateTime(ctl.time)}</span>
          <span className="dim mono">
            {ctl.idx.toLocaleString()}/{ctl.events.length.toLocaleString()} ev
          </span>
        </div>
      )}
      <div className="grow scroll">
        <table className="t">
          <thead>
            <tr>
              <th>Recording</th>
              <th>Start</th>
              <th>Duration</th>
              <th>Events</th>
              <th>Trades</th>
              <th>Book</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {recs.map((r) => (
              <tr key={r.id}>
                <td>{r.instrument}</td>
                <td>{fmtDateTime(r.start)}</td>
                <td>{fmtDuration(r.end - r.start)}</td>
                <td>{r.events.toLocaleString()}</td>
                <td>{r.trades.toLocaleString()}</td>
                <td>{r.hasBook ? '✓ L2' : '—'}</td>
                <td>
                  <button onClick={() => load(() => replayFromRecording(r))}>replay</button>{' '}
                  <button className="ghost" onClick={async () => (await deleteSession(r.id), refresh())}>
                    <X />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!recs.length && <div className="pad dim">No recordings yet. Press ● record to capture the live trade + order-book stream; replays are deterministic and drive every panel linked to group 4.</div>}
      </div>
    </>
  );
}

// ─────────────────────────────── DIAG ───────────────────────────────
export function DiagnosticsPanel() {
  useVersion(() => provenance.version + Math.floor(Date.now() / 1000), 1000);
  const mem = (performance as any).memory;
  const ss = sessions.all();
  const meter = useRef<RenderMeter | null>(null);
  meter.current ??= new RenderMeter();
  const rates = meter.current.read();
  return (
    <div className="grow scroll">
      <div className="row pad wrap" style={{ gap: 8 }}>
        {ss.map((s) => (
          <div key={s.id} className="card mono" style={{ fontSize: 11 }}>
            <div style={{ color: 'var(--tx)' }}>{s.id}</div>
            <div className="dim">
              {s.kind} · refs {s.refs} · ws {s.status} · {s.feed?.socket ? `${s.feed.socket.messages.toLocaleString()} msgs, latency ~${isFinite(s.feed.socket.latency) ? s.feed.socket.latency.toFixed(0) : '—'}ms, reconnects ${s.feed.socket.reconnects}` : ''}
            </div>
            <div className="dim">
              trades {s.store.length.toLocaleString()} · book {s.book.bids.size}/{s.book.asks.size} lvls · heat cols {s.heat.length} · backfill {s.backfill.state} {s.backfill.count ? `(${s.backfill.count.toLocaleString()})` : ''}
            </div>
          </div>
        ))}
        {mem && <div className="card mono">JS heap {(mem.usedJSHeapSize / 1e6).toFixed(0)} / {(mem.jsHeapSizeLimit / 1e6).toFixed(0)} MB</div>}
      </div>
      <table className="t" aria-label="Render cost per panel">
        <caption style={{ textAlign: 'left', fontSize: 11, color: 'var(--tx3)', padding: '2px 4px' }}>
          Canvas render cost per panel, last second — draws only, not React or GC ({rates.reduce((a, r) => a + r.msPerSec, 0).toFixed(0)} ms/s in total ≈ {(rates.reduce((a, r) => a + r.msPerSec, 0) / 10).toFixed(1)} % of one core). Panels in background tabs or hidden windows do not draw.
        </caption>
        <thead>
          <tr>
            <th scope="col" style={{ textAlign: 'left' }}>Panel</th>
            <th scope="col">Draws/s</th>
            <th scope="col">ms/s</th>
            <th scope="col">Avg ms</th>
          </tr>
        </thead>
        <tbody>
          {rates.map((r) => (
            <tr key={r.panel}>
              <th scope="row" style={{ textAlign: 'left', fontWeight: 400 }}>{r.panel}</th>
              <td>{r.drawsPerSec.toFixed(1)}</td>
              <td className={r.msPerSec > 100 ? 'warn-t' : ''}>{r.msPerSec.toFixed(1)}</td>
              <td>{r.avgMs.toFixed(2)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <table className="t">
        <thead>
          <tr>
            <th>Stream</th>
            <th>Kind</th>
            <th>Status</th>
            <th>Exchange</th>
            <th>Data type</th>
            <th>Source</th>
            <th>Precision</th>
            <th>Update</th>
            <th>Coverage</th>
            <th>Msgs</th>
            <th>Gaps</th>
            <th>Last</th>
            <th style={{ textAlign: 'left' }}>Known limitations</th>
          </tr>
        </thead>
        <tbody>
          {provenance.all().map((x) => (
            <tr key={x.key}>
              <td>{x.key}</td>
              <td>
                <Badge kind={x.kind} />
              </td>
              <td className={x.status === 'ok' ? 'buy-t' : x.status === 'down' ? 'sell-t' : 'warn-t'}>{x.status}</td>
              <td>{x.exchange}</td>
              <td>{x.dataType}</td>
              <td className="dim">{x.source}</td>
              <td>{x.tsPrecision}</td>
              <td className="dim">{x.updateFrequency}</td>
              <td className="dim">{x.coverage}</td>
              <td>{(x.messages ?? 0).toLocaleString()}</td>
              <td className={x.gaps ? 'warn-t' : ''}>{x.gaps ?? 0}</td>
              <td className="dim">{x.lastUpdate ? fmtTime(x.lastUpdate) : '—'}</td>
              <td style={{ textAlign: 'left', whiteSpace: 'normal', color: 'var(--tx2)' }}>{x.limitations.join(' · ')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ─────────────────────────────── HELP / FEAT ───────────────────────────────
export function FeatureRegistryPanel({ p, update }: PanelProps) {
  const [q, setQ] = useState('');
  const [plat, setPlat] = useSetting(p.settings, update, 'plat', '');
  const [status, setStatus] = useSetting<FeatureStatus | ''>(p.settings, update, 'status', '');
  const [tab, setTab] = useSetting<'features' | 'commands'>(p.settings, update, 'tab', 'features');
  const list = FEATURES.filter((f) => (!plat || f.platforms.includes(plat)) && (!status || f.status === status) && (!q || (f.name + f.desc + f.category + (f.notes ?? '')).toLowerCase().includes(q.toLowerCase())));
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const f of FEATURES) c[f.status] = (c[f.status] ?? 0) + 1;
    return c;
  }, []);
  const plats = ['Bookmap', 'Sierra Chart', 'Jigsaw', 'MotiveWave', 'DeepCharts', 'Bloomberg'];
  return (
    <>
      <Tools>
        <Seg value={tab} options={['features', 'commands']} onChange={setTab} labels={{ features: 'Feature parity matrix', commands: 'Commands & shortcuts' }} />
        <input placeholder="search" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 150 }} />
        {tab === 'features' && (
          <>
            <select value={plat} onChange={(e) => setPlat(e.target.value)}>
              <option value="">all platforms</option>
              {plats.map((x) => (
                <option key={x}>{x}</option>
              ))}
            </select>
            <select value={status} onChange={(e) => setStatus(e.target.value as any)}>
              <option value="">any status</option>
              {STATUS_ORDER.map((s) => (
                <option key={s} value={s}>
                  {s} ({counts[s] ?? 0})
                </option>
              ))}
            </select>
            <span className="dim mono">
              {list.length}/{FEATURES.length}
            </span>
          </>
        )}
      </Tools>
      <div className="grow scroll">
        {tab === 'features' ? (
          <table className="t">
            <thead>
              <tr>
                <th>Feature</th>
                <th style={{ textAlign: 'left' }}>Category</th>
                <th style={{ textAlign: 'left' }}>Reference platforms</th>
                <th style={{ textAlign: 'left' }}>Status</th>
                <th style={{ textAlign: 'left' }}>Where / how</th>
                <th style={{ textAlign: 'left' }}>Limitations</th>
              </tr>
            </thead>
            <tbody>
              {list.map((f) => (
                <tr key={f.id} title={f.desc}>
                  <td style={{ color: 'var(--tx)', whiteSpace: 'normal', minWidth: 160 }}>{f.name}</td>
                  <td style={{ textAlign: 'left' }} className="dim">
                    {f.category}
                  </td>
                  <td style={{ textAlign: 'left' }} className="dim">
                    {f.platforms.join(', ')}
                  </td>
                  <td style={{ textAlign: 'left' }} className={f.status === 'Tested' || f.status === 'Verified' ? 'buy-t' : f.status === 'Implemented' ? 'acc-t' : f.status.startsWith('Blocked') ? 'sell-t' : 'warn-t'}>
                    {f.status}
                  </td>
                  <td style={{ textAlign: 'left', whiteSpace: 'normal' }}>{f.where}</td>
                  <td style={{ textAlign: 'left', whiteSpace: 'normal' }} className="dim">
                    {f.limits ?? ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="t">
            <thead>
              <tr>
                <th>Command</th>
                <th style={{ textAlign: 'left' }}>Opens</th>
                <th style={{ textAlign: 'left' }}>Description</th>
              </tr>
            </thead>
            <tbody>
              {COMMANDS.filter((c) => !q || (c.key + c.title + c.desc).toLowerCase().includes(q.toLowerCase())).map((c) => (
                <tr key={c.key}>
                  <td className="acc-t">{c.key}</td>
                  <td style={{ textAlign: 'left' }}>{c.title}</td>
                  <td style={{ textAlign: 'left', whiteSpace: 'normal' }} className="dim">
                    {c.desc}
                  </td>
                </tr>
              ))}
              {[
                ['Ctrl+K / F1', 'Command palette', 'Search commands, panels, instruments and workspaces'],
                ['<SYMBOL> <FN>', 'e.g. "ETHUSDT FP"', 'Command line: instrument followed by a function opens it on that symbol'],
                ['Esc', 'Close palette/menus', ''],
                ['Alt+1…9', 'Switch workspace', ''],
                ['Double-click chart', 'Follow live / auto-scale', ''],
                ['Wheel / Shift+wheel', 'Zoom time / price', 'On the price axis: zoom price'],
                ['Drag tab onto panel edge', 'Dock / split', 'Drop in the centre to add as a tab'],
                ['Colour square on tab', 'Link group', 'Cycle link group; linked panels share symbol & crosshair'],
              ].map(([k, t, d]) => (
                <tr key={k}>
                  <td className="acc-t">{k}</td>
                  <td style={{ textAlign: 'left' }}>{t}</td>
                  <td style={{ textAlign: 'left' }} className="dim">
                    {d}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

void useRef;
void useAsync;
