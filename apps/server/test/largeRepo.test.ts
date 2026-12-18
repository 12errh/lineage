import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CommitDetail, CommitsResponse, ModuleGraphResponse, RangeSummaryResult } from '@raswar/shared'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app'
import { makeMergeRepo } from './fixtures/makeRepo'

let base: string
let repoPath: string
let cacheDir: string

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'raswar-large-'))
  repoPath = makeMergeRepo(base)
})

afterAll(async () => {
  await rm(base, { recursive: true, force: true })
})

beforeEach(async () => {
  cacheDir = await mkdtemp(join(tmpdir(), 'raswar-large-cache-'))
  process.env.CACHE_DIR = cacheDir
  process.env.ALLOW_LOCAL_REPOS = '1'
  process.env.META_COMMIT_THRESHOLD = '1'
})

afterEach(() => {
  delete process.env.META_COMMIT_THRESHOLD
})

interface Event {
  event: string
  data: Record<string, unknown>
}

async function openRepo(url: string): Promise<{ repoId: string; events: Event[] }> {
  const response = await fetch(`${url}/api/repos`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: repoPath }),
  })
  const created = (await response.json()) as { repoId: string }
  const stream = await fetch(`${url}/api/repos/${created.repoId}/events`)
  const reader = stream.body?.getReader()
  if (!reader) throw new Error('no body')
  const decoder = new TextDecoder()
  const events: Event[] = []
  let buffer = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let cut = buffer.indexOf('\n\n')
    while (cut >= 0) {
      const block = buffer.slice(0, cut)
      buffer = buffer.slice(cut + 2)
      const event = /^event: (.+)$/m.exec(block)?.[1]
      const data = /^data: (.+)$/m.exec(block)?.[1]
      if (event && data) events.push({ event, data: JSON.parse(data) as Record<string, unknown> })
      if (event === 'done' || event === 'error') {
        await reader.cancel()
        return { repoId: created.repoId, events }
      }
      cut = buffer.indexOf('\n\n')
    }
  }
  return { repoId: created.repoId, events }
}

async function listen(): Promise<{ url: string; close: () => Promise<void> }> {
  const app = await buildApp()
  await app.listen({ host: '127.0.0.1', port: 0 })
  const address = app.server.address()
  if (!address || typeof address === 'string') throw new Error('no port')
  return { url: `http://127.0.0.1:${address.port}`, close: () => app.close() }
}

describe('metadata-only large repository mode', () => {
  it('serves the graph, path filter and authors without preloading diffs', async () => {
    const server = await listen()
    try {
      const { repoId, events } = await openRepo(server.url)
      expect(events.at(-1)?.event).toBe('done')

      const graph = (await (await fetch(`${server.url}/api/repos/${repoId}/commits`)).json()) as CommitsResponse
      expect(graph.total).toBe(7)
      expect(graph.rows).toHaveLength(7)
      expect(graph.rows.every((row) => row.statsAvailable === false)).toBe(true)
      expect(graph.shallow).toBe(false)

      const filtered = (await (await fetch(`${server.url}/api/repos/${repoId}/commits?path=b.txt`)).json()) as CommitsResponse
      expect(filtered.total).toBe(2)
      expect(filtered.rows.some((row) => row.subject === 'B: add domain')).toBe(true)

      const authors = await (await fetch(`${server.url}/api/repos/${repoId}/authors`)).json() as { authors: Array<{ name: string }> }
      expect(authors.authors[0]?.name).toBe('Raswar Test')
    } finally {
      await server.close()
    }
  })

  it('loads commit details, diffs and explanations on demand', async () => {
    const server = await listen()
    try {
      const { repoId } = await openRepo(server.url)
      const graph = (await (await fetch(`${server.url}/api/repos/${repoId}/commits`)).json()) as CommitsResponse
      const merge = graph.rows.find((row) => row.isMerge)
      const root = graph.rows.find((row) => row.subject.startsWith('A:'))
      if (!merge || !root) throw new Error('missing fixture commits')

      const mergeDetail = (await (await fetch(`${server.url}/api/repos/${repoId}/commits/${merge.sha}`)).json()) as CommitDetail
      expect(mergeDetail.files.map((file) => file.path).sort()).toEqual(['d.txt', 'e.txt'])
      expect(mergeDetail.files.every((file) => file.status === 'A')).toBe(true)

      const rootDetail = (await (await fetch(`${server.url}/api/repos/${repoId}/commits/${root.sha}`)).json()) as CommitDetail
      expect(rootDetail.files).toEqual([{ path: 'a.txt', additions: 1, deletions: 0, status: 'A' }])

      const diffResponse = await fetch(`${server.url}/api/repos/${repoId}/commits/${root.sha}/diff?path=a.txt`)
      expect(diffResponse.status).toBe(200)
      const diff = (await diffResponse.json()) as { patch: string }
      expect(diff.patch).toContain('+alpha')

      const explain = await fetch(`${server.url}/api/repos/${repoId}/explain/commit`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sha: root.sha }),
      })
      const stream = await explain.text()
      expect(stream).toContain('event: final')
      expect(stream).toContain('a.txt')

      const search = (await (await fetch(`${server.url}/api/repos/${repoId}/search?q=domain`)).json()) as { results: Array<{ subject: string }> }
      expect(search.results[0]?.subject).toBe('B: add domain')
    } finally {
      await server.close()
    }
  })

  it('keeps range summaries, modules and insights safe in metadata mode', async () => {
    const server = await listen()
    try {
      const { repoId } = await openRepo(server.url)
      const graph = (await (await fetch(`${server.url}/api/repos/${repoId}/commits`)).json()) as CommitsResponse
      const oldest = graph.oldestSha
      const newest = graph.headSha

      const rangeResponse = await fetch(`${server.url}/api/repos/${repoId}/explain/range`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ from: oldest, to: newest }),
      })
      expect(rangeResponse.status).toBe(200)
      const text = await rangeResponse.text()
      const finalBlock = text.split('\n\n').find((block) => block.startsWith('event: final'))
      const final = JSON.parse(finalBlock?.split('data: ')[1] ?? '{}') as RangeSummaryResult
      expect(final.count).toBeGreaterThan(1)
      expect(final.files).toEqual([])
      expect(final.risk).toContain('Not assessed')
      expect(final.text).toContain('File-level churn is not computed')

      const modules = (await (await fetch(`${server.url}/api/repos/${repoId}/modules`)).json()) as ModuleGraphResponse
      expect(Array.isArray(modules.modules)).toBe(true)

      const insights = (await (await fetch(`${server.url}/api/repos/${repoId}/insights`)).json()) as {
        hotspots: Array<{ path: string }>
        cochanges: unknown[]
      }
      expect(insights.hotspots.length).toBeGreaterThan(0)
      expect(Array.isArray(insights.cochanges)).toBe(true)
    } finally {
      await server.close()
    }
  })
})
