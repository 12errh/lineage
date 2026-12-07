type NodeLike = { id: string };
type EdgeLike = { from: string; to: string };

export interface Placed { id: string; layer: number; order: number }

/** Layered layout: break cycles (DFS back-edges), longest-path layering, barycenter ordering. */
export function layoutModules(mods: readonly NodeLike[], edges: readonly EdgeLike[]): { nodes: Placed[]; back: Set<string>; layers: number } {
  const ids = mods.map((m) => m.id);
  const out: Record<string, string[]> = Object.fromEntries(ids.map((i) => [i, []]));
  edges.forEach((e) => out[e.from]?.push(e.to));
  const state: Record<string, 0 | 1 | 2> = {};
  const back = new Set<string>();
  const visit = (n: string) => {
    state[n] = 1;
    out[n].forEach((t) => {
      if (state[t] === 1) back.add(`${n}>${t}`);
      else if (!state[t]) visit(t);
    });
    state[n] = 2;
  };
  const indeg: Record<string, number> = Object.fromEntries(ids.map((i) => [i, 0]));
  edges.forEach((e) => { if (indeg[e.to] !== undefined) indeg[e.to] += 1; });
  [...ids.filter((i) => indeg[i] === 0), ...ids].forEach((i) => !state[i] && visit(i));

  const dag = edges.filter((e) => !back.has(`${e.from}>${e.to}`));
  const layer: Record<string, number> = Object.fromEntries(ids.map((i) => [i, 0]));
  for (let k = 0; k < ids.length; k++) dag.forEach((e) => { if (layer[e.to] !== undefined) layer[e.to] = Math.max(layer[e.to], (layer[e.from] ?? 0) + 1); });
  const layers = Math.max(1, ...Object.values(layer)) + 1;

  const order: Record<string, number> = {};
  for (let l = 0; l < layers; l++) {
    const inLayer = ids.filter((i) => layer[i] === l);
    inLayer.sort((x, y) => {
      const bc = (n: string) => {
        const ps = dag.filter((e) => e.to === n).map((e) => order[e.from]).filter((v) => v !== undefined);
        return ps.length ? ps.reduce((s, v) => s + v, 0) / ps.length : 0;
      };
      return bc(x) - bc(y);
    });
    inLayer.forEach((n, i) => (order[n] = i));
  }
  return { nodes: ids.map((id) => ({ id, layer: layer[id], order: order[id] })), back, layers };
}

export const dependsOn = <E extends EdgeLike>(edges: readonly E[], id: string): E[] => edges.filter((e) => e.from === id);
export const dependedOnBy = <E extends EdgeLike>(edges: readonly E[], id: string): E[] => edges.filter((e) => e.to === id);

/** Transitive reverse closure — cycle-safe, deduped, ranked by distance then by fan-in. */
export function blastRadius(edges: readonly EdgeLike[], id: string): { id: string; depth: number; via: string }[] {
  const seen = new Map<string, { depth: number; via: string }>();
  let frontier = [id];
  let depth = 0;
  while (frontier.length) {
    depth++;
    const next: string[] = [];
    frontier.forEach((n) => {
      dependedOnBy(edges, n).forEach((e) => {
        if (e.from === id || seen.has(e.from)) return;
        seen.set(e.from, { depth, via: n });
        next.push(e.from);
      });
    });
    frontier = next;
  }
  return [...seen.entries()]
    .map(([k, v]) => ({ id: k, ...v }))
    .sort((a, b) => a.depth - b.depth || dependedOnBy(edges, b.id).length - dependedOnBy(edges, a.id).length);
}

export const isCycleEdge = (edges: readonly EdgeLike[], e: EdgeLike) => {
  const q = [e.to];
  const seen = new Set<string>();
  while (q.length) {
    const n = q.pop()!;
    if (n === e.from) return true;
    if (seen.has(n)) continue;
    seen.add(n);
    dependsOn(edges, n).forEach((x) => q.push(x.to));
  }
  return false;
};

/** Deterministic learning path: entry points first, then by layer, then by fan-in. */
export function learningPath(mods: readonly NodeLike[], edges: readonly EdgeLike[]) {
  const { nodes } = layoutModules(mods, edges);
  return nodes
    .map((n) => ({ ...n, fanIn: dependedOnBy(edges, n.id).length, fanOut: dependsOn(edges, n.id).length }))
    .sort((a, b) => a.layer - b.layer || b.fanIn - a.fanIn || a.id.localeCompare(b.id));
}
