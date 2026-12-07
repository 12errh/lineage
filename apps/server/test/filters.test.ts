import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CommitsResponse } from '@raswar/shared'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app'
import { buildFacts } from '../src/core/gitFacts'
import { layoutLanes } from '../src/core/lanes'
import { makeMergeRepo } from './fixtures/makeRepo'

let base: string
let repoPath: string

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'raswar-filters-'))
  repoPath = makeMergeRepo(base)
})

afterAll(async () => {
  await rm(base, { recursive: true, force: true })
})

beforeEach(async () => {
  process.env.CACHE_DIR = await mkdtemp(join(tmpdir(), 'raswar-filters-cache-'))
  process.env.ALLOW_LOCAL_REPOS = '1'
})

async function listen(): Promise<{ url: string; close: () => Promise<void> }> {
  const app = await buildApp()
  await app.listen({ host: '127.0.0.1', port: 0 })
  const address = app.server.address()
  if (!address || typeof address === 'string') throw new Error('no port')
  return { url: `http://127.0.0.1:${address.port}`, close: () => app.close() }
}

async function openRepo(url: string): Promise<string> {
  const response = await fetch(`${url}/api/repos`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: `file://${repoPath}` }),
  })
  const body = (await response.json()) as { repoId?: string }
  if (!body.repoId) throw new Error(`no repo id: ${JSON.stringify(body)}`)
  for (let attempt = 0; attempt < 400; attempt += 1) {
    const snapshot = (await (await fetch(`${url}/api/repos/${body.repoId}`)).json()) as { status: string }
    if (snapshot.status === 'ready') return body.repoId
    if (snapshot.status === 'error') throw new Error('repo failed')
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error('repo never became ready')
}

describe('GET /api/repos/:id/commits filters', () => {
  it('filters by message text and recomputes lanes on the filtered set', async () => {
    const server = await listen()
    try {
      const repoId = await openRepo(server.url)
      const response = await fetch(`${server.url}/api/repos/${repoId}/commits?q=feature`)
      expect(response.status).toBe(200)
      const body = (await response.json()) as CommitsResponse

      expect(body.rows.map((row) => row.subject).sort()).toEqual(['D: feature start', 'E: feature end'])
      expect(body.total).toBe(2)
      expect(body.shown).toBe(2)
      expect(body.truncated).toBe(false)

      const facts = await buildFacts({ dir: repoPath, url: `file://${repoPath}`, owner: 'local', name: 'merge-repo' }, { cache: false })
      const order = facts.order.filter((sha) => {
        const commit = facts.commits.find((candidate) => candidate.sha === sha)
        return commit?.subject.includes('feature') ?? false
      })
      const expected = layoutLanes({ commits: facts.commits, order })
      expect(body.rows.map((row) => ({ sha: row.sha, lane: row.lane }))).toEqual(expected.rows.map((row) => ({ sha: row.sha, lane: row.lane })))
      expect(body.laneCount).toBe(expected.laneCount)
    } finally {
      await server.close()
    }
  })

  it('filters by author, path and branch reachability', async () => {
    const server = await listen()
    try {
      const repoId = await openRepo(server.url)
      const get = async (query: string): Promise<CommitsResponse> =>
        (await (await fetch(`${server.url}/api/repos/${repoId}/commits?${query}`)).json()) as CommitsResponse

      const byAuthor = await get('author=raswar%20test')
      expect(byAuthor.total).toBe(7)

      const byPath = await get('path=d.txt')
      expect(byPath.rows.map((row) => row.subject).sort()).toEqual(['D: feature start', 'M: merge feat/x', 'O: orphan root'])

      const feat = await get('branch=feat%2Fx')
      expect(feat.rows.map((row) => row.subject).sort()).toEqual(['A: initial layout', 'B: add domain', 'D: feature start', 'E: feature end'])

      const main = await get('branch=main')
      expect(main.total).toBe(6)
      expect(main.rows.some((row) => row.subject === 'O: orphan root')).toBe(false)

      const orphan = await get('branch=orphan')
      expect(orphan.rows.map((row) => row.subject)).toEqual(['O: orphan root'])

      const missing = await get('branch=nope')
      expect(missing.total).toBe(0)
      expect(missing.rows).toEqual([])
    } finally {
      await server.close()
    }
  })

  it('applies inclusive date bounds and rejects malformed dates', async () => {
    const server = await listen()
    try {
      const repoId = await openRepo(server.url)
      const get = async (query: string): Promise<CommitsResponse> =>
        (await (await fetch(`${server.url}/api/repos/${repoId}/commits?${query}`)).json()) as CommitsResponse

      const window = await get('since=2024-01-04&until=2024-01-05')
      expect(window.rows.map((row) => row.subject).sort()).toEqual(['C: main moved on', 'E: feature end'])

      const bad = await fetch(`${server.url}/api/repos/${repoId}/commits?since=2024-13-40`)
      expect(bad.status).toBe(400)
      const error = (await bad.json()) as { error: { code: string } }
      expect(error.error.code).toBe('BAD_REQUEST')
    } finally {
      await server.close()
    }
  })

  it('reports the filtered total when a limit truncates the graph', async () => {
    const server = await listen()
    try {
      const repoId = await openRepo(server.url)
      const response = await fetch(`${server.url}/api/repos/${repoId}/commits?branch=main&limit=2`)
      const body = (await response.json()) as CommitsResponse

      expect(body.total).toBe(6)
      expect(body.shown).toBe(2)
      expect(body.truncated).toBe(true)
      expect(body.rows).toHaveLength(2)
      const withEdgeInside = body.edges.every((edge) => body.rows.some((row) => row.sha === edge.from) && body.rows.some((row) => row.sha === edge.to))
      expect(withEdgeInside).toBe(true)
    } finally {
      await server.close()
    }
  })
})
