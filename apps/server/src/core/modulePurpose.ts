import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ModuleGraph, ModuleInfo } from '@raswar/shared'
import { cachedJson } from '../ai/cache'
import { generateJson } from '../ai/provider'
import { llmConfig } from '../config'

const EXCERPT_FILES = 8
const EXCERPT_CHARS = 2600
const MAX_PURPOSE = 420

interface Excerpt {
  path: string
  text: string
}

export interface ModulePurposeResult {
  purpose: string
  mode: 'ai' | 'heuristic'
  citations: string[]
  cached: boolean
}

function sourceRank(path: string): number {
  if (/\.(ts|tsx|js|jsx|mjs|cjs|py|java)$/i.test(path)) return 0
  if (/\.(json|md|toml|ya?ml)$/i.test(path)) return 1
  return 2
}

async function readExcerpts(root: string, module: ModuleInfo): Promise<Excerpt[]> {
  const files = [...module.files].sort((a, b) => sourceRank(a) - sourceRank(b) || a.localeCompare(b)).slice(0, EXCERPT_FILES)
  const excerpts: Excerpt[] = []
  for (const path of files) {
    try {
      const text = await readFile(join(root, path), 'utf8')
      if (text.includes('\u0000')) continue
      excerpts.push({ path, text: text.slice(0, EXCERPT_CHARS) })
    } catch {
      // Unreadable files simply provide no evidence.
    }
  }
  return excerpts
}

function symbolsOf(text: string): string[] {
  const names = new Set<string>()
  const patterns = [
    /\bexport\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|let|interface|type)\s+([A-Za-z_$][\w$]*)/g,
    /^(?:async\s+)?def\s+([A-Za-z_]\w*)/gm,
    /^class\s+([A-Za-z_]\w*)/gm,
    /\b(?:public|protected)\s+(?:static\s+)?(?:final\s+)?(?:class|interface|enum)\s+([A-Za-z_]\w*)/g,
  ]
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) if (match[1]) names.add(match[1])
    if (names.size >= 4) break
  }
  return [...names].slice(0, 4)
}

export function structuralPurpose(module: ModuleInfo, graph: ModuleGraph, excerpts: Excerpt[] = []): string {
  const names = new Set<string>()
  for (const excerpt of excerpts) for (const name of symbolsOf(excerpt.text)) names.add(name)
  const symbols = [...names].slice(0, 4)
  const deps = graph.edges.filter((edge) => edge.from === module.id).map((edge) => edge.to)
  const users = graph.edges.filter((edge) => edge.to === module.id).map((edge) => edge.from)
  const parts = [
    `${module.label} groups ${module.files.length} file(s) under ${module.path}.`,
    symbols.length > 0 ? `It defines ${symbols.join(', ')}.` : '',
    deps.length > 0 ? `It imports ${deps.slice(0, 4).join(', ')}${deps.length > 4 ? ` and ${deps.length - 4} more` : ''}.` : 'It has no internal imports.',
    users.length > 0 ? `${users.length} module(s) import it.` : 'Nothing imports it.',
  ]
  return parts.filter(Boolean).join(' ').slice(0, MAX_PURPOSE)
}

function promptFor(module: ModuleInfo, graph: ModuleGraph, excerpts: Excerpt[]): string {
  const deps = graph.edges.filter((edge) => edge.from === module.id).map((edge) => edge.to)
  const users = graph.edges.filter((edge) => edge.to === module.id).map((edge) => edge.from)
  return [
    'Describe the responsibility of one source module from the evidence below.',
    'Rules:',
    '- Write 1 or 2 plain sentences, at most 60 words.',
    '- State what the module is for, not a file-by-file list.',
    '- Use only behaviour visible in the source excerpts. No outside knowledge and no invented features.',
    '- If the excerpts do not support a claim, omit it.',
    'Return JSON exactly as {"purpose": string}.',
    `Module: ${module.id} (${module.label}, kind ${module.kind})`,
    `Path: ${module.path}; files: ${module.files.length}; lines: ${module.loc}`,
    `Imports: ${deps.length > 0 ? deps.join(', ') : '(none)'}`,
    `Imported by: ${users.length > 0 ? users.join(', ') : '(none)'}`,
    `Files in module:\n${module.files.slice(0, 20).join('\n')}`,
    `Source excerpts:\n${excerpts.map((excerpt) => `--- ${excerpt.path} ---\n${excerpt.text}`).join('\n')}`,
  ].join('\n')
}

export async function explainModulePurpose(root: string, module: ModuleInfo, graph: ModuleGraph): Promise<ModulePurposeResult> {
  const excerpts = await readExcerpts(root, module)
  const citations = excerpts.slice(0, 6).map((excerpt) => excerpt.path)
  const fallback = (): ModulePurposeResult => ({
    purpose: structuralPurpose(module, graph, excerpts),
    mode: 'heuristic',
    citations,
    cached: false,
  })

  if (llmConfig().apiKey === '') return fallback()

  try {
    const prompt = promptFor(module, graph, excerpts)
    const { value, cached } = await cachedJson<{ purpose?: unknown; citations?: unknown }>(prompt, async () => {
      const raw = await generateJson<{ purpose?: unknown }>(
        [
          { role: 'system', content: 'You describe source modules precisely and conservatively using only supplied evidence.' },
          { role: 'user', content: prompt },
        ],
        { temperature: 0.1, timeoutMs: 10_000, maxTokens: 512 },
      )
      return { purpose: raw.purpose, citations }
    })
    const purpose = typeof value.purpose === 'string' ? value.purpose.trim().replace(/\s+/g, ' ') : ''
    if (purpose.length < 20 || purpose.length > MAX_PURPOSE || (purpose.match(/\./g) ?? []).length > 3) return fallback()
    return { purpose, mode: 'ai', citations, cached }
  } catch {
    return fallback()
  }
}
