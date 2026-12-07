import type { FastifyInstance, FastifyReply } from 'fastify'
import type { CommitDetail, CommitsResponse, FileDiff } from '@raswar/shared'
import { AppError, errorBody } from '../errors'
import { commitPatch } from '../core/diff'
import { layoutLanes } from '../core/lanes'
import type { RepoStore } from '../repos/store'

interface RepoParams {
  id: string
}

interface CommitsQuery {
  limit?: string
}

interface CommitParams {
  id: string
  sha: string
}

interface DiffQuery {
  path?: string
}

const MAX_LIMIT = 1500
const DEFAULT_LIMIT = 1500

function reject(reply: FastifyReply, error: AppError): FastifyReply {
  return reply.code(error.status).send(errorBody(error))
}

export async function commitRoutes(app: FastifyInstance, options: { store: RepoStore }): Promise<void> {
  const { store } = options

  app.get<{ Params: RepoParams; Querystring: CommitsQuery }>('/api/repos/:id/commits', async (request, reply) => {
    const snapshot = store.get(request.params.id)
    if (!snapshot) return reject(reply, new AppError('NOT_FOUND', `unknown repository ${request.params.id}`))
    if (snapshot.status !== 'ready') return reject(reply, new AppError('NOT_READY'))

    const requested = Number(request.query.limit ?? DEFAULT_LIMIT)
    const limit = Number.isFinite(requested) ? Math.min(MAX_LIMIT, Math.max(1, Math.trunc(requested))) : DEFAULT_LIMIT

    const facts = await store.facts(request.params.id)
    if (!facts) return reject(reply, new AppError('NOT_READY'))

    const order = facts.order.slice(0, limit)
    const layout = layoutLanes({ commits: facts.commits, order })
    const bySha = new Map(facts.commits.map((commit) => [commit.sha, commit]))

    const response: CommitsResponse = {
      repoId: request.params.id,
      total: facts.commits.length,
      shown: layout.rows.length,
      truncated: layout.rows.length < facts.commits.length,
      laneCount: layout.laneCount,
      defaultBranch: facts.repo.defaultBranch,
      headSha: facts.repo.headSha,
      rows: layout.rows.map((row) => {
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
        }
      }),
      edges: layout.edges.map((edge) => ({ ...edge })),
      refs: facts.branches.map((branch) => ({ name: branch.name, tipSha: branch.tipSha, isRemote: branch.isRemote })),
    }

    return response
  })

  app.get<{ Params: CommitParams }>('/api/repos/:id/commits/:sha', async (request, reply) => {
    if (!store.get(request.params.id)) return reject(reply, new AppError('NOT_FOUND', `unknown repository ${request.params.id}`))
    const facts = await store.facts(request.params.id)
    if (!facts) return reject(reply, new AppError('NOT_READY'))

    const commit = facts.commits.find((candidate) => candidate.sha === request.params.sha)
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

      const commit = facts.commits.find((candidate) => candidate.sha === request.params.sha)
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
