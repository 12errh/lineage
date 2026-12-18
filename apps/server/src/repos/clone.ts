import { spawn } from 'node:child_process'
import { readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { config } from '../config'
import { AppError } from '../errors'
import { execGit } from '../util/exec'
import type { ParsedRepo } from './url'

export interface CloneResult {
  defaultBranch: string
  headSha: string
  sizeBytes: number
  commitCount: number
  shallow: boolean
  /** True when objects are fetched lazily or history is shallow (no full local clone). */
  partial: boolean
}

export interface PhaseEvent {
  phase: string
  percent?: number
}

class SizeLimitError extends Error {}
class AbortedError extends Error {}

function cloneSource(parsed: ParsedRepo): string {
  return parsed.kind === 'local' ? parsed.path : parsed.url
}

function mapFailure(stderr: string, code: number | null): AppError {
  const text = stderr.toLowerCase()
  if (
    text.includes('no space left on device') ||
    text.includes('disk quota exceeded') ||
    text.includes('cannot allocate memory') ||
    text.includes('out of memory') ||
    text.includes('killed')
  ) {
    return new AppError('TOO_LARGE', 'the server ran out of local storage or memory while cloning')
  }
  if (
    text.includes('could not resolve host') ||
    text.includes('network is unreachable') ||
    text.includes('connection timed out') ||
    text.includes('connection refused') ||
    text.includes('unable to access') ||
    text.includes('early eof') ||
    text.includes('rpc failed') ||
    text.includes('remote end hung up')
  ) {
    return new AppError('NETWORK')
  }
  if (
    text.includes('authentication failed') ||
    text.includes('could not read username') ||
    text.includes('terminal prompts disabled') ||
    text.includes('permission denied') ||
    text.includes('access denied')
  ) {
    return new AppError('PRIVATE')
  }
  if (
    text.includes('not found') ||
    text.includes('does not exist') ||
    text.includes('no such file') ||
    text.includes('repository not found')
  ) {
    return new AppError('NOT_FOUND')
  }
  return new AppError('NETWORK', `clone exited ${code ?? 'unknown'}`)
}

export async function directorySize(path: string, signal?: AbortSignal): Promise<number> {
  let total = 0
  const stack = [path]
  while (stack.length > 0) {
    if (signal?.aborted) throw new Error('aborted')
    const current = stack.pop()
    if (!current) break
    const entries = await readdir(current, { withFileTypes: true })
    for (const entry of entries) {
      if (signal?.aborted) throw new Error('aborted')
      const full = join(current, entry.name)
      if (entry.isDirectory()) stack.push(full)
      else if (entry.isFile()) total += (await stat(full)).size
    }
  }
  return total
}

/** GitHub's public metadata gives a cheap size signal for choosing clone depth. */
async function remoteRepoSizeKb(parsed: ParsedRepo, signal?: AbortSignal): Promise<number | undefined> {
  if (parsed.kind !== 'remote') return undefined
  try {
    const timeout = AbortSignal.timeout(4000)
    const response = await fetch(
      `https://api.github.com/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.name)}`,
      {
        headers: { accept: 'application/vnd.github+json', 'user-agent': 'lineage' },
        signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
      },
    )
    if (!response.ok) return undefined
    const data = (await response.json()) as { size?: unknown }
    return typeof data.size === 'number' && Number.isFinite(data.size) && data.size > 0 ? data.size : undefined
  } catch {
    return undefined
  }
}

function bytesFromMatch(value: string, unit: string): number {
  const n = Number(value)
  if (!Number.isFinite(n)) return 0
  if (unit === 'GiB') return n * 1024 ** 3
  if (unit === 'MiB') return n * 1024 ** 2
  return n * 1024
}

interface CloneOptions {
  args: string[]
  onPhase: (event: PhaseEvent) => void
  signal?: AbortSignal
  byteLimit?: number
}

function runClone({ args, onPhase, signal, byteLimit }: CloneOptions): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new AbortedError('aborted'))
      return
    }

    const child = spawn('git', args, {
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      stdio: ['ignore', 'ignore', 'pipe'],
    })

    let stderr = ''
    let received = 0
    let settled = false
    let timer: NodeJS.Timeout | undefined
    const timeoutMs = config().cloneTimeoutMs

    const finish = (complete: () => void): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      complete()
    }
    const onAbort = (): void => {
      child.kill('SIGKILL')
      finish(() => reject(new AbortedError('aborted')))
    }

    signal?.addEventListener('abort', onAbort, { once: true })
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        child.kill('SIGKILL')
        finish(() => reject(new AppError('TOO_LARGE', `clone exceeded ${Math.round(timeoutMs / 1000)} s`)))
      }, timeoutMs)
    }

    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      if (settled) return
      stderr = (stderr + chunk).slice(-8192)
      const matches = [...chunk.matchAll(/(\w[\w ]*?):\s+(\d+)%/g)]
      const last = matches.at(-1)
      if (last?.[2]) onPhase({ phase: 'cloning', percent: Number(last[2]) })

      if (byteLimit !== undefined) {
        for (const match of chunk.matchAll(/([\d.]+)\s*(KiB|MiB|GiB)/g)) {
          received = Math.max(received, bytesFromMatch(match[1] ?? '0', match[2] ?? 'KiB'))
        }
        if (received > byteLimit) {
          child.kill('SIGKILL')
          finish(() => reject(new SizeLimitError(`clone exceeded ${Math.round(byteLimit / 1024 ** 2)} MB`)))
        }
      }
    })

    child.on('error', (error) => {
      finish(() => reject(
        (error as NodeJS.ErrnoException).code === 'ENOENT'
          ? new AppError('GIT_MISSING')
          : new AppError('NETWORK', error.message),
      ))
    })

    child.on('close', (code) => {
      finish(() => {
        if (code === 0) resolve()
        else if (signal?.aborted) reject(new AbortedError('aborted'))
        else reject(mapFailure(stderr, code))
      })
    })
  })
}

