import type { FastifyInstance, FastifyReply } from 'fastify'
import type { CommitDetail, CommitsResponse, FileDiff } from '@raswar/shared'
import { AppError, errorBody } from '../errors'
import { commitPatch } from '../core/diff'
import type { Facts } from '../core/gitFacts'
import { layoutLanes } from '../core/lanes'
import type { RepoStore } from '../repos/store'

interface RepoParams {
  id: string
}

interface CommitsQuery {
  limit?: string
  offset?: string
  q?: string
  branch?: string
  author?: string
  path?: string
  since?: string
  until?: string
}

interface CommitParams {
  id: string
  sha: string
}

interface DiffQuery {
  path?: string
}

function reject(reply: FastifyReply, error: AppError): FastifyReply {
  return reply.code(error.status).send(errorBody(error))
}

const DAY = /^\d{4}-\d{2}-\d{2}$/

function readDay(value: string, name: string): string {
  if (!DAY.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) {
    throw new AppError('BAD_REQUEST', `${name} must be a YYYY-MM-DD date`)
  }
  return value
}

function filterOrder(facts: Facts, query: CommitsQuery, pathShas?: Set<string>): string[] {
  const bySha = new Map(facts.commits.map((commit) => [commit.sha, commit]))

  let reachable: Set<string> | undefined
  if (query.branch) {
    reachable = new Set()
    const ref = facts.branches.find((branch) => branch.name === query.branch)
    if (ref) {
      const stack = [ref.tipSha]
      while (stack.length > 0) {
        const sha = stack.pop()
        if (!sha || reachable.has(sha)) continue
        const commit = bySha.get(sha)
        if (!commit) continue
        reachable.add(sha)
        stack.push(...commit.parents)
      }
    }
  }

  const text = query.q?.trim().toLowerCase()
  const author = query.author?.trim().toLowerCase()
  const path = query.path?.trim().toLowerCase()
  const since = query.since ? readDay(query.since, 'since') : undefined
  const until = query.until ? readDay(query.until, 'until') : undefined

  return facts.order.filter((sha) => {
    const commit = bySha.get(sha)
    if (!commit) return false
    if (reachable && !reachable.has(sha)) return false
    if (author && commit.author.name.toLowerCase() !== author && commit.author.email.toLowerCase() !== author) return false
    if (path && pathShas) {
      if (!pathShas.has(sha)) return false
    } else if (path && !commit.files.some((file) => file.path.toLowerCase().includes(path))) {
      return false
    }
    const day = commit.date.slice(0, 10)
    if (since && day < since) return false
    if (until && day > until) return false
    if (text) {
      const haystack = [commit.subject, commit.author.name, commit.author.email, sha, ...commit.files.map((file) => file.path)]
        .join('\n')
        .toLowerCase()
      if (!haystack.includes(text)) return false
    }
    return true
  })
}

