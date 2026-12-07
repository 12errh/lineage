export interface LaneNode {
  sha: string
  parents: string[]
}

export interface LaneRow {
  sha: string
  lane: number
}

export interface LaneEdge {
  from: string
  to: string
  fromLane: number
  toLane: number
  kind: 'parent' | 'merge'
}

export interface LaneLayout {
  rows: LaneRow[]
  edges: LaneEdge[]
  laneCount: number
}

/**
 * Assigns lanes to commits for a topologically ordered, newest-first history.
 * Pure: the renderer never computes geometry. Parents outside the given order
 * (filtered views) are dropped so a filtered graph compacts cleanly.
 */
export function layoutLanes(input: { commits: LaneNode[]; order: string[] }): LaneLayout {
  const bySha = new Map(input.commits.map((commit) => [commit.sha, commit]))
  const visible = new Set(input.order.filter((sha) => bySha.has(sha)))
  const lanes: (string | null)[] = []
  const expected = new Map<string, number>()
  const rows: LaneRow[] = []
  const edges: LaneEdge[] = []
  let highestLane = 0

  for (const sha of input.order) {
    const commit = bySha.get(sha)
    if (!commit) continue

    let lane = expected.get(sha)
    if (lane === undefined) {
      const free = lanes.indexOf(null)
      if (free === -1) {
        lane = lanes.length
        lanes.push(null)
      } else {
        lane = free
      }
    } else {
      expected.delete(sha)
    }
    lanes[lane] = null
    rows.push({ sha, lane })
    highestLane = Math.max(highestLane, lane)

    const parents = commit.parents.filter((parent) => visible.has(parent))
    for (const [index, parent] of parents.entries()) {
      const existing = expected.get(parent)
      if (existing !== undefined) {
        edges.push({ from: sha, to: parent, fromLane: lane, toLane: existing, kind: index === 0 ? 'parent' : 'merge' })
        continue
      }

      if (index === 0) {
        lanes[lane] = parent
        expected.set(parent, lane)
        edges.push({ from: sha, to: parent, fromLane: lane, toLane: lane, kind: 'parent' })
        continue
      }

      let target = lanes.indexOf(null)
      if (target === -1) {
        target = lanes.length
        lanes.push(null)
      }
      lanes[target] = parent
      expected.set(parent, target)
      highestLane = Math.max(highestLane, target)
      edges.push({ from: sha, to: parent, fromLane: lane, toLane: target, kind: 'merge' })
    }
  }

  return { rows, edges, laneCount: rows.length === 0 ? 0 : highestLane + 1 }
}
