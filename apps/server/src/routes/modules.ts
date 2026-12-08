import type { FastifyInstance, FastifyReply } from 'fastify'
import type { ModuleGraphResponse, ModulePurpose } from '@raswar/shared'
import { explainModulePurpose } from '../core/modulePurpose'
import { AppError, errorBody } from '../errors'
import type { RepoStore } from '../repos/store'

interface RepoParams {
  id: string
}

interface PurposeBody {
  moduleId?: unknown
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

  app.post<{ Params: RepoParams; Body: PurposeBody }>('/api/repos/:id/modules/purpose', async (request, reply) => {
    const { id } = request.params
    const snapshot = options.store.get(id)
    if (!snapshot) return reject(reply, new AppError('NOT_FOUND', `unknown repository ${id}`))
    if (snapshot.status !== 'ready') return reject(reply, new AppError('NOT_READY'))

    const moduleId = request.body?.moduleId
    if (typeof moduleId !== 'string' || moduleId.trim() === '') {
      return reject(reply, new AppError('BAD_REQUEST', 'moduleId is required'))
    }
    const graph = await options.store.moduleGraph(id)
    if (!graph) return reject(reply, new AppError('NOT_READY'))
    const module = graph.modules.find((candidate) => candidate.id === moduleId)
    if (!module) return reject(reply, new AppError('MODULE_NOT_FOUND', 'That module is not part of this repository graph.'))

    const result = await explainModulePurpose(options.store.repoDir(id), module, graph)
    const body: ModulePurpose = { repoId: id, moduleId: module.id, ...result }
    return body
  })
}
