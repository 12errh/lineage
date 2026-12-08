import type { ChatResponse, ChatScope, ModuleGraph, ModuleInfo } from '@raswar/shared'
import { cachedJson } from '../ai/cache'
import { generateJson, type ChatMessage } from '../ai/provider'
import { verifyAnswer, type AiAnswer, type FactScope } from '../ai/verify'
import { llmConfig } from '../config'
import { countDefaultBranch, type CommitFact, type Facts } from './gitFacts'
import type { ResolvedRange } from './range'

const MAX_QUESTION = 1000
const BODY_BUDGET = 1200
const FILE_BUDGET = 60
const MODULE_FILE_BUDGET = 80
const MODULE_COMMIT_BUDGET = 8
const EDGE_BUDGET = 40

const STOP = new Set([
  'when', 'was', 'were', 'the', 'added', 'introduced', 'first', 'who', 'what', 'why', 'how', 'does', 'did',
  'is', 'are', 'to', 'of', 'in', 'and', 'a', 'an', 'this', 'that', 'with', 'for', 'it', 'me', 'show', 'tell',
  'about', 'change', 'changed', 'changes', 'which', 'where', 'do', 'be', 'been', 'has', 'have', 'had', 'can',
  'wrote', 'written',
  'could', 'would', 'should', 'there', 'their', 'they', 'them', 'we', 'you', 'i', 'on', 'at', 'by', 'from',
])

export interface Retrieved {
  commits: CommitFact[]
  via: 'pickaxe' | 'search' | 'overview'
  needle?: string
}

class UnverifiedAnswer extends Error {}

function tokens(question: string): string[] {
  return question
    .toLowerCase()
    .split(/[^a-z0-9_./$-]+/)
    .filter((token) => token.length > 1 && !STOP.has(token))
}

function commitPack(commit: CommitFact): string {
  const body = commit.body.trim().slice(0, BODY_BUDGET)
  const files = commit.files
    .slice(0, FILE_BUDGET)
    .map((file) => `${file.path} (${file.status}, +${file.additions} −${file.deletions})`)
    .join('\n')
  return [
    `Commit: ${commit.sha}`,
    `Subject: ${commit.subject}`,
    commit.body.trim() === '' ? 'Message: (none)' : `Message:\n${body}`,
    `Author: ${commit.author.name} <${commit.author.email}>`,
    `Date: ${commit.date}`,
    `Merge: ${commit.isMerge ? 'yes' : 'no'}`,
    `Files changed: ${commit.stats.files}, +${commit.stats.additions} −${commit.stats.deletions}`,
    `Files:\n${files}`,
  ].join('\n')
}

function moduleCommits(facts: Facts, module: ModuleInfo): CommitFact[] {
  const owned = new Set(module.files)
  return facts.commits
    .filter((commit) => commit.files.some((file) => owned.has(file.path)))
    .sort((a, b) => b.date.localeCompare(a.date))
}

function modulePack(module: ModuleInfo, graph: ModuleGraph, commits: CommitFact[]): string {
  const files = module.files.slice(0, MODULE_FILE_BUDGET)
  const depends = graph.edges.filter((edge) => edge.from === module.id).slice(0, EDGE_BUDGET)
  const usedBy = graph.edges.filter((edge) => edge.to === module.id).slice(0, EDGE_BUDGET)
  const recent = commits.slice(0, MODULE_COMMIT_BUDGET).map((commit) => {
    const touched = commit.files.filter((file) => module.files.includes(file.path)).map((file) => file.path)
    return `${commit.sha} · ${commit.subject} (${touched.join(', ')})`
  })
  return [
    `Module: ${module.id} (${module.label}, kind ${module.kind})`,
    `Path: ${module.path}`,
    `Files (${module.files.length}):\n${files.join('\n')}`,
    depends.length === 0
      ? 'Depends on: nothing'
      : `Depends on:\n${depends.map((edge) => `${edge.to} (weight ${edge.weight})`).join('\n')}`,
    usedBy.length === 0
      ? 'Used by: nothing'
      : `Used by:\n${usedBy.map((edge) => `${edge.from} (weight ${edge.weight})`).join('\n')}`,
    recent.length === 0 ? 'Recent commits: none' : `Recent commits:\n${recent.join('\n')}`,
  ].join('\n')
}

