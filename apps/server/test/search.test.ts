import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SearchResponse } from '@raswar/shared'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app'
import { makeMergeRepo } from './fixtures/makeRepo'

let base: string
let repoPath: string

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'raswar-search-'))
  repoPath = makeMergeRepo(base)
})

afterAll(async () => {
  await rm(base, { recursive: true, force: true })
})

beforeEach(async () => {
  process.env.CACHE_DIR = await mkdtemp(join(tmpdir(), 'raswar-search-cache-'))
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
  if (!body.repoId) throw new Error('no repo id')
  for (let attempt = 0; attempt < 400; attempt += 1) {
    const snapshot = (await (await fetch(`${url}/api/repos/${body.repoId}`)).json()) as { status: string }
    if (snapshot.status === 'ready') return body.repoId
    if (snapshot.status === 'error') throw new Error('repo failed')
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error('repo never became ready')
}

describe('GET /api/repos/:id/search', () => {
  it('returns the known commit first for a message keyword', async () => {
    const server = await listen()
    try {
      const repoId = await openRepo(server.url)
      const response = await fetch(`${server.url}/api/repos/${repoId}/search?q=feature%20start`)
      expect(response.status).toBe(200)
      const body = (await response.json()) as SearchResponse

      expect(body.results.length).toBeGreaterThan(0)
      expect(body.results[0]!.subject).toBe('D: feature start')
      expect(body.results.every((hit) => hit.author === 'Raswar Test')).toBe(true)
    } finally {
      await server.close()
    }
  })

  it('finds orphan commits and returns an empty list for nonsense', async () => {
    const server = await listen()
    try {
      const repoId = await openRepo(server.url)
      const orphan = (await (await fetch(`${server.url}/api/repos/${repoId}/search?q=orphan`)).json()) as SearchResponse
      expect(orphan.results.map((hit) => hit.subject)).toEqual(['O: orphan root'])

      const none = (await (await fetch(`${server.url}/api/repos/${repoId}/search?q=zzzzzz`)).json()) as SearchResponse
      expect(none.results).toEqual([])
    } finally {
      await server.close()
    }
  })

  it('requires a query and clamps the limit', async () => {
    const server = await listen()
    try {
      const repoId = await openRepo(server.url)
      const missing = await fetch(`${server.url}/api/repos/${repoId}/search`)
      expect(missing.status).toBe(400)

      const one = (await (await fetch(`${server.url}/api/repos/${repoId}/search?q=main&limit=1`)).json()) as SearchResponse
      expect(one.results).toHaveLength(1)
    } finally {
      await server.close()
    }
  })
})
