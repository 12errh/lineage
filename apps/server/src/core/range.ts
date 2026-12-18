import type { RangeAuthor, RangeFile, RangeMerge, RangeSummaryResult, RangeTheme } from '@raswar/shared'
import { cachedJson } from '../ai/cache'
import { generateJson, generateText, type ChatMessage } from '../ai/provider'
import { verifyAnswer, type AiAnswer, type FactScope } from '../ai/verify'
import { llmConfig } from '../config'
import { execGit } from '../util/exec'
import type { CommitFact, Facts } from './gitFacts'

const SINGLE_PASS_LIMIT = 40
const CHUNK_SIZE = 20
const PROMPT_FILES = 3
const CITATION_LIMIT = 12
const COMMIT_LIST_LIMIT = 500
const MERGE_LIST_LIMIT = 50
const MAX_PROGRESS_EVENTS = 20
const MAX_AI_CHUNKS = 40

const REV_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/~^{}@-]{0,199}$/

export type RangeErrorCode = 'RANGE_INVALID' | 'RANGE_EMPTY' | 'RANGE_NOT_ANCESTOR'

export class RangeError extends Error {
  readonly code: RangeErrorCode

  constructor(code: RangeErrorCode, detail?: string) {
    super(detail ?? code)
    this.name = 'RangeError'
    this.code = code
  }
}

export interface RangeProgress {
  stage: 'facts' | 'chunk' | 'reduce' | 'verify'
  percent: number
  index?: number
  total?: number
  commits?: number
}

export interface ResolvedRange {
  from: string
  to: string
  commits: CommitFact[]
}

class UnverifiedAnswer extends Error {}

const THEME_TITLES: Record<string, string> = {
  merge: 'Merged work',
  feat: 'New capability',
  fix: 'Stability fixes',
  refactor: 'Restructuring',
  perf: 'Performance',
  test: 'Tests',
  docs: 'Documentation',
  chore: 'Maintenance',
  other: 'Other changes',
}

function themeOf(commit: CommitFact): string {
  if (commit.isMerge) return 'merge'
  const match = /^([a-z]+)(?:\([^)]*\))?[!:]/.exec(commit.subject)
  const type = match?.[1] ?? ''
  return Object.hasOwn(THEME_TITLES, type) ? type : 'other'
}

export async function resolveRev(dir: string, rev: string, signal?: AbortSignal): Promise<string> {
  const value = rev.trim()
  if (value === '' || !REV_PATTERN.test(value) || value.includes('..')) {
    throw new RangeError('RANGE_INVALID', rev)
  }
  try {
    const out = await execGit(['-C', dir, 'rev-parse', '--verify', `${value}^{commit}`], { signal })
    const sha = out.trim().toLowerCase()
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('not a commit')
    return sha
  } catch {
    throw new RangeError('RANGE_INVALID', rev)
  }
}

async function isAncestor(dir: string, ancestor: string, descendant: string, signal?: AbortSignal): Promise<boolean> {
  try {
    await execGit(['-C', dir, 'merge-base', '--is-ancestor', ancestor, descendant], { signal })
    return true
  } catch {
    if (signal?.aborted) throw new Error('aborted')
    return false
  }
}

/** Resolve two revs, prove the start is an ancestor, and keep only commits present in facts. */
export async function resolveRange(dir: string, facts: Facts, fromRev: string, toRev: string, signal?: AbortSignal): Promise<ResolvedRange> {
  const from = await resolveRev(dir, fromRev, signal)
  const to = await resolveRev(dir, toRev, signal)
  if (from === to) throw new RangeError('RANGE_EMPTY')
  if (!(await isAncestor(dir, from, to, signal))) throw new RangeError('RANGE_NOT_ANCESTOR')

  const raw = await execGit(['-C', dir, 'rev-list', '--topo-order', `${from}..${to}`], { signal })
  if (signal?.aborted) throw new Error('aborted')
  const bySha = new Map(facts.commits.map((commit) => [commit.sha, commit]))
  const commits = raw
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .map((sha) => bySha.get(sha))
    .filter((commit): commit is CommitFact => commit !== undefined)
  if (commits.length === 0) throw new RangeError('RANGE_EMPTY')
  return { from, to, commits }
}

interface Structured {
  themes: RangeTheme[]
  files: RangeFile[]
  merges: RangeMerge[]
  mergeCount: number
  authors: RangeAuthor[]
  risk: string
}

