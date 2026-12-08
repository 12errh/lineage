import { createServer, type IncomingMessage, type Server } from 'node:http'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { buildApp } from '../src/app'
import { cachedJson } from '../src/ai/cache'
import { generateJson, LlmError } from '../src/ai/provider'
import { verifyAnswer } from '../src/ai/verify'
import { resetLlmOverride } from '../src/config'

type ChatReply = { status?: number; content?: string; delayMs?: number }
type ChatRequest = { auth: string | undefined; body: Record<string, unknown> }

interface FakeProvider {
  baseUrl: string
  chat: ChatRequest[]
  modelsCalls: number
  replies: ChatReply[]
  server: Server
  close(): Promise<void>
}

const env = { ...process.env }

async function startFake(): Promise<FakeProvider> {
  const replies: ChatReply[] = []
  const chat: ChatRequest[] = []
  const fake = { replies, chat, modelsCalls: 0 } as unknown as FakeProvider
  const server = createServer(async (req: IncomingMessage, res) => {
    const url = req.url ?? ''
    if (url.endsWith('/models')) {
      fake.modelsCalls += 1
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: [{ id: 'fake-model' }] }))
      return
    }
    if (!url.endsWith('/chat/completions')) {
      res.writeHead(404).end()
      return
    }
    let raw = ''
    for await (const chunk of req) raw += chunk
    chat.push({ auth: req.headers.authorization, body: JSON.parse(raw) as Record<string, unknown> })
    const reply = fake.replies.shift() ?? { content: '{"answer":"default","citations":[]}' }
    if (reply.delayMs) await new Promise((resolve) => setTimeout(resolve, reply.delayMs))
    const status = reply.status ?? 200
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(status >= 400 ? { error: { message: 'provider failure' } } : { choices: [{ message: { role: 'assistant', content: reply.content ?? '' } }] }))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  fake.baseUrl = `http://127.0.0.1:${port}/v1`
  fake.server = server
  fake.close = () => new Promise<void>((resolve) => server.close(() => resolve()))
  return fake
}

let primary: FakeProvider
let alternate: FakeProvider

beforeAll(async () => {
  primary = await startFake()
  alternate = await startFake()
})

afterAll(async () => {
  await primary.close()
  await alternate.close()
})

beforeEach(() => {
  process.env.LLM_BASE_URL = primary.baseUrl
  process.env.LLM_API_KEY = 'env-secret-key'
  process.env.LLM_MODEL = 'env-model'
  process.env.LLM_TIMEOUT = '5'
  primary.chat.length = 0
  primary.modelsCalls = 0
  primary.replies.length = 0
  alternate.chat.length = 0
  alternate.modelsCalls = 0
  alternate.replies.length = 0
})

afterEach(() => {
  process.env = { ...env }
  resetLlmOverride()
})

const messages = [{ role: 'user' as const, content: 'Summarise the change' }]

describe('generateJson', () => {
  it('parses a JSON completion and sends model and key without provider-side JSON mode', async () => {
    primary.replies = [{ content: '{"answer":"hello","citations":[]}' }]

    const result = await generateJson<{ answer: string }>(messages)

    expect(result.answer).toBe('hello')
    expect(primary.chat).toHaveLength(1)
    expect(primary.chat[0]?.auth).toBe('Bearer env-secret-key')
    expect(primary.chat[0]?.body).toMatchObject({ model: 'env-model' })
    expect(primary.chat[0]?.body).not.toHaveProperty('response_format')
  })

  it('repairs exactly once when the response is not JSON', async () => {
    primary.replies = [{ content: 'not json at all' }, { content: '{"answer":"fixed"}' }]

    const result = await generateJson<{ answer: string }>(messages)

    expect(result.answer).toBe('fixed')
    expect(primary.chat).toHaveLength(2)
    const repair = primary.chat[1]?.body.messages as { role: string; content: string }[]
    expect(repair.at(-2)).toMatchObject({ role: 'assistant', content: 'not json at all' })
    expect(repair.at(-1)?.content).toMatch(/ONLY a JSON object/)
  })

  it('gives up after the single repair attempt', async () => {
    primary.replies = [{ content: 'still not json' }, { content: '{"broken":' }]

    await expect(generateJson(messages)).rejects.toMatchObject({ code: 'LLM_UNAVAILABLE' })
    expect(primary.chat).toHaveLength(2)
  })

  it('retries a 500 with backoff, then succeeds', async () => {
    primary.replies = [{ status: 500 }, { content: '{"answer":"recovered"}' }]
    const started = Date.now()

    const result = await generateJson<{ answer: string }>(messages, { retryDelayMs: 25 })

    expect(result.answer).toBe('recovered')
    expect(primary.chat).toHaveLength(2)
    expect(Date.now() - started).toBeGreaterThanOrEqual(20)
  })

  it('surfaces provider exhaustion as LLM_UNAVAILABLE after one retry', async () => {
    primary.replies = [{ status: 500 }, { status: 503 }]

    await expect(generateJson(messages, { retryDelayMs: 5 })).rejects.toBeInstanceOf(LlmError)
    expect(primary.chat).toHaveLength(2)
  })
})