function scopedScope(module: ModuleInfo, commits: CommitFact[]): FactScope {
  const filesBySha: Record<string, string[]> = {}
  for (const commit of commits) {
    filesBySha[commit.sha] = commit.files.map((file) => file.path).filter((path) => module.files.includes(path))
  }
  return { shas: commits.map((commit) => commit.sha), filesBySha }
}

function heuristicCommit(commit: CommitFact): ChatResponse {
  const names = commit.files.slice(0, 5).map((file) => file.path)
  const rest = commit.files.length - names.length
  const text =
    `The language model is unavailable, so this is read directly from git. ` +
    `Commit ${commit.sha.slice(0, 7)} changes ${commit.stats.files} file(s) with +${commit.stats.additions} −${commit.stats.deletions}: ` +
    `${names.join(', ')}${rest > 0 ? `, plus ${rest} more` : ''}.`
  return {
    answer: text,
    citations: commit.files.length === 0 ? [] : [{ sha: commit.sha, files: commit.files.map((file) => file.path) }],
    insufficient: false,
    mode: 'heuristic',
    searched: 1,
  }
}

function heuristicModule(commit: CommitFact | undefined, module: ModuleInfo, graph: ModuleGraph, searched: number): ChatResponse {
  const depends = graph.edges.filter((edge) => edge.from === module.id).map((edge) => edge.to)
  const usedBy = graph.edges.filter((edge) => edge.to === module.id).map((edge) => edge.from)
  const text =
    `The language model is unavailable, so this is read directly from the module graph. ` +
    `Module ${module.id} contains ${module.files.length} file(s) under ${module.path}. ` +
    (depends.length > 0 ? `It depends on ${depends.join(', ')}. ` : 'It has no internal dependencies. ') +
    (usedBy.length > 0 ? `It is used by ${usedBy.join(', ')}.` : 'Nothing in the repository imports it.')
  const citations =
    commit === undefined
      ? []
      : [
          {
            sha: commit.sha,
            files: commit.files.map((file) => file.path).filter((path) => module.files.includes(path)),
          },
        ]
  return { answer: text, citations, insufficient: false, mode: 'heuristic', searched }
}

function rangeStats(range: ResolvedRange): { authors: string; files: string; merges: number } {
  const authors = new Map<string, number>()
  const churn = new Map<string, number>()
  let merges = 0
  for (const commit of range.commits) {
    authors.set(commit.author.name, (authors.get(commit.author.name) ?? 0) + 1)
    if (commit.isMerge) merges += 1
    for (const file of commit.files) churn.set(file.path, (churn.get(file.path) ?? 0) + file.additions + file.deletions)
  }
  return {
    authors: [...authors.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, count]) => `${name} (${count})`)
      .join(', '),
    files: [...churn.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([path, value]) => `${path} (${value})`)
      .join(', '),
    merges,
  }
}

function rangePack(range: ResolvedRange): string {
  const stats = rangeStats(range)
  const shown = range.commits.slice(0, 30)
  const rows = shown.map((commit) => {
    const files = commit.files.slice(0, 6).map((file) => file.path).join(', ')
    return `${commit.sha} ${commit.subject} — ${commit.author.name}, ${commit.date.slice(0, 10)}${commit.isMerge ? ' (merge)' : ''}; ${commit.stats.files} file(s), +${commit.stats.additions} −${commit.stats.deletions}${files ? `; ${files}` : ''}`
  })
  return [
    `Selected range: ${range.from}..${range.to}`,
    `Commits in range: ${range.commits.length}`,
    `Merge commits: ${stats.merges}`,
    `Authors by commits: ${stats.authors}`,
    `Most-touched files with churn: ${stats.files || '(none)'}`,
    `Commits (${shown.length}${range.commits.length > shown.length ? ` of ${range.commits.length}` : ''}):`,
    rows.join('\n'),
  ].join('\n')
}

function rangeScope(range: ResolvedRange): FactScope {
  return {
    shas: range.commits.map((commit) => commit.sha),
    filesBySha: Object.fromEntries(range.commits.map((commit) => [commit.sha, commit.files.map((file) => file.path)])),
  }
}

function heuristicRange(range: ResolvedRange): ChatResponse {
  const stats = rangeStats(range)
  const text =
    `The language model is unavailable, so this is read directly from git. ` +
    `Range ${range.from.slice(0, 7)}..${range.to.slice(0, 7)} contains ${range.commits.length} commit(s) from ${stats.authors || 'no authors'} ` +
    `and ${stats.merges} merge(s). Most-touched files: ${stats.files || 'none'}.`
  const citations = range.commits
    .filter((commit) => commit.files.length > 0)
    .slice(0, 6)
    .map((commit) => ({ sha: commit.sha, files: commit.files.map((file) => file.path) }))
  return { answer: text, citations, insufficient: false, mode: 'heuristic', searched: range.commits.length }
}

