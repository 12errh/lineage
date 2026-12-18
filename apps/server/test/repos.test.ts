import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FastifyInstance } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app'
import { parseRepoInput } from '../src/repos/url'
import { makeEmptyBareRepo, makeLargeRepo, makeMergeRepo } from './fixtures/makeRepo'

interface SseEvent {
  event: string
  data: Record<string, unknown>
}

let base: string
let repoPath: string
let emptyPath: string
let cacheDir: string

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'raswar-repos-'))
  repoPath = makeMergeRepo(base)
  emptyPath = makeEmptyBareRepo(base)
})

afterAll(async () => {
  await rm(base, { recursive: true, force: true })
})

beforeEach(async () => {
  cacheDir = await mkdtemp(join(tmpdir(), 'raswar-cache-'))
  process.env.CACHE_DIR = cacheDir
  process.env.ALLOW_LOCAL_REPOS = '1'
})

async function listen(app: FastifyInstance): Promise<string> {
  await app.listen({ host: '127.0.0.1', port: 0 })
  const address = app.server.address()
  if (!address || typeof address === 'string') throw new Error('no port')
  return `http://127.0.0.1:${address.port}`
}

function errorCode(event: SseEvent | undefined): string {
  const data = event?.data.error
  if (data && typeof data === 'object' && 'code' in data && typeof data.code === 'string') return data.code
  return ''
}

async function collectEvents(url: string): Promise<SseEvent[]> {
  const response = await fetch(url)
  expect(response.headers.get('content-type')).toContain('text/event-stream')
  const reader = response.body?.getReader()
  if (!reader) throw new Error('no body')
  const decoder = new TextDecoder()
  const events: SseEvent[] = []
  let buffer = ''

  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let boundary = buffer.indexOf('\n\n')
    while (boundary >= 0) {
      const block = buffer.slice(0, boundary)
      buffer = buffer.slice(boundary + 2)
      const eventLine = block.split('\n').find((line) => line.startsWith('event: '))
      const dataLine = block.split('\n').find((line) => line.startsWith('data: '))
      if (eventLine && dataLine) {
        events.push({ event: eventLine.slice(7), data: JSON.parse(dataLine.slice(6)) as Record<string, unknown> })
        if (eventLine === 'event: done' || eventLine === 'event: error') {
          await reader.cancel()
          return events
        }
      }
      boundary = buffer.indexOf('\n\n')
    }
  }
  return events
}

