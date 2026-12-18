import { spawn } from 'node:child_process'
import { ExecError, execGit } from '../util/exec'
import { parseDiffLog, type CommitFact, type FileFact } from './gitFacts'

const GIT_ENV = { ...process.env, GIT_TERMINAL_PROMPT: '0' }

export interface StreamGitOptions {
  signal?: AbortSignal
  timeoutMs?: number
  onStdout: (chunk: string) => void
}

/** Stream git stdout without buffering the whole output in memory. */
export function streamGit(args: string[], options: StreamGitOptions): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new ExecError('git command aborted', 'ABORT_ERR', 'aborted'))
      return
    }
    const child = spawn('git', args, { env: GIT_ENV, stdio: ['ignore', 'pipe', 'pipe'] })
    let stderr = ''
    let settled = false
    let timer: NodeJS.Timeout | undefined
    const finish = (complete: () => void): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', onAbort)
      complete()
    }
    const onAbort = (): void => {
      child.kill('SIGKILL')
      finish(() => reject(new ExecError('git command aborted', 'ABORT_ERR', 'aborted')))
    }
    options.signal?.addEventListener('abort', onAbort, { once: true })
    if (options.timeoutMs && options.timeoutMs > 0) {
      timer = setTimeout(() => {
        child.kill('SIGKILL')
        finish(() => reject(new ExecError(`git ${args.join(' ')} timed out`, 'ETIMEDOUT', 'timed out')))
      }, options.timeoutMs)
    }
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      if (!settled) options.onStdout(chunk)
    })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      stderr = (stderr + chunk).slice(-8192)
    })
    child.on('error', (error) => {
      finish(() => reject(
        (error as NodeJS.ErrnoException).code === 'ENOENT'
          ? new ExecError('git is not installed', 'ENOENT', error.message)
          : new ExecError(error.message, 'EGIT', error.message),
      ))
    })
    child.on('close', (code) => {
      finish(() => {
        if (code === 0) resolve()
        else {
          const aborted = options.signal?.aborted === true
          reject(new ExecError(
            `git ${args.join(' ')} ${aborted ? 'aborted' : 'failed'}: ${stderr.trim() || code}`,
            aborted ? 'ABORT_ERR' : 'EGIT',
            stderr,
          ))
        }
      })
    })
  })
}

function shortBody(dir: string, sha: string, signal?: AbortSignal): Promise<string> {
  return execGit(['-C', dir, 'show', '-s', '--format=%B', sha], { signal })
}

/** Fetch one commit's body and first-parent file changes on demand. */
export async function loadCommitFiles(
  dir: string,
  commit: CommitFact,
  signal?: AbortSignal,
): Promise<CommitFact> {
  let body = ''
  try {
    body = (await shortBody(dir, commit.sha, signal)).trim()
  } catch {
    body = ''
  }

  let files: FileFact[] = []
  try {
    const args = [
      '-C',
      dir,
      '-c',
      'color.ui=false',
      'show',
      '--format=%x1e%H',
      '--no-ext-diff',
      '--no-color',
      '--no-renames',
      '--numstat',
      '--raw',
    ]
    if (commit.parents.length > 1) args.push('--diff-merges=first-parent')
    if (commit.parents.length === 0) args.push('--root')
    args.push(commit.sha)
    const raw = await execGit(args, { signal })
    const diffs = parseDiffLog(raw)
    files = diffs.get(commit.sha) ?? [...diffs.values()][0] ?? []
  } catch {
    if (signal?.aborted) throw new Error('aborted')
  }

  return {
    ...commit,
    body,
    files,
    stats: {
      files: files.length,
      additions: files.reduce((sum, file) => sum + file.additions, 0),
      deletions: files.reduce((sum, file) => sum + file.deletions, 0),
    },
  }
}

/**
 * Commit SHAs touching a path in `--all` history. Uses a literal,
 * case-insensitive git pathspec so Git can prune history without rendering
 * every changed path (the latter is very slow on large trees).
 */
export async function pathCommitShas(
  dir: string,
  path: string,
  signal?: AbortSignal,
  timeoutMs = 120_000,
): Promise<Set<string>> {
  const cleaned = path.trim().replace(/^\.?\//, '')
  if (cleaned === '') return new Set()
  const pathspec = `:(icase)${cleaned}`
  const output = await execGit(
    ['-C', dir, 'log', '--all', '--full-history', '--no-renames', '--format=%H', '--', pathspec],
    { signal, timeoutMs },
  )
  return new Set(
    output
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => /^[0-9a-f]{40}$/.test(line)),
  )
}

export interface TreeFile {
  path: string
  ext: string
}

/** Read a repository tree's file list without checking out the working tree. */
export async function listTreeFiles(dir: string, ref = 'HEAD', signal?: AbortSignal): Promise<TreeFile[]> {
  const output = await execGit(['-C', dir, 'ls-tree', '-r', '--name-only', ref], { signal, timeoutMs: 240_000 })
  const files: TreeFile[] = []
  for (const path of output.split('\n')) {
    const cleaned = path.trim()
    if (!cleaned) continue
    const segments = cleaned.split('/')
    if (segments.some((segment) => segment.startsWith('.'))) continue
    if (segments.slice(0, -1).some((segment) => ['node_modules', 'dist', 'build', 'vendor', '.venv', 'venv', '__pycache__', 'target', 'coverage', '.next', 'out'].includes(segment))) continue
    const slash = cleaned.lastIndexOf('/')
    const base = slash === -1 ? cleaned : cleaned.slice(slash + 1)
    const dot = base.lastIndexOf('.')
    if (dot <= 0) continue
    const ext = base.slice(dot).toLowerCase()
    files.push({ path: cleaned, ext })
  }
  return files
}


