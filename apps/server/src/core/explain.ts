import { cachedJson } from '../ai/cache'
import { generateJson, type ChatMessage } from '../ai/provider'
import { verifyAnswer, type AiAnswer, type FactScope } from '../ai/verify'
import { llmConfig } from '../config'
import { execGit } from '../util/exec'
import type { CommitFact } from './gitFacts'

export interface Explanation {
  sha: string
  text: string
  citations: Array<{ sha: string; files: string[] }>
  mode: 'ai' | 'heuristic'
  confidence: 'high' | 'low'
  cached: boolean
}

const PATCH_BUDGET = 2000
const FILE_LIST_BUDGET = 40

class UnverifiedAnswer extends Error {}

function scopeOf(commit: CommitFact): FactScope {
  return { shas: [commit.sha], filesBySha: { [commit.sha]: commit.files.map((file) => file.path) } }
}

async function patchExcerpt(dir: string, commit: CommitFact): Promise<{ patch: string; truncated: boolean }> {
  const parent = commit.parents[0]
  const args = parent
    ? ['-C', dir, '-c', 'color.ui=false', 'diff', '--no-ext-diff', '--no-color', '-U2', parent, commit.sha, '--']
    : ['-C', dir, '-c', 'color.ui=false', 'show', '--format=', '--no-ext-diff', '--no-color', '-U2', commit.sha, '--']
  let raw: string
  try {
    raw = await execGit(args)
  } catch {
    return { patch: '', truncated: true }
  }
  const truncated = raw.length > PATCH_BUDGET
  let patch = truncated ? raw.slice(0, PATCH_BUDGET) : raw
  if (truncated) {
    const newline = patch.lastIndexOf('\n')
    if (newline > 0) patch = patch.slice(0, newline)
  }
  return { patch, truncated }
}

function buildPrompt(commit: CommitFact, patch: string, truncated: boolean): string {
  const files = commit.files
    .slice(0, FILE_LIST_BUDGET)
    .map((file) => `${file.path} (${file.status}, +${file.additions} −${file.deletions})`)
    .join('\n')
  const message = commit.body.trim() === '' ? '(none)' : commit.body.trim()
  return [
    'Explain one git commit to a developer.',
    'Rules:',
    '- Write 3 to 5 sentences of plain prose. No headings, lists, or code fences.',
    '- Describe what changed and name the concrete files involved.',
    '- State why only if the commit message itself says why. Never speculate about intent.',
    '- Do not invent files, SHAs, functions, or line numbers.',
    '- If the patch excerpt below is truncated, say in one sentence which part was not analysed.',
    'Return JSON exactly as {"answer": string, "citations": [{"sha": string, "files": string[]}], "confidence": "high" | "low"}.',
    `Commit: ${commit.sha}`,
    `Subject: ${commit.subject}`,
    `Message:\n${message}`,
    `Author: ${commit.author.name} <${commit.author.email}>`,
    `Date: ${commit.date}`,
    `Merge: ${commit.isMerge ? 'yes' : 'no'}`,
    `Files changed: ${commit.stats.files}, +${commit.stats.additions} −${commit.stats.deletions}`,
    `Files:\n${files}`,
    patch === '' ? 'Patch: unavailable' : `Patch excerpt${truncated ? ' (truncated)' : ''}:\n${patch}`,
  ].join('\n')
}

/** Deterministic explanation used with no key, an unavailable model, or unverifiable output. */
export function heuristicExplanation(commit: CommitFact): Explanation {
  const names = commit.files.slice(0, 5).map((file) => file.path)
  const rest = commit.files.length - names.length
  const filesPart =
    names.length > 0
      ? `Changed files: ${names.join(', ')}${rest > 0 ? `, plus ${rest} more` : ''}.`
      : 'No file changes are recorded for this commit.'
  const mergePart = commit.isMerge ? ' This is a merge commit; changes are measured against its first parent.' : ''
  const text = `Touched ${commit.stats.files} file(s) with +${commit.stats.additions} −${commit.stats.deletions} lines.${mergePart} ${filesPart}`
  return {
    sha: commit.sha,
    text,
    citations: commit.files.length > 0 ? [{ sha: commit.sha, files: commit.files.map((file) => file.path) }] : [],
    mode: 'heuristic',
    confidence: 'low',
    cached: false,
  }
}

async function aiExplanation(dir: string, commit: CommitFact): Promise<Explanation | null> {
  if (llmConfig().apiKey === '') return null
  const { patch, truncated } = await patchExcerpt(dir, commit)
  const prompt = buildPrompt(commit, patch, truncated)
  const messages: ChatMessage[] = [
    { role: 'system', content: 'You are a precise git historian. You only describe evidence present in the supplied commit.' },
    { role: 'user', content: prompt },
  ]
  try {
    const { value, cached } = await cachedJson(prompt, async () => {
      const raw = await generateJson<unknown>(messages, { temperature: 0.2 })
      const checked: AiAnswer = verifyAnswer(raw, scopeOf(commit), 'Explain this commit.')
      if (checked.insufficient || checked.answer.trim() === '') {
        throw new UnverifiedAnswer(checked.reason ?? 'no verified answer text')
      }
      return checked
    })
    return {
      sha: commit.sha,
      text: value.answer,
      citations: value.citations,
      mode: 'ai',
      confidence: value.confidence,
      cached,
    }
  } catch {
    return null
  }
}

export async function explainCommit(dir: string, commit: CommitFact): Promise<Explanation> {
  return (await aiExplanation(dir, commit)) ?? heuristicExplanation(commit)
}