async function clonePartialShallow(
  parsed: ParsedRepo,
  dir: string,
  onPhase: (event: PhaseEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const depths = [config().shallowDepth, 10].filter((depth, index, list) => depth > 0 && list.indexOf(depth) === index)
  let lastError: unknown
  for (const depth of depths) {
    await rm(dir, { recursive: true, force: true })
    onPhase({ phase: 'cloning', percent: 0 })
    try {
      await runClone({
        args: [
          'clone',
          '--bare',
          '--filter=blob:none',
          `--depth=${depth}`,
          '--single-branch',
          '--no-tags',
          '--progress',
          '--',
          cloneSource(parsed),
          dir,
        ],
        onPhase,
        signal,
        byteLimit: config().cloneMaxBytes,
      })
      // Keep a fetch refspec so the history can be deepened later.
      const branch = (await execGit(['-C', dir, 'symbolic-ref', '--short', 'HEAD'], { signal })).trim()
      if (branch) {
        await execGit(['-C', dir, 'config', 'remote.origin.fetch', `+refs/heads/${branch}:refs/heads/${branch}`], { signal })
      }
      return
    } catch (error) {
      lastError = error
      if (error instanceof AbortedError || signal?.aborted) {
        await rm(dir, { recursive: true, force: true })
        throw new AbortedError('aborted')
      }
      if (!(error instanceof SizeLimitError)) {
        await rm(dir, { recursive: true, force: true })
        throw error
      }
    }
  }
  await rm(dir, { recursive: true, force: true })
  throw lastError instanceof Error ? lastError : new AppError('TOO_LARGE')
}

/**
 * Clone a repository without exceeding the deployment's memory/disk budget.
 * Local repositories keep the full clone used by tests and demos. Remote
 * repositories larger than the budget use a shallow, treeless partial clone so
 * the history graph can still be explored without downloading the whole repo.
 */
export async function cloneRepo(
  parsed: ParsedRepo,
  dir: string,
  onPhase: (event: PhaseEvent) => void,
  signal?: AbortSignal,
): Promise<CloneResult> {
  if (signal?.aborted) throw new AbortedError('aborted')
  await rm(dir, { recursive: true, force: true })
  onPhase({ phase: 'cloning', percent: 0 })

  if (parsed.kind === 'remote') {
    const sizeKb = await remoteRepoSizeKb(parsed, signal)
    const large = sizeKb !== undefined && sizeKb > config().largeRepoSizeKb
    if (large) {
      await clonePartialShallow(parsed, dir, onPhase, signal)
    } else {
      try {
        await runClone({
          args: ['clone', '--progress', '--', cloneSource(parsed), dir],
          onPhase,
          signal,
          byteLimit: config().cloneMaxBytes,
        })
      } catch (error) {
        if (error instanceof AbortedError || signal?.aborted) {
          await rm(dir, { recursive: true, force: true })
          throw new AbortedError('aborted')
        }
        if (error instanceof SizeLimitError) {
          await rm(dir, { recursive: true, force: true })
          await clonePartialShallow(parsed, dir, onPhase, signal)
        } else {
          await rm(dir, { recursive: true, force: true })
          throw error
        }
      }
    }
  } else {
    try {
      await runClone({
        args: ['clone', '--progress', '--', cloneSource(parsed), dir],
        onPhase,
        signal,
      })
    } catch (error) {
      await rm(dir, { recursive: true, force: true })
      throw error
    }
  }

  try {
    if (signal?.aborted) throw new AbortedError('aborted')
    const commitCount = Number(await execGit(['-C', dir, 'rev-list', '--count', '--all'], { signal }))
    if (!Number.isFinite(commitCount) || commitCount === 0) throw new AppError('EMPTY')
    const sizeBytes = await directorySize(dir, signal)
    const defaultBranch = await execGit(['-C', dir, 'symbolic-ref', '--short', 'HEAD'], { signal })
    const headSha = await execGit(['-C', dir, 'rev-parse', '--verify', 'HEAD'], { signal })
    const shallow = (await execGit(['-C', dir, 'rev-parse', '--is-shallow-repository'], { signal })).trim() === 'true'
    return {
      defaultBranch: defaultBranch.trim(),
      headSha: headSha.trim(),
      sizeBytes,
      commitCount,
      shallow,
      partial: shallow,
    }
  } catch (error) {
    await rm(dir, { recursive: true, force: true })
    if (error instanceof AbortedError || signal?.aborted) throw new AbortedError('aborted')
    if (error instanceof AppError) throw error
    if (error instanceof Error && error.message === 'aborted') throw new AbortedError('aborted')
    throw new AppError('NOT_FOUND', error instanceof Error ? error.message : String(error))
  }
}
