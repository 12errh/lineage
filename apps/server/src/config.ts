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
  maxRepoBytes: number
  llm: LlmConfig
}

export interface LlmOverride {
  baseUrl?: string
  model?: string
  apiKey?: string
}

let override: LlmOverride = {}

/** Runtime LLM settings from the Settings popover. Memory only; never written to disk. */
export function setLlmOverride(next: LlmOverride): void {
  override = { ...override, ...next }
}

export function resetLlmOverride(): void {
  override = {}
}

/** True when Settings has applied any runtime LLM override. */
export function hasLlmOverride(): boolean {
  return Object.keys(override).length > 0
}

/** Which layer supplies the key actually used by the next LLM call. */
export function llmKeySource(): 'env' | 'settings' | 'none' {
  if (override.apiKey && override.apiKey.trim() !== '') return 'settings'
  return config().llm.apiKey !== '' ? 'env' : 'none'
}

/**
 * Read configuration from the environment on every call so tests (and the
 * Settings override) can change it without a restart.
 */
export function config(): Config {
  const cacheDir = process.env.CACHE_DIR?.trim()
  const repoMb = Number(process.env.MAX_REPO_MB ?? 50)
  return {
    port: Number(process.env.PORT ?? 8787),
    cacheDir: cacheDir ? resolve(cacheDir) : join(homedir(), '.cache', 'raswar'),
    maxRepoBytes: (Number.isFinite(repoMb) && repoMb > 0 ? repoMb : 50) * 1024 * 1024,
    llm: {
      baseUrl: (process.env.LLM_BASE_URL?.trim() || 'https://api.groq.com/openai/v1').replace(/\/+$/, ''),
      apiKey: process.env.LLM_API_KEY?.trim() ?? '',
      model: process.env.LLM_MODEL?.trim() || 'openai/gpt-oss-120b',
      timeoutSeconds: Number(process.env.LLM_TIMEOUT ?? 45),
    },
  }
}

/** Environment config with the in-memory Settings override applied. */
export function llmConfig(): LlmConfig {
  const base = config().llm
  return {
    baseUrl: (override.baseUrl ?? base.baseUrl).replace(/\/+$/, ''),
    apiKey: override.apiKey ?? base.apiKey,
    model: override.model ?? base.model,
    timeoutSeconds: base.timeoutSeconds,
  }
}
