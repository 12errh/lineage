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

const TYPOS: Record<string, string> = {
  auther: 'author',
  authour: 'author',
  authr: 'author',
  commiter: 'committer',
  comitter: 'committer',
  comit: 'commit',
  writter: 'writer',
}

function normalizeQuestion(question: string): string {
  return question
    .toLowerCase()
    .replace(/\b(auther|authour|authr|commiter|comitter|comit|writter)\b/g, (word) => TYPOS[word] ?? word)
}

export interface Retrieved {
  commits: CommitFact[]
  via: 'pickaxe' | 'search' | 'overview'
  needle?: string
}

function tokens(question: string): string[] {
  return normalizeQuestion(question)
    .split(/[^a-z0-9_./$-]+/)
    .filter((token) => token.length > 1 && !STOP.has(token))
}

type Intent = 'author' | 'date' | 'files' | 'stats' | 'reason' | 'structure' | 'summary'

const INTENT_RULES: Array<[Intent, RegExp]> = [
  ['author', /\b(author\w*|contributor\w*|committer|committed)\b|\bwho\b[^?.]*\b(wrote|written|changed|created|made|contributed|touched)\b/i],
  ['date', /\b(when|what date|which date)\b[^?.]*\b(it|this|that|commit|change|added|introduced|created|changed|authored|committed|merged)\b/i],
  ['files', /\b(files?|paths?|touch(ed)?|diff|changed|change)\b/i],
  ['stats', /\b(how many|count|number|lines?|additions?|deletions?|stats?|size|churn)\b/i],
  ['reason', /\b(why|reason|rationale|motivat\w*|purpose)\b/i],
  ['structure', /\b(modules?|depends?|dependencies|dependency|imports?|used by|contains?|structure|graph|components?)\b/i],
  ['summary', /\b(summar\w*|overview|describe|explain|work|ship|shipped|deliver\w*|landed|progress|activity|risk|break|impact)\b/i],
]

const REASON_CUE = /\b(because|since|due to|so that|in order to|to fix|to avoid|to support|as part of|following)\b/i

function intentsOf(question: string): Set<Intent> {
  const normalized = normalizeQuestion(question)
  const found = new Set<Intent>()
  for (const [intent, pattern] of INTENT_RULES) if (pattern.test(normalized)) found.add(intent)
  return found
}

function statedReason(commit: CommitFact): boolean {
  return REASON_CUE.test(`${commit.subject}\n${commit.body}`)
}

/**
 * A scoped pack is small and always authoritative for meta-questions such as
 * "who authored it" or "when" that use none of the pack's literal words. Only
 * questions with no recognizable intent and no content-word overlap are refused
 * before the model sees them.
 */
function hasEvidenceFor(question: string, pack: string): boolean {
  if (intentsOf(question).size > 0) return true
  const words = tokens(question)
  if (words.length === 0) return true
  const haystack = new Set(pack.toLowerCase().split(/[^a-z0-9_./$-]+/).filter((token) => token.length >= 3))
  return words.some((word) => [...haystack].some((token) => token.startsWith(word) || word.startsWith(token)))
}

const GLOBAL_META: Record<string, true> = {
  what: true, who: true, whom: true, whose: true, when: true, where: true, which: true, why: true, how: true,
  name: true, repo: true, repository: true, project: true, history: true, commit: true, commits: true,
  change: true, changed: true, changes: true, code: true, work: true, made: true, make: true,
  is: true, are: true, was: true, were: true, do: true, does: true, did: true, the: true,
}

/**
 * A global question is grounded when at least one distinctive word appears in
 * the retrieved commits. Repository identity words ("hono", "honojs") and
 * question boilerplate ("name") do not count, so "What is the CEO name of
 * Hono?" refuses instead of presenting an unrelated commit as the answer.
 */
function hasGlobalEvidence(question: string, facts: Facts, retrieved: Retrieved): boolean {
  if (intentsOf(question).size > 0) return true
  const identity = new Set(tokens(`${facts.repo.owner} ${facts.repo.name}`))
  const words = tokens(question).filter((word) => !identity.has(word) && !GLOBAL_META[word])
  if (words.length === 0) return true
  const haystack = new Set(
    tokens(
      retrieved.commits
        .map((commit) =>
          `${commit.subject} ${commit.body} ${commit.author.name} ${commit.files.map((file) => file.path).join(' ')}`,
        )
        .join('\n'),
    ),
  )
  return words.some((word) => haystack.has(word))
}

