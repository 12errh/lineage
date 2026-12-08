import type { FastifyInstance } from 'fastify'
import type { LlmModelsResponse, LlmSettingsRequest, LlmSettingsResponse } from '@raswar/shared'
import { AppError } from '../errors'
import { resetLlmOverride, setLlmOverride } from '../config'
import { listModels } from '../ai/provider'
import { llmStatus } from '../ai/status'

function parseBaseUrl(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '') throw new AppError('BAD_REQUEST', 'baseUrl is required')
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    throw new AppError('BAD_REQUEST', 'baseUrl must be a valid URL')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new AppError('BAD_REQUEST', 'baseUrl must use http or https')
  return value.trim().replace(/\/+$/, '')
}

export async function settingsRoutes(app: FastifyInstance): Promise<void> {
  app.put('/api/settings/llm', async (request, reply): Promise<LlmSettingsResponse> => {
    const body = (request.body ?? {}) as Partial<LlmSettingsRequest>
    const baseUrl = parseBaseUrl(body.baseUrl)
    if (typeof body.model !== 'string' || body.model.trim() === '') throw new AppError('BAD_REQUEST', 'model is required')
    if (body.apiKey !== undefined && typeof body.apiKey !== 'string') throw new AppError('BAD_REQUEST', 'apiKey must be a string')

    setLlmOverride({
      baseUrl,
      model: body.model.trim(),
      ...(body.apiKey && body.apiKey.trim() !== '' ? { apiKey: body.apiKey.trim() } : {}),
    })

    reply.code(200)
    return { applied: true, llm: await llmStatus(2500) }
  })

  app.delete('/api/settings/llm', async (_request, reply): Promise<LlmSettingsResponse> => {
    resetLlmOverride()
    reply.code(200)
    return { applied: true, llm: await llmStatus(2500) }
  })

  app.get('/api/settings/llm/models', async (): Promise<LlmModelsResponse> => {
    try {
      return { models: await listModels(3000) }
    } catch {
      throw new AppError('LLM_UNAVAILABLE')
    }
  })
}