describe('POST /api/repos intake', () => {
  it('validates, clones with progress, and reaches ready', async () => {
    const app = await buildApp()
    const origin = await listen(app)
    try {
      const response = await app.inject({ method: 'POST', url: '/api/repos', payload: { url: repoPath } })
      expect(response.statusCode).toBe(200)
      const { repoId, cached } = response.json()
      expect(cached).toBe(false)
      expect(repoId).toMatch(/^[0-9a-f]{12}$/)

      const events = await collectEvents(`${origin}/api/repos/${repoId}/events`)
      const phases = events.filter((event) => event.event === 'phase').map((event) => event.data.phase)
      expect(phases).toContain('cloning')
      expect(phases).toContain('cloned')
      expect(events.at(-1)?.event).toBe('done')

      const summary = await app.inject({ method: 'GET', url: `/api/repos/${repoId}` })
      expect(summary.statusCode).toBe(200)
      expect(summary.json()).toMatchObject({ status: 'ready', commitCount: 6, totalCommits: 7 })

      const factsRaw = JSON.parse(await readFile(join(cacheDir, 'repos', `${repoId}.facts.json`), 'utf8')) as {
        version: number
        commits: unknown[]
      }
      expect(factsRaw.version).toBe(2)
      expect(factsRaw.commits).toHaveLength(7)

      const again = await app.inject({ method: 'POST', url: '/api/repos', payload: { url: repoPath } })
      expect(again.json()).toEqual({ repoId, cached: true })
    } finally {
      await app.close()
    }
  })

  it('lists the full canonical author roster for filtering', async () => {
    const app = await buildApp()
    const origin = await listen(app)
    try {
      const first = await app.inject({ method: 'POST', url: '/api/repos', payload: { url: repoPath } })
      const { repoId } = first.json()
      await collectEvents(`${origin}/api/repos/${repoId}/events`)
      const authors = await app.inject({ method: 'GET', url: `/api/repos/${repoId}/authors` })
      expect(authors.statusCode).toBe(200)
      expect(authors.json()).toEqual({ repoId, authors: [{ name: 'Raswar Test', email: 'test@raswar.dev' }] })
    } finally {
      await app.close()
    }
  })

  it('replays done immediately for a ready repository', async () => {
    const app = await buildApp()
    const origin = await listen(app)
    try {
      const first = await app.inject({ method: 'POST', url: '/api/repos', payload: { url: repoPath } })
      const { repoId } = first.json()
      await collectEvents(`${origin}/api/repos/${repoId}/events`)

      const replay = await collectEvents(`${origin}/api/repos/${repoId}/events`)
      expect(replay).toHaveLength(1)
      expect(replay[0]?.event).toBe('done')
    } finally {
      await app.close()
    }
  })

  it('reports EMPTY for a bare repository with no commits', async () => {
    const app = await buildApp()
    const origin = await listen(app)
    try {
      const response = await app.inject({ method: 'POST', url: '/api/repos', payload: { url: emptyPath } })
      const { repoId } = response.json()
      const events = await collectEvents(`${origin}/api/repos/${repoId}/events`)
      const error = events.at(-1)
      expect(error?.event).toBe('error')
      expect(errorCode(error)).toBe('EMPTY')
    } finally {
      await app.close()
    }
  })

  it('accepts repositories larger than 50 MB instead of rejecting them', async () => {
    const app = await buildApp()
    const origin = await listen(app)
    try {
      const largePath = makeLargeRepo(base)
      const created = await app.inject({ method: 'POST', url: '/api/repos', payload: { url: largePath } })
      expect(created.statusCode).toBe(200)
      const { repoId } = created.json() as { repoId: string }
      const events = await collectEvents(`${origin}/api/repos/${repoId}/events`)
      const last = events.at(-1)
      expect(last?.event).toBe('done')
    } finally {
      await app.close()
    }
  })

  it('reports NOT_FOUND for a missing local repository', async () => {
    const app = await buildApp()
    const origin = await listen(app)
    try {
      const response = await app.inject({
        method: 'POST',
        url: '/api/repos',
        payload: { url: join(base, 'does-not-exist') },
      })
      const { repoId } = response.json()
      const events = await collectEvents(`${origin}/api/repos/${repoId}/events`)
      const error = events.at(-1)
      expect(error?.event).toBe('error')
      expect(errorCode(error)).toBe('NOT_FOUND')
    } finally {
      await app.close()
    }
  })

  it('rejects non-GitHub URLs and blank input with INVALID_URL', async () => {
    const app = await buildApp()
    try {
      for (const url of ['https://gitlab.com/x/y', 'not a url', '', 'http://github.com/x/y']) {
        const response = await app.inject({ method: 'POST', url: '/api/repos', payload: { url } })
        expect(response.statusCode).toBe(400)
        expect(response.json().error.code).toBe('INVALID_URL')
      }
    } finally {
      await app.close()
    }
  })

  it('refuses local paths when ALLOW_LOCAL_REPOS is off', async () => {
    process.env.ALLOW_LOCAL_REPOS = '0'
    const app = await buildApp()
    try {
      const response = await app.inject({ method: 'POST', url: '/api/repos', payload: { url: repoPath } })
      expect(response.statusCode).toBe(400)
      expect(response.json().error.code).toBe('INVALID_URL')
    } finally {
      await app.close()
    }
  })

  it('accepts .git, trailing slash and extra path segments, normalizing to one id', () => {
    const allow = true
    const plain = parseRepoInput('https://github.com/owner/repo', allow)
    const dotGit = parseRepoInput('https://github.com/owner/repo.git', allow)
    const nested = parseRepoInput('https://github.com/owner/repo/tree/main/src', allow)
    const trailing = parseRepoInput('https://github.com/owner/repo/', allow)

    expect(dotGit.key).toBe(plain.key)
    expect(nested.key).toBe(plain.key)
    expect(trailing.key).toBe(plain.key)
  })
})