function structuredOf(commits: CommitFact[], filesAvailable = true): Structured {
  const groups = new Map<string, { count: number; files: Set<string>; example: string }>()
  const churn = new Map<string, number>()
  const authorCounts = new Map<string, { author: RangeAuthor; count: number }>()
  const merges: RangeMerge[] = []
  let mergeCount = 0

  for (const commit of commits) {
    const key = themeOf(commit)
    const group = groups.get(key) ?? { count: 0, files: new Set<string>(), example: commit.subject }
    group.count += 1
    for (const file of commit.files) {
      group.files.add(file.path)
      churn.set(file.path, (churn.get(file.path) ?? 0) + file.additions + file.deletions)
    }
    groups.set(key, group)

    const known = authorCounts.get(commit.author.email)
    if (known) known.count += 1
    else authorCounts.set(commit.author.email, { author: { name: commit.author.name, email: commit.author.email }, count: 1 })

    if (commit.isMerge) {
      mergeCount += 1
      if (merges.length < MERGE_LIST_LIMIT) merges.push({ sha: commit.sha, subject: commit.subject })
    }
  }

  const themes: RangeTheme[] = [...groups.entries()]
    .map(([key, group]) => ({
      title: THEME_TITLES[key] ?? THEME_TITLES.other!,
      count: group.count,
      detail: filesAvailable
        ? `${group.files.size} file(s) · e.g. “${group.example.slice(0, 64)}”`
        : `e.g. “${group.example.slice(0, 64)}”`,
    }))
    .sort((a, b) => b.count - a.count || a.title.localeCompare(b.title))

  const files: RangeFile[] = [...churn.entries()]
    .map(([path, value]) => ({ path, churn: value }))
    .sort((a, b) => b.churn - a.churn || a.path.localeCompare(b.path))
    .slice(0, 8)

  const authors: RangeAuthor[] = [...authorCounts.values()]
    .sort((a, b) => b.count - a.count || a.author.name.localeCompare(b.author.name))
    .map((entry) => entry.author)

  const shared = [...churn.keys()].filter(
    (path) => /(^|\/)(core|shared|common|server|config)\//i.test(path) || /(^|\/)(package(-lock)?\.json|tsconfig[^/]*\.json|pyproject\.toml|pom\.xml|build\.gradle|dockerfile)$/i.test(path),
  )
  const risk =
    shared.length > 0
      ? `Medium — the range edits shared code or build configuration (${shared.slice(0, 3).join(', ')}); re-run the integration tests before shipping.`
      : `Low — changes stay inside ${churn.size} file(s); no shared module or build configuration was edited.`

  return { themes, files, merges, mergeCount, authors, risk }
}

function heuristicText(
  from: string,
  to: string,
  commits: CommitFact[],
  structured: Structured,
  chunks: number,
  filesAvailable: boolean,
): string {
  const first = commits.at(-1)
  const last = commits[0]
  const dates = first && last ? `${first.date.slice(0, 10)} to ${last.date.slice(0, 10)}` : `${from.slice(0, 7)} to ${to.slice(0, 7)}`
  const themes = structured.themes.slice(0, 3).map((theme) => `${theme.title.toLowerCase()} (${theme.count})`).join(', ')
  const files = structured.files.slice(0, 3).map((file) => `${file.path} (${file.churn})`).join(', ')
  const filePart = !filesAvailable
    ? 'File-level churn is not computed for this large/partial history view.'
    : files === ''
      ? 'No file changes were recorded.'
      : `The most-touched files are ${files}.`
  const mergePart =
    structured.mergeCount === 0
      ? 'No merge commits are in the range.'
      : `${structured.mergeCount} merge commit(s) fold branch work into the history, including “${structured.merges[0]!.subject.slice(0, 72)}”.`
  const passPart = filesAvailable && chunks > 1 && chunks <= MAX_AI_CHUNKS ? ` A range this large was read in ${chunks} passes of ${CHUNK_SIZE} commits.` : ''
  return `Between ${dates}, this range adds ${commits.length} commit(s) from ${structured.authors.length} author(s), clustered around ${themes}. ${filePart} ${mergePart}${passPart}`
}

