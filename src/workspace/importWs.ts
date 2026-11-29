/**
 * Workspace import: validate a workspace JSON file and give every panel and layout node a
 * fresh id, so an imported copy never shares panel ids (per-panel settings, pop-out windows,
 * drawing alerts) with the workspace it was exported from. Tab stacks that reference missing
 * panels are dropped; a file without a usable layout is rejected.
 */
import type { LayoutNode, LinkGroup, PanelState, Workspace } from './store';

export function normalizeWorkspace(raw: unknown, newId: (prefix: string) => string): Workspace {
  const w = raw as Partial<Workspace> | null;
  if (!w || typeof w !== 'object' || !w.root || typeof w.panels !== 'object' || !w.panels) throw new Error('not a Veltrix workspace file');
  const pidMap = new Map<string, string>();
  const panels: Record<string, PanelState> = {};
  for (const [k, p] of Object.entries(w.panels)) {
    if (!p || typeof p.type !== 'string') continue;
    const id = newId('p');
    pidMap.set(k, id);
    const link = [0, 1, 2, 3, 4].includes(p.link as number) ? (p.link as LinkGroup) : 0;
    panels[id] = { id, type: p.type, link, symbol: typeof p.symbol === 'string' ? p.symbol : '', settings: p.settings && typeof p.settings === 'object' ? p.settings : {} };
  }
  const walk = (n: any): LayoutNode | null => {
    if (!n || typeof n !== 'object') return null;
    if (n.kind === 'tabs') {
      const ps = (Array.isArray(n.panels) ? n.panels : []).map((x: string) => pidMap.get(x)).filter(Boolean) as string[];
      if (!ps.length) return null;
      return { kind: 'tabs', id: newId('t'), panels: ps, active: pidMap.get(n.active) ?? ps[0] };
    }
    if (n.kind === 'split' && Array.isArray(n.children)) {
      const kids: LayoutNode[] = [];
      const sizes: number[] = [];
      n.children.forEach((c: any, i: number) => {
        const m = walk(c);
        if (m) {
          kids.push(m);
          const sz = Array.isArray(n.sizes) ? Number(n.sizes[i]) : NaN;
          sizes.push(isFinite(sz) && sz > 0 ? sz : 1);
        }
      });
      if (!kids.length) return null;
      if (kids.length === 1) return kids[0];
      const tot = sizes.reduce((a, b) => a + b, 0);
      return { kind: 'split', id: newId('s'), dir: n.dir === 'col' ? 'col' : 'row', sizes: sizes.map((x) => x / tot), children: kids };
    }
    return null;
  };
  const root = walk(w.root);
  if (!root) throw new Error('the workspace has no panels');
  // keep only panels that the layout references
  const used = new Set<string>();
  const mark = (n: LayoutNode) => (n.kind === 'tabs' ? n.panels.forEach((p) => used.add(p)) : n.children.forEach(mark));
  mark(root);
  for (const k of Object.keys(panels)) if (!used.has(k)) delete panels[k];
  return { id: newId('w'), name: typeof w.name === 'string' && w.name.trim() ? w.name : 'Imported', root, panels };
}
