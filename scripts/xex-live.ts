/** live check of the perpetuals comparison: npx vite-node scripts/xex-live.ts [BASE] */
import './relayShim';
import { perpComparison } from '../src/data/crossex';
const base = process.argv[2] ?? 'BTC';
const r = await perpComparison(base);
for (const x of r.rows) console.log(x.exchange.padEnd(12), x.mark.toFixed(1), 'idx', x.index.toFixed(1), 'f', (x.funding * 100).toFixed(4) + '%/' + x.intervalH + 'h', 'oi$', (x.oiUsd / 1e9).toFixed(2) + 'B', 'vol$', (x.vol24hUsd / 1e9).toFixed(2) + 'B');
console.log('errors', r.errors);
process.exit(0);
