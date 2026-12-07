import type { CommitsResponse } from '@raswar/shared'
import { useEffect, useMemo, useRef, useState } from 'react'
import { edgePath, geometry, LANE_COLOR } from './graphGeometry'

interface Props {
  model: CommitsResponse
  selected: string | null
  onSelect: (sha: string) => void
}

const MAX_LABEL = 70

function label(subject: string): string {
  return subject.length > MAX_LABEL ? `${subject.slice(0, MAX_LABEL - 1)}…` : subject
}

export function CommitGraph({ model, selected, onSelect }: Props) {
  const [zoom, setZoom] = useState(1)
  const viewport = useRef<HTMLDivElement>(null)
  const drag = useRef<{ startX: number; startY: number; left: number; top: number; moved: boolean } | null>(null)

  useEffect(() => {
    const element = viewport.current
    if (!element) return
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      const factor = Math.exp(-event.deltaY * 0.0015)
      setZoom((current) => Math.min(1.5, Math.max(0.5, Math.round(current * factor * 1000) / 1000)))
    }
    element.addEventListener('wheel', onWheel, { passive: false })
    return () => element.removeEventListener('wheel', onWheel)
  }, [])

  const geo = useMemo(() => geometry(model, zoom), [model, zoom])
  const indexBySha = useMemo(() => new Map(model.rows.map((row, index) => [row.sha, index])), [model.rows])

  useEffect(() => {
    const element = viewport.current
    if (!element || !selected) return
    const index = indexBySha.get(selected)
    if (index === undefined) return
    const y = geo.padY + index * geo.rowHeight
    const behavior = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
    element.scrollTo?.({ top: Math.max(0, y - element.clientHeight / 2), behavior })
  }, [selected, indexBySha, geo.padY, geo.rowHeight])

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if ((event.target as Element).closest('circle')) return
    const element = viewport.current
    if (!element) return
    drag.current = { startX: event.clientX, startY: event.clientY, left: element.scrollLeft, top: element.scrollTop, moved: false }
    element.setPointerCapture?.(event.pointerId)
  }

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const state = drag.current
    const element = viewport.current
    if (!state || !element) return
    const dx = event.clientX - state.startX
    const dy = event.clientY - state.startY
    if (Math.abs(dx) + Math.abs(dy) > 4) state.moved = true
    element.scrollLeft = state.left - dx
    element.scrollTop = state.top - dy
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const current = selected ? (indexBySha.get(selected) ?? -1) : -1
    let next: number | null = null
    if (event.key === 'ArrowDown') next = Math.min(model.rows.length - 1, current + 1)
    else if (event.key === 'ArrowUp') next = Math.max(0, current - 1)
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = model.rows.length - 1
    if (next === null) return
    event.preventDefault()
    const row = model.rows[next]
    if (row) onSelect(row.sha)
  }

  return (
    <div
      ref={viewport}
      className="graph-canvas relative h-full overflow-auto outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--accent)]"
      tabIndex={0}
      role="application"
      aria-label="Commit graph. Use arrow keys to move between commits."
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => {
        drag.current = null
      }}
      onPointerCancel={() => {
        drag.current = null
      }}
    >
      {model.rows.length === 0 ? (
        <p className="p-8 text-sm text-[var(--muted)]">This repository has no commits yet.</p>
      ) : (
        <div className="relative" style={{ width: geo.width, height: geo.height }}>
          {model.truncated && (
            <p className="sticky left-0 top-0 z-10 inline-block bg-[var(--surface-2)] px-3 py-1.5 text-[11px] text-[var(--muted)]">
              Showing the newest {model.shown} of {model.total} commits
            </p>
          )}
          <svg width={geo.width} height={geo.height} className="absolute inset-0">
            {model.edges.map((edge) => {
              const from = indexBySha.get(edge.from)
              const to = indexBySha.get(edge.to)
              if (from === undefined || to === undefined) return null
              return (
                <path
                  key={`${edge.from}-${edge.to}`}
                  d={edgePath(edge, from, to, geo)}
                  fill="none"
                  stroke={LANE_COLOR(edge.toLane)}
                  strokeWidth={1.5}
                  strokeOpacity={0.75}
                />
              )
            })}
            {model.rows.map((row, index) => {
              const centerY = geo.padY + index * geo.rowHeight
              const centerX = geo.padX + row.lane * geo.laneWidth
              const radius = (row.isMerge ? 4.5 : 4) * zoom
              const isSelected = row.sha === selected
              return (
                <g key={row.sha}>
                  <title>{row.subject}</title>
                  {isSelected && (
                    <rect
                      x={0}
                      y={centerY - geo.rowHeight / 2}
                      width={geo.width}
                      height={geo.rowHeight}
                      fill="var(--surface-2)"
                    />
                  )}
                  {isSelected && <circle cx={centerX} cy={centerY} r={radius + 3} fill="none" stroke="var(--accent)" strokeWidth={1.5} />}
                  <circle
                    cx={centerX}
                    cy={centerY}
                    r={radius}
                    fill={row.isMerge ? 'var(--bg)' : LANE_COLOR(row.lane)}
                    stroke={LANE_COLOR(row.lane)}
                    strokeWidth={row.isMerge ? 2 : 0}
                    role="button"
                    tabIndex={-1}
                    aria-label={`${row.subject} by ${row.author}`}
                    onClick={() => {
                      if (drag.current?.moved) return
                      onSelect(row.sha)
                    }}
                    className="cursor-pointer"
                  />
                  <text
                    x={geo.labelX}
                    y={centerY}
                    dominantBaseline="middle"
                    fill={isSelected ? 'var(--fg)' : 'var(--muted)'}
                    fontSize={13 * zoom}
                  >
                    {label(row.subject)}
                  </text>
                </g>
              )
            })}
          </svg>
        </div>
      )}
    </div>
  )
}