export function isSummaryQuestion(question: string): boolean {
  const q = question.toLowerCase()
  return /\b(summary|summarise|summarize|overview)\b/.test(q) || /what (is|does) (this|the) (repo|repository|project)\b/.test(q)
}

export function overviewCommits(facts: Facts): CommitFact[] {
  return [...facts.commits].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 10)
}

function retrievedPack(retrieved: Retrieved, facts: Facts): string {
  const rows = retrieved.commits.slice(0, 8).map((commit) => {
    const files = commit.files.slice(0, 12).map((file) => file.path).join(', ')
    return [
      `Commit: ${commit.sha}`,
      `Subject: ${commit.subject}`,
      `Author: ${commit.author.name} <${commit.author.email}>`,
      `Date: ${commit.date}`,
      `Merge: ${commit.isMerge ? 'yes' : 'no'}`,
      `Stats: ${commit.stats.files} files, +${commit.stats.additions} −${commit.stats.deletions}`,
      `Files: ${files}`,
    ].join('\n')
  })
  const header =
    retrieved.via === 'overview'
      ? [
          `Repository overview: ${facts.repo.owner}/${facts.repo.name}`,
          `Default branch: ${facts.repo.defaultBranch}; commits on it: ${countDefaultBranch(facts)}; all commits: ${facts.commits.length}; branches: ${facts.branches.length}`,
          `Authors by commits: ${topAuthors(facts)}`,
          `Most recent commits (${rows.length}):`,
        ]
      : [
          `Retrieval: ${retrieved.via === 'pickaxe' ? `pickaxe for "${retrieved.needle ?? ''}"` : 'MiniSearch keyword ranking'}`,
          `Repository commits considered: all commits on the default branch`,
          `Retrieved commits (${rows.length}):`,
        ]
  return [...header, rows.join('\n\n')].join('\n')
}

function topAuthors(facts: Facts): string {
  const counts = new Map<string, number>()
  for (const commit of facts.commits) counts.set(commit.author.name, (counts.get(commit.author.name) ?? 0) + 1)
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name, count]) => `${name} (${count})`)
    .join(', ')
}

function heuristicGlobal(retrieved: Retrieved, facts: Facts, searched: number): ChatResponse {
  if (retrieved.via === 'overview') {
    const commits = retrieved.commits.slice(0, 3)
    return {
      answer:
        `The language model is unavailable, so this is read directly from git. ` +
        `${facts.repo.owner}/${facts.repo.name} has ${countDefaultBranch(facts)} commits on ${facts.repo.defaultBranch} ` +
        `(${facts.commits.length} across ${facts.branches.length} branches), most recently: ` +
        commits.map((commit) => `${commit.sha.slice(0, 7)} ${commit.subject}`).join('; ') + '.',
      citations: commits.map((commit) => ({ sha: commit.sha, files: [] })),
      insufficient: false,
      mode: 'heuristic',
      searched,
    }
  }

  if (retrieved.via === 'pickaxe' && retrieved.needle && retrieved.commits[0]) {
    const commit = retrieved.commits[0]
    return {
      answer:
        `The language model is unavailable, so this is read directly from git history. ` +
        `"${retrieved.needle}" first appears in commit ${commit.sha.slice(0, 7)} (${commit.subject}) on ${commit.date}.`,
      citations: [{ sha: commit.sha, files: commit.files.map((file) => file.path) }],
      insufficient: false,
      mode: 'heuristic',
      searched,
    }
  }

  const named = retrieved.commits.slice(0, 3).map((commit) => `${commit.sha.slice(0, 7)} ${commit.subject}`)
  return {
    answer:
      `The language model is unavailable, so this is ranked from git history. ` +
      `The closest matches are: ${named.join('; ')}.`,
    citations: retrieved.commits.slice(0, 3).map((commit) => ({ sha: commit.sha, files: [] })),
    insufficient: false,
    mode: 'heuristic',
    searched,
  }
}

export function searchPhrase(question: string): string | undefined {
  const words = tokens(question)
  return words.length === 0 ? undefined : words.join(' ')
}

