import type { LlmStatus } from '@raswar/shared'
import { hasLlmOverride, llmConfig, llmKeySource } from '../config'
import { listModels } from './provider'

export function providerName(baseUrl: string): string {
  try {
    const host = new URL(baseUrl).hostname
    if (host.includes('groq')) return 'groq'
    if (host.includes('openai.com')) return 'openai'
    if (host.includes('openrouter')) return 'openrouter'
    if (host.includes('together')) return 'together'
    return 'custom'
  } catch {
    return 'custom'
  }
}

export async function llmStatus(probeTimeoutMs = 1500): Promise<LlmStatus> {
  const cfg = llmConfig()
  const configured = cfg.apiKey !== ''
  const status: LlmStatus = {
    configured,
    baseUrl: cfg.baseUrl,
    model: cfg.model,
    provider: providerName(cfg.baseUrl),
    reachable: false,
    keySource: llmKeySource(),
    overridden: hasLlmOverride(),
  }
  if (configured) {
    try {
      await listModels(probeTimeoutMs)
      status.reachable = true
    } catch {
      status.reachable = false
    }
  }
  return status
}
