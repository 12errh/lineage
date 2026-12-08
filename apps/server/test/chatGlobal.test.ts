import { createServer } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ChatResponse, CommitsResponse } from '@raswar/shared'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app'
import { resetLlmOverride } from '../src/config'
import { makeLinearRepo } from './fixtures/makeRepo'

let base: string
let repoPath: string
let cacheDir: string
let url: string
let close: () => Promise<void>
let repoId: string
let sha7: string
let sha33: string
let sha45: string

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

async function ask(question: string): Promise<{ status: number; body: ChatResponse }> {
  const response = await fetch(`${url}/api/repos/${repoId}/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ question, scope: { kind: 'global' } }),
  })
  return { status: response.status, body: (await response.json()) as ChatResponse }
}

beforeAll(async () => {
  base = await mkdtemp(join(tmpdir(), 'raswar-chat-global-'))
  repoPath = makeLinearRepo(base, 45)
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
  const find = (subject: string) => {
    const row = graph.rows.find((candidate) => candidate.subject === subject)
    if (!row) throw new Error(`missing ${subject}`)
    return row.sha
  }
  sha7 = find('7: step 7')
  sha33 = find('33: step 33')
  sha45 = find('45: step 45')
}, 30000)

afterAll(async () => {
  await close?.()
  await rm(base, { recursive: true, force: true })
})

beforeEach(async () => {
  cacheDir = await mkdtemp(join(tmpdir(), 'raswar-chat-global-cache-'))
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

describe('POST /api/repos/:id/chat, repository scope', () => {
  it('resolves "when was X added" through pickaxe and cites that commit', async () => {
    const provider = await startFakeProvider([
      JSON.stringify({
        answer: 'The value was introduced in step 7.',
        citations: [{ sha: sha7, files: ['step-7.txt'] }],
        confidence: 'high',
        insufficient: false,
      }),
    ])
    process.env.LLM_API_KEY = 'fake-key'
    process.env.LLM_BASE_URL = provider.baseUrl
    process.env.LLM_MODEL = 'fake-model'

    try {
      const { status, body } = await ask('When was value 7 added?')
      expect(status).toBe(200)
      expect(body.insufficient).toBe(false)
      expect(body.mode).toBe('ai')
      expect(provider.chat()).toBe(1)
      expect(body.citations).toEqual([{ sha: sha7, files: ['step-7.txt'] }])
      expect(body.searched).toBe(45)
    } finally {
      await provider.close()
    }
  })

  it('answers a keyword question through MiniSearch without a model', async () => {
    const { status, body } = await ask('What changed in step 33?')
    expect(status).toBe(200)
    expect(body.insufficient).toBe(false)
    expect(body.mode).toBe('heuristic')
    expect(body.citations[0]?.sha).toBe(sha33)
    expect(body.searched).toBe(45)
  })

  it('refuses an out-of-scope question without calling the model', async () => {
    const provider = await startFakeProvider([])
    process.env.LLM_API_KEY = 'fake-key'
    process.env.LLM_BASE_URL = provider.baseUrl
    process.env.LLM_MODEL = 'fake-model'

    try {
      const { status, body } = await ask("What's the weather in Berlin?")
      expect(status).toBe(200)
      expect(body.insufficient).toBe(true)
      expect(body.mode).toBe('insufficient')
      expect(body.reason).toBe('no_repository_evidence')
      expect(provider.chat()).toBe(0)
    } finally {
      await provider.close()
    }
  })

  it('refuses a repository-identity question with no distinctive evidence', async () => {
    const provider = await startFakeProvider([])
    process.env.LLM_API_KEY = 'fake-key'
    process.env.LLM_BASE_URL = provider.baseUrl
    process.env.LLM_MODEL = 'fake-model'

    try {
      const { status, body } = await ask("What is the CEO's name of this project?")
      expect(status).toBe(200)
      expect(body.insufficient).toBe(true)
      expect(body.mode).toBe('insufficient')
      expect(body.reason).toBe('no_repository_evidence')
      expect(body.citations).toEqual([])
      expect(provider.chat()).toBe(0)
    } finally {
      await provider.close()
    }
  })

  it('propagates a model refusal instead of replacing it with closest matches', async () => {
    const provider = await startFakeProvider([
      JSON.stringify({
        answer: 'The evidence does not state why step 7 changed.',
        citations: [],
        confidence: 'low',
        insufficient: true,
      }),
    ])
    process.env.LLM_API_KEY = 'fake-key'
    process.env.LLM_BASE_URL = provider.baseUrl
    process.env.LLM_MODEL = 'fake-model'

    try {
      const { status, body } = await ask('Why was step 7 changed?')
      expect(status).toBe(200)
      expect(body.insufficient).toBe(true)
      expect(body.mode).toBe('ai')
      expect(body.answer).toContain('does not state why')
      expect(provider.chat()).toBe(1)
    } finally {
      await provider.close()
    }
  })

  it('refuses a why question from search facts when no commit states a reason', async () => {
    const { status, body } = await ask('Why was step 7 changed?')
    expect(status).toBe(200)
    expect(body.insufficient).toBe(true)
    expect(body.reason).toBe('no_stated_reason')
    expect(body.mode).toBe('insufficient')
  })

  it('summarizes the repository from an overview pack', async () => {
    const provider = await startFakeProvider([
      JSON.stringify({
        answer: 'This repository is a linear history of forty-five steps.',
        citations: [{ sha: sha45, files: [] }],
        confidence: 'high',
        insufficient: false,
      }),
    ])
    process.env.LLM_API_KEY = 'fake-key'
    process.env.LLM_BASE_URL = provider.baseUrl
    process.env.LLM_MODEL = 'fake-model'

    try {
      const { status, body } = await ask('Give me a summary of this repository')
      expect(status).toBe(200)
      expect(body.insufficient).toBe(false)
      expect(body.mode).toBe('ai')
      expect(provider.chat()).toBe(1)
      expect(body.citations).toEqual([{ sha: sha45, files: [] }])
    } finally {
      await provider.close()
    }
  })

  it('finds an author question through the content words only', async () => {
    const { status, body } = await ask('Who wrote step 7?')
    expect(status).toBe(200)
    expect(body.insufficient).toBe(false)
    expect(body.mode).toBe('heuristic')
    expect(body.citations.length).toBeGreaterThan(0)
  })

  it('answers who authored the repository from commit metadata without searching', async () => {
    const { status, body } = await ask('Who authored this repository?')
    expect(status).toBe(200)
    expect(body.insufficient).toBe(false)
    expect(body.mode).toBe('heuristic')
    expect(body.answer).toContain('Raswar Test')
    expect(body.citations.length).toBeGreaterThan(0)
  })

  it('answers a misspelled bare author question with repository authors and guidance', async () => {
    const { status, body } = await ask('Who auther this commit?')
    expect(status).toBe(200)
    expect(body.insufficient).toBe(false)
    expect(body.mode).toBe('heuristic')
    expect(body.answer).toContain('Raswar Test')
    expect(body.answer).toContain('select it')
  })

  it('falls back to an OR search when one keyword has no exact match', async () => {
    const { status, body } = await ask('What changed in step 7 widget?')
    expect(status).toBe(200)
    expect(body.insufficient).toBe(false)
    expect(body.citations.length).toBeGreaterThan(0)
  })

  it('drops a fabricated citation from the pickaxe answer and falls back to facts', async () => {
    const provider = await startFakeProvider([
      JSON.stringify({
        answer: 'It was added in a later step.',
        citations: [{ sha: sha33, files: ['step-33.txt'] }],
        confidence: 'high',
        insufficient: false,
      }),
    ])
    process.env.LLM_API_KEY = 'fake-key'
    process.env.LLM_BASE_URL = provider.baseUrl
    process.env.LLM_MODEL = 'fake-model'

    try {
      const { status, body } = await ask('When was value 7 added?')
      expect(status).toBe(200)
      expect(body.mode).toBe('heuristic')
      expect(body.citations[0]?.sha).toBe(sha7)
      expect(body.answer).toContain('step 7')
    } finally {
      await provider.close()
    }
  })
})
