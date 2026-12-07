import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify'
import { AppError, errorBody } from './errors'
import { healthRoutes } from './routes/health'
import { repoRoutes } from './routes/repos'
import { commitRoutes } from './routes/commits'
import { searchRoutes } from './routes/search'
import { moduleRoutes } from './routes/modules'
import { avatarRoutes } from './routes/avatars'
import { insightRoutes } from './routes/insights'
import { settingsRoutes } from './routes/settings'
import { explainRoutes } from './routes/explain'
import { rangeRoutes } from './routes/range'
import { chatRoutes } from './routes/chat'
import { RepoStore } from './repos/store'

export async function buildApp(options: FastifyServerOptions = {}): Promise<FastifyInstance> {
  const app = Fastify(options)

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof AppError) return reply.code(error.status).send(errorBody(error))
    return reply.code(500).send({ error: { code: 'BAD_REQUEST', message: error instanceof Error ? error.message : 'Unexpected server error', hint: 'Unexpected server error.' } })
  })

  const store = new RepoStore()
  await app.register(healthRoutes)
  await app.register(repoRoutes, { store })
  await app.register(commitRoutes, { store })
  await app.register(searchRoutes, { store })
  await app.register(moduleRoutes, { store })
  await app.register(avatarRoutes, { store })
  await app.register(insightRoutes, { store })
  await app.register(settingsRoutes)
  await app.register(explainRoutes, { store })
  await app.register(rangeRoutes, { store })
  await app.register(chatRoutes, { store })
  return app
}
