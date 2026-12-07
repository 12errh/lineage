import type { FastifyInstance, FastifyReply } from 'fastify'
import type { CommitsResponse } from '@raswar/shared'
import { AppError, errorBody } from '../errors'
import { layoutLanes } from '../core/lanes'
import type { RepoStore } from '../repos/store'

interface RepoParams {
  id: string
}

interface CommitsQuery {
  limit?: string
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
}
