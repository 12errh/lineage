import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CommitsResponse, RangeSummaryResult } from '@raswar/shared'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app'
import { resetLlmOverride } from '../src/config'
import { summarizeRange } from '../src/core/range'
import type { CommitFact } from '../src/core/gitFacts'
import { makeLinearRepo, makeMergeRepo } from './fixtures/makeRepo'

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
let url: string
let close: () => Promise<void>
let mergeRepo: string
let linearRepo: string
let mergeId: string
let linearId: string
let mergeSha: Record<string, string>
let linearShas: string[]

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

async function waitReady(repoId: string): Promise<void> {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    const snapshot = (await (await fetch(`${url}/api/repos/${repoId}`)).json()) as { status: string }
    if (snapshot.status === 'ready') return
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error('repo never became ready')
}

async function createRepo(path: string): Promise<string> {
  const created = (await (
    await fetch(`${url}/api/repos`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: `file://${path}` }),
    })
  ).json()) as { repoId?: string }
  if (!created.repoId) throw new Error('no repo id')
  await waitReady(created.repoId)
  return created.repoId
}

async function graphOf(repoId: string): Promise<CommitsResponse> {
  return (await (await fetch(`${url}/api/repos/${repoId}/commits`)).json()) as CommitsResponse
}

async function summarize(repoId: string, body: { from: string; to: string }): Promise<{ status: number; events: SseEvent[]; text: string }> {
  const response = await fetch(`${url}/api/repos/${repoId}/explain/range`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const text = await response.text()
  return { status: response.status, events: response.ok ? parseSse(text) : [], text }
}

function finalOf(events: SseEvent[]): RangeSummaryResult {
  const finals = events.filter((event) => event.event === 'final')
  if (finals.length !== 1) throw new Error(`expected one final: ${JSON.stringify(events)}`)
  return finals[0]!.data as unknown as RangeSummaryResult
}

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'raswar-range-'))
  mergeRepo = makeMergeRepo(base)
  linearRepo = makeLinearRepo(base, 45)
  process.env.ALLOW_LOCAL_REPOS = '1'
  const app = await buildApp()
  await app.listen({ host: '127.0.0.1', port: 0 })
  const address = app.server.address()
  if (!address || typeof address === 'string') throw new Error('no port')
  url = `http://127.0.0.1:${address.port}`
  close = () => app.close()

  mergeId = await createRepo(mergeRepo)
  const mergeGraph = await graphOf(mergeId)
  mergeSha = Object.fromEntries(mergeGraph.rows.map((row) => [row.subject.slice(0, 1), row.sha]))

  linearId = await createRepo(linearRepo)
  linearShas = (await graphOf(linearId)).rows.map((row) => row.sha)
})

beforeEach(() => {
  delete process.env.LLM_API_KEY
  delete process.env.LLM_BASE_URL
  delete process.env.LLM_MODEL
  resetLlmOverride()
})

afterEach(() => {
  resetLlmOverride()
  delete process.env.LLM_API_KEY
  delete process.env.LLM_BASE_URL
  delete process.env.LLM_MODEL
})

afterAll(async () => {
  await close?.()
  await rm(base, { recursive: true, force: true })
})

