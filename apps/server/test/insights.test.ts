import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { InsightsResponse, ModuleEdge, ModuleInfo } from '@raswar/shared'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app'
import type { CommitFact, FileFact } from '../src/core/gitFacts'
import { findCoChanges, findHotspots, learningPath } from '../src/core/insights'
import { makeMultilangRepo } from './fixtures/makeRepo'

function file(path: string, additions: number, deletions: number): FileFact {
  return { path, additions, deletions, status: 'M' }
}

function commit(sha: string, files: FileFact[], options: { merge?: boolean; author?: string } = {}): CommitFact {
  const additions = files.reduce((sum, f) => sum + f.additions, 0)
  const deletions = files.reduce((sum, f) => sum + f.deletions, 0)
  return {
    sha,
    parents: options.merge ? ['p1', 'p2'] : ['p0'],
    isMerge: options.merge ?? false,
    author: { name: options.author ?? 'Ada', email: 'ada@example.com' },
    date: '2026-01-01T00:00:00Z',
    subject: `commit ${sha}`,
    body: '',
    files,
    stats: { files: files.length, additions, deletions },
  }
}

const COMMITS: CommitFact[] = [
  commit('c1', [file('src/a.ts', 10, 2), file('src/b.ts', 1, 1), file('package-lock.json', 100, 0)]),
  commit('c2', [file('src/a.ts', 3, 0), file('src/b.ts', 2, 0)]),
  commit('c3', [file('src/a.ts', 1, 1), file('src/b.ts', 1, 0)]),
  commit('c4', [file('src/c.ts', 4, 0), file('src/d.ts', 2, 0)]),
  commit('c5', [file('src/a.ts', 50, 50), file('src/b.ts', 50, 50)], { merge: true }),
]

function mod(id: string): ModuleInfo {
  return { id, label: id, path: `src/${id}`, files: [`src/${id}/index.ts`], loc: 10, kind: 'js' }
}

function edge(from: string, to: string): ModuleEdge {
  return { from, to, weight: 1, evidence: [{ file: `src/${from}/index.ts`, line: 1, spec: `../${to}` }] }
}

const MODULES = [mod('core'), mod('mid'), mod('leaf'), mod('orphan')]
const EDGES = [edge('mid', 'core'), edge('leaf', 'mid')]

describe('findHotspots', () => {
  it('ranks by churn, ignores merges and lockfiles, and keeps authors', () => {
    const hot = findHotspots(COMMITS)
    expect(hot.map((h) => h.path)).toEqual(['src/a.ts', 'src/b.ts', 'src/c.ts', 'src/d.ts'])
    expect(hot[0]).toMatchObject({ path: 'src/a.ts', commits: 3, churn: 17, additions: 14, deletions: 3, authors: ['Ada'] })
    expect(hot[0]?.sha).toBe('c1')
    expect(hot[0]?.date).toBe('2026-01-01T00:00:00Z')
  })
})

describe('findCoChanges', () => {
  it('keeps pairs edited together at least three times and reports confidence', () => {
    const pairs = findCoChanges(COMMITS)
    expect(pairs).toEqual([{ a: 'src/a.ts', b: 'src/b.ts', n: 3, ratio: 1, aEdits: 3, bEdits: 3, sha: 'c1' }])
  })

  it('excludes pairs below the co-edit threshold', () => {
    expect(findCoChanges(COMMITS.filter((c) => c.sha !== 'c3'))).toEqual([])
  })

  it('keeps commits that touch more than 200 files', () => {
    const wide = Array.from({ length: 201 }, (_, index) => file(`src/f${index}.ts`, 1, 0))
    const pairs = findCoChanges([commit('w1', wide), commit('w2', wide), commit('w3', wide)])
    expect(pairs.length).toBeGreaterThan(0)
  })
})

describe('learningPath', () => {
  it('puts entry points before their dependants and is deterministic', () => {
    const path = learningPath(MODULES, EDGES, COMMITS)
    expect(path.map((p) => p.id)).toEqual(['leaf', 'orphan', 'mid', 'core'])
    expect(path[0]).toMatchObject({ id: 'leaf', depth: 0, fanIn: 0 })
    expect(path.at(-1)).toMatchObject({ id: 'core', depth: 2, fanOut: 0 })
    expect(learningPath(MODULES, EDGES, COMMITS)).toEqual(path)
  })

  it('never places an imported module before its importer when the graph is acyclic', () => {
    const path = learningPath(MODULES, EDGES, COMMITS)
    const at = new Map(path.map((p, i) => [p.id, i]))
    for (const e of EDGES) expect(at.get(e.from)!).toBeLessThan(at.get(e.to)!)
  })
})

let base: string
let repoPath: string
let cacheDir: string

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'raswar-insights-'))
  repoPath = makeMultilangRepo(base)
})

afterAll(async () => {
  await rm(base, { recursive: true, force: true })
})

beforeEach(async () => {
  cacheDir = await mkdtemp(join(tmpdir(), 'raswar-insights-cache-'))
  process.env.CACHE_DIR = cacheDir
  process.env.ALLOW_LOCAL_REPOS = '1'
})

async function openRepo(app: Awaited<ReturnType<typeof buildApp>>): Promise<string> {
  const response = await app.inject({ method: 'POST', url: '/api/repos', payload: { url: `file://${repoPath}` } })
  const { repoId } = response.json() as { repoId: string }
  for (let attempt = 0; attempt < 400; attempt += 1) {
    const snapshot = await app.inject({ method: 'GET', url: `/api/repos/${repoId}` })
    const body = snapshot.json() as { status: string }
    if (body.status === 'ready') return repoId
    if (body.status === 'error') throw new Error(`repo failed: ${JSON.stringify(snapshot.json())}`)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error('repo never became ready')
}

describe('GET /api/repos/:id/insights', () => {
  it('returns hotspots, co-change pairs and a learning path for a real repository', async () => {
    const app = await buildApp()
    try {
      const repoId = await openRepo(app)
      const response = await app.inject({ method: 'GET', url: `/api/repos/${repoId}/insights` })
      expect(response.statusCode).toBe(200)
      const body = response.json() as InsightsResponse
      expect(body.repoId).toBe(repoId)
      expect(body.hotspots.length).toBeGreaterThan(0)
      expect(Array.isArray(body.cochanges)).toBe(true)
      expect(body.learningPath.length).toBeGreaterThan(0)
    } finally {
      await app.close()
    }
  })
})
