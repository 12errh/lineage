import { readFile, writeFile } from 'node:fs/promises'
import { execGit } from '../util/exec'
import { canonicalizeAuthors } from './authors'

export interface FileFact {
  path: string
  additions: number
  deletions: number
  status: string
}

export interface CommitFact {
  sha: string
  parents: string[]
  isMerge: boolean
  author: { name: string; email: string }
  date: string
  subject: string
  body: string
  files: FileFact[]
  stats: { files: number; additions: number; deletions: number }
}

export interface BranchFact {
  name: string
  tipSha: string
  isRemote: boolean
}

export interface Facts {
  version: 2
  repo: { url: string; owner: string; name: string; defaultBranch: string; headSha: string }
  branches: BranchFact[]
  commits: CommitFact[]
  order: string[]
}

export function countDefaultBranch(facts: Facts): number {
  const bySha = new Map(facts.commits.map((commit) => [commit.sha, commit]))
  const seen = new Set<string>()
  const stack = [facts.repo.headSha]

  while (stack.length > 0) {
    const sha = stack.pop()
    if (!sha || seen.has(sha)) continue
    const commit = bySha.get(sha)
    if (!commit) continue
    seen.add(sha)
    for (const parent of commit.parents) if (!seen.has(parent)) stack.push(parent)
  }

  return seen.size
}

export interface FactsInput {
  dir: string
  url: string
  owner: string
  name: string
}

const VERSION = 2

const isFacts = (value: unknown): value is Facts => {
  if (!value || typeof value !== 'object') return false
  const facts = value as Partial<Facts>
  return (
    facts.version === VERSION &&
    !!facts.repo &&
    typeof facts.repo.headSha === 'string' &&
    Array.isArray(facts.branches) &&
    Array.isArray(facts.commits) &&
    Array.isArray(facts.order)
  )
}

function splitRecord(record: string): { header: string[]; body: string } {
  const parts: string[] = []
  let rest = record
  for (let index = 0; index < 6; index += 1) {
    const at = rest.indexOf('\x1f')
    if (at === -1) break
    parts.push(rest.slice(0, at))
    rest = rest.slice(at + 1)
  }
  parts.push(rest)
  return { header: parts.slice(0, 6), body: parts[6] ?? '' }
}

export function parseCommitLog(output: string): CommitFact[] {
  const commits: CommitFact[] = []
  for (const raw of output.split('\x1e')) {
    const record = raw.replace(/^\n+/, '')
    if (!record.trim()) continue
    const { header } = splitRecord(record)
    const [sha, parents, authorName, authorEmail, date, subject] = header
    if (!sha || parents === undefined || authorName === undefined || authorEmail === undefined || date === undefined || subject === undefined) continue
    const parentList = parents.split(' ').filter(Boolean)
    commits.push({
      sha,
      parents: parentList,
      isMerge: parentList.length > 1,
      author: { name: authorName, email: authorEmail },
      date,
      subject: subject.trim(),
      body: '',
      files: [],
      stats: { files: 0, additions: 0, deletions: 0 },
    })
  }
  return commits
}

export function parseBodyLog(output: string): Map<string, string> {
  const bodies = new Map<string, string>()
  for (const raw of output.split('\x1e')) {
    const record = raw.replace(/^\n+/, '')
    if (!record.trim()) continue
    const at = record.indexOf('\x1f')
    if (at === -1) continue
    const sha = record.slice(0, at).trim()
    if (sha) bodies.set(sha, record.slice(at + 1).trim())
  }
  return bodies
}

export function parseDiffLog(output: string): Map<string, FileFact[]> {
  const diffs = new Map<string, FileFact[]>()
  for (const raw of output.split('\x1e')) {
    const record = raw.replace(/^\n+/, '')
    if (!record.trim()) continue
    const newline = record.indexOf('\n')
    const sha = (newline === -1 ? record : record.slice(0, newline)).trim()
    if (!sha) continue
    diffs.set(sha, parseNumstat(newline === -1 ? '' : record.slice(newline + 1)))
  }
  return diffs
}

export function parseNumstat(output: string): FileFact[] {
  const lines = output.split('\n').filter(Boolean)
  const numstat: { path: string; additions: number; deletions: number }[] = []
  const statuses = new Map<string, string>()

  for (const line of lines) {
    const match = /^(\d+|-)\t(\d+|-)\t(.+)$/.exec(line)
    if (match) {
      const [, added = '-', removed = '-', path = ''] = match
      numstat.push({
        path,
        additions: added === '-' ? 0 : Number(added),
        deletions: removed === '-' ? 0 : Number(removed),
      })
      continue
    }
    const raw = /^:\d{6} \d{6} [0-9a-f]+ [0-9a-f]+ ([A-Z])\d*\t(.+)$/.exec(line)
    if (raw) statuses.set(raw[2] ?? '', raw[1] ?? 'M')
  }

  return numstat.map((file) => ({
    path: file.path,
    additions: file.additions,
    deletions: file.deletions,
    status: statuses.get(file.path) ?? 'M',
  }))
}

