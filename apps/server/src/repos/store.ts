import { createHash } from 'node:crypto'
import { buildFacts, buildMetaFacts, countDefaultBranch, type CommitFact, type Facts } from '../core/gitFacts'
import { pickaxeFirst } from '../core/pickaxe'
import { buildModuleGraph, buildModuleGraphFromGit } from '../core/moduleGraph'
import { fetchAvatars } from '../core/avatars'
import { buildSearchIndex, type SearchIndex } from '../core/search'
import { findCoChanges, findHotspots, learningPath } from '../core/insights'
import { loadCommitFiles, pathCommitShas } from '../core/gitBacked'
import { streamInsightsFromGit } from '../core/largeInsights'
import { mkdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { AppError } from '../errors'
import { config } from '../config'
import { execGit } from '../util/exec'
import { cloneRepo, directorySize, type PhaseEvent } from './clone'
import type { ParsedRepo } from './url'
import type { Insights, ModuleGraph, SearchHit } from '@raswar/shared'

export interface RepoSnapshot {
  id: string
  url: string
  owner: string
  name: string
  status: 'queued' | 'cloning' | 'cloned' | 'ready' | 'error'
  phase: string
  percent?: number
  error?: { code: string; message: string; hint: string }
  sizeBytes?: number
  commitCount?: number
  totalCommits?: number
  branchCount?: number
  defaultBranch?: string
  shallow?: boolean
}

interface Entry extends RepoSnapshot {
  dir: string
  parsed: ParsedRepo
  metaOnly: boolean
  partial: boolean
}

export type RepoEvent =
  | { type: 'phase'; phase: string; percent?: number }
  | { type: 'done'; repoId: string }
  | { type: 'error'; error: { code: string; message: string; hint: string } }

export type RepoListener = (event: RepoEvent) => void

function publicSnapshot(entry: Entry): RepoSnapshot {
  const { dir: _dir, parsed: _parsed, metaOnly: _meta, partial: _partial, ...snapshot } = entry
  return snapshot
}

const ORPHAN_CANCEL_MS = 5_000

export class RepoStore {
  readonly #entries = new Map<string, Entry>()
  readonly #listeners = new Map<string, Set<RepoListener>>()
  readonly #indexes = new Map<string, SearchIndex>()
  readonly #moduleGraphs = new Map<string, ModuleGraph>()
  readonly #insights = new Map<string, Insights>()
  readonly #avatars = new Map<string, Record<string, string>>()
  readonly #metaFacts = new Map<string, Facts>()
  readonly #metaBuilds = new Map<string, Promise<Facts>>()
  readonly #commitFacts = new Map<string, Map<string, CommitFact>>()
  readonly #commitBuilds = new Map<string, Promise<CommitFact | undefined>>()
  readonly #deepenings = new Map<string, Promise<RepoSnapshot>>()
  readonly #controllers = new Map<string, AbortController>()
  readonly #runs = new Map<string, Promise<void>>()
  readonly #cancellations = new Map<string, Promise<void>>()
  readonly #orphanTimers = new Map<string, NodeJS.Timeout>()

  repoDir(id: string): string {
    return join(config().cacheDir, 'repos', id)
  }

  idFor(parsed: ParsedRepo): string {
    return createHash('sha256').update(parsed.key).digest('hex').slice(0, 12)
  }

  async start(parsed: ParsedRepo): Promise<{ repoId: string; cached: boolean }> {
    const repoId = this.idFor(parsed)
    const pendingCancel = this.#cancellations.get(repoId)
    if (pendingCancel) await pendingCancel
    const existing = this.#entries.get(repoId)
    if (existing && existing.status !== 'error') return { repoId, cached: true }

    const dir = this.repoDir(repoId)
    const adopted = await this.#adopt(repoId, parsed, dir)
    if (adopted) {
      this.#clearOrphanTimer(repoId)
      this.#entries.set(repoId, adopted)
      return { repoId, cached: true }
    }

    this.#entries.set(repoId, {
      id: repoId,
      url: parsed.url,
      owner: parsed.kind === 'remote' ? parsed.owner : 'local',
      name: parsed.kind === 'remote' ? parsed.name : parsed.path.split('/').filter(Boolean).at(-1) ?? 'repository',
      status: 'queued',
      phase: 'queued',
      dir,
      parsed,
      metaOnly: false,
      partial: false,
    })

    this.#launch(repoId)
    return { repoId, cached: false }
  }

  async cancel(repoId: string): Promise<boolean> {
    const entry = this.#entries.get(repoId)
    if (!entry) return false
    if (entry.status === 'ready' || entry.status === 'error') return false
    const existing = this.#cancellations.get(repoId)
    if (existing) {
      await existing
      return true
    }

    this.#clearOrphanTimer(repoId)
    const controller = this.#controllers.get(repoId)
    const run = this.#runs.get(repoId)
    this.#entries.delete(repoId)
    controller?.abort()

    const cleanup = (async () => {
      if (run) await run.catch(() => undefined)
      await this.#cleanup(repoId)
      this.#controllers.delete(repoId)
      this.#runs.delete(repoId)
      this.#cancellations.delete(repoId)
    })()
    this.#cancellations.set(repoId, cleanup)
    await cleanup
    return true
  }

  isMetaOnly(repoId: string): boolean {
    return this.#entries.get(repoId)?.metaOnly === true
  }

  isPartial(repoId: string): boolean {
    return this.#entries.get(repoId)?.partial === true
  }

  async facts(repoId: string): Promise<Facts | undefined> {
    const entry = this.#entries.get(repoId)
    if (!entry || entry.status !== 'ready') return undefined
    if (!entry.metaOnly) {
      return buildFacts({ dir: entry.dir, url: entry.url, owner: entry.owner, name: entry.name })
    }
    const cached = this.#metaFacts.get(repoId)
    if (cached) return cached
    const running = this.#metaBuilds.get(repoId)
    if (running) return running
    const pending = buildMetaFacts({ dir: entry.dir, url: entry.url, owner: entry.owner, name: entry.name })
      .then((facts) => {
        this.#cacheMetaFacts(repoId, facts)
        return facts
      })
      .finally(() => this.#metaBuilds.delete(repoId))
    this.#metaBuilds.set(repoId, pending)
    return pending
  }

  /** Expand a metadata-only commit with body, first-parent file list and stats on demand. */
  async commitFact(repoId: string, sha: string): Promise<CommitFact | undefined> {
    const entry = this.#entries.get(repoId)
    if (!entry || entry.status !== 'ready') return undefined
    const facts = await this.facts(repoId)
    if (!facts) return undefined
    const commit = facts.commits.find((candidate) => candidate.sha === sha)
    if (!commit) return undefined
    if (!entry.metaOnly) return commit
    let cache = this.#commitFacts.get(repoId)
    const cached = cache?.get(sha)
    if (cached) return cached
    const inflightKey = `${repoId}:${sha}`
    const running = this.#commitBuilds.get(inflightKey)
    if (running) return running
    const pending = loadCommitFiles(entry.dir, commit)
      .then((loaded) => {
        if (!cache) {
          cache = new Map<string, CommitFact>()
          this.#commitFacts.set(repoId, cache)
        }
        cache.set(sha, loaded)
        return loaded
      })
      .finally(() => this.#commitBuilds.delete(inflightKey))
    this.#commitBuilds.set(inflightKey, pending)
    return pending
  }

  async pathMatches(repoId: string, path: string, signal?: AbortSignal): Promise<Set<string>> {
    const entry = this.#entries.get(repoId)
    if (!entry || entry.status !== 'ready') return new Set()
    return pathCommitShas(entry.dir, path, signal)
  }

  /** Fetch one more shallow window from origin and rebuild metadata facts. */
  async deepen(repoId: string): Promise<RepoSnapshot | undefined> {
    const entry = this.#entries.get(repoId)
    if (!entry || entry.status !== 'ready') return undefined
    if (!entry.partial) return publicSnapshot(entry)
    const running = this.#deepenings.get(repoId)
    if (running) return running
    const pending = (async () => {
      try {
        await execGit([
          '-C',
          entry.dir,
          'fetch',
          `--deepen=${config().shallowDepth}`,
          '--filter=blob:none',
          '--no-tags',
          'origin',
        ])
        const facts = await buildMetaFacts({
          dir: entry.dir,
          url: entry.url,
          owner: entry.owner,
          name: entry.name,
        })
        this.#cacheMetaFacts(repoId, facts)
        this.#insights.delete(repoId)
        this.#deepenings.delete(repoId)
        entry.commitCount = countDefaultBranch(facts)
        entry.totalCommits = facts.commits.length
        entry.branchCount = facts.branches.length
        entry.defaultBranch = facts.repo.defaultBranch
        entry.sizeBytes = await directorySize(entry.dir).catch(() => entry.sizeBytes)
        return publicSnapshot(entry)
      } catch (error) {
        this.#deepenings.delete(repoId)
        const detail = error instanceof Error ? error.message : String(error)
        if (/no space left|quota|enospc/i.test(detail)) throw new AppError('TOO_LARGE', 'local storage is full')
        throw new AppError('NETWORK', detail)
      }
    })()
    this.#deepenings.set(repoId, pending)
    return pending
  }

  async moduleGraph(repoId: string): Promise<ModuleGraph | undefined> {
    const entry = this.#entries.get(repoId)
    if (!entry || entry.status !== 'ready') return undefined
    const cached = this.#moduleGraphs.get(repoId)
    if (cached) return cached
    const graph = entry.partial ? await buildModuleGraphFromGit(entry.dir) : await buildModuleGraph(entry.dir)
    this.#moduleGraphs.set(repoId, graph)
    return graph
  }

  async insights(repoId: string): Promise<Insights | undefined> {
    const entry = this.#entries.get(repoId)
    if (!entry || entry.status !== 'ready') return undefined
    const cached = this.#insights.get(repoId)
    if (cached) return cached
    if (entry.metaOnly && entry.partial) {
      const value: Insights = { hotspots: [], cochanges: [], learningPath: [] }
      this.#insights.set(repoId, value)
      return value
    }
    const facts = await this.facts(repoId)
    const graph = await this.moduleGraph(repoId)
    if (!facts || !graph) return undefined
    const value: Insights = entry.metaOnly
      ? await streamInsightsFromGit(entry.dir, graph, undefined, config().insightsWindow)
      : {
          hotspots: findHotspots(facts.commits),
          cochanges: findCoChanges(facts.commits),
          learningPath: learningPath(graph.modules, graph.edges, facts.commits),
        }
    this.#insights.set(repoId, value)
    return value
  }

  async pickaxe(repoId: string, needle: string, branch: string): Promise<string | undefined> {
    const entry = this.#entries.get(repoId)
    if (!entry || entry.status !== 'ready') return undefined
    if (entry.partial) return undefined
    return pickaxeFirst(entry.dir, needle, branch, entry.metaOnly ? 30_000 : undefined)
  }

  async avatars(repoId: string): Promise<Record<string, string>> {
    const cached = this.#avatars.get(repoId)
    if (cached) return cached
    const facts = await this.facts(repoId)
    if (!facts) return {}
    const map = await fetchAvatars(facts.repo.owner, facts.repo.name)
    this.#avatars.set(repoId, map)
    return map
  }

  async authorList(repoId: string): Promise<Array<{ name: string; email: string }>> {
    const facts = await this.facts(repoId)
    if (!facts) return []
    const counts = new Map<string, { name: string; email: string; count: number }>()
    for (const commit of facts.commits) {
      const key = commit.author.email.toLowerCase() || commit.author.name.toLowerCase()
      const known = counts.get(key)
      if (known) known.count += 1
      else counts.set(key, { name: commit.author.name, email: commit.author.email, count: 1 })
    }
    return [...counts.values()]
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
      .map(({ name, email }) => ({ name, email }))
  }

  async search(repoId: string, query: string, limit: number, combineWith: 'AND' | 'OR' = 'AND'): Promise<SearchHit[] | undefined> {
    const entry = this.#entries.get(repoId)
    if (!entry || entry.status !== 'ready') return undefined

    if (entry.metaOnly) {
      const facts = await this.facts(repoId)
      if (!facts) return undefined
      return searchMetaCommits(facts.commits, query, limit, combineWith)
    }

    let index = this.#indexes.get(repoId)
    if (!index) {
      const facts = await this.facts(repoId)
      if (!facts) return undefined
      index = buildSearchIndex(facts)
      this.#indexes.set(repoId, index)
    }

    return index.search(query, { combineWith }).slice(0, limit).map((result) => ({
      sha: String(result.id),
      subject: String(result.subject),
      author: String(result.author).replace(/\s+\S+@\S+$/, ''),
      date: String(result.date),
      isMerge: Boolean(result.isMerge),
      score: result.score,
    }))
  }

  get(repoId: string): RepoSnapshot | undefined {
    const entry = this.#entries.get(repoId)
    return entry ? publicSnapshot(entry) : undefined
  }

  subscribe(repoId: string, listener: RepoListener): (() => void) | undefined {
    const entry = this.#entries.get(repoId)
    if (!entry) return undefined
    this.#clearOrphanTimer(repoId)

    let listeners = this.#listeners.get(repoId)
    if (!listeners) {
      listeners = new Set()
      this.#listeners.set(repoId, listeners)
    }
    listeners.add(listener)

    if (entry.status === 'ready') listener({ type: 'done', repoId })
    else if (entry.status === 'error' && entry.error) listener({ type: 'error', error: entry.error })
    else listener({ type: 'phase', phase: entry.phase, ...(entry.percent !== undefined ? { percent: entry.percent } : {}) })

    return () => {
      listeners.delete(listener)
      if (listeners.size === 0) {
        this.#listeners.delete(repoId)
        const current = this.#entries.get(repoId)
        if (current && current.status !== 'ready' && current.status !== 'error') this.#scheduleOrphanCancel(repoId)
      }
    }
  }

  /** Keep one large metadata index resident at a time; rebuild on switch instead of risking OOM. */
  #cacheMetaFacts(repoId: string, facts: Facts): void {
    for (const key of [...this.#metaFacts.keys()]) {
      if (key === repoId) continue
      this.#metaFacts.delete(key)
      this.#commitFacts.delete(key)
    }
    for (const key of [...this.#commitBuilds.keys()]) {
      if (!key.startsWith(`${repoId}:`)) this.#commitBuilds.delete(key)
    }
    this.#metaFacts.set(repoId, facts)
  }

  #clearOrphanTimer(repoId: string): void {
    const timer = this.#orphanTimers.get(repoId)
    if (timer) {
      clearTimeout(timer)
      this.#orphanTimers.delete(repoId)
    }
  }

  #scheduleOrphanCancel(repoId: string): void {
    this.#clearOrphanTimer(repoId)
    const timer = setTimeout(() => {
      this.#orphanTimers.delete(repoId)
      if ((this.#listeners.get(repoId)?.size ?? 0) > 0) return
      const current = this.#entries.get(repoId)
      if (!current || current.status === 'ready' || current.status === 'error') return
      void this.cancel(repoId)
    }, ORPHAN_CANCEL_MS)
    timer.unref?.()
    this.#orphanTimers.set(repoId, timer)
  }

  async #cleanup(repoId: string): Promise<void> {
    const dir = this.repoDir(repoId)
    this.#metaFacts.delete(repoId)
    this.#metaBuilds.delete(repoId)
    this.#commitFacts.delete(repoId)
    this.#deepenings.delete(repoId)
    this.#indexes.delete(repoId)
    this.#moduleGraphs.delete(repoId)
    this.#insights.delete(repoId)
    this.#avatars.delete(repoId)
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    await rm(`${dir}.facts.json`, { force: true }).catch(() => undefined)
  }

  #launch(repoId: string): void {
    const controller = new AbortController()
    this.#controllers.set(repoId, controller)
    const run = this.#run(repoId, controller.signal).finally(() => {
      if (this.#controllers.get(repoId) === controller) {
        this.#controllers.delete(repoId)
        this.#runs.delete(repoId)
      }
    })
    this.#runs.set(repoId, run)
  }

  async #adopt(repoId: string, parsed: ParsedRepo, dir: string): Promise<Entry | undefined> {
    let repo = false
    try {
      await stat(join(dir, '.git'))
      repo = true
    } catch {
      try {
        await stat(join(dir, 'HEAD'))
        await stat(join(dir, 'objects'))
        repo = true
      } catch {
        repo = false
      }
    }
    if (!repo) return undefined
    try {
      const defaultBranch = await execGit(['-C', dir, 'symbolic-ref', '--short', 'HEAD'])
      const check = (args: string[]): Promise<string> => execGit(args)
      const commitCount = Number(await check(['-C', dir, 'rev-list', '--count', 'HEAD']))
      const totalCommits = Number(await check(['-C', dir, 'rev-list', '--count', '--all']))
      if (!Number.isFinite(totalCommits) || totalCommits === 0) return undefined
      const sizeBytes = await directorySize(dir)
      const refs = (await check(['-C', dir, 'for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes']))
        .split('\n')
        .filter((ref) => ref && ref !== 'refs/remotes/origin/HEAD')
      const shallow = (await check(['-C', dir, 'rev-parse', '--is-shallow-repository'])).trim() === 'true'
      return {
        id: repoId,
        url: parsed.url,
        owner: parsed.kind === 'remote' ? parsed.owner : 'local',
        name: parsed.kind === 'remote' ? parsed.name : parsed.path.split('/').filter(Boolean).at(-1) ?? 'repository',
        status: 'ready',
        phase: 'ready',
        dir,
        parsed,
        metaOnly: shallow || totalCommits > config().metaCommitThreshold,
        partial: shallow,
        shallow,
        defaultBranch,
        commitCount,
        totalCommits,
        sizeBytes,
        branchCount: refs.length,
      }
    } catch {
      return undefined
    }
  }

  async #run(repoId: string, signal: AbortSignal): Promise<void> {
    const entry = this.#entries.get(repoId)
    if (!entry) return

    const update = (patch: Partial<Entry>, event: RepoEvent): void => {
      if (this.#entries.get(repoId) !== entry) return
      Object.assign(entry, patch)
      const listeners = this.#listeners.get(repoId)
      if (listeners) for (const listener of [...listeners]) listener(event)
    }

    update({ status: 'cloning', phase: 'cloning', percent: 0 }, { type: 'phase', phase: 'cloning', percent: 0 })
    for (const key of [...this.#metaFacts.keys()]) {
      if (key !== repoId) this.#metaFacts.delete(key)
    }
    this.#metaFacts.delete(repoId)
    this.#commitFacts.clear()
    this.#commitBuilds.clear()
    this.#indexes.delete(repoId)
    this.#moduleGraphs.delete(repoId)
    this.#insights.delete(repoId)
    this.#avatars.delete(repoId)

    const onPhase = (event: PhaseEvent): void => {
      update(
        { phase: event.phase, ...(event.percent !== undefined ? { percent: event.percent } : {}) },
        { type: 'phase', phase: event.phase, ...(event.percent !== undefined ? { percent: event.percent } : {}) },
      )
    }

    try {
      await mkdir(join(entry.dir, '..'), { recursive: true })
      const result = await cloneRepo(entry.parsed, entry.dir, onPhase, signal)
      if (signal.aborted) throw new Error('aborted')
      update(
        {
          status: 'cloned',
          phase: 'cloned',
          sizeBytes: result.sizeBytes,
          commitCount: result.commitCount,
          defaultBranch: result.defaultBranch,
          shallow: result.shallow,
          percent: undefined,
        },
        { type: 'phase', phase: 'cloned' },
      )
      const metaOnly = result.partial || result.commitCount > config().metaCommitThreshold
      const facts = metaOnly
        ? await (async () => {
            onPhase({ phase: 'facts' })
            return buildMetaFacts({
              dir: entry.dir,
              url: entry.url,
              owner: entry.owner,
              name: entry.name,
            }, { signal })
          })()
        : await buildFacts({
            dir: entry.dir,
            url: entry.url,
            owner: entry.owner,
            name: entry.name,
          }, { signal })
      if (signal.aborted) throw new Error('aborted')
      if (metaOnly) this.#cacheMetaFacts(repoId, facts)
      this.#clearOrphanTimer(repoId)
      update(
        {
          status: 'ready',
          phase: 'ready',
          metaOnly,
          partial: result.partial,
          shallow: result.shallow,
          commitCount: countDefaultBranch(facts),
          totalCommits: facts.commits.length,
          branchCount: facts.branches.length,
          defaultBranch: facts.repo.defaultBranch,
        },
        { type: 'done', repoId },
      )
    } catch (error) {
      await this.#cleanup(repoId)
      if (signal.aborted) return
      const appError = error instanceof AppError ? error : new AppError('NETWORK', error instanceof Error ? error.message : String(error))
      const body = { code: appError.code, message: appError.message, hint: appError.hint }
      this.#clearOrphanTimer(repoId)
      update({ status: 'error', phase: 'error', error: body }, { type: 'error', error: body })
    }
  }
}