function refusal(answer: string, reason: string, searched: number): ChatResponse {
  return { answer, citations: [], insufficient: true, reason, mode: 'insufficient', searched }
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

function commitIdentityAnswer(commit: CommitFact): ChatResponse {
  return {
    answer:
      `Commit ${commit.sha.slice(0, 7)} was authored by ${commit.author.name} <${commit.author.email}> ` +
      `on ${commit.date}. Its message is "${commit.subject}".`,
    citations: [{ sha: commit.sha, files: commit.files.slice(0, 20).map((file) => file.path) }],
    insufficient: false,
    mode: 'heuristic',
    searched: 1,
  }
}

function heuristicCommit(commit: CommitFact, question: string): ChatResponse {
  const intent = intentsOf(question)
  const names = commit.files.slice(0, 5).map((file) => file.path)
  const rest = commit.files.length - names.length
  const changes =
    `It changes ${commit.stats.files} file(s) with +${commit.stats.additions} −${commit.stats.deletions}: ` +
    `${names.join(', ')}${rest > 0 ? `, plus ${rest} more` : ''}.`
  const citation = commit.files.length === 0 ? [] : [{ sha: commit.sha, files: commit.files.map((file) => file.path) }]

  if (intent.has('reason')) {
    if (!statedReason(commit)) {
      return refusal(
        `No commit message states why ${commit.sha.slice(0, 7)} was made; it only records what changed. ${changes}`,
        'no_stated_reason',
        1,
      )
    }
    return {
      answer:
        `The language model is unavailable, so this is read directly from git. ` +
        `Commit ${commit.sha.slice(0, 7)} states its reason: "${`${commit.subject}. ${commit.body}`.trim().slice(0, 240)}".`,
      citations: citation,
      insufficient: false,
      mode: 'heuristic',
      searched: 1,
    }
  }

  const text =
    `The language model is unavailable, so this is read directly from git. ` +
    `Commit ${commit.sha.slice(0, 7)} was authored by ${commit.author.name} <${commit.author.email}> on ${commit.date}. ` +
    (commit.subject ? `Its message is "${commit.subject}". ` : '') +
    changes
  return { answer: text, citations: citation, insufficient: false, mode: 'heuristic', searched: 1 }
}

function moduleCitations(commits: CommitFact[], module: ModuleInfo, limit = 3): ChatResponse['citations'] {
  return commits.slice(0, limit).map((commit) => ({
    sha: commit.sha,
    files: commit.files.map((file) => file.path).filter((path) => module.files.includes(path)),
  }))
}

function heuristicModule(
  commits: CommitFact[],
  module: ModuleInfo,
  graph: ModuleGraph,
  searched: number,
  question: string,
): ChatResponse {
  const intent = intentsOf(question)

  if (intent.has('reason')) {
    const explained = commits.find(statedReason)
    if (!explained) {
      return refusal(`No commit message states why ${module.id} changed; the messages only record what changed.`, 'no_stated_reason', searched)
    }
    return {
      answer:
        `The language model is unavailable, so this is read directly from git. ` +
        `Commit ${explained.sha.slice(0, 7)} states a reason: "${`${explained.subject}. ${explained.body}`.trim().slice(0, 240)}".`,
      citations: moduleCitations([explained], module),
      insufficient: false,
      mode: 'heuristic',
      searched,
    }
  }

  if (intent.has('author') && commits.length > 0) {
    const counts = new Map<string, number>()
    for (const commit of commits) counts.set(commit.author.name, (counts.get(commit.author.name) ?? 0) + 1)
    const authors = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, count]) => `${name} (${count})`)
      .join(', ')
    const latest = commits[0]!
    return {
      answer:
        `The language model is unavailable, so this is read directly from git. ` +
        `Module ${module.id} was changed by ${authors}. Most recently by ${latest.author.name} on ${latest.date.slice(0, 10)} ` +
        `in ${latest.sha.slice(0, 7)} ("${latest.subject}").`,
      citations: moduleCitations(commits, module),
      insufficient: false,
      mode: 'heuristic',
      searched,
    }
  }

  const depends = graph.edges.filter((edge) => edge.from === module.id).map((edge) => edge.to)
  const usedBy = graph.edges.filter((edge) => edge.to === module.id).map((edge) => edge.from)
  const text =
    `The language model is unavailable, so this is read directly from the module graph. ` +
    `Module ${module.id} contains ${module.files.length} file(s) under ${module.path}. ` +
    (depends.length > 0 ? `It depends on ${depends.join(', ')}. ` : 'It has no internal dependencies. ') +
    (usedBy.length > 0 ? `It is used by ${usedBy.join(', ')}.` : 'Nothing in the repository imports it.')
  return { answer: text, citations: moduleCitations(commits, module), insufficient: false, mode: 'heuristic', searched }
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

