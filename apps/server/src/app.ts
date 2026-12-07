import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify'
import { AppError, errorBody } from './errors'
import { healthRoutes } from './routes/health'
import { repoRoutes } from './routes/repos'
import { RepoStore } from './repos/store'

export async function buildApp(options: FastifyServerOptions = {}): Promise<FastifyInstance> {
  const app = Fastify(options)

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof AppError) return reply.code(error.status).send(errorBody(error))
    return reply.code(500).send({ error: { code: 'BAD_REQUEST', message: error instanceof Error ? error.message : 'Unexpected server error', hint: 'Unexpected server error.' } })
  })

  await app.register(healthRoutes)
  await app.register(repoRoutes, { store: new RepoStore() })
  return app
}
