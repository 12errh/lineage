import type { AuthorsResponse, AvatarsResponse, CommitDetail, CommitsResponse, FileDiff, HealthResponse, InsightsResponse, LlmModelsResponse, LlmSettingsRequest, LlmSettingsResponse, ModuleGraphResponse, ModulePurpose, RangeSummaryResult, SearchResponse } from '@raswar/shared'

export class ApiError extends Error {
  readonly code: string
  readonly hint: string

  constructor(code: string, message: string, hint = '') {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.hint = hint
  }
}

async function body<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { error?: { code?: string; message?: string; hint?: string } } | null
    const error = payload?.error
    throw new ApiError(error?.code ?? 'NETWORK', error?.message ?? `request failed (${response.status})`, error?.hint ?? '')
  }
  return (await response.json()) as T
}

export async function getHealth(): Promise<HealthResponse> {
  return body(await fetch('/api/health'))
}

export async function getLlmModels(): Promise<LlmModelsResponse> {
  return body(await fetch('/api/settings/llm/models'))
}

export async function applyLlmSettings(settings: LlmSettingsRequest): Promise<LlmSettingsResponse> {
  return body(await fetch('/api/settings/llm', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(settings) }))
}

export async function resetLlmSettings(): Promise<LlmSettingsResponse> {
  return body(await fetch('/api/settings/llm', { method: 'DELETE' }))
}

export async function createRepo(url: string): Promise<{ repoId: string; cached: boolean }> {
  return body(await fetch('/api/repos', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url }) }))
}

export async function getRepo(repoId: string): Promise<RepoSnapshot> {
  return body(await fetch(`/api/repos/${encodeURIComponent(repoId)}`))
}

export async function deepenRepo(repoId: string): Promise<RepoSnapshot> {
  return body(await fetch(`/api/repos/${encodeURIComponent(repoId)}/deepen`, { method: 'POST' }))
}

export async function cancelRepo(repoId: string): Promise<{ cancelled: boolean }> {
  return body(await fetch(`/api/repos/${encodeURIComponent(repoId)}/cancel`, { method: 'POST' }))
}

export async function getAuthors(repoId: string): Promise<AuthorsResponse> {
  return body(await fetch(`/api/repos/${encodeURIComponent(repoId)}/authors`))
}

export async function getCommits(repoId: string, params?: Record<string, string>, signal?: AbortSignal): Promise<CommitsResponse> {
  const query = params && Object.keys(params).length > 0 ? `?${new URLSearchParams(params).toString()}` : ''
  return body(await fetch(`/api/repos/${encodeURIComponent(repoId)}/commits${query}`, { signal }))
}

export async function searchCommits(repoId: string, q: string, signal?: AbortSignal): Promise<SearchResponse> {
  return body(await fetch(`/api/repos/${encodeURIComponent(repoId)}/search?q=${encodeURIComponent(q)}&limit=20`, { signal }))
}

export async function getAvatars(repoId: string): Promise<AvatarsResponse> {
  return body(await fetch(`/api/repos/${encodeURIComponent(repoId)}/avatars`))
}

export async function getInsights(repoId: string): Promise<InsightsResponse> {
  return body(await fetch(`/api/repos/${encodeURIComponent(repoId)}/insights`))
}

export async function getModules(repoId: string): Promise<ModuleGraphResponse> {
  return body(await fetch(`/api/repos/${encodeURIComponent(repoId)}/modules`))
}

export async function getModulePurpose(repoId: string, moduleId: string): Promise<ModulePurpose> {
  return body(await fetch(`/api/repos/${encodeURIComponent(repoId)}/modules/purpose`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ moduleId }),
  }))
}

export interface Explanation {
  sha: string
  text: string
  citations: Array<{ sha: string; files: string[] }>
  mode: 'ai' | 'heuristic'
  confidence: 'high' | 'low'
  cached: boolean
}

/** SSE response: progress events are ignored, the last `final` event is the answer. */
export async function explainCommit(repoId: string, sha: string, signal?: AbortSignal): Promise<Explanation> {
  const response = await fetch(`/api/repos/${encodeURIComponent(repoId)}/explain/commit`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sha }),
    signal,
  })
  if (!response.ok) return body<never>(response)
  const text = await response.text()
  let final: Explanation | null = null
  for (const chunk of text.split('\n\n')) {
    const event = /^event: (.+)$/m.exec(chunk)?.[1]
    if (event !== 'final') continue
    const data = /^data: (.+)$/m.exec(chunk)?.[1]
    if (data) final = JSON.parse(data) as Explanation
  }
  if (!final) throw new ApiError('NETWORK', 'The explanation stream ended without a result.')
  return final
}

export async function getCommitDetail(repoId: string, sha: string): Promise<CommitDetail> {
  return body(await fetch(`/api/repos/${encodeURIComponent(repoId)}/commits/${encodeURIComponent(sha)}`))
}

export async function getCommitDiff(repoId: string, sha: string, path: string): Promise<FileDiff> {
  return body(await fetch(`/api/repos/${encodeURIComponent(repoId)}/commits/${encodeURIComponent(sha)}/diff?path=${encodeURIComponent(path)}`))
}

export interface RangeProgress {
  stage: string
  percent: number
  commits?: number
  index?: number
  total?: number
}

/** Mirrors the server's SSE range stream; progress is surfaced as it arrives. */
export async function explainRange(
  repoId: string,
  from: string,
  to: string,
  onProgress?: (progress: RangeProgress) => void,
  signal?: AbortSignal,
): Promise<RangeSummaryResult> {
  const response = await fetch(`/api/repos/${encodeURIComponent(repoId)}/explain/range`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ from, to }),
    signal,
  })
  if (!response.ok) return body<never>(response)
  if (!response.body) throw new ApiError('NETWORK', 'The summary stream is unavailable.')

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let final: RangeSummaryResult | undefined

  const handle = (chunk: string): void => {
    const event = /^event: (.+)$/m.exec(chunk)?.[1]
    const data = /^data: (.+)$/m.exec(chunk)?.[1]
    if (!event || !data) return
    if (event === 'progress') onProgress?.(JSON.parse(data) as RangeProgress)
    else if (event === 'final') final = JSON.parse(data) as RangeSummaryResult
    else if (event === 'error') {
      const payload = JSON.parse(data) as { code?: string; message?: string }
      throw new ApiError(payload.code ?? 'NETWORK', payload.message ?? 'The summary failed.')
    }
  }

  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let cut = buffer.indexOf('\n\n')
    while (cut >= 0) {
      const part = buffer.slice(0, cut)
      buffer = buffer.slice(cut + 2)
      if (part.trim()) handle(part)
      cut = buffer.indexOf('\n\n')
    }
  }
  if (buffer.trim()) handle(buffer)
  if (!final) throw new ApiError('NETWORK', 'The summary stream ended without a result.')
  return final
}

export interface RepoSnapshot {
  id: string
  url: string
  owner: string
  name: string
  status: 'queued' | 'cloning' | 'cloned' | 'ready' | 'error'
  defaultBranch?: string
  sizeBytes?: number
  commitCount?: number
  totalCommits?: number
  branchCount?: number
  shallow?: boolean
}
