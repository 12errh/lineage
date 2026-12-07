// Pure lane layout. Assertions elsewhere would be on lane index + edge endpoints, never pixels.
import type { Commit } from "./data";

export interface LaneEdge {
  fromRow: number;
  toRow: number;
  fromLane: number;
  toLane: number;
  /** "straight" | branch-off (curve lands at the parent) | merge-in (curve leaves the child) */
  kind: "straight" | "converge" | "diverge";
  lane: number; // colour lane
}
export interface LaneLayout {
  rows: { sha: string; lane: number }[];
  edges: LaneEdge[];
  laneCount: number;
}

/** commits: newest-first. Parents that aren't in the set (filtered out) are ignored. */
export function layoutLanes(commits: Commit[]): LaneLayout {
  const rowOf = new Map(commits.map((c, i) => [c.sha, i]));
  const active: (string | null)[] = []; // lane -> sha it is waiting for
  const laneOf = new Map<string, number>();
  const rows: LaneLayout["rows"] = [];

  commits.forEach((c) => {
    let lane = active.indexOf(c.sha);
    if (lane === -1) {
      lane = active.indexOf(null);
      if (lane === -1) lane = active.length;
    }
    // any other lanes waiting on this commit converge here and free up
    active.forEach((s, i) => { if (s === c.sha && i !== lane) active[i] = null; });
    active[lane] = null;
    laneOf.set(c.sha, lane);
    rows.push({ sha: c.sha, lane });

    const ps = c.parents.filter((p) => rowOf.has(p));
    ps.forEach((p, i) => {
      const existing = active.indexOf(p);
      if (existing !== -1) {
        // Another branch already waits for this parent. Keep the trunk stable:
        // the parent moves to the lower lane and the higher lane is released.
        if (i === 0 && existing > lane) { active[lane] = p; active[existing] = null; }
        return;
      }
      if (i === 0) active[lane] = p;
      else {
        let l = active.indexOf(null);
        if (l === -1) l = active.length;
        active[l] = p;
      }
    });
  });

  const edges: LaneEdge[] = [];
  commits.forEach((c, row) => {
    const fromLane = laneOf.get(c.sha)!;
    c.parents.forEach((p, i) => {
      if (!rowOf.has(p)) return;
      const toLane = laneOf.get(p)!;
      const kind: LaneEdge["kind"] = fromLane === toLane ? "straight" : i > 0 ? "diverge" : "converge";
      edges.push({ fromRow: row, toRow: rowOf.get(p)!, fromLane, toLane, kind, lane: kind === "diverge" ? toLane : fromLane });
    });
  });
  const laneCount = Math.max(1, ...rows.map((r) => r.lane + 1));
  return { rows, edges, laneCount };
}

export const LANE_COLORS = ["#00818f", "#1656c6", "#c616bd", "#d6a600", "#0cb667", "#e03a4b", "#6daafb"];
export const laneColor = (lane: number) => LANE_COLORS[lane % LANE_COLORS.length];

/** SVG path for an edge. Curves are one row tall; straight runs fill the rest. */
export function edgePath(e: LaneEdge, o: { rowH: number; laneW: number; x0: number; y0: number }) {
  const x = (l: number) => o.x0 + l * o.laneW;
  const y = (r: number) => o.y0 + r * o.rowH;
  const [x1, y1, x2, y2] = [x(e.fromLane), y(e.fromRow), x(e.toLane), y(e.toRow)];
  const d = Math.min(o.rowH, y2 - y1);
  if (e.kind === "straight") return `M${x1} ${y1}V${y2}`;
  if (e.kind === "converge") return `M${x1} ${y1}V${y2 - d}C${x1} ${y2 - d * 0.35} ${x2} ${y2 - d * 0.65} ${x2} ${y2}`;
  return `M${x1} ${y1}C${x1} ${y1 + d * 0.65} ${x2} ${y1 + d * 0.35} ${x2} ${y1 + d}V${y2}`;
}
