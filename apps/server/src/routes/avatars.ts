import type { FastifyInstance, FastifyReply } from 'fastify'
import type { AvatarsResponse } from '@raswar/shared'
import { AppError, errorBody } from '../errors'
import type { RepoStore } from '../repos/store'

function reject(reply: FastifyReply, error: AppError): FastifyReply {
  return reply.code(error.status).send(errorBody(error))
}

export async function avatarRoutes(app: FastifyInstance, options: { store: RepoStore }): Promise<void> {
  app.get<{ Params: { id: string } }>('/api/repos/:id/avatars', async (request, reply) => {
    const { id } = request.params
    const snapshot = options.store.get(id)
    if (!snapshot) return reject(reply, new AppError('NOT_FOUND', `unknown repository ${id}`))
    if (snapshot.status !== 'ready') return reject(reply, new AppError('NOT_READY'))
    const body: AvatarsResponse = { repoId: id, avatars: await options.store.avatars(id) }
    return body
  })
}
