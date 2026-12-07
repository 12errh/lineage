/** Wire contracts shared by the server and the web app. */

export interface HealthResponse {
  node: string
  git: { version: string }
  llm: { configured: boolean; model: string }
  cacheDir: string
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
