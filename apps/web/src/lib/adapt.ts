import type { CommitsResponse, GraphRow } from '@raswar/shared'
import type { RepoSnapshot } from './api'
import { AUTHORS, adoptAuthors, type Commit } from './data'

const HUES = ['#00818f', '#1656c6', '#c616bd', '#b8860b', '#2f7d32', '#8a4b2a', '#a03c78', '#3a7d7c']

const slug = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

function hueFor(name: string): string {
  let sum = 0
  for (const ch of name) sum = (sum + ch.charCodeAt(0)) % 997
  return HUES[sum % HUES.length]
}

export function authorKey(name: string): string {
  return slug(name) || 'unknown'
}

export function authorEntry(name: string, email: string): { name: string; email: string; hue: string } {
  return { name, email, hue: hueFor(name) }
}

export interface RepoSummary extends RepoSnapshot {
  defaultBranch: string
}

export interface AdaptedGraph {
  commits: Commit[]
  bySha: Record<string, Commit>
  branches: string[]
  authors: Record<string, { name: string; email: string; hue: string }>
}

/**
 * The design's Commit shape, filled from the server's graph response.
 * Branch names come from tip reachability so the branch filter is honest;
 * file-level data arrives with the diff slice.
 */
export function adaptCommits(
  response: CommitsResponse,
  now = Date.now(),
  { mergeAuthors = false, rows }: { mergeAuthors?: boolean; rows?: GraphRow[] } = {},
): AdaptedGraph {
  const sourceRows = rows ?? response.rows
  const bySha = new Map(sourceRows.map((row) => [row.sha, row]))
  const branchOf = new Map<string, string>()
  const ordered = [...response.refs].sort((a, b) => {
    if (a.name === response.defaultBranch && b.name !== response.defaultBranch) return -1
    if (b.name === response.defaultBranch && a.name !== response.defaultBranch) return 1
    if (a.isRemote !== b.isRemote) return a.isRemote ? 1 : -1
    return 0
  })

  for (const ref of ordered) {
    const stack = [ref.tipSha]
    while (stack.length > 0) {
      const sha = stack.pop()
      if (!sha || branchOf.has(sha)) continue
      const row = bySha.get(sha)
      if (!row) continue
      branchOf.set(sha, ref.name)
      stack.push(...row.parents)
    }
  }

  const authors: AdaptedGraph['authors'] = {}
  const commits = sourceRows.map((row): Commit => {
    const key = authorKey(row.author)
    authors[key] ??= { name: row.author, email: AUTHORS[key]?.email ?? '', hue: hueFor(row.author) }
    return {
      sha: row.sha,
      parents: row.parents,
      lane: row.lane,
      branch: branchOf.get(row.sha) ?? response.defaultBranch,
      author: key,
      daysAgo: Math.max(0, Math.floor((now - Date.parse(row.date)) / 86_400_000)),
      message: row.subject,
      files: [],
      isMerge: row.isMerge,
      ...(row.statsAvailable === false ? {} : { stats: { files: row.stats.files, add: row.stats.additions, del: row.stats.deletions } }),
    }
  })

  if (mergeAuthors) Object.assign(AUTHORS, authors)
  else adoptAuthors(authors)
  const branches = [...new Set([response.defaultBranch, ...ordered.map((ref) => ref.name)])]
  const byRecord = Object.fromEntries(commits.map((commit) => [commit.sha, commit]))
  return { commits, bySha: byRecord, branches, authors }
}
