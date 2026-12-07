import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

export interface LlmConfig {
  baseUrl: string
  apiKey: string
  model: string
  timeoutSeconds: number
}

export interface Config {
  port: number
  cacheDir: string
  llm: LlmConfig
}

/**
 * Read configuration from the environment on every call so tests (and the
 * Settings override, later) can change it without a restart.
 */
export function config(): Config {
  const cacheDir = process.env.CACHE_DIR?.trim()
  return {
    port: Number(process.env.PORT ?? 8787),
    cacheDir: cacheDir ? resolve(cacheDir) : join(homedir(), '.cache', 'raswar'),
    llm: {
      baseUrl: (process.env.LLM_BASE_URL?.trim() || 'https://api.groq.com/openai/v1').replace(/\/+$/, ''),
      apiKey: process.env.LLM_API_KEY?.trim() ?? '',
      model: process.env.LLM_MODEL?.trim() || 'openai/gpt-oss-120b',
      timeoutSeconds: Number(process.env.LLM_TIMEOUT ?? 45),
    },
  }
}
