import type { ChatResponse, ChatScope } from '@raswar/shared'

export type Cite = { cite: string; type: 'sha' | 'file' | 'module'; commit?: string }
export type Part = string | Cite
export type Scope = { kind: 'global' } | { kind: 'commit'; sha: string } | { kind: 'module'; id: string } | { kind: 'range'; from: string; to: string }
export interface ChatCitation {
  sha: string
  files: string[]
}

export interface ChatAnswer {
  kind: 'answer' | 'insufficient'
  text: string
  parts: Part[]
  citations: ChatCitation[]
  searched: number
  method: string
  usedModel: boolean
  scopeLabel: string
}

export const SUGGESTIONS: Record<Scope['kind'], string[]> = {
  global: ['When was SIGHUP handling added?', 'Who wrote the rate limiter?', 'When was Redis support introduced?', "What's the weather in Berlin?"],
  commit: ['Why was this change made?', 'Which files did it touch?', 'What could this break?', 'Who is the CEO?'],
  module: ['What does this module do?', 'What depends on it?', 'What breaks if I change it?', 'Is it GDPR compliant?'],
  range: ['What changed in this range?', 'What is the risk in these commits?', 'Which files changed most?', 'Was anything unrelated mixed in?'],
}

const METHOD: Record<ChatResponse['mode'], string> = {
  ai: 'model + verified citations',
  heuristic: 'heuristic from git facts',
  insufficient: 'no answer in the evidence',
}

function label(scope: Scope): string {
  if (scope.kind === 'global') return 'whole repository'
  if (scope.kind === 'commit') return `commit ${scope.sha.slice(0, 7)}`
  if (scope.kind === 'range') return `range ${scope.from.slice(0, 7)}..${scope.to.slice(0, 7)}`
  return `module ${scope.id}`
}

function toParts(body: ChatResponse): Part[] {
  const parts: Part[] = [body.answer.trim()]
  const cited = body.citations.slice(0, 4)
  if (cited.length > 0) parts.push(' ')
  for (const citation of cited) {
    parts.push({ cite: citation.sha, type: 'sha' })
    for (const file of citation.files.slice(0, 2)) parts.push({ cite: file, type: 'file', commit: citation.sha })
    parts.push(' ')
  }
  return parts
}

export async function ask(question: string, scope: Scope, repoId: string): Promise<ChatAnswer> {
  try {
    const response = await fetch(`/api/repos/${repoId}/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question, scope }),
    })
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null
      const text = body?.error?.message ?? 'The chat request failed. Retry in a moment.'
      return {
        kind: 'insufficient',
        text,
        parts: [text],
        citations: [],
        searched: 0,
        method: 'request failed',
        usedModel: false,
        scopeLabel: label(scope),
      }
    }
    const body = (await response.json()) as ChatResponse
    return {
      kind: body.insufficient ? 'insufficient' : 'answer',
      text: body.answer,
      parts: toParts(body),
      citations: body.citations,
      searched: body.searched,
      method: METHOD[body.mode],
      usedModel: body.mode === 'ai',
      scopeLabel: label(scope),
    }
  } catch {
    const text = 'The server is unreachable. Check that the API is running.'
    return {
      kind: 'insufficient',
      text,
      parts: [text],
      citations: [],
      searched: 0,
      method: 'request failed',
      usedModel: false,
      scopeLabel: label(scope),
    }
  }
}

export type { ChatScope }