describe('POST /api/repos/:id/explain/range', () => {
  it('lists exactly the commits in A..C, newest first', async () => {
    const repoId = mergeId
    const { status, events } = await summarize(repoId, { from: mergeSha.A!, to: mergeSha.C! })
    expect(status).toBe(200)
    const final = finalOf(events)
    expect(final.count).toBe(2)
    expect(final.commits.map((commit) => commit.subject)).toEqual(['C: main moved on', 'B: add domain'])
  })

  it('resolves a merged branch tip as a rev and keeps the range exact', async () => {
    const repoId = mergeId
    const { status, events } = await summarize(repoId, { from: mergeSha.B!, to: 'origin/feat/x' })
    expect(status).toBe(200)
    const final = finalOf(events)
    expect(final.commits.map((commit) => commit.subject)).toEqual(['E: feature end', 'D: feature start'])
    expect(final.to).toBe(mergeSha.E)
  })

  it('uses one pass for up to 40 commits and reports it', async () => {
    const repoId = mergeId
    const { events } = await summarize(repoId, { from: mergeSha.B!, to: mergeSha.M! })
    const final = finalOf(events)
    expect(final.count).toBe(4)
    expect(final.mode).toBe('single-pass')
    expect(final.chunks).toBe(1)
    expect(events.filter((event) => event.event === 'progress').length).toBeGreaterThanOrEqual(2)
  })

  it('chunks more than 40 commits into 20-commit map-reduce passes', async () => {
    const repoId = linearId
    const { events } = await summarize(repoId, { from: linearShas.at(-1)!, to: linearShas[0]! })
    const final = finalOf(events)
    expect(final.count).toBe(44)
    expect(final.mode).toBe('map-reduce')
    expect(final.chunks).toBe(3)
    const chunkEvents = events.filter((event) => event.data.stage === 'chunk')
    expect(chunkEvents).toHaveLength(3)
    expect(chunkEvents.map((event) => event.data.index)).toEqual([1, 2, 3])
  })

  it('keeps an AI map-reduce summary when chunk answers lack verifiable citations', async () => {
    const head = linearShas[0]!
    const detail = (await (await fetch(`${url}/api/repos/${linearId}/commits/${head}`)).json()) as { files: Array<{ path: string }> }
    const file = detail.files[0]?.path ?? 'a.txt'
    const chunkReply = 'This part reorganises the fixture steps without naming a specific commit.'
    const reduceReply = JSON.stringify({
      answer: 'The range advances the linear fixture through 44 scripted steps, changing one file per step.',
      citations: [{ sha: head, files: [file] }],
      confidence: 'high',
      insufficient: false,
    })
    const fake = await startFakeProvider([chunkReply, chunkReply, chunkReply, reduceReply])
    process.env.LLM_API_KEY = 'fake-key'
    process.env.LLM_BASE_URL = fake.baseUrl
    process.env.LLM_MODEL = 'fake-model'
    try {
      const { events } = await summarize(linearId, { from: linearShas.at(-1)!, to: head })
      const final = finalOf(events)
      expect(final.mode).toBe('map-reduce')
      expect(final.aiMode).toBe('ai')
      expect(final.text).toContain('linear fixture')
    } finally {
      await fake.close()
    }
  })

  it('describes merge commits inside the range as merges', async () => {
    const repoId = mergeId
    const { events } = await summarize(repoId, { from: mergeSha.C!, to: mergeSha.M! })
    const final = finalOf(events)
    expect(final.merges).toEqual([{ sha: mergeSha.M, subject: 'M: merge feat/x' }])
    expect(final.text.toLowerCase()).toContain('merge')
    expect(final.citations.some((citation) => citation.sha === mergeSha.M)).toBe(true)
  })

  it('rejects empty, backwards and unknown ranges', async () => {
    const repoId = mergeId
    const same = await summarize(repoId, { from: mergeSha.A!, to: mergeSha.A! })
    expect(same.status).toBe(400)
    expect(JSON.parse(same.text).error.code).toBe('RANGE_EMPTY')

    const backwards = await summarize(repoId, { from: mergeSha.M!, to: mergeSha.A! })
    expect(backwards.status).toBe(400)
    expect(JSON.parse(backwards.text).error.code).toBe('RANGE_NOT_ANCESTOR')

    const unknown = await summarize(repoId, { from: 'nope', to: mergeSha.M! })
    expect(unknown.status).toBe(400)
    expect(JSON.parse(unknown.text).error.code).toBe('RANGE_INVALID')
  })

  it('stops summarizing when the client aborts', async () => {
    const controller = new AbortController()
    controller.abort()
    const commits: CommitFact[] = [{
      sha: 'a'.repeat(40),
      parents: [],
      isMerge: false,
      author: { name: 'Raswar Test', email: 'test@raswar.dev' },
      date: '2024-01-01T00:00:00Z',
      subject: 'A: step',
      body: '',
      files: [{ path: 'a.txt', additions: 1, deletions: 0, status: 'A' }],
      stats: { files: 1, additions: 1, deletions: 0 },
    }]
    await expect(summarizeRange({ from: commits[0]!.sha, to: commits[0]!.sha, commits }, { signal: controller.signal })).rejects.toThrow(/abort/i)
  })

  it('caps embedded merge and commit lists while keeping full counts for deep ranges', async () => {
    const commits: CommitFact[] = Array.from({ length: 620 }, (_, index) => ({
      sha: index.toString(16).padStart(40, '0'),
      parents: index === 0 ? [] : [(index - 1).toString(16).padStart(40, '0')],
      isMerge: index % 10 === 0,
      author: { name: 'Raswar Test', email: 'test@raswar.dev' },
      date: '2024-01-01T00:00:00Z',
      subject: `${index}: step`,
      body: '',
      files: [{ path: 'file.txt', additions: 1, deletions: 0, status: 'M' }],
      stats: { files: 1, additions: 1, deletions: 0 },
    }))
    const progress: Array<{ stage: string }> = []
    const final = await summarizeRange(
      { from: commits.at(-1)!.sha, to: commits[0]!.sha, commits },
      { onProgress: (event) => progress.push(event) },
    )
    expect(final.count).toBe(620)
    expect(final.commits).toHaveLength(500)
    expect(final.commitsTruncated).toBe(true)
    expect(final.mergeCount).toBe(62)
    expect(final.merges).toHaveLength(50)
    expect(progress.filter((event) => event.stage === 'chunk').length).toBeLessThanOrEqual(20)
  })

  it('returns 404 for an unknown repository', async () => {
    const response = await fetch(`${url}/api/repos/missing/explain/range`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ from: 'a', to: 'b' }),
    })
    expect(response.status).toBe(404)
  })
})