describe('cachedJson', () => {
  it('reuses a cached answer without a second provider request', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'lineage-cache-'))
    process.env.CACHE_DIR = dir
    primary.replies = [{ content: '{"answer":"cached","citations":[]}' }]
    const produce = () => generateJson<{ answer: string }>(messages)
    try {
      const first = await cachedJson('summarise-1', produce)
      const second = await cachedJson('summarise-1', produce)

      expect(first).toMatchObject({ cached: false, value: { answer: 'cached' } })
      expect(second).toMatchObject({ cached: true, value: { answer: 'cached' } })
      expect(primary.chat).toHaveLength(1)
      const file = JSON.parse(await readFile(join(dir, 'llm-cache.json'), 'utf8')) as { entries: Record<string, unknown> }
      expect(Object.keys(file.entries)).toHaveLength(1)
    } finally {
      delete process.env.CACHE_DIR
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe('verifyAnswer', () => {
  const sha = 'a'.repeat(40)
  const fakeSha = 'b'.repeat(40)
  const facts = { shas: [sha], filesBySha: { [sha]: ['src/core.ts', 'src/util.ts'] } }

  it('drops a fabricated SHA and a fabricated path but keeps real citations', () => {
    const result = verifyAnswer(
      {
        answer: 'The change touches `src/core.ts`.',
        citations: [
          { sha, files: ['src/core.ts', 'src/ghost.ts'] },
          { sha: fakeSha, files: ['src/core.ts'] },
        ],
        confidence: 'high',
        insufficient: false,
      },
      facts,
      'What changed?',
    )

    expect(result.citations).toEqual([{ sha, files: ['src/core.ts'] }])
    expect(result.confidence).toBe('high')
    expect(result.insufficient).toBe(false)
  })

  it('removes sentences with unverified paths or hex tokens and lowers confidence', () => {
    const result = verifyAnswer(
      {
        answer: 'The change touches `src/core.ts`. A secret lives in `private/key.ts`. Commit bbbbbbb adds it.',
        citations: [{ sha, files: ['src/core.ts'] }],
        confidence: 'high',
        insufficient: false,
      },
      facts,
      'What changed?',
    )

    expect(result.answer).toContain('`src/core.ts`')
    expect(result.answer).not.toContain('private/key.ts')
    expect(result.answer).not.toContain('bbbbbbb')
    expect(result.confidence).toBe('low')
  })

  it('marks a factual answer insufficient when no citation survives', () => {
    const result = verifyAnswer(
      {
        answer: 'It changed the build.',
        citations: [{ sha: fakeSha, files: ['src/core.ts'] }],
        confidence: 'high',
        insufficient: false,
      },
      facts,
      'Who changed the build?',
    )

    expect(result.citations).toEqual([])
    expect(result.insufficient).toBe(true)
    expect(result.reason).toBe('no_verified_citations')
  })
})

describe('settings and health', () => {
  it('applies a runtime override to the next request and never leaks keys', async () => {
    const app = await buildApp()
    try {
      const before = await app.inject({ method: 'GET', url: '/api/health' })
      expect(before.json().llm).toMatchObject({ configured: true, model: 'env-model', reachable: true, keySource: 'env', overridden: false })
      expect(before.body).not.toContain('env-secret-key')

      const put = await app.inject({
        method: 'PUT',
        url: '/api/settings/llm',
        payload: { baseUrl: alternate.baseUrl, model: 'runtime-model', apiKey: 'runtime-key' },
      })
      expect(put.statusCode).toBe(200)
      expect(put.json().llm).toMatchObject({ model: 'runtime-model', reachable: true, keySource: 'settings', overridden: true })
      expect(put.body).not.toContain('runtime-key')
      expect(put.body).not.toContain('env-secret-key')

      primary.replies = [{ content: '{"answer":"wrong provider"}' }]
      alternate.replies = [{ content: '{"answer":"new provider"}' }]
      const generated = await generateJson<{ answer: string }>(messages)
      expect(generated.answer).toBe('new provider')
      expect(primary.chat).toHaveLength(0)
      expect(alternate.chat[0]?.auth).toBe('Bearer runtime-key')
      expect(alternate.chat[0]?.body.model).toBe('runtime-model')

      const after = await app.inject({ method: 'GET', url: '/api/health' })
      expect(after.json().llm).toMatchObject({ model: 'runtime-model', reachable: true, keySource: 'settings', overridden: true })
      expect(after.body).not.toContain('runtime-key')

      const reset = await app.inject({ method: 'DELETE', url: '/api/settings/llm' })
      expect(reset.statusCode).toBe(200)
      expect(reset.json().llm).toMatchObject({ configured: true, model: 'env-model', reachable: true, keySource: 'env', overridden: false })
      expect(reset.body).not.toContain('runtime-key')
      expect(reset.body).not.toContain('env-secret-key')

      primary.replies = [{ content: '{"answer":"env again"}' }]
      const reverted = await generateJson<{ answer: string }>(messages)
      expect(reverted.answer).toBe('env again')
      expect(primary.chat[0]?.auth).toBe('Bearer env-secret-key')
      expect(primary.chat[0]?.body.model).toBe('env-model')
    } finally {
      await app.close()
    }
  })

  it('keeps the .env key when Settings changes only the provider and model', async () => {
    const app = await buildApp()
    try {
      const put = await app.inject({
        method: 'PUT',
        url: '/api/settings/llm',
        payload: { baseUrl: alternate.baseUrl, model: 'runtime-model' },
      })
      expect(put.statusCode).toBe(200)
      expect(put.json().llm).toMatchObject({ configured: true, keySource: 'env', overridden: true })

      primary.replies = [{ content: '{"answer":"unused"}' }]
      alternate.replies = [{ content: '{"answer":"env key on alternate"}' }]
      const generated = await generateJson<{ answer: string }>(messages)
      expect(generated.answer).toBe('env key on alternate')
      expect(primary.chat).toHaveLength(0)
      expect(alternate.chat[0]?.auth).toBe('Bearer env-secret-key')
    } finally {
      await app.close()
    }
  })

  it('lets a user add a key through Settings when the deployment has none', async () => {
    delete process.env.LLM_API_KEY
    const app = await buildApp()
    try {
      const before = await app.inject({ method: 'GET', url: '/api/health' })
      expect(before.json().llm).toMatchObject({ configured: false, keySource: 'none', overridden: false })

      const put = await app.inject({
        method: 'PUT',
        url: '/api/settings/llm',
        payload: { baseUrl: alternate.baseUrl, model: 'runtime-model', apiKey: 'user-key' },
      })
      expect(put.statusCode).toBe(200)
      expect(put.json().llm).toMatchObject({ configured: true, keySource: 'settings', overridden: true })
      expect(put.body).not.toContain('user-key')

      alternate.replies = [{ content: '{"answer":"user key"}' }]
      const generated = await generateJson<{ answer: string }>(messages)
      expect(generated.answer).toBe('user key')
      expect(alternate.chat[0]?.auth).toBe('Bearer user-key')
    } finally {
      await app.close()
    }
  })

  it('lists provider models through the server and rejects malformed settings', async () => {
    const app = await buildApp()
    try {
      const models = await app.inject({ method: 'GET', url: '/api/settings/llm/models' })
      expect(models.statusCode).toBe(200)
      expect(models.json()).toEqual({ models: ['fake-model'] })

      const empty = await app.inject({ method: 'PUT', url: '/api/settings/llm', payload: { model: 'x' } })
      expect(empty.statusCode).toBe(400)
      const badUrl = await app.inject({ method: 'PUT', url: '/api/settings/llm', payload: { baseUrl: 'not-a-url', model: 'x' } })
      expect(badUrl.statusCode).toBe(400)
    } finally {
      await app.close()
    }
  })

  it('reports an unconfigured LLM without probing the network', async () => {
    delete process.env.LLM_API_KEY
    const app = await buildApp()
    try {
      const response = await app.inject({ method: 'GET', url: '/api/health' })
      expect(response.json().llm).toMatchObject({ configured: false, reachable: false, keySource: 'none', overridden: false })
      expect(primary.modelsCalls).toBe(0)
    } finally {
      await app.close()
    }
  })
})
