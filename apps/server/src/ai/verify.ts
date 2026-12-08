export interface AiCitation {
  sha: string
  files: string[]
}

export interface AiAnswer {
  answer: string
  citations: AiCitation[]
  confidence: 'high' | 'low'
  insufficient: boolean
  reason?: string
  /** The model itself said the evidence is insufficient, rather than the verifier. */
  explicitRefusal?: boolean
}

export interface FactScope {
  shas: readonly string[]
  filesBySha: Record<string, readonly string[]>
}

const FACTUAL_PATTERN = /\b(what|who|when|where|which|why|how|list|count|summar|explain|change|changed|diff|file|files|commit|commits|merge|author)\b/i

interface RawAnswer {
  answer: string
  citations: Array<{ sha: string; files: string[] }>
  confidence?: unknown
  insufficient?: unknown
  reason?: unknown
}

function isRawAnswer(value: unknown): value is RawAnswer {
  if (value === null || typeof value !== 'object') return false
  const raw = value as Record<string, unknown>
  if (typeof raw.answer !== 'string' || !Array.isArray(raw.citations)) return false
  return raw.citations.every((citation) => {
    if (citation === null || typeof citation !== 'object') return false
    const entry = citation as Record<string, unknown>
    return typeof entry.sha === 'string' && Array.isArray(entry.files) && entry.files.every((file) => typeof file === 'string')
  })
}

/** Drop unverifiable citations and claims; refuse when nothing survives. */
export function verifyAnswer(raw: unknown, facts: FactScope, question: string): AiAnswer {
  if (!isRawAnswer(raw)) {
    return { answer: '', citations: [], confidence: 'low', insufficient: true, reason: 'malformed_model_response' }
  }

  const known = new Map(facts.shas.map((sha) => [sha.toLowerCase(), sha]))
  const citations: AiCitation[] = []
  for (const citation of raw.citations) {
    const key = citation.sha.toLowerCase()
    if (!/^[0-9a-f]{7,40}$/.test(key)) continue
    let realSha = known.get(key)
    if (!realSha && key.length < 40) {
      const matches = [...known.keys()].filter((sha) => sha.startsWith(key))
      if (matches.length === 1) realSha = known.get(matches[0]!)
    }
    if (!realSha) continue
    const allowed = new Set(facts.filesBySha[realSha] ?? [])
    const files = [...new Set(citation.files.filter((file) => allowed.has(file)))]
    citations.push({ sha: realSha, files })
  }

  const allowedFiles = new Set(citations.flatMap((citation) => citation.files))
  const verifiedShas = citations.map((citation) => citation.sha.toLowerCase())
  const shaVerified = (token: string) => verifiedShas.some((sha) => sha.startsWith(token.toLowerCase()))
  const pathVerified = (token: string) => [...allowedFiles].some((file) => file === token || file.endsWith(`/${token}`))

  let confidence: 'high' | 'low' = raw.confidence === 'low' ? 'low' : 'high'
  const sentences = raw.answer.trim().split(/(?<=[.!?])\s+/)
  const kept: string[] = []
  let dropped = false
  for (const sentence of sentences) {
    const hexTokens = sentence.match(/\b[0-9a-f]{7,40}\b/gi) ?? []
    const paths = [...sentence.matchAll(/`([^`]+)`/g)]
      .map((match) => match[1] ?? '')
      .filter((claim) => claim.includes('/') || /\.[a-z0-9]+$/i.test(claim))
    if (hexTokens.some((token) => !shaVerified(token)) || paths.some((path) => !pathVerified(path))) {
      dropped = true
      continue
    }
    kept.push(sentence)
  }
  if (dropped) confidence = 'low'

  const factual = FACTUAL_PATTERN.test(question)
  const insufficient = raw.insufficient === true || (factual && citations.length === 0)
  const reason = insufficient
    ? citations.length === 0
      ? 'no_verified_citations'
      : typeof raw.reason === 'string'
        ? raw.reason
        : 'insufficient_evidence'
    : undefined

  return {
    answer: kept.join(' '),
    citations,
    confidence,
    insufficient,
    ...(raw.insufficient === true ? { explicitRefusal: true } : {}),
    ...(reason ? { reason } : {}),
  }
}
