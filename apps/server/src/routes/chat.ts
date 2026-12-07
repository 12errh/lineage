import type { FastifyInstance } from 'fastify'
import type { ChatScope } from '@raswar/shared'
import type { CommitFact } from '../core/gitFacts'
import type { ModuleInfo } from '@raswar/shared'
import { answerScoped, MAX_QUESTION } from '../core/chat'
import { AppError } from '../errors'
import type { RepoStore } from '../repos/store'

interface ChatBody {
  question?: unknown
  scope?: unknown
}

function isScope(value: unknown): value is ChatScope {
  if (typeof value !== 'object' || value === null) return false
  const kind = (value as { kind?: unknown }).kind
  if (kind === 'global') return true
  if (kind === 'commit') return typeof (value as { sha?: unknown }).sha === 'string'
  if (kind === 'module') return typeof (value as { id?: unknown }).id === 'string'
  return false
}

export async function chatRoutes(app: FastifyInstance, options: { store: RepoStore }) {
  app.post('/api/repos/:id/chat', async (request) => {
    const { id } = request.params as { id: string }
    const body = (request.body ?? {}) as ChatBody

    if (typeof body.question !== 'string' || body.question.trim() === '' || body.question.length > MAX_QUESTION) {
      throw new AppError('BAD_REQUEST', 'Ask a question between 1 and 1000 characters.')
    }
    if (!isScope(body.scope)) throw new AppError('BAD_REQUEST', 'Send a valid chat scope.')
    const scope = body.scope

    const facts = await options.store.facts(id)
    if (!facts) throw new AppError('NOT_READY', 'This repository is still being processed.')

    let commit: CommitFact | undefined
    let module: ModuleInfo | undefined
    let graph

    if (scope.kind === 'commit') {
      const sha = scope.sha.trim().toLowerCase()
      if (!/^[0-9a-f]{7,40}$/.test(sha)) throw new AppError('BAD_REQUEST', 'Send a commit SHA.')
      commit = facts.commits.find((candidate) => candidate.sha === sha || candidate.sha.startsWith(sha))
      if (!commit) throw new AppError('COMMIT_NOT_FOUND', 'That commit is not in this repository.')
    }

    if (scope.kind === 'module') {
      graph = await options.store.moduleGraph(id)
      if (!graph) throw new AppError('NOT_READY', 'This repository is still being processed.')
      module = graph.modules.find((candidate) => candidate.id === scope.id)
      if (!module) throw new AppError('MODULE_NOT_FOUND', 'That module is not part of this repository graph.')
    }

    return answerScoped({
      facts,
      graph,
      scope,
      commit,
      module,
      question: body.question.trim(),
    })
  })
}
