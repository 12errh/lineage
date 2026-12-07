import type { FastifyInstance } from 'fastify'
import type { HealthResponse } from '@raswar/shared'
import { config } from '../config'
import { execGit } from '../util/exec'

async function gitVersion(): Promise<string> {
  try {
    return (await execGit(['--version'], { timeoutMs: 5_000 })).replace(/^git version\s+/, 'git ')
  } catch {
    return 'unavailable'
  }
}

export async function healthRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/health', async (): Promise<HealthResponse> => {
    const cfg = config()
    return {
      node: process.version,
      git: { version: await gitVersion() },
      llm: { configured: cfg.llm.apiKey !== '', model: cfg.llm.model },
      cacheDir: cfg.cacheDir,
    }
  })
}
