/** Wire contracts shared by the server and the web app. */

export interface LlmStatus {
  configured: boolean
  baseUrl: string
  model: string
  provider: string
  reachable: boolean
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

export interface CommitsResponse {
  repoId: string
  total: number
  shown: number
  truncated: boolean
  laneCount: number
  rows: GraphRow[]
  edges: GraphEdge[]
  refs: GraphRef[]
  defaultBranch: string
  headSha: string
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
