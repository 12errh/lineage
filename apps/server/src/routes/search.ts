import type { FastifyInstance, FastifyReply } from 'fastify'
import type { SearchResponse } from '@raswar/shared'
import { AppError, errorBody } from '../errors'
import type { RepoStore } from '../repos/store'

interface RepoParams {
  id: string
}

interface SearchQuery {
  q?: string
  limit?: string
}

const DEFAULT_LIMIT = 20
const MAX_LIMIT = 50

function reject(reply: FastifyReply, error: AppError): FastifyReply {
  return reply.code(error.status).send(errorBody(error))
}

export async function searchRoutes(app: FastifyInstance, options: { store: RepoStore }): Promise<void> {
  const { store } = options

  app.get<{ Params: RepoParams; Querystring: SearchQuery }>('/api/repos/:id/search', async (request, reply) => {
    const snapshot = store.get(request.params.id)
    if (!snapshot) return reject(reply, new AppError('NOT_FOUND', `unknown repository ${request.params.id}`))
    if (snapshot.status !== 'ready') return reject(reply, new AppError('NOT_READY'))

    const query = (request.query.q ?? '').trim()
    if (!query) return reject(reply, new AppError('BAD_REQUEST', 'q query parameter is required'))

    const requested = Number(request.query.limit ?? DEFAULT_LIMIT)
    const limit = Number.isFinite(requested) ? Math.min(MAX_LIMIT, Math.max(1, Math.trunc(requested))) : DEFAULT_LIMIT

    const results = await store.search(request.params.id, query, limit)
    if (!results) return reject(reply, new AppError('NOT_READY'))

    const body: SearchResponse = { repoId: request.params.id, query, results }
    return body
  })
}
