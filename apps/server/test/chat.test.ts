import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ChatResponse, CommitsResponse, ModuleGraphResponse } from '@raswar/shared'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app'
import { resetLlmOverride } from '../src/config'
import { makeLinearRepo, makeMultilangRepo } from './fixtures/makeRepo'

let base: string
let repoPath: string
let repoCacheDir: string
let cacheDir: string
let url: string
let close: () => Promise<void>
let repoId: string
let headSha: string
let rangeRepoId: string
let rangeRoot: string
let rangeHead: string
let moduleId: string
let moduleFiles: string[]

async function startFakeProvider(replies: string[]): Promise<{ baseUrl: string; chat: () => number; close: () => Promise<void> }> {
  const state = { chat: 0 }
  const server = createServer(async (req, res) => {
    if (!(req.url ?? '').endsWith('/chat/completions')) {
      res.writeHead(404).end()
      return
    }
    let raw = ''
    for await (const chunk of req) raw += chunk
    state.chat += 1
    const content = replies.shift() ?? '{"answer":"fallback","citations":[]}'
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    chat: () => state.chat,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

async function ask(body: { question: string; scope: unknown }, id = repoId): Promise<{ status: number; body: ChatResponse & { error?: { code: string } } }> {
  const response = await fetch(`${url}/api/repos/${id}/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  return { status: response.status, body: (await response.json()) as ChatResponse & { error?: { code: string } } }
}

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'raswar-chat-'))
  repoPath = makeMultilangRepo(base)
  repoCacheDir = await mkdtemp(join(tmpdir(), 'raswar-chat-repos-'))
  process.env.CACHE_DIR = repoCacheDir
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

  const modules = (await (await fetch(`${url}/api/repos/${repoId}/modules`)).json()) as ModuleGraphResponse
  const picked = modules.modules.find((module) => module.id === 'app')
  if (!picked) throw new Error('no app module')
  moduleId = picked.id
  moduleFiles = picked.files

  const rangePath = makeLinearRepo(base, 4)
  const rangeCreated = (await (
    await fetch(`${url}/api/repos`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: `file://${rangePath}` }),
    })
  ).json()) as { repoId?: string }
  if (!rangeCreated.repoId) throw new Error('no range repo id')
  rangeRepoId = rangeCreated.repoId
  for (let attempt = 0; attempt < 400; attempt += 1) {
    const snapshot = (await (await fetch(`${url}/api/repos/${rangeRepoId}`)).json()) as { status: string }
    if (snapshot.status === 'ready') break
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  const rangeGraph = (await (await fetch(`${url}/api/repos/${rangeRepoId}/commits`)).json()) as CommitsResponse
  const rangeFirst = rangeGraph.rows[rangeGraph.rows.length - 1]
  if (!rangeFirst) throw new Error('no range root')
  rangeRoot = rangeFirst.sha
  rangeHead = rangeGraph.headSha
})

afterAll(async () => {
  await close?.()
  await rm(base, { recursive: true, force: true })
})

beforeEach(async () => {
  cacheDir = await mkdtemp(join(tmpdir(), 'raswar-chat-cache-'))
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
  delete process.env.LLM_MODEL
  await rm(cacheDir, { recursive: true, force: true })
})

