import type { FastifyInstance } from 'fastify'
import type { ChatScope } from '@raswar/shared'
import type { CommitFact } from '../core/gitFacts'
import type { ModuleInfo } from '@raswar/shared'
import { answerScoped, authorOverviewAnswer, isSummaryQuestion, MAX_QUESTION, overviewCommits, searchPhrase, type Retrieved } from '../core/chat'
import { pickaxeNeedle } from '../core/pickaxe'
import { RangeError, resolveRange, type ResolvedRange } from '../core/range'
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
  if (kind === 'range') {
    return 'from' in value && 'to' in value
      && typeof value.from === 'string' && typeof value.to === 'string'
      && value.from !== '' && value.to !== ''
  }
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
    let range: ResolvedRange | undefined
    let graph
    let retrieved: Retrieved | undefined

    if (scope.kind === 'range') {
      try {
        range = await resolveRange(options.store.repoDir(id), facts, scope.from, scope.to)
      } catch (error) {
        if (error instanceof RangeError) throw new AppError(error.code, error.message)
        throw error
      }
    }

    if (scope.kind === 'commit') {
      const sha = scope.sha.trim().toLowerCase()
      if (!/^[0-9a-f]{7,40}$/.test(sha)) throw new AppError('BAD_REQUEST', 'Send a commit SHA.')
      const found = facts.commits.find((candidate) => candidate.sha === sha || candidate.sha.startsWith(sha))
      if (!found) throw new AppError('COMMIT_NOT_FOUND', 'That commit is not in this repository.')
      commit = options.store.isMetaOnly(id)
        ? await options.store.commitFact(id, found.sha) ?? found
        : found
    }

    if (scope.kind === 'module') {
      graph = await options.store.moduleGraph(id)
      if (!graph) throw new AppError('NOT_READY', 'This repository is still being processed.')
      module = graph.modules.find((candidate) => candidate.id === scope.id)
      if (!module) throw new AppError('MODULE_NOT_FOUND', 'That module is not part of this repository graph.')
    }

    if (scope.kind === 'global') {
      if (isSummaryQuestion(body.question)) retrieved = { commits: overviewCommits(facts), via: 'overview' }
      if (!retrieved) {
        const authorOverview = authorOverviewAnswer(body.question, facts)
        if (authorOverview) return authorOverview
      }
      if (!retrieved) {
        const needle = pickaxeNeedle(body.question)
        if (needle) {
          const sha = await options.store.pickaxe(id, needle, facts.repo.defaultBranch)
          const hit = sha ? facts.commits.find((candidate) => candidate.sha === sha) : undefined
          if (hit) retrieved = { commits: [hit], via: 'pickaxe', needle }
        }
      }
      if (!retrieved) {
        const phrase = searchPhrase(body.question)
        if (phrase) {
          let hits = (await options.store.search(id, phrase, 8)) ?? []
          if (hits.length === 0) hits = (await options.store.search(id, phrase, 8, 'OR')) ?? []
          const bySha = new Map(facts.commits.map((candidate) => [candidate.sha, candidate]))
          const commits = hits
            .map((hit) => bySha.get(hit.sha))
            .filter((candidate): candidate is CommitFact => candidate !== undefined)
          if (commits.length > 0) retrieved = { commits, via: 'search' }
        }
      }
      if (!retrieved) {
        return {
          answer: 'No commit in this repository matches the question, so nothing was sent to the model.',
          citations: [],
          insufficient: true,
          reason: 'no_repository_evidence',
          mode: 'insufficient',
          searched: facts.commits.length,
        }
      }
    }

    return answerScoped({
      facts,
      graph,
      scope,
      commit,
      module,
      range,
      retrieved,
      searched: facts.commits.length,
      question: body.question.trim(),
    })
  })
}
