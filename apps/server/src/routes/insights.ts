import type { FastifyInstance, FastifyReply } from 'fastify'
import type { InsightsResponse } from '@raswar/shared'
import { AppError, errorBody } from '../errors'
import type { RepoStore } from '../repos/store'

interface RepoParams {
  id: string
}

function reject(reply: FastifyReply, error: AppError): FastifyReply {
  return reply.code(error.status).send(errorBody(error))
}

export async function insightRoutes(app: FastifyInstance, options: { store: RepoStore }): Promise<void> {
  app.get<{ Params: RepoParams }>('/api/repos/:id/insights', async (request, reply) => {
    const snapshot = options.store.get(request.params.id)
    if (!snapshot) return reject(reply, new AppError('NOT_FOUND', `unknown repository ${request.params.id}`))
    if (snapshot.status !== 'ready') return reject(reply, new AppError('NOT_READY'))
    const insights = await options.store.insights(request.params.id)
    if (!insights) return reject(reply, new AppError('NOT_READY'))
    const body: InsightsResponse = { repoId: request.params.id, ...insights }
    return body
  })
}
