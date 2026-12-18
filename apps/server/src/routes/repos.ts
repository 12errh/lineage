import type { FastifyInstance, FastifyReply } from 'fastify'
import type { AuthorsResponse } from '@raswar/shared'
import { AppError, errorBody } from '../errors'
import { parseRepoInput } from '../repos/url'
import type { RepoStore } from '../repos/store'

interface RepoParams {
  id: string
}

function notFound(id: string): AppError {
  return new AppError('NOT_FOUND', `unknown repository ${id}`)
}

export async function repoRoutes(app: FastifyInstance, options: { store: RepoStore }): Promise<void> {
  const { store } = options

  app.post<{ Body: { url?: unknown } }>('/api/repos', async (request, reply) => {
    const body = request.body
    try {
      const parsed = parseRepoInput(body?.url, process.env.ALLOW_LOCAL_REPOS === '1')
      const { repoId, cached } = await store.start(parsed)
      return reply.code(200).send({ repoId, cached })
    } catch (error) {
      if (error instanceof AppError) return reply.code(error.status).send(errorBody(error))
      throw error
    }
  })

  app.get<{ Params: RepoParams }>('/api/repos/:id', async (request, reply) => {
    const snapshot = store.get(request.params.id)
    if (!snapshot) {
      const error = notFound(request.params.id)
      return reply.code(error.status).send(errorBody(error))
    }
    return snapshot
  })

  app.post<{ Params: RepoParams }>('/api/repos/:id/deepen', async (request, reply) => {
    const snapshot = store.get(request.params.id)
    if (!snapshot) {
      const error = notFound(request.params.id)
      return reply.code(error.status).send(errorBody(error))
    }
    if (snapshot.status !== 'ready') return reply.code(409).send(errorBody(new AppError('NOT_READY')))
    return await store.deepen(request.params.id)
  })

  app.post<{ Params: RepoParams }>('/api/repos/:id/cancel', async (request, reply) => {
    if (!store.get(request.params.id)) {
      const error = notFound(request.params.id)
      return reply.code(error.status).send(errorBody(error))
    }
    return { cancelled: await store.cancel(request.params.id) }
  })

  app.get<{ Params: RepoParams }>('/api/repos/:id/authors', async (request, reply) => {
    const snapshot = store.get(request.params.id)
    if (!snapshot) {
      const error = notFound(request.params.id)
      return reply.code(error.status).send(errorBody(error))
    }
    if (snapshot.status !== 'ready') return reply.code(409).send(errorBody(new AppError('NOT_READY')))
    const body: AuthorsResponse = { repoId: request.params.id, authors: await store.authorList(request.params.id) }
    return body
  })

  app.get<{ Params: RepoParams }>('/api/repos/:id/events', (request, reply: FastifyReply) => {
    if (!store.get(request.params.id)) {
      const error = notFound(request.params.id)
      return reply.code(error.status).send(errorBody(error))
    }

    reply.hijack()
    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    })

    let unsubscribe: (() => void) | undefined
    let beat: NodeJS.Timeout | undefined
    const cleanup = (): void => {
      clearInterval(beat)
      beat = undefined
      unsubscribe?.()
    }

    unsubscribe = store.subscribe(request.params.id, (event) => {
      if (reply.raw.writableEnded) return
      if (event.type === 'phase') {
        const data = { phase: event.phase, ...(event.percent !== undefined ? { percent: event.percent } : {}) }
        reply.raw.write(`event: phase\ndata: ${JSON.stringify(data)}\n\n`)
      } else if (event.type === 'done') {
        reply.raw.write(`event: done\ndata: ${JSON.stringify({ repoId: event.repoId })}\n\n`)
        cleanup()
        reply.raw.end()
      } else {
        reply.raw.write(`event: error\ndata: ${JSON.stringify({ error: event.error })}\n\n`)
        cleanup()
        reply.raw.end()
      }
    })

    if (!reply.raw.writableEnded) {
      beat = setInterval(() => {
        if (!reply.raw.writableEnded) reply.raw.write(': ping\n\n')
      }, 15_000)
    }
    request.raw.on('close', cleanup)
    return reply
  })
}