function buildPrompt(scopeLabel: string, pack: string, question: string): string {
  return [
    'Answer a question about one git repository using only the evidence below.',
    'Rules:',
    '- Use only the supplied evidence. No outside knowledge, no guessing.',
    '- Cite only commits and file paths that appear in the evidence.',
    '- If the evidence does not answer the question, set insufficient to true and explain why in one sentence.',
    '- Keep the answer to 2 to 5 sentences of plain prose.',
    'Return JSON exactly as {"answer": string, "citations": [{"sha": string, "files": string[]}], "confidence": "high" | "low", "insufficient": boolean}.',
    `Scope: ${scopeLabel}`,
    `Evidence:\n${pack}`,
    `Question: ${question}`,
  ].join('\n')
}

async function aiAnswer(prompt: string, factScope: FactScope, question: string): Promise<AiAnswer | null> {
  try {
    const { value } = await cachedJson(prompt, async () => {
      const raw = await generateJson<unknown>(
        [
          { role: 'system', content: 'You are a precise repository historian. You only state facts present in the supplied evidence.' },
          { role: 'user', content: prompt },
        ] satisfies ChatMessage[],
        { temperature: 0.2 },
      )
      const checked = verifyAnswer(raw, factScope, question)
      if (checked.insufficient || checked.citations.length === 0 || checked.answer.trim() === '') {
        throw new UnverifiedAnswer(checked.reason ?? 'no verified answer')
      }
      return checked
    })
    return value
  } catch {
    return null
  }
}

export async function answerScoped(input: {
  facts: Facts
  graph?: ModuleGraph
  scope: ChatScope
  commit?: CommitFact
  module?: ModuleInfo
  range?: ResolvedRange
  retrieved?: Retrieved
  searched?: number
  question: string
}): Promise<ChatResponse> {
  const { facts, graph, scope, commit, module, range, retrieved, question } = input
  const scopeLabel =
    scope.kind === 'commit'
      ? `commit ${scope.sha.slice(0, 7)}`
      : scope.kind === 'module'
        ? `module ${scope.id}`
        : scope.kind === 'range'
          ? `range ${scope.from.slice(0, 7)}..${scope.to.slice(0, 7)}`
          : 'whole repository'

  let pack: string
  let factScope: FactScope
  let searched: number
  let fallback: () => ChatResponse

  if (scope.kind === 'commit' && commit) {
    pack = commitPack(commit)
    factScope = { shas: [commit.sha], filesBySha: { [commit.sha]: commit.files.map((file) => file.path) } }
    searched = 1
    fallback = () => heuristicCommit(commit)
  } else if (scope.kind === 'module' && module && graph) {
    const commits = moduleCommits(facts, module)
    pack = modulePack(module, graph, commits)
    factScope = scopedScope(module, commits)
    searched = commits.length
    fallback = () => heuristicModule(commits[0], module, graph, searched)
  } else if (scope.kind === 'range' && range) {
    pack = rangePack(range)
    factScope = rangeScope(range)
    searched = range.commits.length
    fallback = () => heuristicRange(range)
  } else if (scope.kind === 'global' && retrieved && retrieved.commits.length > 0) {
    pack = retrievedPack(retrieved, facts)
    factScope = {
      shas: retrieved.commits.map((candidate) => candidate.sha),
      filesBySha: Object.fromEntries(retrieved.commits.map((candidate) => [candidate.sha, candidate.files.map((file) => file.path)])),
    }
    searched = input.searched ?? retrieved.commits.length
    fallback = () => heuristicGlobal(retrieved, facts, searched)
  } else {
    return {
      answer: 'No commit in this repository matches the question, so nothing was sent to the model.',
      citations: [],
      insufficient: true,
      reason: 'no_repository_evidence',
      mode: 'insufficient',
      searched: input.searched ?? 0,
    }
  }

  const words = tokens(question)
  if (words.length > 0) {
    const haystack = pack.toLowerCase()
    if (!words.some((word) => haystack.includes(word))) {
      return {
        answer: 'The selected scope has no evidence for that question. Nothing was sent to the model.',
        citations: [],
        insufficient: true,
        reason: 'no_scoped_evidence',
        mode: 'insufficient',
        searched,
      }
    }
  }

  if (llmConfig().apiKey === '') return fallback()

  const checked = await aiAnswer(buildPrompt(scopeLabel, pack, question), factScope, question)
  if (!checked) return fallback()

  return {
    answer: checked.answer,
    citations: checked.citations,
    insufficient: false,
    mode: 'ai',
    searched,
  }
}

export { MAX_QUESTION }
