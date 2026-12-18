import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CommitsResponse } from '@raswar/shared'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app'
import { buildFacts } from '../src/core/gitFacts'
import { layoutLanes } from '../src/core/lanes'
import { makeManyCommitsRepo, makeMergeRepo } from './fixtures/makeRepo'

let base: string
let repoPath: string
let cacheDir: string

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'raswar-commits-'))
  repoPath = makeMergeRepo(base)
})

afterAll(async () => {
  await rm(base, { recursive: true, force: true })
})

beforeEach(async () => {
  cacheDir = await mkdtemp(join(tmpdir(), 'raswar-commits-cache-'))
  process.env.CACHE_DIR = cacheDir
  process.env.ALLOW_LOCAL_REPOS = '1'
})

async function listen(): Promise<{ url: string; close: () => Promise<void> }> {
  const app = await buildApp()
  await app.listen({ host: '127.0.0.1', port: 0 })
  const address = app.server.address()
  if (!address || typeof address === 'string') throw new Error('no port')
  return { url: `http://127.0.0.1:${address.port}`, close: () => app.close() }
}

async function openRepo(url: string, path = repoPath): Promise<string> {
  const response = await fetch(`${url}/api/repos`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: `file://${path}` }),
  })
  const body = (await response.json()) as { repoId?: string }
  if (!body.repoId) throw new Error(`no repo id: ${JSON.stringify(body)}`)

  for (let attempt = 0; attempt < 400; attempt += 1) {
    const snapshot = (await (await fetch(`${url}/api/repos/${body.repoId}`)).json()) as { status: string; error?: unknown }
    if (snapshot.status === 'ready') return body.repoId
    if (snapshot.status === 'error') throw new Error(`repo failed: ${JSON.stringify(snapshot.error)}`)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error('repo never became ready')
}

