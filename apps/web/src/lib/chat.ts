import type { ChatResponse, ChatScope } from '@raswar/shared'
import type { ChatAnswer, Part, Scope } from './ai'

const METHOD: Record<ChatResponse['mode'], string> = {
  ai: 'model + verified citations',
  heuristic: 'heuristic from git facts',
  insufficient: 'evidence checked, no model call',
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
    for (const file of citation.files.slice(0, 2)) parts.push({ cite: file, type: 'file' })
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
      return {
        kind: 'insufficient',
        parts: [body?.error?.message ?? 'The chat request failed. Retry in a moment.'],
        searched: 0,
        method: 'request failed',
        usedModel: false,
        scopeLabel: label(scope),
      }
    }
    const body = (await response.json()) as ChatResponse
    return {
      kind: body.insufficient ? 'insufficient' : 'answer',
      parts: toParts(body),
      searched: body.searched,
      method: METHOD[body.mode],
      usedModel: body.mode === 'ai',
      scopeLabel: label(scope),
    }
  } catch {
    return {
      kind: 'insufficient',
      parts: ['The server is unreachable. Check that the API is running.'],
      searched: 0,
      method: 'request failed',
      usedModel: false,
      scopeLabel: label(scope),
    }
  }
}

export type { ChatScope }