export async function commitRoutes(app: FastifyInstance, options: { store: RepoStore }): Promise<void> {
  const { store } = options

  app.get<{ Params: RepoParams; Querystring: CommitsQuery }>('/api/repos/:id/commits', async (request, reply) => {
    const snapshot = store.get(request.params.id)
    if (!snapshot) return reject(reply, new AppError('NOT_FOUND', `unknown repository ${request.params.id}`))
    if (snapshot.status !== 'ready') return reject(reply, new AppError('NOT_READY'))

    const facts = await store.facts(request.params.id)
    if (!facts) return reject(reply, new AppError('NOT_READY'))

    const metaOnly = store.isMetaOnly(request.params.id)
    const rawPath = request.query.path?.trim()
    const controller = new AbortController()
    const onClose = (): void => {
      if (!reply.raw.writableEnded) controller.abort()
    }
    reply.raw.on('close', onClose)
    let pathShas: Set<string> | undefined
    try {
      pathShas = metaOnly && rawPath ? await store.pathMatches(request.params.id, rawPath, controller.signal) : undefined
    } catch (error) {
      reply.raw.off('close', onClose)
      if (controller.signal.aborted) return reply
      throw error
    }
    reply.raw.off('close', onClose)
    const filtered = filterOrder(facts, request.query, pathShas)
    const requestedOffset = request.query.offset === undefined ? 0 : Number(request.query.offset)
    const offset = Number.isFinite(requestedOffset) && requestedOffset > 0 ? Math.trunc(requestedOffset) : 0
    const requestedLimit = request.query.limit === undefined ? undefined : Number(request.query.limit)
    const limit = requestedLimit !== undefined && Number.isFinite(requestedLimit)
      ? Math.max(1, Math.trunc(requestedLimit))
      : filtered.length
    const layout = layoutLanes({ commits: facts.commits, order: filtered })
    const pageRows = layout.rows.slice(offset, offset + limit)
    const shownShas = new Set(pageRows.map((row) => row.sha))
    const pageEdges = layout.edges.filter((edge) => shownShas.has(edge.from) && shownShas.has(edge.to))
    const bySha = new Map(facts.commits.map((commit) => [commit.sha, commit]))

    const response: CommitsResponse = {
      repoId: request.params.id,
      total: filtered.length,
      shown: pageRows.length,
      offset,
      truncated: offset + pageRows.length < filtered.length,
      laneCount: layout.laneCount,
      defaultBranch: facts.repo.defaultBranch,
      headSha: facts.repo.headSha,
      oldestSha: filtered.at(-1) ?? '',
      rows: pageRows.map((row) => {
        const commit = bySha.get(row.sha)
        if (!commit) throw new Error(`facts and layout disagree on ${row.sha}`)
        return {
          sha: commit.sha,
          parents: commit.parents,
          lane: row.lane,
          subject: commit.subject,
          author: commit.author.name,
          date: commit.date,
          isMerge: commit.isMerge,
          stats: commit.stats,
          ...(metaOnly ? { statsAvailable: false } : {}),
        }
      }),
      edges: pageEdges.map((edge) => ({ ...edge })),
      refs: facts.branches.map((branch) => ({ name: branch.name, tipSha: branch.tipSha, isRemote: branch.isRemote })),
      shallow: snapshot.shallow === true,
    }

    return response
  })

  app.get<{ Params: CommitParams }>('/api/repos/:id/commits/:sha', async (request, reply) => {
    if (!store.get(request.params.id)) return reject(reply, new AppError('NOT_FOUND', `unknown repository ${request.params.id}`))
    const facts = await store.facts(request.params.id)
    if (!facts) return reject(reply, new AppError('NOT_READY'))

    const commit = await store.commitFact(request.params.id, request.params.sha)
      ?? facts.commits.find((candidate) => candidate.sha === request.params.sha)
    if (!commit) return reject(reply, new AppError('COMMIT_NOT_FOUND', request.params.sha))

    const detail: CommitDetail = {
      sha: commit.sha,
      subject: commit.subject,
      body: commit.body,
      author: commit.author,
      date: commit.date,
      parents: commit.parents,
      isMerge: commit.isMerge,
      files: commit.files.map((file) => ({ ...file })),
    }
    return detail
  })

  app.get<{ Params: CommitParams; Querystring: DiffQuery }>(
    '/api/repos/:id/commits/:sha/diff',
    async (request, reply) => {
      if (!store.get(request.params.id)) return reject(reply, new AppError('NOT_FOUND', `unknown repository ${request.params.id}`))
      const facts = await store.facts(request.params.id)
      if (!facts) return reject(reply, new AppError('NOT_READY'))

      const commit = await store.commitFact(request.params.id, request.params.sha)
        ?? facts.commits.find((candidate) => candidate.sha === request.params.sha)
      if (!commit) return reject(reply, new AppError('COMMIT_NOT_FOUND', request.params.sha))

      const path = request.query.path
      if (!path) return reject(reply, new AppError('BAD_REQUEST', 'path query parameter is required'))
      if (!commit.files.some((file) => file.path === path)) {
        return reject(reply, new AppError('FILE_NOT_FOUND', path))
      }

      const result = await commitPatch(store.repoDir(request.params.id), commit, path)
      const body: FileDiff = { sha: commit.sha, path, ...result }
      return body
    },
  )
}
