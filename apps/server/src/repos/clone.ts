import { spawn } from 'node:child_process'
import { readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { config } from '../config'
import { AppError } from '../errors'
import { execGit } from '../util/exec'
import type { ParsedRepo } from './url'

export const CLONE_TIMEOUT_MS = 180_000

export interface CloneResult {
  defaultBranch: string
  sizeBytes: number
  commitCount: number
}

export interface PhaseEvent {
  phase: string
  percent?: number
}

function cloneSource(parsed: ParsedRepo): string {
  return parsed.kind === 'local' ? parsed.path : parsed.url
}

function mapFailure(stderr: string, code: number | null): AppError {
  const text = stderr.toLowerCase()
  if (
    text.includes('could not resolve host') ||
    text.includes('network is unreachable') ||
    text.includes('connection timed out') ||
    text.includes('connection refused') ||
    text.includes('unable to access')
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

export async function directorySize(path: string): Promise<number> {
  let total = 0
  const stack = [path]
  while (stack.length > 0) {
    const current = stack.pop()
    if (!current) break
    const entries = await readdir(current, { withFileTypes: true })
    for (const entry of entries) {
      const full = join(current, entry.name)
      if (entry.isDirectory()) stack.push(full)
      else if (entry.isFile()) total += (await stat(full)).size
    }
  }
  return total
}

/**
 * Full clone (no partial clone: lazy blobs break offline use and numstat).
 * Watches stderr for "Receiving objects: NN%" to report progress.
 */
export async function cloneRepo(
  parsed: ParsedRepo,
  dir: string,
  onPhase: (event: PhaseEvent) => void,
): Promise<CloneResult> {
  await rm(dir, { recursive: true, force: true })
  onPhase({ phase: 'cloning' })

  let stderr = ''
  const clone = new Promise<void>((resolve, reject) => {
    const child = spawn('git', ['clone', '--progress', '--', cloneSource(parsed), dir], {
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      stdio: ['ignore', 'ignore', 'pipe'],
    })

    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      reject(new AppError('TOO_LARGE', 'clone exceeded 180 s'))
    }, CLONE_TIMEOUT_MS)

    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk
      const matches = [...chunk.matchAll(/(\w[\w ]*?):\s+(\d+)%/g)]
      const last = matches.at(-1)
      if (last?.[2]) onPhase({ phase: 'cloning', percent: Number(last[2]) })
    })

    child.on('error', (error) => {
      clearTimeout(timer)
      reject(
        (error as NodeJS.ErrnoException).code === 'ENOENT'
          ? new AppError('GIT_MISSING')
          : new AppError('NETWORK', error.message),
      )
    })

    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve()
      else reject(mapFailure(stderr, code))
    })
  })

  try {
    await clone
  } catch (error) {
    await rm(dir, { recursive: true, force: true })
    throw error
  }

  const limit = config().maxRepoBytes
  try {
    const sizeBytes = await directorySize(dir)
    if (sizeBytes > limit) throw new AppError('TOO_LARGE', `${Math.round(sizeBytes / 1024 / 1024)} MB`)

    const defaultBranch = await execGit(['-C', dir, 'symbolic-ref', '--short', 'HEAD'])
    const commitCount = Number(await execGit(['-C', dir, 'rev-list', '--count', '--all']))
    if (!Number.isFinite(commitCount) || commitCount === 0) throw new AppError('EMPTY')

    return { defaultBranch, sizeBytes, commitCount }
  } catch (error) {
    await rm(dir, { recursive: true, force: true })
    if (error instanceof AppError) throw error
    throw new AppError('NOT_FOUND', error instanceof Error ? error.message : String(error))
  }
}
