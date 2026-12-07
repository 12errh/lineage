import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { config, llmConfig } from '../config'

interface CacheFile {
  entries: Record<string, unknown>
}

const inflight = new Map<string, Promise<unknown>>()

function cacheFile(): string {
  return join(config().cacheDir, 'llm-cache.json')
}

function readEntry(key: string): unknown {
  try {
    const parsed = JSON.parse(readFileSync(cacheFile(), 'utf8')) as Partial<CacheFile>
    return parsed.entries?.[key]
  } catch {
    return undefined
  }
}

function writeEntry(key: string, value: unknown): void {
  const file = cacheFile()
  mkdirSync(config().cacheDir, { recursive: true })
  let entries: Record<string, unknown> = {}
  try {
    entries = (JSON.parse(readFileSync(file, 'utf8')) as Partial<CacheFile>).entries ?? {}
  } catch {
    entries = {}
  }
  entries[key] = value
  const temp = `${file}.${process.pid}.tmp`
  writeFileSync(temp, JSON.stringify({ entries }), 'utf8')
  renameSync(temp, file)
}

/**
 * Disk cache keyed by `sha256(model|prompt)`. Only verified answers should be
 * passed to `produce`; the verifier runs before this layer is called.
 */
export async function cachedJson<T>(prompt: string, produce: () => Promise<T>): Promise<{ value: T; cached: boolean }> {
  const key = createHash('sha256').update(`${llmConfig().model}|${prompt}`).digest('hex')
  const hit = readEntry(key)
  if (hit !== undefined) return { value: hit as T, cached: true }
  const running = inflight.get(key)
  if (running) return { value: (await running) as T, cached: true }
  const pending = produce()
    .then((value) => {
      writeEntry(key, value)
      return value
    })
    .finally(() => inflight.delete(key))
  inflight.set(key, pending)
  return { value: await pending, cached: false }
}
