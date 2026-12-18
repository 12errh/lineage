/** Wire contracts shared by the server and the web app. */

export type LlmKeySource = 'env' | 'settings' | 'none'

export interface LlmStatus {
  configured: boolean
  baseUrl: string
  model: string
  provider: string
  reachable: boolean
  /** Where the active API key comes from. */
  keySource: LlmKeySource
  /** True when any Settings override is active over the .env defaults. */
  overridden: boolean
}

export interface HealthResponse {
  node: string
  git: { version: string }
  llm: LlmStatus
  cacheDir: string
}

export interface LlmSettingsRequest {
  baseUrl: string
  model: string
  apiKey?: string
}

export interface LlmSettingsResponse {
  applied: boolean
  llm: LlmStatus
}

export interface LlmModelsResponse {
  models: string[]
}

export interface GraphRow {
  sha: string
  parents: string[]
  lane: number
  subject: string
  author: string
  date: string
  isMerge: boolean
  stats: { files: number; additions: number; deletions: number }
  /** False when the graph is showing metadata-only rows and stats load with commit detail. */
  statsAvailable?: boolean
}

export interface GraphEdge {
  from: string
  to: string
  fromLane: number
  toLane: number
  kind: 'parent' | 'merge'
}

export interface GraphRef {
  name: string
  tipSha: string
  isRemote: boolean
}

export interface CommitFile {
  path: string
  additions: number
  deletions: number
  status: string
}

export interface CommitDetail {
  sha: string
  subject: string
  body: string
  author: { name: string; email: string }
  date: string
  parents: string[]
  isMerge: boolean
  files: CommitFile[]
}

export interface FileDiff {
  sha: string
  path: string
  patch: string
  truncated: boolean
  binary: boolean
}

export interface AvatarsResponse {
  repoId: string
  avatars: Record<string, string>
}

export interface AuthorRosterEntry {
  name: string
  email: string
}

export interface AuthorsResponse {
  repoId: string
  authors: AuthorRosterEntry[]
}

export interface CommitsResponse {
  repoId: string
  total: number
  shown: number
  offset: number
  truncated: boolean
  laneCount: number
  rows: GraphRow[]
  edges: GraphEdge[]
  refs: GraphRef[]
  defaultBranch: string
  headSha: string
  oldestSha: string
  /** True when history is a shallow window on a very large repository. */
  shallow?: boolean
}

export interface SearchHit {
  sha: string
  subject: string
  author: string
  date: string
  isMerge: boolean
  score: number
}

export interface SearchResponse {
  repoId: string
  query: string
  results: SearchHit[]
}

export interface ModuleEvidence {
  file: string
  line: number
  spec: string
}

export interface ModuleInfo {
  id: string
  label: string
  path: string
  files: string[]
  loc: number
  kind: string
}

export interface ModulePurpose {
  repoId: string
  moduleId: string
  purpose: string
  mode: 'ai' | 'heuristic'
  citations: string[]
  cached: boolean
}

export interface ModuleEdge {
  from: string
  to: string
  weight: number
  evidence: ModuleEvidence[]
}

export interface ExternalPackage {
  name: string
  usedBy: string[]
}

export interface UnsupportedLanguage {
  lang: string
  files: number
}

export interface ModuleGraph {
  modules: ModuleInfo[]
  edges: ModuleEdge[]
  externals: ExternalPackage[]
  unsupported: UnsupportedLanguage[]
}

export interface ModuleGraphResponse extends ModuleGraph {
  repoId: string
}

export interface Hotspot {
  path: string
  commits: number
  churn: number
  additions: number
  deletions: number
  authors: string[]
  sha: string
  /** Date of the most recent commit touching this file. */
  date: string
}

export interface CoChangePair {
  a: string
  b: string
  n: number
  ratio: number
  /** How many commits changed each side of the pair. */
  aEdits: number
  bEdits: number
  /** Most recent commit that changed both files. */
  sha: string
}

export interface LearningStep {
  id: string
  depth: number
  fanIn: number
  fanOut: number
  churn: number
}

export interface Insights {
  hotspots: Hotspot[]
  cochanges: CoChangePair[]
  learningPath: LearningStep[]
}

export interface InsightsResponse extends Insights {
  repoId: string
}

export interface RangeTheme {
  title: string
  count: number
  detail: string
}

export interface RangeFile {
  path: string
  churn: number
}

export interface RangeAuthor {
  name: string
  email: string
}

export interface RangeMerge {
  sha: string
  subject: string
}

export interface RangeCommitSummary {
  sha: string
  subject: string
  isMerge: boolean
}

export interface RangeSummaryResult {
  from: string
  to: string
  count: number
  commits: RangeCommitSummary[]
  commitsTruncated: boolean
  mergeCount: number
  merges: RangeMerge[]
  authors: RangeAuthor[]
  themes: RangeTheme[]
  files: RangeFile[]
  risk: string
  text: string
  citations: Array<{ sha: string; files: string[] }>
  mode: 'single-pass' | 'map-reduce'
  chunks: number
  aiMode: 'ai' | 'heuristic'
  confidence: 'high' | 'low'
  cached: boolean
}

export type ChatScope =
  | { kind: 'global' }
  | { kind: 'commit'; sha: string }
  | { kind: 'module'; id: string }
  | { kind: 'range'; from: string; to: string }

export interface ChatCitation {
  sha: string
  files: string[]
}

export interface ChatResponse {
  answer: string
  citations: ChatCitation[]
  insufficient: boolean
  reason?: string
  mode: 'ai' | 'heuristic' | 'insufficient'
  searched: number
}
