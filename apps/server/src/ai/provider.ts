import { llmConfig } from '../config'

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface GenerateOptions {
  retryDelayMs?: number
  timeoutMs?: number
  temperature?: number
  maxTokens?: number
  signal?: AbortSignal
}

export class LlmError extends Error {
  readonly code = 'LLM_UNAVAILABLE'

  constructor(message = 'The language model is unavailable.') {
    super(message)
    this.name = 'LlmError'
  }
}

class RetryableError extends Error {}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function endpoint(): { baseUrl: string; apiKey: string; model: string; timeoutMs: number } {
  const cfg = llmConfig()
  if (cfg.apiKey === '') throw new LlmError('No LLM API key is configured.')
  return { baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, model: cfg.model, timeoutMs: cfg.timeoutSeconds * 1000 }
}

async function postChat(body: unknown, timeoutMs: number, signal?: AbortSignal): Promise<Response> {
  const { baseUrl, apiKey } = endpoint()
  try {
    const timeout = AbortSignal.timeout(timeoutMs)
    return await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(body),
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    })
  } catch (error) {
    throw new RetryableError(error instanceof Error ? error.message : 'network failure')
  }
}

async function completeOnce(messages: ChatMessage[], options: GenerateOptions): Promise<string> {
  const cfg = endpoint()
  const body: Record<string, unknown> = { model: cfg.model, messages, stream: false, max_tokens: options.maxTokens ?? 2048 }
  if (options.temperature !== undefined) body.temperature = options.temperature
  const response = await postChat(body, options.timeoutMs ?? cfg.timeoutMs, options.signal)
  if (!response.ok) {
    if (response.status >= 500 || response.status === 429) throw new RetryableError(`provider status ${response.status}`)
    if (response.status === 400) {
      const detail = await response.text().catch(() => '')
      if (detail.includes('json_validate_failed')) throw new RetryableError('provider rejected generated json')
    }
    throw new LlmError(
      response.status === 401 || response.status === 403
        ? 'The language model rejected the credentials.'
        : 'The language model returned an error.',
    )
  }
  const payload = (await response.json().catch(() => {
    throw new RetryableError('invalid response envelope')
  })) as { choices?: Array<{ message?: { content?: unknown } }> }
  const content = payload.choices?.[0]?.message?.content
  if (typeof content !== 'string') throw new RetryableError('missing completion content')
  return content
}

/** One transport retry with backoff; auth and 4xx fail fast. */
async function complete(messages: ChatMessage[], options: GenerateOptions): Promise<string> {
  let lastError: unknown
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await completeOnce(messages, options)
    } catch (error) {
      lastError = error
      if (options.signal?.aborted) break
      if (error instanceof RetryableError && attempt === 0) {
        await sleep(options.retryDelayMs ?? 400)
        if (options.signal?.aborted) break
        continue
      }
      break
    }
  }
  throw lastError instanceof LlmError ? lastError : new LlmError()
}

function parseJson(text: string): unknown {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  return JSON.parse(cleaned) as unknown
}

export async function generateJson<T>(messages: ChatMessage[], options: GenerateOptions = {}): Promise<T> {
  const first = await complete(messages, options)
  try {
    return parseJson(first) as T
  } catch {
    const repair: ChatMessage[] = [
      ...messages,
      { role: 'assistant', content: first },
      { role: 'user', content: 'That was not valid JSON. Return ONLY a JSON object matching the requested schema, with no prose or code fences.' },
    ]
    const second = await complete(repair, options)
    try {
      return parseJson(second) as T
    } catch {
      throw new LlmError('The language model did not return valid JSON.')
    }
  }
}

export async function generateText(messages: ChatMessage[], options: GenerateOptions = {}): Promise<string> {
  return complete(messages, options)
}

export async function listModels(timeoutMs = 2500): Promise<string[]> {
  const cfg = endpoint()
  let response: Response
  try {
    response = await fetch(`${cfg.baseUrl}/models`, {
      headers: { authorization: `Bearer ${cfg.apiKey}` },
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch {
    throw new LlmError('The language model is unreachable.')
  }
  if (!response.ok) throw new LlmError('The language model is unreachable.')
  const payload = (await response.json().catch(() => {
    throw new LlmError('The provider returned an invalid model list.')
  })) as { data?: Array<{ id?: unknown }> }
  const models = (payload.data ?? [])
    .map((entry) => (typeof entry?.id === 'string' ? entry.id : undefined))
    .filter((id): id is string => id !== undefined)
  if (models.length === 0) throw new LlmError('The provider returned no models.')
  return models
}
