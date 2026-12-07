import { describe, expect, it } from 'vitest'
import { layoutLanes, type LaneLayout } from '../src/core/lanes'

interface Node {
  sha: string
  parents: string[]
}

const node = (sha: string, parents: string[] = []): Node => ({ sha, parents })

function layout(nodes: Node[], order: string[]): LaneLayout {
  return layoutLanes({ commits: nodes, order })
}

const laneOf = (result: LaneLayout, sha: string): number | undefined =>
  result.rows.find((row) => row.sha === sha)?.lane

const edge = (result: LaneLayout, from: string, to: string) => {
  const found = result.edges.filter((candidate) => candidate.from === from && candidate.to === to)
  return found.length === 1 ? found[0] : found
}

describe('lane layout', () => {
  it('keeps a single lane for a linear history', () => {
    const result = layout([node('A'), node('B', ['A']), node('C', ['B'])], ['C', 'B', 'A'])

    expect(result.rows).toEqual([
      { sha: 'C', lane: 0 },
      { sha: 'B', lane: 0 },
      { sha: 'A', lane: 0 },
    ])
    expect(result.edges).toEqual([
      { from: 'C', to: 'B', fromLane: 0, toLane: 0, kind: 'parent' },
      { from: 'B', to: 'A', fromLane: 0, toLane: 0, kind: 'parent' },
    ])
    expect(result.laneCount).toBe(1)
  })

  it('opens a second lane for a fork and merges back at the shared parent', () => {
    const result = layout(
      [node('R'), node('A1', ['R']), node('B1', ['R']), node('A2', ['A1']), node('B2', ['B1'])],
      ['A2', 'A1', 'B2', 'B1', 'R'],
    )

    expect(result.rows).toEqual([
      { sha: 'A2', lane: 0 },
      { sha: 'A1', lane: 0 },
      { sha: 'B2', lane: 1 },
      { sha: 'B1', lane: 1 },
      { sha: 'R', lane: 0 },
    ])
    expect(edge(result, 'A1', 'R')).toEqual({ from: 'A1', to: 'R', fromLane: 0, toLane: 0, kind: 'parent' })
    expect(edge(result, 'B1', 'R')).toEqual({ from: 'B1', to: 'R', fromLane: 1, toLane: 0, kind: 'parent' })
    expect(result.laneCount).toBe(2)
  })

  it('draws a diamond: the merge branches right and its side line rejoins the parent lane', () => {
    const result = layout(
      [node('A'), node('B', ['A']), node('D', ['B']), node('E', ['D']), node('C', ['B']), node('M', ['C', 'E'])],
      ['M', 'C', 'E', 'D', 'B', 'A'],
    )

    expect(result.rows).toEqual([
      { sha: 'M', lane: 0 },
      { sha: 'C', lane: 0 },
      { sha: 'E', lane: 1 },
      { sha: 'D', lane: 1 },
      { sha: 'B', lane: 0 },
      { sha: 'A', lane: 0 },
    ])
    expect(edge(result, 'M', 'C')).toEqual({ from: 'M', to: 'C', fromLane: 0, toLane: 0, kind: 'parent' })
    expect(edge(result, 'M', 'E')).toEqual({ from: 'M', to: 'E', fromLane: 0, toLane: 1, kind: 'merge' })
    expect(edge(result, 'D', 'B')).toEqual({ from: 'D', to: 'B', fromLane: 1, toLane: 0, kind: 'parent' })
    expect(result.edges).toHaveLength(6)
    expect(result.laneCount).toBe(2)
  })

  it('handles crisscross merges without duplicating a lane', () => {
    const result = layout(
      [
        node('R'),
        node('A1', ['R']),
        node('B1', ['R']),
        node('M1', ['A1', 'B1']),
        node('M2', ['B1', 'A1']),
      ],
      ['M1', 'M2', 'A1', 'B1', 'R'],
    )

    expect(result.rows).toEqual([
      { sha: 'M1', lane: 0 },
      { sha: 'M2', lane: 2 },
      { sha: 'A1', lane: 0 },
      { sha: 'B1', lane: 1 },
      { sha: 'R', lane: 0 },
    ])
    expect(edge(result, 'M1', 'B1')).toEqual({ from: 'M1', to: 'B1', fromLane: 0, toLane: 1, kind: 'merge' })
    expect(edge(result, 'M2', 'B1')).toEqual({ from: 'M2', to: 'B1', fromLane: 2, toLane: 1, kind: 'parent' })
    expect(edge(result, 'M2', 'A1')).toEqual({ from: 'M2', to: 'A1', fromLane: 2, toLane: 0, kind: 'merge' })
    expect(edge(result, 'B1', 'R')).toEqual({ from: 'B1', to: 'R', fromLane: 1, toLane: 0, kind: 'parent' })
    expect(result.laneCount).toBe(3)
  })

  it('gives an unrelated root its own lane while the main line is still open', () => {
    const result = layout(
      [node('A'), node('C1', ['A']), node('B1', ['A']), node('C2', ['C1']), node('B2', ['B1']), node('O')],
      ['C2', 'C1', 'B2', 'B1', 'O', 'A'],
    )

    expect(laneOf(result, 'O')).toBe(1)
    expect(laneOf(result, 'A')).toBe(0)
    expect(edge(result, 'O', 'A')).toEqual([])
    expect(result.laneCount).toBe(2)
  })

  it('lays out a single commit in the first lane with no edges', () => {
    const result = layout([node('A')], ['A'])

    expect(result).toEqual({ rows: [{ sha: 'A', lane: 0 }], edges: [], laneCount: 1 })
  })

  it('drops parents that are outside the filtered order', () => {
    const result = layout([node('C', ['B']), node('B', ['A'])], ['C'])

    expect(result.rows).toEqual([{ sha: 'C', lane: 0 }])
    expect(result.edges).toEqual([])
    expect(result.laneCount).toBe(1)
  })

  it('ignores order entries without a commit record', () => {
    const result = layout([node('A')], ['missing', 'A'])

    expect(result.rows).toEqual([{ sha: 'A', lane: 0 }])
    expect(result.edges).toEqual([])
  })
})
