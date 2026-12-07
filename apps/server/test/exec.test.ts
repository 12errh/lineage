import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { createLimiter, ExecError, execGit } from '../src/util/exec'

describe('createLimiter', () => {
  it('never runs more than its limit at once and drains the queue', async () => {
    const limiter = createLimiter(4)
    let inFlight = 0
    let maxInFlight = 0
    const tasks = Array.from({ length: 12 }, (_, index) =>
      limiter.run(async () => {
        inFlight += 1
        maxInFlight = Math.max(maxInFlight, inFlight)
        await Promise.resolve()
        inFlight -= 1
        return index
      }),
    )

    const results = await Promise.all(tasks)

    expect(new Set(results).size).toBe(12)
    expect(maxInFlight).toBe(4)
    expect(limiter.peak).toBe(4)
    expect(limiter.active).toBe(0)
  })

  it('keeps the queue moving after a rejection and rejects only that caller', async () => {
    const limiter = createLimiter(1)
    const failing = limiter.run(async () => {
      throw new Error('boom')
    })
    const following = limiter.run(async () => 'ok')

    await expect(failing).rejects.toThrow('boom')
    await expect(following).resolves.toBe('ok')
    expect(limiter.active).toBe(0)
  })
})

describe('execGit', () => {
  let directory: string | undefined

  afterAll(async () => {
    if (directory) await rm(directory, { recursive: true, force: true })
  })

  it('returns git version output', async () => {
    await expect(execGit(['--version'])).resolves.toMatch(/^git version \d+\.\d+/)
  })

  it('rejects with ExecError carrying git stderr outside a repository', async () => {
    directory = await mkdtemp(join(tmpdir(), 'raswar-exec-'))
    const error = await execGit(['log', '-1'], { cwd: directory }).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(ExecError)
    const execError = error as ExecError
    expect(execError.stderr.toLowerCase()).toContain('not a git repository')
  })

  it('enforces its timeout on a hanging child process', async () => {
    // Integration exception: the timeout is real wall-clock behaviour of the
    // child process, so it is exercised against the platform clock (250 ms).
    await expect(execGit(['-c', 'alias.hang=!sleep 5', 'hang'], { timeoutMs: 250 })).rejects.toBeInstanceOf(ExecError)
  })
})