function heuristicCitations(commits: CommitFact[], structured: Structured, filesAvailable: boolean): Array<{ sha: string; files: string[] }> {
  const citations: Array<{ sha: string; files: string[] }> = []
  const add = (commit: CommitFact): void => {
    if (citations.length >= CITATION_LIMIT || (filesAvailable && commit.files.length === 0)) return
    if (citations.some((citation) => citation.sha === commit.sha)) return
    citations.push({ sha: commit.sha, files: commit.files.map((file) => file.path) })
  }
  for (const merge of structured.merges) {
    const commit = commits.find((candidate) => candidate.sha === merge.sha)
    if (commit) add(commit)
  }
  for (const commit of commits) add(commit)
  return citations
}

function scopeOf(commits: CommitFact[]): FactScope {
  return {
    shas: commits.map((commit) => commit.sha),
    filesBySha: Object.fromEntries(commits.map((commit) => [commit.sha, commit.files.map((file) => file.path)])),
  }
}

function digest(commits: CommitFact[]): string {
  return commits
    .map((commit) => {
      const files = commit.files.slice(0, PROMPT_FILES).map((file) => file.path).join(', ')
      return `${commit.sha} ${commit.subject} — ${commit.author.name}, ${commit.date.slice(0, 10)}${commit.isMerge ? ' (merge)' : ''}; ${commit.stats.files} file(s), +${commit.stats.additions} −${commit.stats.deletions}${files ? `; ${files}` : ''}`
    })
    .join('\n')
}

const SYSTEM_PROMPT = 'You are a precise git historian. You only describe evidence present in the supplied commit range.'

const ANSWER_RULES = [
  'Write 3 to 6 sentences of plain prose. No headings, lists, or code fences.',
  'Name the dominant themes, the files that changed most, and any merge commits.',
  'Cite only commits from the supplied range. Every citation file must appear in that commit.',
  'If the evidence is thin, say so plainly.',
  'Return JSON only: {"answer": string, "citations": [{"sha": string, "files": string[]}], "confidence": "high"|"low", "insufficient": boolean}.',
]

function messagesFor(prompt: string): ChatMessage[] {
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: prompt },
  ]
}

function singlePrompt(commits: CommitFact[]): string {
  return [
    `Summarize a git range of ${commits.length} commit(s), newest first.`,
    ...ANSWER_RULES,
    '',
    'Commits:',
    digest(commits),
  ].join('\n')
}

function chunkPrompt(chunk: CommitFact[], index: number, total: number): string {
  return [
    `Summarize part ${index} of ${total} of a git range (${chunk.length} commits).`,
    'Write 2 to 4 sentences of plain prose about what changed in this part.',
    'No headings, lists, code fences, commit hashes, or file paths.',
    'If the part is routine, say what kind of work it contains.',
    '',
    'Commits:',
    digest(chunk),
  ].join('\n')
}

function reducePrompt(summaries: string[], commits: CommitFact[], structured: Structured): string {
  return [
    `Combine ${summaries.length} partial summaries into one summary of ${commits.length} commit(s).`,
    ...ANSWER_RULES,
    'Do not cite commits that are absent from the range.',
    '',
    'Partial summaries:',
    summaries.map((summary, index) => `${index + 1}. ${summary}`).join('\n'),
    '',
    'Range facts:',
    `Authors: ${structured.authors.map((author) => author.name).join(', ')}`,
    `Merges: ${structured.merges.map((merge) => `${merge.sha.slice(0, 7)} ${merge.subject}`).join('; ') || 'none'}`,
    `Most-touched: ${structured.files.map((file) => `${file.path} (${file.churn})`).join(', ') || 'none'}`,
  ].join('\n')
}

interface AiSummary {
  answer: AiAnswer
  cached: boolean
}

async function askVerified(prompt: string, scope: FactScope, signal?: AbortSignal): Promise<AiSummary | null> {
  if (llmConfig().apiKey === '') return null
  try {
    const { value, cached } = await cachedJson(prompt, async () => {
      const raw = await generateJson<unknown>(messagesFor(prompt), { temperature: 0.2, signal })
      const checked = verifyAnswer(raw, scope, 'Summarize this commit range.')
      if (checked.citations.length === 0 || checked.answer.trim() === '') {
        throw new UnverifiedAnswer(checked.reason ?? 'no verified answer text')
      }
      return checked
    })
    return { answer: value, cached }
  } catch {
    if (signal?.aborted) throw new Error('aborted')
    return null
  }
}

