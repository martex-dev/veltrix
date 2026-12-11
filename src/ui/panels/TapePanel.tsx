import { isAggregate } from '../../data/instruments';
import { Play, Pause } from 'lucide-react';
import { useRef, useState } from 'react';
import type { PanelProps } from './registry';
import { useSession, useSetting, useVersion } from '../hooks';
import { fmtPrice, fmtTime, fmtUsd } from '../../core/format';
import { Badge, Check, Num, Seg, SymbolPicker, Tools } from '../components/common';
import { C } from '../canvas/draw';
import { setPanelSymbol, useSymbol } from '../../workspace/store';
import { summaryTape, type Print } from '../../engines/tape';
import { AT_LABEL, printAt } from '../../engines/quotes';

const AT_SHORT = { above: '> ask', ask: 'ask', mid: 'mid', bid: 'bid', below: '< bid', unknown: '' } as const;

export default function TapePanel({ p, update }: PanelProps) {
  const symbol = useSymbol(p);
  const { s, err } = useSession(symbol);
  const st = p.settings;
  const [recon, setRecon] = useSetting(st, update, 'recon', true);
  const [minSz, setMinSz] = useSetting(st, update, 'minSz', 0);
  const [maxSz, setMaxSz] = useSetting(st, update, 'maxSz', 0);
  const [side, setSide] = useSetting<'all' | 'buy' | 'sell'>(st, update, 'side', 'all');
  const [block, setBlock] = useSetting(st, update, 'block', 0); // 0 = auto (99th pct)
  const [notional, setNotional] = useSetting(st, update, 'notional', false);
  const [view, setView] = useSetting<'tape' | 'summary'>(st, update, 'view', 'tape');
  const [atCol, setAtCol] = useSetting(st, update, 'at', true);
  const [outside, setOutside] = useSetting(st, update, 'outside', false);
  const [paused, setPaused] = useState(false);
  const frozen = useRef<Print[] | null>(null);
  useVersion(() => (paused ? -1 : s?.version ?? 0), 150);
  if (!s) return <div className="empty">{err || 'Connecting…'}</div>;
  const tick = s.inst.tickSize;
  const multi = isAggregate(s.id);
  let src: Print[];
  if (recon || multi) src = s.tape.prints;
  else {
    src = [];
    const n = Math.min(4000, s.store.length);
    for (let k = s.store.length - n; k < s.store.length; k++) {
      const t = s.store.get(k);
      src.push({ ...t, fills: 1, pLo: t.price, pHi: t.price, levels: 1, notional: t.price * t.size });
    }
  }
  if (paused) src = frozen.current ?? src;
  else frozen.current = null;
  /** against the quote that stood before the order */
  const where = (r: Print) => (multi ? 'unknown' : printAt(s.quotes.before(r.ts), r.side === 'buy' ? 1 : -1, r.pLo, r.pHi, tick));
  const blockTh = block > 0 ? block : s.tape.sizePercentile(0.99);
  const rows: Print[] = [];
  for (let i = src.length - 1; i >= 0 && rows.length < 400; i--) {
    const r = src[i];
    if (minSz && r.size < minSz) continue;
    if (maxSz && r.size > maxSz) continue;
    if (side !== 'all' && r.side !== side) continue;
    if (outside) {
      const at = where(r);
      if (at !== 'above' && at !== 'below') continue;
    }
    rows.push(r);
  }
  const pace = s.tape.pace(s.now(), 10_000, 10 * 60_000);
  return (
    <>
      <Tools>
        <SymbolPicker value={symbol} onChange={(id) => setPanelSymbol(p, id)} />
        <Badge kind={recon ? 'reconstructed' : s.kind === 'replay' ? 'replay' : 'live'} title={recon ? 'Prints merged by identical timestamp & aggressor (one taker order)' : 'Raw exchange prints'} />
        <Seg value={view} options={['tape', 'summary']} onChange={setView} labels={{ tape: 'Tape', summary: 'Summary' }} />
        <Check v={recon} set={setRecon} label="Reconstruct" title="Merge fills of one taker order (same ms & side) — Jigsaw Reconstructed Tape" />
        <Seg value={side} options={['all', 'buy', 'sell']} onChange={setSide} />
        <label title="Size filter">
          size <Num value={minSz} step={0.01} min={0} w={52} onChange={setMinSz} />–<Num value={maxSz} step={0.01} min={0} w={52} onChange={setMaxSz} />
        </label>
        <label title="Block-trade highlight (0 = auto 99th percentile)">
          block <Num value={block} step={0.1} min={0} w={52} onChange={setBlock} />
        </label>
        <Check v={notional} set={setNotional} label="$" title="Show notional" />
        {!multi && (
          <>
            <Check v={atCol} set={setAtCol} label="Quote" title={`Where each order filled against the best bid and ask before it. Bright rows: above the ask or below the bid. Quotes: ${s.quotes.source === 'ticker' ? 'every change, pushed by the exchange' : 'top of the order book after each update'}`} />
            <Check v={outside} set={setOutside} label="Outside only" title="Only orders that filled above the ask or below the bid" />
          </>
        )}
        <span className="grow" />
        <span className="mono dim" title="Pace of tape: trades/sec last 10s vs 10-minute distribution">
          {pace.rate.toFixed(1)}/s <span className={pace.pct > 0.8 ? 'warn-t' : ''}>p{Math.round(pace.pct * 100)}</span>
        </span>
        <span className={'mono ' + (pace.balance >= 0 ? 'buy-t' : 'sell-t')} title="Market balance (buy−sell)/(buy+sell) volume last 10s">
          {(pace.balance * 100).toFixed(0)}%
        </span>
        <button className={paused ? 'on' : ''} aria-label={paused ? 'Resume the tape' : 'Pause the tape'} title={paused ? 'Resume' : 'Pause'} onClick={() => ((frozen.current = src.slice()), setPaused(!paused))}>
          {paused ? <Play /> : <Pause />}
        </button>
      </Tools>
      {view === 'summary' ? (
        <SummaryView s={s} tick={tick} />
      ) : (
      <div className="grow scroll" onMouseEnter={() => undefined}>
        <table className="t">
          <thead>
            <tr>
              <th>Time</th>
              <th>Price</th>
              <th>Size</th>
              {notional && <th>Notional</th>}
              <th>Side</th>
              {atCol && !multi && <th title="Against the best bid and ask before the order">At</th>}
              {multi && <th>Venue</th>}
              {recon && <th title="fills merged">Fills</th>}
              {recon && <th title="price levels swept">Lvls</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const big = r.size >= blockTh;
              const at = atCol && !multi ? where(r) : 'unknown';
              const out = at === 'above' || at === 'below';
              const col = at === 'above' ? C.hot.buy : at === 'below' ? C.hot.sell : at === 'mid' ? 'var(--tx2)' : r.side === 'buy' ? 'var(--buy)' : 'var(--sell)';
              const bg = at === 'above' ? C.hot.buyA(big ? 0.3 : 0.16) : at === 'below' ? C.hot.sellA(big ? 0.34 : 0.18) : big ? (r.side === 'buy' ? 'rgba(60,185,142,0.16)' : 'rgba(224,102,122,0.16)') : undefined;
              return (
                <tr key={i} style={{ background: bg, fontWeight: big || out ? 600 : 400, boxShadow: out ? `inset 3px 0 ${col}` : undefined }}>
                  <td className="dim">{fmtTime(r.ts, true)}</td>
                  <td style={{ color: col }}>{fmtPrice(r.price, recon && r.levels > 1 ? tick / 100 : tick)}</td>
                  <td style={{ color: col }}>{r.size < 1 ? r.size.toFixed(4) : r.size.toFixed(3)}</td>
                  {notional && <td>{fmtUsd(r.notional, 1)}</td>}
                  <td style={{ color: col }}>{r.side === 'buy' ? 'BUY' : 'SELL'}</td>
                  {atCol && !multi && (
                    <td style={{ color: out ? col : 'var(--tx3)' }} title={AT_LABEL[at]}>
                      {AT_SHORT[at]}
                    </td>
                  )}
                  {multi && <td className="dim">{r.venue}</td>}
                  {recon && <td className="dim">{r.fills > 1 ? r.fills : ''}</td>}
                  {recon && <td style={{ color: r.levels >= 3 ? 'var(--acc2)' : undefined }}>{r.levels > 1 ? r.levels : ''}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      )}
    </>
  );
}

function SummaryView({ s, tick }: { s: any; tick: number }) {
  const n = Math.min(6000, s.store.length);
  const tr: { ts: number; price: number; size: number; side: number }[] = [];
  for (let k = s.store.length - n; k < s.store.length; k++) {
    const i = s.store.idx(k);
    tr.push({ ts: s.store.ts[i], price: s.store.price[i], size: s.store.size[i], side: s.store.side[i] });
  }
  const rows = summaryTape(tr).slice(-300).reverse();
  return (
    <div className="grow scroll">
      <table className="t">
        <thead>
          <tr>
            <th>Time</th>
            <th>Price</th>
            <th title="buy-aggressor volume">Bought</th>
            <th title="sell-aggressor volume">Sold</th>
            <th>Δ</th>
            <th title={`cumulative delta over the last ${n.toLocaleString()} trades`}>Cum Δ</th>
            <th>Trades</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} style={{ borderLeft: `3px solid ${r.dir > 0 ? 'var(--buy)' : r.dir < 0 ? 'var(--sell)' : 'transparent'}` }}>
              <td className="dim">{fmtTime(r.ts, true)}</td>
              <td style={{ color: r.dir > 0 ? 'var(--buy)' : r.dir < 0 ? 'var(--sell)' : undefined }}>{fmtPrice(r.price, tick)}</td>
              <td className="buy-t">{r.bought ? r.bought.toFixed(3) : ''}</td>
              <td className="sell-t">{r.sold ? r.sold.toFixed(3) : ''}</td>
              <td className={r.delta >= 0 ? 'buy-t' : 'sell-t'}>{r.delta.toFixed(3)}</td>
              <td className={r.cumDelta >= 0 ? 'buy-t' : 'sell-t'}>{r.cumDelta.toFixed(2)}</td>
              <td className="dim">{r.trades}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