describe('GET /api/repos/:id/commits', () => {
  it('returns the full graph, with every node and parent edge accounted for', async () => {
    const server = await listen()
    try {
      const repoId = await openRepo(server.url)
      const response = await fetch(`${server.url}/api/repos/${repoId}/commits`)
      expect(response.status).toBe(200)
      const body = (await response.json()) as CommitsResponse

      const facts = await buildFacts({ dir: repoPath, url: `file://${repoPath}`, owner: 'local', name: 'merge-repo' }, { cache: false })
      const expected = layoutLanes({ commits: facts.commits, order: facts.order })

      expect(body.repoId).toBe(repoId)
      expect(body.total).toBe(facts.commits.length)
      expect(body.shown).toBe(facts.commits.length)
      expect(body.truncated).toBe(false)
      expect(body.laneCount).toBe(expected.laneCount)
      expect(body.defaultBranch).toBe('main')
      expect(body.headSha).toBe(facts.repo.headSha)

      expect(body.rows).toEqual(
        expected.rows.map((row) => {
          const commit = facts.commits.find((candidate) => candidate.sha === row.sha)
          if (!commit) throw new Error('missing commit')
          return {
            sha: commit.sha,
            parents: commit.parents,
            lane: row.lane,
            subject: commit.subject,
            author: commit.author.name,
            date: commit.date,
            isMerge: commit.isMerge,
            stats: commit.stats,
          }
        }),
      )
      expect(body.edges).toEqual(expected.edges)

      const merge = body.rows.find((row) => row.subject.startsWith('M: merge'))
      expect(merge?.isMerge).toBe(true)
      expect(body.rows.filter((row) => row.isMerge)).toHaveLength(1)

      const names = new Set(body.refs.map((ref) => ref.name))
      expect(names.has('main')).toBe(true)
      expect(names.has('feat/x')).toBe(true)
      expect(names.has('orphan')).toBe(true)
    } finally {
      await server.close()
    }
  })

  it('returns every commit when history exceeds the old 1500-commit cap', async () => {
    const server = await listen()
    try {
      const manyPath = makeManyCommitsRepo(base, 1501)
      const repoId = await openRepo(server.url, manyPath)

      const response = await fetch(`${server.url}/api/repos/${repoId}/commits`)
      const body = (await response.json()) as CommitsResponse

      expect(body.total).toBe(1501)
      expect(body.shown).toBe(1501)
      expect(body.truncated).toBe(false)
      expect(body.rows).toHaveLength(1501)
    } finally {
      await server.close()
    }
  })

  it('pages through the graph with limit and offset while keeping global lane assignment', async () => {
    const server = await listen()
    try {
      const repoId = await openRepo(server.url)
      const facts = await buildFacts({ dir: repoPath, url: `file://${repoPath}`, owner: 'local', name: 'merge-repo' }, { cache: false })
      const full = layoutLanes({ commits: facts.commits, order: facts.order })
      const laneBySha = new Map(full.rows.map((row) => [row.sha, row.lane]))

      const first = (await (await fetch(`${server.url}/api/repos/${repoId}/commits?limit=3&offset=0`)).json()) as CommitsResponse
      const second = (await (await fetch(`${server.url}/api/repos/${repoId}/commits?limit=3&offset=3`)).json()) as CommitsResponse
      const last = (await (await fetch(`${server.url}/api/repos/${repoId}/commits?limit=3&offset=6`)).json()) as CommitsResponse

      expect(first.offset).toBe(0)
      expect(second.offset).toBe(3)
      expect(second.shown).toBe(3)
      expect(second.total).toBe(7)
      expect(second.truncated).toBe(true)
      expect(last.shown).toBe(1)
      expect(last.truncated).toBe(false)

      const combined = [...first.rows, ...second.rows]
      expect(new Set(combined.map((row) => row.sha)).size).toBe(6)
      for (const row of [...combined, ...last.rows]) expect(row.lane).toBe(laneBySha.get(row.sha))
      for (const body of [first, second, last]) {
        const shown = new Set(body.rows.map((row) => row.sha))
        for (const edge of body.edges) {
          expect(shown.has(edge.from)).toBe(true)
          expect(shown.has(edge.to)).toBe(true)
        }
      }

      const missing = (await (await fetch(`${server.url}/api/repos/${repoId}/commits?offset=nope`)).json()) as CommitsResponse
      expect(missing.offset).toBe(0)
      expect(missing.shown).toBe(7)
    } finally {
      await server.close()
    }
  })

  it('caps the graph at the newest rows when an explicit limit is requested', async () => {
    const server = await listen()
    try {
      const repoId = await openRepo(server.url)
      const response = await fetch(`${server.url}/api/repos/${repoId}/commits?limit=3`)
      const body = (await response.json()) as CommitsResponse

      expect(body.shown).toBe(3)
      expect(body.total).toBe(7)
      expect(body.truncated).toBe(true)
      expect(body.rows).toHaveLength(3)

      const shown = new Set(body.rows.map((row) => row.sha))
      for (const edge of body.edges) {
        expect(shown.has(edge.from)).toBe(true)
        expect(shown.has(edge.to)).toBe(true)
      }
    } finally {
      await server.close()
    }
  })

  it('falls back to the cap for an invalid limit and clamps zero to one row', async () => {
    const server = await listen()
    try {
      const repoId = await openRepo(server.url)

      const invalid = (await (await fetch(`${server.url}/api/repos/${repoId}/commits?limit=nope`)).json()) as CommitsResponse
      expect(invalid.shown).toBe(7)

      const zero = (await (await fetch(`${server.url}/api/repos/${repoId}/commits?limit=0`)).json()) as CommitsResponse
      expect(zero.shown).toBe(1)
      expect(zero.truncated).toBe(true)
    } finally {
      await server.close()
    }
  })

  it('returns NOT_FOUND for an unknown repository', async () => {
    const server = await listen()
    try {
      const response = await fetch(`${server.url}/api/repos/does-not-exist/commits`)
      expect(response.status).toBe(404)
      const body = (await response.json()) as { error: { code: string } }
      expect(body.error.code).toBe('NOT_FOUND')
    } finally {
      await server.close()
    }
  })
})
