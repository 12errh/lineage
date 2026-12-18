import type { FastifyInstance, FastifyReply } from 'fastify'
import { AppError, errorBody } from '../errors'
import { explainCommit } from '../core/explain'
import type { RepoStore } from '../repos/store'

interface RepoParams {
  id: string
}

interface ExplainBody {
  sha?: unknown
}

const SHA_PATTERN = /^[0-9a-f]{7,40}$/i

function reject(reply: FastifyReply, error: AppError): FastifyReply {
  return reply.code(error.status).send(errorBody(error))
}

export async function explainRoutes(app: FastifyInstance, options: { store: RepoStore }): Promise<void> {
  const { store } = options

  app.post<{ Params: RepoParams; Body: ExplainBody }>('/api/repos/:id/explain/commit', async (request, reply) => {
    const snapshot = store.get(request.params.id)
    if (!snapshot) return reject(reply, new AppError('NOT_FOUND', `unknown repository ${request.params.id}`))
    if (snapshot.status !== 'ready') return reject(reply, new AppError('NOT_READY'))

    const sha = request.body?.sha
    if (typeof sha !== 'string' || !SHA_PATTERN.test(sha)) {
      return reject(reply, new AppError('BAD_REQUEST', 'sha must be a 7 to 40 character hex commit id'))
    }

    const facts = await store.facts(request.params.id)
    if (!facts) return reject(reply, new AppError('NOT_READY'))

    const lowered = sha.toLowerCase()
    const found = facts.commits.find((candidate) => candidate.sha === lowered || candidate.sha.startsWith(lowered))
    if (!found) return reject(reply, new AppError('COMMIT_NOT_FOUND', sha))
    const commit = store.isMetaOnly(request.params.id)
      ? await store.commitFact(request.params.id, found.sha) ?? found
      : found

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
      send('progress', { stage: 'facts', percent: 15 })
      const explanation = await explainCommit(store.repoDir(request.params.id), commit)
      send('progress', { stage: explanation.mode === 'ai' ? 'verify' : 'heuristic', percent: 85 })
      send('final', {
        sha: explanation.sha,
        text: explanation.text,
        citations: explanation.citations,
        mode: explanation.mode,
        confidence: explanation.confidence,
        cached: explanation.cached,
      })
    } catch {
      send('error', { code: 'INTERNAL', message: 'The explanation failed unexpectedly.' })
    } finally {
      reply.raw.end()
    }
    return reply
  })
}