/** Map passes are intermediate prose: their citations are never shown, so plain text is enough. */
async function askPartial(prompt: string, signal?: AbortSignal): Promise<string | null> {
  if (llmConfig().apiKey === '') return null
  try {
    const { value } = await cachedJson(`partial-v2\n${prompt}`, async () => {
      const raw = await generateText(messagesFor(prompt), { temperature: 0.2, signal })
      const text = raw.trim().replace(/^```(?:json|text)?\s*/i, '').replace(/\s*```$/, '').trim()
      if (text === '') throw new UnverifiedAnswer('empty_partial')
      return text
    })
    return value
  } catch {
    if (signal?.aborted) throw new Error('aborted')
    return null
  }
}

export interface RangeSummaryOptions {
  onProgress?: (event: RangeProgress) => void
  signal?: AbortSignal
  /** False when commits come from metadata-only mode and carry no file lists. */
  filesAvailable?: boolean
}

export async function summarizeRange(range: ResolvedRange, options: RangeSummaryOptions = {}): Promise<RangeSummaryResult> {
  const { from, to, commits } = range
  const signal = options.signal
  const filesAvailable = options.filesAvailable ?? commits.some((commit) => commit.files.length > 0)
  const mode = commits.length <= SINGLE_PASS_LIMIT ? 'single-pass' : 'map-reduce'
  const chunks = mode === 'single-pass' ? 1 : Math.ceil(commits.length / CHUNK_SIZE)
  const structured = structuredOf(commits, filesAvailable)
  const stride = Math.max(1, Math.ceil(chunks / MAX_PROGRESS_EVENTS))
  const canUseAi = llmConfig().apiKey !== '' && filesAvailable && chunks <= MAX_AI_CHUNKS

  options.onProgress?.({ stage: 'verify', percent: 40, commits: commits.length })
  let ai: AiSummary | null = null

  if (mode === 'single-pass') {
    if (signal?.aborted) throw new Error('aborted')
    if (canUseAi) ai = await askVerified(singlePrompt(commits), scopeOf(commits), signal)
  } else if (canUseAi) {
    const scope = scopeOf(commits)
    const partials: string[] = []
    for (let index = 0; index < chunks; index += 1) {
      if (signal?.aborted) throw new Error('aborted')
      const chunk = commits.slice(index * CHUNK_SIZE, (index + 1) * CHUNK_SIZE)
      const part = await askPartial(chunkPrompt(chunk, index + 1, chunks), signal)
      if (signal?.aborted) throw new Error('aborted')
      if ((index + 1) % stride === 0 || index === chunks - 1) {
        options.onProgress?.({ stage: 'chunk', percent: 40 + Math.round((index + 1) * 40 / chunks), index: index + 1, total: chunks })
      }
      if (!part) {
        partials.length = 0
        break
      }
      partials.push(part)
    }
    if (partials.length === chunks) {
      if (signal?.aborted) throw new Error('aborted')
      options.onProgress?.({ stage: 'reduce', percent: 85, total: chunks })
      ai = await askVerified(reducePrompt(partials, commits, structured), scope, signal)
    }
  } else {
    for (let index = 0; index < chunks; index += 1) {
      if (signal?.aborted) throw new Error('aborted')
      if ((index + 1) % stride === 0 || index === chunks - 1) {
        options.onProgress?.({ stage: 'chunk', percent: 40 + Math.round((index + 1) * 40 / chunks), index: index + 1, total: chunks })
      }
    }
  }

  if (signal?.aborted) throw new Error('aborted')
  const text = ai?.answer.answer ?? heuristicText(from, to, commits, structured, chunks, filesAvailable)
  return {
    from,
    to,
    count: commits.length,
    commits: commits.slice(0, COMMIT_LIST_LIMIT).map((commit) => ({ sha: commit.sha, subject: commit.subject, isMerge: commit.isMerge })),
    commitsTruncated: commits.length > COMMIT_LIST_LIMIT,
    mergeCount: structured.mergeCount,
    merges: structured.merges,
    authors: structured.authors,
    themes: structured.themes,
    files: structured.files,
    risk: filesAvailable
      ? structured.risk
      : 'Not assessed — file-level churn is unavailable in this large/partial history view.',
    text,
    citations: ai?.answer.citations ?? heuristicCitations(commits, structured, filesAvailable),
    mode,
    chunks,
    aiMode: ai ? 'ai' : 'heuristic',
    confidence: ai?.answer.confidence ?? 'low',
    cached: ai?.cached ?? false,
  }
}
