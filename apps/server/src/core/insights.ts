import type { CoChangePair, Hotspot, LearningStep, ModuleEdge, ModuleInfo } from '@raswar/shared'
import type { CommitFact } from './gitFacts'

const LOCKFILES = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$/
const HOTSPOT_LIMIT = 8
const COCHANGE_LIMIT = 6
const MIN_CO_EDITS = 3
const MAX_FILES_PER_COMMIT = 200

/** Files ranked by churn (lines added + removed) over non-merge commits. */
export function findHotspots(commits: CommitFact[], limit = HOTSPOT_LIMIT): Hotspot[] {
  const files = new Map<string, { commits: number; churn: number; authors: string[]; sha: string }>()

  for (const commit of commits) {
    if (commit.isMerge) continue
    const seen = new Set<string>()
    for (const file of commit.files) {
      if (seen.has(file.path) || LOCKFILES.test(file.path)) continue
      seen.add(file.path)
      const entry = files.get(file.path) ?? { commits: 0, churn: 0, authors: [], sha: commit.sha }
      entry.commits += 1
      entry.churn += file.additions + file.deletions
      if (!entry.authors.includes(commit.author.name)) entry.authors.push(commit.author.name)
      files.set(file.path, entry)
    }
  }

  return [...files.entries()]
    .map(([path, entry]) => ({ path, ...entry }))
    .sort((a, b) => b.churn - a.churn || b.commits - a.commits || a.path.localeCompare(b.path))
    .slice(0, limit)
}

/** File pairs edited in the same commit at least three times; ratio = co-edits / rarer file's edits. */
export function findCoChanges(commits: CommitFact[], minimum = MIN_CO_EDITS, limit = COCHANGE_LIMIT): CoChangePair[] {
  const edits = new Map<string, number>()
  const pairs = new Map<string, number>()

  for (const commit of commits) {
    if (commit.isMerge || commit.files.length < 2 || commit.files.length > MAX_FILES_PER_COMMIT) continue
    const paths = [...new Set(commit.files.map((file) => file.path).filter((path) => !LOCKFILES.test(path)))].sort()
    for (const path of paths) edits.set(path, (edits.get(path) ?? 0) + 1)
    for (let i = 0; i < paths.length; i += 1) {
      for (let j = i + 1; j < paths.length; j += 1) {
        const key = `${paths[i]}\u0000${paths[j]}`
        pairs.set(key, (pairs.get(key) ?? 0) + 1)
      }
    }
  }

  return [...pairs.entries()]
    .filter(([, n]) => n >= minimum)
    .map(([key, n]) => {
      const split = key.indexOf('\u0000')
      const a = key.slice(0, split)
      const b = key.slice(split + 1)
      const rarer = Math.min(edits.get(a) ?? n, edits.get(b) ?? n)
      return { a, b, n, ratio: Math.round((n / rarer) * 100) / 100 }
    })
    .sort((x, y) => y.n - x.n || y.ratio - x.ratio || x.a.localeCompare(y.a) || x.b.localeCompare(y.b))
    .slice(0, limit)
}

/** Deterministic reading order: entry points (no importers) first, then their dependencies. */
export function learningPath(modules: ModuleInfo[], edges: ModuleEdge[], commits: CommitFact[]): LearningStep[] {
  const fileModule = new Map<string, string>()
  for (const module of modules) for (const file of module.files) fileModule.set(file, module.id)

  const churn = new Map<string, number>()
  for (const commit of commits) {
    if (commit.isMerge) continue
    for (const file of commit.files) {
      const id = fileModule.get(file.path)
      if (id) churn.set(id, (churn.get(id) ?? 0) + file.additions + file.deletions)
    }
  }

  const importedBy = new Map<string, Set<string>>()
  const imports = new Map<string, Set<string>>()
  for (const module of modules) {
    importedBy.set(module.id, new Set())
    imports.set(module.id, new Set())
  }
  for (const edge of edges) {
    if (!importedBy.has(edge.from) || !importedBy.has(edge.to)) continue
    importedBy.get(edge.to)!.add(edge.from)
    imports.get(edge.from)!.add(edge.to)
  }

  const depth = new Map<string, number>()
  const resolve = (id: string, stack: Set<string>): number => {
    const cached = depth.get(id)
    if (cached !== undefined) return cached
    if (stack.has(id)) return 0
    stack.add(id)
    let value = 0
    for (const importer of importedBy.get(id) ?? []) value = Math.max(value, 1 + resolve(importer, stack))
    stack.delete(id)
    depth.set(id, value)
    return value
  }
  for (const module of modules) resolve(module.id, new Set())

  return modules
    .map((module): LearningStep => ({
      id: module.id,
      depth: depth.get(module.id) ?? 0,
      fanIn: importedBy.get(module.id)?.size ?? 0,
      fanOut: imports.get(module.id)?.size ?? 0,
      churn: churn.get(module.id) ?? 0,
    }))
    .sort((a, b) => a.depth - b.depth || b.fanIn - a.fanIn || b.churn - a.churn || a.id.localeCompare(b.id))
}
