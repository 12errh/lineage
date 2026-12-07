import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CommitDetail, FileDiff } from '@raswar/shared'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app'
import { makeBigDiffRepo, makeBinaryRepo, makeMergeRepo } from './fixtures/makeRepo'

let base: string
let mergePath: string
let bigPath: string
let binaryPath: string
let cacheDir: string

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'raswar-detail-'))
  mergePath = makeMergeRepo(base)
  bigPath = makeBigDiffRepo(base)
  binaryPath = makeBinaryRepo(base)
})

afterAll(async () => {
  await rm(base, { recursive: true, force: true })
})

beforeEach(async () => {
  cacheDir = await mkdtemp(join(tmpdir(), 'raswar-detail-cache-'))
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

async function openRepo(url: string, path: string): Promise<string> {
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

async function graph(url: string, repoId: string): Promise<{ rows: { sha: string; subject: string; isMerge: boolean }[] }> {
  const response = await fetch(`${url}/api/repos/${repoId}/commits`)
  return (await response.json()) as { rows: { sha: string; subject: string; isMerge: boolean }[] }
}

async function detail(url: string, repoId: string, sha: string): Promise<Response> {
  return fetch(`${url}/api/repos/${repoId}/commits/${sha}`)
}

async function diff(url: string, repoId: string, sha: string, path: string): Promise<Response> {
  return fetch(`${url}/api/repos/${repoId}/commits/${sha}/diff?path=${encodeURIComponent(path)}`)
}

describe('GET /api/repos/:id/commits/:sha', () => {
  it('returns the first-parent file list for a merge commit', async () => {
    const server = await listen()
    try {
      const repoId = await openRepo(server.url, mergePath)
      const { rows } = await graph(server.url, repoId)
      const merge = rows.find((row) => row.isMerge)
      if (!merge) throw new Error('no merge in fixture')

      const response = await detail(server.url, repoId, merge.sha)
      expect(response.status).toBe(200)
      const body = (await response.json()) as CommitDetail

      expect(body.sha).toBe(merge.sha)
      expect(body.isMerge).toBe(true)
      expect(body.parents).toHaveLength(2)
      expect(body.subject).toMatch(/^M: merge/)
      expect(body.files.map((file) => file.path).sort()).toEqual(['d.txt', 'e.txt'])
      for (const file of body.files) {
        expect(file.additions).toBe(1)
        expect(file.deletions).toBe(0)
        expect(file.status).toBe('A')
      }
    } finally {
      await server.close()
    }
  })

  it('returns the root commit with its files', async () => {
    const server = await listen()
    try {
      const repoId = await openRepo(server.url, mergePath)
      const { rows } = await graph(server.url, repoId)
      const root = rows.find((row) => row.subject.startsWith('A:'))
      if (!root) throw new Error('no root in fixture')

      const response = await detail(server.url, repoId, root.sha)
      expect(response.status).toBe(200)
      const body = (await response.json()) as CommitDetail
      expect(body.parents).toEqual([])
      expect(body.files).toEqual([{ path: 'a.txt', additions: 1, deletions: 0, status: 'A' }])
      expect(body.subject).toBe('A: initial layout')
      expect(body.body).toBe('')
    } finally {
      await server.close()
    }
  })

  it('404s an unknown commit', async () => {
    const server = await listen()
    try {
      const repoId = await openRepo(server.url, mergePath)
      const response = await detail(server.url, repoId, 'f'.repeat(40))
      expect(response.status).toBe(404)
      const body = (await response.json()) as { error: { code: string } }
      expect(body.error.code).toBe('COMMIT_NOT_FOUND')
    } finally {
      await server.close()
    }
  })
})

describe('GET /api/repos/:id/commits/:sha/diff', () => {
  it('serves the first-parent patch of a merge commit', async () => {
    const server = await listen()
    try {
      const repoId = await openRepo(server.url, mergePath)
      const { rows } = await graph(server.url, repoId)
      const merge = rows.find((row) => row.isMerge)
      if (!merge) throw new Error('no merge in fixture')

      const response = await diff(server.url, repoId, merge.sha, 'd.txt')
      expect(response.status).toBe(200)
      const body = (await response.json()) as FileDiff
      expect(body.path).toBe('d.txt')
      expect(body.truncated).toBe(false)
      expect(body.binary).toBe(false)
      expect(body.patch).toContain('+delta')
      expect(body.patch).not.toContain('diff --cc')
    } finally {
      await server.close()
    }
  })

  it('serves a root-commit patch', async () => {
    const server = await listen()
    try {
      const repoId = await openRepo(server.url, mergePath)
      const { rows } = await graph(server.url, repoId)
      const root = rows.find((row) => row.subject.startsWith('A:'))
      if (!root) throw new Error('no root in fixture')

      const response = await diff(server.url, repoId, root.sha, 'a.txt')
      expect(response.status).toBe(200)
      const body = (await response.json()) as FileDiff
      expect(body.patch).toContain('+alpha')
    } finally {
      await server.close()
    }
  })

  it('truncates a patch at 400 lines', async () => {
    const server = await listen()
    try {
      const repoId = await openRepo(server.url, bigPath)
      const { rows } = await graph(server.url, repoId)
      const head = rows[0]
      if (!head) throw new Error('no head')

      const response = await diff(server.url, repoId, head.sha, 'big.txt')
      expect(response.status).toBe(200)
      const body = (await response.json()) as FileDiff
      expect(body.truncated).toBe(true)
      expect(body.patch.split('\n')).toHaveLength(400)
    } finally {
      await server.close()
    }
  })

  it('flags binary files', async () => {
    const server = await listen()
    try {
      const repoId = await openRepo(server.url, binaryPath)
      const { rows } = await graph(server.url, repoId)
      const head = rows[0]
      if (!head) throw new Error('no head')
      const meta = (await (await detail(server.url, repoId, head.sha)).json()) as CommitDetail
      const file = meta.files[0]
      if (!file) throw new Error('no file')

      const response = await diff(server.url, repoId, head.sha, file.path)
      expect(response.status).toBe(200)
      const body = (await response.json()) as FileDiff
      expect(body.binary).toBe(true)
    } finally {
      await server.close()
    }
  })

  it('404s an unknown path and 400s a missing one', async () => {
    const server = await listen()
    try {
      const repoId = await openRepo(server.url, mergePath)
      const { rows } = await graph(server.url, repoId)
      const head = rows[0]
      if (!head) throw new Error('no head')

      const missing = await diff(server.url, repoId, head.sha, 'not-in-commit.txt')
      expect(missing.status).toBe(404)
      expect(((await missing.json()) as { error: { code: string } }).error.code).toBe('FILE_NOT_FOUND')

      const empty = await fetch(`${server.url}/api/repos/${repoId}/commits/${head.sha}/diff`)
      expect(empty.status).toBe(400)
      expect(((await empty.json()) as { error: { code: string } }).error.code).toBe('BAD_REQUEST')
    } finally {
      await server.close()
    }
  })
})
