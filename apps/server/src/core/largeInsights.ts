import type { CoChangePair, Hotspot, Insights, ModuleGraph } from '@raswar/shared'
import { parseNumstat, type FileFact } from './gitFacts'
import { streamGit } from './gitBacked'
import { learningPath } from './insights'

const LOCKFILES = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$/
const HOTSPOT_LIMIT = 8
const COCHANGE_LIMIT = 6
const MIN_CO_EDITS = 3
const MAX_PAIR_FILES = 200

interface HotspotAccum {
  commits: number
  churn: number
  additions: number
  deletions: number
  authors: string[]
  sha: string
  date: string
}

/**
 * Compute hotspots, co-change pairs and module churn by streaming one
 * `git log --numstat --raw` pass. Only aggregate maps are kept in memory, so
 * histories with tens of thousands of commits do not materialize every diff.
 */
export async function streamInsightsFromGit(
  dir: string,
  graph: ModuleGraph,
  signal?: AbortSignal,
  maxCommits = 4_000,
): Promise<Insights> {
  const files = new Map<string, HotspotAccum>()
  const edits = new Map<string, number>()
  const pairs = new Map<string, { n: number; sha: string }>()
  const fileModule = new Map<string, string>()
  for (const module of graph.modules) for (const file of module.files) fileModule.set(file, module.id)
  const moduleChurn = new Map<string, number>()

  const consumeRecord = (record: string): void => {
    const cleaned = record.replace(/^\n+/, '')
    if (!cleaned.trim()) return
    const newline = cleaned.indexOf('\n')
    const header = newline === -1 ? cleaned : cleaned.slice(0, newline)
    const [sha, author, , date] = header.split('\x1f')
    if (!sha) return
    const changed: FileFact[] = parseNumstat(newline === -1 ? '' : cleaned.slice(newline + 1))
    if (changed.length === 0) return

    const seen = new Set<string>()
    for (const file of changed) {
      if (seen.has(file.path) || LOCKFILES.test(file.path)) continue
      seen.add(file.path)
      const entry = files.get(file.path) ?? {
        commits: 0,
        churn: 0,
        additions: 0,
        deletions: 0,
        authors: [],
        sha,
        date: date ?? '',
      }
      entry.commits += 1
      const delta = file.additions + file.deletions
      entry.churn += delta
      entry.additions += file.additions
      entry.deletions += file.deletions
      if (author && !entry.authors.includes(author)) entry.authors.push(author)
      files.set(file.path, entry)

      const module = fileModule.get(file.path)
      if (module) moduleChurn.set(module, (moduleChurn.get(module) ?? 0) + delta)
    }

    const paths = [...seen].sort()
    for (const path of paths) edits.set(path, (edits.get(path) ?? 0) + 1)
    if (paths.length > MAX_PAIR_FILES) return
    for (let i = 0; i < paths.length; i += 1) {
      for (let j = i + 1; j < paths.length; j += 1) {
        const key = `${paths[i]}\u0000${paths[j]}`
        const pair = pairs.get(key) ?? { n: 0, sha }
        pair.n += 1
        pairs.set(key, pair)
      }
    }
  }

  let pending = ''
  await streamGit(
    [
      '-C',
      dir,
      'log',
      '--all',
      '--no-merges',
      `--max-count=${maxCommits}`,
      '--diff-merges=first-parent',
      '--no-renames',
      '--numstat',
      '--raw',
      '--format=%x1e%H%x1f%an%x1f%ae%x1f%cI',
    ],
    {
      signal,
      onStdout: (chunk) => {
        const parts = (pending + chunk).split('\x1e')
        pending = parts.pop() ?? ''
        for (const part of parts) consumeRecord(part)
      },
    },
  )
  if (pending.trim()) consumeRecord(pending)

  const hotspots: Hotspot[] = [...files.entries()]
    .map(([path, entry]) => ({ path, ...entry }))
    .sort((a, b) => b.churn - a.churn || b.commits - a.commits || a.path.localeCompare(b.path))
    .slice(0, HOTSPOT_LIMIT)

  const cochanges: CoChangePair[] = [...pairs.entries()]
    .filter(([, pair]) => pair.n >= MIN_CO_EDITS)
    .map(([key, pair]) => {
      const split = key.indexOf('\u0000')
      const a = key.slice(0, split)
      const b = key.slice(split + 1)
      const aEdits = edits.get(a) ?? pair.n
      const bEdits = edits.get(b) ?? pair.n
      const rarer = Math.min(aEdits, bEdits)
      return {
        a,
        b,
        n: pair.n,
        ratio: Math.round((pair.n / rarer) * 100) / 100,
        aEdits,
        bEdits,
        sha: pair.sha,
      }
    })
    .sort((x, y) => y.n - x.n || y.ratio - x.ratio || x.a.localeCompare(y.a) || x.b.localeCompare(y.b))
    .slice(0, COCHANGE_LIMIT)

  return {
    hotspots,
    cochanges,
    learningPath: learningPath(graph.modules, graph.edges, [], moduleChurn),
  }
}
