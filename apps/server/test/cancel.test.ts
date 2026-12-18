import { stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app'
import { RepoStore } from '../src/repos/store'
import { parseRepoInput } from '../src/repos/url'
import { execGit } from '../src/util/exec'
import { makeMergeRepo } from './fixtures/makeRepo'

let base: string
let repoPath: string

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'raswar-cancel-'))
  repoPath = makeMergeRepo(base)
})

afterAll(async () => {
  await rm(base, { recursive: true, force: true })
})

beforeEach(async () => {
  process.env.CACHE_DIR = await mkdtemp(join(tmpdir(), 'raswar-cancel-cache-'))
  process.env.ALLOW_LOCAL_REPOS = '1'
})

async function stallingServer(): Promise<{ url: string; hits: () => number; close: () => Promise<void> }> {
  let requests = 0
  const server = createServer(() => {
    requests += 1
    // Deliberately never answer: git clone waits here until aborted.
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('no port')
  return {
    url: `http://127.0.0.1:${address.port}/stall.git`,
    hits: () => requests,
    close: () => new Promise<void>((resolve) => {
      server.closeAllConnections()
      server.close(() => resolve())
    }),
  }
}

async function waitReady(store: RepoStore, repoId: string): Promise<void> {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    const snapshot = store.get(repoId)
    if (snapshot?.status === 'ready') return
    if (snapshot?.status === 'error') throw new Error(`repo failed: ${JSON.stringify(snapshot.error)}`)
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error('repo never became ready')
}

describe('analysis cancellation', () => {
  it('rejects queued or running git commands when their signal is aborted', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(execGit(['--version'], { signal: controller.signal })).rejects.toThrow(/abort/i)
  })

  it('aborts a stalled clone, cleans its directory, and allows another repo immediately', async () => {
    const stall = await stallingServer()
    try {
      const store = new RepoStore()
      const parsed = { kind: 'remote' as const, key: `stall:${stall.url}`, url: stall.url, owner: 'stall', name: 'repo' }
      const { repoId, cached } = await store.start(parsed)
      expect(cached).toBe(false)

      for (let attempt = 0; attempt < 100 && stall.hits() === 0; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 25))
      }
      expect(stall.hits()).toBeGreaterThan(0)
      expect(store.get(repoId)?.status).toBe('cloning')

      expect(await store.cancel(repoId)).toBe(true)
      expect(store.get(repoId)).toBeUndefined()
      await expect(stat(store.repoDir(repoId))).rejects.toThrow()

      const next = await store.start(parseRepoInput(repoPath, true))
      expect(next.cached).toBe(false)
      await waitReady(store, next.repoId)
      expect(store.get(next.repoId)).toMatchObject({ status: 'ready' })
    } finally {
      await stall.close()
    }
  })

  it('retries a repository after an error instead of returning the stale error entry', async () => {
    const store = new RepoStore()
    const parsed = parseRepoInput(repoPath, true)
    const first = await store.start(parsed)
    expect(first.cached).toBe(false)
    await waitReady(store, first.repoId)

    const missingBase = join(base, 'deferred')
    const missingPath = join(missingBase, 'merge-repo')
    const missing = await store.start(parseRepoInput(missingPath, true))
    for (let attempt = 0; attempt < 400; attempt += 1) {
      const snapshot = store.get(missing.repoId)
      if (snapshot?.status === 'error') break
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    expect(store.get(missing.repoId)?.status).toBe('error')

    // Create a real repo at the failed path and retry the same URL.
    makeMergeRepo(missingBase)
    const retried = await store.start(parseRepoInput(missingPath, true))
    expect(retried.cached).toBe(false)
    await waitReady(store, retried.repoId)
    expect(store.get(retried.repoId)?.status).toBe('ready')
  })

  it('exposes POST /api/repos/:id/cancel and only cancels in-progress analyses', async () => {
    const app = await buildApp()
    try {
      const ready = await app.inject({ method: 'POST', url: '/api/repos', payload: { url: repoPath } })
      const { repoId } = ready.json() as { repoId: string }
      for (let attempt = 0; attempt < 400; attempt += 1) {
        const snapshot = await app.inject({ method: 'GET', url: `/api/repos/${repoId}` })
        if (snapshot.json().status === 'ready') break
        await new Promise((resolve) => setTimeout(resolve, 25))
      }

      const notCancellable = await app.inject({ method: 'POST', url: `/api/repos/${repoId}/cancel` })
      expect(notCancellable.statusCode).toBe(200)
      expect(notCancellable.json()).toEqual({ cancelled: false })

      const unknown = await app.inject({ method: 'POST', url: '/api/repos/missing/cancel' })
      expect(unknown.statusCode).toBe(404)
    } finally {
      await app.close()
    }
  })
})