function searchMetaCommits(commits: CommitFact[], query: string, limit: number, combineWith: 'AND' | 'OR'): SearchHit[] {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return []
  const phrase = query.toLowerCase()
  const best: SearchHit[] = []
  const insert = (hit: SearchHit): void => {
    if (best.length < limit) {
      best.push(hit)
      best.sort((a, b) => b.score - a.score || b.date.localeCompare(a.date))
      return
    }
    const last = best.at(-1)
    if (last && (hit.score > last.score || (hit.score === last.score && hit.date > last.date))) {
      best[best.length - 1] = hit
      best.sort((a, b) => b.score - a.score || b.date.localeCompare(a.date))
    }
  }
  for (const commit of commits) {
    const subject = commit.subject.toLowerCase()
    const author = `${commit.author.name} ${commit.author.email}`.toLowerCase()
    const haystack = `${subject}\n${author}\n${commit.sha}`
    let matched = 0
    for (const token of tokens) if (haystack.includes(token)) matched += 1
    if (combineWith === 'AND' ? matched !== tokens.length : matched === 0) continue
    const score = matched * 10 + (subject.includes(phrase) ? 25 : 0) + (subject.startsWith(tokens[0] ?? '') ? 8 : 0)
    insert({
      sha: commit.sha,
      subject: commit.subject,
      author: commit.author.name,
      date: commit.date,
      isMerge: commit.isMerge,
      score,
    })
  }
  return best
}
