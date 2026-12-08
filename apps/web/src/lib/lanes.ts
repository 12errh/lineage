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
export interface GraphCommit {
  sha: string;
  parents: string[];
  /** Lane assigned by the server's authoritative layout. */
  lane: number;
}

export interface LaneLayout {
  rows: { sha: string; lane: number }[];
  edges: LaneEdge[];
  laneCount: number;
}

/**
 * Geometry only: the server owns lane assignment (Git's topology is computed
 * once, in core/lanes.ts). This turns row lanes into drawable edges and drops
 * parents hidden by a filter.
 */
export function deriveEdges(commits: GraphCommit[]): LaneLayout {
  const rowOf = new Map(commits.map((c, i) => [c.sha, i]));
  const edges: LaneEdge[] = [];
  commits.forEach((c, row) => {
    c.parents.forEach((p, i) => {
      const toRow = rowOf.get(p);
      if (toRow === undefined) return;
      const toLane = commits[toRow]!.lane;
      const kind: LaneEdge["kind"] = c.lane === toLane ? "straight" : i > 0 ? "diverge" : "converge";
      edges.push({ fromRow: row, toRow, fromLane: c.lane, toLane, kind, lane: kind === "diverge" ? toLane : c.lane });
    });
  });
  const laneCount = Math.max(1, ...commits.map((c) => c.lane + 1));
  return { rows: commits.map((c) => ({ sha: c.sha, lane: c.lane })), edges, laneCount };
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