describe('POST /api/repos/:id/chat, scoped', () => {
  it('commit scope answers only with citations from that commit', async () => {
    const provider = await startFakeProvider([
      JSON.stringify({
        answer: 'This commit adds the store import and an alias.',
        citations: [
          { sha: headSha, files: ['app/src/main.ts'] },
          { sha: 'f'.repeat(40), files: ['app/src/main.ts'] },
        ],
        confidence: 'high',
        insufficient: false,
      }),
    ])
    process.env.LLM_API_KEY = 'fake-key'
    process.env.LLM_BASE_URL = provider.baseUrl
    process.env.LLM_MODEL = 'fake-model'

    try {
      const { status, body } = await ask({ question: 'What changed in this commit?', scope: { kind: 'commit', sha: headSha } })
      expect(status).toBe(200)
      expect(body.insufficient).toBe(false)
      expect(body.mode).toBe('ai')
      expect(provider.chat()).toBe(1)
      expect(body.citations).toEqual([{ sha: headSha, files: ['app/src/main.ts'] }])
      expect(body.answer).toContain('store import')
    } finally {
      await provider.close()
    }
  })

  it('module scope keeps only files owned by that module', async () => {
    const provider = await startFakeProvider([
      JSON.stringify({
        answer: 'The app module boots the store and exposes an alias.',
        citations: [
          { sha: headSha, files: [moduleFiles[0], 'outside/owned.txt'] },
          { sha: 'a'.repeat(40), files: [moduleFiles[0]] },
        ],
        confidence: 'high',
        insufficient: false,
      }),
    ])
    process.env.LLM_API_KEY = 'fake-key'
    process.env.LLM_BASE_URL = provider.baseUrl
    process.env.LLM_MODEL = 'fake-model'

    try {
      const { status, body } = await ask({ question: 'What does this module contain?', scope: { kind: 'module', id: moduleId } })
      expect(status).toBe(200)
      expect(body.insufficient).toBe(false)
      expect(body.citations).toHaveLength(1)
      expect(body.citations[0]?.sha).toBe(headSha)
      for (const file of body.citations[0]?.files ?? []) expect(moduleFiles).toContain(file)
    } finally {
      await provider.close()
    }
  })

  it('range scope cites only commits inside the resolved range', async () => {
    process.env.CACHE_DIR = repoCacheDir
    try {
      const { status, body } = await ask({
        question: 'What changed in this range?',
        scope: { kind: 'range', from: rangeRoot, to: rangeHead },
      }, rangeRepoId)
      expect(status, JSON.stringify(body)).toBe(200)
      expect(body.insufficient).toBe(false)
      expect(body.mode).toBe('heuristic')
      expect(body.answer.toLowerCase()).toContain('range')
      const shas = body.citations.map((citation) => citation.sha)
      expect(shas.length).toBeGreaterThan(0)
      expect(shas).toContain(rangeHead)
      expect(shas).not.toContain(rangeRoot)
    } finally {
      process.env.CACHE_DIR = cacheDir
    }
  })

  it('refuses a scoped question with no matching evidence without calling the model', async () => {
    const provider = await startFakeProvider([])
    process.env.LLM_API_KEY = 'fake-key'
    process.env.LLM_BASE_URL = provider.baseUrl
    process.env.LLM_MODEL = 'fake-model'

    try {
      const { status, body } = await ask({
        question: 'How does the Kafka consumer handle rebalances?',
        scope: { kind: 'commit', sha: headSha },
      })
      expect(status).toBe(200)
      expect(body.insufficient).toBe(true)
      expect(body.mode).toBe('insufficient')
      expect(body.reason).toBe('no_scoped_evidence')
      expect(provider.chat()).toBe(0)
    } finally {
      await provider.close()
    }
  })

  it('falls back to facts, with a real citation, when no model is configured', async () => {
    const { status, body } = await ask({ question: 'What changed in this commit?', scope: { kind: 'commit', sha: headSha } })
    expect(status).toBe(200)
    expect(body.insufficient).toBe(false)
    expect(body.mode).toBe('heuristic')
    expect(body.answer.length).toBeGreaterThan(20)
    expect(body.citations[0]?.sha).toBe(headSha)
  })

  it('answers an author question from git facts when no model is configured', async () => {
    const { status, body } = await ask({ question: 'Who authored it and when?', scope: { kind: 'commit', sha: headSha } })
    expect(status).toBe(200)
    expect(body.insufficient).toBe(false)
    expect(body.mode).toBe('heuristic')
    expect(body.answer).toContain('Raswar Test')
    expect(body.answer).toMatch(/authored by .+ on /)
    expect(body.citations[0]?.sha).toBe(headSha)
  })

  it('answers a misspelled author question directly from the commit', async () => {
    const { status, body } = await ask({ question: 'Who auther this commit?', scope: { kind: 'commit', sha: headSha } })
    expect(status).toBe(200)
    expect(body.insufficient).toBe(false)
    expect(body.mode).toBe('heuristic')
    expect(body.answer).toContain('Raswar Test')
    expect(body.answer).toContain(headSha.slice(0, 7))
    expect(body.citations[0]?.sha).toBe(headSha)
  })

  it('refuses a why question when the commit message states no reason', async () => {
    const { status, body } = await ask({ question: 'Why was this change made?', scope: { kind: 'commit', sha: headSha } })
    expect(status).toBe(200)
    expect(body.insufficient).toBe(true)
    expect(body.reason).toBe('no_stated_reason')
    expect(body.mode).toBe('insufficient')
  })

  it('answers who changed a module from the commit authors', async () => {
    const { status, body } = await ask({ question: 'Who changed this module?', scope: { kind: 'module', id: moduleId } })
    expect(status).toBe(200)
    expect(body.insufficient).toBe(false)
    expect(body.mode).toBe('heuristic')
    expect(body.answer).toContain('Raswar Test')
    expect(body.citations.length).toBeGreaterThan(0)
  })

  it('rejects an empty question and an unknown scope target', async () => {
    const empty = await ask({ question: '  ', scope: { kind: 'commit', sha: headSha } })
    expect(empty.status).toBe(400)

    const unknownModule = await ask({ question: 'What files?', scope: { kind: 'module', id: 'nope' } })
    expect(unknownModule.status).toBe(404)
    expect(unknownModule.body.error?.code).toBe('MODULE_NOT_FOUND')
  })
})