function heuristicRange(range: ResolvedRange, question: string): ChatResponse {
  const stats = rangeStats(range)
  if (intentsOf(question).has('reason') && !range.commits.some(statedReason)) {
    return refusal('No commit message in this range states why the work was done; the messages only record what changed.', 'no_stated_reason', range.commits.length)
  }
  const explained = range.commits.find(statedReason)
  const text =
    `The language model is unavailable, so this is read directly from git. ` +
    `Range ${range.from.slice(0, 7)}..${range.to.slice(0, 7)} contains ${range.commits.length} commit(s) from ${stats.authors || 'no authors'} ` +
    `and ${stats.merges} merge(s). Most-touched files: ${stats.files || 'none'}.` +
    (explained ? ` A stated reason appears in ${explained.sha.slice(0, 7)}: "${`${explained.subject}. ${explained.body}`.trim().slice(0, 240)}".` : '')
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

interface AuthorStat {
  name: string
  count: number
  latest: CommitFact
}

function authorStats(facts: Facts): AuthorStat[] {
  const stats = new Map<string, AuthorStat>()
  for (const commit of facts.commits) {
    const current = stats.get(commit.author.name)
    if (current) {
      current.count += 1
      if (commit.date > current.latest.date) current.latest = commit
    } else {
      stats.set(commit.author.name, { name: commit.author.name, count: 1, latest: commit })
    }
  }
  return [...stats.values()].sort((a, b) => b.count - a.count)
}

function topAuthors(facts: Facts): string {
  return authorStats(facts)
    .slice(0, 5)
    .map((author) => `${author.name} (${author.count})`)
    .join(', ')
}

const REPO_AUTHOR_QUESTION = /\b(repo|repository|project|codebase|contributors?|team|everyone)\b/i
const AUTHOR_META: Record<string, true> = {
  ...GLOBAL_META,
  author: true, authors: true, authored: true, contributors: true, contributor: true,
  contribute: true, contributed: true, team: true, everyone: true, all: true,
}

/**
 * "Who authored this repository?" has no commit subject to search, so it must
 * be answered from commit metadata. Questions naming a concrete subject
 * ("who authored step 7?") keep going through normal evidence retrieval.
 */
export function authorOverviewAnswer(question: string, facts: Facts): ChatResponse | undefined {
  if (!intentsOf(question).has('author')) return undefined
  const normalized = normalizeQuestion(question)
  const words = tokens(normalized).filter((word) => !AUTHOR_META[word])
  if (words.length > 0 && !REPO_AUTHOR_QUESTION.test(normalized)) return undefined

  const stats = authorStats(facts)
  if (stats.length === 0) return undefined
  const listed = stats.slice(0, 5).map((author) => `${author.name} (${author.count})`).join(', ')
  const specific = /\b(this|that|the)\s+(commit|change)\b/i.test(normalized)
  return {
    answer:
      `Across ${facts.commits.length} commits, the authors are ${listed}. ` +
      (specific ? 'For one specific commit, select it in the graph or include its SHA in the question.' : ''),
    citations: stats.slice(0, 3).map((author) => ({
      sha: author.latest.sha,
      files: author.latest.files.map((file) => file.path),
    })),
    insufficient: false,
    mode: 'heuristic',
    searched: facts.commits.length,
  }
}

function heuristicGlobal(retrieved: Retrieved, facts: Facts, searched: number, question: string): ChatResponse {
  if (intentsOf(question).has('reason')) {
    const explained = retrieved.commits.find(statedReason)
    if (!explained) {
      return refusal('No commit message in the retrieved evidence states why the work was done; the messages only record what changed.', 'no_stated_reason', searched)
    }
    return {
      answer:
        `The language model is unavailable, so this is read directly from git. ` +
        `Commit ${explained.sha.slice(0, 7)} states a reason: "${`${explained.subject}. ${explained.body}`.trim().slice(0, 240)}".`,
      citations: [{ sha: explained.sha, files: explained.files.map((file) => file.path) }],
      insufficient: false,
      mode: 'heuristic',
      searched,
    }
  }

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

  const top = retrieved.commits[0]
  if (top) {
    const files = top.files.slice(0, 5).map((file) => file.path)
    const rest = top.files.length - files.length
    return {
      answer:
        `The language model is unavailable, so this is read directly from git history. ` +
        `The best match is commit ${top.sha.slice(0, 7)} ("${top.subject}") by ${top.author.name} on ${top.date.slice(0, 10)}; ` +
        `it changes ${top.stats.files} file(s): ${files.join(', ')}${rest > 0 ? `, plus ${rest} more` : ''}.`,
      citations: retrieved.commits.slice(0, 3).map((commit) => ({ sha: commit.sha, files: commit.files.map((file) => file.path) })),
      insufficient: false,
      mode: 'heuristic',
      searched,
    }
  }

  return {
    answer: 'The language model is unavailable and no commit matched the question.',
    citations: [],
    insufficient: true,
    reason: 'no_repository_evidence',
    mode: 'insufficient',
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

type AiOutcome = { kind: 'answer'; value: AiAnswer } | { kind: 'refused'; value: AiAnswer } | { kind: 'failed' }

async function aiAnswer(prompt: string, factScope: FactScope, question: string): Promise<AiOutcome> {
  try {
    const { value } = await cachedJson(prompt, async () => {
      const raw = await generateJson<unknown>(
        [
          { role: 'system', content: 'You are a precise repository historian. You only state facts present in the supplied evidence.' },
          { role: 'user', content: prompt },
        ] satisfies ChatMessage[],
        { temperature: 0.2 },
      )
      return verifyAnswer(raw, factScope, question)
    })
    if (value.insufficient && value.explicitRefusal) return { kind: 'refused', value }
    if (value.insufficient || value.citations.length === 0 || value.answer.trim() === '') {
      return { kind: 'failed' }
    }
    return { kind: 'answer', value }
  } catch {
    return { kind: 'failed' }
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
    const intents = intentsOf(question)
    if (intents.has('author') && !intents.has('reason') && !intents.has('files') && !intents.has('stats') && !intents.has('summary')) {
      return commitIdentityAnswer(commit)
    }
  }

  if (scope.kind === 'commit' && commit) {
    pack = commitPack(commit)
    factScope = { shas: [commit.sha], filesBySha: { [commit.sha]: commit.files.map((file) => file.path) } }
    searched = 1
    fallback = () => heuristicCommit(commit, question)
  } else if (scope.kind === 'module' && module && graph) {
    const commits = moduleCommits(facts, module)
    pack = modulePack(module, graph, commits)
    factScope = scopedScope(module, commits)
    searched = commits.length
    fallback = () => heuristicModule(commits, module, graph, searched, question)
  } else if (scope.kind === 'range' && range) {
    pack = rangePack(range)
    factScope = rangeScope(range)
    searched = range.commits.length
    fallback = () => heuristicRange(range, question)
  } else if (scope.kind === 'global' && retrieved && retrieved.commits.length > 0) {
    pack = retrievedPack(retrieved, facts)
    factScope = {
      shas: retrieved.commits.map((candidate) => candidate.sha),
      filesBySha: Object.fromEntries(retrieved.commits.map((candidate) => [candidate.sha, candidate.files.map((file) => file.path)])),
    }
    searched = input.searched ?? retrieved.commits.length
    fallback = () => heuristicGlobal(retrieved, facts, searched, question)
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

  if (scope.kind === 'global' && retrieved && !hasGlobalEvidence(question, facts, retrieved)) {
    return {
      answer: 'No commit in the retrieved evidence matches that question, so nothing was sent to the model.',
      citations: [],
      insufficient: true,
      reason: 'no_repository_evidence',
      mode: 'insufficient',
      searched,
    }
  }

  if (!hasEvidenceFor(question, pack)) {
    return {
      answer: 'The selected scope has no evidence for that question. Nothing was sent to the model.',
      citations: [],
      insufficient: true,
      reason: 'no_scoped_evidence',
      mode: 'insufficient',
      searched,
    }
  }

  if (llmConfig().apiKey === '') return fallback()

  const outcome = await aiAnswer(buildPrompt(scopeLabel, pack, question), factScope, question)
  if (outcome.kind === 'answer') {
    return {
      answer: outcome.value.answer,
      citations: outcome.value.citations,
      insufficient: false,
      mode: 'ai',
      searched,
    }
  }
  if (outcome.kind === 'refused') {
    return {
      answer: outcome.value.answer.trim() || 'The supplied evidence does not answer that question.',
      citations: outcome.value.citations,
      insufficient: true,
      reason: outcome.value.reason ?? 'insufficient_evidence',
      mode: 'ai',
      searched,
    }
  }
  return fallback()
}

export { MAX_QUESTION }
