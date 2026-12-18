import { execFile } from 'node:child_process'
import { config } from '../config'

export class ExecError extends Error {
  readonly code: string
  readonly stderr: string

  constructor(message: string, code: string, stderr: string) {
    super(message)
    this.name = 'ExecError'
    this.code = code
    this.stderr = stderr
  }
}

export interface Limiter {
  run<T>(task: () => Promise<T>): Promise<T>
  readonly active: number
  readonly peak: number
}

/**
 * A tiny FIFO semaphore. At most `max` tasks run at once; the rest queue in
 * arrival order. `active`/`peak` exist for the concurrency test and diagnostics.
 */
export function createLimiter(max: number): Limiter {
  if (!Number.isInteger(max) || max < 1) throw new Error(`limiter size must be a positive integer, got ${max}`)

  let active = 0
  let peak = 0
  const queue: Array<() => void> = []

  const next = (): void => {
    active -= 1
    queue.shift()?.()
  }

  return {
    get active() {
      return active
    },
    get peak() {
      return peak
    },
    run<T>(task: () => Promise<T>): Promise<T> {
      const { promise, resolve, reject } = Promise.withResolvers<T>()
      const start = (): void => {
        active += 1
        peak = Math.max(peak, active)
        task().then(
          (value) => {
            next()
            resolve(value)
          },
          (error: unknown) => {
            next()
            reject(error instanceof Error ? error : new Error(String(error)))
          },
        )
      }
      if (active < max) start()
      else queue.push(start)
      return promise
    },
  }
}

export interface ExecOptions {
  cwd?: string
  timeoutMs?: number
  maxBuffer?: number
  signal?: AbortSignal
}

/** Every git process in the app goes through this one limiter. */
const gitLimiter = createLimiter(4)

/**
 * Run git without a shell, without prompting, and with a hard timeout.
 * Resolves with trimmed stdout; rejects with ExecError carrying git's stderr.
 */
export function execGit(args: string[], options: ExecOptions = {}): Promise<string> {
  const cfg = config()
  const { cwd, timeoutMs = cfg.gitTimeoutMs, maxBuffer = cfg.gitMaxBufferBytes, signal } = options
  if (signal?.aborted) {
    return Promise.reject(new ExecError('git command aborted', 'ABORT_ERR', 'aborted'))
  }

  return gitLimiter.run(() => {
    if (signal?.aborted) return Promise.reject(new ExecError('git command aborted', 'ABORT_ERR', 'aborted'))
    const { promise, resolve, reject } = Promise.withResolvers<string>()
    execFile(
      'git',
      args,
      {
        ...(cwd ? { cwd } : {}),
        ...(timeoutMs > 0 ? { timeout: timeoutMs } : {}),
        ...(signal ? { signal } : {}),
        maxBuffer,
        encoding: 'utf8',
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
      },
      (error, stdout, stderr) => {
        if (error) {
          const aborted = signal?.aborted || (error as NodeJS.ErrnoException).code === 'ABORT_ERR'
          const code = aborted
            ? 'ABORT_ERR'
            : typeof (error as NodeJS.ErrnoException).code === 'string'
              ? String((error as NodeJS.ErrnoException).code)
              : 'EGIT'
          const detail = (stderr || error.message || '').trim()
          reject(new ExecError(`git ${args.join(' ')} ${aborted ? 'aborted' : 'failed'}: ${detail || code}`, code, detail))
          return
        }
        resolve(String(stdout).trim())
      },
    )
    return promise
  })
}
