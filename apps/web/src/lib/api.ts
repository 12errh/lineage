import type { CommitDetail, CommitsResponse, FileDiff } from '@raswar/shared'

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

export async function createRepo(url: string): Promise<{ repoId: string; cached: boolean }> {
  return body(await fetch('/api/repos', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url }) }))
}

export async function getRepo(repoId: string): Promise<RepoSnapshot> {
  return body(await fetch(`/api/repos/${encodeURIComponent(repoId)}`))
}

export async function getCommits(repoId: string): Promise<CommitsResponse> {
  return body(await fetch(`/api/repos/${encodeURIComponent(repoId)}/commits`))
}

export async function getCommitDetail(repoId: string, sha: string): Promise<CommitDetail> {
  return body(await fetch(`/api/repos/${encodeURIComponent(repoId)}/commits/${encodeURIComponent(sha)}`))
}

export async function getCommitDiff(repoId: string, sha: string, path: string): Promise<FileDiff> {
  return body(await fetch(`/api/repos/${encodeURIComponent(repoId)}/commits/${encodeURIComponent(sha)}/diff?path=${encodeURIComponent(path)}`))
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
}
