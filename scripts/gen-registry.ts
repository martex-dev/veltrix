// Generates FEATURE_REGISTRY.md and research/COMPETITIVE_FEATURE_MATRIX.md from src/registry/features.ts
// Run: npm run registry   (Node ≥ 23.6 strips TypeScript types natively)
import { writeFileSync } from 'node:fs';
import { FEATURES, STATUS_ORDER } from '../src/registry/features.ts';

const PLATS = ['Bookmap', 'Sierra Chart', 'Jigsaw', 'MotiveWave', 'DeepCharts', 'Bloomberg'];
const today = new Date().toISOString().slice(0, 10);
const esc = (s = '') => s.replace(/\|/g, '\\|');

const counts: Record<string, number> = {};
for (const f of FEATURES) counts[f.status] = (counts[f.status] ?? 0) + 1;
const summary = STATUS_ORDER.filter((s) => counts[s]).map((s) => `| ${s} | ${counts[s]} |`).join('\n');

const cats = [...new Set(FEATURES.map((f) => f.category))];
let reg = `# Feature Registry\n\n_Generated ${today} from \`src/registry/features.ts\` — do not edit by hand; run \`npm run registry\`._\n\n`;
reg += `Status semantics: **Verified** = exercised in the running app against live exchange data and covered by tests where applicable · **Tested** = engine covered by automated tests and wired into the UI · **Implemented** = works in the UI without a dedicated automated test · **Planned/Researched** = not built · **Blocked** = requires data that is not freely available.\n\n`;
reg += `| Status | Count |\n|---|---|\n${summary}\n| **Total** | **${FEATURES.length}** |\n\n`;
for (const c of cats) {
  reg += `## ${c}\n\n| ID | Feature | Status | Where | Data | Cx | Tests | Limitations |\n|---|---|---|---|---|---|---|---|\n`;
  for (const f of FEATURES.filter((x) => x.category === c)) reg += `| ${f.id} | ${esc(f.name)} | ${f.status} | ${esc(f.where)} | ${esc(f.data)} | ${f.complexity} | ${esc(f.tests ?? '')} | ${esc(f.limits ?? '')} |\n`;
  reg += '\n';
}
writeFileSync('FEATURE_REGISTRY.md', reg);

let mx = `# Competitive Feature Matrix\n\n_Generated ${today} from \`src/registry/features.ts\`._ ● = capability documented for that platform (see the per-platform research dossiers). Status is Veltrix's implementation state.\n\n`;
mx += `| Feature | ${PLATS.join(' | ')} | Veltrix status | Description / requirements | Data | Dependencies & limitations |\n|---|${PLATS.map(() => ':-:').join('|')}|---|---|---|---|\n`;
for (const f of FEATURES) mx += `| ${esc(f.name)} | ${PLATS.map((p) => (f.platforms.includes(p) ? '●' : '')).join(' | ')} | ${f.status} | ${esc(f.desc)} | ${esc(f.data)} | ${esc(f.limits ?? '')} |\n`;
const per = PLATS.map((p) => {
  const fs = FEATURES.filter((f) => f.platforms.includes(p));
  const done = fs.filter((f) => ['Verified', 'Tested', 'Implemented'].includes(f.status)).length;
  return `| ${p} | ${fs.length} | ${done} | ${fs.filter((f) => f.status.startsWith('Blocked')).length} |`;
});
mx += `\n## Coverage by reference platform (features tracked in the registry)\n\n| Platform | Tracked | Implemented+ | Blocked |\n|---|---|---|---|\n${per.join('\n')}\n\n_The registry tracks the capabilities identified so far; see RESEARCH_GAPS.md for areas not yet researched._\n`;
writeFileSync('research/COMPETITIVE_FEATURE_MATRIX.md', mx);
console.log(`wrote FEATURE_REGISTRY.md and COMPETITIVE_FEATURE_MATRIX.md (${FEATURES.length} features)`);
