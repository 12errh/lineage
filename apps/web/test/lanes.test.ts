import { describe, expect, it } from 'vitest'
import { deriveEdges, edgePath, type GraphCommit } from '../src/lib/lanes'

const commit = (sha: string, parents: string[], lane: number): GraphCommit => ({ sha, parents, lane })

describe('server-provided lane geometry', () => {
  it('derives straight, merge and converge edges from row lanes', () => {
    const commits = [commit('M', ['A', 'B'], 0), commit('A', ['R'], 0), commit('B', ['R'], 1), commit('R', [], 0)]
    const result = deriveEdges(commits)

    expect(result.laneCount).toBe(2)
    expect(result.edges).toEqual([
      { fromRow: 0, toRow: 1, fromLane: 0, toLane: 0, kind: 'straight', lane: 0 },
      { fromRow: 0, toRow: 2, fromLane: 0, toLane: 1, kind: 'diverge', lane: 1 },
      { fromRow: 1, toRow: 3, fromLane: 0, toLane: 0, kind: 'straight', lane: 0 },
      { fromRow: 2, toRow: 3, fromLane: 1, toLane: 0, kind: 'converge', lane: 1 },
    ])
  })

  it('drops a parent outside the visible rows', () => {
    const result = deriveEdges([commit('A', ['missing'], 0)])
    expect(result.edges).toEqual([])
    expect(result.laneCount).toBe(1)
  })

  it('draws a merge edge with a curve, not a straight line', () => {
    const e = { fromRow: 0, toRow: 2, fromLane: 0, toLane: 1, kind: 'diverge' as const, lane: 1 }
    expect(edgePath(e, { rowH: 56, laneW: 16, x0: 22, y0: 28 })).toContain('C')
  })
})
