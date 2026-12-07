import type { CommitsResponse, GraphEdge } from '@raswar/shared'

const LANE_COLOR = (lane: number): string => `var(--c${(lane % 6) + 1})`

export interface GraphGeometry {
  rowHeight: number
  laneWidth: number
  padX: number
  padY: number
  width: number
  height: number
  labelX: number
}

export function geometry(model: CommitsResponse, zoom: number): GraphGeometry {
  const rowHeight = 26 * zoom
  const laneWidth = 18 * zoom
  const padX = 20 * zoom
  const padY = 18 * zoom
  const labelX = padX + Math.max(1, model.laneCount) * laneWidth + 14 * zoom
  return {
    rowHeight,
    laneWidth,
    padX,
    padY,
    width: labelX + 620 * zoom,
    height: padY * 2 + Math.max(0, model.rows.length - 1) * rowHeight + 24 * zoom,
    labelX,
  }
}

export function edgePath(edge: GraphEdge, fromRow: number, toRow: number, geo: GraphGeometry): string {
  const x1 = geo.padX + edge.fromLane * geo.laneWidth
  const y1 = geo.padY + fromRow * geo.rowHeight
  const x2 = geo.padX + edge.toLane * geo.laneWidth
  const y2 = geo.padY + toRow * geo.rowHeight
  if (x1 === x2) return `M ${x1} ${y1} L ${x2} ${y2}`
  const bend = Math.max(6, (y2 - y1) / 2)
  return `M ${x1} ${y1} C ${x1} ${y1 + bend} ${x2} ${y2 - bend} ${x2} ${y2}`
}

export { LANE_COLOR }
