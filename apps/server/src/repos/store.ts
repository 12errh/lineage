import { createHash } from 'node:crypto'
import { buildFacts, countDefaultBranch, type Facts } from '../core/gitFacts'
import { pickaxeFirst } from '../core/pickaxe'
import { buildModuleGraph } from '../core/moduleGraph'
import { fetchAvatars } from '../core/avatars'
import { buildSearchIndex, type SearchIndex } from '../core/search'
import { findCoChanges, findHotspots, learningPath } from '../core/insights'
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
}

interface Entry extends RepoSnapshot {
  dir: string
  parsed: ParsedRepo
}

export type RepoEvent =
  | { type: 'phase'; phase: string; percent?: number }
  | { type: 'done'; repoId: string }
  | { type: 'error'; error: { code: string; message: string; hint: string } }

export type RepoListener = (event: RepoEvent) => void

function publicSnapshot(entry: Entry): RepoSnapshot {
  const { dir: _dir, parsed: _parsed, ...snapshot } = entry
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

  async facts(repoId: string): Promise<Facts | undefined> {
    const entry = this.#entries.get(repoId)
    if (!entry || entry.status !== 'ready') return undefined
    return buildFacts({ dir: entry.dir, url: entry.url, owner: entry.owner, name: entry.name })
  }

  async moduleGraph(repoId: string): Promise<ModuleGraph | undefined> {
    const entry = this.#entries.get(repoId)
    if (!entry || entry.status !== 'ready') return undefined
    const cached = this.#moduleGraphs.get(repoId)
    if (cached) return cached
    const graph = await buildModuleGraph(entry.dir)
    this.#moduleGraphs.set(repoId, graph)
    return graph
  }

  async insights(repoId: string): Promise<Insights | undefined> {
    const entry = this.#entries.get(repoId)
    if (!entry || entry.status !== 'ready') return undefined
    const cached = this.#insights.get(repoId)
    if (cached) return cached
    const facts = await this.facts(repoId)
    const graph = await this.moduleGraph(repoId)
    if (!facts || !graph) return undefined
    const value: Insights = {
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
    return pickaxeFirst(entry.dir, needle, branch)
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
    try {
      await stat(join(dir, '.git'))
    } catch {
      return undefined
    }
    try {
      const defaultBranch = await execGit(['-C', dir, 'symbolic-ref', '--short', 'HEAD'])
      const commitCount = Number(await execGit(['-C', dir, 'rev-list', '--count', 'HEAD']))
      const totalCommits = Number(await execGit(['-C', dir, 'rev-list', '--count', '--all']))
      if (!Number.isFinite(totalCommits) || totalCommits === 0) return undefined
      const sizeBytes = await directorySize(dir)
      const refs = (await execGit(['-C', dir, 'for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes']))
        .split('\n')
        .filter((ref) => ref && ref !== 'refs/remotes/origin/HEAD')
      return {
        id: repoId,
        url: parsed.url,
        owner: parsed.kind === 'remote' ? parsed.owner : 'local',
        name: parsed.kind === 'remote' ? parsed.name : parsed.path.split('/').filter(Boolean).at(-1) ?? 'repository',
        status: 'ready',
        phase: 'ready',
        dir,
        parsed,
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
        { status: 'cloned', phase: 'cloned', ...result, percent: undefined },
        { type: 'phase', phase: 'cloned' },
      )
      const facts = await buildFacts({
        dir: entry.dir,
        url: entry.url,
        owner: entry.owner,
        name: entry.name,
      }, { signal })
      if (signal.aborted) throw new Error('aborted')
      this.#clearOrphanTimer(repoId)
      update(
        {
          status: 'ready',
          phase: 'ready',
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
