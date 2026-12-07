import type { FastifyInstance, FastifyReply } from 'fastify'
import type { ModuleGraphResponse } from '@raswar/shared'
import { AppError, errorBody } from '../errors'
import type { RepoStore } from '../repos/store'

interface RepoParams {
  id: string
}

function reject(reply: FastifyReply, error: AppError): FastifyReply {
  return reply.code(error.status).send(errorBody(error))
}

export async function moduleRoutes(app: FastifyInstance, options: { store: RepoStore }): Promise<void> {
  app.get<{ Params: RepoParams }>('/api/repos/:id/modules', async (request, reply) => {
    const snapshot = options.store.get(request.params.id)
    if (!snapshot) return reject(reply, new AppError('NOT_FOUND', `unknown repository ${request.params.id}`))
    if (snapshot.status !== 'ready') return reject(reply, new AppError('NOT_READY'))
    const graph = await options.store.moduleGraph(request.params.id)
    if (!graph) return reject(reply, new AppError('NOT_READY'))
    const body: ModuleGraphResponse = { repoId: request.params.id, ...graph }
    return body
  })
}
