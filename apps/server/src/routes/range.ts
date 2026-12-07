import type { FastifyInstance, FastifyReply } from 'fastify'
import { AppError, errorBody } from '../errors'
import { RangeError, resolveRange, summarizeRange, type ResolvedRange } from '../core/range'
import type { RepoStore } from '../repos/store'

interface RepoParams {
  id: string
}

interface RangeBody {
  from?: unknown
  to?: unknown
}

function reject(reply: FastifyReply, error: AppError): FastifyReply {
  return reply.code(error.status).send(errorBody(error))
}

export async function rangeRoutes(app: FastifyInstance, options: { store: RepoStore }): Promise<void> {
  const { store } = options

  app.post<{ Params: RepoParams; Body: RangeBody }>('/api/repos/:id/explain/range', async (request, reply) => {
    const snapshot = store.get(request.params.id)
    if (!snapshot) return reject(reply, new AppError('NOT_FOUND', `unknown repository ${request.params.id}`))
    if (snapshot.status !== 'ready') return reject(reply, new AppError('NOT_READY'))

    const from = request.body?.from
    const to = request.body?.to
    if (typeof from !== 'string' || typeof to !== 'string' || from.trim() === '' || to.trim() === '') {
      return reject(reply, new AppError('BAD_REQUEST', 'from and to are required'))
    }

    const facts = await store.facts(request.params.id)
    if (!facts) return reject(reply, new AppError('NOT_READY'))

    let range: ResolvedRange
    try {
      range = await resolveRange(store.repoDir(request.params.id), facts, from, to)
    } catch (error) {
      if (error instanceof RangeError) return reject(reply, new AppError(error.code))
      return reject(reply, new AppError('INTERNAL'))
    }

    reply.hijack()
    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    })

    const send = (event: string, data: unknown): void => {
      reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    }

    try {
      send('progress', { stage: 'facts', percent: 10, commits: range.commits.length })
      const summary = await summarizeRange(range, {
        onProgress: (event) => send('progress', event),
      })
      send('final', summary)
    } catch {
      send('error', { code: 'INTERNAL', message: 'The range summary failed unexpectedly.' })
    } finally {
      reply.raw.end()
    }
    return reply
  })
}
