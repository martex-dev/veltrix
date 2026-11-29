/**
 * MBOL — Tradermap Pro-style lens on market-by-order data (Coinbase level-3 snapshots):
 * filter resting orders by size and by how long they have rested, then view per price the
 * order count, size, average order size and cancelled size — or the distribution of orders by size.
 */
import { useEffect } from 'react';
import type { PanelProps } from './registry';
import { useSession, useSetting, useVersion } from '../hooks';
import { mboLens, sizeDistribution, type MboOrder } from '../../engines/mboLens';
import { fmtPrice, fmtSize } from '../../core/format';
import { Badge, Num, Seg, SymbolPicker } from '../components/common';
import { setPanelSymbol, useSymbol } from '../../workspace/store';
import { venueOf } from '../../data/instruments';

type CbFeed = { orders: Map<string, MboOrder>; cancels: { ts: number; side: 1 | -1; price: number; size: number }[]; lastL3: number; setMbo: (on: boolean, ms?: number) => void };

export default function MboLensPanel({ p, update }: PanelProps) {
  const symbol = useSymbol(p);
  const { s, err } = useSession(symbol);
  const st = p.settings;
  const [mode, setMode] = useSetting<'ladder' | 'dist'>(st, update, 'mode', 'ladder');
  const [rows, setRows] = useSetting(st, update, 'rows', 25);
  const [group, setGroup] = useSetting(st, update, 'group', 10);
  const [minSize, setMinSize] = useSetting(st, update, 'minSize', 0);
  const [maxSize, setMaxSize] = useSetting(st, update, 'maxSize', 0);
  const [minAge, setMinAge] = useSetting(st, update, 'minAge', 0);
  const [cancelWin, setCancelWin] = useSetting(st, update, 'cancelWin', 120);
  useVersion(() => ((s?.feed as unknown as CbFeed | null)?.lastL3 ?? 0) + Math.floor(Date.now() / 2000), 1000);
  const cb = venueOf(symbol) === 'COINBASE';
  const feed = (cb ? s?.feed : null) as unknown as CbFeed | null;
  useEffect(() => {
    // level-3 snapshots are polled only while someone needs them (also switchable from the DOM's MBO toggle)
    if (feed && !feed.lastL3) feed.setMbo(true, 20_000);
  }, [feed]);

  const tick = s?.inst.tickSize ?? 0.01;
  const mid = s?.book.ready ? s.book.mid() : NaN;
  const now = Date.now();
  const span = rows * group * tick;
  const lens = feed && isFinite(mid) ? mboLens(feed.orders.values(), { tick, group, lo: mid - span, hi: mid + span, minSize, maxSize, minAgeMs: minAge * 1000, now, cancels: feed.cancels, cancelWindowMs: cancelWin * 1000 }) : [];
  const prices = [...new Set(lens.map((r) => r.price))].sort((a, b) => b - a);
  const at = (side: 1 | -1, price: number) => lens.find((r) => r.side === side && r.price === price);
  const maxSz = Math.max(1e-12, ...lens.map((r) => r.size));
  const dist = feed && mode === 'dist' ? sizeDistribution(feed.orders.values(), 3) : [];
  const maxN = Math.max(1, ...dist.map((d) => Math.max(d.bids, d.asks)));
  const bar = (v: number, max: number, col: string, right = false) => (
    <div style={{ position: 'relative', height: 12 }}>
      <div style={{ position: 'absolute', [right ? 'right' : 'left']: 0, top: 1, height: 10, width: `${Math.min(100, (v / max) * 100)}%`, background: col, opacity: 0.45 }} />
      <span style={{ position: 'relative' }}>{v ? fmtSize(v, 2) : ''}</span>
    </div>
  );

  return (
    <>
      <div className="ptools">
        <SymbolPicker value={symbol} onChange={(id) => setPanelSymbol(p, id)} />
        <Badge kind="live" />
        <Seg value={mode} options={['ladder', 'dist']} onChange={setMode} labels={{ ladder: 'Per price', dist: 'Size distribution' }} label="View" />
        {mode === 'ladder' && (
          <>
            <label title="rows each side of the mid">
              rows <Num value={rows} min={5} max={200} w={44} onChange={setRows} />
            </label>
            <label title="ticks per row">
              ×tick <Num value={group} min={1} max={10000} w={50} onChange={setGroup} />
            </label>
          </>
        )}
        <label title="Order size filter: keep orders with remaining size ≥ (0 = no lower bound)">
          size ≥ <Num value={minSize} step={0.01} min={0} w={54} onChange={setMinSize} />
        </label>
        <label title="… and ≤ (0 = no upper bound)">
          ≤ <Num value={maxSize} step={0.1} min={0} w={54} onChange={setMaxSize} />
        </label>
        <label title="Order duration filter: keep orders resting at least this long (first seen in a snapshot)">
          age ≥ <Num value={minAge} min={0} max={86400} w={50} onChange={setMinAge} />s
        </label>
        <label title="Cancelled book: orders that vanished unfilled between snapshots stay this long">
          cxl <Num value={cancelWin} min={10} max={3600} w={50} onChange={setCancelWin} />s
        </label>
        <span className="dim">{feed ? `${feed.orders.size.toLocaleString()} orders · snapshot ${feed.lastL3 ? Math.round((now - feed.lastL3) / 1000) + 's ago' : 'loading…'}` : ''}</span>
      </div>
      {!cb ? (
        <div className="empty">Market-by-order data is public only on Coinbase — pick a COINBASE: instrument. (Binance/Bybit/OKX publish aggregated price levels only.)</div>
      ) : err ? (
        <div className="empty err">{err}</div>
      ) : mode === 'dist' ? (
        <div className="grow scroll">
          <table className="t">
            <caption style={{ textAlign: 'left', fontSize: 10.5, color: 'var(--tx3)', padding: '2px 4px' }}>Distribution of resting orders by size (log bins), bids and asks</caption>
            <thead>
              <tr>
                <th scope="col">Order size</th>
                <th scope="col">Bid orders</th>
                <th scope="col">Ask orders</th>
              </tr>
            </thead>
            <tbody>
              {dist.map((d) => (
                <tr key={d.lo}>
                  <th scope="row">
                    {fmtSize(d.lo, 4)} – {fmtSize(d.hi, 4)}
                  </th>
                  <td style={{ width: '40%' }}>{bar(d.bids, maxN, 'var(--buy)', true)}</td>
                  <td style={{ width: '40%' }}>{bar(d.asks, maxN, 'var(--sell)')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="grow scroll">
          <table className="t">
            <caption style={{ textAlign: 'left', fontSize: 10.5, color: 'var(--tx3)', padding: '2px 4px' }}>
              Resting orders per price after filters (level-3 snapshot every 20 s; cancellations only known at snapshot resolution)
            </caption>
            <thead>
              <tr>
                {['Bid cxl', 'Bid avg', 'Bid #', 'Bid size', 'Price', 'Ask size', 'Ask #', 'Ask avg', 'Ask cxl'].map((h) => (
                  <th key={h} scope="col">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {prices.map((px) => {
                const b = at(1, px),
                  a = at(-1, px);
                return (
                  <tr key={px}>
                    <td className="neg">{b?.cancelled ? fmtSize(b.cancelled, 2) : ''}</td>
                    <td>{b?.orders ? fmtSize(b.avg, 3) : ''}</td>
                    <td>{b?.orders || ''}</td>
                    <td style={{ width: '18%' }}>{b?.size ? bar(b.size, maxSz, 'var(--buy)', true) : ''}</td>
                    <th scope="row">{fmtPrice(px, tick)}</th>
                    <td style={{ width: '18%' }}>{a?.size ? bar(a.size, maxSz, 'var(--sell)') : ''}</td>
                    <td>{a?.orders || ''}</td>
                    <td>{a?.orders ? fmtSize(a.avg, 3) : ''}</td>
                    <td className="neg">{a?.cancelled ? fmtSize(a.cancelled, 2) : ''}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!prices.length && <div className="empty">Waiting for the first level-3 snapshot (≈6 MB for BTC-USD)…</div>}
        </div>
      )}
    </>
  );
}
