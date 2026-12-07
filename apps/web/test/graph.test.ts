import { describe, expect, it } from 'vitest'
import { blastRadius } from '../src/lib/graph'

const edge = (from: string, to: string) => ({ from, to })

describe('blastRadius', () => {
  it('walks the reverse import closure transitively with depth and via', () => {
    const edges = [edge('ui', 'core'), edge('core', 'util'), edge('cli', 'core')]

    expect(blastRadius(edges, 'util')).toEqual([
      { id: 'core', depth: 1, via: 'util' },
      { id: 'ui', depth: 2, via: 'core' },
      { id: 'cli', depth: 2, via: 'core' },
    ])
  })

  it('dedupes diamond-shaped paths and keeps the shortest depth', () => {
    const edges = [edge('app', 'http'), edge('app', 'db'), edge('http', 'shared'), edge('db', 'shared')]

    const result = blastRadius(edges, 'shared')

    expect(result.map((b) => b.id).sort()).toEqual(['app', 'db', 'http'])
    expect(result.filter((b) => b.id === 'app')).toHaveLength(1)
    expect(result.find((b) => b.id === 'app')).toMatchObject({ depth: 2 })
  })

  it('terminates on dependency cycles and never lists the selected module', () => {
    const edges = [edge('a', 'b'), edge('b', 'c'), edge('c', 'b'), edge('c', 'a')]

    const result = blastRadius(edges, 'a')

    expect(result.map((b) => b.id)).toEqual(['c', 'b'])
    expect(result.every((b) => b.id !== 'a')).toBe(true)
  })

  it('ranks same-depth modules by how many modules depend on them', () => {
    const edges = [edge('a', 'target'), edge('b', 'target'), edge('c', 'target'), edge('d', 'a'), edge('e', 'a')]

    const result = blastRadius(edges, 'target')

    const depthOne = result.filter((b) => b.depth === 1).map((b) => b.id)
    expect(depthOne[0]).toBe('a')
  })

  it('returns an empty list for a module nothing imports and ignores self loops', () => {
    expect(blastRadius([edge('lib', 'util')], 'lib')).toEqual([])
    expect(blastRadius([edge('lib', 'lib')], 'lib')).toEqual([])
  })
})
