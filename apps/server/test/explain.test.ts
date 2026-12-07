import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CommitsResponse } from '@raswar/shared'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app'
import { resetLlmOverride } from '../src/config'
import { makeMergeRepo } from './fixtures/makeRepo'

interface SseEvent {
  event: string
  data: Record<string, unknown>
}

function parseSse(text: string): SseEvent[] {
  return text
    .split('\n\n')
    .map((chunk) => chunk.trim())
    .filter((chunk) => chunk !== '' && !chunk.startsWith(':'))
    .map((chunk) => {
      const lines = chunk.split('\n')
      const event = lines.find((line) => line.startsWith('event: '))?.slice(7) ?? ''
      const data = lines.find((line) => line.startsWith('data: '))?.slice(6) ?? '{}'
      return { event, data: JSON.parse(data) as Record<string, unknown> }
    })
    .filter((event) => event.event !== '')
}

let base: string
let repoPath: string
let cacheDir: string
let repoId: string
let url: string
let close: () => Promise<void>
let headSha: string
let headFiles: string[]
let headAdd: number
let headDel: number

async function startFakeProvider(replies: string[]): Promise<{ baseUrl: string; chat: number; close: () => Promise<void> }> {
  const state = { chat: 0 }
  const server = createServer(async (req, res) => {
    if (!(req.url ?? '').endsWith('/chat/completions')) {
      res.writeHead(404).end()
      return
    }
    let raw = ''
    for await (const chunk of req) raw += chunk
    state.chat += 1
    const content = replies.shift() ?? '{"answer":"fallback"}'
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    get chat() {
      return state.chat
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

async function explain(body: { sha: string }): Promise<{ status: number; text: string }> {
  const response = await fetch(`${url}/api/repos/${repoId}/explain/commit`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  return { status: response.status, text: await response.text() }
}

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'raswar-explain-'))
  repoPath = makeMergeRepo(base)
  process.env.ALLOW_LOCAL_REPOS = '1'
  const app = await buildApp()
  await app.listen({ host: '127.0.0.1', port: 0 })
  const address = app.server.address()
  if (!address || typeof address === 'string') throw new Error('no port')
  url = `http://127.0.0.1:${address.port}`
  close = () => app.close()

  const created = (await (
    await fetch(`${url}/api/repos`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: `file://${repoPath}` }),
    })
  ).json()) as { repoId?: string }
  if (!created.repoId) throw new Error('no repo id')
  repoId = created.repoId

  for (let attempt = 0; attempt < 400; attempt += 1) {
    const snapshot = (await (await fetch(`${url}/api/repos/${repoId}`)).json()) as { status: string }
    if (snapshot.status === 'ready') break
    await new Promise((resolve) => setTimeout(resolve, 25))
  }

  const graph = (await (await fetch(`${url}/api/repos/${repoId}/commits`)).json()) as CommitsResponse
  headSha = graph.headSha
  const head = graph.rows.find((row) => row.sha === headSha)
  if (!head) throw new Error('no head row')
  headAdd = head.stats.additions
  headDel = head.stats.deletions

  const facts = (await (await fetch(`${url}/api/repos/${repoId}/commits/${headSha}`)).json()) as { files: Array<{ path: string }> }
  headFiles = facts.files.map((file) => file.path)
})

afterAll(async () => {
  await close?.()
  await rm(base, { recursive: true, force: true })
})

beforeEach(async () => {
  cacheDir = await mkdtemp(join(tmpdir(), 'raswar-explain-cache-'))
  process.env.CACHE_DIR = cacheDir
  delete process.env.LLM_API_KEY
  delete process.env.LLM_BASE_URL
  delete process.env.LLM_MODEL
  resetLlmOverride()
})

afterEach(async () => {
  resetLlmOverride()
  delete process.env.LLM_API_KEY
  delete process.env.LLM_BASE_URL
  await rm(cacheDir, { recursive: true, force: true })
})

describe('POST /api/repos/:id/explain/commit', () => {
  it('streams progress then a heuristic final that cites only real files', async () => {
    const { status, text } = await explain({ sha: headSha })
    expect(status).toBe(200)
    const events = parseSse(text)
    const progress = events.filter((event) => event.event === 'progress')
    const finals = events.filter((event) => event.event === 'final')
    expect(progress.length).toBeGreaterThanOrEqual(2)
    expect(finals).toHaveLength(1)
    const final = finals[0]!.data as { text: string; mode: string; citations: Array<{ sha: string; files: string[] }> }
    expect(final.mode).toBe('heuristic')
    expect(final.text).toContain('file')
    expect(final.text).toMatch(new RegExp(`\\+${headAdd}`))
    expect(final.citations.length).toBeGreaterThan(0)
    for (const citation of final.citations) {
      expect(citation.sha).toBe(headSha)
      for (const file of citation.files) expect(headFiles).toContain(file)
    }
  })

  it('returns a verified AI final and serves the second call from cache', async () => {
    const identity = headSha
    const fake = await startFakeProvider([
      JSON.stringify({
        answer: `The merge adds ${headFiles[0] ?? 'a file'} and updates the core path.`,
        citations: [{ sha: identity, files: [headFiles[0] ?? 'a.txt', 'invented/file.ts'] }, { sha: 'b'.repeat(40), files: [] }],
        confidence: 'high',
        insufficient: false,
      }),
    ])
    process.env.LLM_API_KEY = 'fake-key'
    process.env.LLM_BASE_URL = fake.baseUrl
    process.env.LLM_MODEL = 'fake-model'
    try {
      const first = parseSse((await explain({ sha: headSha })).text)
      const final = first.find((event) => event.event === 'final')!.data as {
        text: string
        mode: string
        cached: boolean
        citations: Array<{ sha: string; files: string[] }>
      }
      expect(final.mode).toBe('ai')
      expect(final.text).toContain(headFiles[0] ?? 'a file')
      expect(final.cached).toBe(false)
      expect(final.citations).toEqual([{ sha: headSha, files: [headFiles[0] ?? 'a.txt'] }])
      expect(fake.chat).toBe(1)

      const second = parseSse((await explain({ sha: headSha })).text)
      const again = second.find((event) => event.event === 'final')!.data as { cached: boolean }
      expect(again.cached).toBe(true)
      expect(fake.chat).toBe(1)
    } finally {
      await fake.close()
    }
  })

  it('falls back to heuristic when the provider is down', async () => {
    const fake = await startFakeProvider([])
    process.env.LLM_API_KEY = 'fake-key'
    process.env.LLM_BASE_URL = fake.baseUrl
    process.env.LLM_MODEL = 'fake-model'
    await fake.close()
    const events = parseSse((await explain({ sha: headSha })).text)
    const final = events.find((event) => event.event === 'final')!.data as { mode: string; text: string }
    expect(final.mode).toBe('heuristic')
    expect(final.text.length).toBeGreaterThan(20)
  })

  it('rejects an unknown SHA before opening the stream', async () => {
    const { status, text } = await explain({ sha: 'f'.repeat(40) })
    expect(status).toBe(404)
    expect(JSON.parse(text)).toMatchObject({ error: { code: 'COMMIT_NOT_FOUND' } })
  })

  it('rejects a missing SHA', async () => {
    const response = await fetch(`${url}/api/repos/${repoId}/explain/commit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    })
    expect(response.status).toBe(400)
  })
})