async function readHeadSha(dir: string, signal?: AbortSignal): Promise<string> {
  return (await execGit(['-C', dir, 'rev-parse', '--verify', 'HEAD'], { signal })).trim()
}

async function readBranches(dir: string, signal?: AbortSignal): Promise<BranchFact[]> {
  const output = await execGit([
    '-C',
    dir,
    'for-each-ref',
    '--format=%(refname)%09%(objectname)',
    'refs/heads',
    'refs/remotes',
  ], { signal })
  const branches: BranchFact[] = []
  for (const line of output.split('\n')) {
    if (!line.trim()) continue
    const [ref, tipSha] = line.split('\t')
    if (!ref || !tipSha) continue
    if (ref === 'refs/remotes/origin/HEAD') continue
    const isRemote = ref.startsWith('refs/remotes/')
    const name = isRemote ? ref.replace(/^refs\/remotes\/[^/]+\//, '') : ref.replace(/^refs\/heads\//, '')
    branches.push({ name, tipSha, isRemote })
  }
  return branches
}

/**
 * Metadata-only facts for large histories. Reads one `git log` pass with no
 * numstat/raw diff stream, so memory stays bounded by commit metadata rather
 * than by every file changed in the repository's history.
 */
export async function buildMetaFacts(
  input: FactsInput,
  { signal }: { signal?: AbortSignal } = {},
): Promise<Facts> {
  const { dir, url, owner, name } = input
  const headSha = await readHeadSha(dir, signal)
  const defaultBranch = (await execGit(['-C', dir, 'symbolic-ref', '--short', 'HEAD'], { signal })).trim()
  const logOut = await execGit([
    '-C',
    dir,
    'log',
    '--all',
    '--topo-order',
    '--date-order',
    '--date=iso-strict',
    '--format=%x1e%H%x1f%P%x1f%an%x1f%ae%x1f%cI%x1f%s',
  ], { signal })
  if (signal?.aborted) throw new Error('aborted')
  const commits = parseCommitLog(logOut)
  canonicalizeAuthors(commits)
  return {
    version: VERSION,
    repo: { url, owner, name, defaultBranch, headSha: headSha.trim() },
    branches: await readBranches(dir, signal),
    commits,
    order: commits.map((commit) => commit.sha),
  }
}

export async function buildFacts(
  input: FactsInput,
  { cache = true, signal }: { cache?: boolean; signal?: AbortSignal } = {},
): Promise<Facts> {
  const { dir, url, owner, name } = input
  const cachePath = `${dir}.facts.json`
  const headSha = await readHeadSha(dir, signal)

  if (cache) {
    try {
      const parsed: unknown = JSON.parse(await readFile(cachePath, 'utf8'))
      if (isFacts(parsed) && parsed.repo.headSha === headSha) return parsed
    } catch {
      // No usable cache: rebuild from git.
    }
  }

  const defaultBranch = (await execGit(['-C', dir, 'symbolic-ref', '--short', 'HEAD'], { signal })).trim()
  const [logOut, bodyOut, diffOut] = await Promise.all([
    execGit([
      '-C',
      dir,
      'log',
      '--all',
      '--topo-order',
      '--date-order',
      '--date=iso-strict',
      '--format=%x1e%H%x1f%P%x1f%an%x1f%ae%x1f%cI%x1f%s',
    ], { signal }),
    execGit(['-C', dir, 'log', '--all', '--format=%x1e%H%x1f%b'], { signal }),
    execGit([
      '-C',
      dir,
      'log',
      '--all',
      '--topo-order',
      '--date-order',
      '--diff-merges=first-parent',
      '--no-renames',
      '--numstat',
      '--raw',
      '--format=%x1e%H',
    ], { signal }),
  ])
  if (signal?.aborted) throw new Error('aborted')

  const commits = parseCommitLog(logOut)
  const bodies = parseBodyLog(bodyOut)
  const diffs = parseDiffLog(diffOut)
  for (const commit of commits) {
    commit.body = bodies.get(commit.sha) ?? ''
    commit.files = diffs.get(commit.sha) ?? []
    commit.stats = {
      files: commit.files.length,
      additions: commit.files.reduce((sum, file) => sum + file.additions, 0),
      deletions: commit.files.reduce((sum, file) => sum + file.deletions, 0),
    }
  }

  canonicalizeAuthors(commits)

  const facts: Facts = {
    version: VERSION,
    repo: { url, owner, name, defaultBranch, headSha },
    branches: await readBranches(dir, signal),
    commits,
    order: commits.map((commit) => commit.sha),
  }
  if (signal?.aborted) throw new Error('aborted')
  await writeFile(cachePath, `${JSON.stringify(facts)}\n`)
  return facts
}
