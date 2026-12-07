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

export class RepoStore {
  readonly #entries = new Map<string, Entry>()
  readonly #listeners = new Map<string, Set<RepoListener>>()
  readonly #indexes = new Map<string, SearchIndex>()
  readonly #moduleGraphs = new Map<string, ModuleGraph>()
  readonly #insights = new Map<string, Insights>()
  readonly #avatars = new Map<string, Record<string, string>>()

  repoDir(id: string): string {
    return join(config().cacheDir, 'repos', id)
  }

  idFor(parsed: ParsedRepo): string {
    return createHash('sha256').update(parsed.key).digest('hex').slice(0, 12)
  }

  async start(parsed: ParsedRepo): Promise<{ repoId: string; cached: boolean }> {
    const repoId = this.idFor(parsed)
    const existing = this.#entries.get(repoId)
    if (existing && existing.status !== 'error') return { repoId, cached: true }

    const dir = this.repoDir(repoId)
    const adopted = existing ?? (await this.#adopt(repoId, parsed, dir))
    if (adopted) {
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

    void this.#run(repoId)
    return { repoId, cached: false }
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
      if (listeners.size === 0) this.#listeners.delete(repoId)
    }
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

  async #run(repoId: string): Promise<void> {
    const entry = this.#entries.get(repoId)
    if (!entry) return

    const update = (patch: Partial<Entry>, event: RepoEvent): void => {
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
      const result = await cloneRepo(entry.parsed, entry.dir, onPhase)
      update(
        { status: 'cloned', phase: 'cloned', ...result, percent: undefined },
        { type: 'phase', phase: 'cloned' },
      )
      const facts = await buildFacts({
        dir: entry.dir,
        url: entry.url,
        owner: entry.owner,
        name: entry.name,
      })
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
      const appError = error instanceof AppError ? error : new AppError('NETWORK', error instanceof Error ? error.message : String(error))
      const body = { code: appError.code, message: appError.message, hint: appError.hint }
      await rm(entry.dir, { recursive: true, force: true }).catch(() => undefined)
      update({ status: 'error', phase: 'error', error: body }, { type: 'error', error: body })
    }
  }
}
